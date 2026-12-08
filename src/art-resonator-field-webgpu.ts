// Apple Metal / WebGPU Resonator engine for Buzz Vizz.
// 120,000-agent GPU compute filament field rendered in a single signature
// luminous silver-white aesthetic on pure pitch-black void, with vein-masked
// spectral waves driven by live relay activity.
//
// Performance & visual invariants:
//   - 60+ FPS silky motion on Retina macOS WKWebView:
//       * 800x500 simulation grid + 120k compute agents
//       * Backing canvas capped at 1280x820 aspect-preserving
//       * dt-scaled agent velocity & decay (consistent across 60Hz & 120Hz)
//       * Zero GPU readbacks; spatial hover hotspots tracked in O(1) JS
//   - Zero gravity-knot hairball clumping:
//       * Tangential orbital currents (+1.38 rad, dist2 floor +0.045, capped
//         strength <= 1.15) gently braid nearby filaments instead of collapsing
//         them into tangled white knots.
//       * Goldilocks peak-preferred trail sensor keeps slender luminous
//         filaments and dark negative-space chambers in calm equilibrium forever.
//   - Vein-masked spectral pulses:
//       * Live events send colored light waves strictly along existing threads
//         so pitch-black negative space stays completely crisp.

import type { ClassifiedSignal, SignalBridge, SignalLane } from "./art-metal-events";
import { isSoftwareAdapterInfo, meetsComputeLimits } from "./webgpu-support";

const GPU_BUF_COPY_DST = 0x08;
const GPU_BUF_UNIFORM = 0x40;
const GPU_BUF_STORAGE = 0x80;

const MW = 800;
const MH = 500;
const MAX_CANVAS_W = 1280;
const MAX_CANVAS_H = 820;
const AGENT_COUNT = 120_000;
const ATTRACTOR_SLOTS = 14; // 0..11 Hero hubs, 12..13 heavily damped ambient breath
const PULSE_SLOTS = 8;      // Vein-masked spectral ripples traveling along filaments
const BRIDGE_SLOTS = 16;    // Curved relational chemotaxis bridges (replies, mentions, citations, handoffs)
const HOTSPOT_SLOTS = 18;   // CPU-side spatial hotspots for soft hover tooltips
const HOTSPOT_TTL_MS = 28_000;
const WARMUP_STEPS = 105;   // Opens straight into the mature luminous web

const LANE_HEX: Record<SignalLane, string> = {
  message: "#f0f4ff",
  artifact: "#5cc2ff",
  reaction: "#ff9a44",
  status: "#ffd678",
  private: "#b47cff",
  agent: "#f5be4f",
  typing: "#5cd8ff",
  pulse: "#78aaff",
};

const LANE_HEX_LIGHT: Record<SignalLane, string> = {
  message: "#1b3358",
  artifact: "#0b74b8",
  reaction: "#cc5a14",
  status: "#a6750c",
  private: "#6c3bc0",
  agent: "#b57206",
  typing: "#0c7ea8",
  pulse: "#2a5699",
};

export interface ResonatorHotspot {
  x: number;
  y: number;
  lane: SignalLane;
  label: string;
  color: string;
  isPrivate: boolean;
  createdAt: number;
  updatedAt: number;
  hits: number;
  /** Remaining visual freshness in (0, 1]. */
  freshness: number;
  /** Distance from pointer in aspect-corrected UV units. */
  distance: number;
}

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

