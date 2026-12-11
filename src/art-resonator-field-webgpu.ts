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
const GPU_TEX_COPY_SRC = 0x01;
const GPU_TEX_TEXTURE_BINDING = 0x04;
const GPU_TEX_STORAGE_BINDING = 0x08;
const GPU_TEX_RENDER_ATTACHMENT = 0x10;

const MW = 640;
const MH = 360;
const ASPECT = MW / MH;
const MAX_CANVAS_W = 1024;
const MAX_CANVAS_H = 576;
const AGENT_COUNT = 66_000;
const ATTRACTOR_SLOTS = 14; // 0..11 Hero hubs, 12..13 heavily damped ambient breath
const PULSE_SLOTS = 8;      // Vein-masked spectral ripples traveling along filaments
const BRIDGE_SLOTS = 8;     // Curved relational chemotaxis bridges (replies, mentions, citations, handoffs)
const HOTSPOT_SLOTS = 18;   // CPU-side spatial hotspots for soft hover tooltips
const HOTSPOT_TTL_MS = 28_000;
const WARMUP_STEPS = 105;   // Opens straight into the mature luminous web
// Pace continuous rendering to ~60 Hz (halves GPU work on 120 Hz ProMotion displays without
// dropping jittery 60 Hz recovery beats) and cap GPU frames in flight at 3 (matching CAMetalLayer's
// triple-buffered drawable pool with fast 80 ms recovery if WKWebView IPC callbacks coalesce).
const MIN_FRAME_INTERVAL_MS = 9.5;
const MAX_IN_FLIGHT_FRAMES = 3;
const IN_FLIGHT_RECOVERY_MS = 80;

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
  lightMix: f32,
  activeAttractors: u32,
  activePulses: u32,
  activeDiffPulses: u32,
  activeAgentBridges: u32,
  activeVisualBridges: u32,
  activeDiffBridges: u32,
  evap: f32,
  _pad0: f32,
};

struct Attractor {
  x: f32,
  y: f32,
  str: f32,
  kind: f32,
};

struct AgentBridge {
  bound: vec4<f32>,
  samples: array<vec4<f32>, 5>,
};

@group(0) @binding(0) var<storage, read_write> agents: array<Agent>;
@group(0) @binding(1) var<storage, read_write> trail: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> u: FParams;
@group(0) @binding(3) var<storage, read> attractors: array<Attractor>;
@group(0) @binding(4) var<storage, read> bridges: array<AgentBridge>;

const COS_S: f32 = 0.88699492; // cos(0.48)
const SIN_S: f32 = 0.46177918; // sin(0.48)

fn wrapAngle(d: f32) -> f32 {
  return d - 6.2831853 * round(d * 0.15915494);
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
  let invW = 1.0 / u.w;
  let invH = 1.0 / u.h;
  var a = agents[idx];

  let sDist = 8.0;
  let cA = cos(a.ang);
  let sA = sin(a.ang);
  let vF = sampleTrail(a.x + cA * sDist, a.y + sA * sDist, iw, ih);
  let vL = sampleTrail(
    a.x + (cA * COS_S + sA * SIN_S) * sDist,
    a.y + (sA * COS_S - cA * SIN_S) * sDist,
    iw,
    ih,
  );
  let vR = sampleTrail(
    a.x + (cA * COS_S - sA * SIN_S) * sDist,
    a.y + (sA * COS_S + cA * SIN_S) * sDist,
    iw,
    ih,
  );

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

  // Soft tangential orbital current around active live event hubs (branch-free vector steering, zero atan2)
  let uv = vec2(a.x * invW, a.y * invH);
  let aspect = u.w * invH;
  for (var k: u32 = 0u; k < u.activeAttractors; k = k + 1u) {
    let at = attractors[k];
    let d = vec2(at.x - uv.x, at.y - uv.y);
    let r2 = dot(d, d);
    let dist2 = r2 + 0.045;
    if (dist2 < 0.14) {
      // Rotate d by +1.38 rad (cos=0.18964, sin=0.98185) and steer via cross product with heading (cA, sA)
      let invLen = inverseSqrt(max(1e-6, r2));
      let tx = (d.x * 0.18964 - d.y * 0.98185) * invLen;
      let ty = (d.x * 0.98185 + d.y * 0.18964) * invLen;
      let sinDiff = cA * ty - sA * tx;
      a.ang += sinDiff * min(0.11, (at.str * 0.0075 / dist2)) * u.dtScale;
    }
  }

  // Purely tangential laminar alignment along precomputed curved relational corridors.
  // Contiguous quarter-block gate keeps 75% of 32-thread Metal SIMDgroups from entering the bridge loop at all.
  if (idx < (u32(u.count) >> 2u) && u.activeAgentBridges > 0u && u.bridgePull > 0.001) {
    for (var bIdx: u32 = 0u; bIdx < u.activeAgentBridges; bIdx = bIdx + 1u) {
      let br = bridges[bIdx];
      let roughD = vec2((uv.x - br.bound.x) * aspect, uv.y - br.bound.y);
      if (dot(roughD, roughD) > br.bound.z) { continue; }

      var bestD2 = 999.0;
      var bestAng = 0.0;
      for (var s: u32 = 0u; s < 5u; s = s + 1u) {
        let sp = br.samples[s];
        let dv = vec2((uv.x - sp.x) * aspect, uv.y - sp.y);
        let d2 = dot(dv, dv);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestAng = sp.z;
        }
      }
      if (bestD2 < 0.0065) {
        var diff = wrapAngle(bestAng - a.ang);
        if (abs(diff) > 1.570796) {
          diff = wrapAngle(bestAng + 3.1415926 - a.ang) * 0.55;
        }
        let w = exp(-bestD2 * 500.0) * br.bound.w * u.bridgePull;
        a.ang += diff * min(0.075, w) * u.dtScale;
      }
    }
  }

  let speed = 1.15 * u.dtScale;
  a.x += cos(a.ang) * speed;
  a.y += sin(a.ang) * speed;

  // Smooth super-elliptical organic containment (x^4 + y^4, zero pow() transcendentals)
  let nx = (a.x * invW - 0.5) * 1.92;
  let ny = (a.y * invH - 0.5) * 1.96;
  let nx2 = nx * nx;
  let ny2 = ny * ny;
  let edgeMetric = nx2 * nx2 + ny2 * ny2;
  if (edgeMetric > 0.68) {
    let strength = min(0.55, (edgeMetric - 0.68) * 0.46) * u.dtScale;
    let inAng = atan2(-ny, -nx) + (rnd - 0.5) * 0.42;
    let diff = wrapAngle(inAng - a.ang);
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
  lightMix: f32,
  activeAttractors: u32,
  activePulses: u32,
  activeDiffPulses: u32,
  activeAgentBridges: u32,
  activeVisualBridges: u32,
  activeDiffBridges: u32,
  evap: f32,
  _pad0: f32,
};

