// Apple Metal / WebGPU Sculpted Obsidian Glass Relief (Mycelium) engine for Buzz Vizz.
// Pure M4 Tandem OLED liquid-black glass & liquid-chrome Cauchy chromatic dispersion
// driven by a 180,000-agent toroidal GPU compute Physarum simulation using peak-preferred
// (Goldilocks) chemotaxis so chambers remain perpetually rich, organic, and interconnected
// when calm — never collapsing into two strings and needing no manual reseed.
// High-signal Hero events (Messages, Artifacts, Canvas, Reactions, User Status, Private/DMs,
// Agent turns) pour organic liquid-glass blooms straight into the living field, while
// high-frequency Presence & Typing stay whisper-subtle so they never dominate.

import type { ClassifiedSignal } from "./art-metal-events";

const GPU_TEX_TEXTURE_BINDING = 0x04;
const GPU_TEX_RENDER_ATTACHMENT = 0x10;
const GPU_BUF_COPY_DST = 0x08;
const GPU_BUF_UNIFORM = 0x40;
const GPU_BUF_STORAGE = 0x80;

export type MyceliumFinish = "oled-prism" | "mercury" | "ember";

export interface MyceliumOptions {
  finish?: MyceliumFinish;
}

const MW = 960;
const MH = 600;
const AGENT_COUNT = 180_000;
const ATTRACTOR_SLOTS = 12; // Hero event organic swirls & blooms (Presence/Typing never evict these)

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

// Monumental toroidal Physarum with Goldilocks peak-preferred chemotaxis + gentle explorer renewal:
// prevents Ostwald-ripening collapse into two strings even after thousands of calm frames!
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
};

struct HeroBloom {
  x: f32,
  y: f32,
  str: f32,
  rad: f32,
};

@group(0) @binding(0) var<storage, read_write> agents: array<Agent>;
@group(0) @binding(1) var<storage, read_write> trail: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> u: MParams;
@group(0) @binding(3) var<storage, read> blooms: array<HeroBloom>;

fn hash(n: u32) -> f32 {
  var x = n;
  x = (x ^ 61u) ^ (x >> 16u);
  x = x + (x << 3u);
  x = x ^ (x >> 4u);
  x = x * 0x27d4eb2du;
  x = x ^ (x >> 15u);
  return f32(x) / 4294967295.0;
}

// Humped Goldilocks preference curve: peaks at medium wall density (~1.65) and gently drops
// on over-saturated trunks, mathematically preventing coarsening into two thick strings!
fn samplePref(px: f32, py: f32, iw: i32, ih: i32) -> f32 {
  let ix = ((i32(px) % iw) + iw) % iw;
  let iy = ((i32(py) % ih) + ih) % ih;
  let t = trail[u32(iy * iw + ix)];
  let raw = t.r + t.g + t.b;
  return raw * exp(-raw * 0.60);
}

