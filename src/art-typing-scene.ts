// The Typing vignette's canvas scene: one flat dithered disc per typer (a person
// or an agent, keyed on pubkey), people on the left half, agents on the right.
//
// Layout is a gentle packing, not fixed seats: every disc is pulled toward the
// middle of its half and discs push each other apart. A disc's pull grows with
// how much it's typing, so the busiest settle at the heart and the rest make
// room. A new typer is born at the middle but pulls lightly at first, so busier
// neighbors ease it outward. A typer gone quiet loses its pull and drifts out
// along its own radius, dimming; typing again pulls it back in. Nothing teleports.
//
// Rendering: the scene is drawn at 1/PX size into an offscreen canvas as three
// intensity channels (R human, G agent, B ink), read back, ordered-dithered with
// an 8x8 Bayer matrix to a tiny palette, and scaled up with smoothing off. No text.
//
// State is bounded and ephemeral: a typer is dropped ~75 s after it last typed,
// and at most MAX_KEYS are ever held.
import { hashStr } from "./art-audio";

export type Strike = { channel: string; pubkey: string; agent: boolean };
export type TypingStats = { perSec: number; channels: number; humans: number; agents: number };

type RGB = [number, number, number];
type Theme = { bg: RGB; border: RGB; muted: RGB; human: RGB; agent: RGB; light: boolean };

function parseColor(c: string, fallback: RGB): RGB {
  c = c.trim();
  if (c[0] === "#") {
    const h = c.length === 4 ? c.slice(1).replace(/./g, "$&$&") : c.slice(1, 7);
    const n = parseInt(h, 16);
    if (!Number.isNaN(n)) return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = c.match(/[\d.]+/g);
  if (m && m.length >= 3) return [+m[0], +m[1], +m[2]];
  return fallback;
}
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Opaque pixel, little-endian ABGR, for a Uint32Array view of ImageData. */
const px32 = (c: RGB) => (0xff000000 | (Math.round(c[2]) << 16) | (Math.round(c[1]) << 8) | Math.round(c[0])) >>> 0;

function readTheme(el: Element = document.documentElement): Theme {
  // Typing has its own palette (.art-typing): Buzz black/white/bee yellow in dark,
  // pure white/ink/amber in light. Read from the canvas so those overrides apply.
  const s = getComputedStyle(el);
  const v = (n: string, f: RGB) => parseColor(s.getPropertyValue(n), f);
  const bg = v("--bg", [0, 0, 0]);
  return {
    bg,
    border: v("--border", [42, 50, 61]),
    muted: v("--muted", [110, 110, 110]),
    human: v("--human", [242, 242, 242]),
    agent: v("--agent", [255, 212, 0]),
    light: bg[0] * 0.3 + bg[1] * 0.59 + bg[2] * 0.11 > 140,
  };
}

// ---- the dither

/** 8x8 Bayer thresholds in [0,1), row-major. */
const BAYER = (() => {
  const m = new Float32Array(64);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let v = 0;
      let a = x;
      let b = x ^ y;
      for (let i = 0; i < 3; i++) {
        v = (v << 2) | ((b & 1) << 1) | (a & 1);
        a >>= 1;
        b >>= 1;
      }
      m[y * 8 + x] = (v + 0.5) / 64;
    }
  }
  return m;
})();

type Palette = { bg: number; h: number[]; a: number[]; ink: number[] };
/** Four steps per color (background, tint, the color, its bright), two for ink. */
function buildPalette(t: Theme): Palette {
  const pole: RGB = t.light ? [0, 0, 0] : [255, 255, 255];
  const steps = (c: RGB) => [px32(t.bg), px32(mix(t.bg, c, 0.42)), px32(c), px32(mix(c, pole, t.light ? 0.38 : 0.22))];
  return {
    bg: px32(t.bg),
    h: steps(t.human),
    a: steps(t.agent),
    ink: [px32(t.bg), px32(mix(t.bg, t.muted, 0.5)), px32(mix(t.bg, t.muted, 0.85))],
  };
}

// Channel colors in the offscreen buffer; 'lighter' compositing sums them.
const CH_H = "255,0,0";
const CH_A = "0,255,0";
const CH_I = "0,0,255";
const ch = (c: string, a: number) => `rgba(${c},${clamp01(a)})`;

// ---- state

