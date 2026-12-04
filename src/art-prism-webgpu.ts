// Apple Metal / WebGPU Optical Prism Caustics engine for Buzz Vizz.
// Forward refracted-triangle Jacobian caustics with Cauchy R/G/B dispersion
// and optical flux conservation (origArea / refractedArea) over matte dark slate.
// Driven by up to 20 live relay wave perturbations plus interactive pointer lens.

import type { ClassifiedSignal } from "./art-metal-events";

const GPU_TEX_TEXTURE_BINDING = 0x04;
const GPU_TEX_RENDER_ATTACHMENT = 0x10;
const GPU_BUF_COPY_DST = 0x08;
const GPU_BUF_UNIFORM = 0x40;
const GPU_BUF_STORAGE = 0x80;

export type PrismMode = "spectrum" | "champagne" | "ice";

export interface PrismOptions {
  mode?: PrismMode;
}

const GRID_W = 220;
const GRID_H = 138;
const WAVE_SLOTS = 20;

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

const CAUSTIC_MESH_WGSL = /* wgsl */ `
struct CParams {
  time: f32,
  aspect: f32,
  gridW: f32,
  gridH: f32,
  modeCode: f32,
  ptrX: f32,
  ptrY: f32,
  ptrAmp: f32,
};

struct WaveSrc {
  pos: vec2<f32>,
  freq: f32,
  amp: f32,
  phase: f32,
  decay: f32,
  kind: f32,
  _p: f32,
};

@group(0) @binding(0) var<uniform> u: CParams;
@group(0) @binding(1) var<storage, read> waves: array<WaveSrc>;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) col: vec3<f32>,
};

fn waveH(p: vec2<f32>) -> f32 {
  var h = 0.0;
  // Subtle baseline glass surface ripples so crystal is gently alive even during quiet lulls
  h += 0.010 * sin(p.x * 7.2 + p.y * 4.4 + u.time * 0.62);
  h += 0.007 * cos(p.x * 5.0 - p.y * 8.1 - u.time * 0.46);

  for (var i: u32 = 0u; i < 20u; i = i + 1u) {
    let w = waves[i];
    if (w.amp <= 0.0005) { continue; }
    let d = length((p - w.pos) * vec2(u.aspect, 1.0));
    h += sin(d * w.freq - w.phase) * w.amp * exp(-d * w.decay);
  }

  if (u.ptrAmp > 0.0005) {
    let pd = length((p - vec2(u.ptrX, u.ptrY)) * vec2(u.aspect, 1.0));
    h += sin(pd * 32.0 - u.time * 4.5) * u.ptrAmp * exp(-pd * 3.4);
  }
  return h;
}

fn refractPt(uv: vec2<f32>, slabDepth: f32) -> vec2<f32> {
  let eps = 0.003;
  let gx = (waveH(uv + vec2(eps, 0.0)) - waveH(uv - vec2(eps, 0.0))) / (2.0 * eps);
  let gy = (waveH(uv + vec2(0.0, eps)) - waveH(uv - vec2(0.0, eps))) / (2.0 * eps);
  return uv - vec2(gx / u.aspect, gy) * slabDepth;
}

fn triArea(a: vec2<f32>, b: vec2<f32>, c: vec2<f32>) -> f32 {
  return abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) * 0.5;
}

@vertex fn vs_main(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> VSOut {
  let gw = u32(u.gridW);
  let gh = u32(u.gridH);
  let cells = gw * gh;
  let chan = iid / cells; // 0=R, 1=G, 2=B Cauchy spectral channels
  let cell = iid % cells;
  let gx = cell % gw;
  let gy = cell / gw;

  let dx = 1.0 / u.gridW;
  let dy = 1.0 / u.gridH;
  let p00 = vec2(f32(gx) * dx, f32(gy) * dy);
  let p10 = vec2(f32(gx + 1u) * dx, f32(gy) * dy);
  let p01 = vec2(f32(gx) * dx, f32(gy + 1u) * dy);
  let p11 = vec2(f32(gx + 1u) * dx, f32(gy + 1u) * dy);

  let dispScale = select(select(1.0, 0.45, u.modeCode > 0.5 && u.modeCode < 1.5), 0.58, u.modeCode >= 1.5);
  let iorShift = select(select(1.0 + 0.068 * dispScale, 1.00, chan == 1u), 1.0 - 0.068 * dispScale, chan == 2u);
  let depth = 0.082 * iorShift;

  let r00 = refractPt(p00, depth);
  let r10 = refractPt(p10, depth);
  let r01 = refractPt(p01, depth);
  let r11 = refractPt(p11, depth);

  let origArea = dx * dy * 0.5;
  let isSecondTri = vid >= 3u;
  let newArea = select(triArea(r00, r10, r01), triArea(r01, r10, r11), isSecondTri);
  let flux = clamp(origArea / max(newArea, origArea * 0.055), 0.0, 14.0);

  var rPos = r00;
  if (vid == 1u || vid == 4u) { rPos = r10; }
  else if (vid == 2u || vid == 3u) { rPos = r01; }
  else if (vid == 5u) { rPos = r11; }

  var specCol = vec3(0.0);
  if (u.modeCode < 0.5) {
    // Spectrum: full Cauchy optical dispersion
    if (chan == 0u) { specCol = vec3(1.22, 0.42, 0.08); }
    else if (chan == 1u) { specCol = vec3(0.32, 1.06, 0.46); }
    else { specCol = vec3(0.14, 0.50, 1.32); }
  } else if (u.modeCode < 1.5) {
    // Champagne: warm gold & ivory crystal caustics
    if (chan == 0u) { specCol = vec3(1.28, 0.86, 0.34); }
    else if (chan == 1u) { specCol = vec3(1.06, 0.84, 0.48); }
    else { specCol = vec3(0.76, 0.70, 0.62); }
  } else {
    // Ice: glacial titanium-cyan crystal caustics
    if (chan == 0u) { specCol = vec3(0.68, 0.86, 1.08); }
    else if (chan == 1u) { specCol = vec3(0.46, 0.94, 1.18); }
    else { specCol = vec3(0.28, 0.66, 1.34); }
  }

  var out: VSOut;
  out.pos = vec4(rPos.x * 2.0 - 1.0, 1.0 - rPos.y * 2.0, 0.0, 1.0);
  out.col = specCol * flux * 0.095;
  return out;
}

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  return vec4(inp.col, 1.0);
}
`;