@compute @workgroup_size(128)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= u32(u.count)) { return; }
  let iw = i32(u.w);
  let ih = i32(u.h);
  var a = agents[idx];

  let rnd = hash(idx * 1973u + u32(u.time * 1000.0));

  // Subtle constant explorer trickle (~3% of agents/sec) gently breathes life into quiet voids
  // so chambers stay balanced and lush indefinitely without needing manual reseeding
  if (rnd < 0.00055) {
    let r2 = hash(idx * 7919u + u32(u.time * 1337.0));
    let r3 = hash(idx * 4211u + u32(u.time * 2713.0));
    a.x = r2 * u.w;
    a.y = r3 * u.h;
    a.ang = hash(idx * 9137u + u32(u.time * 719.0)) * 6.2831853;
  }

  // Monumental architectural sensor scale (sDist 40..48) -> sweeping curved M4 OLED glass vaults
  let sDist = select(46.0, 34.0, a.kind >= 1.5);
  let sAng = 0.58;
  let vF = samplePref(a.x + cos(a.ang) * sDist, a.y + sin(a.ang) * sDist, iw, ih);
  let vL = samplePref(a.x + cos(a.ang - sAng) * sDist, a.y + sin(a.ang - sAng) * sDist, iw, ih);
  let vR = samplePref(a.x + cos(a.ang + sAng) * sDist, a.y + sin(a.ang + sAng) * sDist, iw, ih);

  let turn = 0.21;
  if (vF > vL && vF > vR) {
    a.ang += (rnd - 0.5) * 0.04;
  } else if (vL > vR) {
    a.ang -= turn * (0.75 + 0.35 * rnd);
  } else if (vR > vL) {
    a.ang += turn * (0.75 + 0.35 * rnd);
  } else {
    a.ang += (rnd - 0.5) * 0.32;
  }

  // Hero events gently bend & swirl nearby liquid-glass paths into fresh curved chambers
  let uv = vec2(a.x / u.w, a.y / u.h);
  for (var k: u32 = 0u; k < 12u; k = k + 1u) {
    let bl = blooms[k];
    if (bl.str <= 0.03) { continue; }
    var d = vec2(bl.x - uv.x, bl.y - uv.y);
    if (d.x > 0.5) { d.x -= 1.0; } else if (d.x < -0.5) { d.x += 1.0; }
    if (d.y > 0.5) { d.y -= 1.0; } else if (d.y < -0.5) { d.y += 1.0; }
    let dist2 = dot(d, d) + 0.018;
    if (dist2 < 0.16) {
      // Tangential swirl around the Hero bloom carves a lush new curved obsidian chamber
      let goalAng = atan2(d.y, d.x) + 1.18;
      let diff = atan2(sin(goalAng - a.ang), cos(goalAng - a.ang));
      a.ang += diff * clamp(bl.str * 0.0065 / dist2, 0.0, 0.18);
    }
  }

  let speed = 2.20;
  a.x = (a.x + cos(a.ang) * speed + u.w) % u.w;
  a.y = (a.y + sin(a.ang) * speed + u.h) % u.h;
  agents[idx] = a;

  let ix = clamp(i32(a.x), 0, iw - 1);
  let iy = clamp(i32(a.y), 0, ih - 1);
  let cell = u32(iy * iw + ix);
  var dep = vec4(0.055, 0.085, 0.11, 0.0);
  if (a.kind > 0.5 && a.kind < 1.5) {
    dep = vec4(0.125, 0.075, 0.025, 0.0);
  } else if (a.kind >= 1.5) {
    dep = vec4(0.075, 0.045, 0.13, 0.0);
  }
  trail[cell] = min(vec4(3.2), trail[cell] + dep);
}
`;

// Wide stride-2 diffusion pass + direct organic liquid-glass pour from Hero events
const MYC_DIFFUSE_WGSL = /* wgsl */ `
struct MParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
};

struct HeroBloom {
  x: f32,
  y: f32,
  str: f32,
  rad: f32,
};

