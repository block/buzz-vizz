// Apple Metal / WebGPU Sculpted Obsidian Glass Relief (Mycelium) engine for Buzz Vizz.
// 180,000-agent multi-scale GPU compute Physarum with overcrowding bifurcation (so chambers
// stay perpetually intricate and never collapse into simple loops) + priority-partitioned
// real-time sculpted EventWave geometry (Messages, Artifacts, Reactions, User Status,
// Private/DMs, Agent turns, and ambient Typing/Presence) carved natively into M4 Tandem OLED
// liquid-black glass with monotone Cauchy chromatic dispersion.

import type { ClassifiedSignal, SignalLane } from "./art-metal-events";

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
const ATTRACTOR_SLOTS = 16; // 0 = pointer, 1..12 = hero events, 13..15 = ambient
const WAVE_SLOTS = 16;      // 0..13 = hero sculpted glass waves, 14..15 = ambient micro-shimmer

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

// Multi-scale 3-species toroidal Physarum compute with overcrowding bifurcation
// (prevents Ostwald-ripening collapse into a few static loops) + kinetic hero event bursts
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

struct Attractor {
  x: f32,
  y: f32,
  str: f32,
  mode: f32,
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
  let ix = ((i32(px) % iw) + iw) % iw;
  let iy = ((i32(py) % ih) + ih) % ih;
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

  // 3 architectural scales so the obsidian relief maintains sweeping primary vaults,
  // sinuous mid-scale ribbons, AND fine branching cross-struts instead of collapsing:
  var sDist = 42.0;
  var sAng = 0.56;
  var turn = 0.21;
  var speed = 2.25;
  if (a.kind > 0.5 && a.kind < 1.5) {
    sDist = 24.0;
    sAng = 0.68;
    turn = 0.27;
    speed = 2.05;
  } else if (a.kind >= 1.5) {
    sDist = 14.0;
    sAng = 0.80;
    turn = 0.34;
    speed = 1.88;
  }

  let vF = sampleTrail(a.x + cos(a.ang) * sDist, a.y + sin(a.ang) * sDist, iw, ih);
  let vL = sampleTrail(a.x + cos(a.ang - sAng) * sDist, a.y + sin(a.ang - sAng) * sDist, iw, ih);
  let vR = sampleTrail(a.x + cos(a.ang + sAng) * sDist, a.y + sin(a.ang + sAng) * sDist, iw, ih);

  let rnd = hash(idx * 1973u + u32(u.time * 1000.0));

  // Overcrowding bifurcation: when a trunk grows overly saturated, agents branch outward
  // to carve fresh obsidian chambers instead of collapsing into one simple loop.
  if (vF > 2.25) {
    let dirSign = select(-1.0, 1.0, rnd > 0.5);
    a.ang += dirSign * (0.42 + 0.35 * rnd);
  } else if (vF > vL && vF > vR) {
    a.ang += (rnd - 0.5) * 0.045;
  } else if (vL > vR) {
    a.ang -= turn * (0.75 + 0.35 * rnd);
  } else if (vR > vL) {
    a.ang += turn * (0.75 + 0.35 * rnd);
  } else {
    a.ang += (rnd - 0.5) * 0.34;
  }

  // Live relay event attractors & radial vortex impulses reshape the obsidian chambers
  let uv = vec2(a.x / u.w, a.y / u.h);
  for (var k: u32 = 0u; k < 16u; k = k + 1u) {
    let at = attractors[k];
    if (at.str <= 0.02) { continue; }
    var d = vec2(at.x - uv.x, at.y - uv.y);
    if (d.x > 0.5) { d.x -= 1.0; } else if (d.x < -0.5) { d.x += 1.0; }
    if (d.y > 0.5) { d.y -= 1.0; } else if (d.y < -0.5) { d.y += 1.0; }
    let dist2 = dot(d, d) + 0.012;
    if (dist2 < 0.14) {
      // Hero bursts swirl & expand chambers (mode >= 1); pointer/ambient gently draws filaments
      let swirlOff = select(0.62, 1.48, at.mode >= 1.0);
      let gain = select(0.0028, 0.0075, at.mode >= 1.0);
      let goalAng = atan2(d.y, d.x) + swirlOff;
      let diff = atan2(sin(goalAng - a.ang), cos(goalAng - a.ang));
      a.ang += diff * clamp(at.str * gain / dist2, 0.0, 0.18);
    }
  }

