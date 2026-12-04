// Real-time Apple Metal / WebGPU rainy night car-window simulation for Buzz Vizz.
// Multi-pass GPU pipeline:
//   1. Animated rainy night city street backdrop (streetlamps, taillights, headlights,
//      building windows, storefronts, wet asphalt reflections) -> citySharpTex (rgba16float)
//   2. Separable wide Gaussian blur -> cityBlurTex (rgba16float) for cold window condensation
//   3. Dynamic cold condensation & cleared wet-track map -> glassTex (rgba8unorm, ping-pong)
//      with instanced capsule tracks (blend: max) + physical curved windshield wiper sweep
//   4. Instanced metaball-blended teardrop normal/height map -> dropMapTex (rgba16float)
//   5. Full-res composite: cold micro-mist beads, inverted convex-lens refraction with
//      chromatic dispersion, Fresnel rim & lower internal caustic crescent, contact shadows,
//      subtle wiper blade silhouette, and ACES filmic tonemapping.
//
// Zero React dependencies; zero per-frame allocations in renderFrame.

export type RainMood = "city" | "tokyo" | "cold";

export interface RainDrop {
  /** Normalized window coordinates in [0, 1] (u left->right, v top->bottom) */
  u: number;
  v: number;
  /** Physical droplet radius in UV units (~0.0022 .. 0.0075 for fine glass rain) */
  radius: number;
  /** Drop momentum / impact impulse [0.3 .. 1.3] */
  strength: number;
  /** Subtle event-kind optical glint tint */
  r: number;
  g: number;
  b: number;
  /** Bucket hint: 0=typing, 1=presence, 2=huddle, 3=signal, 4=other */
  kindCode: number;
}

export interface RainEngineOptions {
  mood: RainMood;
  isLight: boolean;
  reducedMotion: boolean;
}

// Standard WebGPU numeric bitflags (avoids relying on ambient runtime globals in TS builds)
const GPU_TEX_TEXTURE_BINDING = 0x04;
const GPU_TEX_RENDER_ATTACHMENT = 0x10;
const GPU_BUF_COPY_DST = 0x08;
const GPU_BUF_UNIFORM = 0x40;
const GPU_BUF_STORAGE = 0x80;

const CITY_W = 512;
const CITY_H = 320;
const BLUR_W = 256;
const BLUR_H = 160;
const GLASS_W = 512;
const GLASS_H = 320;
const DROP_MAP_W = 1024;
const DROP_MAP_H = 640;

const MAX_ACTIVE_DROPS = 360;
const MAX_TRAIL_BEADS = 200;
const MAX_TOTAL_DROPS = MAX_ACTIVE_DROPS + MAX_TRAIL_BEADS;
const MAX_CAPSULES = 384;
const PENDING_QUEUE_CAP = 256;

// Drop instance layout: 8 floats (32 bytes) per instance
// [x, y, rx, ry, stretch, tintR, tintG, tintB]
const DROP_FLOATS = 8;

// Trail capsule layout: 8 floats (32 bytes) per instance
// [ax, ay, bx, by, radius, clearStrength, wetStrength, pad]
const CAPSULE_FLOATS = 8;

const FULLSCREEN_VERT_WGSL = /* wgsl */ `
struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VSOut {
  var pts = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0),
  );
  let p = pts[vid];
  var out: VSOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  // Top-left origin UV (y=0 top of window, y=1 bottom of window)
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}
`;

