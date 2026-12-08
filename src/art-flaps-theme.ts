// Shared by the Presence and Agent observer scenes: read the palette from the canvas'
// computed style (the .art-typing vars in art.css) and ease toward a new one over
// ~1.2 s when light/dark flips, so the scene keeps moving while it cross-dissolves.

export type RGB = [number, number, number];
export type Theme = { bg: RGB; muted: RGB; human: RGB; agent: RGB; mono: string };

export function parseColor(c: string, fallback: RGB): RGB {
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
export const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const rgba = (c: RGB, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function readTheme(el: Element): Theme {
  const s = getComputedStyle(el);
  const v = (n: string, f: RGB) => parseColor(s.getPropertyValue(n), f);
  return {
    bg: v("--bg", [0, 0, 0]),
    muted: v("--muted", [110, 110, 110]),
    human: v("--human", [242, 242, 242]),
    agent: v("--agent", [255, 212, 0]),
    mono: s.getPropertyValue("--mono").trim() || "ui-monospace, Menlo, monospace",
  };
}

const KEYS = ["bg", "muted", "human", "agent"] as const;
const apart = (a: Theme, b: Theme) => Math.max(...KEYS.flatMap((n) => a[n].map((v, i) => Math.abs(b[n][i] - v))));

export class ThemeEase {
  theme: Theme;
  private target: Theme;
  constructor(private el: Element) {
    this.theme = readTheme(el);
    this.target = this.theme;
  }
  /** Re-read computed CSS variables on host theme change (never polled inside rAF). */
  refresh(): void {
    const t = readTheme(this.el);
    if (apart(this.theme, t) > 0.5 || apart(this.target, t) > 0.5) this.target = t;
  }
  /** Returns true while the palette is still moving (callers rebuild anything derived from it). */
  step(_now: number, dt: number): boolean {
    if (this.theme === this.target) return false;
    const a = this.theme;
    const b = this.target;
    if (apart(a, b) < 1.5) {
      this.theme = b;
      return true;
    }
    const k = 1 - Math.exp(-dt / 0.35);
    this.theme = { bg: mix(a.bg, b.bg, k), muted: mix(a.muted, b.muted, k), human: mix(a.human, b.human, k), agent: mix(a.agent, b.agent, k), mono: b.mono };
    return true;
  }
}