@group(0) @binding(0) var<storage, read> trailIn: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> trailOut: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> u: MParams;
@group(0) @binding(3) var<storage, read> blooms: array<HeroBloom>;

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
      let sx = ((x + dx * 2) % iw + iw) % iw;
      let sy = ((y + dy * 2) % ih + ih) % ih;
      let wt = select(1.0, 4.0, dx == 0 && dy == 0);
      sum += trailIn[u32(sy * iw + sx)] * wt;
    }
  }
  var val = (sum / 12.0) * 0.962;

  // Pour soft organic annular obsidian-glass energy directly into the living trail field
  // whenever a Hero event arrives (Messages, Artifacts, Reactions, Status, Private, Agents)
  let uv = vec2(f32(x) / u.w, f32(y) / u.h);
  let asp = u.w / u.h;
  for (var k: u32 = 0u; k < 12u; k = k + 1u) {
    let bl = blooms[k];
    if (bl.str <= 0.04) { continue; }
    var d = vec2((uv.x - bl.x) * asp, uv.y - bl.y);
    if (d.x > 0.5 * asp) { d.x -= asp; } else if (d.x < -0.5 * asp) { d.x += asp; }
    if (d.y > 0.5) { d.y -= 1.0; } else if (d.y < -0.5) { d.y += 1.0; }
    let dist = length(d);
    if (dist < bl.rad + 0.08) {
      // Softly carve an organic dark chamber center and deposit a curved liquid-glass rim
      let rim = exp(-pow((dist - bl.rad) / 0.026, 2.0)) * bl.str * 0.085;
      let hollow = exp(-pow(dist / max(0.022, bl.rad * 0.62), 2.0)) * bl.str * 0.045;
      val = clamp(val + vec4(rim, rim * 0.95, rim * 1.05, 0.0) - vec4(hollow), vec4(0.0), vec4(3.2));
    }
  }

  trailOut[u32(y * iw + x)] = val;
}
`;

// Pack storage trail buffer into rgba16float texture for smooth Gaussian glass sculpting
const PACK_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct MParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
};
@group(0) @binding(0) var<storage, read> trail: array<vec4<f32>>;
@group(0) @binding(1) var<uniform> u: MParams;

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let iw = i32(u.w);
  let ih = i32(u.h);
  let x = clamp(i32(inp.uv.x * u.w), 0, iw - 1);
  let y = clamp(i32(inp.uv.y * u.h), 0, ih - 1);
  let t = trail[u32(y * iw + x)];
  let energy = t.r + t.g + t.b;
  return vec4(energy, t.r, t.g, t.b);
}
`;