// Pass 1: Rainy night city street viewed through a car window (medium shallow-DOF bokeh)
const CITY_STREET_WGSL = /* wgsl */ `
${FULLSCREEN_VERT_WGSL}

struct CityParams {
  time: f32,
  aspect: f32,
  mood: f32, // 0=city, 1=tokyo, 2=cold
  _pad: f32,
};

@group(0) @binding(0) var<uniform> params: CityParams;

fn hash11(p: f32) -> f32 {
  var x = fract(p * 0.1031);
  x *= x + 33.33;
  x *= x + x;
  return fract(x);
}

fn hash21(p: vec2<f32>) -> f32 {
  let p3 = fract(vec3<f32>(p.xyx) * 0.1031);
  let d = dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z + d);
}

fn noise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Soft camera bokeh disc (focused on car glass, so distant lights are soft circles + atmospheric halo)
fn bokehLight(uv: vec2<f32>, center: vec2<f32>, radius: f32, aspect: f32) -> f32 {
  let d = (uv - center) * vec2<f32>(aspect, 1.0);
  let r = length(d);
  // Soft disc with slightly brighter optical bokeh edge + dreamy rain halo
  let disc = smoothstep(radius, radius * 0.58, r);
  let rim = exp(-pow((r - radius * 0.72) / max(radius * 0.24, 0.002), 2.0)) * 0.28;
  let halo = exp(-r / max(radius * 2.1, 0.01)) * 0.36;
  return disc * 0.85 + rim + halo;
}

// Wet asphalt vertical smeared reflection of a light at (cx, cy)
fn wetReflect(uv: vec2<f32>, cx: f32, cy: f32, radius: f32, aspect: f32, t: f32) -> f32 {
  let horizon = 0.535;
  if (uv.y <= horizon) { return 0.0; }
  let ry = horizon + (horizon - cy) * 0.88 + 0.03;
  let ripple = (noise2(vec2<f32>(uv.x * 28.0, uv.y * 55.0 - t * 0.4)) - 0.5) * 0.016;
  let dx = ((uv.x - cx) + ripple) * aspect;
  let dy = (uv.y - ry);
  let w = max(radius * 0.95, 0.012) * (1.0 + max(0.0, uv.y - horizon) * 3.8);
  let h = max(radius * 5.2, 0.095);
  let g = exp(-(dx * dx) / (w * w) - (dy * dy) / (h * h));
  let fade = smoothstep(horizon, horizon + 0.08, uv.y) * smoothstep(1.06, 0.58, uv.y);
  return g * fade * 0.52;
}

@fragment
fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let uv = inp.uv;
  let t = params.time;
  let aspect = params.aspect;
  let mood = params.mood;
  let isTokyo = mood > 0.5 && mood < 1.5;
  let isCold = mood >= 1.5;

  let horizon = 0.535;

  // 1. Rainy night sky gradient + low city light-pollution cloud bank
  var skyTop = vec3<f32>(0.012, 0.022, 0.048);
  var skyMid = vec3<f32>(0.038, 0.056, 0.095);
  var skyHor = vec3<f32>(0.115, 0.088, 0.082);
  if (isTokyo) {
    skyTop = vec3<f32>(0.018, 0.014, 0.045);
    skyMid = vec3<f32>(0.052, 0.028, 0.088);
    skyHor = vec3<f32>(0.135, 0.058, 0.120);
  } else if (isCold) {
    skyTop = vec3<f32>(0.014, 0.028, 0.054);
    skyMid = vec3<f32>(0.042, 0.072, 0.112);
    skyHor = vec3<f32>(0.095, 0.132, 0.168);
  }

  let skyT = clamp(uv.y / horizon, 0.0, 1.0);
  var col = mix(skyTop, skyMid, smoothstep(0.0, 0.65, skyT));
  col = mix(col, skyHor, smoothstep(0.45, 1.0, skyT));

  // Subtle rainy overcast clouds
  let c1 = noise2(vec2<f32>(uv.x * 3.8 + t * 0.012, uv.y * 5.2));
  let c2 = noise2(vec2<f32>(uv.x * 8.2 - t * 0.008, uv.y * 10.0));
  let cloud = (c1 * 0.65 + c2 * 0.35);
  col += skyHor * cloud * 0.24 * (1.0 - skyT * 0.35);

  // 2. Dark rainy road surface below horizon
  if (uv.y >= horizon) {
    let roadT = clamp((uv.y - horizon) / (1.0 - horizon), 0.0, 1.0);
    var roadCol = mix(skyHor * 0.55, vec3<f32>(0.014, 0.018, 0.028), smoothstep(0.0, 0.72, roadT));
    if (isTokyo) {
      roadCol = mix(vec3<f32>(0.07, 0.032, 0.075), vec3<f32>(0.016, 0.012, 0.026), smoothstep(0.0, 0.72, roadT));
    } else if (isCold) {
      roadCol = mix(vec3<f32>(0.055, 0.082, 0.105), vec3<f32>(0.016, 0.024, 0.036), smoothstep(0.0, 0.75, roadT));
    }
    // Subtle road center haze / perspective lane sheen
    let centerGlow = exp(-pow((uv.x - 0.50) / (0.16 + roadT * 0.32), 2.0));
    roadCol += skyHor * centerGlow * 0.18 * (1.0 - roadT * 0.55);
    col = mix(col, roadCol, smoothstep(horizon, horizon + 0.028, uv.y));
  }

  // 3. Soft out-of-focus city skyline & staggered distant building windows on left & right
  if (uv.y < horizon + 0.025) {
    let colIdx = floor(uv.x * 13.0);
    let bH = 0.14 + hash11(colIdx * 7.13 + 2.3) * 0.28;
    let inSide = smoothstep(0.43, 0.22, uv.x) + smoothstep(0.57, 0.78, uv.x);
    let inBldg = smoothstep(bH - 0.035, bH + 0.035, uv.y) * clamp(inSide, 0.0, 1.0);
    // Darken rainy sky subtly behind tall building silhouettes
    col = mix(col, col * 0.42 + vec3<f32>(0.006, 0.010, 0.018), inBldg * 0.72);

    // Organic staggered distant building bokeh lights (varied per tower so never a mechanical grid)
    let colScaleX = 24.0 + floor(hash11(colIdx * 3.7) * 14.0);
    let colScaleY = 18.0 + floor(hash11(colIdx * 5.9 + 1.1) * 12.0);
    let wGrid = vec2<f32>(uv.x * colScaleX + hash11(colIdx) * 3.1, uv.y * colScaleY);
    let wCell = floor(wGrid);
    let wF = fract(wGrid) - 0.5;
    let litSeed = hash21(wCell + vec2<f32>(colIdx * 3.0, 7.0));
    if (litSeed > 0.78) {
      let jitter = (vec2<f32>(hash21(wCell + 1.7), hash21(wCell + 9.3)) - 0.5) * 0.28;
      let winDist = length((wF - jitter) * vec2<f32>(1.2, 1.15));
      let winSoft = smoothstep(0.44, 0.08, winDist) * inBldg * smoothstep(horizon + 0.01, horizon - 0.05, uv.y);
      let warmPick = hash21(wCell + vec2<f32>(4.2, 19.1));
      var winCol = mix(vec3<f32>(1.05, 0.72, 0.34), vec3<f32>(0.74, 0.88, 1.08), step(0.76, warmPick));
      if (isTokyo && warmPick > 0.58) {
        winCol = mix(vec3<f32>(0.18, 0.96, 1.18), vec3<f32>(1.25, 0.24, 0.72), step(0.78, warmPick));
      } else if (isCold) {
        winCol = mix(vec3<f32>(0.82, 0.90, 1.00), vec3<f32>(1.02, 0.80, 0.48), step(0.62, warmPick));
      }
      col += winCol * winSoft * (0.20 + 0.28 * fract(litSeed * 19.3));
    }
  }

  // 4. Receding streetlamps along both sides of the rainy avenue (slow dreamy motion)
  var lampWarm = vec3<f32>(1.55, 0.92, 0.36);
  var lampCool = vec3<f32>(0.88, 1.12, 1.38);
  if (isTokyo) {
    lampWarm = vec3<f32>(1.45, 0.72, 0.35);
    lampCool = vec3<f32>(0.32, 1.28, 1.52);
  } else if (isCold) {
    lampWarm = vec3<f32>(1.28, 0.98, 0.66);
    lampCool = vec3<f32>(0.72, 1.08, 1.45);
  }

  let speed = 0.032;
  for (var i: i32 = 0; i < 6; i = i + 1) {
    let fi = f32(i);
    let depth = fract((fi / 6.0) - t * speed);
    let persp = pow(1.0 - depth, 1.85); // 0 far near horizon, 1 close near foreground
    let ly = mix(horizon - 0.04, 0.10, persp);
    let spread = mix(0.06, 0.47, persp);
    let rad = mix(0.012, 0.068, persp);
    let fade = smoothstep(0.0, 0.14, depth) * smoothstep(1.0, 0.78, depth);
    let intensity = mix(0.45, 1.25, persp) * fade;

    // Left streetlamp
    let lx = 0.49 - spread;
    let lCol = select(lampWarm, lampCool, (i % 2) == 1 && !isCold);
    col += lCol * bokehLight(uv, vec2<f32>(lx, ly), rad, aspect) * intensity;
    col += lCol * wetReflect(uv, lx, ly, rad, aspect, t) * intensity * 0.75;

    // Right streetlamp (slightly offset in depth)
    let depthR = fract(((fi + 0.5) / 6.0) - t * speed);
    let perspR = pow(1.0 - depthR, 1.85);
    let ry = mix(horizon - 0.04, 0.11, perspR);
    let spreadR = mix(0.06, 0.47, perspR);
    let radR = mix(0.012, 0.066, perspR);
    let fadeR = smoothstep(0.0, 0.14, depthR) * smoothstep(1.0, 0.78, depthR);
    let intR = mix(0.45, 1.25, perspR) * fadeR;
    let rx = 0.51 + spreadR;
    let rCol = select(lampWarm, lampCool, (i % 3) == 0);
    col += rCol * bokehLight(uv, vec2<f32>(rx, ry), radR, aspect) * intR;
    col += rCol * wetReflect(uv, rx, ry, radR, aspect, t) * intR * 0.75;
  }

  // 5. Storefront & neon bokeh signs along the lower sidewalks
  let storeL1 = vec2<f32>(0.16, 0.46);
  let storeL2 = vec2<f32>(0.27, 0.49);
  let storeR1 = vec2<f32>(0.84, 0.45);
  let storeR2 = vec2<f32>(0.73, 0.485);

  var signA = vec3<f32>(0.24, 0.88, 1.05);
  var signB = vec3<f32>(1.35, 0.62, 0.24);
  var signC = vec3<f32>(1.28, 0.34, 0.52);
  if (isTokyo) {
    signA = vec3<f32>(0.18, 1.28, 1.48);
    signB = vec3<f32>(1.55, 0.24, 0.72);
    signC = vec3<f32>(1.45, 0.84, 0.22);
  } else if (isCold) {
    signA = vec3<f32>(0.36, 0.78, 1.02);
    signB = vec3<f32>(0.92, 0.74, 0.48);
    signC = vec3<f32>(0.55, 0.74, 0.96);
  }

  col += signA * bokehLight(uv, storeL1, 0.052, aspect) * 0.72;
  col += signA * wetReflect(uv, storeL1.x, storeL1.y, 0.052, aspect, t) * 0.85;

  col += signB * bokehLight(uv, storeL2, 0.036, aspect) * 0.58;
  col += signB * wetReflect(uv, storeL2.x, storeL2.y, 0.036, aspect, t) * 0.65;

  col += signC * bokehLight(uv, storeR1, 0.056, aspect) * 0.78;
  col += signC * wetReflect(uv, storeR1.x, storeR1.y, 0.056, aspect, t) * 0.85;

  col += signA * bokehLight(uv, storeR2, 0.038, aspect) * 0.56;
  col += signA * wetReflect(uv, storeR2.x, storeR2.y, 0.038, aspect, t) * 0.65;

  // Distant traffic light (emerald green or warm amber orb)
  let sigX = 0.585;
  let sigY = 0.39;
  let greenPhase = smoothstep(-0.2, 0.2, sin(t * 0.18));
  let sigCol = mix(vec3<f32>(0.18, 1.38, 0.72), vec3<f32>(1.45, 0.72, 0.16), greenPhase * 0.35);
  col += sigCol * bokehLight(uv, vec2<f32>(sigX, sigY), 0.022, aspect) * 0.72;
  col += sigCol * wetReflect(uv, sigX, sigY, 0.024, aspect, t) * 0.45;

  // 6. Ahead traffic: unmistakable twin ruby-red taillights & pulsing brake lights!
  let tailCol = vec3<f32>(1.78, 0.16, 0.18);
  let tailCore = vec3<f32>(1.95, 0.52, 0.28);

  // Foreground car ahead (right-center lane, idling gently in the rain)
  let c1x = 0.61 + sin(t * 0.25) * 0.012;
  let c1y = 0.555 + sin(t * 0.42) * 0.003;
  let brakePulse1 = 0.85 + 0.30 * smoothstep(-0.3, 0.6, sin(t * 0.38 + 0.8));
  let tl1L = bokehLight(uv, vec2<f32>(c1x - 0.048, c1y), 0.034, aspect);
  let tl1R = bokehLight(uv, vec2<f32>(c1x + 0.048, c1y), 0.034, aspect);
  col += (tailCol + tailCore * 0.28) * (tl1L + tl1R) * 0.95 * brakePulse1;
  col += tailCol * (wetReflect(uv, c1x - 0.048, c1y, 0.036, aspect, t) + wetReflect(uv, c1x + 0.048, c1y, 0.036, aspect, t)) * 1.15 * brakePulse1;

  // Mid-distance car ahead (center-right lane)
  let c2x = 0.535 + cos(t * 0.19) * 0.008;
  let c2y = 0.542;
  let tl2L = bokehLight(uv, vec2<f32>(c2x - 0.024, c2y), 0.021, aspect);
  let tl2R = bokehLight(uv, vec2<f32>(c2x + 0.024, c2y), 0.021, aspect);
  col += tailCol * (tl2L + tl2R) * 0.72;
  col += tailCol * wetReflect(uv, c2x, c2y, 0.030, aspect, t) * 0.85;

  // Far-right slower car
  let c3x = 0.74 + sin(t * 0.14 + 2.0) * 0.01;
  let c3y = 0.562;
  let tl3L = bokehLight(uv, vec2<f32>(c3x - 0.036, c3y), 0.028, aspect);
  let tl3R = bokehLight(uv, vec2<f32>(c3x + 0.036, c3y), 0.028, aspect);
  col += tailCol * (tl3L + tl3R) * 0.65;
  col += tailCol * wetReflect(uv, c3x, c3y, 0.034, aspect, t) * 0.8;

  // 7. Oncoming headlights (left lane, softly gliding closer)
  let headCol = select(vec3<f32>(1.65, 1.48, 1.15), vec3<f32>(1.32, 1.56, 1.82), isCold);
  let hPhase = fract(t * 0.045 + 0.35);
  let hPersp = pow(hPhase, 1.65);
  let hx = mix(0.45, 0.24, hPersp);
  let hy = mix(0.536, 0.578, hPersp);
  let hSep = mix(0.014, 0.056, hPersp);
  let hRad = mix(0.014, 0.044, hPersp);
  let hFade = smoothstep(0.0, 0.16, hPhase) * smoothstep(1.0, 0.84, hPhase);
  let hlL = bokehLight(uv, vec2<f32>(hx - hSep, hy), hRad, aspect);
  let hlR = bokehLight(uv, vec2<f32>(hx + hSep, hy), hRad, aspect);
  col += headCol * (hlL + hlR) * 0.85 * hFade;
  col += headCol * (wetReflect(uv, hx - hSep, hy, hRad, aspect, t) + wetReflect(uv, hx + hSep, hy, hRad, aspect, t)) * 0.95 * hFade;

  // Second distant steady oncoming pair on left
  let hx2 = 0.385;
  let hy2 = 0.545;
  let hl2 = bokehLight(uv, vec2<f32>(hx2 - 0.022, hy2), 0.022, aspect) + bokehLight(uv, vec2<f32>(hx2 + 0.022, hy2), 0.022, aspect);
  col += headCol * hl2 * 0.55;
  col += headCol * wetReflect(uv, hx2, hy2, 0.028, aspect, t) * 0.65;

  // Subtle ambient warm/cool street haze along horizon
  let horBand = exp(-pow((uv.y - horizon) / 0.12, 2.0));
  col += skyHor * horBand * 0.22;

  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}
`;