  a.x = (a.x + cos(a.ang) * speed + u.w) % u.w;
  a.y = (a.y + sin(a.ang) * speed + u.h) % u.h;
  agents[idx] = a;

  let ix = clamp(i32(a.x), 0, iw - 1);
  let iy = clamp(i32(a.y), 0, ih - 1);
  let cell = u32(iy * iw + ix);
  var dep = vec4(0.06, 0.09, 0.12, 0.0);
  if (a.kind > 0.5 && a.kind < 1.5) {
    dep = vec4(0.13, 0.08, 0.03, 0.0);
  } else if (a.kind >= 1.5) {
    dep = vec4(0.07, 0.05, 0.14, 0.0);
  }
  trail[cell] = min(vec4(3.6), trail[cell] + dep);
}
`;

// Wide stride-2 diffusion pass to coalesce agents into thick sculptural glass bands
const MYC_DIFFUSE_WGSL = /* wgsl */ `
struct MParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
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
      let sx = ((x + dx * 2) % iw + iw) % iw;
      let sy = ((y + dy * 2) % ih + ih) % ih;
      let wt = select(1.0, 4.0, dx == 0 && dy == 0);
      sum += trailIn[u32(sy * iw + sx)] * wt;
    }
  }
  trailOut[u32(y * iw + x)] = (sum / 12.0) * 0.960;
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

// M4 Tandem OLED Sculpted Obsidian Glass & Liquid Chrome Prismatic Dispersion Shader
// Combines the multi-scale 180k-agent Physarum chambers with real-time sculpted EventWave
// relief for Messages, Artifacts, Reactions, User Status, Private/DMs, and Agent turns.
const OLED_RELIEF_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct RParams {
  tx: f32,
  ty: f32,
  time: f32,
  finishCode: f32,
  energyLoad: f32,
  aspect: f32,
  _p1: f32,
  _p2: f32,
};

struct EventWave {
  x: f32,
  y: f32,
  age: f32,
  kindCode: f32,
  str: f32,
  r: f32,
  g: f32,
  b: f32,
};

@group(0) @binding(0) var fieldTex: texture_2d<f32>;
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var<uniform> u: RParams;
@group(0) @binding(3) var<storage, read> waves: array<EventWave>;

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

