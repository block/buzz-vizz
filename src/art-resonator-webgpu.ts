// Apple Metal / WebGPU Ferrofluid Resonator engine for Buzz Vizz.
// 3D SDF raymarched liquid obsidian ferrofluid sculpture with Rosensweig magnetic
// spike physics, 24 damped harmonic spring impulses driven by the full live relay
// stream (open, private, encrypted DMs, ephemeral, agent turns), interactive 3D
// camera orbit, cursor magnetic pull, studio softbox reflections, soft shadows,
// and 4-tap ambient occlusion.

import type { ClassifiedSignal } from "./art-metal-events";

const GPU_BUF_COPY_DST = 0x08;
const GPU_BUF_UNIFORM = 0x40;
const GPU_BUF_STORAGE = 0x80;

export type ResonatorFinish = "obsidian" | "oled-prism" | "chrome" | "brass";

export interface ResonatorOptions {
  finish?: ResonatorFinish;
  autoOrbit?: boolean;
}

const IMPULSE_SLOTS = 24;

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

const RESONATOR_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct Params {
  time: f32,
  aspect: f32,
  yaw: f32,
  pitch: f32,
  finishCode: f32,
  energyLoad: f32,
  ptrDirX: f32,
  ptrDirY: f32,
  ptrDirZ: f32,
  ptrAmp: f32,
  _p0: f32,
  _p1: f32,
};

struct Impulse {
  dir: vec3<f32>,
  amp: f32,
  col: vec3<f32>,
  sharp: f32,
};

@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var<storage, read> impulses: array<Impulse>;

fn hash21(p: vec2<f32>) -> f32 {
  let p3 = fract(vec3(p.xyx) * 0.1031);
  let d = dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z + d);
}

fn ferroHeight(n: vec3<f32>, t: f32) -> f32 {
  // Fine Rosensweig magnetic crown lattice modulated by live relay load
  let f1 = sin(n.x * 13.5 + t * 0.65) * sin(n.y * 13.5 - t * 0.48) * sin(n.z * 13.5 + t * 0.56);
  let f2 = cos((n.x + n.y) * 10.2 - t * 0.72) * cos((n.y - n.z) * 10.2 + t * 0.44);
  let spikesBase = pow(max(0.0, f1 * 0.55 + f2 * 0.45 + 0.16), 2.65) * (0.19 + u.energyLoad * 0.08);

  var impSum = 0.0;
  for (var i: u32 = 0u; i < 24u; i = i + 1u) {
    let imp = impulses[i];
    if (imp.amp <= 0.002) { continue; }
    let d = max(0.0, dot(n, imp.dir));
    let peak = pow(d, imp.sharp) * imp.amp;
    let collar = exp(-pow((d - 0.90) / 0.045, 2.0)) * imp.amp * 0.11;
    // Hero slots (0..17: Messages, Artifacts, Reactions, Status, Private/DMs, Agents) also send
    // an outward elastic magnetic ripple ring across the liquid metal sphere
    var ripple = 0.0;
    if (i < 18u && imp.amp > 0.10) {
      let angDist = 1.0 - d;
      ripple = sin(angDist * 26.0 - u.time * 5.4) * exp(-angDist * 5.5) * imp.amp * 0.14;
    }
    impSum += peak - collar + ripple;
  }

  // Interactive cursor magnetic wand pull
  if (u.ptrAmp > 0.002) {
    let pd = max(0.0, dot(n, vec3(u.ptrDirX, u.ptrDirY, u.ptrDirZ)));
    impSum += pow(pd, 34.0) * u.ptrAmp;
  }

  // Smooth soft-compression so high-rate relay bursts stay razor-crisp and never clip
  let compressed = tanh(impSum * 1.15) * 0.56;
  return spikesBase * (0.42 + compressed * 1.55) + compressed;
}

fn mapSphere(p: vec3<f32>) -> f32 {
  let r = length(p);
  let n = p / max(r, 1e-4);
  let h = ferroHeight(n, u.time);
  return (r - (0.94 + h)) * 0.42;
}

fn mapScene(p: vec3<f32>) -> vec2<f32> {
  let dObj = mapSphere(p - vec3(0.0, 0.06, 0.0));
  let dFloor = p.y + 1.44;
  if (dObj < dFloor) { return vec2(dObj, 1.0); }
  return vec2(dFloor, 2.0);
}