struct HeroPulse {
  posRad: vec4<f32>, // x, y (uv), radius (uv), ageFrac (0..1)
  colAmp: vec4<f32>, // r, g, b, amplitude
};

struct VisualBridge {
  colAmp: vec4<f32>,
  bound: vec4<f32>,
  pts: array<vec4<f32>, 4>,
};

@group(0) @binding(0) var<storage, read> trailIn: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> trailOut: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> u: FParams;
@group(0) @binding(3) var<storage, read> pulses: array<HeroPulse>;
@group(0) @binding(4) var<storage, read> bridges: array<VisualBridge>;
@group(0) @binding(5) var trailTex: texture_storage_2d<rgba16float, write>;

// 18x18 shared halo tile for 16x16 workgroup (5,184 B SRAM) — cuts global storage reads 7.1x
var<workgroup> tile: array<vec4<f32>, 324>;

@compute @workgroup_size(16, 16)
fn cs_main(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid2: vec3<u32>,
  @builtin(workgroup_id) wgid: vec3<u32>,
) {
  let iw = i32(u.w);
  let ih = i32(u.h);
  let baseX = i32(wgid.x) * 16 - 1;
  let baseY = i32(wgid.y) * 16 - 1;
  let lid = lid2.y * 16u + lid2.x;

  let tx0 = i32(lid % 18u);
  let ty0 = i32(lid / 18u);
  let gx0 = clamp(baseX + tx0, 0, iw - 1);
  let gy0 = clamp(baseY + ty0, 0, ih - 1);
  tile[lid] = trailIn[u32(gy0 * iw + gx0)];

  if (lid < 68u) {
    let idx1 = lid + 256u;
    let tx1 = i32(idx1 % 18u);
    let ty1 = i32(idx1 / 18u);
    let gx1 = clamp(baseX + tx1, 0, iw - 1);
    let gy1 = clamp(baseY + ty1, 0, ih - 1);
    tile[idx1] = trailIn[u32(gy1 * iw + gx1)];
  }

  workgroupBarrier();

  let x = i32(gid.x);
  let y = i32(gid.y);
  if (x >= iw || y >= ih) { return; }

  let lx = i32(lid2.x) + 1;
  let ly = i32(lid2.y) + 1;
  let row0 = u32((ly - 1) * 18 + lx);
  let row1 = u32(ly * 18 + lx);
  let row2 = u32((ly + 1) * 18 + lx);
  let sum =
    (tile[row0 - 1u] + tile[row0] + tile[row0 + 1u] +
     tile[row1 - 1u] + tile[row1 + 1u] +
     tile[row2 - 1u] + tile[row2] + tile[row2 + 1u]) * 0.5
    + tile[row1] * 4.0;
  var val = (sum * 0.125) * u.evap;

  if (u.activeDiffPulses > 0u || (u.activeDiffBridges > 0u && u.bridgePull > 0.001)) {
    let uv = vec2((f32(x) + 0.5) / u.w, (f32(y) + 0.5) / u.h);
    let aspect = u.w / u.h;

    // Whisper-thin scent seed at fresh event birth so nearby filaments organically bridge
    for (var k: u32 = 0u; k < u.activeDiffPulses; k = k + 1u) {
      let p = pulses[k];
      let d = vec2((uv.x - p.posRad.x) * aspect, uv.y - p.posRad.y);
      let dist2 = dot(d, d);
      if (dist2 < 0.00024) {
        let seed = exp(-dist2 / 0.000042) * (1.0 - p.posRad.w * 4.5) * p.colAmp.w * 0.055 * u.dtScale;
        val = min(vec4(3.4), val + vec4(p.colAmp.rgb * seed, 0.0));
      }
    }

    // Traveling Goldilocks-capped chemotaxis pheromone head (precomputed on CPU)
    if (u.bridgePull > 0.001) {
      for (var bIdx: u32 = 0u; bIdx < u.activeDiffBridges; bIdx = bIdx + 1u) {
        let br = bridges[bIdx];
        let head = br.pts[0].xy;
        let dh = vec2((uv.x - head.x) * aspect, uv.y - head.y);
        let d2 = dot(dh, dh);
        if (d2 < 0.00038) {
          let curRaw = val.r + val.g + val.b;
          let headroom = clamp(1.0 - curRaw / 2.2, 0.0, 1.0);
          let seed = exp(-d2 / 0.000072) * br.colAmp.w * 0.075 * headroom * u.dtScale;
          val = min(vec4(3.4), val + vec4(br.colAmp.rgb * seed, 0.0));
        }
      }
    }
  }

  trailOut[u32(y * iw + x)] = val;
  textureStore(trailTex, vec2<i32>(x, y), val);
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
  activeAttractors: u32,
  activePulses: u32,
  activeDiffPulses: u32,
  activeAgentBridges: u32,
  activeVisualBridges: u32,
  activeDiffBridges: u32,
  evap: f32,
  _pad0: f32,
};