// Pass 2 & 3: Separable wide Gaussian blur for dreamy frosted cold-glass bokeh
const BLUR_WGSL = /* wgsl */ `
${FULLSCREEN_VERT_WGSL}

struct BlurParams {
  dir: vec2<f32>, // (1/w, 0) or (0, 1/h) scaled by blur stride
  _pad: vec2<f32>,
};

@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var linSamp: sampler;
@group(0) @binding(2) var<uniform> params: BlurParams;

@fragment
fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  // 13-tap Gaussian weights (sigma ~ 4.0)
  var weights = array<f32, 7>(
    0.13298,
    0.12579,
    0.10648,
    0.08066,
    0.05467,
    0.03316,
    0.01799
  );
  var sum = textureSample(srcTex, linSamp, inp.uv).rgb * weights[0];
  var wSum = weights[0];
  for (var i: i32 = 1; i < 7; i = i + 1) {
    let off = params.dir * (f32(i) * 3.25);
    let w = weights[i];
    sum += textureSample(srcTex, linSamp, clamp(inp.uv + off, vec2<f32>(0.002), vec2<f32>(0.998))).rgb * w;
    sum += textureSample(srcTex, linSamp, clamp(inp.uv - off, vec2<f32>(0.002), vec2<f32>(0.998))).rgb * w;
    wSum += 2.0 * w;
  }
  return vec4<f32>(sum / wSum, 1.0);
}
`;

// Pass 4A: Glass condensation decay + physical curved windshield wiper sweep
const GLASS_DECAY_WGSL = /* wgsl */ `
${FULLSCREEN_VERT_WGSL}

struct GlassParams {
  dt: f32,
  aspect: f32,
  refogRate: f32,
  wiperActive: f32,
  wiperPrevAngle: f32,
  wiperCurrAngle: f32,
  wiperRadius: f32,
  clearAll: f32,
};

@group(0) @binding(0) var prevGlass: texture_2d<f32>;
@group(0) @binding(1) var linSamp: sampler;
@group(0) @binding(2) var<uniform> params: GlassParams;

@fragment
fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let prev = textureSample(prevGlass, linSamp, inp.uv);
  if (params.clearAll > 0.5) {
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }

  // Edges of a cold car window re-fog faster than the warm defrosted center
  let centered = (inp.uv - vec2<f32>(0.5, 0.56)) * vec2<f32>(1.15, 1.0);
  let edgeFactor = clamp(length(centered) * 1.45, 0.25, 1.45);
  let clearDecay = exp(-params.dt * params.refogRate * edgeFactor);
  let wetDecay = exp(-params.dt * params.refogRate * 2.1);

  var clearness = prev.r * clearDecay;
  var wetness = prev.g * wetDecay;

  // Windshield wiper sweep arc pivoted below bottom-center of the window
  if (params.wiperActive > 0.5) {
    let pivot = vec2<f32>(0.5, 1.18);
    let dp = (inp.uv - pivot) * vec2<f32>(params.aspect, 1.0);
    let dist = length(dp);
    // Angle 0 is straight up; negative left, positive right
    let ang = atan2(dp.x, -dp.y);
    let aMin = min(params.wiperPrevAngle, params.wiperCurrAngle) - 0.04;
    let aMax = max(params.wiperPrevAngle, params.wiperCurrAngle) + 0.04;
    if (dist > 0.24 && dist < params.wiperRadius && ang >= aMin && ang <= aMax) {
      let edgeSoft = smoothstep(0.24, 0.27, dist) * smoothstep(params.wiperRadius, params.wiperRadius - 0.03, dist);
      clearness = max(clearness, 0.96 * edgeSoft);
      wetness = max(wetness, 0.65 * edgeSoft);
    }
  }

  return vec4<f32>(clamp(clearness, 0.0, 1.0), clamp(wetness, 0.0, 1.0), prev.b * 0.96, 1.0);
}
`;

// Pass 4B: Instanced cleared-track capsules stamped onto glassTex with blend: max
const CAPSULE_WGSL = /* wgsl */ `
struct CapsuleUniforms {
  aspect: f32,
  _p0: f32,
  _p1: f32,
  _p2: f32,
};

struct CapsuleInst {
  a: vec2<f32>,
  b: vec2<f32>,
  radius: f32,
  clearStrength: f32,
  wetStrength: f32,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> u: CapsuleUniforms;
@group(0) @binding(1) var<storage, read> capsules: array<CapsuleInst>;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) a: vec2<f32>,
  @location(2) b: vec2<f32>,
  @location(3) radius: f32,
  @location(4) clearS: f32,
  @location(5) wetS: f32,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> VSOut {
  let c = capsules[iid];
  let pad = c.radius * 1.85 + 0.004;
  let minP = min(c.a, c.b) - vec2<f32>(pad / max(u.aspect, 0.5), pad);
  let maxP = max(c.a, c.b) + vec2<f32>(pad / max(u.aspect, 0.5), pad);

  var corners = array<vec2<f32>, 6>(
    vec2<f32>(0.0, 0.0),
    vec2<f32>(1.0, 0.0),
    vec2<f32>(0.0, 1.0),
    vec2<f32>(0.0, 1.0),
    vec2<f32>(1.0, 0.0),
    vec2<f32>(1.0, 1.0),
  );
  let k = corners[vid];
  let uv = mix(minP, maxP, k);

  var out: VSOut;
  out.pos = vec4<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  out.uv = uv;
  out.a = c.a;
  out.b = c.b;
  out.radius = c.radius;
  out.clearS = c.clearStrength;
  out.wetS = c.wetStrength;
  return out;
}

@fragment
fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let scale = vec2<f32>(u.aspect, 1.0);
  let pa = (inp.uv - inp.a) * scale;
  let ba = (inp.b - inp.a) * scale;
  let denom = max(dot(ba, ba), 1e-8);
  let h = clamp(dot(pa, ba) / denom, 0.0, 1.0);
  let dist = length(pa - ba * h);

  let core = smoothstep(inp.radius * 1.45, inp.radius * 0.42, dist);
  let rim = smoothstep(inp.radius * 1.7, inp.radius * 0.8, dist) * (1.0 - core);
  return vec4<f32>(core * inp.clearS, core * inp.wetS, rim * 0.7, 1.0);
}
`;