const FIELD_AGENT_WGSL = /* wgsl */ `
struct Agent {
  x: f32,
  y: f32,
  ang: f32,
  kind: f32,
};

struct FParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
  dtScale: f32,
  heroEnergy: f32,
  bridgePull: f32,
  _p2: f32,
};

struct Attractor {
  x: f32,
  y: f32,
  str: f32,
  kind: f32,
};

struct Bridge {
  p0: vec2<f32>,
  p1: vec2<f32>,
  ctrl: vec2<f32>,
  prog: f32,
  amp: f32,
  col: vec3<f32>,
  kind: f32,
};

@group(0) @binding(0) var<storage, read_write> agents: array<Agent>;
@group(0) @binding(1) var<storage, read_write> trail: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> u: FParams;
@group(0) @binding(3) var<storage, read> attractors: array<Attractor>;
@group(0) @binding(4) var<storage, read> bridges: array<Bridge>;

fn evalBezier(p0: vec2<f32>, c: vec2<f32>, p1: vec2<f32>, t: f32) -> vec2<f32> {
  let mt = 1.0 - t;
  return mt * mt * p0 + 2.0 * mt * t * c + t * t * p1;
}

fn evalBezierTan(p0: vec2<f32>, c: vec2<f32>, p1: vec2<f32>, t: f32) -> vec2<f32> {
  return 2.0 * (1.0 - t) * (c - p0) + 2.0 * t * (p1 - c);
}

fn hash(n: u32) -> f32 {
  var x = n;
  x = (x ^ 61u) ^ (x >> 16u);
  x = x + (x << 3u);
  x = x ^ (x >> 4u);
  x = x * 0x27d4eb2du;
  x = x ^ (x >> 15u);
  return f32(x) / 4294967295.0;
}

// Goldilocks peak-preferred sensor: peaks cleanly at raw ~ 2.36 so slender
// luminous filaments stay razor-crisp while over-packed trunks softly deflect
// surplus agents into open dark chambers.
fn sampleTrail(px: f32, py: f32, iw: i32, ih: i32) -> f32 {
  let ix = clamp(i32(px), 0, iw - 1);
  let iy = clamp(i32(py), 0, ih - 1);
  let t = trail[u32(iy * iw + ix)];
  let raw = t.r + t.g + t.b;
  return raw / (1.0 + 0.19 * raw * raw);
}

@compute @workgroup_size(128)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= u32(u.count)) { return; }
  let iw = i32(u.w);
  let ih = i32(u.h);
  var a = agents[idx];

  let sDist = 10.0;
  let sAng = 0.48;
  let vF = sampleTrail(a.x + cos(a.ang) * sDist, a.y + sin(a.ang) * sDist, iw, ih);
  let vL = sampleTrail(a.x + cos(a.ang - sAng) * sDist, a.y + sin(a.ang - sAng) * sDist, iw, ih);
  let vR = sampleTrail(a.x + cos(a.ang + sAng) * sDist, a.y + sin(a.ang + sAng) * sDist, iw, ih);

  let tickSeed = idx * 1973u + u32(u.time * 1000.0);
  let rnd = hash(tickSeed);
  let turn = 0.34 * u.dtScale;
  if (vF > vL && vF > vR) {
    a.ang += (rnd - 0.5) * 0.055 * u.dtScale;
  } else if (vL > vR) {
    a.ang -= turn * (0.7 + 0.45 * rnd);
  } else if (vR > vL) {
    a.ang += turn * (0.7 + 0.45 * rnd);
  } else {
    a.ang += (rnd - 0.5) * 0.52 * u.dtScale;
  }

  // Gentle interior explorer renewal keeps open dark chambers sprouting fresh slender threads
  if (rnd < 0.0018 * u.dtScale) {
    let rx = hash(tickSeed ^ 0x9e3779b9u);
    let ry = hash(tickSeed ^ 0x7f4a7c15u);
    let ra = hash(tickSeed ^ 0x517cc1b7u);
    let angR = rx * 6.2831853;
    let radR = sqrt(ry) * 0.88;
    a.x = u.w * (0.5 + cos(angR) * radR * 0.47);
    a.y = u.h * (0.5 + sin(angR) * radR * 0.45);
    a.ang = ra * 6.2831853;
  }

  // Soft tangential orbital current around recent live event hubs:
  // +1.38 rad (~79 deg) braids filaments smoothly around activity without
  // ever pulling them radially into dense tangled knots.
  let uv = vec2(a.x / u.w, a.y / u.h);
  let aspect = u.w / u.h;
  for (var k: u32 = 0u; k < 14u; k = k + 1u) {
    let at = attractors[k];
    if (at.str <= 0.02) { continue; }
    let d = vec2(at.x - uv.x, at.y - uv.y);
    let dist2 = dot(d, d) + 0.045;
    if (dist2 < 0.14) {
      let swirlAng = atan2(d.y, d.x) + 1.38;
      let diff = atan2(sin(swirlAng - a.ang), cos(swirlAng - a.ang));
      a.ang += diff * min(0.09, (at.str * 0.0065 / dist2)) * u.dtScale;
    }
  }

  // Purely tangential laminar alignment along active curved relational corridors
  // (zero radial convergence so veins stay slender and never clump into white blotches)
  if (u.bridgePull > 0.001) {
    for (var bIdx: u32 = 0u; bIdx < 16u; bIdx = bIdx + 1u) {
      let br = bridges[bIdx];
      if (br.amp <= 0.02) { continue; }
      let roughD = vec2((uv.x - br.ctrl.x) * aspect, uv.y - br.ctrl.y);
      if (dot(roughD, roughD) > 0.42) { continue; }

      var bestD2 = 999.0;
      var bestT = 0.5;
      for (var s: i32 = 0; s < 5; s = s + 1) {
        let t = (f32(s) + 0.5) * 0.2;
        let pt = evalBezier(br.p0, br.ctrl, br.p1, t);
        let dv = vec2((uv.x - pt.x) * aspect, uv.y - pt.y);
        let d2 = dot(dv, dv);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestT = t;
        }
      }
      if (bestD2 < 0.0065) {
        let tanV = evalBezierTan(br.p0, br.ctrl, br.p1, bestT);
        let flow = normalize(tanV + vec2(0.0001, 0.0));
        let targetAng = atan2(flow.y, flow.x);
        var diff = atan2(sin(targetAng - a.ang), cos(targetAng - a.ang));
        if (abs(diff) > 1.570796) {
          let revAng = targetAng + 3.1415926;
          diff = atan2(sin(revAng - a.ang), cos(revAng - a.ang)) * 0.55;
        }
        let w = exp(-bestD2 / 0.0020) * br.amp * u.bridgePull;
        a.ang += diff * min(0.075, w) * u.dtScale;
      }
    }
  }

  let speed = 1.44 * u.dtScale;
  a.x += cos(a.ang) * speed;
  a.y += sin(a.ang) * speed;

  // Smooth super-elliptical organic containment keeps threads floating gracefully
  // inside the pitch-black frame with zero rectangular wall rails or corner whiskers
  let nx = (a.x / u.w - 0.5) * 1.92;
  let ny = (a.y / u.h - 0.5) * 1.96;
  let edgeMetric = pow(abs(nx), 3.6) + pow(abs(ny), 3.6);
  if (edgeMetric > 0.68) {
    let strength = min(0.55, (edgeMetric - 0.68) * 0.46) * u.dtScale;
    let inAng = atan2(-ny, -nx) + (rnd - 0.5) * 0.42;
    let diff = atan2(sin(inAng - a.ang), cos(inAng - a.ang));
    a.ang += diff * strength;
  }
  if (a.x < 10.0 || a.x >= u.w - 10.0 || a.y < 10.0 || a.y >= u.h - 10.0) {
    let toIn = atan2(u.h * 0.5 - a.y, u.w * 0.5 - a.x);
    a.ang = toIn + (rnd - 0.5) * 1.0;
    a.x = clamp(a.x, 12.0, u.w - 12.0);
    a.y = clamp(a.y, 12.0, u.h - 12.0);
  }
  agents[idx] = a;

  let ix = clamp(i32(a.x), 0, iw - 1);
  let iy = clamp(i32(a.y), 0, ih - 1);
  let cell = u32(iy * iw + ix);
  let depScale = u.dtScale;
  var dep = vec4(0.062, 0.105, 0.148, 0.0) * depScale; // crisp pearl-silver
  if (a.kind > 0.5 && a.kind < 1.5) {
    dep = vec4(0.158, 0.105, 0.032, 0.0) * depScale;   // subtle champagne warmth
  } else if (a.kind >= 1.5) {
    dep = vec4(0.104, 0.056, 0.158, 0.0) * depScale;   // subtle moonlit violet
  }
  trail[cell] = min(vec4(3.4), trail[cell] + dep);
}
`;

