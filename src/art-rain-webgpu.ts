// WebGPU (Metal-backed on macOS WKWebView) Shallow-Water Raindrop Engine for Buzz Vizz:
// - 512x512 9-point isotropic GPU compute wave equation PDE with absorbing sponge borders
// - Chromatic ephemeral-kind pigment diffusion advected along expanding wave crests
// - Photorealistic Snell's-law underwater refraction, optical curvature caustics,
//   Schlick Fresnel reflections (Midnight Rain / Neon Tokyo / Zen Courtyard), and ACES tonemapping
// - Zero CPU per-frame allocations: incoming ephemeral events push straight into a tiny 32-slot ring buffer

import {
  GPU_BUFFER_USAGE,
  getNavigatorGpu,
  type GPUBufferLike,
  type GPUCanvasContextLike,
  type GPUDeviceLike,
  type GPUPipelineLayoutOwner,
} from "./webgpu-support";

export const RAIN_GRID_SIZE = 512;
const MAX_DROPS_PER_FRAME = 32;
const UNIFORM_FLOATS = 16; // 64 bytes
const DROP_FLOATS = 8; // 32 bytes (vec4 posRad + vec4 tint)

export type RainMood = "midnight" | "neon" | "zen";

export interface RainDrop {
  /** Normalized pond coordinates in [0.05..0.95] */
  u: number;
  v: number;
  /** Splash radius in grid UV units (typically 0.008..0.028) */
  radius: number;
  /** Impulse strength (typically 0.45..1.45) */
  strength: number;
  /** Luminous ephemeral kind tint RGB (0..1.5) */
  r: number;
  g: number;
  b: number;
  /** Category code (0=typing, 1=presence, 2=huddle, 3=signal, 4=manual) */
  kindCode: number;
}

export interface RainRenderOptions {
  mood: RainMood;
  isLight: boolean;
  reducedMotion: boolean;
}