// Pass 5: Instanced metaball teardrop height & normal map (additive blend into rgba16float)
const DROP_SPLAT_WGSL = /* wgsl */ `
struct DropUniforms {
  aspect: f32,
  _p0: f32,
  _p1: f32,
  _p2: f32,
};

struct DropInst {
  pos: vec2<f32>,
  radii: vec2<f32>, // rx (horizontal in aspect-corrected space), ry (vertical)
  stretch: f32,     // 0 = round resting bead, >0 = elongated sliding teardrop
  tintR: f32,
  tintG: f32,
  tintB: f32,
};

@group(0) @binding(0) var<uniform> u: DropUniforms;
@group(0) @binding(1) var<storage, read> drops: array<DropInst>;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) local: vec2<f32>, // [-1.25 .. 1.25]
  @location(1) stretch: f32,
  @location(2) tint: vec3<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> VSOut {
  let d = drops[iid];
  var quad = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0),
    vec2<f32>(-1.0,  1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>( 1.0,  1.0),
  );
  let q = quad[vid] * 1.25;
  // Convert aspect-normalized drop radius to UV offset
  let uv = d.pos + vec2<f32>((q.x * d.radii.x) / max(u.aspect, 0.5), q.y * d.radii.y);

  var out: VSOut;
  out.pos = vec4<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  out.local = q;
  out.stretch = d.stretch;
  out.tint = vec3<f32>(d.tintR, d.tintG, d.tintB);
  return out;
}

@fragment
fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  // Teardrop deformation: slightly narrower upper tail (local.y < 0), plumper heavy bottom bulb (local.y > 0)
  let s = inp.stretch;
  var p = inp.local;
  // Gravity sag even on resting beads, stronger teardrop taper when sliding
  let taper = 1.0 - (0.14 + s * 0.36) * clamp(-p.y, -0.5, 1.0);
  p.x = p.x / max(taper, 0.45);
  // Shift dome apex slightly downward toward the heavy bottom lobe
  p.y = p.y - (0.08 + s * 0.14);

  let r2 = dot(p, p);
  if (r2 >= 1.0) {
    discard;
  }

  // Smooth hemispherical water dome with crisp surface-tension contact angle
  let dome = pow(1.0 - r2, 1.15);
  // Exact analytical gradient of dome -> surface normal slope
  let slope = -p * (1.28 * pow(max(1.0 - r2, 0.001), 0.38));

  // Encode subtle tint warmth/coolness in alpha channel as signed scalar + intensity
  let tintHue = clamp((inp.tint.r - inp.tint.b) * 0.5 + 0.5, 0.0, 1.0);
  return vec4<f32>(slope.x * dome, slope.y * dome, dome, tintHue * dome);
}
`;

// Pass 6: Final Full-Res Car Window Composite (cold fog + micro-mist + optical refracting drops + wiper)
const COMPOSITE_WGSL = /* wgsl */ `
${FULLSCREEN_VERT_WGSL}

struct CompositeParams {
  time: f32,
  aspect: f32,
  mood: f32,        // 0=city, 1=tokyo, 2=cold
  wiperActive: f32,
  wiperAngle: f32,
  wiperRadius: f32,
  fogBase: f32,
  _pad: f32,
};

@group(0) @binding(0) var citySharpTex: texture_2d<f32>;
@group(0) @binding(1) var cityBlurTex: texture_2d<f32>;
@group(0) @binding(2) var glassTex: texture_2d<f32>;
@group(0) @binding(3) var dropMapTex: texture_2d<f32>;
@group(0) @binding(4) var linSamp: sampler;
@group(0) @binding(5) var<uniform> params: CompositeParams;

fn hash21(p: vec2<f32>) -> f32 {
  let p3 = fract(vec3<f32>(p.xyx) * 0.1031);
  let d = dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z + d);
}

fn hash22(p: vec2<f32>) -> vec2<f32> {
  let p3 = fract(vec3<f32>(p.xyx) * vec3<f32>(0.1031, 0.1030, 0.0973));
  let d = dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy + d);
}

fn noise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Fine procedural cold condensation micro-droplets on the unfrosted/foggy glass
fn microMistLayer(uv: vec2<f32>, aspect: f32, scale: f32) -> vec3<f32> {
  let g = uv * vec2<f32>(aspect * scale, scale);
  let cell = floor(g);
  let f = fract(g) - 0.5;
  let rnd = hash22(cell);
  // Sparse tiny beads (only ~55% of cells have a visible micro-bead)
  if (rnd.x < 0.42) {
    return vec3<f32>(0.0);
  }
  let center = (rnd - 0.5) * 0.58;
  let d = f - center;
  let rad = 0.14 + 0.14 * fract(rnd.y * 13.7);
  let r2 = dot(d, d) / (rad * rad);
  if (r2 >= 1.0) {
    return vec3<f32>(0.0);
  }
  let h = sqrt(1.0 - r2);
  let n = d / rad;
  return vec3<f32>(n.x * h, n.y * h, h);
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_main(inp: VSOut) -> @location(0) vec4<f32> {
  let uv = inp.uv;
  let aspect = params.aspect;
  let isTokyo = params.mood > 0.5 && params.mood < 1.5;
  let isCold = params.mood >= 1.5;

  // Sample condensation/wet-trail map & live droplet normal/height map
  let glass = textureSample(glassTex, linSamp, uv);
  let clearness = glass.r;
  let wetness = glass.g;
  let trackRim = glass.b;

  let dropRaw = textureSample(dropMapTex, linSamp, uv);
  let dropH = dropRaw.b;
  let dropMask = smoothstep(0.06, 0.20, dropH);

  // Sample slightly above current pixel to cast a realistic micro contact shadow beneath each drop
  let dropAbove = textureSample(dropMapTex, linSamp, clamp(uv - vec2<f32>(0.0, 0.0042), vec2<f32>(0.0), vec2<f32>(1.0))).b;
  let contactShadow = smoothstep(0.10, 0.36, dropAbove) * (1.0 - dropMask) * 0.32;

  // Cold condensation profile: thicker near the chill outer frame, subtle cloudy breath variation
  let cUv = (uv - vec2<f32>(0.5, 0.54)) * vec2<f32>(1.15, 1.05);
  let edgeChill = smoothstep(0.18, 0.92, length(cUv));
  let mistCloud = noise2(uv * vec2<f32>(6.0 * aspect, 6.0)) * 0.55 + noise2(uv * vec2<f32>(16.0 * aspect, 16.0)) * 0.45;
  let baseFog = clamp(params.fogBase * (0.58 + 0.48 * edgeChill) * (0.78 + 0.34 * mistCloud), 0.0, 0.96);
  let fog = clamp(baseFog * (1.0 - clearness * 0.95), 0.0, 0.96);

  // Fine static cold micro-mist beads only on fogged glass outside main drops
  let mistA = microMistLayer(uv, aspect, 46.0);
  let mistB = microMistLayer(uv + vec2<f32>(0.37, 0.19), aspect, 86.0);
  let mistH = max(mistA.z * 0.72, mistB.z * 0.52) * fog * (1.0 - dropMask);
  let mistN = (mistA.xy * 0.72 + mistB.xy * 0.52) * fog;

  // Sample blurred (through cold condensation) vs sharp-bokeh (through cleared wet track) city street
  let mistRefract = uv - mistN * 0.018;
  let cityBlur = textureSample(cityBlurTex, linSamp, clamp(uv + mistN * 0.008, vec2<f32>(0.002), vec2<f32>(0.998))).rgb;
  let citySharp = textureSample(citySharpTex, linSamp, clamp(mistRefract, vec2<f32>(0.002), vec2<f32>(0.998))).rgb;

  // Base window view: cleared tracks reveal crisp bokeh; cold fogged glass diffuses it softly
  var glassCol = mix(citySharp * 1.06, cityBlur, smoothstep(0.05, 0.72, fog));

  // Cold frosted condensation veil (cool bluish-slate air mist scattered on chilly glass)
  var frostTint = vec3<f32>(0.052, 0.078, 0.118);
  if (isTokyo) {
    frostTint = vec3<f32>(0.062, 0.048, 0.105);
  } else if (isCold) {
    frostTint = vec3<f32>(0.095, 0.142, 0.195);
  }
  let frostGrain = (noise2(uv * vec2<f32>(120.0 * aspect, 120.0)) - 0.5) * 0.032;
  // Cold fog scatters nearby ambient street light gently across the mist
  let fogScatter = (frostTint + cityBlur * 0.28) * fog * (0.68 + frostGrain);
  glassCol = mix(glassCol, glassCol * 0.80 + fogScatter, fog * 0.74);

  // Subtle glistening micro-mist specular dots in the cold condensation
  let microSpec = pow(max(0.0, dot(normalize(vec3<f32>(mistN.x, mistN.y, 0.55)), normalize(vec3<f32>(-0.35, -0.65, 0.68)))), 12.0);
  glassCol += (vec3<f32>(0.68, 0.82, 0.98) + cityBlur * 1.25) * microSpec * mistH * 0.42;

  // Glossy wet cleared-trail meniscus edge (crisp bright rim where clear track meets frosted mist)
  glassCol += (citySharp * 0.34 + vec3<f32>(0.16, 0.22, 0.30)) * trackRim * fog * 0.38;
  glassCol += citySharp * wetness * 0.06;

  // Apply subtle contact shadow under water drops onto the foggy glass
  glassCol *= (1.0 - contactShadow);

  // Optical convex-lens refraction INSIDE every live raindrop on the glass!
  if (dropMask > 0.001) {
    let safeH = max(dropH, 0.08);
    let n2 = clamp(dropRaw.rg / safeH, vec2<f32>(-0.98), vec2<f32>(0.98));
    let nz = sqrt(max(0.08, 1.0 - dot(n2, n2)));
    let N = normalize(vec3<f32>(n2.x, n2.y, nz));

    // Inverted magnification of the bright city street through the convex water bead
    // Plus subtle chromatic dispersion (R/G/B slightly separated by water refractive index)
    let refractStrength = 0.092;
    let disp = 0.0038;
    let uvR = clamp(uv - N.xy * (refractStrength + disp), vec2<f32>(0.003), vec2<f32>(0.997));
    let uvG = clamp(uv - N.xy * refractStrength, vec2<f32>(0.003), vec2<f32>(0.997));
    let uvB = clamp(uv - N.xy * (refractStrength - disp), vec2<f32>(0.003), vec2<f32>(0.997));

    var dropRefract = vec3<f32>(
      textureSampleLevel(citySharpTex, linSamp, uvR, 0.0).r,
      textureSampleLevel(citySharpTex, linSamp, uvG, 0.0).g,
      textureSampleLevel(citySharpTex, linSamp, uvB, 0.0).b,
    );
    // Boost clarity & sparkle slightly inside the clear liquid lens
    dropRefract *= 1.18;

    // Fresnel rim (grazing angles reflect dark night sky / crisp rim edge)
    let viewCos = clamp(N.z, 0.0, 1.0);
    let fresnel = 0.04 + 0.96 * pow(1.0 - viewCos, 3.6);
    let rimDark = smoothstep(0.06, 0.26, dropH) * (1.0 - smoothstep(0.24, 0.52, dropH));

    // Overhead streetlamp specular highlight (upper-left dome)
    let L1 = normalize(vec3<f32>(-0.42, -0.68, 0.60));
    let L2 = normalize(vec3<f32>( 0.48, -0.52, 0.70));
    let H1 = normalize(L1 + vec3<f32>(0.0, 0.0, 1.0));
    let H2 = normalize(L2 + vec3<f32>(0.0, 0.0, 1.0));
    let spec1 = pow(max(0.0, dot(N, H1)), 96.0);
    let spec2 = pow(max(0.0, dot(N, H2)), 42.0);

    // Classic bottom-belly internal caustic crescent (light refracting out the lower meniscus!)
    let lowerBelly = smoothstep(0.10, 0.72, N.y) * smoothstep(0.95, 0.25, N.z);
    let tintWarmth = clamp(dropRaw.a / safeH, 0.0, 1.0);
    let subtleTint = mix(vec3<f32>(0.52, 0.88, 1.12), vec3<f32>(1.18, 0.82, 0.42), tintWarmth);

    var dropCol = dropRefract * (1.0 - rimDark * 0.28);
    // Subtle dark meniscus outline so tiny beads pop sharply against bright bokeh
    dropCol *= (1.0 - fresnel * 0.34);
    // Crisp streetlamp specular glints
    dropCol += vec3<f32>(1.35, 1.28, 1.18) * spec1 * 0.95;
    dropCol += (vec3<f32>(0.85, 0.95, 1.15) + cityBlur * 0.6) * spec2 * 0.26;
    // Lower internal caustic crescent tinted gently by city light + subtle event tint
    dropCol += (dropRefract * 0.55 + subtleTint * 0.28) * lowerBelly * 0.58;
    // Grazing sky Fresnel highlight
    dropCol += (cityBlur * 0.45 + vec3<f32>(0.18, 0.24, 0.34)) * fresnel * 0.45;

    glassCol = mix(glassCol, dropCol, dropMask);
  }

  // Physical curved windshield wiper blade silhouette while actively sweeping
  if (params.wiperActive > 0.5) {
    let pivot = vec2<f32>(0.5, 1.18);
    let dp = (uv - pivot) * vec2<f32>(aspect, 1.0);
    let dist = length(dp);
    let ang = atan2(dp.x, -dp.y);
    let dAng = abs(ang - params.wiperAngle);
    let bladeW = 0.0085 / max(dist, 0.25);
    if (dist > 0.22 && dist < params.wiperRadius) {
      let blade = smoothstep(bladeW * 1.45, bladeW * 0.45, dAng);
      let bladeEdge = smoothstep(bladeW * 2.8, bladeW * 1.1, dAng) * (1.0 - blade);
      glassCol = mix(glassCol, vec3<f32>(0.012, 0.015, 0.022), blade * 0.94);
      glassCol += vec3<f32>(0.25, 0.32, 0.42) * bladeEdge * 0.42;
    }
  }

  // Subtle car-window interior gasket vignette around extreme edges
  let vCoord = (uv - 0.5) * 2.0;
  let frameVig = 1.0 - 0.34 * smoothstep(0.68, 1.38, length(vCoord * vec2<f32>(0.92, 1.02)));
  glassCol *= frameVig;

  // Filmic tone mapping + tiny anti-banding dither
  var mapped = aces(glassCol * 1.12);
  let dither = (hash21(inp.pos.xy + fract(params.time)) - 0.5) / 255.0;
  mapped = clamp(mapped + dither, vec3<f32>(0.0), vec3<f32>(1.0));

  return vec4<f32>(mapped, 1.0);
}
`;

