// Apple Metal / WebGPU Ink & Gold Leaf Fluid engine for Buzz Vizz.
// Multi-pass 2D incompressible Navier-Stokes PDE (advection, divergence,
// 16-iteration Jacobi pressure projection, gradient subtraction) in rgba16float
// with batched live-event splatting and 2.5D sculptural silk-relief lighting.

import type { ClassifiedSignal } from "./art-metal-events";

const GPU_TEX_TEXTURE_BINDING = 0x04;
const GPU_TEX_RENDER_ATTACHMENT = 0x10;
const GPU_BUF_COPY_DST = 0x08;
const GPU_BUF_UNIFORM = 0x40;
const GPU_BUF_STORAGE = 0x80;

export type FluidPalette = "gold-ink" | "sumi" | "aurora";

export interface FluidOptions {
  palette?: FluidPalette;
}

const SIM_W = 384;
const SIM_H = 240;
const MAX_BATCH_SPLATS = 16;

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

const BATCH_SPLAT_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct SplatMeta {
  count: f32,
  aspect: f32,
  _p0: f32,
  _p1: f32,
};
struct SplatItem {
  pos: vec2<f32>,
  rad: f32,
  _pad: f32,
  val: vec4<f32>,
};
@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var<uniform> uMeta: SplatMeta;
@group(0) @binding(3) var<storage, read> items: array<SplatItem>;

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  var acc = textureSample(srcTex, lin, inp.uv).rgb;
  let n = u32(uMeta.count);
  for (var i: u32 = 0u; i < 16u; i = i + 1u) {
    if (i >= n) { break; }
    let s = items[i];
    let d = (inp.uv - s.pos) * vec2(uMeta.aspect, 1.0);
    let g = exp(-dot(d, d) / max(s.rad * s.rad, 1e-5));
    acc += s.val.rgb * g;
  }
  return vec4(acc, 1.0);
}
`;

const ADVECT_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct FParams {
  dt: f32,
  diss: f32,
  texelX: f32,
  texelY: f32,
};
@group(0) @binding(0) var velTex: texture_2d<f32>;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var lin: sampler;
@group(0) @binding(3) var<uniform> u: FParams;

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let v = textureSample(velTex, lin, inp.uv).xy;
  let back = clamp(inp.uv - v * u.dt * vec2(u.texelX, u.texelY) * 165.0, vec2(0.002), vec2(0.998));
  return textureSample(srcTex, lin, back) * u.diss;
}
`;

const DIV_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct T { tx: f32, ty: f32, _a: f32, _b: f32 };
@group(0) @binding(0) var velTex: texture_2d<f32>;
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var<uniform> u: T;

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let L = textureSample(velTex, lin, inp.uv - vec2(u.tx, 0.0)).x;
  let R = textureSample(velTex, lin, inp.uv + vec2(u.tx, 0.0)).x;
  let B = textureSample(velTex, lin, inp.uv - vec2(0.0, u.ty)).y;
  let T = textureSample(velTex, lin, inp.uv + vec2(0.0, u.ty)).y;
  return vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}
`;

const JACOBI_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct T { tx: f32, ty: f32, _a: f32, _b: f32 };
@group(0) @binding(0) var pTex: texture_2d<f32>;
@group(0) @binding(1) var divTex: texture_2d<f32>;
@group(0) @binding(2) var lin: sampler;
@group(0) @binding(3) var<uniform> u: T;

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let L = textureSample(pTex, lin, inp.uv - vec2(u.tx, 0.0)).x;
  let R = textureSample(pTex, lin, inp.uv + vec2(u.tx, 0.0)).x;
  let B = textureSample(pTex, lin, inp.uv - vec2(0.0, u.ty)).x;
  let T = textureSample(pTex, lin, inp.uv + vec2(0.0, u.ty)).x;
  let div = textureSample(divTex, lin, inp.uv).x;
  return vec4((L + R + B + T - div) * 0.25, 0.0, 0.0, 1.0);
}
`;

