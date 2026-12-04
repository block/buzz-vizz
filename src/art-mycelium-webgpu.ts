// Apple Metal / WebGPU Living Mycelium engine for Buzz Vizz.
// 220,000-agent GPU compute Physarum vascular labyrinth rendered in the iconic
// razor-slender luminous silver-white capillary filigree on pure pitch-black void.
//
// Key design invariants:
//   - Restores the exact silky, razor-slender luminous white/silver organic
//     labyrinth look with generous pitch-black negative space and smoky capillary
//     halos.
//   - Gentle soft-ceiling chemotaxis (raw / (1 + 0.055 * raw * raw)) + subtle
//     interior explorer renewal keeps the labyrinth in a rich, graceful,
//     self-sustaining equilibrium indefinitely when calm — never thickening into
//     foam and never collapsing into two strings.
//   - Priority-partitioned live relay ingestion: 14 Hero hub/pulse slots dedicated
//     to Messages (9), Artifacts (45010), Canvas (40100), Reactions (7), User
//     Status (30315), Add member (9000), System/Profile/Edit, Private/DMs (1059),
//     and Agent turns (44200 / 30177); Presence (20001) and Typing (20002) are
//     heavily rate-limited into 2 whisper-subtle ambient slots.
//   - Hero events travel as vein-masked nerve impulses along the slender filaments
//     (zero cloudy blobs in the black negative space) while gently steering nearby
//     agents to sprout and bridge fresh organic capillaries.

import type { ClassifiedSignal } from "./art-metal-events";

const GPU_BUF_COPY_DST = 0x08;
const GPU_BUF_UNIFORM = 0x40;
const GPU_BUF_STORAGE = 0x80;

export type MyceliumFinish = "silver" | "gilded" | "biolume";

export interface MyceliumOptions {
  finish?: MyceliumFinish;
}

const MW = 960;
const MH = 600;
const AGENT_COUNT = 220_000;
const ATTRACTOR_SLOTS = 16; // 0..13 Hero, 14..15 rate-limited Ambient (Presence / Typing)
const PULSE_SLOTS = 12;     // Vein-masked neural impulses traveling along Hero filaments
const WARMUP_STEPS = 110;   // Opens straight into the mature luminous labyrinth

const FULLSCREEN_VS = /* wgsl */ `
struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};
@vertex fn vs_main(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2<f32>, 3>(
    vec2(-1.0, -1.0),
    vec2( 3.0, -1.0),
    vec2(-1.0,  3.0)
  );
  var o: VSOut;
  o.pos = vec4(p[vid], 0.0, 1.0);
  o.uv = vec2(p[vid].x * 0.5 + 0.5, 0.5 - p[vid].y * 0.5);
  return o;
}
`;