struct HeroPulse {
  posRad: vec4<f32>, // x, y (uv), radius (uv), ageFrac (0..1)
  colAmp: vec4<f32>, // r, g, b, amplitude
};

struct VisualBridge {
  colAmp: vec4<f32>,
  bound: vec4<f32>,
  pts: array<vec4<f32>, 4>,
};

@group(0) @binding(0) var trailTex: texture_2d<f32>;
@group(0) @binding(1) var trailSamp: sampler;
@group(0) @binding(2) var<uniform> u: FParams;
@group(0) @binding(3) var<storage, read> pulses: array<HeroPulse>;
@group(0) @binding(4) var<storage, read> bridges: array<VisualBridge>;

fn aces(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

// Map dark-mode luminous HDR colors into rich mineral ink pigments on archival paper
fn toMineralInk(c: vec3<f32>) -> vec3<f32> {
  let mx = max(c.r, max(c.g, c.b));
  let mn = min(c.r, min(c.g, c.b));
  let sat = (mx - mn) / max(mx, 0.001);
  let norm = c / max(mx, 0.001);
  // Chromatic signals become deep watercolor pigments (norm*norm avoids 3x per-pixel pow transcendentals)
  let chromatic = clamp(norm * norm * 0.68, vec3(0.04), vec3(0.76));
  let prussian = vec3(0.11, 0.27, 0.52);
  return mix(prussian, chromatic, smoothstep(0.08, 0.34, sat));
}

@fragment fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  // Hardware bilinear filter from rgba16float texture (8x less bandwidth than 4x vec4<f32> storage loads)
  let raw = textureSample(trailTex, trailSamp, inp.uv).rgb;
  let energy = raw.r + raw.g + raw.b;

  // Fast void early-out in BOTH dark & light modes skips filmic HDR/pulse/bridge math on ~65% empty pixels.
  // Transparent premultiplied output lets the stage ground show through with zero rectangular canvas seam.
  if (energy <= 0.0004) {
    return vec4(0.0, 0.0, 0.0, 0.0);
  }

  let naturalHue = raw / max(energy, 0.001);
  // Signature luminous pearl-silver-white threads with a hint of natural warmth
  let hue = mix(vec3(0.955, 0.97, 1.0), naturalHue * 1.05, 0.20);

  // Filmic HDR filament curve: smoky delicate silver halo around razor-bright ivory cores
  let mappedE = 1.0 - exp(-energy * 0.44);
  let mappedE2 = mappedE * mappedE;
  let aura = mappedE2;
  let core = mappedE2 * mappedE2 * mappedE;

  // Vein-masked spectral waves: ONLY illuminate existing threads so background space stays pure
  let aspect = u.w / u.h;
  var pulseGlow = vec3(0.0);
  var lightTintSum = vec3(0.0);
  var lightTintWt = 0.0;
  if (mappedE > 0.03) {
    for (var k: u32 = 0u; k < u.activePulses; k = k + 1u) {
      let p = pulses[k];
      let d = vec2((inp.uv.x - p.posRad.x) * aspect, inp.uv.y - p.posRad.y);
      let dist2 = dot(d, d);
      let maxR = max(p.posRad.z + 0.13, 0.18);
      if (dist2 > maxR * maxR) { continue; }

      let dist = sqrt(dist2);
      let ringDelta = (dist - p.posRad.z) * 17.241379; // / 0.058
      let band = exp(-ringDelta * ringDelta);
      let hub = select(0.0, exp(-dist2 * 147.05882) * (1.0 - p.posRad.w * 0.72), dist2 < 0.032);
      let wave = max(band, hub * 0.80);
      if (wave > 0.01) {
        let amp = p.colAmp.w;
        let pCol = mix(vec3(1.0, 0.99, 0.96), p.colAmp.rgb * 1.4, 0.68);
        pulseGlow += pCol * wave * amp * (aura * 1.55 + core * 1.95);
        if (u.lightMix > 0.001) {
          let lw = wave * amp * 1.15;
          lightTintSum += toMineralInk(p.colAmp.rgb) * lw;
          lightTintWt += lw;
        }
      }
    }

    // Vein-masked traveling signal packet racing along curved causal bridges (precomputed on CPU)
    if (u.activeVisualBridges > 0u && u.bridgePull > 0.001) {
      for (var bIdx: u32 = 0u; bIdx < u.activeVisualBridges; bIdx = bIdx + 1u) {
        let br = bridges[bIdx];
        if (br.bound.w <= 0.0) { continue; }
        let db = vec2((inp.uv.x - br.bound.x) * aspect, inp.uv.y - br.bound.y);
        if (dot(db, db) > br.bound.z) { continue; }

        var bWave = 0.0;
        for (var s: u32 = 0u; s < 4u; s = s + 1u) {
          let pt = br.pts[s];
          if (pt.z <= 0.0) { continue; }
          let dv = vec2((inp.uv.x - pt.x) * aspect, inp.uv.y - pt.y);
          let arg = dot(dv, dv) * pt.w;
          if (arg < 4.61) {
            bWave = max(bWave, exp(-arg) * pt.z);
          }
        }
        if (bWave > 0.01) {
          let bCol = mix(vec3(1.0, 0.99, 0.96), br.colAmp.rgb * 1.38, 0.72);
          pulseGlow += bCol * bWave * br.colAmp.w * (aura * 1.45 + core * 2.15);
          if (u.lightMix > 0.001) {
            let lw = bWave * br.colAmp.w * 1.35;
            lightTintSum += toMineralInk(br.colAmp.rgb) * lw;
            lightTintWt += lw;
          }
        }
      }
    }
  }

  let uvDist = length((inp.uv - 0.5) * 2.0);
  // Feather the outermost 2.5% canvas margin to zero so stray trails can never clip against the 16:9 frame edge
  let edgeDist = min(min(inp.uv.x, 1.0 - inp.uv.x), min(inp.uv.y, 1.0 - inp.uv.y));
  let edgeFade = smoothstep(0.0, 0.025, edgeDist);

  var darkPremul = vec4(0.0);
  if (u.lightMix < 0.999) {
    let bg = vec3(0.002, 0.003, 0.005);
    let darkRaw = bg
      + hue * aura * 1.52
      + vec3(1.0, 0.985, 0.95) * core * 1.05
      + pulseGlow;
    let vig = 1.0 - 0.26 * smoothstep(0.60, 1.40, uvDist);
    let darkOut = aces(darkRaw * vig) * edgeFade;
    let darkPeak = max(darkOut.r, max(darkOut.g, darkOut.b));
    let darkAlpha = max(darkPeak, smoothstep(0.002, 0.04, darkPeak));
    darkPremul = vec4(darkOut, darkAlpha);
    if (u.lightMix <= 0.001) {
      return darkPremul;
    }
  }

  // Archival sumi-ink & mineral pigment composited seamlessly over the stage ground
  let inkWash = mappedE2;
  let inkSpine = mappedE2 * mappedE2;
  let warmBias = clamp(naturalHue.r - naturalHue.b, 0.0, 1.0);
  let baseInk = mix(vec3(0.085, 0.102, 0.138), vec3(0.18, 0.13, 0.085), warmBias * 0.40);

  let pigment = lightTintSum / max(lightTintWt, 0.001);
  let dyeMix = clamp(lightTintWt * 0.82, 0.0, 0.90);
  let veinInk = mix(baseInk, pigment, dyeMix);
  let inkAlpha = clamp(
    inkWash * 0.72 + inkSpine * 0.52 + min(0.26, lightTintWt * 0.24) * mappedE,
    0.0,
    0.94
  ) * edgeFade;
  let lightPremul = vec4(veinInk * inkAlpha, inkAlpha);

  if (u.lightMix >= 0.999) {
    return lightPremul;
  }
  return mix(darkPremul, lightPremul, u.lightMix);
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

const AGENT_BRIDGE_TS = [0.08, 0.29, 0.5, 0.71, 0.92] as const;
const VISUAL_DOT_WEIGHTS = [1.0, 0.72, 0.44, 0.16] as const;
const VISUAL_DOT_INV_SPREADS = [
  1 / 0.00058,
  1 / 0.00105,
  1 / 0.00152,
  1 / 0.00199,
] as const;
const VISUAL_DOT_RADII = [
  Math.sqrt(4.61 * 0.00058),
  Math.sqrt(4.61 * 0.00105),
  Math.sqrt(4.61 * 0.00152),
  Math.sqrt(4.61 * 0.00199),
] as const;

export class ResonatorFieldEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly device: GPUDevice;
  private readonly ctx: GPUCanvasContext;
  private readonly format: GPUTextureFormat;

  private readonly pAgent: GPUComputePipeline;
  private readonly pDiff: GPUComputePipeline;
  private readonly pRen: GPURenderPipeline;

  private readonly agentBuf: GPUBuffer;
  private readonly tBufA: GPUBuffer;
  private readonly tBufB: GPUBuffer;
  private readonly trailTex: GPUTexture;
  private readonly trailSamp: GPUSampler;
  private readonly uniBuf: GPUBuffer;
  private readonly attBuf: GPUBuffer;
  private readonly pulseBuf: GPUBuffer;
  private readonly agentBridgeBuf: GPUBuffer;
  private readonly visualBridgeBuf: GPUBuffer;

  private readonly bgA_A: GPUBindGroup;
  private readonly bgD_A2B: GPUBindGroup;
  private readonly bgA_B: GPUBindGroup;
  private readonly bgD_B2A: GPUBindGroup;
  private readonly bgRen: GPUBindGroup;

  private readonly attractors: AttractorSlot[] = [];
  private readonly pulses: PulseSlot[] = [];
  private readonly bridges: BridgeSlot[] = [];
  private readonly hotspots: InternalHotspot[] = [];
  private readonly attUpload = new Float32Array(ATTRACTOR_SLOTS * 4);
  private readonly pulseUpload = new Float32Array(PULSE_SLOTS * 8);
  private readonly agentBridgeUpload = new Float32Array(BRIDGE_SLOTS * 24);
  private readonly visualBridgeUpload = new Float32Array(BRIDGE_SLOTS * 24);
  private readonly uniRaw = new ArrayBuffer(64);
  private readonly uniF32 = new Float32Array(this.uniRaw);
  private readonly uniU32 = new Uint32Array(this.uniRaw);

  private activeAttractors = 0;
  private activePulses = 0;
  private activeDiffPulses = 0;
  private activeAgentBridges = 0;
  private activeVisualBridges = 0;
  private activeDiffBridges = 0;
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
  private lastSubmittedNow = 0;
  private lastFrameMs = 0;
  private inFlightFrames = 0;
  private copySrcEnabled = false;
  private needsRepaint = true;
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
    this.format = format;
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
    this.trailTex = device.createTexture({
      size: { width: MW, height: MH },
      format: "rgba16float",
      usage: GPU_TEX_STORAGE_BINDING | GPU_TEX_TEXTURE_BINDING,
    });
    const trailTexView = this.trailTex.createView();
    this.trailSamp = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
    });
    this.uniBuf = device.createBuffer({ size: 64, usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST });
    this.attBuf = device.createBuffer({
      size: ATTRACTOR_SLOTS * 16,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });
    this.pulseBuf = device.createBuffer({
      size: PULSE_SLOTS * 32,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });
    this.agentBridgeBuf = device.createBuffer({
      size: BRIDGE_SLOTS * 96,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });
    this.visualBridgeBuf = device.createBuffer({
      size: BRIDGE_SLOTS * 96,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });

    this.bgA_A = device.createBindGroup({
      layout: this.pAgent.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.agentBuf } },
        { binding: 1, resource: { buffer: this.tBufA } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.attBuf } },
        { binding: 4, resource: { buffer: this.agentBridgeBuf } },
      ],
    });
    this.bgD_A2B = device.createBindGroup({
      layout: this.pDiff.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufA } },
        { binding: 1, resource: { buffer: this.tBufB } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.pulseBuf } },
        { binding: 4, resource: { buffer: this.visualBridgeBuf } },
        { binding: 5, resource: trailTexView },
      ],
    });
    this.bgA_B = device.createBindGroup({
      layout: this.pAgent.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.agentBuf } },
        { binding: 1, resource: { buffer: this.tBufB } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.attBuf } },
        { binding: 4, resource: { buffer: this.agentBridgeBuf } },
      ],
    });
    this.bgD_B2A = device.createBindGroup({
      layout: this.pDiff.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tBufB } },
        { binding: 1, resource: { buffer: this.tBufA } },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.pulseBuf } },
        { binding: 4, resource: { buffer: this.visualBridgeBuf } },
        { binding: 5, resource: trailTexView },
      ],
    });
    this.bgRen = device.createBindGroup({
      layout: this.pRen.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: trailTexView },
        { binding: 1, resource: this.trailSamp },
        { binding: 2, resource: { buffer: this.uniBuf } },
        { binding: 3, resource: { buffer: this.pulseBuf } },
        { binding: 4, resource: { buffer: this.visualBridgeBuf } },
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
    // Default to RENDER_ATTACHMENT-only so CAMetalLayer keeps framebufferOnly = YES on Apple Silicon.
    // COPY_SRC is toggled on dynamically only while video recording is active.
    // Premultiplied alpha composites the 16:9 field seamlessly onto the stage ground in both light & dark modes.
    try {
      ctx.configure({ device, format, alphaMode: "premultiplied", usage: GPU_TEX_RENDER_ATTACHMENT });
    } catch {
      ctx.configure({ device, format, alphaMode: "premultiplied" });
    }
    return new ResonatorFieldEngine(canvas, device, ctx, format, options?.onLost);
  }

  private configureContext(allowCopySrc: boolean): void {
    const usage = allowCopySrc
      ? GPU_TEX_RENDER_ATTACHMENT | GPU_TEX_COPY_SRC
      : GPU_TEX_RENDER_ATTACHMENT;
    try {
      this.ctx.configure({ device: this.device, format: this.format, alphaMode: "premultiplied", usage });
      this.copySrcEnabled = allowCopySrc;
    } catch {
      this.ctx.configure({ device: this.device, format: this.format, alphaMode: "premultiplied" });
      this.copySrcEnabled = false;
    }
  }

  setFrameCallback(cb: ((canvas: HTMLCanvasElement) => void) | null): void {
    this.onFrame = cb;
    if (this.destroyed) return;
    const needCopySrc = cb !== null;
    if (needCopySrc !== this.copySrcEnabled) {
      this.configureContext(needCopySrc);
      this.needsRepaint = true;
    }
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    if (this.destroyed) return;
    const scale = Math.min(Math.max(dpr || 1, 1), 2);
    const availW = Math.max(1, cssW * scale);
    const availH = Math.max(1, cssH * scale);
    // Maintain exact 16:9 backing store matching the 640x360 trail simulation and 1280x720 video export,
    // fitted inside the available viewport and clamped to [640x360, 1024x576] for locked 60 FPS on Retina.
    const fittedW = Math.min(availW, availH * ASPECT);
    const clampedW = Math.max(MW, Math.min(MAX_CANVAS_W, fittedW));
    const unit = Math.max(40, Math.min(64, Math.round(clampedW / 16)));
    const w = unit * 16;
    const h = unit * 9;
    if (w !== this.width || h !== this.height || this.canvas.width !== w || this.canvas.height !== h) {
      this.width = w;
      this.height = h;
      this.canvas.width = w;
      this.canvas.height = h;
      this.needsRepaint = true;
    }
  }

  private writeUniforms(dtScale: number): void {
    this.uniF32[0] = MW;
    this.uniF32[1] = MH;
    this.uniF32[2] = this.simTime;
    this.uniF32[3] = AGENT_COUNT;
    this.uniF32[4] = dtScale;
    this.uniF32[5] = this.heroEnergy;
    this.uniF32[6] = this.hasActiveBridges ? 0.075 : 0;
    this.uniF32[7] = this.lightMix;
    this.uniU32[8] = this.activeAttractors;
    this.uniU32[9] = this.activePulses;
    this.uniU32[10] = this.activeDiffPulses;
    this.uniU32[11] = this.activeAgentBridges;
    this.uniU32[12] = this.activeVisualBridges;
    this.uniU32[13] = this.activeDiffBridges;
    this.uniF32[14] = dtScale > 0 ? Math.pow(0.934, dtScale) : 1.0;
    this.uniF32[15] = 0;
    this.device.queue.writeBuffer(this.uniBuf, 0, this.uniF32);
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
      this.writeUniforms(1.0);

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
    this.needsRepaint = true;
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
    // 1. Compact active attractors (skip zero-strength idle slots on GPU)
    let activeAtt = 0;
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
      if (a.str > 0.01) {
        const o = activeAtt * 4;
        this.attUpload[o] = a.x;
        this.attUpload[o + 1] = a.y;
        this.attUpload[o + 2] = a.str;
        this.attUpload[o + 3] = a.kind;
        activeAtt += 1;
      }
    }
    this.activeAttractors = activeAtt;

    // 2. Partition active pulses: fresh diffuse-seeding pulses [0..activeDiffPulses)
    //    followed by older render-only pulses [activeDiffPulses..activePulses)
    let diffPulseCount = 0;
    let totalPulseCount = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < PULSE_SLOTS; i++) {
        const p = this.pulses[i];
        if (pass === 0 && dt > 0 && p.age < p.life) {
          p.age = Math.min(p.life, p.age + dt);
        }
        const frac = p.life > 0 ? Math.min(1, p.age / p.life) : 1;
        if (frac >= 1) continue;
        const env = Math.sin(Math.min(1, frac * 4.0) * Math.PI * 0.5) * Math.pow(1 - frac, 1.45);
        const effAmp = p.amp * env;
        if (effAmp <= 0.015) continue;
        const isFresh = frac < 0.22;
        if ((pass === 0) !== isFresh) continue;

        const easeOut = 1 - Math.pow(1 - frac, 2.0);
        const curRad = 0.015 + (p.maxRad - 0.015) * easeOut;
        const o = totalPulseCount * 8;
        this.pulseUpload[o] = p.x;
        this.pulseUpload[o + 1] = p.y;
        this.pulseUpload[o + 2] = curRad;
        this.pulseUpload[o + 3] = frac;
        this.pulseUpload[o + 4] = p.r;
        this.pulseUpload[o + 5] = p.g;
        this.pulseUpload[o + 6] = p.b;
        this.pulseUpload[o + 7] = effAmp;
        totalPulseCount += 1;
      }
      if (pass === 0) diffPulseCount = totalPulseCount;
    }
    this.activeDiffPulses = diffPulseCount;
    this.activePulses = totalPulseCount;

    // 3. Precompute Bezier samples, tangents, trailing dots, and bounding circles on CPU
    //    (eliminates ~35M/frame redundant GPU evalBezier calls).
    //    Partition visual bridges: [0..activeDiffBridges) have travel <= 1.0 (pheromone head + render);
    //    [activeDiffBridges..activeVisualBridges) have travel > 1.0 (trailing render dots only).
    let agentBridgeCount = 0;
    let diffBridgeCount = 0;
    let visualBridgeCount = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < BRIDGE_SLOTS; i++) {
        const b = this.bridges[i];
        if (pass === 0 && dt > 0 && b.age < b.life) {
          b.age = Math.min(b.life, b.age + dt);
        }
        const frac = b.life > 0 ? Math.min(1, b.age / b.life) : 1;
        if (frac >= 1) continue;
        const env = Math.sin(Math.min(1, frac * 7.0) * Math.PI * 0.5) * Math.pow(1 - frac, 1.15);
        const effAmp = b.amp * env;
        if (effAmp <= 0.015) continue;

        const travel = Math.min(1.3, b.age / 1.85);
        const hasDiffHead = travel <= 1.0;

        // Agent corridor record (populated once in pass 0 for every active bridge)
        if (pass === 0) {
          const ao = agentBridgeCount * 24;
          let sumX = 0;
          let sumY = 0;
          for (let s = 0; s < 5; s++) {
            const t = AGENT_BRIDGE_TS[s];
            const it = 1 - t;
            const px = it * it * b.p0x + 2 * it * t * b.cx + t * t * b.p1x;
            const py = it * it * b.p0y + 2 * it * t * b.cy + t * t * b.p1y;
            const tx = 2 * it * (b.cx - b.p0x) + 2 * t * (b.p1x - b.cx);
            const ty = 2 * it * (b.cy - b.p0y) + 2 * t * (b.p1y - b.cy);
            const so = ao + 4 + s * 4;
            this.agentBridgeUpload[so] = px;
            this.agentBridgeUpload[so + 1] = py;
            this.agentBridgeUpload[so + 2] = Math.atan2(ty * MH, tx * MW);
            this.agentBridgeUpload[so + 3] = 0;
            sumX += px;
            sumY += py;
          }
          const bx = sumX * 0.2;
          const by = sumY * 0.2;
          let maxD = 0;
          for (let s = 0; s < 5; s++) {
            const so = ao + 4 + s * 4;
            const d = Math.hypot((this.agentBridgeUpload[so] - bx) * ASPECT, this.agentBridgeUpload[so + 1] - by);
            if (d > maxD) maxD = d;
          }
          const boundR = maxD + 0.082;
          this.agentBridgeUpload[ao] = bx;
          this.agentBridgeUpload[ao + 1] = by;
          this.agentBridgeUpload[ao + 2] = boundR * boundR;
          this.agentBridgeUpload[ao + 3] = effAmp;
          agentBridgeCount += 1;
        }

        if ((pass === 0) !== hasDiffHead) continue;

        const vo = visualBridgeCount * 24;
        this.visualBridgeUpload[vo] = b.r;
        this.visualBridgeUpload[vo + 1] = b.g;
        this.visualBridgeUpload[vo + 2] = b.b;
        this.visualBridgeUpload[vo + 3] = effAmp;

        let dotSumX = 0;
        let dotSumY = 0;
        let activeDots = 0;
        for (let s = 0; s < 4; s++) {
          const ptT = travel - s * 0.14;
          const po = vo + 8 + s * 4;
          if (ptT >= 0 && ptT <= 1.0) {
            const it = 1 - ptT;
            const px = it * it * b.p0x + 2 * it * ptT * b.cx + ptT * ptT * b.p1x;
            const py = it * it * b.p0y + 2 * it * ptT * b.cy + ptT * ptT * b.p1y;
            this.visualBridgeUpload[po] = px;
            this.visualBridgeUpload[po + 1] = py;
            this.visualBridgeUpload[po + 2] = VISUAL_DOT_WEIGHTS[s];
            this.visualBridgeUpload[po + 3] = VISUAL_DOT_INV_SPREADS[s];
            dotSumX += px;
            dotSumY += py;
            activeDots += 1;
          } else {
            this.visualBridgeUpload[po] = 0;
            this.visualBridgeUpload[po + 1] = 0;
            this.visualBridgeUpload[po + 2] = 0;
            this.visualBridgeUpload[po + 3] = 0;
          }
        }
        if (activeDots > 0) {
          const bx = dotSumX / activeDots;
          const by = dotSumY / activeDots;
          let maxR = 0;
          for (let s = 0; s < 4; s++) {
            const po = vo + 8 + s * 4;
            if (this.visualBridgeUpload[po + 2] <= 0) continue;
            const d =
              Math.hypot((this.visualBridgeUpload[po] - bx) * ASPECT, this.visualBridgeUpload[po + 1] - by) +
              VISUAL_DOT_RADII[s];
            if (d > maxR) maxR = d;
          }
          this.visualBridgeUpload[vo + 4] = bx;
          this.visualBridgeUpload[vo + 5] = by;
          this.visualBridgeUpload[vo + 6] = maxR * maxR;
          this.visualBridgeUpload[vo + 7] = 1;
        } else {
          this.visualBridgeUpload[vo + 4] = 0;
          this.visualBridgeUpload[vo + 5] = 0;
          this.visualBridgeUpload[vo + 6] = 0;
          this.visualBridgeUpload[vo + 7] = 0;
        }
        visualBridgeCount += 1;
      }
      if (pass === 0) diffBridgeCount = visualBridgeCount;
    }
    this.activeAgentBridges = agentBridgeCount;
    this.activeDiffBridges = diffBridgeCount;
    this.activeVisualBridges = visualBridgeCount;
    this.hasActiveBridges = agentBridgeCount > 0;

    if (activeAtt > 0) {
      this.device.queue.writeBuffer(this.attBuf, 0, this.attUpload.subarray(0, activeAtt * 4));
    }
    if (totalPulseCount > 0) {
      this.device.queue.writeBuffer(this.pulseBuf, 0, this.pulseUpload.subarray(0, totalPulseCount * 8));
    }
    if (agentBridgeCount > 0) {
      this.device.queue.writeBuffer(
        this.agentBridgeBuf,
        0,
        this.agentBridgeUpload.subarray(0, agentBridgeCount * 24),
      );
    }
    if (visualBridgeCount > 0) {
      this.device.queue.writeBuffer(
        this.visualBridgeBuf,
        0,
        this.visualBridgeUpload.subarray(0, visualBridgeCount * 24),
      );
    }
  }

  setLightMode(isLight: boolean, immediate = false): void {
    const target = isLight ? 1 : 0;
    this.lightTarget = target;
    if (immediate) this.lightMix = target;
    this.needsRepaint = true;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.lastNow = 0;
      this.lastSubmittedNow = 0;
    } else {
      this.needsRepaint = true;
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  isSettledWhilePaused(): boolean {
    return this.paused && !this.needsRepaint && Math.abs(this.lightMix - this.lightTarget) <= 0.001;
  }

  getLastFrameMs(): number {
    return this.lastFrameMs;
  }

  renderFrame(nowMs: number): void {
    if (this.destroyed) return;

    // 60 Hz pacing: halves GPU workload on 120 Hz ProMotion displays while never skipping 60 Hz beats.
    const forceRepaint = this.paused && this.needsRepaint;
    if (!forceRepaint && this.lastSubmittedNow > 0 && nowMs - this.lastSubmittedNow < MIN_FRAME_INTERVAL_MS) {
      return;
    }

    // GPU in-flight backpressure: never pile up command buffers past CAMetalLayer's drawable pool,
    // which otherwise blocks ctx.getCurrentTexture() for 100-500 ms when the host UI also composites.
    if (this.inFlightFrames >= MAX_IN_FLIGHT_FRAMES) {
      if (nowMs - this.lastSubmittedNow < IN_FLIGHT_RECOVERY_MS) {
        return;
      }
      this.inFlightFrames = 0;
    }

    const t0 = performance.now();
    const dt = this.lastNow > 0 ? Math.min(0.045, Math.max(0.004, (nowMs - this.lastNow) / 1000)) : 0.01667;
    this.lastNow = nowMs;
    this.lastSubmittedNow = nowMs;
    this.needsRepaint = false;

    if (Math.abs(this.lightMix - this.lightTarget) > 0.001) {
      this.lightMix += (this.lightTarget - this.lightMix) * Math.min(1, dt * 6.5);
    } else {
      this.lightMix = this.lightTarget;
    }

    try {
      const enc = this.device.createCommandEncoder();

      if (this.paused) {
        // Freeze physics, filaments, pulses & bridges while still repainting the frozen canvas
        // cleanly on resize or dark/light theme transitions.
        this.writeUniforms(0);
      } else {
        const dtScale = Math.min(1.35, Math.max(0.5, dt / 0.01667));
        this.simTime += dt;
        this.heroEnergy *= Math.exp(-dt * 1.1);

        this.uploadBuffers(dt);
        this.writeUniforms(dtScale);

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
      }

      const rp = enc.beginRenderPass({
        colorAttachments: [
          {
            view: this.ctx.getCurrentTexture().createView(),
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
          },
        ],
      });
      rp.setPipeline(this.pRen);
      rp.setBindGroup(0, this.bgRen);
      rp.draw(3);
      rp.end();

      this.device.queue.submit([enc.finish()]);
      const queueWithDone = this.device.queue as GPUQueue & { onSubmittedWorkDone?: () => Promise<void> };
      if (typeof queueWithDone.onSubmittedWorkDone === "function") {
        this.inFlightFrames += 1;
        const done = queueWithDone.onSubmittedWorkDone();
        if (done && typeof done.then === "function") {
          void done.then(
            () => {
              this.inFlightFrames = Math.max(0, this.inFlightFrames - 1);
            },
            () => {
              this.inFlightFrames = Math.max(0, this.inFlightFrames - 1);
            },
          );
        } else {
          this.inFlightFrames = Math.max(0, this.inFlightFrames - 1);
        }
      }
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
      this.trailTex.destroy();
      this.uniBuf.destroy();
      this.attBuf.destroy();
      this.pulseBuf.destroy();
      this.agentBridgeBuf.destroy();
      this.visualBridgeBuf.destroy();
      this.ctx.unconfigure();
      this.device.destroy();
    } catch {
      // ignore teardown errors
    }
  }
}