const GRAD_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct T { tx: f32, ty: f32, _a: f32, _b: f32 };
@group(0) @binding(0) var pTex: texture_2d<f32>;
@group(0) @binding(1) var velTex: texture_2d<f32>;
@group(0) @binding(2) var lin: sampler;
@group(0) @binding(3) var<uniform> u: T;

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let L = textureSample(pTex, lin, inp.uv - vec2(u.tx, 0.0)).x;
  let R = textureSample(pTex, lin, inp.uv + vec2(u.tx, 0.0)).x;
  let B = textureSample(pTex, lin, inp.uv - vec2(0.0, u.ty)).x;
  let T = textureSample(pTex, lin, inp.uv + vec2(0.0, u.ty)).x;
  var v = textureSample(velTex, lin, inp.uv).xy;
  v -= 0.5 * vec2(R - L, T - B);
  return vec4(v, 0.0, 1.0);
}
`;

const RENDER_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct RParams { tx: f32, ty: f32, palette: f32, _b: f32 };
@group(0) @binding(0) var dyeTex: texture_2d<f32>;
@group(0) @binding(1) var velTex: texture_2d<f32>;
@group(0) @binding(2) var lin: sampler;
@group(0) @binding(3) var<uniform> u: RParams;

fn lum(c: vec3<f32>) -> f32 {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let uv = inp.uv;
  let rawC = textureSample(dyeTex, lin, uv).rgb;
  let cL = textureSample(dyeTex, lin, uv - vec2(u.tx * 1.2, 0.0)).rgb;
  let cR = textureSample(dyeTex, lin, uv + vec2(u.tx * 1.2, 0.0)).rgb;
  let cB = textureSample(dyeTex, lin, uv - vec2(0.0, u.ty * 1.2)).rgb;
  let cT = textureSample(dyeTex, lin, uv + vec2(0.0, u.ty * 1.2)).rgb;
  let v = textureSample(velTex, lin, uv).xy;

  let gx = (lum(cR) - lum(cL)) * 4.4;
  let gy = (lum(cT) - lum(cB)) * 4.4;
  let N = normalize(vec3(-gx, -gy, 0.36));
  let L1 = normalize(vec3(-0.45, -0.58, 0.68));
  let L2 = normalize(vec3(0.62, 0.35, 0.70));
  let spec1 = pow(max(0.0, dot(N, normalize(L1 + vec3(0.0, 0.0, 1.0)))), 46.0);
  let spec2 = pow(max(0.0, dot(N, normalize(L2 + vec3(0.0, 0.0, 1.0)))), 24.0);
  let density = clamp(lum(rawC) * 1.2, 0.0, 1.0);
  let ridge = clamp(length(vec2(gx, gy)) * 0.52, 0.0, 1.0);

  var c = rawC;
  if (u.palette > 0.5 && u.palette < 1.5) {
    // Sumi-e monochrome silk folds (warm silver-ivory)
    let l = lum(rawC);
    c = vec3(l * 0.96, l * 0.97, l * 1.02);
  } else if (u.palette >= 1.5) {
    // Aurora deep emerald / teal / violet
    c = vec3(rawC.g * 0.68 + rawC.b * 0.25, rawC.b * 0.85 + rawC.r * 0.35, rawC.r * 0.78 + rawC.b * 0.45);
  }

  let bg = vec3(0.009, 0.012, 0.018);
  var col = bg + c * (0.76 + 0.36 * N.z);
  col += (c * 0.75 + vec3(1.0, 0.95, 0.88)) * spec1 * (0.3 + 0.7 * density) * 0.92;
  col += (vec3(0.55, 0.82, 1.15) + c * 0.4) * spec2 * ridge * 0.48;
  col += c * clamp(length(v) * 0.14, 0.0, 1.0) * 0.22;
  let vig = 1.0 - 0.28 * smoothstep(0.58, 1.38, length((uv - 0.5) * 2.0));
  return vec4(aces(col * vig * 1.12), 1.0);
}
`;