// Separable 11-tap Gaussian blur to sculpt silky blown-glass elevation with zero grain
const BLUR_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct BParams {
  dx: f32,
  dy: f32,
  _a: f32,
  _b: f32,
};
@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var<uniform> b: BParams;

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let st = vec2(b.dx, b.dy);
  var acc = textureSample(srcTex, lin, inp.uv) * 0.16210282;
  acc += (textureSample(srcTex, lin, inp.uv + st * 1.45) + textureSample(srcTex, lin, inp.uv - st * 1.45)) * 0.148;
  acc += (textureSample(srcTex, lin, inp.uv + st * 3.25) + textureSample(srcTex, lin, inp.uv - st * 3.25)) * 0.118;
  acc += (textureSample(srcTex, lin, inp.uv + st * 5.25) + textureSample(srcTex, lin, inp.uv - st * 5.25)) * 0.082;
  acc += (textureSample(srcTex, lin, inp.uv + st * 7.50) + textureSample(srcTex, lin, inp.uv - st * 7.50)) * 0.048;
  acc += (textureSample(srcTex, lin, inp.uv + st * 10.0) + textureSample(srcTex, lin, inp.uv - st * 10.0)) * 0.023;
  return acc;
}
`;

// Pure M4 Tandem OLED Sculpted Obsidian Glass & Liquid Chrome Prismatic Dispersion Shader
const OLED_RELIEF_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct RParams {
  tx: f32,
  ty: f32,
  time: f32,
  finishCode: f32,
  energyLoad: f32,
  _p0: f32,
  _p1: f32,
  _p2: f32,
};
@group(0) @binding(0) var fieldTex: texture_2d<f32>;
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var<uniform> u: RParams;

fn hash21(p: vec2<f32>) -> f32 {
  let p3 = fract(vec3(p.xyx) * 0.1031);
  let d = dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z + d);
}

// C2-continuous quintic smoothstep eliminates any 1px second-derivative rim seam
fn quinticStep(edge0: f32, edge1: f32, x: f32) -> f32 {
  let t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

fn glassHeight(uv: vec2<f32>) -> f32 {
  let raw = textureSample(fieldTex, lin, uv).r;
  let e = 1.0 - exp(-raw * 0.62);
  return quinticStep(0.06, 0.74, e);
}

fn studioStrip(val: f32, center: f32, width: f32) -> f32 {
  return exp(-pow((val - center) / width, 2.0));
}

// Monotone physical Cauchy dispersion (strictly ordered R/G/B -> zero magenta artifacts!)
fn dispersedStrip(coord: f32, center: f32, width: f32, disp: f32, finishCode: f32) -> vec3<f32> {
  if (finishCode > 0.5 && finishCode < 1.5) {
    // Mercury: pure architectural monochrome liquid-silver chrome on OLED black
    let m = studioStrip(coord, center, width);
    return vec3(m * 1.38, m * 1.42, m * 1.50);
  }
  let r = studioStrip(coord + disp, center, width);
  let g = studioStrip(coord, center, width * 0.96);
  let b = studioStrip(coord - disp, center, width);
  let white = min(r, min(g, b));

  if (finishCode >= 1.5) {
    // Ember: volcanic obsidian glass with molten 24k gold, tangerine fire & deep royal indigo
    let warm = max(0.0, r - b) * vec3(1.85, 0.52, 0.02) + max(0.0, min(r, g) - b) * vec3(1.45, 0.98, 0.08);
    let deep = max(0.0, b - r) * vec3(0.45, 0.14, 1.35) + max(0.0, min(b, g) - r) * vec3(0.95, 0.42, 0.20);
    return vec3(white * 1.35, white * 1.18, white * 0.92) + warm * 1.12 + deep * 0.85;
  }

  // OLED Prism (M4 Pro signature): cobalt blue -> electric cyan -> blinding white -> molten gold -> tangerine
  let warm = max(0.0, r - b) * vec3(1.58, 0.58, 0.02) + max(0.0, min(r, g) - b) * vec3(1.28, 0.96, 0.08);
  let cool = max(0.0, b - r) * vec3(0.02, 0.42, 1.88) + max(0.0, min(b, g) - r) * vec3(0.08, 0.94, 1.38);
  return vec3(white * 1.48) + warm * 1.08 + cool * 1.08;
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let uv = inp.uv;
  let ex = vec2(u.tx * 1.7, 0.0);
  let ey = vec2(0.0, u.ty * 1.7);

  let hC = glassHeight(uv);
  let hL = glassHeight(uv - ex);
  let hR = glassHeight(uv + ex);
  let hB = glassHeight(uv - ey);
  let hT = glassHeight(uv + ey);

  let gx = (hR - hL) * 4.6;
  let gy = (hT - hB) * 4.6;
  let gMag = length(vec2(gx, gy));

  let N = normalize(vec3(-gx, -gy, 0.28));
  let V = vec3(0.0, 0.0, 1.0);
  let R = reflect(-V, N);

  // Obsidian Fresnel: flat voids & flat plateau interiors stay TRUE PITCH-BLACK (#000000)!
  let fresnel = pow(1.0 - clamp(N.z, 0.0, 1.0), 1.95);
  let slopeMask = quinticStep(0.03, 0.26, gMag);

  // Subtle slow studio rig rotation + live Hero event dispersion surge
  let angT = u.time * 0.10;
  let ca = cos(angT);
  let sa = sin(angT);
  let rx = R.x * ca - R.y * sa;
  let ry = R.x * sa + R.y * ca;

  let disp = (0.055 + 0.088 * smoothstep(0.24, 0.95, gMag)) * (1.0 + u.energyLoad * 0.34);

  let topBar = dispersedStrip(ry,  0.66, 0.115, disp, u.finishCode) * smoothstep(0.96, 0.12, abs(rx));
  let botBar = dispersedStrip(-ry, 0.64, 0.115, disp, u.finishCode) * smoothstep(0.96, 0.12, abs(rx));
  let sideL  = dispersedStrip(-rx, 0.74, 0.095, disp * 1.15, u.finishCode) * smoothstep(0.88, 0.15, abs(ry));
  let sideR  = dispersedStrip(rx,  0.74, 0.095, disp * 1.15, u.finishCode) * smoothstep(0.88, 0.15, abs(ry));

  // Silky brushed-chrome silver shoulder gradient
  let shoulder = smoothstep(0.08, 0.42, gMag) * smoothstep(1.38, 0.55, gMag);
  let chromeSweep = pow(max(0.0, abs(dot(N.xy, normalize(vec2(0.22, 0.97))))), 2.4) * shoulder;
  let crest = exp(-pow((hC - 0.50) / 0.16, 2.0)) * pow(fresnel, 2.2) * 0.62;

  let boost = 1.0 + u.energyLoad * 0.35;
  var col = (
    (topBar * 1.25 + botBar * 1.15 + sideL * 0.92 + sideR * 0.92) * (0.28 + 0.95 * fresnel) * boost
    + vec3(0.94, 0.96, 1.0) * (chromeSweep * 0.50 + crest)
  ) * slopeMask;

  var mapped = aces(col * 1.10);
  mapped = max(vec3(0.0), mapped - vec3(0.004));
  mapped = clamp(mapped + (hash21(inp.pos.xy) - 0.5) / 255.0, vec3(0.0), vec3(1.0));
  return vec4(mapped, 1.0);
}
`;