const FIELD_DIFFUSE_WGSL = /* wgsl */ `
struct FParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
  dtScale: f32,
  heroEnergy: f32,
  bridgePull: f32,
  _p2: f32,
};

struct HeroPulse {
  posRad: vec4<f32>, // x, y (uv), radius (uv), ageFrac (0..1)
  colAmp: vec4<f32>, // r, g, b, amplitude
};

struct Bridge {
  p0: vec2<f32>,
  p1: vec2<f32>,
  ctrl: vec2<f32>,
  prog: f32,
  amp: f32,
  col: vec3<f32>,
  kind: f32,
};

@group(0) @binding(0) var<storage, read> trailIn: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> trailOut: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> u: FParams;
@group(0) @binding(3) var<storage, read> pulses: array<HeroPulse>;
@group(0) @binding(4) var<storage, read> bridges: array<Bridge>;

fn evalBezier(p0: vec2<f32>, c: vec2<f32>, p1: vec2<f32>, t: f32) -> vec2<f32> {
  let mt = 1.0 - t;
  return mt * mt * p0 + 2.0 * mt * t * c + t * t * p1;
}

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
  let evap = pow(0.934, u.dtScale);
  var val = (sum / 8.0) * evap;

  // Whisper-thin scent seed at fresh event birth so nearby filaments organically bridge
  let uv = vec2((f32(x) + 0.5) / u.w, (f32(y) + 0.5) / u.h);
  let aspect = u.w / u.h;
  for (var k: u32 = 0u; k < 8u; k = k + 1u) {
    let p = pulses[k];
    if (p.colAmp.w <= 0.02 || p.posRad.w > 0.22) { continue; }
    let d = vec2((uv.x - p.posRad.x) * aspect, uv.y - p.posRad.y);
    let dist2 = dot(d, d);
    if (dist2 < 0.00024) {
      let seed = exp(-dist2 / 0.000042) * (1.0 - p.posRad.w * 4.5) * p.colAmp.w * 0.055 * u.dtScale;
      val = min(vec4(3.4), val + vec4(p.colAmp.rgb * seed, 0.0));
    }
  }

  // Traveling Goldilocks-capped chemotaxis pheromone head along curved relational bridges
  if (u.bridgePull > 0.001) {
    for (var bIdx: u32 = 0u; bIdx < 16u; bIdx = bIdx + 1u) {
      let br = bridges[bIdx];
      if (br.amp <= 0.02 || br.prog > 1.05) { continue; }
      let head = evalBezier(br.p0, br.ctrl, br.p1, clamp(br.prog, 0.0, 1.0));
      let dh = vec2((uv.x - head.x) * aspect, uv.y - head.y);
      let d2 = dot(dh, dh);
      if (d2 < 0.00038) {
        let curRaw = val.r + val.g + val.b;
        let headroom = clamp(1.0 - curRaw / 2.2, 0.0, 1.0);
        let seed = exp(-d2 / 0.000072) * br.amp * 0.075 * headroom * u.dtScale;
        val = min(vec4(3.4), val + vec4(br.col * seed, 0.0));
      }
    }
  }

  trailOut[u32(y * iw + x)] = val;
}
`;