type Key = {
  pubkey: string;
  channel: string; // where it last typed: only for the sound
  agent: boolean;
  hash: number;
  score: number; // decaying activity
  rankScore: number; // score, smoothed over seconds, so the pull doesn't twitch
  w: number; // pull toward the middle this frame; also how hard it holds its ground
  vis: number; // 1 while active, fading to 0 as it goes quiet
  x: number; // position in field units, eased toward its slot
  y: number;
  born: number;
  press: number;
  heat: number;
  lastAt: number;
  run: number;
};
type Ripple = { x: number; y: number; t: number; agent: boolean };

const KEY_R = 0.56; // disc radius in field units (neighbors are 1.546 apart)
const SEAM = 0.56 * 2 * 1.12 * 0.433;
const MAX_KEYS = 160;
const HOME = { h: { x: -SEAM, y: 0 }, a: { x: SEAM, y: 0 } };
const homeOf = (agent: boolean) => (agent ? HOME.a : HOME.h);
const ACTIVE_MS = 20_000; // typed within this: fully lit and in the field
const IN_SPEED = 1.1; // field units per second at full pull
const OUT_SPEED = 0.45; // field units per second, fully faded, outward
const RETIRE_MS = 75_000; // quiet this long: state dropped
const SEND_GAP_MS = 4500; // agents pulse every 3 s, so silence has to outlast that
const SCORE_TAU = 15; // seconds
const HEAT_TAU = 2.4;
const PRESS_TAU = 0.12;
const WINDOW_MS = 10_000;
const MAX_SCALE = 84; // px per field unit: caps how big a lone key gets

export class TypingScene {
  onSend: ((channel: string, agent: boolean) => void) | null = null;
  /** Average milliseconds a frame takes to build and dither (for the perf readout). */
  frameMs = 0;
  private g: CanvasRenderingContext2D | null;
  private buf: HTMLCanvasElement;
  private b: CanvasRenderingContext2D | null;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private px = 3;
  private bw = 1;
  private bh = 1;
  private theme!: Theme;
  private themeTarget!: Theme;
  private pal!: Palette;
  private dirty = true;
  private forcePaint = true;
  private lastPaintAt = -Infinity;
  private reduced = false;
  private keys = new Map<string, Key>();
  private pending: { at: number; s: Strike }[] = [];
  private ripples: Ripple[] = [];
  private recent: { t: number; pubkey: string; agent: boolean; channel: string }[] = [];
  private last = 0;
  private nSmooth = 6; // eased extent of the active discs: the camera follows this

  constructor(private canvas: HTMLCanvasElement) {
    this.g = canvas.getContext("2d");
    this.theme = readTheme(canvas);
    this.themeTarget = this.theme;
    this.pal = buildPalette(this.theme);
    this.buf = document.createElement("canvas");
    this.b = this.buf.getContext("2d", { willReadFrequently: true, alpha: false });
  }