// Sculpted real-time glass deformation contributed by distinct live Buzz event families
fn eventWaveField(uv: vec2<f32>) -> vec2<f32> {
  var dh = 0.0;
  var glow = 0.0;

  for (var i: u32 = 0u; i < 16u; i = i + 1u) {
    let w = waves[i];
    if (w.str <= 0.015) { continue; }
    var d = vec2((uv.x - w.x) * u.aspect, uv.y - w.y);
    // Toroidal wrap so waves cross edges seamlessly
    if (d.x > 0.5 * u.aspect) { d.x -= u.aspect; } else if (d.x < -0.5 * u.aspect) { d.x += u.aspect; }
    if (d.y > 0.5) { d.y -= 1.0; } else if (d.y < -0.5) { d.y += 1.0; }

    let dist = length(d);
    let age = w.age;

    if (w.kindCode > 0.5 && w.kindCode < 1.5) {
      // 1 · MESSAGE (kind 9): bold expanding sculpted obsidian-glass shockwave ring
      let rad = 0.03 + age * 0.20;
      let env = w.str * exp(-age * 0.62);
      let ring = exp(-pow((dist - rad) / 0.032, 2.0));
      let innerEcho = exp(-pow((dist - rad * 0.62) / 0.022, 2.0)) * 0.45;
      let val = (ring + innerEcho) * env;
      dh += val * 0.72;
      glow += val * 0.85;
    } else if (w.kindCode >= 1.5 && w.kindCode < 2.5) {
      // 2 · ARTIFACT (kind 45010 / canvas / git): crystalline octagonal architectural prism ridge
      let octDist = max(max(abs(d.x), abs(d.y)), (abs(d.x) + abs(d.y)) * 0.7071);
      let rad = 0.025 + age * 0.16;
      let env = w.str * exp(-age * 0.55);
      let facet = exp(-pow((octDist - rad) / 0.026, 2.0));
      let core = exp(-pow(octDist / (0.045 + age * 0.02), 2.0)) * 0.55;
      let val = (facet + core) * env;
      dh += val * 0.78;
      glow += val * 0.95;
    } else if (w.kindCode >= 2.5 && w.kindCode < 3.5) {
      // 3 · REACTION (kind 7): jewel-like convex blown-glass lens droplet + micro-halo
      let env = w.str * exp(-age * 0.80);
      let dome = exp(-pow(dist / (0.048 + age * 0.025), 2.0));
      let halo = exp(-pow((dist - (0.055 + age * 0.13)) / 0.018, 2.0)) * 0.65;
      let val = (dome * 0.85 + halo) * env;
      dh += val * 0.76;
      glow += val * 1.05;
    } else if (w.kindCode >= 3.5 && w.kindCode < 4.5) {
      // 4 · USER STATUS (kind 30315): monumental horizontal architectural horizon sweep
      let sweepDist = abs(d.y - age * 0.14);
      let sweepMirror = abs(d.y + age * 0.14);
      let env = w.str * exp(-age * 0.45);
      let band = (exp(-pow(sweepDist / 0.036, 2.0)) + exp(-pow(sweepMirror / 0.036, 2.0))) * exp(-pow(d.x / 0.55, 2.0));
      dh += band * env * 0.68;
      glow += band * env * 0.85;
    } else if (w.kindCode >= 4.5 && w.kindCode < 5.5) {
      // 5 · PRIVATE / ENCRYPTED DM (kind 1059): deep twin-ring interference lens
      let rad1 = 0.028 + age * 0.17;
      let rad2 = 0.015 + age * 0.11;
      let env = w.str * exp(-age * 0.58);
      let twin = exp(-pow((dist - rad1) / 0.026, 2.0)) + exp(-pow((dist - rad2) / 0.022, 2.0)) * 0.72;
      dh += twin * env * 0.70;
      glow += twin * env * 0.90;
    } else if (w.kindCode >= 5.5) {
      // 6 · AGENT TURN (kind 44200): radiant 4-lobe star crest + golden kinetic ring
      let ang = atan2(d.y, d.x);
      let starMod = 0.86 + 0.14 * cos(ang * 4.0 + age * 1.2);
      let rad = (0.03 + age * 0.18) * starMod;
      let env = w.str * exp(-age * 0.60);
      let ring = exp(-pow((dist - rad) / 0.028, 2.0));
      let hub = exp(-pow(dist / 0.042, 2.0)) * 0.60;
      let val = (ring + hub) * env;
      dh += val * 0.76;
      glow += val * 1.00;
    } else {
      // 0 · AMBIENT (typing / presence): quiet breathing micro-ripple
      let rad = 0.02 + age * 0.12;
      let env = w.str * exp(-age * 1.65);
      let ripple = exp(-pow((dist - rad) / 0.026, 2.0)) * env;
      dh += ripple * 0.18;
      glow += ripple * 0.15;
    }
  }
  return vec2(dh, glow);
}