const MYC_AGENT_WGSL = /* wgsl */ `
struct Agent {
  x: f32,
  y: f32,
  ang: f32,
  kind: f32,
};

struct MParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
  finish: f32,
  heroEnergy: f32,
  _p1: f32,
  _p2: f32,
};

struct Attractor {
  x: f32,
  y: f32,
  str: f32,
  kind: f32,
};

@group(0) @binding(0) var<storage, read_write> agents: array<Agent>;
@group(0) @binding(1) var<storage, read_write> trail: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> u: MParams;
@group(0) @binding(3) var<storage, read> attractors: array<Attractor>;

fn hash(n: u32) -> f32 {
  var x = n;
  x = (x ^ 61u) ^ (x >> 16u);
  x = x + (x << 3u);
  x = x ^ (x >> 4u);
  x = x * 0x27d4eb2du;
  x = x ^ (x >> 15u);
  return f32(x) / 4294967295.0;
}

// Goldilocks peak-preferred capillary sensor:
// Peaks cleanly at raw ~ 2.36 (inside the 3.5 trail cap) so razor-slender
// luminous veins stay crisp while over-packed trunks softly deflect surplus
// agents into open obsidian voids — holding ~35–45 rich chambers indefinitely
// instead of coarsening into two strings when calm.
fn sampleTrail(px: f32, py: f32, iw: i32, ih: i32) -> f32 {
  let ix = clamp(i32(px), 0, iw - 1);
  let iy = clamp(i32(py), 0, ih - 1);
  let t = trail[u32(iy * iw + ix)];
  let raw = t.r + t.g + t.b;
  return raw / (1.0 + 0.18 * raw * raw);
}

@compute @workgroup_size(128)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= u32(u.count)) { return; }
  let iw = i32(u.w);
  let ih = i32(u.h);
  var a = agents[idx];

  let sDist = 11.0;
  let sAng = 0.48;
  let vF = sampleTrail(a.x + cos(a.ang) * sDist, a.y + sin(a.ang) * sDist, iw, ih);
  let vL = sampleTrail(a.x + cos(a.ang - sAng) * sDist, a.y + sin(a.ang - sAng) * sDist, iw, ih);
  let vR = sampleTrail(a.x + cos(a.ang + sAng) * sDist, a.y + sin(a.ang + sAng) * sDist, iw, ih);

  let tickSeed = idx * 1973u + u32(u.time * 1000.0);
  let rnd = hash(tickSeed);
  let turn = 0.34;
  if (vF > vL && vF > vR) {
    a.ang += (rnd - 0.5) * 0.06;
  } else if (vL > vR) {
    a.ang -= turn * (0.7 + 0.45 * rnd);
  } else if (vR > vL) {
    a.ang += turn * (0.7 + 0.45 * rnd);
  } else {
    a.ang += (rnd - 0.5) * 0.55;
  }

  // Gentle continuous interior explorer trickle (~4.5%/s) keeps open black chambers
  // continuously sprouting slender new capillaries so calm equilibrium stays rich forever
  if (rnd < 0.00075) {
    let rx = hash(tickSeed ^ 0x9e3779b9u);
    let ry = hash(tickSeed ^ 0x7f4a7c15u);
    let ra = hash(tickSeed ^ 0x517cc1b7u);
    a.x = 42.0 + rx * (u.w - 84.0);
    a.y = 32.0 + ry * (u.h - 64.0);
    a.ang = ra * 6.2831853;
  }

  // Gentle orbital pull toward live Hero relay event hubs
  let uv = vec2(a.x / u.w, a.y / u.h);
  for (var k: u32 = 0u; k < 16u; k = k + 1u) {
    let at = attractors[k];
    if (at.str <= 0.02) { continue; }
    let d = vec2(at.x - uv.x, at.y - uv.y);
    let dist2 = dot(d, d) + 0.012;
    if (dist2 < 0.11) {
      let swirlAng = atan2(d.y, d.x) + 0.42;
      let diff = atan2(sin(swirlAng - a.ang), cos(swirlAng - a.ang));
      a.ang += diff * (at.str * 0.014 / dist2) * 0.032;
    }
  }

  let speed = 1.65;
  a.x += cos(a.ang) * speed;
  a.y += sin(a.ang) * speed;

  // Smooth organic margin steering keeps the labyrinth gracefully framed on
  // pitch black with zero straight wall-rail lines or corner spikes
  let padX = 52.0;
  let padY = 40.0;
  var pushX = 0.0;
  var pushY = 0.0;
  if (a.x < padX) { pushX = (padX - a.x) / padX; }
  else if (a.x > u.w - padX) { pushX = -((a.x - (u.w - padX)) / padX); }
  if (a.y < padY) { pushY = (padY - a.y) / padY; }
  else if (a.y > u.h - padY) { pushY = -((a.y - (u.h - padY)) / padY); }
  let pushMag = length(vec2(pushX, pushY));
  if (pushMag > 0.001) {
    let inAng = atan2(pushY, pushX);
    let diff = atan2(sin(inAng - a.ang), cos(inAng - a.ang));
    a.ang += diff * min(0.55, pushMag * 0.42);
  }
  if (a.x < 18.0 || a.x >= u.w - 18.0 || a.y < 14.0 || a.y >= u.h - 14.0) {
    let toIn = atan2(u.h * 0.5 - a.y, u.w * 0.5 - a.x);
    a.ang = toIn + (rnd - 0.5) * 1.1;
    a.x = clamp(a.x, 20.0, u.w - 20.0);
    a.y = clamp(a.y, 16.0, u.h - 16.0);
  }
  agents[idx] = a;

  let ix = clamp(i32(a.x), 0, iw - 1);
  let iy = clamp(i32(a.y), 0, ih - 1);
  let cell = u32(iy * iw + ix);
  var dep = vec4(0.052, 0.090, 0.128, 0.0); // crisp glacier-silver
  if (a.kind > 0.5 && a.kind < 1.5) {
    dep = vec4(0.138, 0.090, 0.026, 0.0);   // warm gold-leaf
  } else if (a.kind >= 1.5) {
    dep = vec4(0.088, 0.046, 0.140, 0.0);   // moonlit amethyst
  }
  trail[cell] = min(vec4(3.5), trail[cell] + dep);
}
`;