export const RAIN_WAVE_STEP_WGSL = /* wgsl */ `
struct RainUniforms {
  dims: vec4<f32>,    // x = gridSize, y = dropCount, z = timeSec, w = aspect
  sim: vec4<f32>,     // x = waveSpeed2, y = damping, z = mood (0/1/2), w = isLight
  view: vec4<f32>,    // x = canvasW, y = canvasH, z = dpr, w = reducedMotion
  extra: vec4<f32>,   // x = causticGain, y = tintGain, z = 0, w = 0
};

struct DropInput {
  posRad: vec4<f32>,  // x = u, y = v, z = radius, w = strength
  tint: vec4<f32>,    // xyz = rgb, w = kindCode
};

@group(0) @binding(0) var<uniform> u: RainUniforms;
@group(0) @binding(1) var<storage, read> hPrev: array<f32>;
@group(0) @binding(2) var<storage, read> hCurr: array<f32>;
@group(0) @binding(3) var<storage, read_write> hNext: array<f32>;
@group(0) @binding(4) var<storage, read> cCurr: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> cNext: array<vec4<f32>>;
@group(0) @binding(6) var<storage, read> drops: array<DropInput>;

fn gIdx(x: i32, y: i32, g: i32) -> u32 {
  let cx = clamp(x, 0, g - 1);
  let cy = clamp(y, 0, g - 1);
  return u32(cy * g + cx);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let g = i32(u.dims.x + 0.5);
  let x = i32(gid.x);
  let y = i32(gid.y);
  if (x >= g || y >= g) { return; }

  let idx = u32(y * g + x);
  let curr = hCurr[idx];
  let prev = hPrev[idx];

  // 9-point isotropic discrete Laplacian so circular ripples stay geometrically round
  let nN = hCurr[gIdx(x, y - 1, g)];
  let nS = hCurr[gIdx(x, y + 1, g)];
  let nW = hCurr[gIdx(x - 1, y, g)];
  let nE = hCurr[gIdx(x + 1, y, g)];
  let nNW = hCurr[gIdx(x - 1, y - 1, g)];
  let nNE = hCurr[gIdx(x + 1, y - 1, g)];
  let nSW = hCurr[gIdx(x - 1, y + 1, g)];
  let nSE = hCurr[gIdx(x + 1, y + 1, g)];

  let lap = (nN + nS + nW + nE) * 0.2 + (nNW + nNE + nSW + nSE) * 0.05 - curr;
  let c2 = u.sim.x;

  // Absorbing sponge boundary (outer 22 cells) prevents harsh rectangular edge bounce
  let edgeDist = min(min(f32(x), f32(g - 1 - x)), min(f32(y), f32(g - 1 - y)));
  let sponge = smoothstep(0.0, 22.0, edgeDist);
  let damp = mix(0.84, u.sim.y, sponge);

  // Subtle physical viscosity term (0.018 * lap on velocity) removes Nyquist grid ringing cleanly
  let vel = curr - prev;
  var nextH = (curr + vel * 0.992 + c2 * lap) * damp;
  // Gentle 1.5% smoothing keeps splash cores pure liquid glass
  nextH = nextH + lap * 0.016;

  // Diffuse chromatic ripple pigment smoothly outward along wave fronts
  let colC = cCurr[idx];
  let colAvg = (
    cCurr[gIdx(x, y - 1, g)] +
    cCurr[gIdx(x, y + 1, g)] +
    cCurr[gIdx(x - 1, y, g)] +
    cCurr[gIdx(x + 1, y, g)]
  ) * 0.25;
  var nextC = mix(colC, colAvg, 0.22) * mix(0.90, 0.986, sponge);

  // Inject queued ephemeral raindrop impulses (physical Mexican-hat crown profile)
  let dropCount = i32(u.dims.y + 0.5);
  if (dropCount > 0) {
    let uv = (vec2<f32>(f32(x), f32(y)) + 0.5) / u.dims.x;
    for (var i: i32 = 0; i < dropCount; i = i + 1) {
      let d = drops[i];
      let delta = uv - d.posRad.xy;
      let rad = max(0.004, d.posRad.z);
      let d2 = dot(delta, delta);
      let cutoff = rad * 3.4;
      if (d2 < cutoff * cutoff) {
        let rNorm = sqrt(d2) / rad;
        // Center cavity depression + subtle lifted splash crown ring -> crisp wave train
        let cavity = -exp(-rNorm * rNorm * 1.15);
        let crown = 0.36 * exp(-pow((rNorm - 1.38) * 1.65, 2.0));
        let impulse = (cavity + crown) * d.posRad.w;
        nextH += impulse;

        // Stamp luminous ephemeral-kind pigment around the impact ring
        let ringMask = exp(-pow((rNorm - 0.85) * 1.2, 2.0)) * clamp(d.posRad.w * 0.95, 0.35, 1.4);
        nextC = vec4<f32>(
          min(vec3<f32>(2.4), nextC.rgb + d.tint.rgb * ringMask),
          min(2.0, nextC.a + ringMask)
        );
      }
    }
  }

  hNext[idx] = clamp(nextH, -2.5, 2.5);
  cNext[idx] = nextC;
}
`;