fn glassHeight(uv: vec2<f32>) -> f32 {
  let raw = textureSample(fieldTex, lin, uv).r;
  let e = 1.0 - exp(-raw * 0.56);
  let base = quinticStep(0.06, 0.74, e);
  let ev = eventWaveField(uv);
  // Smoothly blend organic chambers with sculpted live event waves (soft-capped for clean glass domes)
  let combined = base + ev.x * (0.72 - 0.30 * base);
  return clamp(combined, 0.0, 1.35);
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

  // Subtle slow studio rig rotation + live relay energy shimmer
  let angT = u.time * 0.11;
  let ca = cos(angT);
  let sa = sin(angT);
  let rx = R.x * ca - R.y * sa;
  let ry = R.x * sa + R.y * ca;

  let disp = (0.055 + 0.085 * smoothstep(0.24, 0.95, gMag)) * (1.0 + u.energyLoad * 0.22);

  let topBar = dispersedStrip(ry,  0.66, 0.115, disp, u.finishCode) * smoothstep(0.96, 0.12, abs(rx));
  let botBar = dispersedStrip(-ry, 0.64, 0.115, disp, u.finishCode) * smoothstep(0.96, 0.12, abs(rx));
  let sideL  = dispersedStrip(-rx, 0.74, 0.095, disp * 1.15, u.finishCode) * smoothstep(0.88, 0.15, abs(ry));
  let sideR  = dispersedStrip(rx,  0.74, 0.095, disp * 1.15, u.finishCode) * smoothstep(0.88, 0.15, abs(ry));

  // Silky brushed-chrome silver shoulder gradient
  let shoulder = smoothstep(0.08, 0.42, gMag) * smoothstep(1.38, 0.55, gMag);
  let chromeSweep = pow(max(0.0, abs(dot(N.xy, normalize(vec2(0.22, 0.97))))), 2.4) * shoulder;
  let crest = exp(-pow((hC - 0.50) / 0.16, 2.0)) * pow(fresnel, 2.2) * 0.62;

  // Subtle chromatic rim glint specifically along active Hero event wavefronts
  var eventTint = vec3(0.0);
  for (var i: u32 = 0u; i < 14u; i = i + 1u) {
    let w = waves[i];
    if (w.str <= 0.05) { continue; }
    var d = vec2((uv.x - w.x) * u.aspect, uv.y - w.y);
    if (d.x > 0.5 * u.aspect) { d.x -= u.aspect; } else if (d.x < -0.5 * u.aspect) { d.x += u.aspect; }
    if (d.y > 0.5) { d.y -= 1.0; } else if (d.y < -0.5) { d.y += 1.0; }
    let rad = 0.03 + w.age * 0.18;
    let ring = exp(-pow((length(d) - rad) / 0.042, 2.0)) * w.str * exp(-w.age * 0.65);
    eventTint += vec3(w.r, w.g, w.b) * ring * fresnel * 0.42;
  }

  let boost = 1.0 + u.energyLoad * 0.28;
  var col = (
    (topBar * 1.25 + botBar * 1.15 + sideL * 0.92 + sideR * 0.92) * (0.28 + 0.95 * fresnel) * boost
    + vec3(0.94, 0.96, 1.0) * (chromeSweep * 0.50 + crest)
    + eventTint
  ) * slopeMask;

  var mapped = aces(col * 1.10);
  mapped = max(vec3(0.0), mapped - vec3(0.004));
  mapped = clamp(mapped + (hash21(inp.pos.xy) - 0.5) / 255.0, vec3(0.0), vec3(1.0));
  return vec4(mapped, 1.0);
}
`;

interface AttractorSlot {
  x: number;
  y: number;
  str: number;
  mode: number;
}

interface EventWaveSlot {
  x: number;
  y: number;
  age: number;
  kindCode: number;
  str: number;
  r: number;
  g: number;
  b: number;
}

function laneToWaveCode(lane: SignalLane): number {
  if (lane === "message") return 1;
  if (lane === "artifact") return 2;
  if (lane === "reaction") return 3;
  if (lane === "status") return 4;
  if (lane === "private") return 5;
  if (lane === "agent") return 6;
  return 0;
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
  private readonly attBuf: GPUBuffer;
  private readonly waveBuf: GPUBuffer;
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

  private readonly attractors: AttractorSlot[] = [];
  private readonly waves: EventWaveSlot[] = [];
  private readonly attUpload = new Float32Array(ATTRACTOR_SLOTS * 4);
  private readonly waveUpload = new Float32Array(WAVE_SLOTS * 8);
  private readonly uniUpload = new Float32Array(4);
  private readonly renUpload = new Float32Array(8);

  // Partitioned ring pointers so 50+/s ambient Presence NEVER evicts Hero Messages/Artifacts/Reactions/Status
  private nextHeroAttractor = 1;    // 1..12
  private nextAmbientAttractor = 13; // 13..15
  private nextHeroWave = 0;         // 0..13
  private nextAmbientWave = 14;     // 14..15
  private lastAmbientWaveMs = 0;

  private stepParity = 0;
  private finish: MyceliumFinish = "oled-prism";
  private width = 960;
  private height = 600;
  private simTime = 2.0;
  private lastNow = 0;
  private energyLoad = 0.12;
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
    this.attBuf = device.createBuffer({
      size: ATTRACTOR_SLOTS * 16,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });
    this.waveBuf = device.createBuffer({
      size: WAVE_SLOTS * 32,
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
        { binding: 3, resource: { buffer: this.waveBuf } },
      ],
    });

    const basePts: Array<[number, number, number, number]> = [
      [0.50, 0.50, 0.0, 0], // slot 0: live pointer
      [0.18, 0.18, 0.65, 0],
      [0.82, 0.20, 0.65, 0],
      [0.20, 0.82, 0.65, 0],
      [0.80, 0.84, 0.65, 0],
      [0.50, 0.14, 0.55, 0],
      [0.50, 0.86, 0.55, 0],
      [0.12, 0.50, 0.55, 0],
      [0.88, 0.50, 0.55, 0],
    ];
    for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
      const p = basePts[i];
      this.attractors.push({
        x: p ? p[0] : 0.5,
        y: p ? p[1] : 0.5,
        str: p ? p[2] : 0,
        mode: p ? p[3] : 0,
      });
    }
    for (let i = 0; i < WAVE_SLOTS; i++) {
      this.waves.push({
        x: 0.5,
        y: 0.5,
        age: 10,
        kindCode: 0,
        str: 0,
        r: 1,
        g: 1,
        b: 1,
      });
    }

    this.reseed(8088);
    this.warmup(48);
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
      // 45% monumental vaults (0), 35% mid-scale ribbons (1), 20% fine struts (2)
      const mod = i % 20;
      agentsInit[o + 3] = mod < 9 ? 0 : mod < 16 ? 1 : 2;
    }
    this.device.queue.writeBuffer(this.agentBuf, 0, agentsInit);

    const enc = this.device.createCommandEncoder();
    enc.clearBuffer(this.tBufA);
    enc.clearBuffer(this.tBufB);
    this.device.queue.submit([enc.finish()]);
  }

  private warmup(steps: number): void {
    for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
      const a = this.attractors[i];
      const o = i * 4;
      this.attUpload[o] = a.x;
      this.attUpload[o + 1] = a.y;
      this.attUpload[o + 2] = a.str;
      this.attUpload[o + 3] = a.mode;
    }
    this.device.queue.writeBuffer(this.attBuf, 0, this.attUpload);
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

  setPointerAttractor(u: number, v: number, active: boolean): void {
    this.attractors[0].x = Math.max(0.02, Math.min(0.98, u));
    this.attractors[0].y = Math.max(0.02, Math.min(0.98, v));
    this.attractors[0].str = active ? 2.6 : 0;
    this.attractors[0].mode = 0;
  }

  injectSignal(sig: ClassifiedSignal): void {
    if (this.destroyed) return;
    const isHero = sig.priority === "hero";

    if (isHero) {
      // Dedicated Hero compute vortex (slots 1..12) to physically split & carve fresh chambers
      const a = this.attractors[this.nextHeroAttractor];
      this.nextHeroAttractor++;
      if (this.nextHeroAttractor > 12) this.nextHeroAttractor = 1;
      a.x = sig.seedX;
      a.y = sig.seedY;
      a.str = Math.min(3.6, 1.8 + sig.energy * 1.6);
      a.mode = 1;

      // Dedicated Hero sculpted glass wave (slots 0..13) — NEVER overwritten by Presence/Typing!
      const w = this.waves[this.nextHeroWave];
      this.nextHeroWave++;
      if (this.nextHeroWave >= 14) this.nextHeroWave = 0;
      w.x = sig.seedX;
      w.y = sig.seedY;
      w.age = 0.0;
      w.kindCode = laneToWaveCode(sig.lane);
      w.str = Math.max(0.85, sig.energy * 1.15);
      w.r = sig.r;
      w.g = sig.g;
      w.b = sig.b;

      this.energyLoad = Math.min(1.0, this.energyLoad + sig.energy * 0.22);
    } else {
      // Ambient Presence / Typing: confined to slots 13..15 & throttled micro-ripples in slots 14..15
      const a = this.attractors[this.nextAmbientAttractor];
      this.nextAmbientAttractor++;
      if (this.nextAmbientAttractor >= ATTRACTOR_SLOTS) this.nextAmbientAttractor = 13;
      a.x = sig.seedX;
      a.y = sig.seedY;
      a.str = Math.min(1.1, 0.35 + sig.energy * 0.55);
      a.mode = 0;

      const now = performance.now();
      if (now - this.lastAmbientWaveMs >= 140) {
        this.lastAmbientWaveMs = now;
        const w = this.waves[this.nextAmbientWave];
        this.nextAmbientWave = this.nextAmbientWave === 14 ? 15 : 14;
        w.x = sig.seedX;
        w.y = sig.seedY;
        w.age = 0.0;
        w.kindCode = 0;
        w.str = sig.lane === "typing" ? 0.55 : 0.30;
        w.r = sig.r;
        w.g = sig.g;
        w.b = sig.b;
      }

      this.energyLoad = Math.min(1.0, this.energyLoad + sig.energy * 0.025);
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
    this.energyLoad = Math.max(0.06, this.energyLoad * Math.exp(-dt * 0.72));

    for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
      const a = this.attractors[i];
      if (i > 0) {
        const floor = i <= 6 ? 0.45 : 0;
        a.str = floor + (a.str - floor) * Math.exp(-dt * 0.65);
        // Gentle slow orbital drift keeps long-lived hubs from freezing into one static geometry
        if (i <= 6) {
          const drift = 0.004 * dt;
          a.x = (a.x + Math.cos(this.simTime * 0.15 + i * 1.7) * drift + 1) % 1;
          a.y = (a.y + Math.sin(this.simTime * 0.13 + i * 2.1) * drift + 1) % 1;
        }
      }
      const o = i * 4;
      this.attUpload[o] = a.x;
      this.attUpload[o + 1] = a.y;
      this.attUpload[o + 2] = a.str;
      this.attUpload[o + 3] = a.mode;
    }

    for (let i = 0; i < WAVE_SLOTS; i++) {
      const w = this.waves[i];
      if (w.str > 0.001) {
        w.age += dt;
        const decay = i < 14 ? 0.38 : 1.15;
        w.str *= Math.exp(-dt * decay);
        if (w.str < 0.008 || w.age > 7.5) w.str = 0;
      }
      const o = i * 8;
      this.waveUpload[o] = w.x;
      this.waveUpload[o + 1] = w.y;
      this.waveUpload[o + 2] = w.age;
      this.waveUpload[o + 3] = w.kindCode;
      this.waveUpload[o + 4] = w.str;
      this.waveUpload[o + 5] = w.r;
      this.waveUpload[o + 6] = w.g;
      this.waveUpload[o + 7] = w.b;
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
    this.renUpload[5] = this.width / Math.max(1, this.height);
    this.renUpload[6] = 0;
    this.renUpload[7] = 0;

    this.device.queue.writeBuffer(this.uniBuf, 0, this.uniUpload);
    this.device.queue.writeBuffer(this.attBuf, 0, this.attUpload);
    this.device.queue.writeBuffer(this.waveBuf, 0, this.waveUpload);
    this.device.queue.writeBuffer(this.uRen, 0, this.renUpload);

    const enc = this.device.createCommandEncoder();
    const useA = this.stepParity === 0;
    this.stepParity = 1 - this.stepParity;

    // 1. Multi-scale Physarum GPU compute step (180k agents)
    const c1 = enc.beginComputePass();
    c1.setPipeline(this.pAgent);
    c1.setBindGroup(0, useA ? this.bgA_A : this.bgA_B);
    c1.dispatchWorkgroups(Math.ceil(AGENT_COUNT / 128));
    c1.end();

    // 2. Wide diffusion/decay compute step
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

    // 4. M4 Tandem OLED Obsidian Glass & Liquid Chrome Prismatic Dispersion composite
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
        this.attBuf,
        this.waveBuf,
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