const FIELD_RENDER_WGSL = FULLSCREEN_VS + /* wgsl */ `
struct FParams {
  w: f32,
  h: f32,
  time: f32,
  count: f32,
  dtScale: f32,
  heroEnergy: f32,
  bridgePull: f32,
  lightMix: f32,
};

struct HeroPulse {
  posRad: vec4<f32>, // x, y (uv), radius (uv), ageFrac (0..1)
  colAmp: vec4<f32>, // r, g, b, amplitude
};

struct Bridge {
  p0: vec2<f32>,
  p1: vec2<f32>,
  ctrl: vec2<f32>,
  prog: f32,
  amp: f32,
  col: vec3<f32>,
  kind: f32,
};

@group(0) @binding(0) var<storage, read> trail: array<vec4<f32>>;
@group(0) @binding(1) var<uniform> u: FParams;
@group(0) @binding(2) var<storage, read> pulses: array<HeroPulse>;
@group(0) @binding(3) var<storage, read> bridges: array<Bridge>;

fn evalBezier(p0: vec2<f32>, c: vec2<f32>, p1: vec2<f32>, t: f32) -> vec2<f32> {
  let mt = 1.0 - t;
  return mt * mt * p0 + 2.0 * mt * t * c + t * t * p1;
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

// Map dark-mode luminous HDR colors into rich mineral ink pigments on archival paper
fn toMineralInk(c: vec3<f32>) -> vec3<f32> {
  let mx = max(c.r, max(c.g, c.b));
  let mn = min(c.r, min(c.g, c.b));
  let sat = (mx - mn) / max(mx, 0.001);
  let norm = c / max(mx, 0.001);
  // Chromatic signals become deep watercolor pigments; near-white silver becomes Prussian cobalt-slate
  let chromatic = clamp(pow(norm, vec3(1.85)) * 0.68, vec3(0.04), vec3(0.76));
  let prussian = vec3(0.11, 0.27, 0.52);
  return mix(prussian, chromatic, smoothstep(0.08, 0.34, sat));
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
  // Signature luminous pearl-silver-white threads with a hint of natural warmth
  let hue = mix(vec3(0.955, 0.97, 1.0), naturalHue * 1.05, 0.20);

  // Filmic HDR filament curve: smoky delicate silver halo around razor-bright ivory cores
  let mappedE = 1.0 - exp(-energy * 0.44);
  let aura = pow(mappedE, 1.95);
  let core = pow(mappedE, 5.0);

  // Vein-masked spectral waves: ONLY illuminate existing threads so background space stays pure
  let aspect = u.w / u.h;
  var pulseGlow = vec3(0.0);
  var lightTintSum = vec3(0.0);
  var lightTintWt = 0.0;
  if (mappedE > 0.03) {
    for (var k: u32 = 0u; k < 8u; k = k + 1u) {
      let p = pulses[k];
      let amp = p.colAmp.w;
      if (amp <= 0.005) { continue; }
      let d = vec2((inp.uv.x - p.posRad.x) * aspect, inp.uv.y - p.posRad.y);
      let dist = length(d);
      let band = exp(-pow((dist - p.posRad.z) / 0.058, 2.0));
      let hub = exp(-dist * dist / 0.0068) * (1.0 - p.posRad.w * 0.72);
      let wave = max(band, hub * 0.80);
      if (wave > 0.01) {
        let pCol = mix(vec3(1.0, 0.99, 0.96), p.colAmp.rgb * 1.4, 0.68);
        pulseGlow += pCol * wave * amp * (aura * 1.55 + core * 1.95);
        if (u.lightMix > 0.001) {
          let lw = wave * amp * 1.15;
          lightTintSum += toMineralInk(p.colAmp.rgb) * lw;
          lightTintWt += lw;
        }
      }
    }

    // Vein-masked traveling signal packet racing along curved causal bridges
    if (u.bridgePull > 0.001) {
      for (var bIdx: u32 = 0u; bIdx < 16u; bIdx = bIdx + 1u) {
        let br = bridges[bIdx];
        if (br.amp <= 0.01) { continue; }
        var bWave = 0.0;
        for (var s: i32 = 0; s < 4; s = s + 1) {
          let tt = br.prog - f32(s) * 0.075;
          if (tt < -0.02 || tt > 1.02) { continue; }
          let pt = evalBezier(br.p0, br.ctrl, br.p1, clamp(tt, 0.0, 1.0));
          let dv = vec2((inp.uv.x - pt.x) * aspect, inp.uv.y - pt.y);
          let fall = exp(-dot(dv, dv) / (0.0011 + f32(s) * 0.00045)) * (1.0 - f32(s) * 0.22);
          bWave = max(bWave, fall);
        }
        if (bWave > 0.01) {
          let bCol = mix(vec3(1.0, 0.99, 0.96), br.col * 1.38, 0.72);
          pulseGlow += bCol * bWave * br.amp * (aura * 1.45 + core * 2.15);
          if (u.lightMix > 0.001) {
            let lw = bWave * br.amp * 1.35;
            lightTintSum += toMineralInk(br.col) * lw;
            lightTintWt += lw;
          }
        }
      }
    }
  }

  let bg = vec3(0.002, 0.003, 0.005);
  var darkRaw = bg
    + hue * aura * 1.52
    + vec3(1.0, 0.985, 0.95) * core * 1.05
    + pulseGlow;
  let vig = 1.0 - 0.26 * smoothstep(0.60, 1.40, length((inp.uv - 0.5) * 2.0));
  let darkOut = aces(darkRaw * vig);

  if (u.lightMix <= 0.001) {
    return vec4(darkOut, 1.0);
  }

  // Archival sumi-ink & mineral pigment on warm gallery alabaster paper
  let paperBg = vec3(0.964, 0.960, 0.950);
  let paperVig = 1.0 - 0.032 * smoothstep(0.55, 1.40, length((inp.uv - 0.5) * 2.0));
  let ground = paperBg * paperVig;

  let inkWash = pow(mappedE, 1.74);
  let inkSpine = pow(mappedE, 3.4);
  let warmBias = clamp(naturalHue.r - naturalHue.b, 0.0, 1.0);
  let baseInk = mix(vec3(0.085, 0.102, 0.138), vec3(0.18, 0.13, 0.085), warmBias * 0.40);

  let pigment = lightTintSum / max(lightTintWt, 0.001);
  let dyeMix = clamp(lightTintWt * 0.82, 0.0, 0.90);
  let veinInk = mix(baseInk, pigment, dyeMix);
  let inkAlpha = clamp(
    inkWash * 0.72 + inkSpine * 0.52 + min(0.26, lightTintWt * 0.24) * mappedE,
    0.0,
    0.94
  );
  let lightOut = mix(ground, veinInk, inkAlpha);

  return vec4(mix(darkOut, lightOut, u.lightMix), 1.0);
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

interface BridgeSlot {
  p0x: number;
  p0y: number;
  p1x: number;
  p1y: number;
  cx: number;
  cy: number;
  age: number;
  life: number;
  amp: number;
  r: number;
  g: number;
  b: number;
  kind: number;
}

interface InternalHotspot {
  x: number;
  y: number;
  lane: SignalLane;
  label: string;
  color: string;
  isPrivate: boolean;
  createdAt: number;
  updatedAt: number;
  hits: number;
}

export class ResonatorFieldEngine {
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
  private readonly bridgeBuf: GPUBuffer;

  private readonly bgA_A: GPUBindGroup;
  private readonly bgD_A2B: GPUBindGroup;
  private readonly bgA_B: GPUBindGroup;
  private readonly bgD_B2A: GPUBindGroup;
  private readonly bgRenA: GPUBindGroup;
  private readonly bgRenB: GPUBindGroup;

  private readonly attractors: AttractorSlot[] = [];
  private readonly pulses: PulseSlot[] = [];
  private readonly bridges: BridgeSlot[] = [];
  private readonly hotspots: InternalHotspot[] = [];
  private readonly attUpload = new Float32Array(ATTRACTOR_SLOTS * 4);
  private readonly pulseUpload = new Float32Array(PULSE_SLOTS * 8);
  private readonly bridgeUpload = new Float32Array(BRIDGE_SLOTS * 12);
  private readonly uniUpload = new Float32Array(8);

  private nextHeroAttractor = 0;
  private nextPulse = 0;
  private nextBridge = 0;
  private hasActiveBridges = false;
  private lightMix = 0;
  private lightTarget = 0;
  private lastPresenceMs = 0;
  private lastTypingMs = 0;
  private heroEnergy = 0;
  private stepParity = 0;
  private width = MW;
  private height = MH;
  private simTime = 0;
  private lastNow = 0;
  private lastFrameMs = 0;
  private paused = false;
  private destroyed = false;
  private readonly onLost?: (reason: string) => void;
  private onFrame: ((canvas: HTMLCanvasElement) => void) | null = null;

  private constructor(
    canvas: HTMLCanvasElement,
    device: GPUDevice,
    ctx: GPUCanvasContext,
    format: GPUTextureFormat,
    onLost?: (reason: string) => void,
  ) {
    this.canvas = canvas;
    this.device = device;
    this.ctx = ctx;
    this.onLost = onLost;

    const agentMod = device.createShaderModule({ code: FIELD_AGENT_WGSL });
    const diffMod = device.createShaderModule({ code: FIELD_DIFFUSE_WGSL });
    const renMod = device.createShaderModule({ code: FIELD_RENDER_WGSL });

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
    this.bridgeBuf = device.createBuffer({
      size: BRIDGE_SLOTS * 48,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });

    this.bgA_A = device.createBindGroup({
      layout: this.pAgent.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.agentBuf } },
        { binding: 1, resource: { buffer: this.tBufA } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.attBuf } },
        { binding: 4, resource: { buffer: this.bridgeBuf } },
      ],
    });
    this.bgD_A2B = device.createBindGroup({
      layout: this.pDiff.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufA } },
        { binding: 1, resource: { buffer: this.tBufB } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.pulseBuf } },
        { binding: 4, resource: { buffer: this.bridgeBuf } },
      ],
    });
    this.bgA_B = device.createBindGroup({
      layout: this.pAgent.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.agentBuf } },
        { binding: 1, resource: { buffer: this.tBufB } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.attBuf } },
        { binding: 4, resource: { buffer: this.bridgeBuf } },
      ],
    });
    this.bgD_B2A = device.createBindGroup({
      layout: this.pDiff.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufB } },
        { binding: 1, resource: { buffer: this.tBufA } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.pulseBuf } },
        { binding: 4, resource: { buffer: this.bridgeBuf } },
      ],
    });
    this.bgRenA = device.createBindGroup({
      layout: this.pRen.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufA } },
        { binding: 1, resource: { buffer: this.uniBuf } },
        { binding: 2, resource: { buffer: this.pulseBuf } },
        { binding: 3, resource: { buffer: this.bridgeBuf } },
      ],
    });
    this.bgRenB = device.createBindGroup({
      layout: this.pRen.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufB } },
        { binding: 1, resource: { buffer: this.uniBuf } },
        { binding: 2, resource: { buffer: this.pulseBuf } },
        { binding: 3, resource: { buffer: this.bridgeBuf } },
      ],
    });

    // Start attractors at rest (zero permanent eddies so calm fields hold natural equilibrium)
    for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
      this.attractors.push({
        x: 0.5,
        y: 0.5,
        str: 0,
        kind: 0,
        hold: 0,
        isAmbient: i >= 12,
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
    for (let i = 0; i < BRIDGE_SLOTS; i++) {
      this.bridges.push({
        p0x: 0.5,
        p0y: 0.5,
        p1x: 0.5,
        p1y: 0.5,
        cx: 0.5,
        cy: 0.5,
        age: 1,
        life: 1,
        amp: 0,
        r: 1,
        g: 1,
        b: 1,
        kind: 0,
      });
    }

    this.reseed(2026);

    const lostPromise = (device as unknown as { lost?: Promise<{ reason?: string; message?: string }> }).lost;
    if (lostPromise && typeof lostPromise.then === "function") {
      void lostPromise.then((info) => {
        if (this.destroyed || info?.reason === "destroyed") return;
        this.destroyed = true;
        this.onLost?.(info?.message?.trim() || "The GPU rendering context was interrupted.");
      });
    }
  }

  static async create(
    canvas: HTMLCanvasElement,
    options?: { onLost?: (reason: string) => void },
  ): Promise<ResonatorFieldEngine> {
    if (!navigator.gpu) throw new Error("Hardware WebGPU is not available on this device.");
    const adapter =
      (await navigator.gpu.requestAdapter({ powerPreference: "high-performance" })) ??
      (await navigator.gpu.requestAdapter());
    const adapterLike = adapter as unknown as {
      isFallbackAdapter?: boolean;
      info?: { vendor?: string; architecture?: string; device?: string; description?: string };
    } | null;
    if (!adapter || adapterLike?.isFallbackAdapter === true || isSoftwareAdapterInfo(adapterLike?.info)) {
      throw new Error("Resonator requires a hardware GPU with WebGPU compute support.");
    }
    const device = await adapter.requestDevice();
    if (!meetsComputeLimits(device.limits)) {
      try {
        device.destroy();
      } catch {
        // ignore cleanup error
      }
      throw new Error("This GPU does not meet the WebGPU compute limits needed for Resonator.");
    }
    const ctx = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
    if (!ctx) {
      try {
        device.destroy();
      } catch {
        // ignore cleanup error
      }
      throw new Error("Could not acquire a WebGPU canvas context.");
    }
    const format = navigator.gpu.getPreferredCanvasFormat();
    try {
      // Include COPY_SRC (0x01) alongside RENDER_ATTACHMENT (0x10) so synchronous 2D canvas
      // capture (video export) can read the swapchain cleanly across WKWebView & Chromium.
      ctx.configure({ device, format, alphaMode: "opaque", usage: 0x10 | 0x01 });
    } catch {
      ctx.configure({ device, format, alphaMode: "opaque" });
    }
    return new ResonatorFieldEngine(canvas, device, ctx, format, options?.onLost);
  }

  setFrameCallback(cb: ((canvas: HTMLCanvasElement) => void) | null): void {
    this.onFrame = cb;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    if (this.destroyed) return;
    const scale = Math.min(Math.max(dpr || 1, 1), 2);
    let w = Math.max(320, Math.round(cssW * scale));
    let h = Math.max(200, Math.round(cssH * scale));
    // Cap backing store at 1280x820 aspect-preserving for locked 60 FPS on Retina displays
    const clampRatio = Math.min(1, MAX_CANVAS_W / w, MAX_CANVAS_H / h);
    w = Math.max(320, Math.round(w * clampRatio));
    h = Math.max(200, Math.round(h * clampRatio));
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
      const angR = rand() * Math.PI * 2;
      const radR = Math.sqrt(rand()) * 0.86;
      agentsInit[o] = MW * (0.5 + Math.cos(angR) * radR * 0.48);
      agentsInit[o + 1] = MH * (0.5 + Math.sin(angR) * radR * 0.46);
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
      this.simTime += 0.01667;
      this.uniUpload[0] = MW;
      this.uniUpload[1] = MH;
      this.uniUpload[2] = this.simTime;
      this.uniUpload[3] = AGENT_COUNT;
      this.uniUpload[4] = 1.0;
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

  private recordHotspot(sig: ClassifiedSignal, sx: number, sy: number, nowWall: number): void {
    const color = LANE_HEX[sig.lane] ?? "#f0f4ff";
    // Merge into an existing nearby hotspot of the same label so repeat bursts enrich cleanly
    for (let i = 0; i < this.hotspots.length; i++) {
      const h = this.hotspots[i];
      const dx = h.x - sx;
      const dy = h.y - sy;
      if (dx * dx + dy * dy < 0.0085 && h.label === sig.label) {
        h.x = h.x * 0.7 + sx * 0.3;
        h.y = h.y * 0.7 + sy * 0.3;
        h.updatedAt = nowWall;
        h.hits += 1;
        return;
      }
    }
    const entry: InternalHotspot = {
      x: sx,
      y: sy,
      lane: sig.lane,
      label: sig.label,
      color,
      isPrivate: sig.isPrivate,
      createdAt: nowWall,
      updatedAt: nowWall,
      hits: 1,
    };
    if (this.hotspots.length < HOTSPOT_SLOTS) {
      this.hotspots.push(entry);
    } else {
      // Replace oldest entry
      let oldestIdx = 0;
      for (let i = 1; i < this.hotspots.length; i++) {
        if (this.hotspots[i].updatedAt < this.hotspots[oldestIdx].updatedAt) {
          oldestIdx = i;
        }
      }
      this.hotspots[oldestIdx] = entry;
    }
  }

  /** Pure-JS O(1) lookup for soft spatial hover tooltips (zero GPU readbacks). */
  getHotspotAt(u: number, v: number, nowWall = Date.now(), maxRadius = 0.135): ResonatorHotspot | null {
    const aspect = MW / MH;
    let best: ResonatorHotspot | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < this.hotspots.length; i++) {
      const h = this.hotspots[i];
      const age = nowWall - h.updatedAt;
      if (age > HOTSPOT_TTL_MS || age < 0) continue;
      const dx = (u - h.x) * aspect;
      const dy = v - h.y;
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius) continue;
      const freshness = Math.max(0.05, 1 - age / HOTSPOT_TTL_MS);
      // Prefer closer and slightly fresher sparks
      const score = dist - freshness * 0.018;
      if (score < bestScore) {
        bestScore = score;
        best = {
          x: h.x,
          y: h.y,
          lane: h.lane,
          label: h.label,
          color: this.lightTarget >= 0.5 ? (LANE_HEX_LIGHT[h.lane] ?? "#1b3358") : h.color,
          isPrivate: h.isPrivate,
          createdAt: h.createdAt,
          updatedAt: h.updatedAt,
          hits: h.hits,
          freshness,
          distance: dist,
        };
      }
    }
    return best;
  }

  injectSignal(sig: ClassifiedSignal): void {
    if (this.destroyed || this.paused) return;
    const nowPerf = performance.now();
    const nowWall = Date.now();
    const sx = Math.max(0.11, Math.min(0.89, sig.seedX));
    const sy = Math.max(0.11, Math.min(0.89, sig.seedY));

    // Ambient Presence & Typing (open or private): heavily rate-limited into gentle
    // background breath slots 12 & 13 so they NEVER cause hairball knots
    if (sig.priority === "ambient") {
      if (sig.lane === "pulse" || sig.kind === 20001 || sig.kind === 20003) {
        if (nowPerf - this.lastPresenceMs < 950) return;
        this.lastPresenceMs = nowPerf;
        const slot = this.attractors[12];
        slot.x = sx;
        slot.y = sy;
        slot.str = Math.min(0.32, Math.max(slot.str, 0.18));
        slot.kind = 0;
        slot.hold = 0.5;
      } else {
        if (nowPerf - this.lastTypingMs < 420) return;
        this.lastTypingMs = nowPerf;
        const slot = this.attractors[13];
        slot.x = sx;
        slot.y = sy;
        slot.str = Math.min(0.42, Math.max(slot.str, 0.24));
        slot.kind = sig.isPrivate ? 2 : 0;
        slot.hold = 0.65;
        // Record whisper-soft typing hotspot only when room exists or nearby match
        this.recordHotspot(sig, sx, sy, nowWall);
      }
      return;
    }

    // HERO EVENTS: Messages, Artifacts/Canvas, Reactions, Status, Private/DMs, Agent turns
    this.heroEnergy = Math.min(1.0, this.heroEnergy + 0.28);
    this.recordHotspot(sig, sx, sy, nowWall);

    let chosen: AttractorSlot | null = null;
    for (let i = 0; i < 12; i++) {
      const a = this.attractors[i];
      const dx = a.x - sx;
      const dy = a.y - sy;
      if (dx * dx + dy * dy < 0.006) {
        chosen = a;
        break;
      }
    }
    if (!chosen) {
      chosen = this.attractors[this.nextHeroAttractor];
      this.nextHeroAttractor = (this.nextHeroAttractor + 1) % 12;
      chosen.x = sx;
      chosen.y = sy;
    }
    // Gentle capped orbital pull (<= 1.15) braids nearby filaments without clumping
    const boost =
      sig.lane === "artifact" || sig.lane === "agent"
        ? 0.92
        : sig.lane === "private" || sig.lane === "message"
          ? 0.86
          : 0.74;
    chosen.str = Math.min(1.15, Math.max(chosen.str, 0.58) + boost * 0.24);
    chosen.kind = sig.lane === "agent" ? 1 : sig.lane === "private" ? 2 : 0;
    chosen.hold = 1.65;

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
    p.life = sig.lane === "artifact" || sig.lane === "agent" ? 3.2 : 2.6;
    const hasBridges = Boolean(sig.bridges && sig.bridges.length > 0);
    p.amp = (sig.lane === "reaction" || sig.lane === "status" ? 0.92 : 1.18) * (hasBridges ? 0.78 : 1.0);
    p.r = sig.r;
    p.g = sig.g;
    p.b = sig.b;

    if (sig.bridges) {
      for (const br of sig.bridges) {
        this.injectBridge(br);
      }
    }
  }

  private injectBridge(br: SignalBridge): void {
    const dx = br.toX - br.fromX;
    const dy = br.toY - br.fromY;
    const len = Math.hypot(dx, dy);
    if (len < 0.04) return;
    const mx = (br.fromX + br.toX) * 0.5;
    const my = (br.fromY + br.toY) * 0.5;
    let nx = -dy / len;
    let ny = dx / len;
    // Curve gently outward from center so cross-community bridges sweep in graceful organic arches
    const outDist2 = (mx + nx * 0.05 - 0.5) ** 2 + (my + ny * 0.05 - 0.5) ** 2;
    const midDist2 = (mx - 0.5) ** 2 + (my - 0.5) ** 2;
    if (outDist2 < midDist2) {
      nx = -nx;
      ny = -ny;
    }
    const bend = Math.min(0.11, len * 0.22) * (0.75 + ((this.nextBridge * 37) % 10) * 0.04);

    const slot = this.bridges[this.nextBridge];
    this.nextBridge = (this.nextBridge + 1) % BRIDGE_SLOTS;
    slot.p0x = br.fromX;
    slot.p0y = br.fromY;
    slot.p1x = br.toX;
    slot.p1y = br.toY;
    slot.cx = Math.max(0.1, Math.min(0.9, mx + nx * bend));
    slot.cy = Math.max(0.1, Math.min(0.9, my + ny * bend));
    slot.age = 0;
    slot.life = br.kind === "citation" || br.kind === "reply" ? 4.4 : 3.8;
    slot.amp = Math.max(0.35, Math.min(1.0, br.strength));
    slot.r = br.r;
    slot.g = br.g;
    slot.b = br.b;
    slot.kind = br.kind === "citation" ? 1 : br.kind === "agent-owner" ? 2 : 0;
  }

  private uploadBuffers(dt: number): void {
    for (let i = 0; i < ATTRACTOR_SLOTS; i++) {
      const a = this.attractors[i];
      if (dt > 0) {
        if (a.hold > 0) {
          a.hold = Math.max(0, a.hold - dt);
        } else {
          a.str *= Math.exp(-dt * 0.55);
          if (a.str < 0.01) a.str = 0;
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

    let anyBridge = false;
    for (let i = 0; i < BRIDGE_SLOTS; i++) {
      const b = this.bridges[i];
      if (dt > 0 && b.age < b.life) {
        b.age = Math.min(b.life, b.age + dt);
      }
      const frac = b.life > 0 ? Math.min(1, b.age / b.life) : 1;
      const travel = Math.min(1.3, b.age / 1.85);
      const env = frac >= 1 ? 0 : Math.sin(Math.min(1, frac * 7.0) * Math.PI * 0.5) * Math.pow(1 - frac, 1.15);
      const effAmp = b.amp * env;
      if (effAmp > 0.015) anyBridge = true;
      const o = i * 12;
      this.bridgeUpload[o] = b.p0x;
      this.bridgeUpload[o + 1] = b.p0y;
      this.bridgeUpload[o + 2] = b.p1x;
      this.bridgeUpload[o + 3] = b.p1y;
      this.bridgeUpload[o + 4] = b.cx;
      this.bridgeUpload[o + 5] = b.cy;
      this.bridgeUpload[o + 6] = travel;
      this.bridgeUpload[o + 7] = effAmp;
      this.bridgeUpload[o + 8] = b.r;
      this.bridgeUpload[o + 9] = b.g;
      this.bridgeUpload[o + 10] = b.b;
      this.bridgeUpload[o + 11] = b.kind;
    }
    this.hasActiveBridges = anyBridge;

    this.device.queue.writeBuffer(this.attBuf, 0, this.attUpload);
    this.device.queue.writeBuffer(this.pulseBuf, 0, this.pulseUpload);
    this.device.queue.writeBuffer(this.bridgeBuf, 0, this.bridgeUpload);
  }

  setLightMode(isLight: boolean, immediate = false): void {
    const target = isLight ? 1 : 0;
    this.lightTarget = target;
    if (immediate) this.lightMix = target;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.lastNow = 0;
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  isSettledWhilePaused(): boolean {
    return this.paused && Math.abs(this.lightMix - this.lightTarget) <= 0.001;
  }

  getLastFrameMs(): number {
    return this.lastFrameMs;
  }

  renderFrame(nowMs: number): void {
    if (this.destroyed) return;
    const t0 = performance.now();
    const dt = this.lastNow > 0 ? Math.min(0.045, Math.max(0.004, (nowMs - this.lastNow) / 1000)) : 0.01667;
    this.lastNow = nowMs;

    if (Math.abs(this.lightMix - this.lightTarget) > 0.001) {
      this.lightMix += (this.lightTarget - this.lightMix) * Math.min(1, dt * 6.5);
    } else {
      this.lightMix = this.lightTarget;
    }

    try {
      const enc = this.device.createCommandEncoder();
      let renBindGroup: GPUBindGroup;

      if (this.paused) {
        // Freeze physics, filaments, pulses & bridges while still repainting the frozen canvas
        // cleanly on resize or dark/light theme transitions.
        this.uniUpload[0] = MW;
        this.uniUpload[1] = MH;
        this.uniUpload[2] = this.simTime;
        this.uniUpload[3] = AGENT_COUNT;
        this.uniUpload[4] = 0;
        this.uniUpload[5] = this.heroEnergy;
        this.uniUpload[6] = this.hasActiveBridges ? 0.075 : 0;
        this.uniUpload[7] = this.lightMix;
        this.device.queue.writeBuffer(this.uniBuf, 0, this.uniUpload);
        renBindGroup = this.stepParity === 1 ? this.bgRenB : this.bgRenA;
      } else {
        const dtScale = Math.min(1.35, Math.max(0.5, dt / 0.01667));
        this.simTime += dt;
        this.heroEnergy *= Math.exp(-dt * 1.1);

        this.uploadBuffers(dt);

        this.uniUpload[0] = MW;
        this.uniUpload[1] = MH;
        this.uniUpload[2] = this.simTime;
        this.uniUpload[3] = AGENT_COUNT;
        this.uniUpload[4] = dtScale;
        this.uniUpload[5] = this.heroEnergy;
        this.uniUpload[6] = this.hasActiveBridges ? 0.075 : 0;
        this.uniUpload[7] = this.lightMix;
        this.device.queue.writeBuffer(this.uniBuf, 0, this.uniUpload);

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

        renBindGroup = useA ? this.bgRenB : this.bgRenA;
      }

      const lm = this.lightMix;
      const rp = enc.beginRenderPass({
        colorAttachments: [
          {
            view: this.ctx.getCurrentTexture().createView(),
            loadOp: "clear",
            storeOp: "store",
            clearValue: {
              r: 0.002 + (0.964 - 0.002) * lm,
              g: 0.003 + (0.960 - 0.003) * lm,
              b: 0.005 + (0.950 - 0.005) * lm,
              a: 1,
            },
          },
        ],
      });
      rp.setPipeline(this.pRen);
      rp.setBindGroup(0, renBindGroup);
      rp.draw(3);
      rp.end();

      this.device.queue.submit([enc.finish()]);
      this.onFrame?.(this.canvas);
      this.lastFrameMs = performance.now() - t0;
    } catch (err) {
      if (!this.destroyed) {
        this.destroyed = true;
        this.onLost?.(err instanceof Error ? err.message : "GPU rendering was interrupted.");
      }
    }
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
      this.bridgeBuf.destroy();
      this.ctx.unconfigure();
      this.device.destroy();
    } catch {
      // ignore teardown errors
    }
  }
}