const MYC_DIFFUSE_WGSL = /* wgsl */ `
struct MParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
  finish: f32,
  heroEnergy: f32,
  _p1: f32,
  _p2: f32,
};

struct HeroPulse {
  posRad: vec4<f32>, // x, y (uv), radius (uv), ageFrac (0..1)
  colAmp: vec4<f32>, // r, g, b, amplitude
};

@group(0) @binding(0) var<storage, read> trailIn: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> trailOut: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> u: MParams;
@group(0) @binding(3) var<storage, read> pulses: array<HeroPulse>;

@compute @workgroup_size(16, 16)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let iw = i32(u.w);
  let ih = i32(u.h);
  let x = i32(gid.x);
  let y = i32(gid.y);
  if (x >= iw || y >= ih) { return; }

  var sum = vec4(0.0);
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let sx = clamp(x + dx, 0, iw - 1);
      let sy = clamp(y + dy, 0, ih - 1);
      let wt = select(0.5, 4.0, dx == 0 && dy == 0);
      sum += trailIn[u32(sy * iw + sx)] * wt;
    }
  }
  // Slightly crisp evaporation keeps filaments razor-slender with silky dark negative space
  var val = (sum / 8.0) * 0.934;

  // Whisper-thin pheromone scent seed at fresh Hero event birth (only 0..20% of its life)
  // so nearby Physarum filaments naturally branch toward the event without ever creating a blob
  let uv = vec2((f32(x) + 0.5) / u.w, (f32(y) + 0.5) / u.h);
  let aspect = u.w / u.h;
  for (var k: u32 = 0u; k < 12u; k = k + 1u) {
    let p = pulses[k];
    if (p.colAmp.w <= 0.02 || p.posRad.w > 0.25) { continue; }
    let d = vec2((uv.x - p.posRad.x) * aspect, uv.y - p.posRad.y);
    let dist2 = dot(d, d);
    if (dist2 < 0.00028) {
      let seed = exp(-dist2 / 0.000045) * (1.0 - p.posRad.w * 4.0) * p.colAmp.w * 0.075;
      val = min(vec4(3.5), val + vec4(p.colAmp.rgb * seed, 0.0));
    }
  }

  trailOut[u32(y * iw + x)] = val;
}
`;

const MYC_RENDER_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct MParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
  finish: f32,
  heroEnergy: f32,
  _p1: f32,
  _p2: f32,
};

struct HeroPulse {
  posRad: vec4<f32>, // x, y (uv), radius (uv), ageFrac (0..1)
  colAmp: vec4<f32>, // r, g, b, amplitude
};

@group(0) @binding(0) var<storage, read> trail: array<vec4<f32>>;
@group(0) @binding(1) var<uniform> u: MParams;
@group(0) @binding(2) var<storage, read> pulses: array<HeroPulse>;

