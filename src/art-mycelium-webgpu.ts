// Apple Metal / WebGPU Living Mycelium engine for Buzz Vizz.
// 220,000-agent GPU compute Physarum vascular network with 16 live relay
// attractors (open channels, agents, encrypted DMs & private channels),
// interactive pointer attraction, ping-pong 3x3 diffusion/decay compute pass,
// and filmic HDR capillary tone mapping.

import type { ClassifiedSignal } from "./art-metal-events";

const GPU_BUF_COPY_DST = 0x08;
const GPU_BUF_UNIFORM = 0x40;
const GPU_BUF_STORAGE = 0x80;

export type MyceliumPalette = "gilded" | "biolume" | "alabaster";

export interface MyceliumOptions {
  palette?: MyceliumPalette;
}

const MW = 960;
const MH = 600;
const AGENT_COUNT = 220_000;
const ATTRACTOR_SLOTS = 16;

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
  palette: f32,
  _p0: f32,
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

fn sampleTrail(px: f32, py: f32, iw: i32, ih: i32) -> f32 {
  let ix = clamp(i32(px), 0, iw - 1);
  let iy = clamp(i32(py), 0, ih - 1);
  let t = trail[u32(iy * iw + ix)];
  return t.r + t.g + t.b;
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

  let rnd = hash(idx * 1973u + u32(u.time * 1000.0));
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

  let uv = vec2(a.x / u.w, a.y / u.h);
  for (var k: u32 = 0u; k < 16u; k = k + 1u) {
    let at = attractors[k];
    if (at.str <= 0.02) { continue; }
    let d = vec2(at.x - uv.x, at.y - uv.y);
    let dist2 = dot(d, d) + 0.015;
    if (dist2 < 0.085) {
      let targetAng = atan2(d.y, d.x) + 0.34;
      let diff = atan2(sin(targetAng - a.ang), cos(targetAng - a.ang));
      a.ang += diff * (at.str * 0.009 / dist2) * 0.026;
    }
  }

  let speed = 1.65;
  a.x += cos(a.ang) * speed;
  a.y += sin(a.ang) * speed;

  if (a.x < 3.0 || a.x >= u.w - 3.0) {
    a.ang = 3.1415926 - a.ang;
    a.x = clamp(a.x, 3.0, u.w - 4.0);
  }
  if (a.y < 3.0 || a.y >= u.h - 3.0) {
    a.ang = -a.ang;
    a.y = clamp(a.y, 3.0, u.h - 4.0);
  }
  agents[idx] = a;

  let ix = clamp(i32(a.x), 0, iw - 1);
  let iy = clamp(i32(a.y), 0, ih - 1);
  let cell = u32(iy * iw + ix);
  var dep = vec4(0.055, 0.095, 0.135, 0.0); // human glacier-silver
  if (a.kind > 0.5 && a.kind < 1.5) {
    dep = vec4(0.145, 0.095, 0.028, 0.0);   // agent 24k gold-leaf
  } else if (a.kind >= 1.5) {
    dep = vec4(0.092, 0.048, 0.148, 0.0);   // private/DM amethyst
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
  palette: f32,
  _p0: f32,
  _p1: f32,
  _p2: f32,
};

@group(0) @binding(0) var<storage, read> trailIn: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> trailOut: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> u: MParams;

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
  trailOut[u32(y * iw + x)] = (sum / 8.0) * 0.942;
}
`;

const MYC_RENDER_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct MParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
  palette: f32,
  _p0: f32,
  _p1: f32,
  _p2: f32,
};

@group(0) @binding(0) var<storage, read> trail: array<vec4<f32>>;
@group(0) @binding(1) var<uniform> u: MParams;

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
  var hue = raw / max(energy, 0.001);
  if (u.palette > 0.5 && u.palette < 1.5) {
    // Biolume: deep ocean cyan, emerald & pearl
    hue = vec3(hue.g * 0.42 + hue.b * 0.20, hue.b * 0.92 + hue.r * 0.32, hue.r * 0.55 + hue.b * 0.95);
  } else if (u.palette >= 1.5) {
    // Alabaster: delicate warm silver-bone filigree
    hue = vec3(0.95, 0.96, 1.0);
  }
  let mappedE = 1.0 - exp(-energy * 0.65);
  let bg = vec3(0.008, 0.011, 0.018);
  var col = bg + hue * pow(mappedE, 1.25) * 1.65 + vec3(1.0, 0.96, 0.88) * pow(mappedE, 4.2) * 0.85;
  let vig = 1.0 - 0.30 * smoothstep(0.58, 1.38, length((inp.uv - 0.5) * 2.0));
  return vec4(aces(col * vig), 1.0);
}
`;

interface AttractorSlot {
  x: number;
  y: number;
  str: number;
  kind: number;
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

  private readonly bgA_A: GPUBindGroup;
  private readonly bgD_A2B: GPUBindGroup;
  private readonly bgA_B: GPUBindGroup;
  private readonly bgD_B2A: GPUBindGroup;
  private readonly bgRenA: GPUBindGroup;
  private readonly bgRenB: GPUBindGroup;