interface InternalDrop {
  active: boolean;
  isTrail: boolean;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  r: number;
  wobblePhase: number;
  shedDist: number;
  age: number;
  tintR: number;
  tintG: number;
  tintB: number;
}

export class RainWebGpuEngine {
  private device: GPUDevice;
  private ctx: GPUCanvasContext;
  private format: GPUTextureFormat;

  private linSampler: GPUSampler;

  private citySharpTex: GPUTexture;
  private cityBlurTempTex: GPUTexture;
  private cityBlurTex: GPUTexture;
  private glassTexA: GPUTexture;
  private glassTexB: GPUTexture;
  private dropMapTex: GPUTexture;

  private cityPipe: GPURenderPipeline;
  private blurPipe: GPURenderPipeline;
  private glassDecayPipe: GPURenderPipeline;
  private capsulePipe: GPURenderPipeline;
  private dropSplatPipe: GPURenderPipeline;
  private compositePipe: GPURenderPipeline;

  private cityUniBuf: GPUBuffer;
  private blurHUniBuf: GPUBuffer;
  private blurVUniBuf: GPUBuffer;
  private glassUniBuf: GPUBuffer;
  private capsuleUniBuf: GPUBuffer;
  private capsuleInstBuf: GPUBuffer;
  private dropUniBuf: GPUBuffer;
  private dropInstBuf: GPUBuffer;
  private compositeUniBuf: GPUBuffer;

  private cityBG: GPUBindGroup;
  private blurHBG: GPUBindGroup;
  private blurVBG: GPUBindGroup;
  private glassDecayBG_A2B: GPUBindGroup;
  private glassDecayBG_B2A: GPUBindGroup;
  private capsuleBG: GPUBindGroup;
  private dropSplatBG: GPUBindGroup;
  private compositeBG_A: GPUBindGroup;
  private compositeBG_B: GPUBindGroup;

  private cityUniF32 = new Float32Array(4);
  private glassUniF32 = new Float32Array(8);
  private capsuleUniF32 = new Float32Array(4);
  private dropUniF32 = new Float32Array(4);
  private compositeUniF32 = new Float32Array(8);

  private dropPackF32 = new Float32Array(MAX_TOTAL_DROPS * DROP_FLOATS);
  private capsulePackF32 = new Float32Array(MAX_CAPSULES * CAPSULE_FLOATS);

  private glassPing = 0; // 0: read A write B; 1: read B write A
  private options: RainEngineOptions;
  private width = 1;
  private height = 1;
  private aspect = 1.6;

  private startMs = 0;
  private lastMs = 0;
  private simTime = 0;

  private pending: RainDrop[] = [];
  private fingerWipes: Array<{ ax: number; ay: number; bx: number; by: number; r: number }> = [];
  private drops: InternalDrop[] = [];
  private nextTrailSlot = MAX_ACTIVE_DROPS;

  // Physical curved windshield wiper state
  private wiperActive = false;
  private wiperPhase = 0; // 0..1 forward sweep, 1..2 return sweep
  private wiperAngle = -1.08;
  private wiperPrevAngle = -1.08;
  private clearAllNextFrame = false;

  private destroyed = false;