const CAUSTIC_COMP_WGSL = FULLSCREEN_VS + /* wgsl */ `
@group(0) @binding(0) var causticTex: texture_2d<f32>;
@group(0) @binding(1) var lin: sampler;

fn hash21(p: vec2<f32>) -> f32 {
  let p3 = fract(vec3(p.xyx) * 0.1031);
  let d = dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z + d);
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let uv = inp.uv;
  let c = textureSample(causticTex, lin, uv).rgb;
  let st = vec2(0.0045, 0.0072);
  let bloom = (
    textureSample(causticTex, lin, uv + vec2(st.x, 0.0)).rgb +
    textureSample(causticTex, lin, uv - vec2(st.x, 0.0)).rgb +
    textureSample(causticTex, lin, uv + vec2(0.0, st.y)).rgb +
    textureSample(causticTex, lin, uv - vec2(0.0, st.y)).rgb
  ) * 0.25;

  let grain = (hash21(inp.pos.xy * 0.75) - 0.5) * 0.012;
  let spot = smoothstep(1.24, 0.05, length((uv - 0.5) * vec2(1.08, 1.0)));
  let slate = vec3(0.014, 0.018, 0.026) * (0.4 + 0.6 * spot) + grain;
  let focused = pow(max(c, vec3(0.0)), vec3(1.32));
  let lit = slate + (focused * 0.92 + bloom * 0.26) * (0.28 + 0.92 * spot);
  return vec4(aces(lit * 1.16), 1.0);
}
`;

interface WaveSlot {
  x: number;
  y: number;
  freq: number;
  amp: number;
  phase: number;
  speed: number;
  decay: number;
  kind: number;
}