interface PendingSplat {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  g: number;
  b: number;
  velRad: number;
  dyeRad: number;
}

export class FluidWebGpuEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly device: GPUDevice;
  private readonly ctx: GPUCanvasContext;
  private readonly lin: GPUSampler;

  private readonly pSplat: GPURenderPipeline;
  private readonly pAdv: GPURenderPipeline;
  private readonly pDiv: GPURenderPipeline;
  private readonly pJac: GPURenderPipeline;
  private readonly pGrad: GPURenderPipeline;
  private readonly pRen: GPURenderPipeline;

  private velA: GPUTexture;
  private velB: GPUTexture;
  private dyeA: GPUTexture;
  private dyeB: GPUTexture;
  private pA: GPUTexture;
  private pB: GPUTexture;
  private readonly divT: GPUTexture;

  private readonly uAdvV: GPUBuffer;
  private readonly uAdvD: GPUBuffer;
  private readonly uTex: GPUBuffer;
  private readonly uRen: GPUBuffer;
  private readonly uSplatMeta: GPUBuffer;
  private readonly sVelSplats: GPUBuffer;
  private readonly sDyeSplats: GPUBuffer;

  private readonly splatMetaData = new Float32Array(4);
  private readonly velSplatData = new Float32Array(MAX_BATCH_SPLATS * 8);
  private readonly dyeSplatData = new Float32Array(MAX_BATCH_SPLATS * 8);
  private readonly renParamsData = new Float32Array(4);

  private readonly queue: PendingSplat[] = [];
  private palette: FluidPalette = "gold-ink";
  private width = 960;
  private height = 600;
  private simTime = 0;
  private lastNow = 0;
  private idleCooldown = 0;
  private lastFrameMs = 0;
  private destroyed = false;

  private constructor(
    canvas: HTMLCanvasElement,
    device: GPUDevice,
    ctx: GPUCanvasContext,
    format: GPUTextureFormat,
    options: FluidOptions,
  ) {
    this.canvas = canvas;
    this.device = device;
    this.ctx = ctx;
    this.palette = options.palette ?? "gold-ink";

    this.lin = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
    });

    const mkTex = () =>
      device.createTexture({
        size: [SIM_W, SIM_H],
        format: "rgba16float",
        usage: GPU_TEX_RENDER_ATTACHMENT | GPU_TEX_TEXTURE_BINDING,
      });

    this.velA = mkTex();
    this.velB = mkTex();
    this.dyeA = mkTex();
    this.dyeB = mkTex();
    this.pA = mkTex();
    this.pB = mkTex();
    this.divT = mkTex();

    const mkPipe = (code: string, fmt: GPUTextureFormat = "rgba16float") => {
      const mod = device.createShaderModule({ code });
      return device.createRenderPipeline({
        layout: "auto",
        vertex: { module: mod, entryPoint: "vs_main" },
        fragment: { module: mod, entryPoint: "fs_main", targets: [{ format: fmt }] },
        primitive: { topology: "triangle-list" },
      });
    };

    this.pSplat = mkPipe(BATCH_SPLAT_WGSL);
    this.pAdv = mkPipe(ADVECT_WGSL);
    this.pDiv = mkPipe(DIV_WGSL);
    this.pJac = mkPipe(JACOBI_WGSL);
    this.pGrad = mkPipe(GRAD_WGSL);
    this.pRen = mkPipe(RENDER_WGSL, format);

    this.uAdvV = device.createBuffer({ size: 16, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST });
    this.uAdvD = device.createBuffer({ size: 16, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST });
    this.uTex = device.createBuffer({ size: 16, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST });
    this.uRen = device.createBuffer({ size: 16, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST });
    this.uSplatMeta = device.createBuffer({ size: 16, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST });
    this.sVelSplats = device.createBuffer({
      size: MAX_BATCH_SPLATS * 8 * 4,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });
    this.sDyeSplats = device.createBuffer({
      size: MAX_BATCH_SPLATS * 8 * 4,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });

    device.queue.writeBuffer(this.uAdvV, 0, new Float32Array([0.016, 0.990, 1 / SIM_W, 1 / SIM_H]));
    device.queue.writeBuffer(this.uAdvD, 0, new Float32Array([0.016, 0.9925, 1 / SIM_W, 1 / SIM_H]));
    device.queue.writeBuffer(this.uTex, 0, new Float32Array([1 / SIM_W, 1 / SIM_H, 0, 0]));

    this.seedInitialSwirl();
  }

  static async create(
    canvas: HTMLCanvasElement,
    options: FluidOptions = {},
  ): Promise<FluidWebGpuEngine> {
    if (!navigator.gpu) throw new Error("WebGPU unavailable");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("No Metal GPU adapter");
    const device = await adapter.requestDevice();
    const ctx = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
    if (!ctx) throw new Error("Could not acquire WebGPU context");
    const format = navigator.gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: "opaque" });
    return new FluidWebGpuEngine(canvas, device, ctx, format, options);
  }

  setOptions(next: FluidOptions): void {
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

  private seedInitialSwirl(): void {
    const seeds: Array<[number, number, number, number, number, number]> = [
      [0.28, 0.42, 0.4, 1.34, 0.86, 0.24],
      [0.68, 0.56, 3.4, 0.22, 0.82, 1.05],
      [0.48, 0.34, 1.9, 0.92, 0.94, 1.02],
      [0.54, 0.68, 4.9, 0.58, 0.30, 1.08],
      [0.34, 0.64, 5.7, 1.30, 0.84, 0.26],
      [0.72, 0.36, 2.5, 0.28, 0.84, 1.08],
    ];
    for (const [x, y, ang, r, g, b] of seeds) {
      this.queue.push({
        x,
        y,
        vx: Math.cos(ang) * 9.2,
        vy: Math.sin(ang) * 9.2,
        r: r * 0.58,
        g: g * 0.58,
        b: b * 0.58,
        velRad: 0.072,
        dyeRad: 0.056,
      });
    }
  }

  clearFluid(): void {
    if (this.destroyed) return;
    this.queue.length = 0;
    const enc = this.device.createCommandEncoder();
    for (const tex of [this.velA, this.velB, this.dyeA, this.dyeB, this.pA, this.pB, this.divT]) {
      const p = enc.beginRenderPass({
        colorAttachments: [
          {
            view: tex.createView(),
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
          },
        ],
      });
      p.end();
    }
    this.device.queue.submit([enc.finish()]);
  }

  injectSignal(sig: ClassifiedSignal): void {
    if (this.destroyed) return;
    if (this.queue.length >= MAX_BATCH_SPLATS) {
      this.queue.shift();
    }
    // Curl direction smoothly orbits center so streams braid into silk ribbons instead of colliding flat
    const dx = sig.seedX - 0.5;
    const dy = sig.seedY - 0.5;
    const baseAng = Math.atan2(dy, dx) + Math.PI * 0.42 + Math.sin(this.simTime * 0.7 + sig.seedX * 9) * 0.45;
    const speed = 3.6 + sig.energy * 7.8;
    const pigmentGain = sig.lane === "pulse" ? 0.20 : 0.34 + sig.energy * 0.28;
    this.queue.push({
      x: sig.seedX,
      y: sig.seedY,
      vx: Math.cos(baseAng) * speed,
      vy: Math.sin(baseAng) * speed,
      r: sig.r * pigmentGain,
      g: sig.g * pigmentGain,
      b: sig.b * pigmentGain,
      velRad: 0.048 + sig.energy * 0.030,
      dyeRad: 0.036 + sig.energy * 0.024,
    });
  }

  stirPointer(u: number, v: number, du: number, dv: number): void {
    if (this.destroyed) return;
    const mag = Math.hypot(du, dv);
    if (mag < 0.0005) return;
    if (this.queue.length >= MAX_BATCH_SPLATS) this.queue.shift();
    const scale = Math.min(18, mag * 460);
    const nx = du / mag;
    const ny = dv / mag;
    this.queue.push({
      x: Math.max(0.02, Math.min(0.98, u)),
      y: Math.max(0.02, Math.min(0.98, v)),
      vx: nx * scale,
      vy: ny * scale,
      r: 0.72,
      g: 0.52,
      b: 0.22,
      velRad: 0.062,
      dyeRad: 0.042,
    });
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
    const dt = this.lastNow > 0 ? Math.min(0.033, Math.max(0.004, (nowMs - this.lastNow) / 1000)) : 0.016;
    this.lastNow = nowMs;
    this.simTime += dt;
    this.idleCooldown -= dt;

    // Gentle ambient curl whisper during silent moments so silk never dies completely black
    if (this.queue.length === 0 && this.idleCooldown <= 0) {
      this.idleCooldown = 1.45;
      const a = this.simTime * 0.47;
      const x = 0.5 + Math.cos(a) * 0.28;
      const y = 0.5 + Math.sin(a * 1.3) * 0.24;
      this.queue.push({
        x,
        y,
        vx: -Math.sin(a) * 4.4,
        vy: Math.cos(a * 1.3) * 4.4,
        r: 0.22,
        g: 0.26,
        b: 0.36,
        velRad: 0.058,
        dyeRad: 0.044,
      });
    }

    const aspect = this.width / Math.max(1, this.height);
    const enc = this.device.createCommandEncoder();

    const batchCount = Math.min(this.queue.length, MAX_BATCH_SPLATS);
    if (batchCount > 0) {
      for (let i = 0; i < batchCount; i++) {
        const s = this.queue[i];
        const o = i * 8;
        this.velSplatData[o] = s.x;
        this.velSplatData[o + 1] = s.y;
        this.velSplatData[o + 2] = s.velRad;
        this.velSplatData[o + 3] = 0;
        this.velSplatData[o + 4] = s.vx;
        this.velSplatData[o + 5] = s.vy;
        this.velSplatData[o + 6] = 0;
        this.velSplatData[o + 7] = 0;

        this.dyeSplatData[o] = s.x;
        this.dyeSplatData[o + 1] = s.y;
        this.dyeSplatData[o + 2] = s.dyeRad;
        this.dyeSplatData[o + 3] = 0;
        this.dyeSplatData[o + 4] = s.r;
        this.dyeSplatData[o + 5] = s.g;
        this.dyeSplatData[o + 6] = s.b;
        this.dyeSplatData[o + 7] = 0;
      }
      this.queue.splice(0, batchCount);

      this.splatMetaData[0] = batchCount;
      this.splatMetaData[1] = aspect;
      this.splatMetaData[2] = 0;
      this.splatMetaData[3] = 0;
      this.device.queue.writeBuffer(this.uSplatMeta, 0, this.splatMetaData);
      this.device.queue.writeBuffer(this.sVelSplats, 0, this.velSplatData);
      this.device.queue.writeBuffer(this.sDyeSplats, 0, this.dyeSplatData);

      this.drawPass(
        enc,
        this.velB.createView(),
        this.pSplat,
        this.device.createBindGroup({
          layout: this.pSplat.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: this.velA.createView() },
            { binding: 1, resource: this.lin },
            { binding: 2, resource: { buffer: this.uSplatMeta } },
            { binding: 3, resource: { buffer: this.sVelSplats } },
          ],
        }),
      );
      [this.velA, this.velB] = [this.velB, this.velA];

      this.drawPass(
        enc,
        this.dyeB.createView(),
        this.pSplat,
        this.device.createBindGroup({
          layout: this.pSplat.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: this.dyeA.createView() },
            { binding: 1, resource: this.lin },
            { binding: 2, resource: { buffer: this.uSplatMeta } },
            { binding: 3, resource: { buffer: this.sDyeSplats } },
          ],
        }),
      );
      [this.dyeA, this.dyeB] = [this.dyeB, this.dyeA];
    }

    // Divergence
    this.drawPass(
      enc,
      this.divT.createView(),
      this.pDiv,
      this.device.createBindGroup({
        layout: this.pDiv.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.velA.createView() },
          { binding: 1, resource: this.lin },
          { binding: 2, resource: { buffer: this.uTex } },
        ],
      }),
    );

    // 14 Jacobi pressure projection iterations
    for (let j = 0; j < 14; j++) {
      this.drawPass(
        enc,
        this.pB.createView(),
        this.pJac,
        this.device.createBindGroup({
          layout: this.pJac.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: this.pA.createView() },
            { binding: 1, resource: this.divT.createView() },
            { binding: 2, resource: this.lin },
            { binding: 3, resource: { buffer: this.uTex } },
          ],
        }),
      );
      [this.pA, this.pB] = [this.pB, this.pA];
    }

    // Subtract pressure gradient
    this.drawPass(
      enc,
      this.velB.createView(),
      this.pGrad,
      this.device.createBindGroup({
        layout: this.pGrad.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.pA.createView() },
          { binding: 1, resource: this.velA.createView() },
          { binding: 2, resource: this.lin },
          { binding: 3, resource: { buffer: this.uTex } },
        ],
      }),
    );
    [this.velA, this.velB] = [this.velB, this.velA];

    // Advect velocity
    this.drawPass(
      enc,
      this.velB.createView(),
      this.pAdv,
      this.device.createBindGroup({
        layout: this.pAdv.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.velA.createView() },
          { binding: 1, resource: this.velA.createView() },
          { binding: 2, resource: this.lin },
          { binding: 3, resource: { buffer: this.uAdvV } },
        ],
      }),
    );
    [this.velA, this.velB] = [this.velB, this.velA];

    // Advect dye
    this.drawPass(
      enc,
      this.dyeB.createView(),
      this.pAdv,
      this.device.createBindGroup({
        layout: this.pAdv.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.velA.createView() },
          { binding: 1, resource: this.dyeA.createView() },
          { binding: 2, resource: this.lin },
          { binding: 3, resource: { buffer: this.uAdvD } },
        ],
      }),
    );
    [this.dyeA, this.dyeB] = [this.dyeB, this.dyeA];

    // 2.5D silk-relief composite to screen
    const palCode = this.palette === "sumi" ? 1 : this.palette === "aurora" ? 2 : 0;
    this.renParamsData[0] = 1 / SIM_W;
    this.renParamsData[1] = 1 / SIM_H;
    this.renParamsData[2] = palCode;
    this.renParamsData[3] = 0;
    this.device.queue.writeBuffer(this.uRen, 0, this.renParamsData);

    this.drawPass(
      enc,
      this.ctx.getCurrentTexture().createView(),
      this.pRen,
      this.device.createBindGroup({
        layout: this.pRen.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.dyeA.createView() },
          { binding: 1, resource: this.velA.createView() },
          { binding: 2, resource: this.lin },
          { binding: 3, resource: { buffer: this.uRen } },
        ],
      }),
    );

    this.device.queue.submit([enc.finish()]);
    this.lastFrameMs = performance.now() - t0;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      for (const tex of [this.velA, this.velB, this.dyeA, this.dyeB, this.pA, this.pB, this.divT]) {
        tex.destroy();
      }
      for (const buf of [
        this.uAdvV,
        this.uAdvD,
        this.uTex,
        this.uRen,
        this.uSplatMeta,
        this.sVelSplats,
        this.sDyeSplats,
      ]) {
        buf.destroy();
      }
      this.ctx.unconfigure();
    } catch {
      // ignore teardown errors
    }
  }
}