export const RAIN_RENDER_WGSL = /* wgsl */ `
struct RainUniforms {
  dims: vec4<f32>,    // x = gridSize, y = dropCount, z = timeSec, w = aspect
  sim: vec4<f32>,     // x = waveSpeed2, y = damping, z = mood (0/1/2), w = isLight
  view: vec4<f32>,    // x = canvasW, y = canvasH, z = dpr, w = reducedMotion
  extra: vec4<f32>,   // x = causticGain, y = tintGain, z = 0, w = 0
};

@group(0) @binding(0) var<uniform> u: RainUniforms;
@group(0) @binding(1) var<storage, read> hField: array<f32>;
@group(0) @binding(2) var<storage, read> cField: array<vec4<f32>>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) ndc: vec2<f32>,
};

@vertex
fn vs(@builtin(vertex_index) vid: u32) -> VsOut {
  var pts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0)
  );
  let p = pts[vid];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  out.ndc = p;
  return out;
}

fn sampleH(uv: vec2<f32>, g: i32) -> f32 {
  let cUv = clamp(uv, vec2<f32>(0.002), vec2<f32>(0.998));
  let f = cUv * f32(g - 1);
  let x0 = i32(floor(f.x));
  let y0 = i32(floor(f.y));
  let x1 = min(x0 + 1, g - 1);
  let y1 = min(y0 + 1, g - 1);
  let tx = fract(f.x);
  let ty = fract(f.y);
  let h00 = hField[u32(y0 * g + x0)];
  let h10 = hField[u32(y0 * g + x1)];
  let h01 = hField[u32(y1 * g + x0)];
  let h11 = hField[u32(y1 * g + x1)];
  return mix(mix(h00, h10, tx), mix(h01, h11, tx), ty);
}

fn sampleC(uv: vec2<f32>, g: i32) -> vec4<f32> {
  let cUv = clamp(uv, vec2<f32>(0.002), vec2<f32>(0.998));
  let f = cUv * f32(g - 1);
  let x0 = i32(floor(f.x));
  let y0 = i32(floor(f.y));
  let x1 = min(x0 + 1, g - 1);
  let y1 = min(y0 + 1, g - 1);
  let tx = fract(f.x);
  let ty = fract(f.y);
  let c00 = cField[u32(y0 * g + x0)];
  let c10 = cField[u32(y0 * g + x1)];
  let c01 = cField[u32(y1 * g + x0)];
  let c11 = cField[u32(y1 * g + x1)];
  return mix(mix(c00, c10, tx), mix(c01, c11, tx), ty);
}

fn hash21(p: vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}

fn noise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u2 = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2<f32>(1.0, 0.0)), u2.x),
    mix(hash21(i + vec2<f32>(0.0, 1.0)), hash21(i + vec2<f32>(1.0, 1.0)), u2.x),
    u2.y
  );
}

fn fbm(p: vec2<f32>) -> f32 {
  var v = 0.0;
  var a = 0.5;
  var q = p;
  for (var i: i32 = 0; i < 4; i = i + 1) {
    v += a * noise2(q);
    q = q * 2.04 + vec2<f32>(17.3, 9.1);
    a *= 0.5;
  }
  return v;
}

fn pondBed(uv: vec2<f32>, mood: f32, isLight: bool) -> vec3<f32> {
  // Subtle submerged river-stone & fine slate grain under the water
  let grain = fbm(uv * 11.5);
  let fine = noise2(uv * 48.0);
  let pebble = smoothstep(0.32, 0.78, fbm(uv * 22.0 + vec2<f32>(grain * 1.4, -grain * 1.1)));

  if (mood > 1.5 && isLight) {
    // Zen Courtyard (Light Mode): luminous wet pale slate & river stone
    let base = mix(vec3<f32>(0.76, 0.79, 0.80), vec3<f32>(0.64, 0.69, 0.71), pebble);
    return base * (0.94 + 0.08 * fine);
  }
  if (mood > 1.5) {
    // Zen Courtyard (Dark Mode): serene deep jade-slate stone
    let base = mix(vec3<f32>(0.024, 0.042, 0.048), vec3<f32>(0.055, 0.085, 0.092), pebble);
    return base * (0.9 + 0.16 * fine);
  }
  if (mood > 0.5) {
    // Neon Tokyo: dark rain-slicked obsidian basalt
    let base = mix(vec3<f32>(0.006, 0.007, 0.014), vec3<f32>(0.018, 0.014, 0.030), pebble);
    return base * (0.88 + 0.2 * fine);
  }
  // Midnight Rain: deep nocturnal river slate
  let base = mix(vec3<f32>(0.006, 0.012, 0.024), vec3<f32>(0.016, 0.028, 0.048), pebble);
  return base * (0.9 + 0.16 * fine);
}

fn skyReflection(rd: vec3<f32>, uv: vec2<f32>, t: f32, mood: f32, isLight: bool) -> vec3<f32> {
  let cloud = fbm(rd.xy * 3.2 + vec2<f32>(t * 0.018, -t * 0.011));
  if (mood > 1.5 && isLight) {
    // Soft bright overcast Zen courtyard sky
    let sky = mix(vec3<f32>(0.88, 0.91, 0.94), vec3<f32>(0.98, 0.99, 1.0), cloud);
    let sun = pow(max(0.0, dot(rd, normalize(vec3<f32>(0.35, -0.45, 0.82)))), 18.0);
    return sky + vec3<f32>(0.35, 0.34, 0.30) * sun;
  }
  if (mood > 1.5) {
    // Dark Zen moonlit mist
    let sky = mix(vec3<f32>(0.03, 0.06, 0.08), vec3<f32>(0.12, 0.19, 0.22), cloud);
    let moon = pow(max(0.0, dot(rd, normalize(vec3<f32>(0.32, -0.42, 0.85)))), 28.0);
    return sky + vec3<f32>(0.75, 0.88, 0.86) * moon;
  }
  if (mood > 0.5) {
    // Neon Tokyo: rain-slicked dark mirror reflecting warm amber, cyan, and magenta city bokeh
    var sky = mix(vec3<f32>(0.012, 0.010, 0.028), vec3<f32>(0.048, 0.025, 0.085), cloud);
    let b1 = exp(-length(rd.xy - vec2<f32>(-0.34, -0.22)) * 4.8);
    let b2 = exp(-length(rd.xy - vec2<f32>(0.36, -0.18)) * 4.5);
    let b3 = exp(-length(rd.xy - vec2<f32>(0.04, 0.34)) * 5.2);
    let b4 = exp(-length(rd.xy - vec2<f32>(-0.18, 0.26)) * 6.0);
    sky += b1 * vec3<f32>(0.12, 0.92, 1.15) * 0.78;
    sky += b2 * vec3<f32>(1.25, 0.18, 0.58) * 0.75;
    sky += b3 * vec3<f32>(1.20, 0.68, 0.14) * 0.70;
    sky += b4 * vec3<f32>(0.45, 0.28, 1.15) * 0.62;
    return sky;
  }
  // Midnight Rain: deep nocturnal cobalt sky + silver moonlit sheen
  var sky = mix(vec3<f32>(0.012, 0.026, 0.060), vec3<f32>(0.065, 0.125, 0.215), cloud);
  let moonDir = normalize(vec3<f32>(0.34, -0.42, 0.84));
  let moonGlow = pow(max(0.0, dot(rd, moonDir)), 24.0);
  let rimGlow = pow(max(0.0, dot(rd, normalize(vec3<f32>(-0.48, 0.36, 0.80)))), 14.0);
  sky += vec3<f32>(0.85, 0.94, 1.15) * moonGlow * 0.92;
  sky += vec3<f32>(0.18, 0.48, 0.78) * rimGlow * 0.34;
  return sky;
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4<f32> {
  let g = i32(u.dims.x + 0.5);
  let t = u.dims.z;
  let aspect = u.dims.w;
  let mood = u.sim.z;
  let isLight = u.sim.w > 0.5;

  // Aspect-fill (cover) crop so every ripple is geometrically circular on any viewport
  let pondUv = (in.uv - 0.5) * vec2<f32>(min(1.0, aspect), min(1.0, 1.0 / aspect)) + 0.5;
  let eps = 1.15 / u.dims.x;

  let hC = sampleH(pondUv, g);
  let hL = sampleH(pondUv - vec2<f32>(eps, 0.0), g);
  let hR = sampleH(pondUv + vec2<f32>(eps, 0.0), g);
  let hU = sampleH(pondUv - vec2<f32>(0.0, eps), g);
  let hD = sampleH(pondUv + vec2<f32>(0.0, eps), g);

  // Surface normal (amplified crisply so fine capillary ripples sparkle)
  let slopeScale = 3.4;
  let dx = (hR - hL) * slopeScale;
  let dy = (hD - hU) * slopeScale;
  let n = normalize(vec3<f32>(-dx, -dy, 1.0));

  // Slightly tilted overhead camera vector for natural perspective depth
  let vDir = normalize(vec3<f32>(-in.ndc.x * 0.18 * aspect, in.ndc.y * 0.18, 1.0));
  let ndotv = max(dot(n, vDir), 0.001);

  // Snell's-law underwater refraction
  let refrUv = pondUv + n.xy * 0.038;
  var bed = pondBed(refrUv, mood, isLight);

  // Real optical curvature caustics (concave wave troughs focus light onto submerged stone)
  let curv = (hL + hR + hU + hD) - 4.0 * hC;
  let causticFocus = pow(clamp(curv * 4.2, 0.0, 1.0), 1.65) + pow(clamp(-curv * 3.1, 0.0, 1.0), 2.1) * 0.35;
  let causticCol = select(
    select(vec3<f32>(0.38, 0.76, 1.0), vec3<f32>(0.85, 0.52, 1.0), mood > 0.5),
    select(vec3<f32>(0.42, 0.85, 0.80), vec3<f32>(0.98, 0.99, 1.0), isLight),
    mood > 1.5
  );
  bed += causticCol * causticFocus * u.extra.x * select(0.58, 0.28, isLight && mood > 1.5);

  // Ephemeral-kind bioluminescent pigment diffused along the active wave rings
  let dye = sampleC(pondUv + n.xy * 0.015, g);
  let crestEnergy = clamp(length(vec2<f32>(dx, dy)) * 1.65 + abs(hC) * 1.4, 0.0, 1.6);

  // Physical Schlick Fresnel reflection of sky / rain bokeh
  let reflDir = reflect(-vDir, n);
  let sky = skyReflection(reflDir, pondUv, t, mood, isLight);
  let f0 = select(0.055, 0.08, isLight && mood > 1.5);
  let fresnel = clamp(f0 + (1.0 - f0) * pow(1.0 - ndotv, 4.2) + length(n.xy) * 0.26, 0.0, 0.92);

  var col = mix(bed, sky, fresnel);

  // Add subtle chromatic glow from the ephemeral event along its wave crests & caustics
  if (isLight && mood > 1.5) {
    // In light Zen mode, tint ripples like delicate watercolor ink rather than additive neon
    let inkMask = clamp(dye.a * (0.28 + 0.55 * crestEnergy), 0.0, 0.58);
    let inkCol = mix(vec3<f32>(0.12, 0.36, 0.48), dye.rgb * 0.58, 0.72);
    col = mix(col, inkCol, inkMask);
  } else {
    let glowBoost = u.extra.y * (0.26 + 0.88 * crestEnergy);
    col += dye.rgb * glowBoost * 0.42;
  }

  // Crisp twin specular glints on ripple crests (moon/key + cool fill)
  let keyDir = normalize(vec3<f32>(0.38, -0.44, 0.81));
  let fillDir = normalize(vec3<f32>(-0.52, 0.34, 0.78));
  let hKey = normalize(keyDir + vDir);
  let hFill = normalize(fillDir + vDir);
  let specKey = pow(max(dot(n, hKey), 0.0), 110.0);
  let specFill = pow(max(dot(n, hFill), 0.0), 54.0);

  let keyCol = select(
    select(vec3<f32>(1.15, 1.28, 1.45), vec3<f32>(1.45, 0.92, 1.15), mood > 0.5),
    select(vec3<f32>(1.05, 1.22, 1.18), vec3<f32>(0.95, 0.97, 1.0), isLight),
    mood > 1.5
  );
  let fillCol = select(
    select(vec3<f32>(0.32, 0.75, 1.15), vec3<f32>(0.22, 1.15, 1.35), mood > 0.5),
    vec3<f32>(0.42, 0.78, 0.74),
    mood > 1.5
  );

  col += specKey * keyCol * select(1.45, 0.65, isLight && mood > 1.5);
  col += specFill * fillCol * select(0.55, 0.25, isLight && mood > 1.5);

  // Subtle vignette + ACES filmic tonemapping
  let vig = clamp(1.0 - dot(in.ndc * 0.42, in.ndc * 0.42), 0.45, 1.0);
  if (isLight && mood > 1.5) {
    col = clamp(col * (0.94 + 0.06 * vig), vec3<f32>(0.0), vec3<f32>(1.0));
  } else {
    col = aces(col * vig * 1.12);
    col = pow(col, vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(col, 1.0);
}
`;