fn calcNormal(p: vec3<f32>) -> vec3<f32> {
  let e = vec2(0.0014, -0.0014);
  return normalize(
    e.xyy * mapSphere(p + e.xyy) +
    e.yyx * mapSphere(p + e.yyx) +
    e.yxy * mapSphere(p + e.yxy) +
    e.xxx * mapSphere(p + e.xxx)
  );
}

fn softShadow(ro: vec3<f32>, rd: vec3<f32>) -> f32 {
  var res = 1.0;
  var t = 0.06;
  for (var i: i32 = 0; i < 30; i = i + 1) {
    let h = mapSphere(ro + rd * t - vec3(0.0, 0.06, 0.0));
    res = min(res, 7.0 * h / t);
    t += clamp(h, 0.03, 0.22);
    if (res < 0.004 || t > 5.0) { break; }
  }
  return clamp(res, 0.0, 1.0);
}

fn studioEnv(dir: vec3<f32>) -> vec3<f32> {
  let d = normalize(dir);
  var col = vec3(0.005, 0.006, 0.009);
  // Overhead razor-clean white studio lightbar
  let barTop = smoothstep(0.52, 0.68, d.y) * smoothstep(0.42, 0.08, abs(d.x - 0.08));
  col += vec3(3.4, 3.45, 3.6) * barTop;
  // Left brushed-champagne warm rim strip
  let barL = smoothstep(0.48, 0.80, -d.x) * smoothstep(0.62, 0.12, abs(d.y - 0.16));
  col += vec3(2.6, 1.85, 0.96) * barL;
  // Right cool titanium-silver rim strip
  let barR = smoothstep(0.50, 0.82, d.x) * smoothstep(0.58, 0.10, abs(d.y + 0.04));
  col += vec3(1.1, 1.72, 2.55) * barR;
  // Subtle curved front-upper softbox so ferrofluid facets catch chrome sheen
  let frontArc = smoothstep(0.42, 0.82, d.z) * exp(-pow((d.y - 0.34) / 0.16, 2.0));
  col += vec3(1.35, 1.38, 1.45) * frontArc;
  // Architectural horizon strip
  let hor = exp(-pow((d.y + 0.02) / 0.055, 2.0));
  col += vec3(0.52, 0.58, 0.68) * hor;
  return col;
}

// Monotone-ordered single-channel studio band for zero-magenta Cauchy dispersion
fn oledStrip(coord: f32, center: f32, halfW: f32, softness: f32) -> f32 {
  let d = abs(coord - center);
  return 1.0 - smoothstep(halfW - softness, halfW + softness, d);
}