  private constructor(
    device: GPUDevice,
    ctx: GPUCanvasContext,
    format: GPUTextureFormat,
    options: RainEngineOptions,
  ) {
    this.device = device;
    this.ctx = ctx;
    this.format = format;
    this.options = { ...options };

    for (let i = 0; i < MAX_TOTAL_DROPS; i++) {
      this.drops.push({
        active: false,
        isTrail: i >= MAX_ACTIVE_DROPS,
        x: 0.5,
        y: 0.5,
        prevX: 0.5,
        prevY: 0.5,
        vx: 0,
        vy: 0,
        r: 0.003,
        wobblePhase: Math.random() * Math.PI * 2,
        shedDist: 0,
        age: 0,
        tintR: 0.5,
        tintG: 0.8,
        tintB: 1.0,
      });
    }

    this.linSampler = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
    });

    const mkTex = (w: number, h: number, texFormat: GPUTextureFormat) =>
      device.createTexture({
        size: [w, h],
        format: texFormat,
        usage: GPU_TEX_RENDER_ATTACHMENT | GPU_TEX_TEXTURE_BINDING,
      });

    this.citySharpTex = mkTex(CITY_W, CITY_H, "rgba16float");
    this.cityBlurTempTex = mkTex(BLUR_W, BLUR_H, "rgba16float");
    this.cityBlurTex = mkTex(BLUR_W, BLUR_H, "rgba16float");
    this.glassTexA = mkTex(GLASS_W, GLASS_H, "rgba8unorm");
    this.glassTexB = mkTex(GLASS_W, GLASS_H, "rgba8unorm");
    this.dropMapTex = mkTex(DROP_MAP_W, DROP_MAP_H, "rgba16float");

    const mkUni = (bytes: number) =>
      device.createBuffer({
        size: bytes,
        usage: GPU_BUF_UNIFORM | GPU_BUF_COPY_DST,
      });

    this.cityUniBuf = mkUni(16);
    this.blurHUniBuf = mkUni(16);
    this.blurVUniBuf = mkUni(16);
    this.glassUniBuf = mkUni(32);
    this.capsuleUniBuf = mkUni(16);
    this.dropUniBuf = mkUni(16);
    this.compositeUniBuf = mkUni(32);

    device.queue.writeBuffer(this.blurHUniBuf, 0, new Float32Array([1 / BLUR_W, 0, 0, 0]));
    device.queue.writeBuffer(this.blurVUniBuf, 0, new Float32Array([0, 1 / BLUR_H, 0, 0]));

    this.capsuleInstBuf = device.createBuffer({
      size: MAX_CAPSULES * CAPSULE_FLOATS * 4,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });
    this.dropInstBuf = device.createBuffer({
      size: MAX_TOTAL_DROPS * DROP_FLOATS * 4,
      usage: GPU_BUF_STORAGE | GPU_BUF_COPY_DST,
    });

    const cityMod = device.createShaderModule({ code: CITY_STREET_WGSL });
    const blurMod = device.createShaderModule({ code: BLUR_WGSL });
    const glassMod = device.createShaderModule({ code: GLASS_DECAY_WGSL });
    const capsuleMod = device.createShaderModule({ code: CAPSULE_WGSL });
    const dropMod = device.createShaderModule({ code: DROP_SPLAT_WGSL });
    const compMod = device.createShaderModule({ code: COMPOSITE_WGSL });

    this.cityPipe = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: cityMod, entryPoint: "vs_main" },
      fragment: {
        module: cityMod,
        entryPoint: "fs_main",
        targets: [{ format: "rgba16float" }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.blurPipe = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: blurMod, entryPoint: "vs_main" },
      fragment: {
        module: blurMod,
        entryPoint: "fs_main",
        targets: [{ format: "rgba16float" }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.glassDecayPipe = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: glassMod, entryPoint: "vs_main" },
      fragment: {
        module: glassMod,
        entryPoint: "fs_main",
        targets: [{ format: "rgba8unorm" }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.capsulePipe = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: capsuleMod, entryPoint: "vs_main" },
      fragment: {
        module: capsuleMod,
        entryPoint: "fs_main",
        targets: [
          {
            format: "rgba8unorm",
            blend: {
              color: { operation: "max", srcFactor: "one", dstFactor: "one" },
              alpha: { operation: "max", srcFactor: "one", dstFactor: "one" },
            },
          },
        ],
      },
      primitive: { topology: "triangle-list" },
    });

    this.dropSplatPipe = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: dropMod, entryPoint: "vs_main" },
      fragment: {
        module: dropMod,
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

    this.compositePipe = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: compMod, entryPoint: "vs_main" },
      fragment: {
        module: compMod,
        entryPoint: "fs_main",
        targets: [{ format }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.cityBG = device.createBindGroup({
      layout: this.cityPipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.cityUniBuf } }],
    });

    this.blurHBG = device.createBindGroup({
      layout: this.blurPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.citySharpTex.createView() },
        { binding: 1, resource: this.linSampler },
        { binding: 2, resource: { buffer: this.blurHUniBuf } },
      ],
    });

    this.blurVBG = device.createBindGroup({
      layout: this.blurPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.cityBlurTempTex.createView() },
        { binding: 1, resource: this.linSampler },
        { binding: 2, resource: { buffer: this.blurVUniBuf } },
      ],
    });

    this.glassDecayBG_A2B = device.createBindGroup({
      layout: this.glassDecayPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.glassTexA.createView() },
        { binding: 1, resource: this.linSampler },
        { binding: 2, resource: { buffer: this.glassUniBuf } },
      ],
    });

    this.glassDecayBG_B2A = device.createBindGroup({
      layout: this.glassDecayPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.glassTexB.createView() },
        { binding: 1, resource: this.linSampler },
        { binding: 2, resource: { buffer: this.glassUniBuf } },
      ],
    });

    this.capsuleBG = device.createBindGroup({
      layout: this.capsulePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.capsuleUniBuf } },
        { binding: 1, resource: { buffer: this.capsuleInstBuf } },
      ],
    });

    this.dropSplatBG = device.createBindGroup({
      layout: this.dropSplatPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.dropUniBuf } },
        { binding: 1, resource: { buffer: this.dropInstBuf } },
      ],
    });

    this.compositeBG_A = device.createBindGroup({
      layout: this.compositePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.citySharpTex.createView() },
        { binding: 1, resource: this.cityBlurTex.createView() },
        { binding: 2, resource: this.glassTexA.createView() },
        { binding: 3, resource: this.dropMapTex.createView() },
        { binding: 4, resource: this.linSampler },
        { binding: 5, resource: { buffer: this.compositeUniBuf } },
      ],
    });

    this.compositeBG_B = device.createBindGroup({
      layout: this.compositePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.citySharpTex.createView() },
        { binding: 1, resource: this.cityBlurTex.createView() },
        { binding: 2, resource: this.glassTexB.createView() },
        { binding: 3, resource: this.dropMapTex.createView() },
        { binding: 4, resource: this.linSampler },
        { binding: 5, resource: { buffer: this.compositeUniBuf } },
      ],
    });
  }

  static async create(
    canvas: HTMLCanvasElement,
    options: RainEngineOptions,
  ): Promise<RainWebGpuEngine | null> {
    if (typeof navigator === "undefined" || !navigator.gpu) return null;
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter || (adapter as GPUAdapter & { isFallbackAdapter?: boolean }).isFallbackAdapter) {
      return null;
    }
    const device = await adapter.requestDevice();
    const ctx = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
    if (!ctx) {
      device.destroy();
      return null;
    }
    const format = navigator.gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: "opaque" });
    return new RainWebGpuEngine(device, ctx, format, options);
  }

  setOptions(next: Partial<RainEngineOptions>): void {
    this.options = { ...this.options, ...next };
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    if (this.destroyed) return;
    const clampedDpr = Math.min(Math.max(dpr || 1, 1), 2);
    const w = Math.max(1, Math.round(cssWidth * clampedDpr));
    const h = Math.max(1, Math.round(cssHeight * clampedDpr));
    this.width = w;
    this.height = h;
    this.aspect = w / Math.max(1, h);
    const canvas = this.ctx.canvas as HTMLCanvasElement;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      this.ctx.configure({ device: this.device, format: this.format, alphaMode: "opaque" });
    }
  }

  cssToWindowUv(cssX: number, cssY: number): [number, number] {
    const canvas = this.ctx.canvas as HTMLCanvasElement;
    const w = Math.max(1, canvas.clientWidth || this.width);
    const h = Math.max(1, canvas.clientHeight || this.height);
    return [
      Math.max(0.01, Math.min(0.99, cssX / w)),
      Math.max(0.01, Math.min(0.99, cssY / h)),
    ];
  }

  enqueueDrop(drop: RainDrop): void {
    if (this.destroyed) return;
    if (this.pending.length >= PENDING_QUEUE_CAP) {
      this.pending.shift();
    }
    this.pending.push(drop);
  }

  /** Finger wipe across the cold fogged window: clears condensation and nudges nearby drops. */
  wipeSegment(ax: number, ay: number, bx: number, by: number, radius = 0.026): void {
    if (this.destroyed) return;
    this.fingerWipes.push({ ax, ay, bx, by, r: radius });
    // Push beads gently out of the wiped path
    const dx = bx - ax;
    const dy = by - ay;
    for (let i = 0; i < MAX_TOTAL_DROPS; i++) {
      const d = this.drops[i];
      if (!d.active) continue;
      const dist = Math.hypot((d.x - bx) * this.aspect, d.y - by);
      if (dist < radius * 1.45) {
        if (d.isTrail) {
          d.active = false;
        } else {
          d.vx += dx * 0.45;
          d.vy += Math.max(0.02, dy * 0.55 + 0.04);
        }
      }
    }
  }

  /** Trigger a physical curved windshield wiper sweep across the foggy glass. */
  triggerWiper(): void {
    if (this.destroyed) return;
    this.wiperActive = true;
    this.wiperPhase = 0;
    this.wiperAngle = -1.10;
    this.wiperPrevAngle = -1.10;
  }

  /** Reset glass to calm cold mist with no beads. */
  clearGlass(): void {
    for (let i = 0; i < MAX_TOTAL_DROPS; i++) {
      this.drops[i].active = false;
    }
    this.pending.length = 0;
    this.fingerWipes.length = 0;
    this.clearAllNextFrame = true;
  }

  private spawnOrCoalesce(drop: RainDrop): void {
    const x = Math.max(0.02, Math.min(0.98, drop.u));
    const y = Math.max(0.02, Math.min(0.96, drop.v));
    const incomingR = Math.max(0.0020, Math.min(0.0082, drop.radius));

    // Count active main drops so under noisy relay bursts we favor coalescing into existing beads
    let activeCount = 0;
    let mergeIdx = -1;
    let bestDist = Infinity;

    for (let i = 0; i < MAX_ACTIVE_DROPS; i++) {
      const d = this.drops[i];
      if (!d.active) continue;
      activeCount++;
      const dist = Math.hypot((d.x - x) * this.aspect, d.y - y);
      const mergeReach = (d.r + incomingR) * 2.1 + 0.012;
      if (dist < mergeReach && dist < bestDist) {
        bestDist = dist;
        mergeIdx = i;
      }
    }

    // If relay is firing hard (>240 beads already on pane), merge into nearest bead within a wider cell
    if (mergeIdx < 0 && activeCount > 240) {
      let nearest = -1;
      let nearestD = 0.075;
      for (let i = 0; i < MAX_ACTIVE_DROPS; i++) {
        const d = this.drops[i];
        if (!d.active) continue;
        const dist = Math.hypot((d.x - x) * this.aspect, d.y - y);
        if (dist < nearestD) {
          nearestD = dist;
          nearest = i;
        }
      }
      mergeIdx = nearest;
    }

    if (mergeIdx >= 0) {
      const target = this.drops[mergeIdx];
      // Volume-conserving coalescence capped at realistic max windshield droplet size
      const mergedR = Math.min(0.0112, Math.cbrt(target.r ** 3 + incomingR ** 3 * 0.85));
      target.r = mergedR;
      target.vy += Math.max(0, (mergedR - 0.0052) * 3.2) * drop.strength;
      target.tintR = target.tintR * 0.55 + drop.r * 0.45;
      target.tintG = target.tintG * 0.55 + drop.g * 0.45;
      target.tintB = target.tintB * 0.55 + drop.b * 0.45;
      return;
    }

    // Find a free slot or recycle the oldest pinned tiny bead
    let slot = -1;
    let oldestIdx = 0;
    let oldestAge = -1;
    for (let i = 0; i < MAX_ACTIVE_DROPS; i++) {
      const d = this.drops[i];
      if (!d.active) {
        slot = i;
        break;
      }
      const score = d.age + (d.vy < 0.005 ? 8.0 : 0.0);
      if (score > oldestAge) {
        oldestAge = score;
        oldestIdx = i;
      }
    }
    if (slot < 0) slot = oldestIdx;

    const dst = this.drops[slot];
    dst.active = true;
    dst.isTrail = false;
    dst.x = x;
    dst.y = y;
    dst.prevX = x;
    dst.prevY = y;
    dst.vx = 0;
    dst.vy = incomingR > 0.0056 ? (incomingR - 0.0050) * 6.5 * drop.strength : 0;
    dst.r = incomingR;
    dst.wobblePhase = (x * 41.3 + y * 27.9) * Math.PI;
    dst.shedDist = 0;
    dst.age = 0;
    dst.tintR = drop.r;
    dst.tintG = drop.g;
    dst.tintB = drop.b;
  }

  private spawnTrailBead(x: number, y: number, r: number, tr: number, tg: number, tb: number): void {
    const slot = this.nextTrailSlot;
    this.nextTrailSlot++;
    if (this.nextTrailSlot >= MAX_TOTAL_DROPS) {
      this.nextTrailSlot = MAX_ACTIVE_DROPS;
    }
    const dst = this.drops[slot];
    dst.active = true;
    dst.isTrail = true;
    dst.x = x;
    dst.y = y;
    dst.prevX = x;
    dst.prevY = y;
    dst.vx = 0;
    dst.vy = 0;
    dst.r = r;
    dst.wobblePhase = 0;
    dst.shedDist = 0;
    dst.age = 0;
    dst.tintR = tr;
    dst.tintG = tg;
    dst.tintB = tb;
  }

  private stepPhysics(dt: number): { dropCount: number; capsuleCount: number } {
    // 1. Ingest all queued live Nostr ephemeral raindrops (rate-capped per frame cleanly)
    const batch = Math.min(this.pending.length, 48);
    for (let i = 0; i < batch; i++) {
      this.spawnOrCoalesce(this.pending[i]);
    }
    if (batch > 0) this.pending.splice(0, batch);

    // 2. Step windshield wiper if active
    const wiperRadius = 1.24;
    if (this.wiperActive) {
      this.wiperPrevAngle = this.wiperAngle;
      this.wiperPhase += dt * 1.45;
      if (this.wiperPhase >= 2.0) {
        this.wiperActive = false;
        this.wiperAngle = -1.10;
        this.wiperPrevAngle = -1.10;
      } else {
        const half = this.wiperPhase <= 1.0 ? this.wiperPhase : 2.0 - this.wiperPhase;
        // Smooth ease-in-out arc from -1.10 rad to +1.10 rad
        const eased = half * half * (3.0 - 2.0 * half);
        this.wiperAngle = -1.10 + eased * 2.20;
        const aMin = Math.min(this.wiperPrevAngle, this.wiperAngle) - 0.06;
        const aMax = Math.max(this.wiperPrevAngle, this.wiperAngle) + 0.06;
        for (let i = 0; i < MAX_TOTAL_DROPS; i++) {
          const d = this.drops[i];
          if (!d.active) continue;
          const dx = (d.x - 0.5) * this.aspect;
          const dy = d.y - 1.18;
          const dist = Math.hypot(dx, dy);
          const ang = Math.atan2(dx, -dy);
          if (dist > 0.24 && dist < wiperRadius && ang >= aMin && ang <= aMax) {
            d.active = false;
          }
        }
      }
    }

    // 3. Step stick-slip gravity & meandering motion on active beads
    let capsuleCount = 0;
    const pushCapsule = (ax: number, ay: number, bx: number, by: number, rad: number, cS: number, wS: number) => {
      if (capsuleCount >= MAX_CAPSULES) return;
      const o = capsuleCount * CAPSULE_FLOATS;
      this.capsulePackF32[o] = ax;
      this.capsulePackF32[o + 1] = ay;
      this.capsulePackF32[o + 2] = bx;
      this.capsulePackF32[o + 3] = by;
      this.capsulePackF32[o + 4] = rad;
      this.capsulePackF32[o + 5] = cS;
      this.capsulePackF32[o + 6] = wS;
      this.capsulePackF32[o + 7] = 0;
      capsuleCount++;
    };

    // Finger wipe capsules first
    for (let i = 0; i < this.fingerWipes.length; i++) {
      const f = this.fingerWipes[i];
      pushCapsule(f.ax, f.ay, f.bx, f.by, f.r, 1.0, 0.92);
    }
    this.fingerWipes.length = 0;

    const motionScale = this.options.reducedMotion ? 0.35 : 1.0;

    for (let i = 0; i < MAX_ACTIVE_DROPS; i++) {
      const d = this.drops[i];
      if (!d.active) continue;
      d.age += dt;
      d.prevX = d.x;
      d.prevY = d.y;

      // Critical surface-tension threshold (~0.0048 UV): smaller beads stay pinned glistening on glass
      const excess = d.r - 0.0046;
      if (excess > 0) {
        // Gravity pull accelerates heavier drops smoothly, with organic stick-slip surface drag
        const slipNoise = Math.sin(d.y * 38.0 + d.wobblePhase) * 0.5 + 0.5;
        const grav = Math.pow(excess * 118.0, 1.38) * 0.115 * (0.48 + 0.82 * slipNoise);
        d.vy += grav * dt * motionScale;
        d.vy *= Math.exp(-dt * 2.2);
        d.vy = Math.min(d.vy, 0.30);

        // Very subtle natural zig-zag meander (true gravity verticality: ~4-6 deg wobble max)
        const meander = Math.sin(d.y * 32.0 + d.wobblePhase) * Math.cos(d.x * 24.0 + d.wobblePhase * 0.7);
        d.vx = (d.vx * Math.exp(-dt * 8.0)) + (meander * d.vy * 0.062) / Math.max(this.aspect, 0.5);
      } else {
        d.vx *= Math.exp(-dt * 9.0);
        d.vy *= Math.exp(-dt * 9.0);
      }

      if (d.vy > 0.002 || Math.abs(d.vx) > 0.002) {
        const dx = d.vx * dt;
        const dy = d.vy * dt;
        d.x += dx;
        d.y += dy;

        const stepLen = Math.hypot(dx * this.aspect, dy);
        d.shedDist += stepLen;

        // Carve crisp vertical wet track through cold window condensation
        pushCapsule(d.prevX, d.prevY, d.x, d.y, d.r * 1.12, 0.96, 0.94);

        // Shed tiny pinned micro-beads behind the sliding droplet and gently lose volume
        if (d.shedDist > 0.017 + (d.r * 2.0)) {
          d.shedDist = 0;
          const shedR = Math.max(0.0014, Math.min(0.0025, d.r * 0.28));
          this.spawnTrailBead(
            d.prevX + (Math.random() - 0.5) * 0.0012,
            d.prevY - d.r * 0.55,
            shedR,
            d.tintR,
            d.tintG,
            d.tintB,
          );
          // Gently lose mass so long graceful rivulets can travel partway or all the way down
          d.r = Math.max(0.0044, Math.cbrt(Math.max(1e-9, d.r ** 3 - shedR ** 3 * 0.95)));
        }

        // Sweep & coalesce smaller beads in our path!
        for (let j = 0; j < MAX_TOTAL_DROPS; j++) {
          if (j === i) continue;
          const o = this.drops[j];
          if (!o.active) continue;
          if (!o.isTrail && o.r > d.r) continue;
          const dist = Math.hypot((o.x - d.x) * this.aspect, o.y - d.y);
          if (dist < (d.r + o.r) * 1.05) {
            d.r = Math.min(0.0114, Math.cbrt(d.r ** 3 + o.r ** 3 * 0.92));
            d.vy = Math.min(0.34, d.vy + o.r * 4.5);
            o.active = false;
          }
        }
      }

      // Drop runs off bottom window sill or fades out after long idle age
      if (d.y > 1.04 || d.x < -0.04 || d.x > 1.04 || d.age > 55) {
        d.active = false;
      }
    }

    // Age out old pinned trail micro-beads gradually as cold fog re-condenses
    for (let i = MAX_ACTIVE_DROPS; i < MAX_TOTAL_DROPS; i++) {
      const d = this.drops[i];
      if (!d.active) continue;
      d.age += dt;
      if (d.age > 24) d.active = false;
    }

    // 4. Pack active drops into GPU instance buffer
    let dropCount = 0;
    for (let i = 0; i < MAX_TOTAL_DROPS; i++) {
      const d = this.drops[i];
      if (!d.active) continue;
      const o = dropCount * DROP_FLOATS;
      const stretch = d.isTrail ? 0.0 : Math.min(0.75, d.vy * 3.4);
      const rx = d.r * (1.0 - stretch * 0.14);
      const ry = d.r * (1.08 + stretch * 0.65);
      this.dropPackF32[o] = d.x;
      this.dropPackF32[o + 1] = d.y;
      this.dropPackF32[o + 2] = rx;
      this.dropPackF32[o + 3] = ry;
      this.dropPackF32[o + 4] = stretch;
      this.dropPackF32[o + 5] = d.tintR;
      this.dropPackF32[o + 6] = d.tintG;
      this.dropPackF32[o + 7] = d.tintB;
      dropCount++;
    }

    return { dropCount, capsuleCount };
  }

  renderFrame(nowMs: number): void {
    if (this.destroyed) return;
    if (this.startMs === 0) {
      this.startMs = nowMs;
      this.lastMs = nowMs;
    }
    const rawDt = Math.max(0.001, Math.min(0.05, (nowMs - this.lastMs) * 0.001));
    this.lastMs = nowMs;
    this.simTime += rawDt * (this.options.reducedMotion ? 0.25 : 1.0);

    const { dropCount, capsuleCount } = this.stepPhysics(rawDt);

    const moodIdx = this.options.mood === "tokyo" ? 1 : this.options.mood === "cold" ? 2 : 0;
    const refogRate = this.options.mood === "cold" ? 0.085 : 0.052;
    const fogBase = this.options.mood === "cold" ? 0.90 : this.options.mood === "tokyo" ? 0.72 : 0.78;
    const wiperRadius = 1.24;

    // Upload uniforms
    this.cityUniF32[0] = this.simTime;
    this.cityUniF32[1] = this.aspect;
    this.cityUniF32[2] = moodIdx;
    this.cityUniF32[3] = 0;
    this.device.queue.writeBuffer(this.cityUniBuf, 0, this.cityUniF32);

    this.glassUniF32[0] = rawDt;
    this.glassUniF32[1] = this.aspect;
    this.glassUniF32[2] = refogRate;
    this.glassUniF32[3] = this.wiperActive ? 1 : 0;
    this.glassUniF32[4] = this.wiperPrevAngle;
    this.glassUniF32[5] = this.wiperAngle;
    this.glassUniF32[6] = wiperRadius;
    this.glassUniF32[7] = this.clearAllNextFrame ? 1 : 0;
    this.clearAllNextFrame = false;
    this.device.queue.writeBuffer(this.glassUniBuf, 0, this.glassUniF32);

    this.capsuleUniF32[0] = this.aspect;
    this.device.queue.writeBuffer(this.capsuleUniBuf, 0, this.capsuleUniF32);
    if (capsuleCount > 0) {
      this.device.queue.writeBuffer(
        this.capsuleInstBuf,
        0,
        this.capsulePackF32.subarray(0, capsuleCount * CAPSULE_FLOATS),
      );
    }

    this.dropUniF32[0] = this.aspect;
    this.device.queue.writeBuffer(this.dropUniBuf, 0, this.dropUniF32);
    if (dropCount > 0) {
      this.device.queue.writeBuffer(
        this.dropInstBuf,
        0,
        this.dropPackF32.subarray(0, dropCount * DROP_FLOATS),
      );
    }

    this.compositeUniF32[0] = this.simTime;
    this.compositeUniF32[1] = this.aspect;
    this.compositeUniF32[2] = moodIdx;
    this.compositeUniF32[3] = this.wiperActive ? 1 : 0;
    this.compositeUniF32[4] = this.wiperAngle;
    this.compositeUniF32[5] = wiperRadius;
    this.compositeUniF32[6] = fogBase;
    this.compositeUniF32[7] = 0;
    this.device.queue.writeBuffer(this.compositeUniBuf, 0, this.compositeUniF32);

    const enc = this.device.createCommandEncoder();

    // Pass 1: Animated rainy night city street -> citySharpTex
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [
          {
            view: this.citySharpTex.createView(),
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
          },
        ],
      });
      pass.setPipeline(this.cityPipe);
      pass.setBindGroup(0, this.cityBG);
      pass.draw(3);
      pass.end();
    }

    // Pass 2: Horizontal wide Gaussian blur -> cityBlurTempTex
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [
          {
            view: this.cityBlurTempTex.createView(),
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
          },
        ],
      });
      pass.setPipeline(this.blurPipe);
      pass.setBindGroup(0, this.blurHBG);
      pass.draw(3);
      pass.end();
    }

    // Pass 3: Vertical wide Gaussian blur -> cityBlurTex
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [
          {
            view: this.cityBlurTex.createView(),
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
          },
        ],
      });
      pass.setPipeline(this.blurPipe);
      pass.setBindGroup(0, this.blurVBG);
      pass.draw(3);
      pass.end();
    }

    // Pass 4: Glass condensation refog + wiper + instanced cleared raindrop trails
    const writeB = this.glassPing === 0;
    const dstGlass = writeB ? this.glassTexB : this.glassTexA;
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [
          {
            view: dstGlass.createView(),
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
          },
        ],
      });
      pass.setPipeline(this.glassDecayPipe);
      pass.setBindGroup(0, writeB ? this.glassDecayBG_A2B : this.glassDecayBG_B2A);
      pass.draw(3);

      if (capsuleCount > 0) {
        pass.setPipeline(this.capsulePipe);
        pass.setBindGroup(0, this.capsuleBG);
        pass.draw(6, capsuleCount);
      }
      pass.end();
    }
    this.glassPing = writeB ? 1 : 0;

    // Pass 5: Instanced metaball teardrop height & normal map -> dropMapTex
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [
          {
            view: this.dropMapTex.createView(),
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
          },
        ],
      });
      if (dropCount > 0) {
        pass.setPipeline(this.dropSplatPipe);
        pass.setBindGroup(0, this.dropSplatBG);
        pass.draw(6, dropCount);
      }
      pass.end();
    }

    // Pass 6: Full-res composite to swapchain
    let swapView: GPUTextureView;
    try {
      swapView = this.ctx.getCurrentTexture().createView();
    } catch {
      return;
    }
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [
          {
            view: swapView,
            loadOp: "clear",
            storeOp: "store",
            clearValue: { r: 0.01, g: 0.015, b: 0.025, a: 1 },
          },
        ],
      });
      pass.setPipeline(this.compositePipe);
      pass.setBindGroup(0, this.glassPing === 1 ? this.compositeBG_B : this.compositeBG_A);
      pass.draw(3);
      pass.end();
    }

    this.device.queue.submit([enc.finish()]);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    try {
      this.citySharpTex.destroy();
      this.cityBlurTempTex.destroy();
      this.cityBlurTex.destroy();
      this.glassTexA.destroy();
      this.glassTexB.destroy();
      this.dropMapTex.destroy();
      this.cityUniBuf.destroy();
      this.blurHUniBuf.destroy();
      this.blurVUniBuf.destroy();
      this.glassUniBuf.destroy();
      this.capsuleUniBuf.destroy();
      this.capsuleInstBuf.destroy();
      this.dropUniBuf.destroy();
      this.dropInstBuf.destroy();
      this.compositeUniBuf.destroy();
      this.device.destroy();
    } catch {
      // ignore teardown errors
    }
  }
}
