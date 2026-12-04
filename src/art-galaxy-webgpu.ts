// WebGPU (Metal-backed on macOS WKWebView) Galaxy engine for Buzz Vizz:
// - GPU compute shader for differential spiral rotation & 3D agent satellite orbits
// - 3D ray-plane projected galactic dust nebula & central bulge backdrop
// - Instanced 3D Bézier causal trace arcs with traveling photon pulses
// - Instanced Airy-disc human stars & 4-point diffraction agent stars (16k+ stars at 120 FPS)
// - Orbital 3D camera + accurate CPU screen-space hit-testing & label projection
import {
  GPU_BUFFER_USAGE,
  getNavigatorGpu,
  type GPUBufferLike,
  type GPUCanvasContextLike,
  type GPUDeviceLike,
  type GPUPipelineLayoutOwner,
} from "./webgpu-support";
import type {
  GalaxyArcFilter,
  GalaxyFocus,
  GalaxySnapshot,
  GalaxyStar,
  GalaxyStarFilter,
} from "./art-galaxy-model";

const MAX_STAR_CAPACITY = 32_768;
const MAX_ARC_CAPACITY = 16_384;
const ARC_SEGMENTS = 24;
const ARC_VERTS_PER_INSTANCE = ARC_SEGMENTS * 6;
const UNIFORM_BYTES = 224; // 14 * vec4<f32> (2 * mat4 + 6 * vec4)

const STAR_IN_FLOATS = 16; // 64 bytes
const STAR_OUT_FLOATS = 8; // 32 bytes
const ARC_IN_FLOATS = 8; // 32 bytes

export type GalaxyCamera = {
  /** Azimuth around Z axis (radians). */
  yaw: number;
  /** Elevation above the galactic plane (radians, 0.08..1.48). */
  pitch: number;
  /** Distance from target (0.45..4.6). */
  distance: number;
  targetX: number;
  targetY: number;
  targetZ: number;
};

export type ProjectedLabel = {
  star: GalaxyStar;
  x: number;
  y: number;
  isCenter: boolean;
  isPrimary: boolean;
  isMe: boolean;
};

export type GalaxyRenderOptions = {
  isLight: boolean;
  starFilter: GalaxyStarFilter;
  arcFilter: GalaxyArcFilter;
  autoOrbit: boolean;
  reducedMotion: boolean;
  mePubkey: string | null;
};

// ---------------- Minimal 4x4 Column-Major Matrix Math ----------------

function mat4Perspective(fovRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1.0 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / Math.max(0.01, aspect);
  out[5] = f;
  out[10] = far * nf;
  out[11] = -1;
  out[14] = far * near * nf;
  return out;
}

function mat4LookAt(
  eyeX: number,
  eyeY: number,
  eyeZ: number,
  tx: number,
  ty: number,
  tz: number,
): { view: Float32Array; right: [number, number, number]; up: [number, number, number] } {
  let fx = tx - eyeX;
  let fy = ty - eyeY;
  let fz = tz - eyeZ;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;

  // World up = (0, 0, 1)
  let rx = fy * 1 - fz * 0;
  let ry = fz * 0 - fx * 1;
  let rz = fx * 0 - fy * 0;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl;
  ry /= rl;
  rz /= rl;

  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const view = new Float32Array(16);
  view[0] = rx;
  view[4] = ry;
  view[8] = rz;
  view[12] = -(rx * eyeX + ry * eyeY + rz * eyeZ);

  view[1] = ux;
  view[5] = uy;
  view[9] = uz;
  view[13] = -(ux * eyeX + uy * eyeY + uz * eyeZ);

  view[2] = -fx;
  view[6] = -fy;
  view[10] = -fz;
  view[14] = fx * eyeX + fy * eyeY + fz * eyeZ;

  view[15] = 1;
  return { view, right: [rx, ry, rz], up: [ux, uy, uz] };
}