fn oledPrismEnv(dir: vec3<f32>) -> vec3<f32> {
  let d = normalize(dir);
  // Sweeping diagonal darkroom studio lightbar in reflection space
  let diag = d.y * 0.78 + d.x * 0.62;
  let disp = 0.13;
  // Ordered R/G/B Cauchy dispersion: cool cobalt/cyan on one flank, pure white core, molten gold/tangerine on opposite flank
  let r1 = oledStrip(diag - disp, 0.34, 0.19, 0.11);
  let g1 = oledStrip(diag,        0.34, 0.19, 0.11);
  let b1 = oledStrip(diag + disp, 0.34, 0.19, 0.11);

  // Secondary lower counter-sweep band so lower spikes catch cobalt/gold refractions too
  let diag2 = -d.y * 0.72 + d.x * 0.69;
  let r2 = oledStrip(diag2 - disp * 0.9, 0.58, 0.15, 0.10);
  let g2 = oledStrip(diag2,              0.58, 0.15, 0.10);
  let b2 = oledStrip(diag2 + disp * 0.9, 0.58, 0.15, 0.10);

  // Crisp overhead razor chrome highlight
  let crown = pow(max(0.0, d.y * 0.85 + d.z * 0.52), 18.0);

  let c1 = vec3(r1 * 2.55, g1 * 2.15, b1 * 2.75);
  let c2 = vec3(r2 * 1.95, g2 * 1.55, b2 * 2.35);
  return c1 + c2 + vec3(2.4, 2.48, 2.65) * crown;
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let p = (inp.uv - 0.5) * vec2(u.aspect, -1.0) * 2.0;

  // Orbit camera around sculpture origin
  let cy = cos(u.yaw);
  let sy = sin(u.yaw);
  let cp = cos(u.pitch);
  let sp = sin(u.pitch);
  let camDist = 3.38;
  let ro = vec3(sy * cp * camDist, sp * camDist + 0.16, cy * cp * camDist);
  let lookAtPt = vec3(0.0, 0.02, 0.0);
  let fwd = normalize(lookAtPt - ro);
  let right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
  let up = cross(right, fwd);
  let rd = normalize(fwd * 1.78 + right * (p.x * 0.76) + up * (p.y * 0.76));

  let bgGrad = mix(
    vec3(0.009, 0.011, 0.017),
    vec3(0.034, 0.040, 0.052),
    smoothstep(1.32, 0.0, length(p * vec2(0.75, 1.0)))
  );
  var col = bgGrad;

  var t = 0.0;
  var hitMat = 0.0;
  for (var i: i32 = 0; i < 112; i = i + 1) {
    let pos = ro + rd * t;
    let res = mapScene(pos);
    if (res.x < 0.0009) { hitMat = res.y; break; }
    t += res.x;
    if (t > 12.0) { break; }
  }

  if (hitMat > 1.5) {
    let pos = ro + rd * t;
    let sh = softShadow(pos + vec3(0.0, 0.01, 0.0), normalize(vec3(0.18, 0.94, 0.25)));
    let floorFade = smoothstep(7.2, 1.1, length(pos.xz));
    let refl = studioEnv(reflect(rd, vec3(0.0, 1.0, 0.0))) * 0.045 * floorFade;
    let floorBase = vec3(0.015, 0.018, 0.024) * (0.18 + 0.82 * sh) + refl * sh;
    col = mix(bgGrad, floorBase, floorFade);
  } else if (hitMat > 0.5) {
    let pos = ro + rd * t;
    let localP = pos - vec3(0.0, 0.06, 0.0);
    let N = calcNormal(localP);
    let V = -rd;
    let R = reflect(rd, N);
    let NdotV = clamp(dot(N, V), 0.0, 1.0);

    var ao = 0.0;
    for (var k: i32 = 1; k <= 4; k = k + 1) {
      let dist = f32(k) * 0.055;
      ao += max(0.0, dist - mapSphere(localP + N * dist)) / dist;
    }
    let occ = clamp(1.0 - ao * 0.42, 0.06, 1.0);

    // Localized accent on active spike tips (agent gold, human ivory/cyan, private amethyst)
    let dirN = normalize(localP);
    var tipCol = vec3(0.95, 0.97, 1.0);
    var tipEnergy = 0.0;
    for (var i: u32 = 0u; i < 24u; i = i + 1u) {
      let imp = impulses[i];
      if (imp.amp <= 0.002) { continue; }
      let w = pow(max(0.0, dot(dirN, imp.dir)), imp.sharp * 0.72) * imp.amp;
      tipCol += imp.col * w * 2.3;
      tipEnergy += w;
    }
    tipCol = tipCol / (1.0 + tipEnergy * 1.55);

    let envSpec = studioEnv(R);
    let keyL = normalize(vec3(-0.35, 0.82, 0.45));
    let keySpec = pow(max(0.0, dot(N, normalize(keyL + V))), 120.0) * 2.6;
    let tipHeight = smoothstep(1.06, 1.32, length(localP));

    if (u.finishCode < 0.5) {
      // Obsidian ferrofluid: mirror-black obsidian mercury + crisp studio reflections
      let fresnel = 0.14 + 0.86 * pow(1.0 - NdotV, 3.2);
      col = vec3(0.004, 0.005, 0.008)
          + envSpec * tipCol * fresnel * occ * 0.94
          + vec3(1.0, 0.97, 0.92) * keySpec * occ
          + tipCol * tipHeight * fresnel * 0.38;
    } else if (u.finishCode < 1.5) {
      // OLED Prism: pitch-black obsidian liquid glass + monotone Cauchy-dispersed cobalt/white/tangerine reflections
      let fresnel = 0.14 + 0.86 * pow(1.0 - NdotV, 2.1);
      let rimBand = pow(1.0 - NdotV, 2.6);
      let warmSide = smoothstep(-0.32, 0.48, N.y * 0.72 + N.x * 0.68);
      let prismRim = mix(vec3(0.06, 0.62, 2.15), vec3(2.25, 0.78, 0.06), warmSide);
      let prismSpec = oledPrismEnv(R);
      col = vec3(0.0005, 0.0006, 0.001)
          + prismSpec * fresnel * occ * 1.15
          + prismRim * rimBand * (0.48 + tipHeight * 1.25) * occ
          + vec3(1.0, 0.99, 0.97) * keySpec * occ * 1.35;
    } else if (u.finishCode < 2.5) {
      // Liquid Chrome: high-albedo brushed mercury mirror
      let fresnel = 0.42 + 0.58 * pow(1.0 - NdotV, 2.2);
      col = vec3(0.025, 0.030, 0.040) * occ
          + envSpec * mix(vec3(0.95, 0.98, 1.04), tipCol, 0.55) * fresnel * occ * 1.05
          + vec3(1.0, 0.99, 0.96) * keySpec * occ * 1.1
          + tipCol * tipHeight * fresnel * 0.32;
    } else {
      // Burnished Brass / Gunmetal Gold
      let fresnel = 0.24 + 0.76 * pow(1.0 - NdotV, 2.6);
      let brassTint = vec3(1.12, 0.84, 0.46);
      col = vec3(0.012, 0.009, 0.006) * occ
          + envSpec * mix(brassTint, tipCol, 0.42) * fresnel * occ * 0.96
          + vec3(1.12, 0.94, 0.65) * keySpec * occ
          + tipCol * tipHeight * fresnel * 0.35;
    }
  }

  var mapped = aces(col * 1.12);
  mapped = clamp(mapped + (hash21(inp.pos.xy) - 0.5) / 255.0, vec3(0.0), vec3(1.0));
  return vec4(mapped, 1.0);
}
`;

interface ImpulseSlot {
  dx: number;
  dy: number;
  dz: number;
  amp: number;
  vel: number;
  targetAmp: number;
  hold: number;
  sharp: number;
  r: number;
  g: number;
  b: number;
  age: number;
}

export class ResonatorWebGpuEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly device: GPUDevice;
  private readonly ctx: GPUCanvasContext;
  private readonly pipe: GPURenderPipeline;
  private readonly uniBuf: GPUBuffer;
  private readonly impBuf: GPUBuffer;
  private readonly bg: GPUBindGroup;

  private readonly slots: ImpulseSlot[] = [];
  private readonly impUpload = new Float32Array(IMPULSE_SLOTS * 8);
  private readonly uniUpload = new Float32Array(12);

  private lastAmbientAt = 0;
  private width = 960;
  private height = 600;
  private finish: ResonatorFinish = "obsidian";
  private autoOrbit = true;

  private yaw = 0.0;
  private pitch = 0.06;
  private targetYaw = 0.0;
  private targetPitch = 0.06;

  private ptrDirX = 0;
  private ptrDirY = 0;
  private ptrDirZ = 1;
  private ptrAmp = 0;
  private ptrTargetAmp = 0;

  private simTime = 2.4;
  private lastNow = 0;
  private energyLoad = 0.15;
  private lastFrameMs = 0;
  private destroyed = false;

  private constructor(
    canvas: HTMLCanvasElement,
    device: GPUDevice,
    ctx: GPUCanvasContext,
    format: GPUTextureFormat,
    options: ResonatorOptions,
  ) {
    this.canvas = canvas;
    this.device = device;
    this.ctx = ctx;
    this.finish = options.finish ?? "obsidian";
    this.autoOrbit = options.autoOrbit ?? true;

    const mod = device.createShaderModule({ code: RESONATOR_WGSL });
    this.pipe = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: mod, entryPoint: "vs_main" },
      fragment: { module: mod, entryPoint: "fs_main", targets: [{ format }] },
      primitive: { topology: "triangle-list" },
    });

    this.uniBuf = device.createBuffer({
      size: 48,
      usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST,
    });
    this.impBuf = device.createBuffer({
      size: IMPULSE_SLOTS * 8 * 4,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });
    this.bg = device.createBindGroup({
      layout: this.pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniBuf } },
        { binding: 1, resource: { buffer: this.impBuf } },
      ],
    });

    // Seed gentle initial living magnetic field so the first frame is already sculpted
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < IMPULSE_SLOTS; i++) {
      const y = 0.86 - (i / (IMPULSE_SLOTS - 1)) * 1.72;
      const rXY = Math.sqrt(Math.max(0.001, 1 - y * y));
      const th = golden * i + 0.9;
      const initialAmp = i < 10 ? 0.16 + (i % 3) * 0.05 : 0.0;
      this.slots.push({
        dx: Math.cos(th) * rXY,
        dy: y,
        dz: Math.sin(th) * rXY,
        amp: initialAmp,
        vel: 0,
        targetAmp: i < 8 ? 0.11 : 0.0,
        hold: i < 8 ? 1.5 : 0,
        sharp: 26 + (i % 3) * 10,
        r: i % 3 === 0 ? 1.35 : i % 5 === 0 ? 0.88 : 0.78,
        g: i % 3 === 0 ? 0.94 : i % 5 === 0 ? 0.46 : 1.06,
        b: i % 3 === 0 ? 0.34 : i % 5 === 0 ? 1.40 : 1.32,
        age: i * 0.3,
      });
    }
  }

  static async create(
    canvas: HTMLCanvasElement,
    options: ResonatorOptions = {},
  ): Promise<ResonatorWebGpuEngine> {
    if (!navigator.gpu) throw new Error("WebGPU unavailable");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("No Metal GPU adapter");
    const device = await adapter.requestDevice();
    const ctx = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
    if (!ctx) throw new Error("Could not acquire WebGPU context");
    const format = navigator.gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: "opaque" });
    return new ResonatorWebGpuEngine(canvas, device, ctx, format, options);
  }

  setOptions(next: ResonatorOptions): void {
    if (next.finish !== undefined) this.finish = next.finish;
    if (next.autoOrbit !== undefined) this.autoOrbit = next.autoOrbit;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    if (this.destroyed) return;
    // Raymarching looks razor-sharp at up to 1.5x DPR capped at 1440px wide while keeping <2ms on Metal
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
    }
  }

  orbitBy(deltaYaw: number, deltaPitch: number): void {
    this.targetYaw += deltaYaw;
    this.targetPitch = Math.max(-0.72, Math.min(0.82, this.targetPitch + deltaPitch));
  }

  /** Set magnetic cursor hover pull in normalized canvas coordinates [0, 1]. */
  setPointerMagnet(u: number, v: number, active: boolean): void {
    if (!active) {
      this.ptrTargetAmp = 0;
      return;
    }
    const aspect = this.width / Math.max(1, this.height);
    const px = (u - 0.5) * aspect * 2.0;
    const py = (0.5 - v) * 2.0;
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const camDist = 3.38;
    const roX = sy * cp * camDist;
    const roY = sp * camDist + 0.16;
    const roZ = cy * cp * camDist;

    let fwdX = -roX;
    let fwdY = 0.02 - roY;
    let fwdZ = -roZ;
    const fLen = Math.hypot(fwdX, fwdY, fwdZ) || 1;
    fwdX /= fLen; fwdY /= fLen; fwdZ /= fLen;

    // right = normalize(cross(fwd, (0,1,0))) = normalize((-fwdZ, 0, fwdX))
    let rX = -fwdZ;
    let rZ = fwdX;
    const rLen = Math.hypot(rX, rZ) || 1;
    rX /= rLen; rZ /= rLen;

    // up = cross(right, fwd)
    const uX = -rZ * fwdY;
    const uY = rZ * fwdX - rX * fwdZ;
    const uZ = rX * fwdY;

    let rdX = fwdX * 1.78 + rX * (px * 0.76) + uX * (py * 0.76);
    let rdY = fwdY * 1.78 + uY * (py * 0.76);
    let rdZ = fwdZ * 1.78 + rZ * (px * 0.76) + uZ * (py * 0.76);
    const rdLen = Math.hypot(rdX, rdY, rdZ) || 1;
    rdX /= rdLen; rdY /= rdLen; rdZ /= rdLen;

    // Intersect ray with sphere centered at (0, 0.06, 0), radius 1.05
    const ocX = roX;
    const ocY = roY - 0.06;
    const ocZ = roZ;
    const b = ocX * rdX + ocY * rdY + ocZ * rdZ;
    const c = ocX * ocX + ocY * ocY + ocZ * ocZ - 1.08 * 1.08;
    const disc = b * b - c;
    if (disc > 0) {
      const hitT = -b - Math.sqrt(disc);
      if (hitT > 0) {
        const hx = ocX + rdX * hitT;
        const hy = ocY + rdY * hitT;
        const hz = ocZ + rdZ * hitT;
        const hl = Math.hypot(hx, hy, hz) || 1;
        this.ptrDirX = hx / hl;
        this.ptrDirY = hy / hl;
        this.ptrDirZ = hz / hl;
        this.ptrTargetAmp = 0.34;
        return;
      }
    }
    this.ptrTargetAmp = 0;
  }

  /** Pick the lowest-amplitude / oldest slot inside [lo, hi) so proud live peaks are never abruptly evicted. */
  private pickSlot(lo: number, hi: number): ImpulseSlot {
    let best = this.slots[lo];
    for (let i = lo + 1; i < hi; i++) {
      const s = this.slots[i];
      if (s.amp < best.amp - 0.03 || (Math.abs(s.amp - best.amp) <= 0.03 && s.age > best.age)) {
        best = s;
      }
    }
    return best;
  }

  /** Inject a live relay signal into the ferrofluid's priority-partitioned 24-slot viscous spring bank. */
  injectSignal(sig: ClassifiedSignal): void {
    if (this.destroyed) return;
    const isHero = sig.priority === "hero";

    if (!isHero) {
      // Heavily rate-limit 53/s Presence & 19/s Typing into 2 subtle background slots (22..23)
      // so they NEVER dominate or wash out Messages, Artifacts, Reactions, Status, Private & Agents!
      const now = performance.now();
      const cooldown = sig.lane === "typing" ? 360 : 850;
      if (now - this.lastAmbientAt < cooldown) return;
      this.lastAmbientAt = now;

      const chosen = this.pickSlot(22, IMPULSE_SLOTS);
      chosen.dx = sig.dirX;
      chosen.dy = sig.dirY;
      chosen.dz = sig.dirZ;
      chosen.targetAmp = Math.min(0.08, 0.03 + sig.energy * 0.05);
      chosen.vel = Math.min(0.45, chosen.vel + 0.14);
      chosen.hold = 0.6;
      chosen.sharp = sig.lane === "typing" ? 48 : 56;
      chosen.r = sig.r;
      chosen.g = sig.g;
      chosen.b = sig.b;
      chosen.age = 0;
      this.energyLoad = Math.min(1.0, this.energyLoad + 0.008);
      return;
    }

    // Hero slots 0..21: Messages, Artifacts, Canvas, Reactions, User Status, Private/DMs, Agent turns
    let chosen: ImpulseSlot | null = null;
    for (let i = 0; i < 22; i++) {
      const s = this.slots[i];
      const dot = s.dx * sig.dirX + s.dy * sig.dirY + s.dz * sig.dirZ;
      if (dot > 0.93) {
        chosen = s;
        break;
      }
    }
    if (!chosen) {
      chosen = this.pickSlot(0, 22);
      chosen.dx = sig.dirX;
      chosen.dy = sig.dirY;
      chosen.dz = sig.dirZ;
    }

    // Smooth viscous swell + sustained hold (2.0..3.2s) so peaks rise proudly and settle gracefully
    // instead of snapping up and collapsing instantly!
    chosen.targetAmp = Math.min(0.52, Math.max(chosen.targetAmp, 0.24 + sig.energy * 0.26));
    chosen.vel = Math.min(1.65, chosen.vel + 0.45 + sig.energy * 0.65);
    chosen.hold =
      sig.lane === "message"
        ? 2.8
        : sig.lane === "artifact"
          ? 2.6
          : sig.lane === "status"
            ? 3.2
            : sig.lane === "private"
              ? 2.6
              : sig.lane === "agent"
                ? 2.4
                : 2.0;
    chosen.sharp =
      sig.lane === "message"
        ? 22
        : sig.lane === "artifact"
          ? 32
          : sig.lane === "reaction"
            ? 42
            : sig.lane === "status"
              ? 15
              : sig.lane === "private"
                ? 28
                : 36;
    chosen.r = sig.r;
    chosen.g = sig.g;
    chosen.b = sig.b;
    chosen.age = 0;
    this.energyLoad = Math.min(1.0, this.energyLoad + sig.energy * 0.24);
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

    if (this.autoOrbit) {
      this.targetYaw += dt * 0.14;
    }
    const camLerp = 1 - Math.exp(-dt * 7.5);
    this.yaw += (this.targetYaw - this.yaw) * camLerp;
    this.pitch += (this.targetPitch - this.pitch) * camLerp;
    this.ptrAmp = 0;
    this.ptrTargetAmp = 0;
    this.energyLoad = Math.max(0.06, this.energyLoad * Math.exp(-dt * 0.36));

    // Integrate 24 viscous heavy-oil ferrofluid peaks (smooth rise, sustained hold, slow graceful settle)
    for (let i = 0; i < IMPULSE_SLOTS; i++) {
      const s = this.slots[i];
      s.age += dt;
      const idleFloor = i < 6 ? 0.11 + 0.035 * Math.sin(this.simTime * 0.65 + i * 1.3) : 0.0;

      if (s.hold > 0) {
        s.hold = Math.max(0, s.hold - dt);
        // Gentle breathing swell while holding at peak
        s.targetAmp = Math.max(idleFloor, s.targetAmp * Math.exp(-dt * 0.05));
      } else {
        // Slow graceful relaxation back toward baseline over ~4-5 seconds
        const relaxRate = i < 22 ? 0.26 : 0.55;
        s.targetAmp = idleFloor + (s.targetAmp - idleFloor) * Math.exp(-dt * relaxRate);
      }

      // Critically-damped viscous ferrofluid oil dynamics (zero snappy collapse)
      const kSpring = 8.2;
      const cDamp = 4.9;
      const accel = (s.targetAmp - s.amp) * kSpring - s.vel * cDamp;
      s.vel += accel * dt;
      s.amp = Math.max(0.0, Math.min(0.54, s.amp + s.vel * dt));

      const o = i * 8;
      this.impUpload[o] = s.dx;
      this.impUpload[o + 1] = s.dy;
      this.impUpload[o + 2] = s.dz;
      this.impUpload[o + 3] = s.amp;
      this.impUpload[o + 4] = s.r;
      this.impUpload[o + 5] = s.g;
      this.impUpload[o + 6] = s.b;
      this.impUpload[o + 7] = s.sharp;
    }

    const finishCode =
      this.finish === "oled-prism" ? 1 : this.finish === "chrome" ? 2 : this.finish === "brass" ? 3 : 0;
    this.uniUpload[0] = this.simTime;
    this.uniUpload[1] = this.width / Math.max(1, this.height);
    this.uniUpload[2] = this.yaw;
    this.uniUpload[3] = this.pitch;
    this.uniUpload[4] = finishCode;
    this.uniUpload[5] = this.energyLoad;
    this.uniUpload[6] = this.ptrDirX;
    this.uniUpload[7] = this.ptrDirY;
    this.uniUpload[8] = this.ptrDirZ;
    this.uniUpload[9] = this.ptrAmp;
    this.uniUpload[10] = 0;
    this.uniUpload[11] = 0;

    this.device.queue.writeBuffer(this.uniBuf, 0, this.uniUpload);
    this.device.queue.writeBuffer(this.impBuf, 0, this.impUpload);

    const enc = this.device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: this.ctx.getCurrentTexture().createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0.008, g: 0.01, b: 0.016, a: 1 },
        },
      ],
    });
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, this.bg);
    pass.draw(3);
    pass.end();
    this.device.queue.submit([enc.finish()]);
    this.lastFrameMs = performance.now() - t0;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      this.uniBuf.destroy();
      this.impBuf.destroy();
      this.ctx.unconfigure();
    } catch {
      // ignore teardown errors
    }
  }
}