export class RainWebGpuEngine {
  private canvas: HTMLCanvasElement;
  private device: GPUDeviceLike;
  private context: GPUCanvasContextLike;
  private format: string;
  private options: RainRenderOptions;
  private destroyed = false;

  private wavePipe: GPUPipelineLayoutOwner;
  private renderPipe: GPUPipelineLayoutOwner;

  private uniformBuf: GPUBufferLike;
  private dropBuf: GPUBufferLike;
  private hBufs: [GPUBufferLike, GPUBufferLike, GPUBufferLike];
  private cBufs: [GPUBufferLike, GPUBufferLike];

  // 6 cycle states (3 height ring slots × 2 color ping-pong slots)
  private waveGroups: unknown[];
  private renderGroups: unknown[];
  private stepIndex = 0;

  private uData = new Float32Array(UNIFORM_FLOATS);
  private dropData = new Float32Array(MAX_DROPS_PER_FRAME * DROP_FLOATS);
  private queue: RainDrop[] = [];

  private widthCss = 1;
  private heightCss = 1;
  private dpr = 1;
  private startMs = performance.now();

  private constructor(
    canvas: HTMLCanvasElement,
    device: GPUDeviceLike,
    context: GPUCanvasContextLike,
    format: string,
    options: RainRenderOptions,
  ) {
    this.canvas = canvas;
    this.device = device;
    this.context = context;
    this.format = format;
    this.options = { ...options };

    const waveMod = device.createShaderModule({ code: RAIN_WAVE_STEP_WGSL, label: "rain-wave" });
    const renderMod = device.createShaderModule({ code: RAIN_RENDER_WGSL, label: "rain-render" });

    this.wavePipe = device.createComputePipeline({
      layout: "auto",
      compute: { module: waveMod, entryPoint: "main" },
    });
    this.renderPipe = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: renderMod, entryPoint: "vs" },
      fragment: { module: renderMod, entryPoint: "fs", targets: [{ format }] },
      primitive: { topology: "triangle-list" },
    });

    this.uniformBuf = device.createBuffer({
      size: UNIFORM_FLOATS * 4,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    this.dropBuf = device.createBuffer({
      size: MAX_DROPS_PER_FRAME * DROP_FLOATS * 4,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
    });

    const cells = RAIN_GRID_SIZE * RAIN_GRID_SIZE;
    const mkStorage = (bytes: number) =>
      device.createBuffer({ size: bytes, usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST });

    this.hBufs = [mkStorage(cells * 4), mkStorage(cells * 4), mkStorage(cells * 4)];
    this.cBufs = [mkStorage(cells * 16), mkStorage(cells * 16)];

    const waveLayout = this.wavePipe.getBindGroupLayout(0);
    const renderLayout = this.renderPipe.getBindGroupLayout(0);

    // Pre-build all 6 ring-slot bind groups once so per-frame overhead is zero
    this.waveGroups = [];
    this.renderGroups = [];
    for (let s = 0; s < 6; s++) {
      const hPrev = this.hBufs[s % 3];
      const hCurr = this.hBufs[(s + 1) % 3];
      const hNext = this.hBufs[(s + 2) % 3];
      const cCurr = this.cBufs[s % 2];
      const cNext = this.cBufs[(s + 1) % 2];

      this.waveGroups.push(
        device.createBindGroup({
          layout: waveLayout,
          entries: [
            { binding: 0, resource: { buffer: this.uniformBuf } },
            { binding: 1, resource: { buffer: hPrev } },
            { binding: 2, resource: { buffer: hCurr } },
            { binding: 3, resource: { buffer: hNext } },
            { binding: 4, resource: { buffer: cCurr } },
            { binding: 5, resource: { buffer: cNext } },
            { binding: 6, resource: { buffer: this.dropBuf } },
          ],
        }),
      );

      this.renderGroups.push(
        device.createBindGroup({
          layout: renderLayout,
          entries: [
            { binding: 0, resource: { buffer: this.uniformBuf } },
            { binding: 1, resource: { buffer: hNext } },
            { binding: 2, resource: { buffer: cNext } },
          ],
        }),
      );
    }
  }

  static async create(
    canvas: HTMLCanvasElement,
    options: RainRenderOptions,
  ): Promise<RainWebGpuEngine | null> {
    const gpu = getNavigatorGpu();
    if (!gpu) return null;
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter || adapter.isFallbackAdapter) return null;
    const device = await adapter.requestDevice();
    const context = canvas.getContext("webgpu") as GPUCanvasContextLike | null;
    if (!context) {
      device.destroy();
      return null;
    }
    const format = gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });
    return new RainWebGpuEngine(canvas, device, context, format, options);
  }

  setOptions(next: Partial<RainRenderOptions>) {
    this.options = { ...this.options, ...next };
  }

  resize(widthCss: number, heightCss: number, dpr: number) {
    if (this.destroyed) return;
    this.widthCss = Math.max(1, widthCss);
    this.heightCss = Math.max(1, heightCss);
    this.dpr = Math.min(2, Math.max(1, dpr));
    const pxW = Math.max(2, Math.round(this.widthCss * this.dpr));
    const pxH = Math.max(2, Math.round(this.heightCss * this.dpr));
    if (this.canvas.width !== pxW || this.canvas.height !== pxH) {
      this.canvas.width = pxW;
      this.canvas.height = pxH;
      this.context.configure({ device: this.device, format: this.format, alphaMode: "opaque" });
    }
  }

  /** Convert CSS canvas pointer coordinates into aspect-corrected pond UV [0..1]. */
  cssToPondUv(cssX: number, cssY: number): [number, number] {
    const rawU = Math.max(0, Math.min(1, cssX / Math.max(1, this.widthCss)));
    const rawV = Math.max(0, Math.min(1, cssY / Math.max(1, this.heightCss)));
    const aspect = this.widthCss / Math.max(1, this.heightCss);
    const u = (rawU - 0.5) * Math.min(1, aspect) + 0.5;
    const v = (rawV - 0.5) * Math.min(1, 1 / aspect) + 0.5;
    return [Math.max(0.03, Math.min(0.97, u)), Math.max(0.03, Math.min(0.97, v))];
  }

  /** Queue an ephemeral raindrop for the next GPU compute step (zero allocations on GPU path). */
  enqueueDrop(drop: RainDrop) {
    if (this.destroyed) return;
    if (this.queue.length >= MAX_DROPS_PER_FRAME) {
      this.queue.shift();
    }
    this.queue.push(drop);
  }

  /** Clear the pond back to calm glass water. */
  clearPond() {
    if (this.destroyed) return;
    const zerosH = new Float32Array(RAIN_GRID_SIZE * RAIN_GRID_SIZE);
    const zerosC = new Float32Array(RAIN_GRID_SIZE * RAIN_GRID_SIZE * 4);
    for (const b of this.hBufs) this.device.queue.writeBuffer(b, 0, zerosH);
    for (const b of this.cBufs) this.device.queue.writeBuffer(b, 0, zerosC);
    this.queue.length = 0;
  }

  renderFrame(nowMs = performance.now()) {
    if (this.destroyed || this.canvas.width < 2 || this.canvas.height < 2) return;

    const dropCount = Math.min(MAX_DROPS_PER_FRAME, this.queue.length);
    if (dropCount > 0) {
      for (let i = 0; i < dropCount; i++) {
        const d = this.queue[i];
        const off = i * DROP_FLOATS;
        this.dropData[off + 0] = d.u;
        this.dropData[off + 1] = d.v;
        this.dropData[off + 2] = d.radius;
        this.dropData[off + 3] = d.strength;
        this.dropData[off + 4] = d.r;
        this.dropData[off + 5] = d.g;
        this.dropData[off + 6] = d.b;
        this.dropData[off + 7] = d.kindCode;
      }
      this.queue.length = 0;
      this.device.queue.writeBuffer(this.dropBuf, 0, this.dropData, 0, dropCount * DROP_FLOATS);
    }

    const moodCode = this.options.mood === "neon" ? 1 : this.options.mood === "zen" ? 2 : 0;
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const timeSec = (nowMs - this.startMs) / 1000;

    this.uData[0] = RAIN_GRID_SIZE;
    this.uData[1] = dropCount;
    this.uData[2] = timeSec;
    this.uData[3] = aspect;
    this.uData[4] = this.options.reducedMotion ? 0.18 : 0.36; // waveSpeed^2 (9-pt isotropic)
    this.uData[5] = this.options.reducedMotion ? 0.986 : 0.994; // damping
    this.uData[6] = moodCode;
    this.uData[7] = this.options.isLight ? 1 : 0;
    this.uData[8] = this.canvas.width;
    this.uData[9] = this.canvas.height;
    this.uData[10] = this.dpr;
    this.uData[11] = this.options.reducedMotion ? 1 : 0;
    this.uData[12] = 1.0; // causticGain
    this.uData[13] = 1.0; // tintGain
    this.uData[14] = 0;
    this.uData[15] = 0;

    this.device.queue.writeBuffer(this.uniformBuf, 0, this.uData);

    // 1st compute step injects queued drops; 2nd substep propagates waves briskly across the pond
    const slotA = this.stepIndex % 6;
    this.stepIndex++;
    const encoderA = this.device.createCommandEncoder();
    const cpassA = encoderA.beginComputePass();
    cpassA.setPipeline(this.wavePipe);
    cpassA.setBindGroup(0, this.waveGroups[slotA]);
    cpassA.dispatchWorkgroups(RAIN_GRID_SIZE / 16, RAIN_GRID_SIZE / 16);
    cpassA.end();
    this.device.queue.submit([encoderA.finish()]);

    // Substep 2 (zero drops injected) + fullscreen optical render pass
    this.uData[1] = 0;
    this.device.queue.writeBuffer(this.uniformBuf, 0, this.uData);

    const slotB = this.stepIndex % 6;
    this.stepIndex++;
    const encoderB = this.device.createCommandEncoder();
    const cpassB = encoderB.beginComputePass();
    cpassB.setPipeline(this.wavePipe);
    cpassB.setBindGroup(0, this.waveGroups[slotB]);
    cpassB.dispatchWorkgroups(RAIN_GRID_SIZE / 16, RAIN_GRID_SIZE / 16);
    cpassB.end();

    const view = this.context.getCurrentTexture().createView();
    const rpass = encoderB.beginRenderPass({
      colorAttachments: [
        {
          view,
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0.01, g: 0.015, b: 0.025, a: 1 },
        },
      ],
    });
    rpass.setPipeline(this.renderPipe);
    rpass.setBindGroup(0, this.renderGroups[slotB]);
    rpass.draw(3, 1, 0, 0);
    rpass.end();

    this.device.queue.submit([encoderB.finish()]);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      this.uniformBuf.destroy();
      this.dropBuf.destroy();
      for (const b of this.hBufs) b.destroy();
      for (const b of this.cBufs) b.destroy();
      this.context.unconfigure?.();
      this.device.destroy();
    } catch {
      // ignore teardown errors
    }
  }
}