export class PrismWebGpuEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly device: GPUDevice;
  private readonly ctx: GPUCanvasContext;
  private readonly lin: GPUSampler;
  private readonly meshPipe: GPURenderPipeline;
  private readonly compPipe: GPURenderPipeline;
  private readonly uniBuf: GPUBuffer;
  private readonly waveBuf: GPUBuffer;
  private readonly meshBG: GPUBindGroup;

  private causticTex: GPUTexture;
  private compBG: GPUBindGroup;

  private readonly waves: WaveSlot[] = [];
  private readonly uniUpload = new Float32Array(8);
  private readonly waveUpload = new Float32Array(WAVE_SLOTS * 8);

  private nextSlot = 0;
  private width = 960;
  private height = 600;
  private mode: PrismMode = "spectrum";
  private ptrX = 0.5;
  private ptrY = 0.5;
  private ptrAmp = 0;
  private ptrTargetAmp = 0;
  private simTime = 1.6;
  private lastNow = 0;
  private lastFrameMs = 0;
  private destroyed = false;

  private constructor(
    canvas: HTMLCanvasElement,
    device: GPUDevice,
    ctx: GPUCanvasContext,
    format: GPUTextureFormat,
    options: PrismOptions,
  ) {
    this.canvas = canvas;
    this.device = device;
    this.ctx = ctx;
    this.mode = options.mode ?? "spectrum";

    this.lin = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
    });

    const meshMod = device.createShaderModule({ code: CAUSTIC_MESH_WGSL });
    const compMod = device.createShaderModule({ code: CAUSTIC_COMP_WGSL });

    this.meshPipe = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: meshMod, entryPoint: "vs_main" },
      fragment: {
        module: meshMod,
        entryPoint: "fs_main",
        targets: [
          {
            format: "rgba16float",
            blend: {
              color: { operation: "add", srcFactor: "one", dstFactor: "one" },
              alpha: { operation: "add", srcFactor: "one", dstFactor: "one" },
            },
          },
        ],
      },
      primitive: { topology: "triangle-list" },
    });

    this.compPipe = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: compMod, entryPoint: "vs_main" },
      fragment: { module: compMod, entryPoint: "fs_main", targets: [{ format }] },
      primitive: { topology: "triangle-list" },
    });

    this.uniBuf = device.createBuffer({
      size: 32,
      usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST,
    });
    this.waveBuf = device.createBuffer({
      size: WAVE_SLOTS * 8 * 4,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });

    this.meshBG = device.createBindGroup({
      layout: this.meshPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniBuf } },
        { binding: 1, resource: { buffer: this.waveBuf } },
      ],
    });

    this.causticTex = this.createCausticTex(this.width, this.height);
    this.compBG = this.createCompBG(this.causticTex);

    // Seed an elegant initial crystalline wave field
    const init: Array<[number, number, number, number, number]> = [
      [0.32, 0.44, 30, 0.017, 2.2],
      [0.64, 0.52, 26, 0.019, 2.0],
      [0.48, 0.36, 36, 0.014, 2.5],
      [0.52, 0.68, 28, 0.016, 2.3],
      [0.24, 0.64, 34, 0.012, 2.7],
      [0.76, 0.36, 32, 0.014, 2.5],
    ];
    for (let i = 0; i < WAVE_SLOTS; i++) {
      const p = init[i];
      this.waves.push({
        x: p ? p[0] : 0.5,
        y: p ? p[1] : 0.5,
        freq: p ? p[2] : 32,
        amp: p ? p[3] : 0,
        phase: i * 0.9,
        speed: 2.2 + (i % 4) * 0.45,
        decay: p ? p[4] : 2.6,
        kind: i % 3,
      });
    }
  }

  private createCausticTex(w: number, h: number): GPUTexture {
    return this.device.createTexture({
      size: [w, h],
      format: "rgba16float",
      usage: GPU_TEX_RENDER_ATTACHMENT | GPU_TEX_TEXTURE_BINDING,
    });
  }

  private createCompBG(tex: GPUTexture): GPUBindGroup {
    return this.device.createBindGroup({
      layout: this.compPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: tex.createView() },
        { binding: 1, resource: this.lin },
      ],
    });
  }

  static async create(
    canvas: HTMLCanvasElement,
    options: PrismOptions = {},
  ): Promise<PrismWebGpuEngine> {
    if (!navigator.gpu) throw new Error("WebGPU unavailable");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("No Metal GPU adapter");
    const device = await adapter.requestDevice();
    const ctx = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
    if (!ctx) throw new Error("Could not acquire WebGPU context");
    const format = navigator.gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: "opaque" });
    return new PrismWebGpuEngine(canvas, device, ctx, format, options);
  }

  setOptions(next: PrismOptions): void {
    if (next.mode !== undefined) this.mode = next.mode;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    if (this.destroyed) return;
    const scale = Math.min(Math.max(dpr || 1, 1), 1.5);
    const maxW = 1440;
    const rawW = Math.max(320, Math.round(cssW * scale));
    const rawH = Math.max(200, Math.round(cssH * scale));
    const clampScale = rawW > maxW ? maxW / rawW : 1;
    const w = Math.max(320, Math.round(rawW * clampScale));
    const h = Math.max(200, Math.round(rawH * clampScale));
    if (w !== this.width || h !== this.height || this.canvas.width !== w || this.canvas.height !== h) {
      this.width = w;
      this.height = h;
      this.canvas.width = w;
      this.canvas.height = h;
      const prev = this.causticTex;
      this.causticTex = this.createCausticTex(w, h);
      this.compBG = this.createCompBG(this.causticTex);
      try {
        prev.destroy();
      } catch {
        // ignore
      }
    }
  }

  setPointerLens(u: number, v: number, active: boolean): void {
    this.ptrX = Math.max(0.02, Math.min(0.98, u));
    this.ptrY = Math.max(0.02, Math.min(0.98, v));
    this.ptrTargetAmp = active ? 0.019 : 0;
  }

  injectSignal(sig: ClassifiedSignal): void {
    if (this.destroyed) return;
    const w = this.waves[this.nextSlot];
    this.nextSlot = (this.nextSlot + 1) % WAVE_SLOTS;
    w.x = sig.seedX;
    w.y = sig.seedY;
    // Agents & messages cast broad luminous caustic swells; typing/private cast tight crisp rings
    w.freq = sig.lane === "agent" ? 26 : sig.lane === "message" ? 24 : sig.lane === "private" ? 38 : 42;
    w.amp = 0.008 + sig.energy * 0.017;
    w.phase = 0;
    w.speed = sig.lane === "typing" ? 3.8 : 2.6;
    w.decay = sig.lane === "private" ? 2.8 : 2.0;
    w.kind = sig.lane === "agent" ? 1 : sig.lane === "private" ? 2 : 0;
  }

  getLastFrameMs(): number {
    return this.lastFrameMs;
  }

  renderFrame(nowMs: number): void {
    if (this.destroyed) return;
    const t0 = performance.now();
    const dt = this.lastNow > 0 ? Math.min(0.05, Math.max(0.001, (nowMs - this.lastNow) / 1000)) : 0.016;
    this.lastNow = nowMs;
    this.simTime += dt;
    this.ptrAmp += (this.ptrTargetAmp - this.ptrAmp) * (1 - Math.exp(-dt * 10));

    for (let i = 0; i < WAVE_SLOTS; i++) {
      const w = this.waves[i];
      w.phase += dt * w.speed;
      // Keep first 4 gentle ambient swells alive so slate never goes totally flat during quiet pauses
      const floor = i < 4 ? 0.009 : 0;
      w.amp = floor + (w.amp - floor) * Math.exp(-dt * 0.42);
      const o = i * 8;
      this.waveUpload[o] = w.x;
      this.waveUpload[o + 1] = w.y;
      this.waveUpload[o + 2] = w.freq;
      this.waveUpload[o + 3] = w.amp;
      this.waveUpload[o + 4] = w.phase;
      this.waveUpload[o + 5] = w.decay;
      this.waveUpload[o + 6] = w.kind;
      this.waveUpload[o + 7] = 0;
    }

    const modeCode = this.mode === "champagne" ? 1 : this.mode === "ice" ? 2 : 0;
    this.uniUpload[0] = this.simTime;
    this.uniUpload[1] = this.width / Math.max(1, this.height);
    this.uniUpload[2] = GRID_W;
    this.uniUpload[3] = GRID_H;
    this.uniUpload[4] = modeCode;
    this.uniUpload[5] = this.ptrX;
    this.uniUpload[6] = this.ptrY;
    this.uniUpload[7] = this.ptrAmp;

    this.device.queue.writeBuffer(this.uniBuf, 0, this.uniUpload);
    this.device.queue.writeBuffer(this.waveBuf, 0, this.waveUpload);

    const enc = this.device.createCommandEncoder();
    const p1 = enc.beginRenderPass({
      colorAttachments: [
        {
          view: this.causticTex.createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    });
    p1.setPipeline(this.meshPipe);
    p1.setBindGroup(0, this.meshBG);
    p1.draw(6, GRID_W * GRID_H * 3);
    p1.end();

    const p2 = enc.beginRenderPass({
      colorAttachments: [
        {
          view: this.ctx.getCurrentTexture().createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    });
    p2.setPipeline(this.compPipe);
    p2.setBindGroup(0, this.compBG);
    p2.draw(3);
    p2.end();

    this.device.queue.submit([enc.finish()]);
    this.lastFrameMs = performance.now() - t0;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      this.causticTex.destroy();
      this.uniBuf.destroy();
      this.waveBuf.destroy();
      this.ctx.unconfigure();
    } catch {
      // ignore
    }
  }
}