function mat4Mul(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4 + 0];
    const b1 = b[c * 4 + 1];
    const b2 = b[c * 4 + 2];
    const b3 = b[c * 4 + 3];
    out[c * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function mat4Invert(m: Float32Array): Float32Array {
  const inv = new Float32Array(16);
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-12) return inv;
  det = 1.0 / det;

  inv[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  inv[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  inv[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  inv[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  inv[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  inv[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  inv[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  inv[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  inv[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  inv[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  inv[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  inv[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  inv[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  inv[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  inv[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  inv[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return inv;
}

/** Shared analytical position matching the WGSL compute shader exactly (used for 3D hit-testing & labels). */
export function evaluateStarWorldPos(
  stars: readonly GalaxyStar[],
  index: number,
  timeSec: number,
  reducedMotion: boolean,
): [number, number, number] {
  const s = stars[index];
  if (!s) return [0, 0, 0];
  const motion = reducedMotion ? 0 : 1;

  if (s.isAgent && s.ownerIndex >= 0 && s.ownerIndex < stars.length) {
    const owner = stars[s.ownerIndex];
    const oSpin = owner.orbitSpeed * timeSec * motion;
    const oc = Math.cos(oSpin);
    const os = Math.sin(oSpin);
    const ox = owner.x * oc - owner.y * os;
    const oy = owner.x * os + owner.y * oc;
    const oz = owner.z;

    const ang = s.orbitPhase + s.orbitSpeed * timeSec * motion;
    const r = s.orbitRadius;
    const ct = Math.cos(s.orbitTilt);
    const st = Math.sin(s.orbitTilt);
    const lx = Math.cos(ang) * r;
    const ly = Math.sin(ang) * r * ct;
    const lz = Math.sin(ang) * r * st + 0.028;
    return [ox + lx, oy + ly, oz + lz];
  }

  const spin = s.orbitSpeed * timeSec * motion;
  const c = Math.cos(spin);
  const sn = Math.sin(spin);
  return [s.x * c - s.y * sn, s.x * sn + s.y * c, s.z];
}

// ---------------- WGSL Shaders (100% WebGPU / Metal Compatible) ----------------

const SHARED_UNIFORMS_WGSL = /* wgsl */ `
struct Uniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  camRight: vec4<f32>,
  camUp: vec4<f32>,
  camPos: vec4<f32>,
  timeParams: vec4<f32>,
  viewParams: vec4<f32>,
  filterParams: vec4<f32>,
};

struct StarInput {
  basePos: vec4<f32>,
  orbit: vec4<f32>,
  info: vec4<f32>,
  pulse: vec4<f32>,
};

struct StarComputed {
  worldPos: vec4<f32>,
  visual: vec4<f32>,
};

struct ArcInput {
  endpoints: vec4<f32>,
  style: vec4<f32>,
};
`;

export const GALAXY_COMPUTE_WGSL = /* wgsl */ `
${SHARED_UNIFORMS_WGSL}

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var<storage, read> starsIn: array<StarInput>;
@group(0) @binding(2) var<storage, read_write> starsOut: array<StarComputed>;

fn hasFlag(mask: u32, bit: u32) -> bool {
  return (mask & (1u << bit)) != 0u;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let count = u32(u.timeParams.w);
  if (idx >= count) {
    return;
  }

  let s = starsIn[idx];
  let timeSec = u.timeParams.x;
  let hasFocus = u.timeParams.z > 0.5;
  let starFilter = u32(u.filterParams.x + 0.5);
  let motion = select(1.0, 0.0, u.filterParams.z > 0.5);

  let isAgent = s.info.x > 0.5;
  let statusCode = s.info.y;
  let ownerIdxF = s.info.z;
  let flags = u32(s.info.w + 0.5);

  let isMe = hasFlag(flags, 0u);
  let isTraced = hasFlag(flags, 1u);
  let isCenter = hasFlag(flags, 2u);
  let isPrimary = hasFlag(flags, 3u);
  let isSecondary = hasFlag(flags, 4u);

  var pos = s.basePos.xyz;
  if (isAgent && ownerIdxF >= 0.0 && u32(ownerIdxF) < count) {
    let owner = starsIn[u32(ownerIdxF)];
    let oSpin = owner.orbit.y * timeSec * motion;
    let oc = cos(oSpin);
    let os = sin(oSpin);
    let ox = owner.basePos.x * oc - owner.basePos.y * os;
    let oy = owner.basePos.x * os + owner.basePos.y * oc;
    let oz = owner.basePos.z;

    let ang = s.orbit.z + s.orbit.y * timeSec * motion;
    let r = s.orbit.x;
    let ct = cos(s.orbit.w);
    let st = sin(s.orbit.w);
    let lx = cos(ang) * r;
    let ly = sin(ang) * r * ct;
    let lz = sin(ang) * r * st + 0.028;
    pos = vec3<f32>(ox + lx, oy + ly, oz + lz);
  } else {
    let spin = s.orbit.y * timeSec * motion;
    let c = cos(spin);
    let sn = sin(spin);
    pos = vec3<f32>(pos.x * c - pos.y * sn, pos.x * sn + pos.y * c, pos.z);
  }

  let prominence = s.basePos.w;
  let traceNorm = s.pulse.y;
  let seed = s.pulse.w;
  let twinkle = 0.86 + 0.14 * sin(timeSec * (1.3 + seed * 2.4) + seed * 62.8318);

  // Live pulse shockwave flare (lasts 8 seconds)
  let pulseAge = s.pulse.x;
  var flare = 0.0;
  if (pulseAge >= 0.0 && pulseAge < 8.0) {
    flare = exp(-pulseAge * 0.45);
  }

  // Visibility from filter mode (0=all, 1=traced, 2=online/active)
  var vis = 1.0;
  if (starFilter == 1u && !isTraced && !isCenter && !isPrimary) {
    vis = 0.12;
  } else if (starFilter == 2u && statusCode < 1.5 && !isCenter && !isPrimary && !isMe) {
    vis = 0.10;
  }

  // Focus dimming
  if (hasFocus) {
    if (isCenter) {
      vis = 1.0;
    } else if (isPrimary) {
      vis = max(vis, 0.96);
    } else if (isSecondary) {
      vis = max(vis * 0.52, 0.44);
    } else {
      vis = vis * 0.13;
    }
  }

  // Base visual size in world-ish billboard units (tuned so thousands of stars stay crisp & jewellike)
  let baseSize = select(0.0092, 0.0122, isAgent);
  var scale = baseSize * (0.58 + prominence * 0.72 + traceNorm * 0.28);
  if (statusCode < 0.5) {
    // Offline stars stay delicate yet clearly visible across the galaxy
    scale = baseSize * (0.48 + traceNorm * 0.22);
  }
  if (isCenter) {
    scale = scale * 1.75;
  } else if (isPrimary && hasFocus) {
    scale = scale * 1.32;
  }
  if (isMe) {
    scale = max(scale, 0.022);
  }
  scale = scale * (1.0 + flare * 0.65);

  var brightness = (0.24 + prominence * 0.56) * twinkle + flare * 0.85;
  if (statusCode < 0.5) {
    brightness = (0.18 + traceNorm * 0.18) * twinkle;
  }
  if (isCenter) {
    brightness = max(brightness, 1.35);
  } else if (isPrimary && hasFocus) {
    brightness = max(brightness, 0.96);
  }

  starsOut[idx] = StarComputed(
    vec4<f32>(pos, scale),
    vec4<f32>(brightness, vis, flare, twinkle)
  );
}
`;

export const GALAXY_NEBULA_WGSL = /* wgsl */ `
${SHARED_UNIFORMS_WGSL}

@group(0) @binding(0) var<uniform> u: Uniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) ndc: vec2<f32>,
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
  out.ndc = p;
  return out;
}

fn hash21(p: vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}

fn noise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let s = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
}

fn fbm(p: vec2<f32>) -> f32 {
  var v = 0.0;
  var amp = 0.5;
  var freq = p;
  let rot = mat2x2<f32>(0.80, -0.60, 0.60, 0.80);
  for (var i = 0; i < 4; i = i + 1) {
    v += amp * noise2(freq);
    freq = rot * freq * 2.04 + vec2<f32>(17.1, 31.7);
    amp *= 0.5;
  }
  return v;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4<f32> {
  let isLight = u.timeParams.y > 0.5;
  let timeSec = u.timeParams.x;
  let motion = select(1.0, 0.0, u.filterParams.z > 0.5);

  // Base cosmic / observatory backdrop
  let radialScreen = length(in.ndc * vec2<f32>(u.camRight.w, 1.0));
  var col = select(
    mix(vec3<f32>(0.020, 0.026, 0.052), vec3<f32>(0.008, 0.011, 0.022), smoothstep(0.0, 1.5, radialScreen)),
    mix(vec3<f32>(0.968, 0.962, 0.946), vec3<f32>(0.935, 0.928, 0.908), smoothstep(0.0, 1.5, radialScreen)),
    isLight
  );

  // Unproject ray onto galactic plane z = 0 for true 3D spiral dust & core luminosity
  let nearH = u.invViewProj * vec4<f32>(in.ndc, 0.0, 1.0);
  let farH = u.invViewProj * vec4<f32>(in.ndc, 1.0, 1.0);
  let rayOrigin = nearH.xyz / nearH.w;
  let rayTarget = farH.xyz / farH.w;
  let rayDir = normalize(rayTarget - rayOrigin);

  if (abs(rayDir.z) > 0.002) {
    let t = -rayOrigin.z / rayDir.z;
    if (t > 0.0 && t < 30.0) {
      let hit = rayOrigin.xy + rayDir.xy * t;
      let r = length(hit);
      if (r < 2.2) {
        let rotAng = -timeSec * 0.010 * motion;
        let rc = cos(rotAng);
        let rs = sin(rotAng);
        let p = vec2<f32>(hit.x * rc - hit.y * rs, hit.x * rs + hit.y * rc);

        let ang = atan2(p.y, p.x);
        // 4 logarithmic spiral arms matching placeHumanInGalaxy
        let spiralPhase = 4.0 * (ang - 3.15 * log(1.0 + r * 2.6));
        let armWave = 0.5 + 0.5 * cos(spiralPhase);
        let armRidge = pow(armWave, 2.6);

        let dustNoise = fbm(p * 3.1 + vec2<f32>(r * 0.9, -r * 0.7));
        let fineDust = fbm(p * 6.8 - vec2<f32>(4.2, 2.7));

        let discEnv = exp(-r * r * 1.35);
        let coreGlow = exp(-r * r * 9.5);
        let innerHalo = exp(-r * r * 3.1);
        let armFadeCore = smoothstep(0.03, 0.28, r);
        let spiralGlow = armRidge * armFadeCore * discEnv * (0.45 + 0.78 * dustNoise);

        // Subtle astrometric concentric guide hairlines
        let ringA = smoothstep(0.004, 0.0, abs(r - 0.52)) * 0.14;
        let ringB = smoothstep(0.004, 0.0, abs(r - 1.04)) * 0.16;
        let grazingFade = smoothstep(0.02, 0.22, abs(rayDir.z));

        if (!isLight) {
          let armCol = mix(vec3<f32>(0.09, 0.18, 0.38), vec3<f32>(0.24, 0.20, 0.42), fineDust);
          let coreCol = vec3<f32>(0.36, 0.28, 0.19);
          col += armCol * spiralGlow * 0.68 * grazingFade;
          col += vec3<f32>(0.08, 0.13, 0.26) * innerHalo * (0.55 + 0.45 * dustNoise) * 0.46 * grazingFade;
          col += coreCol * coreGlow * 0.52 * grazingFade;
          col += vec3<f32>(0.32, 0.44, 0.68) * (ringA + ringB) * grazingFade;
        } else {
          let washCol = mix(vec3<f32>(0.72, 0.78, 0.88), vec3<f32>(0.84, 0.77, 0.67), coreGlow);
          let amount = clamp((spiralGlow * 0.32 + innerHalo * 0.15 + coreGlow * 0.22) * grazingFade, 0.0, 0.48);
          col = mix(col, washCol, amount);
          col = mix(col, vec3<f32>(0.38, 0.44, 0.54), (ringA + ringB) * 0.75 * grazingFade);
        }
      }
    }
  }

  // Ultra-faint circular deep-field background starlight (dark mode only)
  if (!isLight) {
    let gridCoord = (in.ndc * 0.5 + 0.5) * vec2<f32>(160.0 * u.camRight.w, 160.0);
    let cell = floor(gridCoord);
    let f = fract(gridCoord);
    let h = hash21(cell);
    if (h > 0.965) {
      let jitter = vec2<f32>(hash21(cell + 19.3), hash21(cell + 73.1)) * 0.6 + 0.2;
      let d = length(f - jitter);
      let pinpoint = smoothstep(0.16, 0.0, d);
      let twinkle = 0.6 + 0.4 * sin(timeSec * (0.7 + h) + h * 900.0);
      let tint = mix(vec3<f32>(0.55, 0.68, 0.92), vec3<f32>(0.92, 0.84, 0.72), fract(h * 37.0));
      col += tint * pinpoint * twinkle * (h - 0.965) * 14.0;
    }
  }

  return vec4<f32>(col, 1.0);
}
`;

export const GALAXY_ARC_WGSL = /* wgsl */ `
${SHARED_UNIFORMS_WGSL}

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var<storage, read> starsOut: array<StarComputed>;
@group(0) @binding(2) var<storage, read> arcsIn: array<ArcInput>;

struct ArcVsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) color: vec4<f32>,
  @location(2) arcInfo: vec4<f32>,
};

fn evalBezier(p0: vec3<f32>, pm: vec3<f32>, p1: vec3<f32>, t: f32) -> vec3<f32> {
  let mt = 1.0 - t;
  return mt * mt * p0 + 2.0 * mt * t * pm + t * t * p1;
}

@vertex
fn vs(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> ArcVsOut {
  var out: ArcVsOut;
  let arcCount = u32(u.filterParams.w + 0.5);
  let starCount = u32(u.timeParams.w + 0.5);
  if (iid >= arcCount || starCount == 0u) {
    out.pos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    return out;
  }

  let arc = arcsIn[iid];
  let fromIdx = u32(arc.endpoints.x + 0.5);
  let toIdx = u32(arc.endpoints.y + 0.5);
  if (fromIdx >= starCount || toIdx >= starCount) {
    out.pos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    return out;
  }

  let kindCode = u32(arc.endpoints.z + 0.5); // 0=fleet, 1=bridge, 2=causal, 3=citation
  let arcFilter = u32(u.filterParams.y + 0.5); // 0=all, 1=causal, 2=citation, 3=fleet
  let hasFocus = u.timeParams.z > 0.5;
  let focusLevel = arc.style.z; // 0=normal, 1=secondary, 2=primary

  var filterPass = true;
  if (arcFilter == 1u && kindCode != 2u && kindCode != 1u) {
    filterPass = false;
  } else if (arcFilter == 2u && kindCode != 3u) {
    filterPass = false;
  } else if (arcFilter == 3u && kindCode != 0u) {
    filterPass = false;
  }

  if (!filterPass && focusLevel < 1.5) {
    out.pos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    return out;
  }

  let s0 = starsOut[fromIdx];
  let s1 = starsOut[toIdx];
  let p0 = s0.worldPos.xyz;
  let p1 = s1.worldPos.xyz;
  let archH = arc.endpoints.w;
  let pm = (p0 + p1) * 0.5 + vec3<f32>(0.0, 0.0, archH);

  let seg = vid / 6u;
  let corner = vid % 6u;
  let segF = f32(${ARC_SEGMENTS});

  var t = f32(seg) / segF;
  var side = -1.0;
  if (corner == 1u) {
    t = f32(seg) / segF;
    side = 1.0;
  } else if (corner == 2u) {
    t = f32(seg + 1u) / segF;
    side = -1.0;
  } else if (corner == 3u) {
    t = f32(seg + 1u) / segF;
    side = -1.0;
  } else if (corner == 4u) {
    t = f32(seg) / segF;
    side = 1.0;
  } else if (corner == 5u) {
    t = f32(seg + 1u) / segF;
    side = 1.0;
  }

  let worldP = evalBezier(p0, pm, p1, t);
  let tNext = min(1.0, t + 0.03);
  let tPrev = max(0.0, t - 0.03);
  let worldPrev = evalBezier(p0, pm, p1, tPrev);
  let worldNext = evalBezier(p0, pm, p1, tNext);

  let clipP = u.viewProj * vec4<f32>(worldP, 1.0);
  let clipPrev = u.viewProj * vec4<f32>(worldPrev, 1.0);
  let clipNext = u.viewProj * vec4<f32>(worldNext, 1.0);

  let invW = 1.0 / max(0.001, clipP.w);
  let ndcPrev = clipPrev.xy / max(0.001, clipPrev.w);
  let ndcNext = clipNext.xy / max(0.001, clipNext.w);
  let vp = max(vec2<f32>(1.0, 1.0), u.viewParams.xy);
  let dpr = max(1.0, u.viewParams.z);

  var dirPx = (ndcNext - ndcPrev) * vp * 0.5;
  let lenPx = length(dirPx);
  if (lenPx < 0.0001) {
    dirPx = vec2<f32>(1.0, 0.0);
  } else {
    dirPx = dirPx / lenPx;
  }
  let perpPx = vec2<f32>(-dirPx.y, dirPx.x);

  let strength = arc.style.x;
  let pulseBoost = arc.style.w;
  var widthPx = select(1.8 + strength * 1.6, 1.3 + strength * 0.9, kindCode == 0u);
  if (focusLevel > 1.5) {
    widthPx = widthPx * 1.75;
  } else if (focusLevel > 0.5) {
    widthPx = widthPx * 1.15;
  }
  widthPx = widthPx * (1.0 + pulseBoost * 0.55) * dpr;

  let offsetNdc = (perpPx * side * widthPx) / vp;
  out.pos = vec4<f32>(clipP.xy + offsetNdc * clipP.w, clipP.z, clipP.w);
  out.uv = vec2<f32>(t, side);

  let isLight = u.timeParams.y > 0.5;
  var rgb = vec3<f32>(0.36, 0.72, 1.0);
  if (!isLight) {
    if (kindCode == 3u) {
      // Citation: luminous violet-cyan wormhole
      rgb = vec3<f32>(0.76, 0.52, 1.0);
    } else if (kindCode == 2u) {
      // Causal: crisp electric sky-cyan
      rgb = vec3<f32>(0.34, 0.78, 1.0);
    } else if (kindCode == 1u) {
      // Bridge: soft seafoam-ice
      rgb = vec3<f32>(0.42, 0.86, 0.78);
    } else {
      // Fleet tether: warm solar gold
      rgb = vec3<f32>(0.98, 0.76, 0.34);
    }
  } else {
    if (kindCode == 3u) {
      rgb = vec3<f32>(0.46, 0.22, 0.72);
    } else if (kindCode == 2u) {
      rgb = vec3<f32>(0.10, 0.42, 0.76);
    } else if (kindCode == 1u) {
      rgb = vec3<f32>(0.12, 0.52, 0.48);
    } else {
      rgb = vec3<f32>(0.74, 0.48, 0.08);
    }
  }

  var alpha = select(0.14 + strength * 0.26, 0.11 + strength * 0.15, kindCode == 0u);
  if (hasFocus) {
    if (focusLevel > 1.5) {
      alpha = min(0.95, 0.52 + strength * 0.42);
    } else if (focusLevel > 0.5) {
      alpha = 0.24 + strength * 0.20;
    } else {
      alpha = alpha * 0.06;
    }
  } else {
    let endVis = min(s0.visual.y, s1.visual.y);
    alpha = alpha * (0.25 + 0.75 * endVis);
  }
  alpha = min(1.0, alpha + pulseBoost * 0.42);

  out.color = vec4<f32>(rgb, alpha);
  out.arcInfo = vec4<f32>(arc.style.y, f32(kindCode), focusLevel, pulseBoost);
  return out;
}

@fragment
fn fs(in: ArcVsOut) -> @location(0) vec4<f32> {
  let t = in.uv.x;
  let v = abs(in.uv.y);
  let core = exp(-v * v * 5.2);
  let endFade = smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.92, t);

  let timeSec = u.timeParams.x;
  let motion = select(1.0, 0.0, u.filterParams.z > 0.5);
  let seed = in.arcInfo.x;
  let kindCode = in.arcInfo.y;
  let focusLevel = in.arcInfo.z;
  let pulseBoost = in.arcInfo.w;

  // Traveling causal photon pulse along from -> to direction
  let speed = select(0.24 + seed * 0.16, 0.15 + seed * 0.08, kindCode < 0.5);
  let photonPos = fract(timeSec * speed * motion + seed * 7.13);
  let distPhoton = abs(t - photonPos);
  let photon = exp(-distPhoton * distPhoton * 120.0) * select(0.85, 0.35, kindCode < 0.5);
  let boostPhoton = select(0.0, photon * 1.4, focusLevel > 1.5 || pulseBoost > 0.15);

  let isLight = u.timeParams.y > 0.5;
  let glow = core * endFade;
  let alpha = clamp(in.color.a * glow + (photon * 0.42 + boostPhoton * 0.35) * core * endFade * in.color.a, 0.0, 1.0);
  if (alpha < 0.004) {
    discard;
  }

  let hotRgb = select(
    in.color.rgb + vec3<f32>(0.55, 0.65, 0.80) * (photon + boostPhoton) * 0.55,
    mix(in.color.rgb, vec3<f32>(0.08, 0.14, 0.24), clamp((photon + boostPhoton) * 0.45, 0.0, 0.6)),
    isLight
  );

  // Premultiplied output for both dark additive and light premultiplied alpha blending
  return vec4<f32>(hotRgb * alpha, alpha);
}
`;

export const GALAXY_STAR_WGSL = /* wgsl */ `
${SHARED_UNIFORMS_WGSL}

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var<storage, read> starsIn: array<StarInput>;
@group(0) @binding(2) var<storage, read> starsOut: array<StarComputed>;

struct StarVsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) local: vec2<f32>,
  @location(1) color: vec4<f32>,
  @location(2) params: vec4<f32>, // x=isAgent, y=flare, z=flags, w=statusCode
};

@vertex
fn vs(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> StarVsOut {
  var out: StarVsOut;
  let starCount = u32(u.timeParams.w + 0.5);
  if (iid >= starCount) {
    out.pos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    return out;
  }

  let sIn = starsIn[iid];
  let sOut = starsOut[iid];
  let vis = sOut.visual.y;
  if (vis < 0.015) {
    out.pos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    return out;
  }

  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(1.0, -1.0),
    vec2<f32>(-1.0, 1.0),
    vec2<f32>(-1.0, 1.0),
    vec2<f32>(1.0, -1.0),
    vec2<f32>(1.0, 1.0)
  );
  let q = corners[vid];

  let worldCenter = sOut.worldPos.xyz;
  let clipCenter = u.viewProj * vec4<f32>(worldCenter, 1.0);
  if (clipCenter.w <= 0.05) {
    out.pos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    return out;
  }

  // Clamp billboard pixel radius so far offline stars remain crisp pinpoints and close stars don't blow out
  let vp = max(vec2<f32>(1.0, 1.0), u.viewParams.xy);
  let dpr = max(1.0, u.viewParams.z);
  let worldRadius = sOut.worldPos.w;
  let pxRadius = clamp((worldRadius * u.camUp.w * vp.y) / clipCenter.w, 2.2 * dpr, 32.0 * dpr);

  let offsetNdc = vec2<f32>((q.x * pxRadius * 2.0) / vp.x, (q.y * pxRadius * 2.0) / vp.y);
  out.pos = vec4<f32>(clipCenter.xy + offsetNdc * clipCenter.w, clipCenter.z, clipCenter.w);
  out.local = q;

  let isLight = u.timeParams.y > 0.5;
  let isAgent = sIn.info.x > 0.5;
  let statusCode = sIn.info.y;
  let flags = u32(sIn.info.w + 0.5);
  let isMe = (flags & 1u) != 0u;
  let hue = sIn.pulse.z;

  var rgb = vec3<f32>(1.0, 1.0, 1.0);
  if (!isLight) {
    if (isMe) {
      rgb = vec3<f32>(0.36, 0.74, 1.0);
    } else if (isAgent) {
      if (statusCode >= 2.5) {
        rgb = vec3<f32>(1.0, 0.84, 0.42);
      } else if (statusCode >= 1.5) {
        rgb = vec3<f32>(0.96, 0.72, 0.30);
      } else {
        // Offline agent: quiet warm bronze-amber star
        rgb = vec3<f32>(0.72, 0.54, 0.28);
      }
    } else {
      if (statusCode >= 2.5) {
        // Active human: radiant warm-white / cyan starlight
        rgb = mix(vec3<f32>(0.90, 0.97, 1.0), vec3<f32>(1.0, 0.96, 0.88), hue);
      } else if (statusCode >= 1.5) {
        // Online human: crisp silver-blue star
        rgb = mix(vec3<f32>(0.76, 0.88, 1.0), vec3<f32>(0.88, 0.86, 1.0), hue);
      } else if (statusCode >= 0.5) {
        // Away human: soft warm ivory
        rgb = vec3<f32>(0.78, 0.74, 0.66);
      } else {
        // Offline human: cool celestial blue-slate pinpoint
        rgb = mix(vec3<f32>(0.42, 0.54, 0.74), vec3<f32>(0.54, 0.50, 0.70), hue);
      }
    }
  } else {
    if (isMe) {
      rgb = vec3<f32>(0.10, 0.42, 0.92);
    } else if (isAgent) {
      if (statusCode >= 2.5) {
        rgb = vec3<f32>(0.82, 0.44, 0.02);
      } else if (statusCode >= 1.5) {
        rgb = vec3<f32>(0.72, 0.42, 0.08);
      } else {
        rgb = vec3<f32>(0.62, 0.46, 0.24);
      }
    } else {
      if (statusCode >= 2.5) {
        rgb = vec3<f32>(0.05, 0.14, 0.28);
      } else if (statusCode >= 1.5) {
        rgb = vec3<f32>(0.14, 0.24, 0.40);
      } else if (statusCode >= 0.5) {
        rgb = vec3<f32>(0.38, 0.36, 0.34);
      } else {
        rgb = vec3<f32>(0.46, 0.50, 0.58);
      }
    }
  }

  let brightness = sOut.visual.x;
  let flare = sOut.visual.z;
  out.color = vec4<f32>(rgb, clamp(brightness * vis, 0.0, 2.0));
  out.params = vec4<f32>(select(0.0, 1.0, isAgent), flare, sIn.info.w, statusCode);
  return out;
}

@fragment
fn fs(in: StarVsOut) -> @location(0) vec4<f32> {
  let p = in.local;
  let r = length(p);
  if (r > 1.0) {
    discard;
  }

  let isLight = u.timeParams.y > 0.5;
  let isAgent = in.params.x > 0.5;
  let flare = in.params.y;
  let flags = u32(in.params.z + 0.5);
  let statusCode = in.params.w;
  let isMe = (flags & 1u) != 0u;
  let isCenter = (flags & 4u) != 0u;

  var intensity = 0.0;
  var coreHot = 0.0;

  if (isAgent) {
    // Crisp 4-point diffraction star + diamond core for agents
    let ax = abs(p.x);
    let ay = abs(p.y);
    let diamond = ax + ay;
    let core = smoothstep(0.30, 0.03, diamond);
    let spikeH = exp(-ay * 22.0) * exp(-ax * 3.8);
    let spikeV = exp(-ax * 22.0) * exp(-ay * 3.8);
    let halo = exp(-r * r * 10.5) * 0.30;
    intensity = core + (spikeH + spikeV) * 0.68 + halo;
    coreHot = smoothstep(0.18, 0.0, diamond);
  } else {
    // Classic Airy-disc stellar core + delicate radial corona for humans
    let core = exp(-r * r * 34.0);
    let halo = exp(-r * r * 9.5) * select(0.32, 0.18, statusCode < 0.5);
    let glint = (exp(-abs(p.y) * 28.0) * exp(-abs(p.x) * 5.2) + exp(-abs(p.x) * 28.0) * exp(-abs(p.y) * 5.2)) *
      select(0.0, 0.28, statusCode >= 2.5);
    intensity = core + halo + glint;
    coreHot = exp(-r * r * 56.0);
  }

  // Shockwave pulse ring for live events
  if (flare > 0.02) {
    let ringR = 0.25 + (1.0 - flare) * 0.68;
    let ring = smoothstep(0.09, 0.0, abs(r - ringR)) * flare * 0.9;
    intensity += ring;
  }

  // Selection or "Find me" astrometric reticle ring
  if (isCenter || isMe) {
    let reticleR = select(0.76, 0.84, isCenter);
    let ring = smoothstep(0.065, 0.0, abs(r - reticleR)) * 0.85;
    intensity += ring;
  }

  let alpha = clamp(intensity * in.color.a, 0.0, 1.0);
  if (alpha < 0.005) {
    discard;
  }

  let finalRgb = select(
    mix(in.color.rgb, vec3<f32>(1.0, 0.99, 0.97), clamp(coreHot * 0.72, 0.0, 0.82)),
    in.color.rgb,
    isLight
  );

  return vec4<f32>(finalRgb * alpha, alpha);
}
`;

// ---------------- WebGPU Galaxy Engine Class ----------------

export class GalaxyWebGpuEngine {
  private canvas: HTMLCanvasElement;
  private device: GPUDeviceLike;
  private context: GPUCanvasContextLike;
  private format: string;

  private uniformBuffer: GPUBufferLike;
  private starInBuffer: GPUBufferLike;
  private starOutBuffer: GPUBufferLike;
  private arcInBuffer: GPUBufferLike;

  private computePipeline: GPUPipelineLayoutOwner;
  private nebulaPipeline: GPUPipelineLayoutOwner;
  private arcPipelineDark: GPUPipelineLayoutOwner;
  private arcPipelineLight: GPUPipelineLayoutOwner;
  private starPipelineDark: GPUPipelineLayoutOwner;
  private starPipelineLight: GPUPipelineLayoutOwner;

  private computeBindGroup: unknown;
  private nebulaBindGroup: unknown;
  private arcBindGroupDark: unknown;
  private arcBindGroupLight: unknown;
  private starBindGroupDark: unknown;
  private starBindGroupLight: unknown;

  private starCapacity = 256;
  private arcCapacity = 256;
  private starCount = 0;
  private arcCount = 0;

  private snapshot: GalaxySnapshot | null = null;
  private focus: GalaxyFocus | null = null;
  private options: GalaxyRenderOptions;
  private camera: GalaxyCamera = {
    yaw: 0.45,
    pitch: 0.72,
    distance: 2.35,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
  };
  private targetCamera: GalaxyCamera = { ...this.camera };

  private startWallMs = performance.now();
  private simTimeSec = 0;
  private lastFrameMs = performance.now();
  private lastViewProj: Float32Array = new Float32Array(16);
  private widthCss = 1;
  private heightCss = 1;
  private dpr = 1;
  private destroyed = false;

  private uniformData = new Float32Array(UNIFORM_BYTES / 4);

  private constructor(
    canvas: HTMLCanvasElement,
    device: GPUDeviceLike,
    context: GPUCanvasContextLike,
    format: string,
    options: GalaxyRenderOptions,
  ) {
    this.canvas = canvas;
    this.device = device;
    this.context = context;
    this.format = format;
    this.options = { ...options };

    this.uniformBuffer = device.createBuffer({
      size: UNIFORM_BYTES,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    this.starInBuffer = device.createBuffer({
      size: this.starCapacity * STAR_IN_FLOATS * 4,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
    });
    this.starOutBuffer = device.createBuffer({
      size: this.starCapacity * STAR_OUT_FLOATS * 4,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
    });
    this.arcInBuffer = device.createBuffer({
      size: this.arcCapacity * ARC_IN_FLOATS * 4,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
    });

    const computeMod = device.createShaderModule({ label: "galaxy-compute", code: GALAXY_COMPUTE_WGSL });
    const nebulaMod = device.createShaderModule({ label: "galaxy-nebula", code: GALAXY_NEBULA_WGSL });
    const arcMod = device.createShaderModule({ label: "galaxy-arc", code: GALAXY_ARC_WGSL });
    const starMod = device.createShaderModule({ label: "galaxy-star", code: GALAXY_STAR_WGSL });

    this.computePipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module: computeMod, entryPoint: "main" },
    });

    this.nebulaPipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: nebulaMod, entryPoint: "vs" },
      fragment: {
        module: nebulaMod,
        entryPoint: "fs",
        targets: [{ format }],
      },
      primitive: { topology: "triangle-list" },
    });

    const darkBlend = {
      color: { srcFactor: "one", dstFactor: "one", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
    };
    const lightBlend = {
      color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
    };

    this.arcPipelineDark = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: arcMod, entryPoint: "vs" },
      fragment: {
        module: arcMod,
        entryPoint: "fs",
        targets: [{ format, blend: darkBlend }],
      },
      primitive: { topology: "triangle-list" },
    });
    this.arcPipelineLight = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: arcMod, entryPoint: "vs" },
      fragment: {
        module: arcMod,
        entryPoint: "fs",
        targets: [{ format, blend: lightBlend }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.starPipelineDark = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: starMod, entryPoint: "vs" },
      fragment: {
        module: starMod,
        entryPoint: "fs",
        targets: [{ format, blend: darkBlend }],
      },
      primitive: { topology: "triangle-list" },
    });
    this.starPipelineLight = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: starMod, entryPoint: "vs" },
      fragment: {
        module: starMod,
        entryPoint: "fs",
        targets: [{ format, blend: lightBlend }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.rebuildBindGroups();
  }

  static async create(
    canvas: HTMLCanvasElement,
    options: GalaxyRenderOptions,
  ): Promise<GalaxyWebGpuEngine | null> {
    const gpu = getNavigatorGpu();
    if (!gpu) return null;

    const adapter =
      (await gpu.requestAdapter({ powerPreference: "high-performance" })) ??
      (await gpu.requestAdapter());
    if (!adapter || adapter.isFallbackAdapter === true) return null;

    const device = await adapter.requestDevice();
    if (!device) return null;

    const context = canvas.getContext("webgpu") as GPUCanvasContextLike | null;
    if (!context) {
      device.destroy();
      return null;
    }

    const format = gpu.getPreferredCanvasFormat();
    context.configure({
      device,
      format,
      alphaMode: "premultiplied",
    });

    return new GalaxyWebGpuEngine(canvas, device, context, format, options);
  }

  private rebuildBindGroups() {
    this.computeBindGroup = this.device.createBindGroup({
      layout: this.computePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuffer } },
        { binding: 1, resource: { buffer: this.starInBuffer } },
        { binding: 2, resource: { buffer: this.starOutBuffer } },
      ],
    });
    this.nebulaBindGroup = this.device.createBindGroup({
      layout: this.nebulaPipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.uniformBuffer } }],
    });
    const arcEntries = [
      { binding: 0, resource: { buffer: this.uniformBuffer } },
      { binding: 1, resource: { buffer: this.starOutBuffer } },
      { binding: 2, resource: { buffer: this.arcInBuffer } },
    ];
    this.arcBindGroupDark = this.device.createBindGroup({
      layout: this.arcPipelineDark.getBindGroupLayout(0),
      entries: arcEntries,
    });
    this.arcBindGroupLight = this.device.createBindGroup({
      layout: this.arcPipelineLight.getBindGroupLayout(0),
      entries: arcEntries,
    });

    const starEntries = [
      { binding: 0, resource: { buffer: this.uniformBuffer } },
      { binding: 1, resource: { buffer: this.starInBuffer } },
      { binding: 2, resource: { buffer: this.starOutBuffer } },
    ];
    this.starBindGroupDark = this.device.createBindGroup({
      layout: this.starPipelineDark.getBindGroupLayout(0),
      entries: starEntries,
    });
    this.starBindGroupLight = this.device.createBindGroup({
      layout: this.starPipelineLight.getBindGroupLayout(0),
      entries: starEntries,
    });
  }

  setOptions(next: Partial<GalaxyRenderOptions>) {
    const prevMe = this.options.mePubkey;
    this.options = { ...this.options, ...next };
    if (prevMe !== this.options.mePubkey && this.snapshot) {
      this.uploadBuffers(this.snapshot, this.focus);
    }
  }

  setData(snapshot: GalaxySnapshot, focus: GalaxyFocus | null) {
    this.snapshot = snapshot;
    this.focus = focus;
    if (this.destroyed) return;
    this.uploadBuffers(snapshot, focus);
  }

  setFocus(focus: GalaxyFocus | null) {
    this.focus = focus;
    if (this.destroyed || !this.snapshot) return;
    this.uploadBuffers(this.snapshot, focus);
  }

  private ensureCapacities(starsNeeded: number, arcsNeeded: number) {
    let changed = false;
    const clampedStars = Math.min(MAX_STAR_CAPACITY, Math.max(1, starsNeeded));
    const clampedArcs = Math.min(MAX_ARC_CAPACITY, Math.max(1, arcsNeeded));

    if (clampedStars > this.starCapacity) {
      let nextCap = this.starCapacity;
      while (nextCap < clampedStars) nextCap = Math.min(MAX_STAR_CAPACITY, nextCap * 2);
      this.starInBuffer.destroy();
      this.starOutBuffer.destroy();
      this.starCapacity = nextCap;
      this.starInBuffer = this.device.createBuffer({
        size: this.starCapacity * STAR_IN_FLOATS * 4,
        usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
      });
      this.starOutBuffer = this.device.createBuffer({
        size: this.starCapacity * STAR_OUT_FLOATS * 4,
        usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
      });
      changed = true;
    }

    if (clampedArcs > this.arcCapacity) {
      let nextCap = this.arcCapacity;
      while (nextCap < clampedArcs) nextCap = Math.min(MAX_ARC_CAPACITY, nextCap * 2);
      this.arcInBuffer.destroy();
      this.arcCapacity = nextCap;
      this.arcInBuffer = this.device.createBuffer({
        size: this.arcCapacity * ARC_IN_FLOATS * 4,
        usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
      });
      changed = true;
    }

    if (changed) {
      this.rebuildBindGroups();
    }
  }

  private uploadBuffers(snapshot: GalaxySnapshot, focus: GalaxyFocus | null) {
    const starCount = Math.min(MAX_STAR_CAPACITY, snapshot.stars.length);
    const arcCount = Math.min(MAX_ARC_CAPACITY, snapshot.arcs.length);
    this.ensureCapacities(starCount, arcCount);
    this.starCount = starCount;
    this.arcCount = arcCount;

    const nowMs = Date.now();
    const mePk = this.options.mePubkey;

    if (starCount > 0) {
      const starBuf = new Float32Array(starCount * STAR_IN_FLOATS);
      for (let i = 0; i < starCount; i++) {
        const s = snapshot.stars[i];
        const o = i * STAR_IN_FLOATS;
        const statusCode =
          s.status === "active" ? 3 : s.status === "online" ? 2 : s.status === "away" ? 1 : 0;
        let flags = 0;
        if (mePk && s.pubkey === mePk) flags |= 1;
        if (s.traceDegree > 0) flags |= 2;
        if (focus) {
          if (i === focus.centerIndex) flags |= 4;
          if (focus.primaryIndices.has(i)) flags |= 8;
          if (focus.secondaryIndices.has(i)) flags |= 16;
        }
        const pulseAgeSec = s.lastPulseMs > 0 ? (nowMs - s.lastPulseMs) / 1000 : -1;
        const traceNorm = Math.min(1, Math.log1p(s.traceDegree) / Math.log(24));
        const hue = s.neighborhoodGroup >= 0 ? (s.neighborhoodGroup % 16) / 16 : (i * 0.6180339) % 1;
        const seed = (Number.parseInt(s.pubkey.slice(0, 6), 16) || i) / 0xffffff;

        starBuf[o + 0] = s.x;
        starBuf[o + 1] = s.y;
        starBuf[o + 2] = s.z;
        starBuf[o + 3] = s.prominence;

        starBuf[o + 4] = s.orbitRadius;
        starBuf[o + 5] = s.orbitSpeed;
        starBuf[o + 6] = s.orbitPhase;
        starBuf[o + 7] = s.orbitTilt;

        starBuf[o + 8] = s.isAgent ? 1 : 0;
        starBuf[o + 9] = statusCode;
        starBuf[o + 10] = s.ownerIndex;
        starBuf[o + 11] = flags;

        starBuf[o + 12] = pulseAgeSec;
        starBuf[o + 13] = traceNorm;
        starBuf[o + 14] = hue;
        starBuf[o + 15] = seed;
      }
      this.device.queue.writeBuffer(this.starInBuffer, 0, starBuf);
    }

    if (arcCount > 0) {
      const arcBuf = new Float32Array(arcCount * ARC_IN_FLOATS);
      for (let i = 0; i < arcCount; i++) {
        const a = snapshot.arcs[i];
        const o = i * ARC_IN_FLOATS;
        const kindCode =
          a.kind === "citation" ? 3 : a.kind === "causal" ? 2 : a.kind === "bridge" ? 1 : 0;
        const focusLevel = focus
          ? focus.primaryArcIndices.has(i)
            ? 2
            : focus.secondaryArcIndices.has(i)
              ? 1
              : 0
          : 0;
        const pulseBoost =
          a.lastTsMs > 0 && nowMs - a.lastTsMs < 45_000
            ? Math.exp(-(nowMs - a.lastTsMs) / 20_000)
            : 0;
        const phaseSeed = ((i * 0.6180339887) % 1 + 1) % 1;

        arcBuf[o + 0] = a.fromIndex;
        arcBuf[o + 1] = a.toIndex;
        arcBuf[o + 2] = kindCode;
        arcBuf[o + 3] = a.archHeight;

        arcBuf[o + 4] = a.strength;
        arcBuf[o + 5] = phaseSeed;
        arcBuf[o + 6] = focusLevel;
        arcBuf[o + 7] = pulseBoost;
      }
      this.device.queue.writeBuffer(this.arcInBuffer, 0, arcBuf);
    }
  }

  resize(widthCss: number, heightCss: number, dpr: number) {
    if (this.destroyed) return;
    this.widthCss = Math.max(1, widthCss);
    this.heightCss = Math.max(1, heightCss);
    this.dpr = Math.min(2, Math.max(1, dpr));
    const pxW = Math.max(1, Math.round(this.widthCss * this.dpr));
    const pxH = Math.max(1, Math.round(this.heightCss * this.dpr));
    if (this.canvas.width !== pxW || this.canvas.height !== pxH) {
      this.canvas.width = pxW;
      this.canvas.height = pxH;
      this.context.configure({
        device: this.device,
        format: this.format,
        alphaMode: "premultiplied",
      });
    }
  }

  orbitBy(deltaYaw: number, deltaPitch: number) {
    this.targetCamera.yaw += deltaYaw;
    this.targetCamera.pitch = Math.max(0.1, Math.min(1.48, this.targetCamera.pitch + deltaPitch));
  }

  zoomBy(factor: number) {
    this.targetCamera.distance = Math.max(0.42, Math.min(4.8, this.targetCamera.distance * factor));
  }

  focusOnStar(star: GalaxyStar) {
    if (!this.snapshot) return;
    const [wx, wy, wz] = evaluateStarWorldPos(
      this.snapshot.stars,
      star.index,
      this.simTimeSec,
      this.options.reducedMotion,
    );
    this.targetCamera.targetX = wx;
    this.targetCamera.targetY = wy;
    this.targetCamera.targetZ = wz;
    this.targetCamera.distance = Math.min(this.targetCamera.distance, 1.35);
  }

  resetCamera() {
    this.targetCamera = {
      yaw: 0.45,
      pitch: 0.72,
      distance: 2.35,
      targetX: 0,
      targetY: 0,
      targetZ: 0,
    };
  }

  renderFrame(nowMs = performance.now()): void {
    if (this.destroyed || this.canvas.width < 1 || this.canvas.height < 1) return;

    const dt = Math.min(0.1, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.simTimeSec = (nowMs - this.startWallMs) / 1000;

    if (this.options.autoOrbit && !this.options.reducedMotion) {
      this.targetCamera.yaw += dt * 0.045;
    }

    // Smooth critically-damped camera easing
    const ease = 1 - Math.exp(-dt * 8.5);
    this.camera.yaw += (this.targetCamera.yaw - this.camera.yaw) * ease;
    this.camera.pitch += (this.targetCamera.pitch - this.camera.pitch) * ease;
    this.camera.distance += (this.targetCamera.distance - this.camera.distance) * ease;
    this.camera.targetX += (this.targetCamera.targetX - this.camera.targetX) * ease;
    this.camera.targetY += (this.targetCamera.targetY - this.camera.targetY) * ease;
    this.camera.targetZ += (this.targetCamera.targetZ - this.camera.targetZ) * ease;

    const cosP = Math.cos(this.camera.pitch);
    const sinP = Math.sin(this.camera.pitch);
    const eyeX = this.camera.targetX + Math.cos(this.camera.yaw) * cosP * this.camera.distance;
    const eyeY = this.camera.targetY + Math.sin(this.camera.yaw) * cosP * this.camera.distance;
    const eyeZ = this.camera.targetZ + sinP * this.camera.distance;

    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const fovRad = (46 * Math.PI) / 180;
    const proj = mat4Perspective(fovRad, aspect, 0.04, 40.0);
    const { view, right, up } = mat4LookAt(
      eyeX,
      eyeY,
      eyeZ,
      this.camera.targetX,
      this.camera.targetY,
      this.camera.targetZ,
    );
    const viewProj = mat4Mul(proj, view);
    const invViewProj = mat4Invert(viewProj);
    this.lastViewProj = viewProj;

    const starFilterCode =
      this.options.starFilter === "traced" ? 1 : this.options.starFilter === "online" ? 2 : 0;
    const arcFilterCode =
      this.options.arcFilter === "causal"
        ? 1
        : this.options.arcFilter === "citation"
          ? 2
          : this.options.arcFilter === "fleet"
            ? 3
            : 0;

    // Pack 224-byte Uniform buffer
    const u = this.uniformData;
    u.set(viewProj, 0);
    u.set(invViewProj, 16);
    u[32] = right[0];
    u[33] = right[1];
    u[34] = right[2];
    u[35] = aspect;
    u[36] = up[0];
    u[37] = up[1];
    u[38] = up[2];
    u[39] = 1.0 / Math.tan(fovRad * 0.5);
    u[40] = eyeX;
    u[41] = eyeY;
    u[42] = eyeZ;
    u[43] = this.camera.distance;
    u[44] = this.simTimeSec;
    u[45] = this.options.isLight ? 1 : 0;
    u[46] = this.focus ? 1 : 0;
    u[47] = this.starCount;
    u[48] = this.canvas.width;
    u[49] = this.canvas.height;
    u[50] = this.dpr;
    u[51] = this.camera.yaw;
    u[52] = starFilterCode;
    u[53] = arcFilterCode;
    u[54] = this.options.reducedMotion ? 1 : 0;
    u[55] = this.arcCount;

    this.device.queue.writeBuffer(this.uniformBuffer, 0, u);

    const encoder = this.device.createCommandEncoder();

    // 1. Compute pass: animate all stars & orbiting agents on GPU
    if (this.starCount > 0) {
      const cpass = encoder.beginComputePass();
      cpass.setPipeline(this.computePipeline);
      cpass.setBindGroup(0, this.computeBindGroup);
      cpass.dispatchWorkgroups(Math.ceil(this.starCount / 64));
      cpass.end();
    }

    // 2. Render pass: nebula -> traced arcs -> stars
    const viewTex = this.context.getCurrentTexture().createView();
    const rpass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: viewTex,
          loadOp: "clear",
          storeOp: "store",
          clearValue: this.options.isLight
            ? { r: 0.96, g: 0.955, b: 0.94, a: 1 }
            : { r: 0.012, g: 0.016, b: 0.032, a: 1 },
        },
      ],
    });

    rpass.setPipeline(this.nebulaPipeline);
    rpass.setBindGroup(0, this.nebulaBindGroup);
    rpass.draw(3, 1, 0, 0);

    if (this.arcCount > 0 && this.starCount > 0) {
      rpass.setPipeline(this.options.isLight ? this.arcPipelineLight : this.arcPipelineDark);
      rpass.setBindGroup(0, this.options.isLight ? this.arcBindGroupLight : this.arcBindGroupDark);
      rpass.draw(ARC_VERTS_PER_INSTANCE, this.arcCount, 0, 0);
    }

    if (this.starCount > 0) {
      rpass.setPipeline(this.options.isLight ? this.starPipelineLight : this.starPipelineDark);
      rpass.setBindGroup(0, this.options.isLight ? this.starBindGroupLight : this.starBindGroupDark);
      rpass.draw(6, this.starCount, 0, 0);
    }

    rpass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  /** Project a 3D world point to CSS pixel coordinates inside the canvas. */
  private projectWorld(wx: number, wy: number, wz: number): { x: number; y: number; depth: number } | null {
    const m = this.lastViewProj;
    const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
    const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
    const cz = m[2] * wx + m[6] * wy + m[10] * wz + m[14];
    const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
    if (cw <= 0.05) return null;
    const ndcX = cx / cw;
    const ndcY = cy / cw;
    if (ndcX < -1.1 || ndcX > 1.1 || ndcY < -1.1 || ndcY > 1.1) return null;
    return {
      x: (ndcX * 0.5 + 0.5) * this.widthCss,
      y: (0.5 - ndcY * 0.5) * this.heightCss,
      depth: cz / cw,
    };
  }

  /** Pick the nearest visible star within maxRadiusPx of CSS cursor coordinates. */
  pickStarAt(cssX: number, cssY: number, maxRadiusPx = 18): GalaxyStar | null {
    if (!this.snapshot || this.starCount === 0) return null;
    const stars = this.snapshot.stars;
    let best: GalaxyStar | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < this.starCount; i++) {
      const s = stars[i];
      if (
        this.options.starFilter === "traced" &&
        s.traceDegree === 0 &&
        !(this.focus && (i === this.focus.centerIndex || this.focus.primaryIndices.has(i)))
      ) {
        continue;
      }
      if (
        this.options.starFilter === "online" &&
        s.status !== "active" &&
        s.status !== "online" &&
        !(this.focus && (i === this.focus.centerIndex || this.focus.primaryIndices.has(i)))
      ) {
        continue;
      }

      const [wx, wy, wz] = evaluateStarWorldPos(stars, i, this.simTimeSec, this.options.reducedMotion);
      const p = this.projectWorld(wx, wy, wz);
      if (!p) continue;
      const dist = Math.hypot(p.x - cssX, p.y - cssY);
      if (dist > maxRadiusPx) continue;
      // Gently favor active/traced stars when multiple overlap in dense core
      const score = dist - s.prominence * 2.5 - (s.traceDegree > 0 ? 1.5 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return best;
  }

  /** Project crisp overlay labels for focused constellation stars (and "Me" if enabled). */
  getProjectedLabels(maxPeers = 9): ProjectedLabel[] {
    if (!this.snapshot || this.starCount === 0) return [];
    const stars = this.snapshot.stars;
    const labels: ProjectedLabel[] = [];
    const added = new Set<number>();

    const tryAdd = (index: number, isCenter: boolean, isPrimary: boolean, isMe: boolean) => {
      if (added.has(index) || index < 0 || index >= this.starCount) return;
      const s = stars[index];
      const [wx, wy, wz] = evaluateStarWorldPos(stars, index, this.simTimeSec, this.options.reducedMotion);
      const p = this.projectWorld(wx, wy, wz);
      if (!p || p.x < 16 || p.x > this.widthCss - 16 || p.y < 16 || p.y > this.heightCss - 16) return;
      added.add(index);
      labels.push({ star: s, x: p.x, y: p.y, isCenter, isPrimary, isMe });
    };

    if (this.focus) {
      tryAdd(this.focus.centerIndex, true, true, this.options.mePubkey === this.focus.centerPubkey);
      let count = 0;
      for (const link of this.focus.peers) {
        if (count >= maxPeers) break;
        tryAdd(link.peer.index, false, true, this.options.mePubkey === link.peer.pubkey);
        count++;
      }
    }

    if (this.options.mePubkey) {
      const me = this.snapshot.starByPubkey.get(this.options.mePubkey);
      if (me) tryAdd(me.index, false, false, true);
    }

    return labels;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      this.uniformBuffer.destroy();
      this.starInBuffer.destroy();
      this.starOutBuffer.destroy();
      this.arcInBuffer.destroy();
      this.context.unconfigure?.();
      this.device.destroy();
    } catch {
      // ignore teardown errors
    }
  }
}