  setReducedMotion(v: boolean) {
    this.reduced = v;
  }
  refreshTheme() {
    this.themeTarget = readTheme(this.canvas);
    this.dirty = true;
    this.forcePaint = true;
  }
  resize(w: number, h: number, dpr: number) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.px = w * h > 1_700_000 ? 3 : 2.25;
    this.forcePaint = true;
    this.bw = Math.max(1, Math.ceil(w / this.px));
    this.bh = Math.max(1, Math.ceil(h / this.px));
    this.buf.width = this.bw;
    this.buf.height = this.bh;
    this.dirty = true;
  }

  /** Queue a keystroke to land `delayMs` from `now` (the batch's jitter). */
  schedule(s: Strike, now: number, delayMs: number) {
    this.pending.push({ at: now + delayMs, s });
    this.dirty = true;
  }

  stats(now: number): TypingStats {
    const from = now - WINDOW_MS;
    const near = now - 4000;
    const humans = new Set<string>();
    const agents = new Set<string>();
    const chans = new Set<string>();
    let n = 0;
    for (const r of this.recent) {
      if (r.t < from) continue;
      n++;
      if (r.t >= now - 8000) chans.add(r.channel);
      if (r.t >= near) (r.agent ? agents : humans).add(r.pubkey);
    }
    return { perSec: n / (WINDOW_MS / 1000), channels: chans.size, humans: humans.size, agents: agents.size };
  }

  // ---- state updates

  private fire(s: Strike, now: number) {
    let k = this.keys.get(s.pubkey);
    if (!k) k = this.addKey(s, now);
    else if (k.agent !== s.agent) {
      k.agent = s.agent;
    }
    k.press = 1;
    k.heat = Math.min(1, k.heat + 0.7);
    k.lastAt = now;
    k.channel = s.channel;
    k.score += 1;
    k.vis = 1;
    k.run++;
    this.recent.push({ t: now, pubkey: s.pubkey, agent: s.agent, channel: s.channel });
  }

  private addKey(s: Strike, now: number): Key {
    if (this.keys.size >= MAX_KEYS) {
      let weakest: Key | null = null;
      for (const k of this.keys.values()) {
        if (!weakest || k.rankScore * k.vis < weakest.rankScore * weakest.vis) weakest = k;
      }
      if (weakest) this.drop(weakest);
    }
    const h = hashStr(s.pubkey);
    const home = homeOf(s.agent);
    const k: Key = {
      pubkey: s.pubkey,
      channel: s.channel,
      agent: s.agent,
      hash: h,
      score: 0,
      rankScore: 0,
      w: 0,
      vis: 1,
      x: home.x + ((h & 255) / 255 - 0.5) * 0.1,
      y: home.y + (((h >> 8) & 255) / 255 - 0.5) * 0.3,
      born: now,
      press: 0,
      heat: 0,
      lastAt: now,
      run: 0,
    };
    this.keys.set(s.pubkey, k);
    return k;
  }

  private drop(k: Key) {
    this.keys.delete(k.pubkey);
  }

  // ---- frame

  frame(now: number) {
    const t0 = performance.now();
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0.016;
    this.last = now;
    let needsPaint = this.dirty;
    if (this.theme !== this.themeTarget) {
      needsPaint = true;
      const k = 1 - Math.exp(-dt / 0.35);
      const a = this.theme;
      const b = this.themeTarget;
      const far = Math.max(
        ...(["bg", "human", "agent", "muted", "border"] as const).flatMap((n) => a[n].map((v, i) => Math.abs(b[n][i] - v))),
      );
      this.theme =
        far < 1.5
          ? b
          : {
              bg: mix(a.bg, b.bg, k),
              border: mix(a.border, b.border, k),
              muted: mix(a.muted, b.muted, k),
              human: mix(a.human, b.human, k),
              agent: mix(a.agent, b.agent, k),
              light: b.light,
            };
      this.pal = buildPalette(this.theme);
    }

    if (this.pending.length) {
      needsPaint = true;
      const due = this.pending.filter((p) => p.at <= now);
      if (due.length) {
        this.pending = this.pending.filter((p) => p.at > now);
        for (const p of due) this.fire(p.s, now);
      }
    }

    const hadActivity = this.keys.size > 0 || this.ripples.length > 0 || Math.abs(this.nSmooth - 6) > 0.02;
    if (hadActivity) {
      needsPaint = true;
      const scoreDecay = Math.exp(-dt / SCORE_TAU);
      const heatDecay = Math.exp(-dt / HEAT_TAU);
      const pressDecay = Math.exp(-dt / (this.reduced ? PRESS_TAU * 2.2 : PRESS_TAU));
      for (const k of [...this.keys.values()]) {
        const quiet = now - k.lastAt;
        if (quiet > RETIRE_MS) {
          this.drop(k);
          continue;
        }
        if (k.run >= 2 && quiet > SEND_GAP_MS) {
          k.run = 0;
          k.heat = Math.min(1, k.heat + 0.5);
          if (!this.reduced) this.ripples.push({ x: k.x, y: k.y, t: now, agent: k.agent });
          this.onSend?.(k.channel, k.agent);
        } else if (k.run > 0 && quiet > SEND_GAP_MS) k.run = 0;
        k.score *= scoreDecay;
        k.heat *= heatDecay;
        k.press *= pressDecay;
        k.vis = quiet < ACTIVE_MS ? 1 : 1 - smooth(ACTIVE_MS, RETIRE_MS - 5000, quiet);
      }

      this.layout(dt, now);
      if (this.keys.size === 0 && Math.abs(this.nSmooth - 6) <= 0.02) {
        this.nSmooth = 6;
      }
    }

    const from = now - WINDOW_MS - 1000;
    while (this.recent.length && this.recent[0].t < from) this.recent.shift();
    if (this.ripples.length) {
      this.ripples = this.ripples.filter((r) => now - r.t < 1400);
    }

    if (needsPaint && this.g && this.b) {
      // Cap continuous Bayer-dithered pixel-art repaints to ~30 FPS while active;
      // immediate resize/theme/first paints always flush immediately.
      if (this.forcePaint || now - this.lastPaintAt >= 32) {
        this.forcePaint = false;
        this.lastPaintAt = now;
        this.paint(now);
        this.dither();
        this.present();
        this.dirty =
          this.keys.size > 0 ||
          this.ripples.length > 0 ||
          this.pending.length > 0 ||
          this.theme !== this.themeTarget ||
          Math.abs(this.nSmooth - 6) > 0.02;
      } else {
        this.dirty = true;
      }
    }
    this.frameMs += (performance.now() - t0 - this.frameMs) * 0.05;
  }

  // ---- layout: pull toward the middle, push apart

  private layout(dt: number, now: number) {
    const keys = [...this.keys.values()];
    const rsAlpha = 1 - Math.exp(-dt / 4);
    const motion = this.reduced ? 0.5 : 1;
    for (const k of keys) {
      k.rankScore += (k.score - k.rankScore) * rsAlpha;
      const earned = 0.35 + 0.65 * smooth(0, 8000, now - k.born);
      const hold = clamp01((k.vis - 0.8) / 0.2);
      k.w = hold * hold * (0.3 + 1.2 * Math.min(1, Math.log1p(k.rankScore) / Math.log1p(120)) + 0.4 * k.heat) * earned;
      const home = homeOf(k.agent);
      const dx = home.x - k.x;
      const dy = home.y - k.y;
      const d = Math.hypot(dx, dy) || 1e-6;
      const v = (IN_SPEED * Math.min(1, k.w) * Math.min(1, d / 1.5) - (k.vis < 1 ? OUT_SPEED * (0.5 + (1 - k.vis)) : 0)) * motion * dt;
      k.x += (dx / d) * v;
      k.y += (dy / d) * v;
    }
    const start = keys.map((k) => [k.x, k.y]);
    const minD = KEY_R * 2 * 1.12;
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < keys.length; i++) {
        const a = keys[i];
        if (a.vis < 0.9) continue;
        for (let j = i + 1; j < keys.length; j++) {
          const b = keys[j];
          if (b.vis < 0.9) continue;
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          if (dx > minD || dx < -minD || dy > minD || dy < -minD) continue;
          let d = Math.hypot(dx, dy);
          if (d >= minD) continue;
          if (d < 1e-4) {
            const ang = ((a.hash ^ b.hash) % 628) / 100;
            dx = Math.cos(ang);
            dy = Math.sin(ang);
            d = 1;
          }
          const overlap = (minD - Math.max(d, 1e-4)) * 0.5 * 0.4;
          const ma = 0.15 + a.w;
          const mb = 0.15 + b.w;
          const ux = dx / d;
          const uy = dy / d;
          const ta = (mb / (ma + mb)) * overlap * 2;
          const tb = (ma / (ma + mb)) * overlap * 2;
          a.x -= ux * ta;
          a.y -= uy * ta;
          b.x += ux * tb;
          b.y += uy * tb;
        }
      }
      for (const k of keys) {
        const edge = SEAM;
        if (k.agent ? k.x < edge : k.x > -edge) k.x += ((k.agent ? edge : -edge) - k.x) * 0.5;
      }
    }
    const maxStep = 2.4 * motion * dt;
    keys.forEach((k, i) => {
      const mx = k.x - start[i][0];
      const my = k.y - start[i][1];
      const m = Math.hypot(mx, my);
      if (m > maxStep) {
        k.x = start[i][0] + (mx / m) * maxStep;
        k.y = start[i][1] + (my / m) * maxStep;
      }
    });
    let ext = 2.2;
    for (const k of keys) if (k.vis > 0.6) ext = Math.max(ext, Math.hypot(k.x, k.y) + KEY_R);
    const target = Math.max(6, (ext * ext - 2) / 1.1);
    const camTau = this.reduced ? 6 : 3.2;
    this.nSmooth += (target - this.nSmooth) * (1 - Math.exp(-dt / camTau));
  }

  // ---- drawing: intensity into the low-res buffer

  private paint(now: number) {
    const b = this.b!;
    const W = this.w;
    const H = this.h;
    b.setTransform(1, 0, 0, 1, 0, 0);
    b.globalCompositeOperation = "source-over";
    b.fillStyle = "#000";
    b.fillRect(0, 0, this.bw, this.bh);
    b.globalCompositeOperation = "lighter";
    b.setTransform(1 / this.px, 0, 0, 1 / this.px, 0, 0);

    const cx = W / 2;
    const cy = H / 2;
    const fieldU = Math.sqrt(this.nSmooth * 1.1 + 2) + KEY_R;
    const s = Math.min(MAX_SCALE, ((Math.min(W, H) / 2) * 1.08) / fieldU);
    const rim = s * fieldU;

    const vg = b.createRadialGradient(cx, cy, 0, cx, cy, rim * 1.5);
    vg.addColorStop(0, ch(CH_I, 0.11));
    vg.addColorStop(0.6, ch(CH_I, 0.05));
    vg.addColorStop(1, ch(CH_I, 0));
    b.fillStyle = vg;
    b.fillRect(0, 0, W, H);

    const px = this.px;
    const all = [...this.keys.values()].sort((p, q) => p.w - q.w);
    for (const k of all) {
      const d = Math.hypot(k.x, k.y) * s;
      const radial = 1 - smooth(0.8, 1.2, d / rim);
      const a = radial * (0.18 + 0.82 * k.vis) * smooth(0, 700, now - k.born);
      if (a < 0.02) continue;
      const x = cx + k.x * s;
      const y = cy + k.y * s;
      const g = clamp01((now - k.born) / 650);
      const grow = this.reduced ? 1 : 1 + 2.2 * Math.pow(g - 1, 3) + 1.2 * Math.pow(g - 1, 2);
      const R = KEY_R * s * (0.85 + 0.15 * k.vis) * grow;
      if (R < 0.5) continue;
      const c = k.agent ? CH_A : CH_H;
      const heat = k.heat;
      const lit = clamp01(heat * 1.15 + k.press * (this.reduced ? 0.2 : 0.45));
      if (heat > 0.03) {
        const rad = R * (1.5 + 1.1 * heat);
        const grd = b.createRadialGradient(x, y, R * 0.6, x, y, rad);
        grd.addColorStop(0, ch(c, 0.32 * heat * a));
        grd.addColorStop(1, ch(c, 0));
        b.fillStyle = grd;
        b.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      b.fillStyle = ch(c, (0.3 + 0.62 * lit) * a);
      b.beginPath();
      b.arc(x, y, R, 0, Math.PI * 2);
      b.fill();
    }

    for (const r of this.ripples) {
      const q = (now - r.t) / 1400;
      b.strokeStyle = ch(r.agent ? CH_A : CH_H, 0.7 * (1 - q) * (1 - q));
      b.lineWidth = px;
      b.beginPath();
      b.arc(cx + r.x * s, cy + r.y * s, KEY_R * s * (1 + 2.4 * (1 - (1 - q) * (1 - q))), 0, Math.PI * 2);
      b.stroke();
    }
  }

  // ---- the dither: intensity channels in, a few palette colors out

  private dither() {
    const b = this.b!;
    if (typeof b.getImageData !== "function" || typeof b.putImageData !== "function") return;
    const { bw, bh } = this;
    const img = b.getImageData(0, 0, bw, bh);
    if (!img?.data?.buffer) return;
    const px = new Uint32Array(img.data.buffer);
    const { bg, h: ph, a: pa, ink: pi } = this.pal;
    const K3 = 3 / 255;
    const K2 = 2 / 255;
    let i = 0;
    for (let y = 0; y < bh; y++) {
      const row = (y & 7) << 3;
      for (let x = 0; x < bw; x++, i++) {
        const v = px[i];
        if ((v & 0xffffff) === 0) {
          px[i] = bg;
          continue;
        }
        const r = v & 255;
        const g = (v >>> 8) & 255;
        const bl = (v >>> 16) & 255;
        const m = r > g ? r : g;
        const th = BAYER[row | (x & 7)];
        if (m >= bl) {
          const lvl = Math.floor(m * K3 + th);
          px[i] = (r >= g ? ph : pa)[lvl > 3 ? 3 : lvl];
        } else {
          const lvl = Math.floor(bl * K2 + th);
          px[i] = pi[lvl > 2 ? 2 : lvl];
        }
      }
    }
    b.putImageData(img, 0, 0);
  }

  private present() {
    const g = this.g!;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.imageSmoothingEnabled = false;
    g.drawImage(this.buf, 0, 0, this.bw, this.bh, 0, 0, this.bw * this.px, this.bh * this.px);
  }
}