fn aces(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let iw = i32(u.w);
  let ih = i32(u.h);
  let fx = clamp(inp.uv.x * (u.w - 1.0), 0.0, u.w - 1.001);
  let fy = clamp(inp.uv.y * (u.h - 1.0), 0.0, u.h - 1.001);
  let x0 = i32(floor(fx));
  let y0 = i32(floor(fy));
  let x1 = min(x0 + 1, iw - 1);
  let y1 = min(y0 + 1, ih - 1);
  let tx = fx - f32(x0);
  let ty = fy - f32(y0);
  let raw = mix(
    mix(trail[u32(y0 * iw + x0)].rgb, trail[u32(y0 * iw + x1)].rgb, tx),
    mix(trail[u32(y1 * iw + x0)].rgb, trail[u32(y1 * iw + x1)].rgb, tx),
    ty
  );

  let energy = raw.r + raw.g + raw.b;
  let naturalHue = raw / max(energy, 0.001);
  var hue = naturalHue;

  if (u.finish < 0.5) {
    // Silver (default): iconic luminous pearl-silver-white capillaries on pure black
    hue = mix(vec3(0.95, 0.965, 1.0), naturalHue * 1.06, 0.24);
  } else if (u.finish < 1.5) {
    // Gilded: delicate glacier-silver, 24k champagne-gold & moonlit amethyst
    hue = naturalHue * 1.08;
  } else {
    // Biolume: deep ocean cyan, ice-silver & pearl capillary glow
    hue = vec3(
      naturalHue.g * 0.42 + naturalHue.b * 0.22,
      naturalHue.b * 0.92 + naturalHue.r * 0.34,
      naturalHue.r * 0.55 + naturalHue.b * 0.96
    );
  }

  // Filmic HDR capillary curve: smoky delicate silver aura around razor-bright ivory cores
  let mappedE = 1.0 - exp(-energy * 0.44);
  let aura = pow(mappedE, 1.95);
  let core = pow(mappedE, 5.0);

  // Vein-masked Hero nerve impulses: ONLY illuminate existing luminous filaments as
  // Hero events (Messages, Artifacts, Reactions, Status, Private, Agents) ripple
  // outward — pitch-black voids stay 100% crisp and untouched (zero cloudy blobs!)
  let aspect = u.w / u.h;
  var pulseGlow = vec3(0.0);
  if (mappedE > 0.03) {
    for (var k: u32 = 0u; k < 12u; k = k + 1u) {
      let p = pulses[k];
      let amp = p.colAmp.w;
      if (amp <= 0.005) { continue; }
      let d = vec2((inp.uv.x - p.posRad.x) * aspect, inp.uv.y - p.posRad.y);
      let dist = length(d);
      let band = exp(-pow((dist - p.posRad.z) / 0.055, 2.0));
      let hub = exp(-dist * dist / 0.0065) * (1.0 - p.posRad.w * 0.7);
      let wave = max(band, hub * 0.85);
      if (wave > 0.01) {
        let pCol = mix(vec3(1.0, 0.99, 0.96), p.colAmp.rgb * 1.45, 0.72);
        pulseGlow += pCol * wave * amp * (aura * 1.65 + core * 2.1);
      }
    }
  }

  let bg = vec3(0.002, 0.003, 0.005);
  var col = bg
    + hue * aura * 1.52
    + vec3(1.0, 0.985, 0.95) * core * 1.05
    + pulseGlow;

  let vig = 1.0 - 0.26 * smoothstep(0.60, 1.40, length((inp.uv - 0.5) * 2.0));
  return vec4(aces(col * vig), 1.0);
}
`;

interface AttractorSlot {
  x: number;
  y: number;
  str: number;
  kind: number;
  hold: number;
  isAmbient: boolean;
}

interface PulseSlot {
  x: number;
  y: number;
  maxRad: number;
  age: number;
  life: number;
  amp: number;
  r: number;
  g: number;
  b: number;
}

export class MyceliumWebGpuEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly device: GPUDevice;
  private readonly ctx: GPUCanvasContext;

  private readonly pAgent: GPUComputePipeline;
  private readonly pDiff: GPUComputePipeline;
  private readonly pRen: GPURenderPipeline;

  private readonly agentBuf: GPUBuffer;
  private readonly tBufA: GPUBuffer;
  private readonly tBufB: GPUBuffer;
  private readonly uniBuf: GPUBuffer;
  private readonly attBuf: GPUBuffer;
  private readonly pulseBuf: GPUBuffer;

  private readonly bgA_A: GPUBindGroup;
  private readonly bgD_A2B: GPUBindGroup;
  private readonly bgA_B: GPUBindGroup;
  private readonly bgD_B2A: GPUBindGroup;
  private readonly bgRenA: GPUBindGroup;
  private readonly bgRenB: GPUBindGroup;

  private readonly attractors: AttractorSlot[] = [];
  private readonly pulses: PulseSlot[] = [];
  private readonly attUpload = new Float32Array(ATTRACTOR_SLOTS * 4);
  private readonly pulseUpload = new Float32Array(PULSE_SLOTS * 8);
  private readonly uniUpload = new Float32Array(8);

  private nextHeroAttractor = 0;
  private nextPulse = 0;
  private lastPresenceMs = 0;
  private lastTypingMs = 0;
  private heroEnergy = 0;
  private stepParity = 0;
  private finish: MyceliumFinish = "silver";
  private width = MW;
  private height = MH;
  private simTime = 0;
  private lastNow = 0;
  private lastFrameMs = 0;
  private destroyed = false;

  private constructor(
    canvas: HTMLCanvasElement,
    device: GPUDevice,
    ctx: GPUCanvasContext,
    format: GPUTextureFormat,
    options: MyceliumOptions,
  ) {
    this.canvas = canvas;
    this.device = device;
    this.ctx = ctx;
    this.finish = options.finish ?? "silver";

    const agentMod = device.createShaderModule({ code: MYC_AGENT_WGSL });
    const diffMod = device.createShaderModule({ code: MYC_DIFFUSE_WGSL });
    const renMod = device.createShaderModule({ code: MYC_RENDER_WGSL });

    this.pAgent = device.createComputePipeline({
      layout: "auto",
      compute: { module: agentMod, entryPoint: "cs_main" },
    });
    this.pDiff = device.createComputePipeline({
      layout: "auto",
      compute: { module: diffMod, entryPoint: "cs_main" },
    });
    this.pRen = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: renMod, entryPoint: "vs_main" },
      fragment: { module: renMod, entryPoint: "fs_main", targets: [{ format }] },
      primitive: { topology: "triangle-list" },
    });

    this.agentBuf = device.createBuffer({
      size: AGENT_COUNT * 4 * 4,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });
    const trailBytes = MW * MH * 16;
    this.tBufA = device.createBuffer({ size: trailBytes, usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST });
    this.tBufB = device.createBuffer({ size: trailBytes, usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST });
    this.uniBuf = device.createBuffer({ size: 32, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST });
    this.attBuf = device.createBuffer({
      size: ATTRACTOR_SLOTS * 16,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });
    this.pulseBuf = device.createBuffer({
      size: PULSE_SLOTS * 32,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });

    this.bgA_A = device.createBindGroup({
      layout: this.pAgent.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.agentBuf } },
        { binding: 1, resource: { buffer: this.tBufA } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.attBuf } },
      ],
    });
    this.bgD_A2B = device.createBindGroup({
      layout: this.pDiff.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufA } },
        { binding: 1, resource: { buffer: this.tBufB } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.pulseBuf } },
      ],
    });
    this.bgA_B = device.createBindGroup({
      layout: this.pAgent.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.agentBuf } },
        { binding: 1, resource: { buffer: this.tBufB } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.attBuf } },
      ],
    });
    this.bgD_B2A = device.createBindGroup({
      layout: this.pDiff.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufB } },
        { binding: 1, resource: { buffer: this.tBufA } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.pulseBuf } },
      ],
    });
    this.bgRenA = device.createBindGroup({
      layout: this.pRen.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufA } },
        { binding: 1, resource: { buffer: this.uniBuf } },
        { binding: 2, resource: { buffer: this.pulseBuf } },
      ],
    });
    this.bgRenB = device.createBindGroup({
      layout: this.pRen.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufB } },
        { binding: 1, resource: { buffer: this.uniBuf } },
        { binding: 2, resource: { buffer: this.pulseBuf } },
      ],
    });

    // Balanced calm resting hubs spread cleanly across the frame
    const basePts: Array<[number, number, number, number]> = [
      [0.14, 0.24, 0.36, 0],
      [0.46, 0.18, 0.38, 1],
      [0.84, 0.26, 0.36, 0],
      [0.18, 0.76, 0.36, 2],
      [0.54, 0.80, 0.38, 1],
      [0.84, 0.74, 0.36, 2],
      [0.34, 0.50, 0.34, 0],
      [0.68, 0.48, 0.34, 1],
    ];
    for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
      const p = basePts[i];
      this.attractors.push({
        x: p ? p[0] : 0.5,
        y: p ? p[1] : 0.5,
        str: p ? p[2] : 0,
        kind: p ? p[3] : 0,
        hold: 0,
        isAmbient: i >= 14,
      });
    }
    for (let i = 0; i < PULSE_SLOTS; i++) {
      this.pulses.push({
        x: 0.5,
        y: 0.5,
        maxRad: 0.36,
        age: 1,
        life: 1,
        amp: 0,
        r: 1,
        g: 1,
        b: 1,
      });
    }

    this.reseed(2026);
  }

  static async create(
    canvas: HTMLCanvasElement,
    options: MyceliumOptions = {},
  ): Promise<MyceliumWebGpuEngine> {
    if (!navigator.gpu) throw new Error("WebGPU unavailable");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("No Metal GPU adapter");
    const device = await adapter.requestDevice();
    const ctx = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
    if (!ctx) throw new Error("Could not acquire WebGPU context");
    const format = navigator.gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: "opaque" });
    return new MyceliumWebGpuEngine(canvas, device, ctx, format, options);
  }

  setOptions(next: MyceliumOptions): void {
    if (next.finish !== undefined) this.finish = next.finish;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    if (this.destroyed) return;
    const scale = Math.min(Math.max(dpr || 1, 1), 2);
    const w = Math.max(320, Math.round(cssW * scale));
    const h = Math.max(200, Math.round(cssH * scale));
    if (w !== this.width || h !== this.height || this.canvas.width !== w || this.canvas.height !== h) {
      this.width = w;
      this.height = h;
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  reseed(seedInit = 2026): void {
    if (this.destroyed) return;
    let seed = (seedInit >>> 0) || 2026;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const agentsInit = new Float32Array(AGENT_COUNT * 4);
    for (let i = 0; i < AGENT_COUNT; i++) {
      const o = i * 4;
      agentsInit[o] = (0.045 + rand() * 0.91) * MW;
      agentsInit[o + 1] = (0.05 + rand() * 0.90) * MH;
      agentsInit[o + 2] = rand() * Math.PI * 2;
      agentsInit[o + 3] = i % 10 < 5 ? 0 : i % 10 < 8 ? 1 : 2;
    }
    this.device.queue.writeBuffer(this.agentBuf, 0, agentsInit);

    const clearEnc = this.device.createCommandEncoder();
    clearEnc.clearBuffer(this.tBufA);
    clearEnc.clearBuffer(this.tBufB);
    this.device.queue.submit([clearEnc.finish()]);

    this.uploadBuffers(0);
    for (let s = 0; s < WARMUP_STEPS; s++) {
      this.simTime += 0.016;
      this.uniUpload[0] = MW;
      this.uniUpload[1] = MH;
      this.uniUpload[2] = this.simTime;
      this.uniUpload[3] = AGENT_COUNT;
      this.uniUpload[4] = this.finishCode();
      this.uniUpload[5] = 0;
      this.uniUpload[6] = 0;
      this.uniUpload[7] = 0;
      this.device.queue.writeBuffer(this.uniBuf, 0, this.uniUpload);

      const enc = this.device.createCommandEncoder();
      const useA = this.stepParity === 0;
      this.stepParity = 1 - this.stepParity;

      const c1 = enc.beginComputePass();
      c1.setPipeline(this.pAgent);
      c1.setBindGroup(0, useA ? this.bgA_A : this.bgA_B);
      c1.dispatchWorkgroups(Math.ceil(AGENT_COUNT / 128));
      c1.end();

      const c2 = enc.beginComputePass();
      c2.setPipeline(this.pDiff);
      c2.setBindGroup(0, useA ? this.bgD_A2B : this.bgD_B2A);
      c2.dispatchWorkgroups(Math.ceil(MW / 16), Math.ceil(MH / 16));
      c2.end();

      this.device.queue.submit([enc.finish()]);
    }
  }

  injectSignal(sig: ClassifiedSignal): void {
    if (this.destroyed) return;
    const now = performance.now();
    const sx = Math.max(0.11, Math.min(0.89, sig.seedX));
    const sy = Math.max(0.11, Math.min(0.89, sig.seedY));

    // Heavily rate-limit Ambient Presence (20001) & Typing (20002) into dedicated
    // whisper-quiet slots 14 & 15 so they NEVER dominate Hero activity
    if (sig.priority === "ambient") {
      if (sig.lane === "pulse") {
        if (now - this.lastPresenceMs < 950) return;
        this.lastPresenceMs = now;
        const slot = this.attractors[14];
        slot.x = sx;
        slot.y = sy;
        slot.str = Math.min(0.42, Math.max(slot.str, 0.22));
        slot.kind = 0;
        slot.hold = 0.6;
      } else {
        if (now - this.lastTypingMs < 380) return;
        this.lastTypingMs = now;
        const slot = this.attractors[15];
        slot.x = sx;
        slot.y = sy;
        slot.str = Math.min(0.58, Math.max(slot.str, 0.34));
        slot.kind = 0;
        slot.hold = 0.8;
      }
      return;
    }

    // HERO EVENTS: Messages (9), Artifacts (45010), Canvas (40100), Reactions (7),
    // User Status (30315), Add member (9000), System/Profile/Edit, Private/DMs (1059),
    // Agent turns (44200 / 30177) — drive both sustained organic hub attraction AND
    // vein-masked bioluminescent nerve impulses traveling cleanly along the filaments!
    this.heroEnergy = Math.min(1.0, this.heroEnergy + 0.32);

    let chosen: AttractorSlot | null = null;
    for (let i = 0; i < 14; i++) {
      const a = this.attractors[i];
      const dx = a.x - sx;
      const dy = a.y - sy;
      if (dx * dx + dy * dy < 0.0045) {
        chosen = a;
        break;
      }
    }
    if (!chosen) {
      chosen = this.attractors[this.nextHeroAttractor];
      this.nextHeroAttractor = (this.nextHeroAttractor + 1) % 14;
      chosen.x = sx;
      chosen.y = sy;
    }
    const boost =
      sig.lane === "artifact" || sig.lane === "agent"
        ? 2.1
        : sig.lane === "private" || sig.lane === "message"
          ? 1.9
          : 1.55;
    chosen.str = Math.min(2.6, Math.max(chosen.str, 1.05) + boost * 0.52);
    chosen.kind = sig.lane === "agent" ? 1 : sig.lane === "private" ? 2 : 0;
    chosen.hold = 2.6;

    const p = this.pulses[this.nextPulse];
    this.nextPulse = (this.nextPulse + 1) % PULSE_SLOTS;
    p.x = sx;
    p.y = sy;
    p.maxRad =
      sig.lane === "artifact"
        ? 0.44
        : sig.lane === "message" || sig.lane === "agent"
          ? 0.38
          : sig.lane === "private"
            ? 0.34
            : 0.28;
    p.age = 0;
    p.life = sig.lane === "artifact" || sig.lane === "agent" ? 3.2 : 2.5;
    p.amp = sig.lane === "reaction" || sig.lane === "status" ? 0.95 : 1.25;
    p.r = sig.r;
    p.g = sig.g;
    p.b = sig.b;
  }

  private finishCode(): number {
    return this.finish === "gilded" ? 1 : this.finish === "biolume" ? 2 : 0;
  }

  private uploadBuffers(dt: number): void {
    for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
      const a = this.attractors[i];
      if (dt > 0) {
        if (a.hold > 0) {
          a.hold = Math.max(0, a.hold - dt);
        } else {
          const floor = !a.isAmbient && i < 8 ? 0.32 : 0;
          a.str = floor + (a.str - floor) * Math.exp(-dt * 0.32);
        }
      }
      const o = i * 4;
      this.attUpload[o] = a.x;
      this.attUpload[o + 1] = a.y;
      this.attUpload[o + 2] = a.str;
      this.attUpload[o + 3] = a.kind;
    }

    for (let i = 0; i < PULSE_SLOTS; i++) {
      const p = this.pulses[i];
      if (dt > 0 && p.age < p.life) {
        p.age = Math.min(p.life, p.age + dt);
      }
      const frac = p.life > 0 ? Math.min(1, p.age / p.life) : 1;
      const easeOut = 1 - Math.pow(1 - frac, 2.0);
      const curRad = 0.015 + (p.maxRad - 0.015) * easeOut;
      const env = frac >= 1 ? 0 : Math.sin(Math.min(1, frac * 4.0) * Math.PI * 0.5) * Math.pow(1 - frac, 1.45);
      const o = i * 8;
      this.pulseUpload[o] = p.x;
      this.pulseUpload[o + 1] = p.y;
      this.pulseUpload[o + 2] = curRad;
      this.pulseUpload[o + 3] = frac;
      this.pulseUpload[o + 4] = p.r;
      this.pulseUpload[o + 5] = p.g;
      this.pulseUpload[o + 6] = p.b;
      this.pulseUpload[o + 7] = p.amp * env;
    }

    this.device.queue.writeBuffer(this.attBuf, 0, this.attUpload);
    this.device.queue.writeBuffer(this.pulseBuf, 0, this.pulseUpload);
  }

  getLastFrameMs(): number {
    return this.lastFrameMs;
  }

  renderFrame(nowMs: number): void {
    if (this.destroyed) return;
    const t0 = performance.now();
    const dt = this.lastNow > 0 ? Math.min(0.05, Math.max(0.004, (nowMs - this.lastNow) / 1000)) : 0.016;
    this.lastNow = nowMs;
    this.simTime += dt;
    this.heroEnergy *= Math.exp(-dt * 1.1);

    this.uploadBuffers(dt);

    this.uniUpload[0] = MW;
    this.uniUpload[1] = MH;
    this.uniUpload[2] = this.simTime;
    this.uniUpload[3] = AGENT_COUNT;
    this.uniUpload[4] = this.finishCode();
    this.uniUpload[5] = this.heroEnergy;
    this.uniUpload[6] = 0;
    this.uniUpload[7] = 0;
    this.device.queue.writeBuffer(this.uniBuf, 0, this.uniUpload);

    const enc = this.device.createCommandEncoder();
    const useA = this.stepParity === 0;
    this.stepParity = 1 - this.stepParity;

    const c1 = enc.beginComputePass();
    c1.setPipeline(this.pAgent);
    c1.setBindGroup(0, useA ? this.bgA_A : this.bgA_B);
    c1.dispatchWorkgroups(Math.ceil(AGENT_COUNT / 128));
    c1.end();

    const c2 = enc.beginComputePass();
    c2.setPipeline(this.pDiff);
    c2.setBindGroup(0, useA ? this.bgD_A2B : this.bgD_B2A);
    c2.dispatchWorkgroups(Math.ceil(MW / 16), Math.ceil(MH / 16));
    c2.end();

    const rp = enc.beginRenderPass({
      colorAttachments: [
        {
          view: this.ctx.getCurrentTexture().createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0.002, g: 0.003, b: 0.005, a: 1 },
        },
      ],
    });
    rp.setPipeline(this.pRen);
    rp.setBindGroup(0, useA ? this.bgRenB : this.bgRenA);
    rp.draw(3);
    rp.end();

    this.device.queue.submit([enc.finish()]);
    this.lastFrameMs = performance.now() - t0;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      this.agentBuf.destroy();
      this.tBufA.destroy();
      this.tBufB.destroy();
      this.uniBuf.destroy();
      this.attBuf.destroy();
      this.pulseBuf.destroy();
      this.ctx.unconfigure();
    } catch {
      // ignore teardown errors
    }
  }
}