interface HeroBloomSlot {
  x: number;
  y: number;
  str: number;
  rad: number;
  targetRad: number;
  age: number;
}

export class MyceliumWebGpuEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly device: GPUDevice;
  private readonly ctx: GPUCanvasContext;
  private readonly lin: GPUSampler;

  private readonly pAgent: GPUComputePipeline;
  private readonly pDiff: GPUComputePipeline;
  private readonly pPack: GPURenderPipeline;
  private readonly pBlur: GPURenderPipeline;
  private readonly pRen: GPURenderPipeline;

  private readonly agentBuf: GPUBuffer;
  private readonly tBufA: GPUBuffer;
  private readonly tBufB: GPUBuffer;
  private readonly uniBuf: GPUBuffer;
  private readonly bloomBuf: GPUBuffer;
  private readonly uBH1: GPUBuffer;
  private readonly uBV1: GPUBuffer;
  private readonly uBH2: GPUBuffer;
  private readonly uBV2: GPUBuffer;
  private readonly uRen: GPUBuffer;

  private readonly fieldA: GPUTexture;
  private readonly fieldB: GPUTexture;

  private readonly bgA_A: GPUBindGroup;
  private readonly bgD_A2B: GPUBindGroup;
  private readonly bgA_B: GPUBindGroup;
  private readonly bgD_B2A: GPUBindGroup;
  private readonly bgPackA: GPUBindGroup;
  private readonly bgPackB: GPUBindGroup;
  private readonly bgBH1: GPUBindGroup;
  private readonly bgBV1: GPUBindGroup;
  private readonly bgBH2: GPUBindGroup;
  private readonly bgBV2: GPUBindGroup;
  private readonly bgRen: GPUBindGroup;

  private readonly blooms: HeroBloomSlot[] = [];
  private readonly bloomUpload = new Float32Array(ATTRACTOR_SLOTS * 4);
  private readonly uniUpload = new Float32Array(4);
  private readonly renUpload = new Float32Array(8);

  private lastAmbientAt = 0;
  private stepParity = 0;
  private finish: MyceliumFinish = "oled-prism";
  private width = 960;
  private height = 600;
  private simTime = 2.0;
  private lastNow = 0;
  private energyLoad = 0.08;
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
    this.finish = options.finish ?? "oled-prism";

    this.lin = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "repeat",
      addressModeV: "repeat",
    });

    this.pAgent = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: MYC_AGENT_WGSL }), entryPoint: "cs_main" },
    });
    this.pDiff = device.createComputePipeline({
      layout: "auto",
      compute: { module: device.createShaderModule({ code: MYC_DIFFUSE_WGSL }), entryPoint: "cs_main" },
    });

    const mkPipe = (code: string, fmt: GPUTextureFormat = "rgba16float") => {
      const mod = device.createShaderModule({ code });
      return device.createRenderPipeline({
        layout: "auto",
        vertex: { module: mod, entryPoint: "vs_main" },
        fragment: { module: mod, entryPoint: "fs_main", targets: [{ format: fmt }] },
        primitive: { topology: "triangle-list" },
      });
    };

    this.pPack = mkPipe(PACK_WGSL);
    this.pBlur = mkPipe(BLUR_WGSL);
    this.pRen = mkPipe(OLED_RELIEF_WGSL, format);

    this.agentBuf = device.createBuffer({
      size: AGENT_COUNT * 4 * 4,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });
    const trailBytes = MW * MH * 16;
    this.tBufA = device.createBuffer({ size: trailBytes, usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST });
    this.tBufB = device.createBuffer({ size: trailBytes, usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST });
    this.uniBuf = device.createBuffer({ size: 16, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST });
    this.bloomBuf = device.createBuffer({
      size: ATTRACTOR_SLOTS * 16,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });

    const mkBlurBuf = (dx: number, dy: number) => {
      const b = device.createBuffer({ size: 16, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST });
      device.queue.writeBuffer(b, 0, new Float32Array([dx, dy, 0, 0]));
      return b;
    };
    this.uBH1 = mkBlurBuf(1.3 / MW, 0);
    this.uBV1 = mkBlurBuf(0, 1.3 / MH);
    this.uBH2 = mkBlurBuf(2.6 / MW, 0);
    this.uBV2 = mkBlurBuf(0, 2.6 / MH);
    this.uRen = device.createBuffer({ size: 32, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST });

    const mkField = () =>
      device.createTexture({
        size: [MW, MH],
        format: "rgba16float",
        usage: GPU_TEX_RENDER_ATTACHMENT | GPU_TEX_TEXTURE_BINDING,
      });
    this.fieldA = mkField();
    this.fieldB = mkField();

    this.bgA_A = device.createBindGroup({
      layout: this.pAgent.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.agentBuf } },
        { binding: 1, resource: { buffer: this.tBufA } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.bloomBuf } },
      ],
    });
    this.bgD_A2B = device.createBindGroup({
      layout: this.pDiff.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufA } },
        { binding: 1, resource: { buffer: this.tBufB } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.bloomBuf } },
      ],
    });
    this.bgA_B = device.createBindGroup({
      layout: this.pAgent.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.agentBuf } },
        { binding: 1, resource: { buffer: this.tBufB } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.bloomBuf } },
      ],
    });
    this.bgD_B2A = device.createBindGroup({
      layout: this.pDiff.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufB } },
        { binding: 1, resource: { buffer: this.tBufA } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.bloomBuf } },
      ],
    });

    this.bgPackA = device.createBindGroup({
      layout: this.pPack.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufA } },
        { binding: 1, resource: { buffer: this.uniBuf } },
      ],
    });
    this.bgPackB = device.createBindGroup({
      layout: this.pPack.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufB } },
        { binding: 1, resource: { buffer: this.uniBuf } },
      ],
    });

    const mkBlurBG = (tex: GPUTexture, buf: GPUBuffer) =>
      device.createBindGroup({
        layout: this.pBlur.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: tex.createView() },
          { binding: 1, resource: this.lin },
          { binding: 2, resource: { buffer: buf } },
        ],
      });
    this.bgBH1 = mkBlurBG(this.fieldA, this.uBH1);
    this.bgBV1 = mkBlurBG(this.fieldB, this.uBV1);
    this.bgBH2 = mkBlurBG(this.fieldA, this.uBH2);
    this.bgBV2 = mkBlurBG(this.fieldB, this.uBV2);

    this.bgRen = device.createBindGroup({
      layout: this.pRen.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.fieldA.createView() },
        { binding: 1, resource: this.lin },
        { binding: 2, resource: { buffer: this.uRen } },
      ],
    });

    for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
      this.blooms.push({
        x: 0.5,
        y: 0.5,
        str: 0,
        rad: 0.06,
        targetRad: 0.14,
        age: 10,
      });
    }

    this.reseed(8088);
    // Warm up directly into the monumental Goldilocks sculpted-glass chamber equilibrium
    this.warmup(240);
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

  reseed(seedInit = Math.floor(Math.random() * 1_000_000)): void {
    if (this.destroyed) return;
    let seed = (seedInit >>> 0) || 8088;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const agentsInit = new Float32Array(AGENT_COUNT * 4);
    for (let i = 0; i < AGENT_COUNT; i++) {
      const o = i * 4;
      agentsInit[o] = rand() * MW;
      agentsInit[o + 1] = rand() * MH;
      agentsInit[o + 2] = rand() * Math.PI * 2;
      agentsInit[o + 3] = i % 10 < 5 ? 0 : i % 10 < 8 ? 1 : 2;
    }
    this.device.queue.writeBuffer(this.agentBuf, 0, agentsInit);

    const enc = this.device.createCommandEncoder();
    enc.clearBuffer(this.tBufA);
    enc.clearBuffer(this.tBufB);
    this.device.queue.submit([enc.finish()]);
  }

  private warmup(steps: number): void {
    this.bloomUpload.fill(0);
    this.device.queue.writeBuffer(this.bloomBuf, 0, this.bloomUpload);
    for (let s = 0; s < steps; s++) {
      this.uniUpload[0] = MW;
      this.uniUpload[1] = MH;
      this.uniUpload[2] = s * 0.016;
      this.uniUpload[3] = AGENT_COUNT;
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

  /** Pick the weakest/oldest Hero bloom slot so active organic chamber blooms never abruptly vanish. */
  private pickBloomSlot(start: number, end: number): HeroBloomSlot {
    let best = this.blooms[start];
    for (let i = start + 1; i < end; i++) {
      const b = this.blooms[i];
      if (b.str < best.str - 0.05 || (Math.abs(b.str - best.str) <= 0.05 && b.age > best.age)) {
        best = b;
      }
    }
    return best;
  }

  injectSignal(sig: ClassifiedSignal): void {
    if (this.destroyed) return;

    if (sig.priority === "hero") {
      // Hero events (Messages, Artifacts, Canvas, Reactions, Status, Private/DMs, Agent turns)
      // pour an expanding organic obsidian-glass chamber directly into the living trail field!
      const slot = this.pickBloomSlot(0, ATTRACTOR_SLOTS - 1);
      slot.x = sig.seedX;
      slot.y = sig.seedY;
      slot.str = Math.min(2.6, 1.45 + sig.energy * 1.15);
      slot.rad = 0.032;
      slot.targetRad =
        sig.lane === "message"
          ? 0.165
          : sig.lane === "artifact"
            ? 0.145
            : sig.lane === "status"
              ? 0.185
              : sig.lane === "reaction"
                ? 0.105
                : 0.135;
      slot.age = 0;
      this.energyLoad = Math.min(1.0, this.energyLoad + sig.energy * 0.24);
    } else {
      // Presence (53/s) & Typing (19/s): heavily rate-limited whisper in the single last slot
      // so they NEVER dominate the organic chamber sculpting!
      const now = performance.now();
      const cooldown = sig.lane === "typing" ? 380 : 950;
      if (now - this.lastAmbientAt < cooldown) return;
      this.lastAmbientAt = now;

      const slot = this.blooms[ATTRACTOR_SLOTS - 1];
      slot.x = sig.seedX;
      slot.y = sig.seedY;
      slot.str = sig.lane === "typing" ? 0.36 : 0.18;
      slot.rad = 0.025;
      slot.targetRad = 0.075;
      slot.age = 0;
      this.energyLoad = Math.min(1.0, this.energyLoad + 0.015);
    }
  }

  getLastFrameMs(): number {
    return this.lastFrameMs;
  }

  private drawPass(
    enc: GPUCommandEncoder,
    view: GPUTextureView,
    pipe: GPURenderPipeline,
    bg: GPUBindGroup,
  ): void {
    const pass = enc.beginRenderPass({
      colorAttachments: [
        {
          view,
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    });
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bg);
    pass.draw(3);
    pass.end();
  }

  renderFrame(nowMs: number): void {
    if (this.destroyed) return;
    const t0 = performance.now();
    const dt = this.lastNow > 0 ? Math.min(0.05, Math.max(0.004, (nowMs - this.lastNow) / 1000)) : 0.016;
    this.lastNow = nowMs;
    this.simTime += dt;
    this.energyLoad = Math.max(0.04, this.energyLoad * Math.exp(-dt * 0.45));

    for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
      const b = this.blooms[i];
      if (b.str > 0.005) {
        b.age += dt;
        // Slowly expand the poured organic glass chamber, then relax gracefully over ~4 seconds
        b.rad += (b.targetRad - b.rad) * (1 - Math.exp(-dt * 1.45));
        const decay = i < ATTRACTOR_SLOTS - 1 ? 0.42 : 0.95;
        b.str *= Math.exp(-dt * decay);
        if (b.str < 0.01) b.str = 0;
      }
      const o = i * 4;
      this.bloomUpload[o] = b.x;
      this.bloomUpload[o + 1] = b.y;
      this.bloomUpload[o + 2] = b.str;
      this.bloomUpload[o + 3] = b.rad;
    }

    this.uniUpload[0] = MW;
    this.uniUpload[1] = MH;
    this.uniUpload[2] = this.simTime;
    this.uniUpload[3] = AGENT_COUNT;

    const finishCode = this.finish === "mercury" ? 1 : this.finish === "ember" ? 2 : 0;
    this.renUpload[0] = 1 / MW;
    this.renUpload[1] = 1 / MH;
    this.renUpload[2] = this.simTime;
    this.renUpload[3] = finishCode;
    this.renUpload[4] = this.energyLoad;
    this.renUpload[5] = 0;
    this.renUpload[6] = 0;
    this.renUpload[7] = 0;

    this.device.queue.writeBuffer(this.uniBuf, 0, this.uniUpload);
    this.device.queue.writeBuffer(this.bloomBuf, 0, this.bloomUpload);
    this.device.queue.writeBuffer(this.uRen, 0, this.renUpload);

    const enc = this.device.createCommandEncoder();
    const useA = this.stepParity === 0;
    this.stepParity = 1 - this.stepParity;

    // 1. Goldilocks Physarum GPU compute step (180k agents)
    const c1 = enc.beginComputePass();
    c1.setPipeline(this.pAgent);
    c1.setBindGroup(0, useA ? this.bgA_A : this.bgA_B);
    c1.dispatchWorkgroups(Math.ceil(AGENT_COUNT / 128));
    c1.end();

    // 2. Wide diffusion + organic Hero bloom pour
    const c2 = enc.beginComputePass();
    c2.setPipeline(this.pDiff);
    c2.setBindGroup(0, useA ? this.bgD_A2B : this.bgD_B2A);
    c2.dispatchWorkgroups(Math.ceil(MW / 16), Math.ceil(MH / 16));
    c2.end();

    // 3. Pack trail -> rgba16float + 2-pass separable Gaussian sculpting
    this.drawPass(enc, this.fieldA.createView(), this.pPack, useA ? this.bgPackB : this.bgPackA);
    this.drawPass(enc, this.fieldB.createView(), this.pBlur, this.bgBH1);
    this.drawPass(enc, this.fieldA.createView(), this.pBlur, this.bgBV1);
    this.drawPass(enc, this.fieldB.createView(), this.pBlur, this.bgBH2);
    this.drawPass(enc, this.fieldA.createView(), this.pBlur, this.bgBV2);

    // 4. Pure M4 Tandem OLED Obsidian Glass & Liquid Chrome Prismatic Dispersion composite
    this.drawPass(enc, this.ctx.getCurrentTexture().createView(), this.pRen, this.bgRen);

    this.device.queue.submit([enc.finish()]);
    this.lastFrameMs = performance.now() - t0;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      this.fieldA.destroy();
      this.fieldB.destroy();
      for (const buf of [
        this.agentBuf,
        this.tBufA,
        this.tBufB,
        this.uniBuf,
        this.bloomBuf,
        this.uBH1,
        this.uBV1,
        this.uBH2,
        this.uBV2,
        this.uRen,
      ]) {
        buf.destroy();
      }
      this.ctx.unconfigure();
    } catch {
      // ignore teardown errors
    }
  }
}