  private readonly attractors: AttractorSlot[] = [];
  private readonly attUpload = new Float32Array(ATTRACTOR_SLOTS * 4);
  private readonly uniUpload = new Float32Array(8);

  private nextAttractor = 1; // slot 0 reserved for live pointer attractor
  private stepParity = 0;
  private palette: MyceliumPalette = "gilded";
  private width = 960;
  private height = 600;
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
    this.palette = options.palette ?? "gilded";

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
      ],
    });
    this.bgRenA = device.createBindGroup({
      layout: this.pRen.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufA } },
        { binding: 1, resource: { buffer: this.uniBuf } },
      ],
    });
    this.bgRenB = device.createBindGroup({
      layout: this.pRen.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufB } },
        { binding: 1, resource: { buffer: this.uniBuf } },
      ],
    });

    const basePts: Array<[number, number, number, number]> = [
      [0.50, 0.50, 0.0, 0], // slot 0: live pointer attractor
      [0.22, 0.36, 1.0, 0],
      [0.50, 0.28, 1.2, 1],
      [0.78, 0.42, 1.1, 0],
      [0.38, 0.68, 1.3, 1],
      [0.66, 0.72, 0.9, 2],
      [0.26, 0.70, 1.0, 2],
      [0.52, 0.52, 1.3, 0],
      [0.70, 0.26, 0.9, 1],
    ];
    for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
      const p = basePts[i];
      this.attractors.push({
        x: p ? p[0] : 0.5,
        y: p ? p[1] : 0.5,
        str: p ? p[2] : 0,
        kind: p ? p[3] : 0,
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
    if (next.palette !== undefined) this.palette = next.palette;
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
    let seed = (seedInit >>> 0) || 2026;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const agentsInit = new Float32Array(AGENT_COUNT * 4);
    for (let i = 0; i < AGENT_COUNT; i++) {
      const o = i * 4;
      agentsInit[o] = (0.04 + rand() * 0.92) * MW;
      agentsInit[o + 1] = (0.04 + rand() * 0.92) * MH;
      agentsInit[o + 2] = rand() * Math.PI * 2;
      agentsInit[o + 3] = i % 10 < 5 ? 0 : i % 10 < 8 ? 1 : 2;
    }
    this.device.queue.writeBuffer(this.agentBuf, 0, agentsInit);

    // Clear trail buffers cleanly
    const enc = this.device.createCommandEncoder();
    enc.clearBuffer(this.tBufA);
    enc.clearBuffer(this.tBufB);
    this.device.queue.submit([enc.finish()]);
  }

  setPointerAttractor(u: number, v: number, active: boolean): void {
    this.attractors[0].x = Math.max(0.03, Math.min(0.97, u));
    this.attractors[0].y = Math.max(0.03, Math.min(0.97, v));
    this.attractors[0].str = active ? 2.4 : 0;
    this.attractors[0].kind = 1;
  }

  injectSignal(sig: ClassifiedSignal): void {
    if (this.destroyed) return;
    // Reuse a nearby attractor if active so busy channels become strong vascular hubs
    let chosen: AttractorSlot | null = null;
    for (let i = 1; i < ATTRACTOR_SLOTS; i++) {
      const a = this.attractors[i];
      const dx = a.x - sig.seedX;
      const dy = a.y - sig.seedY;
      if (dx * dx + dy * dy < 0.004) {
        chosen = a;
        break;
      }
    }
    if (!chosen) {
      chosen = this.attractors[this.nextAttractor];
      this.nextAttractor++;
      if (this.nextAttractor >= ATTRACTOR_SLOTS) this.nextAttractor = 1;
      chosen.x = sig.seedX;
      chosen.y = sig.seedY;
    }
    chosen.str = Math.min(2.6, Math.max(chosen.str, 0.75) + sig.energy * 0.85);
    chosen.kind = sig.lane === "agent" ? 1 : sig.lane === "private" ? 2 : 0;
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

    for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
      const a = this.attractors[i];
      if (i > 0) {
        const floor = i <= 6 ? 0.65 : 0;
        a.str = floor + (a.str - floor) * Math.exp(-dt * 0.28);
      }
      const o = i * 4;
      this.attUpload[o] = a.x;
      this.attUpload[o + 1] = a.y;
      this.attUpload[o + 2] = a.str;
      this.attUpload[o + 3] = a.kind;
    }

    const palCode = this.palette === "biolume" ? 1 : this.palette === "alabaster" ? 2 : 0;
    this.uniUpload[0] = MW;
    this.uniUpload[1] = MH;
    this.uniUpload[2] = this.simTime;
    this.uniUpload[3] = AGENT_COUNT;
    this.uniUpload[4] = palCode;
    this.uniUpload[5] = 0;
    this.uniUpload[6] = 0;
    this.uniUpload[7] = 0;

    this.device.queue.writeBuffer(this.uniBuf, 0, this.uniUpload);
    this.device.queue.writeBuffer(this.attBuf, 0, this.attUpload);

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
          clearValue: { r: 0.008, g: 0.011, b: 0.018, a: 1 },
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
      this.ctx.unconfigure();
    } catch {
      // ignore teardown errors
    }
  }
}
