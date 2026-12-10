// Coronagraph (a section through the relay): the days stacked into a tube (angle around = time of day, length =
// date, wall thickness = how busy that quarter hour was), cut across one day at a time. Scrub the
// cut along the tube, or play it, and watch the day's shape change: humans shaded at the core from
// the bore out, agents hatched flaring beyond them, the same weekday a week before dashed behind.
// Drawn after Plotter's rules: flat sections only, one ink, opacity for hierarchy, dashes for
// meaning (hidden = the week before), hatching clipped to the cut wall.
// Data: the History plate's per-day quarter-hour counts (kind 9, counts only, never text).
import { NostrCard } from "./art-nostr";
import { React } from "./react";
import { dayHistory, SLOTS, type DayRow } from "./art-drafting-history";
import { midnight, sum } from "./art-drafting-lib";
import { artPref } from "./art-audio";
import { areaSplitRadius } from "./art-multiples-model";
import { observeElementVisibility } from "./visibility";

const SW = 1140;
const SH = 640;
// The section.
const BORE = 52;
const WALL = 150;
// The population bar, right of the disc: zero at the disc's middle, agents up and humans down,
// both on one scale (the larger final count reaches BAR_H).
const BAR_X = 322;
const BAR_H = 130;
const BAR_W = 16;
// Two layouts: wide (the reading beside the disk) and narrow (below it).
type Layout = { narrow: boolean; w: number; h: number; cx: number; cy: number; ix: number; iy: number; tx0: number; tx1: number; ty: number };
// Every layout keeps one margin (tx0 / tx1) for the heading, the drawing's controls, the reading and
// the strip, and a band at the top (TOP) for the title and the dates.
const TOP = 80;
const WIDE: Layout = { narrow: false, w: SW, h: SH + 180 + TOP, cx: 300, cy: 252 + TOP, ix: 720, iy: TOP, tx0: 60, tx1: SW - 60, ty: 595 + TOP };
const NARROW: Layout = { narrow: true, w: 640, h: 1220 + TOP, cx: 320, cy: 262 + TOP, ix: 40, iy: 470 + TOP, tx0: 40, tx1: 600, ty: 950 + TOP };
const COL = { count: 148, share: 186, mw: 244, people: 300, week: 360 };
/** Where the reading's explanation starts, under the two tables. */
const EXPLAIN_Y = 312;
const EXPLAIN_GAP = 22;
// Scrubber (its place is in the layouts).
const TH = 30;
const WEEK = 7;
/** Play speed, and how fast a step or scrub eases into its day (per second). */
const PLAY_DAYS_PER_SEC = 1;
const EASE = 9;
/** Seconds the looping Coronagraph rests on the newest day before starting over. */
const LOOP_HOLD = 2.5;
// How long the turn between the flat day and the tube takes.
const MORPH_MS = 900;
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A day's quarter hours, lightly blurred around the clock (the ring wraps at midnight). */
function smooth(a: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let q = 0; q < SLOTS; q++) out.push((a[(q + SLOTS - 1) % SLOTS] + 2 * a[q] + a[(q + 1) % SLOTS]) / 4);
  return out;
}
/** How far out a count reaches, 0 to 1: the busiest quarter hour of all touches the rim, and the square root
 *  keeps quiet days legible (a quarter of the peak still reaches halfway) without clipping the loudest ones. */
const reach = (c: number, top: number) => Math.sqrt(Math.max(0, Math.min(1, c / top)));
const peak = (vals: number[]) => Math.max(1, ...vals);
/** The shape at fractional day `p`: the two days either side, mixed by how far between them it is. */
function blend(days: (number[] | null)[], p: number): number[] | null {
  const i = Math.floor(p);
  const f = p - i;
  const a = days[i] ?? null;
  const b = days[Math.min(days.length - 1, i + 1)] ?? null;
  if (!a || !b || f === 0) return f < 0.5 ? a ?? b : b ?? a;
  return a.map((c, q) => c + (b[q] - c) * f);
}
const ang = (q: number) => (q / SLOTS) * Math.PI * 2 - Math.PI / 2;
/** A closed ring path through one radius per quarter hour. */
function ring(cx: number, cy: number, r: (q: number) => number): string {
  let d = "";
  for (let q = 0; q < SLOTS; q++) {
    const a = ang(q + 0.5);
    d += `${q ? "L" : "M"}${(cx + Math.cos(a) * r(q)).toFixed(1)},${(cy + Math.sin(a) * r(q)).toFixed(1)}`;
  }
  return d + "Z";
}
const circle = (cx: number, cy: number, r: number) => `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
/** Closed polar ring in `[0, 1]` `objectBoundingBox` space so hatches can live in 1:1 CSS-pixel SVGs. */
function normalizedRing(cx: number, cy: number, span: number, r: (q: number) => number): string {
  let d = "";
  for (let q = 0; q < SLOTS; q++) {
    const a = ang(q + 0.5);
    const rr = r(q) / span;
    d += `${q ? "L" : "M"}${(cx + Math.cos(a) * rr).toFixed(4)},${(cy + Math.sin(a) * rr).toFixed(4)}`;
  }
  return d + "Z";
}
/** A small corona for the view icons: a ring of radius ~10 with flares, squeezed sideways by
 *  `sx` (to tilt it into depth), scaled by `k`, its flares turned by `turn`. */
// 36 points round: a ragged ring with a few sharp flares, like a busy day's corona.
const FLARE = [0.1, 0, 0.3, 0.05, 1, 0.1, 0.2, 0, 0.4, 0.15, 0, 0.6, 0.05, 0.25, 0.1, 0, 0.35, 0.1, 0.85, 0.05, 0.2, 0.1, 0, 0.3, 0.05, 0.5, 0.15, 0, 0.2, 0.1, 0.7, 0, 0.25, 0.05, 0.15, 0];
function spiky(cx: number, cy: number, sx: number, k = 1, turn = 0): string {
  let d = "";
  for (let j = 0; j < FLARE.length; j++) {
    const a = (j / FLARE.length) * Math.PI * 2 - Math.PI / 2;
    const r = (7 + FLARE[(j + turn) % FLARE.length] * 5) * k;
    d += `${j ? "L" : "M"}${(cx + Math.cos(a) * r * sx).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}`;
  }
  return d + "Z";
}
const fmtRange = (a: number, b: number) => {
  const o: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
  const da = new Date(a * 1000).toLocaleDateString([], o);
  return a === b ? da : `${da} – ${new Date(b * 1000).toLocaleDateString([], o)}`;
};
const fmtDay = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${WEEKDAY[d.getDay()]} ${d.toLocaleDateString([], { month: "short", day: "numeric" })}`;
};

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
const isWeekday = (sec: number) => ((d) => d > 0 && d < 6)(new Date(sec * 1000).getDay());
const fmtN = (x: number) => Math.round(x).toLocaleString();

/** Days worth a note, found in the counts themselves (nothing hand-entered): new records, weeks
 *  that stepped up, humans spiking while agents stay flat, quiet weekdays, and the first night
 *  agents passed a thousand messages before 6 am. Day index → short notes, most telling first. */
type Note = { text: string; tag: string };
function notables(rows: DayRow[], sums: { all: number[]; agent: number[]; human: number[] }): Map<number, Note[]> {
  const out = new Map<number, Note[]>();
  const add = (i: number, text: string, tag: string) => out.set(i, [...(out.get(i) ?? []), { text, tag }]);
  let best = 0;
  let night = false;
  rows.forEach((d, i) => {
    const all = sums.all[i];
    if (i >= 14 && all > best * 1.2) add(i, `busiest day so far: ${fmtN(all)} messages`, "busiest so far");
    best = Math.max(best, all);
    if (i < 7) return;
    const near = (a: number[], k: number) => a.slice(Math.max(0, i - k), i + k + 1).filter((_, j) => j !== Math.min(i, k));
    const h = median(near(sums.human, 7));
    const a = median(near(sums.agent, 7));
    if (h > 0 && sums.human[i] > h * 2.5 && sums.agent[i] < a * 1.3) add(i, `humans posted ${(sums.human[i] / h).toFixed(1)}× their usual; agents didn't`, "human spike");
    if (isWeekday(d.start)) {
      const wk: number[] = [];
      for (let j = Math.max(0, i - 14); j <= Math.min(rows.length - 1, i + 14); j++) if (j !== i && isWeekday(rows[j].start)) wk.push(sums.all[j]);
      const m = median(wk);
      if (m > 0 && all < m * 0.45) add(i, `quiet weekday: ${Math.round((all / m) * 100)}% of a normal one`, "quiet");
    }
    if (!night) {
      let early = 0;
      for (let q = 0; q < 24; q++) early += d.agent[q];
      if (early > 1000) {
        night = true;
        add(i, `first night agents sent 1,000 messages before 6 am`, "agents busy overnight");
      }
    }
  });
  // Weeks whose weekdays averaged 1.6× the week before: noted on that week's first weekday.
  const weeks = new Map<number, number[]>();
  rows.forEach((d, i) => {
    if (!isWeekday(d.start)) return;
    const dt = new Date(d.start * 1000);
    dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    const k = midnight(dt.getTime() / 1000);
    weeks.set(k, [...(weeks.get(k) ?? []), i]);
  });
  // Only full weeks count, against the busier of the two full weeks before (a rebound from one
  // quiet week is not a step).
  const full: number[] = [];
  for (const days of weeks.values()) {
    if (days.length < 5) continue;
    const mean = days.reduce((t, i) => t + sums.all[i], 0) / days.length;
    const was = full.length ? Math.max(...full.slice(-2)) : 0;
    if (was && mean >= was * 1.6) add(days[0], `weekday traffic jumped ${(mean / was).toFixed(1)}× over the two weeks before`, `busier week, ${(mean / was).toFixed(1)}×`);
    full.push(mean);
  }
  return out;
}

/** `stage`: the standalone Coronagraph (no frame or title block, loops on its own); otherwise Drafting's plate. */
export function SectionPlate({ stage = false }: { stage?: boolean }) {
  const [rev, setRev] = React.useState(0);
  React.useEffect(() => {
    void dayHistory.ensure();
    const off = dayHistory.onChange(() => setRev((n) => n + 1));
    return () => void off();
  }, []);
  const fig = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (/[#&]drafting=section/.test(location.hash)) fig.current?.scrollIntoView();
  }, [rev]);
  const ids = React.useId().replace(/:/g, "");

  // Whole days only: today is still filling in.
  const rows = React.useMemo(() => {
    const today = midnight(Date.now() / 1000);
    const r = [...dayHistory.days.values()].filter((d) => d.start < today && (dayHistory.first == null || d.start >= dayHistory.first)).sort((a, b) => a.start - b.start);
    while (r.length && r[0].total === 0) r.shift();
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev]);
  const n = rows.length;

  // The cut: `target` is the day asked for (null follows the newest); `pos` is where the drawn
  // cut is now, a fractional day. The shape is blended between the days either side of `pos`,
  // so stepping eases from one day's shape into the next and play glides along the tube.
  const [cut, setCut] = React.useState<number | null>(null);
  // The drawing is one day flat or every day stacked into a tube; the grid is where the dates are picked.
  const [shape, setShape] = React.useState<"day" | "tube">(() => (/[#&]corona=tube/.test(location.hash) ? "tube" : "day"));
  const [grid, setGrid] = React.useState(() => /[#&]corona=grid/.test(location.hash));
  const tube = shape === "tube";
  // Switching shape turns the tube to face you and flattens it into the day, or back.
  const [mix, setMix] = React.useState(tube ? 1 : 0);
  const mixRef = React.useRef(mix);
  React.useEffect(() => {
    const to = tube ? 1 : 0;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      mixRef.current = to;
      setMix(to);
      return;
    }
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const m = mixRef.current;
      const next = to > m ? Math.min(to, m + (now - last) / MORPH_MS) : Math.max(to, m - (now - last) / MORPH_MS);
      last = now;
      mixRef.current = next;
      setMix(next);
      if (next !== to) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [tube]);
  // The range the timeline covers, as day starts (unix seconds), chosen in the grid; null is every day.
  const [range, setRangeState] = React.useState<[number, number] | null>(() => {
    const h = /[#&]corona-range=(\d{4}-\d\d-\d\d)\.\.(\d{4}-\d\d-\d\d)/.exec(location.hash);
    const raw = h ? [h[1], h[2]].map((x) => new Date(`${x}T00:00`).getTime() / 1000) : artPref.get("coronagraph-range", "").split("..").map(Number);
    return raw.length === 2 && raw.every((x) => Number.isFinite(x) && x > 0) ? [raw[0], raw[1]] : null;
  });
  const setRange = (r: [number, number] | null) => {
    setRangeState(r);
    artPref.set("coronagraph-range", r ? r.join("..") : "");
  };
  // Measure the figure so narrow (<820px) switches layout and the SVG diagonal hatch stays
  // locked to an exact integer CSS-pixel tile (8×8 CSS px, 1 CSS px stroke) at every window size.
  const [figSize, setFigSize] = React.useState<{ w: number; h: number }>({ w: 0, h: 0 });
  React.useEffect(() => {
    const el = fig.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      const h = Math.round(e.contentRect.height);
      setFigSize((cur) => (cur.w === w && cur.h === h ? cur : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
    // The figure is a new element when the view switches or the days arrive.
  }, [grid, n > 0]);
  const narrow = figSize.w > 0 && figSize.w < 820;
  const L = narrow ? NARROW : WIDE;
  const svgH = stage ? L.h - 30 : L.h;
  const vbScale =
    figSize.w > 0 && figSize.h > 0
      ? Math.min(figSize.w / L.w, figSize.h / svgH)
      : figSize.w > 0
        ? figSize.w / L.w
        : 1;
  const hatchTile = 8 / Math.max(0.2, vbScale);
  const hatchStroke = 1 / Math.max(0.2, vbScale);
  const hatchPad = hatchTile * 0.25;
  const hatchPath =
    `M${(-hatchPad).toFixed(3)} ${hatchPad.toFixed(3)}L${hatchPad.toFixed(3)} ${(-hatchPad).toFixed(3)}` +
    `M${(-hatchPad).toFixed(3)} ${(hatchTile + hatchPad).toFixed(3)}L${(hatchTile + hatchPad).toFixed(3)} ${(-hatchPad).toFixed(3)}` +
    `M${(hatchTile - hatchPad).toFixed(3)} ${(hatchTile + hatchPad).toFixed(3)}L${(hatchTile + hatchPad).toFixed(3)} ${(hatchTile - hatchPad).toFixed(3)}`;
  // The range as day indexes, lo..hi; it falls back to every day when none of it is loaded.
  let lo = 0;
  let hi = n - 1;
  if (range && n) {
    const a = rows.findIndex((d) => d.start >= range[0]);
    const b = rows.findLastIndex((d) => d.start <= range[1]);
    if (a >= 0 && b >= a) [lo, hi] = [a, b];
  }
  const clampR = (i: number) => Math.max(lo, Math.min(hi, i));
  const target = clampR(cut ?? hi);
  const [playing, setPlaying] = React.useState(stage);
  // Standalone Coronagraph starts on the newest date and automatically plays backwards;
  // clicking the Play button always plays forwards chronologically.
  const [playDir, setPlayDir] = React.useState<-1 | 1>(stage ? -1 : 1);
  const [pos, setPos] = React.useState(target);
  const posRef = React.useRef(pos);
  const prevFirstStartRef = React.useRef<number | null>(rows[0]?.start ?? null);
  const initializedRef = React.useRef(n > 0);

  // Snap to the newest day when rows first arrive, and keep the playhead anchored to
  // the same calendar day when earlier days prepend during history backfill.
  React.useEffect(() => {
    if (n <= 0) return;
    const firstStart = rows[0].start;
    if (!initializedRef.current) {
      initializedRef.current = true;
      prevFirstStartRef.current = firstStart;
      posRef.current = hi;
      setPos(hi);
      return;
    }
    const prevFirst = prevFirstStartRef.current;
    if (prevFirst != null && firstStart < prevFirst) {
      const shift = rows.findIndex((d) => d.start === prevFirst);
      if (shift > 0) {
        const nextPos = Math.max(lo, Math.min(hi, posRef.current + shift));
        posRef.current = nextPos;
        setPos(nextPos);
        setCut((c) => (c == null ? null : Math.max(lo, Math.min(hi, c + shift))));
      }
    }
    prevFirstStartRef.current = firstStart;
  }, [rows, n, lo, hi]);

  const live = React.useRef({ target, playing, playDir, lo, hi, hold: 0 });
  live.current = { ...live.current, target, playing, playDir, lo, hi };
  const [isVisible, setIsVisible] = React.useState(() => (typeof document === "undefined" ? true : !document.hidden));
  React.useEffect(() => {
    const el = fig.current;
    return observeElementVisibility(el, (next) => setIsVisible(next));
  }, [grid, n > 0]);

  React.useEffect(() => {
    if (!isVisible) return;
    const needsLoop = (playing && hi > lo) || Math.abs(target - posRef.current) >= 0.002;
    if (!needsLoop) return;
    let raf = 0;
    let last = performance.now();
    let lastCommit = 0;
    const COMMIT_MS = 42; // ~24fps SVG React commits during glide; settles immediately on stop
    const tick = (now: number) => {
      raf = 0;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const { target: t, playing: pl, playDir: dir, lo: a, hi: b } = live.current;
      let p = posRef.current;
      let stillMoving = false;
      if (pl && b > a) {
        stillMoving = true;
        if (dir < 0) {
          p = Math.min(b, p - dt * PLAY_DAYS_PER_SEC);
          if (p <= a) {
            p = a;
            if (!stage) {
              setPlaying(false);
              setCut(a);
              stillMoving = false;
            } else if ((live.current.hold += dt) > LOOP_HOLD) {
              // Auto-reverse loops: rest on the oldest day, then glide back from the newest.
              live.current.hold = 0;
              p = b;
            }
          }
        } else {
          p = Math.max(a, p + dt * PLAY_DAYS_PER_SEC);
          if (p >= b) {
            p = b;
            if (!stage) {
              setPlaying(false);
              setCut(null);
              stillMoving = false;
            } else if ((live.current.hold += dt) > LOOP_HOLD) {
              // Forward play loops: rest on the range's last day, then start again from its first.
              live.current.hold = 0;
              p = a;
            }
          }
        }
      } else {
        const gap = t - p;
        if (Math.abs(gap) < 0.002) {
          p = t;
          stillMoving = false;
        } else {
          p = p + gap * (1 - Math.exp(-dt * EASE));
          stillMoving = true;
        }
      }
      if (p !== posRef.current) {
        posRef.current = p;
        if (!stillMoving || now - lastCommit >= COMMIT_MS) {
          lastCommit = now;
          setPos(p);
        }
      }
      if (stillMoving) {
        raf = requestAnimationFrame(tick);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
  }, [playing, target, lo, hi, isVisible, stage]);
  const at = Math.max(0, Math.min(n - 1, Math.round(pos)));
  const play = () => {
    if (playing) {
      setPlaying(false);
      const here = clampR(Math.round(posRef.current));
      setCut(here >= hi ? null : here);
      return;
    }
    if (posRef.current >= hi - 0.01 || posRef.current < lo) posRef.current = lo;
    live.current.hold = 0;
    setPlayDir(1);
    setPlaying(true);
  };
  const step = (k: number) => {
    setPlaying(false);
    const next = clampR(Math.round(posRef.current) + k);
    setCut(next >= hi ? null : next);
  };

  // Every day's smoothed shape, plus its change on the week before and that change's change.
  const v = React.useMemo(() => {
    const total = rows.map((d) => smooth(Array.from({ length: SLOTS }, (_, q) => d.human[q] + d.agent[q])));
    const agent = rows.map((d) => smooth(d.agent));
    const sums = { all: rows.map((d) => d.total), agent: rows.map((d) => sum(d.agent)), human: rows.map((d) => sum(d.human)) };
    const notes = notables(rows, sums);
    // Who posted: distinct authors each day, and everyone seen up to and including that day.
    const seenH = new Set<number>();
    const seenA = new Set<number>();
    const people = { humans: [] as number[], agents: [] as number[], humansEver: [] as number[], agentsEver: [] as number[] };
    for (const d of rows) {
      d.humans.forEach((t) => seenH.add(t));
      d.agents.forEach((t) => seenA.add(t));
      people.humans.push(d.humans.length);
      people.agents.push(d.agents.length);
      people.humansEver.push(seenH.size);
      people.agentsEver.push(seenA.size);
    }
    const popTop = Math.max(1, people.agentsEver.at(-1) ?? 0, people.humansEver.at(-1) ?? 0);
    return { total, agent, sums, scale: peak(total.flat()), notes, people, popTop };
  }, [rows]);

  // The day under the pointer on the strip, for the hover tracker and for dragging.
  const [hover, setHover] = React.useState<number | null>(null);
  const [dragging, setDragging] = React.useState(false);
  // The strip starts past the play controls, which sit at its left end on its baseline.
  const SX0 = L.tx0 + 78;
  const dayAt = (svg: SVGSVGElement, clientX: number) => {
    const box = svg.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * L.w;
    return clampR(lo + Math.round(((x - SX0) / (L.tx1 - SX0)) * (hi - lo)));
  };
  const scrub = (e: React.PointerEvent<SVGRectElement>) => {
    const svg = e.currentTarget.ownerSVGElement!;
    setPlaying(false);
    setDragging(true);
    const set = (clientX: number) => {
      const c = dayAt(svg, clientX);
      setCut(c >= hi ? null : c);
    };
    set(e.clientX);
    const move = (ev: PointerEvent) => set(ev.clientX);
    const up = () => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft") step(e.shiftKey ? -WEEK : -1);
    else if (e.key === "ArrowRight") step(e.shiftKey ? WEEK : 1);
    else if (e.key === " ") play();
    else return;
    e.preventDefault();
  };

  if (!n) {
    const { phase, daysDone, daysWanted, error } = dayHistory.progress;
    const msg =
      phase === "loading"
        ? daysWanted
          ? `Loading days… (${daysDone}/${daysWanted})`
          : "Loading days…"
        : error
          ? `Could not load history: ${error}`
          : "no days yet";
    return (
      <figure ref={fig} className={stage ? "corona drafting-plate s-plate" : "drafting-plate drafting-wide s-plate"}>
        <svg viewBox={`0 0 ${L.w} 120`} role="img" aria-label="Section through the relay">
          <text className="s-value" x={L.w / 2} y={64} textAnchor="middle">
            {msg}
          </text>
        </svg>
      </figure>
    );
  }

  const day = rows[at];
  const p = Math.max(0, Math.min(n - 1, pos));
  const tot = blend(v.total, p)!;
  const ag = blend(v.agent, p)!;
  const prev = p >= WEEK ? blend(v.total, p - WEEK) : null;
  const wall = (c: number) => BORE + reach(c, v.scale) * WALL;
  const outerR = (q: number) => wall(tot[q]);
  const splitR = (q: number) => areaSplitRadius(BORE, outerR(q), tot[q] > 0 ? (tot[q] - ag[q]) / tot[q] : 0);
  const outer = ring(L.cx, L.cy, outerR);
  const split = ring(L.cx, L.cy, splitR);
  const bore = circle(L.cx, L.cy, BORE);
  // The day's numbers at the same fractional position as the shape, so they ease with it.
  const num = (a: number[], at: number) => {
    if (at < 0) return null;
    const i = Math.floor(at);
    const f = at - i;
    return a[i] + ((a[Math.min(a.length - 1, i + 1)] ?? a[i]) - a[i]) * f;
  };
  const nums = {
    all: num(v.sums.all, p)!,
    agent: num(v.sums.agent, p)!,
    human: num(v.sums.human, p)!,
    allWas: num(v.sums.all, p - WEEK),
    agentWas: num(v.sums.agent, p - WEEK),
    humanWas: num(v.sums.human, p - WEEK),
  };
  // The population: everyone who has posted at least once, up to the day shown.
  // In 3D the table has no last-week row, so what follows it moves up a row.
  const lift = tube ? 30 : 0;
  // Counted between days as the drawing moves, like the message counts, so the numbers roll rather than jump.
  const lerp = (a: number[], x: number) => {
    const i = Math.floor(x);
    const f = x - i;
    return Math.round((a[i] ?? 0) + ((a[Math.min(a.length - 1, i + 1)] ?? a[i] ?? 0) - (a[i] ?? 0)) * f);
  };
  const pop = (ever: number[]) => ({
    now: lerp(ever, p),
    was: p - WEEK >= 0 ? lerp(ever, p - WEEK) : null,
  });
  const who = { agents: pop(v.people.agentsEver), humans: pop(v.people.humansEver) };
  // Agents for every human in the population, now and a week earlier.
  const ratio = who.humans.now ? who.agents.now / who.humans.now : null;
  const ratioWas = who.humans.was && who.agents.was != null ? who.agents.was / who.humans.was : null;
  const tx = (i: number) => SX0 + (hi > lo ? ((i - lo) / (hi - lo)) * (L.tx1 - SX0) : (L.tx1 - SX0) / 2);
  const span = rows.slice(lo, hi + 1);
  const whole = lo === 0 && hi === n - 1;
  // Month starts along the strip; a range also labels its two ends (and drops months crowding them).
  const months: number[] = [];
  span.forEach((d, k) => new Date(d.start * 1000).getDate() === 1 && months.push(lo + k));
  const ends = whole ? [] : hi > lo ? [lo, hi] : [lo];
  const ticks = [...months.filter((i) => ends.every((e) => Math.abs(tx(i) - tx(e)) > 56)), ...ends];
  // The notable days, labeled under the strip standing on end: a column for the date and first finding,
  // then one per further finding, read bottom to top and hung under each ◆. Each label keeps to its ◆
  // (nudged a few units at most) with a clear gap to its neighbors; one that doesn't fit waits, and
  // shows up when the playhead or the pointer reaches its day. The day shown always gets its label,
  // then the hovered one, then the rest nearest the playhead first.
  const callouts = (() => {
    const COL = 11;
    const GAP = 10;
    const all = [...v.notes]
      .filter(([i]) => i >= lo && i <= hi)
      .map(([i, ns]) => {
        const date = new Date(rows[i].start * 1000).toLocaleDateString([], { month: "short", day: "numeric" });
        const lines = ns.map((nn) => nn.tag);
        return { i, x: tx(i), date, lines, w: COL * (lines.length - 1) + 10, cx: tx(i) };
      });
    const rank = (i: number) => (i === at ? -2 : i === hover ? -1 : Math.abs(i - p));
    all.sort((a, b) => rank(a.i) - rank(b.i));
    const placed: typeof all = [];
    const free = (x0: number, x1: number) => x0 >= L.tx0 - 2 && x1 <= L.tx1 + 6 && placed.every((q) => x1 + GAP <= q.cx - 5 || x0 >= q.cx - 5 + q.w + GAP);
    for (const b of all) {
      for (const d of [0, 4, -4, 8, -8, 12, -12]) {
        const cx = b.x + d;
        if (free(cx - 5, cx - 5 + b.w)) {
          placed.push({ ...b, cx });
          break;
        }
      }
    }
    return placed.sort((a, b) => a.i - b.i);
  })();
  // The note for the day under the cut, fading as the cut moves off it.
  const noteAt = v.notes.get(at);
  const noteAlpha = noteAt ? Math.max(0, 1 - Math.abs(p - at) * 2) : 0;
  const zone = new Intl.DateTimeFormat([], { timeZoneName: "short" }).formatToParts(new Date(day.start * 1000)).find((x) => x.type === "timeZoneName")?.value ?? "";
  const R = BORE + WALL;

  const cls = stage ? "corona corona-plate drafting-plate s-plate" : "corona-plate drafting-plate drafting-wide s-plate";
  const loadingMore = dayHistory.progress.phase === "loading";
  const loadingBadge = loadingMore ? (
    <span className="corona-loading" title="Fetching older days backwards in time and caching them locally">
      <span className="corona-loading-dot" aria-hidden />
      loading older days… ({rows.length} loaded)
    </span>
  ) : null;
  // On the calendar grid view: classic top-left ← Back button + bare selected date range (no background fill).
  const gridHeader = (
    <div className="corona-heading corona-heading-grid">
      <div className="corona-grid-left">
        <button
          type="button"
          className="corona-back-btn"
          onClick={() => {
            setPlaying(false);
            setGrid(false);
          }}
          title="Back to the Coronagraph drawing"
        >
          <span className="corona-back-arrow" aria-hidden>
            ←
          </span>
          <span>Back</span>
        </button>
        <div className="corona-dates-readout">
          <span className="corona-dates-v">{fmtRange(rows[lo].start, rows[hi].start)}</span>
          <span className="corona-dates-n">
            {whole ? "all " : ""}
            {hi - lo + 1} {hi === lo ? "day" : "days"}
          </span>
        </div>
        {loadingBadge}
      </div>
      {stage && (
        <div className="corona-title">
          <span className="corona-title-name">Humans and Agents in Buzz</span>
        </div>
      )}
    </div>
  );
  // Top left of the drawing, under the title, how the days are shown, as two thin icons: a ring (one day,
  // flat) and receding rings (every day, stacked in 3D). Ink is the one showing, light gray the other.
  const shapeIcon = (k: "day" | "tube", x: number, label: string, art: React.ReactNode) => (
    <g
      className={`corona-shape${shape === k ? " on" : ""}`}
      transform={`translate(${x},${L.ty - TH - 49})`}
      role="button"
      tabIndex={0}
      aria-pressed={shape === k}
      aria-label={label}
      onClick={() => setShape(k)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.stopPropagation(), e.preventDefault(), setShape(k))}
    >
      <title>{label}</title>
      <rect x={-4} y={-14} width={40} height={28} fill="transparent" />
      {art}
    </g>
  );
  const shapes = (
    <g>
      {shapeIcon(
        "day",
        L.tx1 - 70,
        "One day",
        <>
          <path d={spiky(16, 0, 1, 0.92)} />
          <circle cx={16} cy={0} r={3} />
        </>,
      )}
      {shapeIcon(
        "tube",
        L.tx1 - 32,
        "All days, stacked in 3D",
        <>
          {/* rear to front: closer together so the rings cross, the front one darkest */}
          {[0, 1, 2, 3, 4].map((j) => (
            <path key={j} d={spiky(8 + j * 4, -2 + j, 0.5, 0.76 + j * 0.045, (j * 11) % 36)} opacity={[0.22, 0.36, 0.52, 0.72, 1][j]} />
          ))}
        </>,
      )}
    </g>
  );
  if (grid)
    return (
      <figure ref={fig} className={`${cls} corona-has-grid`}>
        <div className="corona-grid-head">{gridHeader}</div>
        <CoronaGrid
          rows={rows}
          total={v.total}
          agent={v.agent}
          scale={v.scale}
          at={at}
          lo={lo}
          hi={hi}
          whole={whole}
          notes={v.notes}
          onRange={(a, b) => {
            setCut(null);
            setRange(a == null || b == null || (a === 0 && b === n - 1) ? null : [rows[a].start, rows[b].start]);
          }}
          onPick={(i) => {
            // Opening a day outside the range widens nothing: it clears the range.
            if (i < lo || i > hi) setRange(null);
            setCut(i);
            posRef.current = i;
            setPos(i);
            setGrid(false);
          }}
        />
      </figure>
    );

  return (
    <figure ref={fig} className={cls}>
      <svg viewBox={`0 0 ${L.w} ${svgH}`} role="img" aria-label={`${fmtDay(day.start)}: ${v.sums.agent[at]} messages by agents, ${v.sums.human[at]} by humans`} tabIndex={0} onKeyDown={keys}>
        <defs>
          {/* Unrotated screen-pixel-exact 8×8 CSS px 45° (`/`) hatch tile: avoids rotated pattern bilinear blur & rainbowing. */}
          <pattern id={`${ids}h`} width={hatchTile} height={hatchTile} patternUnits="userSpaceOnUse">
            <path className="s-hatch s-hatch-strong" fill="none" d={hatchPath} style={{ strokeWidth: hatchStroke }} />
          </pattern>
          <clipPath id={`${ids}a`}>
            <path clipRule="evenodd" d={outer + split} />
          </clipPath>
        </defs>
        {!stage && (
          <>
            <rect className="d-frame" x={12} y={12} width={L.w - 24} height={L.h - 24} />
            <line className="d-frame" x1={12} y1={L.h - 40} x2={L.w - 12} y2={L.h - 40} />
            <line className="d-frame" x1={L.w - 120} y1={L.h - 40} x2={L.w - 120} y2={L.h - 12} />
            <text className="d-title" x={22} y={L.h - 21}>
              Coronagraph · humans and agents posting on a Buzz relay
            </text>
            <text className="d-mono d-soft" x={L.w - 110} y={L.h - 21} fontSize={10}>
              PLATE 05
            </text>
          </>
        )}

        {mix > 0 && <CoronaTube L={L} total={v.total} agent={v.agent} scale={v.scale} agentsEver={v.people.agentsEver} humansEver={v.people.humansEver} popTop={v.popTop} lo={lo} hi={hi} p={p} rows={rows} hatch={`${ids}h`} mix={mix} zone={zone} />}
        {mix === 0 && (
          <>
        {/* The day: humans from the bore out (shaded core), agents flaring beyond them (hatched corona), everyone's edge in ink. */}
        <path className="s-mark" fillRule="evenodd" d={split + bore} />
        <rect x={L.cx - R} y={L.cy - R} width={2 * R} height={2 * R} fill={`url(#${ids}h)`} clipPath={`url(#${ids}a)`} />
        <path className="s-2" d={bore} />
        <DiscDate x={L.cx} y={L.cy} start={day.start} note={noteAt ? noteAlpha : 0} />
        <path className="s-2" d={split} />
        {prev && <path className="s-hidden" d={ring(L.cx, L.cy, (q) => wall(prev[q]))} />}
        <path className="s-1" d={outer} />
        {/* Time: one faint spoke and one label every three hours, all alike. */}
        {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => {
          const a = ang(h * 4);
          const c = Math.cos(a);
          const sn = Math.sin(a);
          return (
            <g key={h}>
              <line className="s-guide" x1={L.cx + c * (BORE + 4)} y1={L.cy + sn * (BORE + 4)} x2={L.cx + c * (R + 10)} y2={L.cy + sn * (R + 10)} />
              <text className="s-value" x={L.cx + c * (R + 28)} y={L.cy + sn * (R + 28) + 3.5} textAnchor="middle">
                {h === 0 ? (zone ? `midnight ${zone}` : "midnight") : h === 12 ? "noon" : `${h % 12} ${h < 12 ? "am" : "pm"}`}
              </text>
            </g>
          );
        })}
        {/* The population, as the 3D fin looks head-on: one line, agents up from the middle and humans
            down, on the fin's scale, with a small label at each end like the hours. */}
        {(() => {
          const x = L.cx + BAR_X + BAR_W / 2;
          const a = num(v.people.agentsEver, p)!;
          const h = num(v.people.humansEver, p)!;
          const ya = L.cy - (a / v.popTop) * BAR_H;
          const yh = L.cy + (h / v.popTop) * BAR_H;
          return (
            <g pointerEvents="none">
              <line className="s-1" x1={x} y1={ya} x2={x} y2={yh} style={{ strokeWidth: 2 }} />
              <line className="s-1" x1={x - 4} y1={L.cy} x2={x + 4} y2={L.cy} />
              <text className="s-value s-halo" x={x} y={ya - 7} textAnchor="middle">
                {Math.round(a).toLocaleString()} {Math.round(a) === 1 ? "agent" : "agents"}
              </text>
              <text className="s-value s-halo" x={x} y={yh + 13} textAnchor="middle">
                {Math.round(h).toLocaleString()} {Math.round(h) === 1 ? "human" : "humans"}
              </text>
            </g>
          );
        })()}

          </>
        )}

        {/* The reading: a fixed table, labels still and values easing between days with the shape. */}
        <g transform={`translate(${L.ix},${L.iy + (L.narrow ? -64 : 22)})`}>
          {/* In 3D the disc is seen at an angle and carries no date, so the reading heads with it. */}
          {tube && (
            <text className="s-head s-mono" x={0} y={84}>
              {new Date(day.start * 1000).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" })}
            </text>
          )}
          {/* One table: each row is everyone, agents or humans; the left columns are that day's messages,
              the right ones the people who have ever posted, up to that day. */}
          <text className="s-name" x={COL.mw} y={106} textAnchor="end">
            messages
          </text>
          <text className="s-name" x={COL.week} y={106} textAnchor="end">
            population
          </text>
          <line className="s-guide" x1={COL.count - 60} y1={112} x2={COL.mw} y2={112} />
          <line className="s-guide" x1={COL.people - 38} y1={112} x2={COL.week} y2={112} />
          {(
            [
              [COL.count, "count"],
              [COL.share, "share"],
              [COL.mw, "vs. wk ago"],
              [COL.people, "count"],
              [COL.week, "vs. wk ago"],
            ] as const
          ).map(([x, t], k) => (
            <text key={k} className="s-value" x={x} y={126} textAnchor="end">
              {t}
            </text>
          ))}
          <line className="s-guide" x1={0} y1={132} x2={COL.week} y2={132} />
          {(
            [
              ["everyone", nums.all, nums.allWas, who.agents.now + who.humans.now, who.agents.was != null && who.humans.was != null ? who.agents.was + who.humans.was : null],
              ["agents", nums.agent, nums.agentWas, who.agents.now, who.agents.was],
              ["humans", nums.human, nums.humanWas, who.humans.now, who.humans.was],
            ] as const
          ).map(([name, count, was, people, peopleWas], i) => (
            <g key={name} transform={`translate(0,${156 + i * 30})`}>
              {name === "agents" ? (
                <rect className="s-2" x={0} y={-12} width={28} height={15} style={{ fill: `url(#${ids}h)` }} />
              ) : name === "humans" ? (
                <rect className="s-mark s-edge" x={0} y={-12} width={28} height={15} />
              ) : (
                <line className="s-1" x1={0} y1={-4} x2={28} y2={-4} />
              )}
              <text className="s-name" x={40} y={0}>
                {name}
              </text>
              <text className="s-num" x={COL.count} y={0} textAnchor="end">
                {Math.round(count).toLocaleString()}
              </text>
              <text className="s-num s-dim" x={COL.share} y={0} textAnchor="end">
                {nums.all ? `${Math.round((count / nums.all) * 100)}%` : "–"}
              </text>
              <text className="s-num s-dim" x={COL.mw} y={0} textAnchor="end">
                {was == null || was < 1 ? "–" : `${count >= was ? "+" : "−"}${Math.abs(Math.round(((count - was) / was) * 100))}%`}
              </text>
              <text className="s-num" x={COL.people} y={0} textAnchor="end">
                {people.toLocaleString()}
              </text>
              <text className="s-num s-dim" x={COL.week} y={0} textAnchor="end">
                {peopleWas == null ? "–" : `+${(people - peopleWas).toLocaleString()}`}
              </text>
            </g>
          ))}
          {!tube && (
            <g transform="translate(0,246)">
              <line className="s-hidden" x1={0} y1={-4} x2={28} y2={-4} />
              <text className="s-value" x={40} y={0}>
                everyone, same day last week
              </text>
            </g>
          )}
          <line className="s-guide" x1={0} y1={262 - lift} x2={COL.week} y2={262 - lift} />
          <text className="s-value" x={0} y={284 - lift}>
            <tspan className="s-num">{ratio == null ? "–" : ratio.toFixed(2)}</tspan> agents for every human in the population
            {ratioWas != null && `, ${ratioWas.toFixed(2)} a week earlier`}
          </text>
          {(tube
            ? [
                "Each day in the range is one ring, stacked oldest to newest.",
                HOURS_AS === "planes" ? `Planes mark every 3 hours through all the days (${zone}).` : `Spikes mark every 3 hours on the solid slice (${zone}).`,
                "The solid slice is the day shown; later days appear as it plays.",
                "Gray inside is humans; the stripes outside are agents.",
                "The fin is the population: agents above, humans below.",
                "Drag to rotate. Double-click to reset.",
              ]
            : [
                `One day, midnight at the top, running clockwise (${zone}).`,
                "The farther out, the more messages in those 15 minutes.",
                "Gray inside is humans; the stripes outside are agents.",
              ]
          ).map((t, k) => (
            <text key={k} className="s-value" x={0} y={EXPLAIN_Y - lift + k * EXPLAIN_GAP}>
              {t}
            </text>
          ))}
          {/* A notable day's findings, one per line, at the foot of the column: the ◆ by the date points here.
              Nothing follows them, so a day without any leaves no gap. */}
          {noteAt && (
            <g opacity={noteAlpha}>
              {noteAt.slice(0, 3).map((x, k) => (
                <g key={k} transform={`translate(0,${EXPLAIN_Y - lift + (tube ? 6 : 3) * EXPLAIN_GAP + 10 + k * 16})`}>
                  <path className="s-1" d="M3.5,-7.5l3.5,3.5l-3.5,3.5l-3.5,-3.5z" />
                  <text className="s-name" x={14} y={0}>
                    {x.text}
                  </text>
                </g>
              ))}
            </g>
          )}
        </g>

        {/* Every day, agents (ink) under humans (gray): drag along it to move the cut. */}
        <rect
          className={`s-pick corona-scrub${dragging ? " dragging" : ""}`}
          x={SX0 - 8}
          y={L.ty - TH - 18}
          width={L.tx1 - SX0 + 16}
          height={TH + 26}
          fill="transparent"
          onPointerDown={scrub}
          onPointerMove={(e) => setHover(dayAt(e.currentTarget.ownerSVGElement!, e.clientX))}
          onPointerLeave={() => setHover(null)}
        >
          <title>Drag to move through the days. Arrow keys step one day (Shift steps a week). Space plays and pauses.</title>
        </rect>
        <line className="s-2" x1={SX0} y1={L.ty} x2={L.tx1} y2={L.ty} />
        {/* A ruler, not a chart: a short tick each day, longer on Mondays, longest at a month's start. */}
        {span.map((d, k) => {
          const i = lo + k;
          const t = new Date(d.start * 1000);
          const h = t.getDate() === 1 ? 12 : t.getDay() === 1 ? 7 : 4;
          return <line key={d.start} className={t.getDate() === 1 ? "s-1" : "s-2"} x1={tx(i)} y1={L.ty} x2={tx(i)} y2={L.ty - h} pointerEvents="none" />;
        })}
        {[...v.notes.keys()]
          .filter((i) => i >= lo && i <= hi)
          .map((i) => (
            <path key={`n${i}`} className={i === at ? "s-1" : "s-2"} d={`M${tx(i).toFixed(1)},${L.ty + 3}l3,3l-3,3l-3,-3z`} pointerEvents="none" />
          ))}
        {/* Leaders only where a label had to move off its ◆; then each label on end, hung from its top. */}
        {callouts
          .filter((c) => Math.abs(c.cx - c.x) > 0.5)
          .map((c) => (
            <path key={`l${c.i}`} className="s-guide" d={`M${c.x.toFixed(1)},${L.ty + 10}V${L.ty + 26}L${c.cx.toFixed(1)},${L.ty + 32}`} pointerEvents="none" />
          ))}
        {callouts.map((c) => (
          <g key={`c${c.i}`} className="corona-callout" pointerEvents="none" opacity={c.i === at ? 1 : 0.85}>
            {c.lines.map((t, k) => (
              <text key={k} className="s-value s-halo" transform={`translate(${(c.cx + k * 11 + 3.5).toFixed(1)},${L.ty + 34}) rotate(-90)`} textAnchor="end">
                {k === 0 && <tspan className="s-name s-mono">{c.date} </tspan>}
                {t}
              </text>
            ))}
          </g>
        ))}
        {ticks.map((i) => (
          <text key={i} className="s-value s-halo" x={tx(i)} y={L.ty + 22} textAnchor={whole ? "middle" : i === lo && ends.length > 1 ? "start" : i === hi && ends.length > 1 ? "end" : "middle"} pointerEvents="none">
            {new Date(rows[i].start * 1000).toLocaleDateString([], ends.includes(i) ? { month: "short", day: "numeric" } : { month: "short" })}
          </text>
        ))}
        {/* Hovering, a faint vertical tracker and its date; the day shown has a line with a grab handle on top. */}
        {hover != null && !dragging && hover !== at && (
          <g pointerEvents="none">
            <line className="corona-track" x1={tx(hover)} y1={L.ty - TH - 4} x2={tx(hover)} y2={L.ty} />
            <text className="s-value s-halo" x={tx(hover)} y={L.ty - TH - 8} textAnchor="middle">
              {new Date(rows[hover].start * 1000).toLocaleDateString([], { month: "short", day: "numeric" })}
            </text>
          </g>
        )}
        <g pointerEvents="none">
          <line className="corona-now" x1={tx(p)} y1={L.ty - TH - 6} x2={tx(p)} y2={L.ty} />
          <rect className="corona-handle" x={tx(p) - 4} y={L.ty - TH - 19} width={8} height={13} rx={2} />
          <path className="corona-grip" d={`M${(tx(p) - 1.5).toFixed(1)},${L.ty - TH - 16}v7M${(tx(p) + 1.5).toFixed(1)},${L.ty - TH - 16}v7`} />
        </g>
        {/* Play and step, as thin line icons like the view switch: light gray at rest, ink on hover or while playing. */}
        <g transform={`translate(${L.tx0 - 3},${L.ty})`}>
          {(
            [
              ["back", "Day before", () => step(-1), <path key="b" d="M9,-6 L3,0 L9,6" />],
              [
                "play",
                playing ? "Pause" : "Play",
                play,
                playing ? (
                  <path key="p" d="M3,-6 V6 M9,-6 V6" />
                ) : (
                  <path key="p" d="M2,-7 L12,0 L2,7 Z" />
                ),
              ],
              ["next", "Day after", () => step(1), <path key="n" d="M3,-6 L9,0 L3,6" />],
            ] as const
          ).map(([k, label, act, art], n) => (
            <g
              key={k}
              className={`corona-ctl${k === "play" && playing ? " on" : ""}`}
              transform={`translate(${n * 28},0)`}
              role="button"
              tabIndex={0}
              aria-label={label}
              aria-pressed={k === "play" ? playing : undefined}
              onClick={act}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.stopPropagation(), e.preventDefault(), act())}
            >
              <title>{label}</title>
              <rect x={-6} y={-12} width={26} height={24} fill="transparent" />
              {art}
            </g>
          ))}
        </g>
        {/* What's on the strip, drawn as native SVG (avoids WebKit <foreignObject> viewBox layer drift). */}
        {/* The row over the strip sits clear of the playhead's handle (its top is TH + 19 up), aligned with the view icons. */}
        <g
          className="corona-dates-svg"
          transform={`translate(${L.tx0},${L.ty - TH - 45})`}
          role="button"
          tabIndex={0}
          aria-label="Choose dates"
          onClick={() => {
            setPlaying(false);
            setGrid(true);
          }}
          onKeyDown={(e) =>
            (e.key === "Enter" || e.key === " ") &&
            (e.stopPropagation(), e.preventDefault(), setPlaying(false), setGrid(true))
          }
        >
          <title>Choose dates</title>
          <rect x={-4} y={-15} width={310} height={22} fill="transparent" />
          <text className="corona-dates-svg-text" x={0} y={0}>
            <tspan className="corona-dates-svg-v">{fmtRange(rows[lo].start, rows[hi].start)}</tspan>
            <tspan className="corona-dates-svg-n" dx={12}>
              {whole ? "all " : ""}
              {hi - lo + 1} {hi === lo ? "day" : "days"}
            </tspan>
            <tspan className="corona-dates-svg-c" dx={12}>
              change dates
            </tspan>
          </text>
        </g>
        {loadingMore && (
          <text className="corona-loading-svg" x={L.tx0 + 312} y={L.ty - TH - 45} pointerEvents="none">
            · loading older days… ({rows.length} loaded)
          </text>
        )}
        <g
          className="corona-key-svg"
          transform={`translate(${L.tx1 - 156},${L.ty - TH - 45})`}
          pointerEvents="none"
        >
          <path className="corona-key-svg-mark" d="M3.5,-7.5l3.5,3.5l-3.5,3.5l-3.5,-3.5z" />
          <text className="corona-key-svg-text" x={12} y={0}>
            notable day
          </text>
        </g>
        {/* Last, so the 3D view's orbit area never sits on top of the switch. */}
        {shapes}
        {/* The title heads the reading column when there is one beside the drawing; else the top margin. */}
        {stage && (
          <text
            className="corona-title-svg"
            x={L.narrow ? L.tx0 : L.ix}
            y={L.narrow ? 44 : L.iy + 64}
          >
            Humans and Agents in Buzz
          </text>
        )}
      </svg>
    </figure>
  );
}

/** The day, set in the occulting disc where the sun would be: the weekday and year small and
 *  tracked out, the month and day between them, and a ◆ under them on a notable day. */
function DiscDate({ x, y, start, note = 0, k = 1 }: { x: number; y: number; start: number; note?: number; k?: number }) {
  const d = new Date(start * 1000);
  return (
    <g pointerEvents="none" transform={`translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${k.toFixed(3)})`}>
      <text className="corona-disc-cap" y={-17} textAnchor="middle">
        {WEEKDAY[d.getDay()]}
      </text>
      <text className="corona-disc-day" y={6} textAnchor="middle">
        {d.toLocaleDateString([], { month: "short" })} {d.getDate()}
      </text>
      <text className="corona-disc-cap" y={22} textAnchor="middle">
        {d.getFullYear()}
      </text>
      {note > 0 && <path className="s-1" d="M0,29l3,3l-3,3l-3,-3z" opacity={note} />}
    </g>
  );
}

/** The tube: every day in the range as a ring, stacked oldest at the back, drawn as lines, with
 *  one line along it every three hours. The slice (the day under the cut) is filled where it sits
 *  in the tube; days past it are not drawn, so moving the cut builds the tube up to that day. Drag
 *  to orbit; double-click resets the view. */
// Hours in 3D as planes through the whole tube or as spikes at the slice; ?#corona-hours=planes for the planes.
const HOURS_AS = typeof location !== "undefined" && /corona-hours=planes/.test(location.hash) ? "planes" : "spikes";

function CoronaTube({ L, total, agent, scale, agentsEver, humansEver, popTop, lo, hi, p, rows, hatch, mix = 1, zone }: { L: Layout; total: number[][]; agent: number[][]; scale: number; agentsEver: number[]; humansEver: number[]; popTop: number; lo: number; hi: number; p: number; rows: DayRow[]; hatch: string; mix?: number; zone: string }) {
  // mix runs 0 (the flat day, seen head-on) to 1 (the tube): the camera turns to face the slice,
  // the slice slides to the front and grows to the day's size, and the other days fade out.
  const e = mix * mix * (3 - 2 * mix);
  const HOME = { yaw: 0.75, pitch: -0.5 };
  const [cam, setCam] = React.useState(HOME);
  const LEN = 540;
  const K = 1 + (0.56 - 1) * e;
  const F = 720;
  const wall = (c: number) => BORE + reach(c, scale) * WALL;
  const zAt = (i: number) => (hi > lo ? (i - lo) / (hi - lo) - 0.5 : 0) * LEN;
  const z = (i: number) => zAt(i) - zAt(p) * (1 - e);
  const cy = Math.cos(cam.yaw * e);
  const sy = Math.sin(cam.yaw * e);
  const cp = Math.cos(cam.pitch * e);
  const sp = Math.sin(cam.pitch * e);
  // Depth toward the viewer is negative z2; nearer things draw bigger and on top.
  const depth = (x: number, y: number, zz: number) => y * sp + (-x * sy + zz * cy) * cp;
  const proj = (x: number, y: number, zz: number): [number, number] => {
    const x1 = x * cy + zz * sy;
    const z1 = -x * sy + zz * cy;
    const y2 = y * cp - z1 * sp;
    const z2 = -(y * sp + z1 * cp);
    const s = F / (F + z2);
    return [L.cx - 20 * e + K * x1 * s, L.cy - 50 * e + K * y2 * s];
  };
  const pt = (q: number, r: number, zz: number) => {
    const a = ang(q + 0.5);
    return proj(Math.cos(a) * r, Math.sin(a) * r, zz);
  };
  const path = (pts: [number, number][], close = true) => pts.map(([x, y], k) => `${k ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("") + (close ? "Z" : "");
  const ringAt = (r: (q: number) => number, zz: number) => path(Array.from({ length: SLOTS }, (_, q) => pt(q, r(q), zz)));
  // The population bar as a shape along the tube: a flat fin beside it, agents above the axis
  // and humans below, from the first day to the slice, with the slice's own bar drawn solid.
  const popAt = (a: number[], x: number) => a[Math.floor(x)] + ((a[Math.min(a.length - 1, Math.floor(x) + 1)] ?? 0) - a[Math.floor(x)]) * (x - Math.floor(x));
  const fin = (a: number[], sign: number) => {
    const top: [number, number][] = [];
    for (let i = lo; i <= Math.min(hi, Math.floor(p)); i++) top.push(proj(BAR_X + BAR_W / 2, (sign * a[i] / popTop) * BAR_H, z(i)));
    top.push(proj(BAR_X + BAR_W / 2, (sign * popAt(a, p) / popTop) * BAR_H, z(p)));
    return path([...top, proj(BAR_X + BAR_W / 2, 0, z(p)), proj(BAR_X + BAR_W / 2, 0, z(lo))]);
  };
  const cut = Math.floor(p);
  const days: { i: number; d: string; s: string }[] = [];
  // Each day passed keeps its spikes, so the hours trail back along the tube.
  const spikesAt = (zz: number) => {
    return [0, 12, 24, 36, 48, 60, 72, 84].map((q) => { const [x0, y0] = pt(q - 0.5, BORE + 4, zz); const [x1, y1] = pt(q - 0.5, BORE + WALL + 14, zz); return `M${x0.toFixed(1)},${y0.toFixed(1)}L${x1.toFixed(1)},${y1.toFixed(1)}`; }).join("");
  };
  // Only the days played so far; the tube grows toward the far end as the playback goes.
  for (let i = lo; i <= Math.min(hi, cut); i++) days.push({ i, d: ringAt((q) => wall(total[i][q]), z(i)), s: spikesAt(z(i)) });
  const tot = blend(total, p)!;
  const ag = blend(agent, p)!;
  const zp = z(p);
  // With the flipped sign in proj, larger depth() is nearer the viewer.
  const behind = (i: number) => depth(0, 0, z(i)) <= depth(0, 0, zp);
  const farFirst = (a: { i: number }, b: { i: number }) => depth(0, 0, z(a.i)) - depth(0, 0, z(b.i));
  // Along the tube every three hours, on the days up to the cut and then to the slice.
  const generators = [0, 12, 24, 36, 48, 60, 72, 84].map((q) => {
    const pts: [number, number][] = [];
    for (let i = lo; i <= Math.min(hi, cut); i++) pts.push(pt(q, wall(total[i][q]), z(i)));
    pts.push(pt(q, wall(tot[q]), zp));
    return path(pts, false);
  });
  // The hours: eight half-planes out from the axis, each with its label at the slice. Those on the
  // far side of the axis draw first, so the rings and the slice cover them; the near ones draw last,
  // on a paper veil, so they cover what is behind them.
  const PR = BORE + WALL * 0.62;
  const hours = [0, 12, 24, 36, 48, 60, 72, 84].map((q) => {
    const a = ang(q);
    const near = depth(Math.cos(a) * PR, Math.sin(a) * PR, zp) > depth(0, 0, zp);
    const z0 = z(lo) - 40;
    const z1 = z(hi) + 40;
    const h = q / 4;
    const [x, y] = pt(q - 0.5, PR + 18, zp);
    return {
      near,
      el: (
        <g key={q}>
          <path className={`corona-plane${near ? " near" : ""}`} d={path([proj(0, 0, z0), proj(0, 0, z1), pt(q - 0.5, PR, z1), pt(q - 0.5, PR, z0)])} />
          <text className="s-value s-halo" x={x} y={y + 3} textAnchor="middle">
            {h === 0 ? (zone ? `midnight ${zone}` : "midnight") : h === 12 ? "noon" : `${h % 12} ${h < 12 ? "am" : "pm"}`}
          </text>
        </g>
      ),
    };
  });
  const asSpikes = HOURS_AS !== "planes";
  const backHours = asSpikes ? [] : hours.filter((h) => !h.near).map((h) => h.el);
  const frontHours = asSpikes ? [] : hours.filter((h) => h.near).map((h) => h.el);
  // Or the hours as spikes: one line out from the axis at the slice, past the tallest wall, labeled at its tip.
  const SR = BORE + WALL + 14;
  const spikes = [0, 12, 24, 36, 48, 60, 72, 84].map((q) => {
    const h = q / 4;
    // From the edge of the occulting disc, never across it; flat, they settle into the day's spokes.
    const [x0, y0] = pt(q - 0.5, BORE + 4, zp);
    const [x1, y1] = pt(q - 0.5, SR - 4 * (1 - e), zp);
    const [x, y] = pt(q - 0.5, SR + 14 + 2 * e, zp);
    return (
      <g key={q}>
        <line className="corona-spike" x1={x0} y1={y0} x2={x1} y2={y1} style={{ strokeOpacity: 0.14 + 0.36 * e, strokeWidth: 1 - 0.4 * e }} />
        <text className="s-value s-halo" x={x} y={y + 3} textAnchor="middle">
          {h === 0 ? (zone ? `midnight ${zone}` : "midnight") : h === 12 ? "noon" : `${h % 12} ${h < 12 ? "am" : "pm"}`}
        </text>
      </g>
    );
  });
  const drag = (e: React.PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const k = L.w / box.width;
    let x0 = e.clientX;
    let y0 = e.clientY;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) * k;
      const dy = (ev.clientY - y0) * k;
      x0 = ev.clientX;
      y0 = ev.clientY;
      setCam((c) => ({ yaw: c.yaw + dx * 0.008, pitch: Math.max(-1.5, Math.min(1.5, c.pitch - dy * 0.008)) }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const end = (i: number, dz: number) => {
    const [x, y] = proj(0, 0, z(i) + dz);
    return (
      <text className="s-value s-halo" x={x} y={y + 3} textAnchor="middle">
        {new Date(rows[i].start * 1000).toLocaleDateString([], { month: "short", day: "numeric" })}
      </text>
    );
  };
  return (
    <g>
      <rect className="corona-orbit" x={20} y={TOP + 10} width={L.narrow ? L.w - 40 : L.ix - 30} height={(L.narrow ? L.iy - 30 : L.ty - TH - 60) - TOP} fill="transparent" onPointerDown={drag} onDoubleClick={() => setCam(HOME)}>
        <title>Drag to rotate. Double-click to reset.</title>
      </rect>
      <g pointerEvents="none">
        {backHours}
        {/* The date line: the tube's axis, oldest day at one end and newest at the other. */}
        <path className="corona-dateline" d={path([proj(0, 0, z(lo) - 40), proj(0, 0, z(hi) + 40)], false)} opacity={e} />
        {/* Painter's order: the rings behind the slice, then the slice, then the rings in front of it. */}
        {days.filter((d) => behind(d.i)).sort(farFirst).map((d) => (
          <g key={d.i}>
            <path className="corona-ring" d={d.d} style={{ strokeOpacity: 0.2 * e }} />
            {asSpikes && <path className="corona-spike past" d={d.s} opacity={e} />}
          </g>
        ))}
        {generators.map((d, k) => (
          <path key={k} className="s-2" d={d} opacity={e} />
        ))}
        <g opacity={e}>
          <path className="corona-fin agents" d={fin(agentsEver, -1)} style={{ fill: `url(#${hatch})` }} />
          <path className="corona-fin humans" d={fin(humansEver, 1)} />
        </g>
        {/* The day's own line, its zero tick and its labels stay at full strength through the morph,
            landing exactly on the flat view's line. */}
        <g>
          <path className="s-1" d={path([proj(BAR_X + BAR_W / 2, (-popAt(agentsEver, p) / popTop) * BAR_H, z(p)), proj(BAR_X + BAR_W / 2, (popAt(humansEver, p) / popTop) * BAR_H, z(p))], false)} style={{ strokeWidth: 2 }} />
          <path className="s-1" d={path([proj(BAR_X + BAR_W / 2 - 4, 0, z(p)), proj(BAR_X + BAR_W / 2 + 4, 0, z(p))], false)} />
          {(
            [
              ["agent", "agents", -popAt(agentsEver, p), -7],
              ["human", "humans", popAt(humansEver, p), 13],
            ] as const
          ).map(([singular, plural, c, dy]) => {
            const [x, y] = proj(BAR_X + BAR_W / 2, (c / popTop) * BAR_H, z(p));
            const count = Math.round(Math.abs(c));
            return (
              <text key={plural} className="s-value s-halo" x={x} y={y + dy} textAnchor="middle">
                {count.toLocaleString()} {count === 1 ? singular : plural}
              </text>
            );
          })}
        </g>
        {/* The slice, on a paper ground that dims the rings behind it. */}
        {(() => {
          const sliceOuterR = (q: number) => wall(tot[q]);
          const sliceSplitR = (q: number) =>
            areaSplitRadius(BORE, sliceOuterR(q), tot[q] > 0 ? (tot[q] - ag[q]) / tot[q] : 0);
          const sliceOuter = ringAt(sliceOuterR, zp);
          const sliceSplit = ringAt(sliceSplitR, zp);
          const sliceBore = ringAt(() => BORE, zp);
          return (
            <>
              <path className="corona-slice" d={sliceOuter} />
              <path className="s-mark" fillRule="evenodd" d={sliceSplit + sliceBore} />
              <path fillRule="evenodd" d={sliceOuter + sliceSplit} style={{ fill: `url(#${hatch})` }} />
              <path className="s-2" d={sliceBore} />
              <path className="s-2" d={sliceSplit} />
              <path className="s-1" d={sliceOuter} />
            </>
          );
        })()}
        {asSpikes && spikes}
        {days.filter((d) => !behind(d.i)).sort(farFirst).map((d) => (
          <g key={d.i}>
            <path className="corona-ring" d={d.d} style={{ strokeOpacity: 0.2 * e }} />
            {asSpikes && <path className="corona-spike past" d={d.s} opacity={e} />}
          </g>
        ))}
        {/* Where rings in front cover the slice, its edge still shows as a dashed hidden line, as in a drafting. */}
        {days.some((d) => !behind(d.i)) && <path className="s-hidden" d={ringAt((q) => wall(tot[q]), zp)} opacity={e} />}
        {frontHours}
        <g opacity={e}>
          {end(lo, -95)}
          {hi > lo && end(hi, 95)}
        </g>
      </g>
    </g>
  );
}

/** Every day's corona in a calendar, Monday to Sunday across, oldest week at the top, all on the
 *  one scale of the single view. Pick the timeline's range like a hotel stay: click the first day,
 *  then the last; double-click a day to open it. */
function CoronaGrid({
  rows,
  total,
  agent,
  scale,
  at,
  lo,
  hi,
  whole,
  notes,
  onRange,
  onPick,
}: {
  rows: DayRow[];
  total: number[][];
  agent: number[][];
  scale: number;
  at: number;
  lo: number;
  hi: number;
  whole: boolean;
  notes: Map<number, Note[]>;
  onRange(a: number | null, b: number | null): void;
  onPick(i: number): void;
}) {
  const ids = React.useId().replace(/:/g, "");
  // A small bore here, so each little corona is mostly flare rather than an empty hole.
  const B = 18;
  const G = 100;
  const R = B + G;
  // Square-root so quiet days still read and the busiest only just reach past their own square.
  const wall = (c: number) => B + reach(c, scale) * G;
  const Z = R / 1.1;
  // A calendar month per block, Monday first; days before the history starts stay blank.
  const months = React.useMemo(() => {
    const out: { key: string; label: string; lead: number; days: (number | null)[]; total: number; agent: number }[] = [];
    const byDate = new Map(rows.map((d, i) => [new Date(d.start * 1000).toDateString(), i]));
    if (!rows.length) return out;
    const first = new Date(rows[0].start * 1000);
    const last = new Date(rows.at(-1)!.start * 1000);
    for (let m = new Date(first.getFullYear(), first.getMonth(), 1); m <= last; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
      const len = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
      const days: (number | null)[] = [];
      let total = 0;
      let ag = 0;
      for (let d = 1; d <= len; d++) {
        const i = byDate.get(new Date(m.getFullYear(), m.getMonth(), d).toDateString()) ?? null;
        days.push(i);
        if (i != null) {
          total += rows[i].total;
          ag += sum(rows[i].agent);
        }
      }
      out.push({ key: `${m.getFullYear()}-${m.getMonth()}`, label: m.toLocaleDateString([], { month: "long" }), lead: (m.getDay() + 6) % 7, days, total, agent: ag });
    }
    return out;
  }, [rows]);
  // The first day picked, waiting for the last; while it waits the range follows the pointer.
  const [anchor, setAnchor] = React.useState<number | null>(null);
  const [hover, setHover] = React.useState<number | null>(null);
  // The range before the clicks of a double-click, so opening a day doesn't also pick it.
  const before = React.useRef<{ lo: number; hi: number; whole: boolean; t: number }>({ lo, hi, whole, t: 0 });
  React.useEffect(() => {
    if (anchor == null) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setAnchor(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [anchor]);
  const end = anchor == null ? null : hover ?? anchor;
  const [a, b] = anchor == null ? [lo, hi] : [Math.min(anchor, end!), Math.max(anchor, end!)];
  const showsAll = anchor == null && whole;
  const click = (i: number) => {
    const now = performance.now();
    if (now - before.current.t > 500) before.current = { lo, hi, whole, t: now };
    else before.current.t = now;
    if (anchor == null) setAnchor(i);
    else {
      onRange(Math.min(anchor, i), Math.max(anchor, i));
      setAnchor(null);
    }
  };
  const open = (i: number, was = { lo, hi, whole }) => {
    setAnchor(null);
    if (was.whole || i < was.lo || i > was.hi) onRange(null, null);
    else onRange(was.lo, was.hi);
    onPick(i);
  };
  const day = (i: number, o?: Intl.DateTimeFormatOptions) => new Date(rows[i].start * 1000).toLocaleDateString([], o ?? { month: "short", day: "numeric" });
  const noted = [...notes.entries()].sort((x, y) => x[0] - y[0]);
  return (
    <div className={`corona-grid${anchor != null ? " picking" : ""}`}>
      <svg className="corona-defs" width={0} height={0} aria-hidden>
        <defs>
          <pattern id={`${ids}g`} width={6} height={6} patternUnits="userSpaceOnUse">
            <path
              className="s-hatch s-hatch-strong"
              fill="none"
              d="M-1.5 1.5L1.5 -1.5M-1.5 7.5L7.5 -1.5M4.5 7.5L7.5 4.5"
            />
          </pattern>
        </defs>
      </svg>
      <div className="corona-range">
        <span className="corona-range-hint">
          {anchor == null ? (
            "Click a start day, then an end day. Double-click a day to open it."
          ) : (
            <>
              <span className="corona-range-dates">
                {day(a)} – {day(b)}
              </span>
              <span className="corona-range-n">
                {b - a + 1} {b === a ? "day" : "days"}
              </span>
              {" · Now click an end day, or press Esc to cancel."}
            </>
          )}
        </span>
        <button
          type="button"
          className="corona-everyday-btn"
          disabled={showsAll}
          onClick={() => {
            setAnchor(null);
            onRange(null, null);
          }}
        >
          Every day
        </button>
      </div>
      <div className="corona-body">
        <div className={`corona-months${showsAll ? "" : " ranged"}`} onPointerLeave={() => setHover(null)}>
          {months.map((m) => (
            <section key={m.key} className="corona-month">
              <header>
                <span className="corona-month-name">{m.label}</span>
                <span className="corona-month-sum">
                  {m.total.toLocaleString()} · {m.total ? Math.round((m.agent / m.total) * 100) : 0}% agents
                </span>
              </header>
              <div className="corona-month-days">
                {["M", "T", "W", "T", "F", "S", "S"].map((d, k) => (
                  <span key={k} className="corona-month-dow">
                    {d}
                  </span>
                ))}
                {Array.from({ length: m.lead }, (_, k) => (
                  <span key={`b${k}`} />
                ))}
                {m.days.map((i, k) => {
                  if (i == null)
                    return (
                      <span key={k} className="corona-cell none">
                        <span>{k + 1}</span>
                      </span>
                    );
                  const outerR = (q: number) => wall(total[i][q]);
                  const splitR = (q: number) =>
                    areaSplitRadius(B, outerR(q), total[i][q] > 0 ? (total[i][q] - agent[i][q]) / total[i][q] : 0);
                  const outer = ring(0, 0, outerR);
                  const split = ring(0, 0, splitR);
                  const borePath = circle(0, 0, B);
                  const hatchSpan = 2.4 * Z;
                  const agentClip =
                    normalizedRing(0.5, 0.5, hatchSpan, outerR) +
                    normalizedRing(0.5, 0.5, hatchSpan, splitR);
                  const d = rows[i];
                  const note = notes.get(i);
                  const inside = i >= a && i <= b;
                  // One continuous outline round the range: each chosen day draws the sides where its neighbor isn't chosen.
                  const has = (n: number) => {
                    const j = m.days[n];
                    return j != null && j >= a && j <= b;
                  };
                  const col = (m.lead + k) % 7;
                  const edge =
                    !showsAll && inside
                      ? [!has(k - 7) && "e-t", !(col < 6 && has(k + 1)) && "e-r", !has(k + 7) && "e-b", !(col > 0 && has(k - 1)) && "e-l"].filter(Boolean).join(" ")
                      : "";
                  const c = [
                    "corona-cell",
                    inside ? "in" : "out",
                    edge,
                    !showsAll && i === a ? "first" : "",
                    !showsAll && i === b ? "last" : "",
                    i === at ? "on" : "",
                    note ? "noted" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <button
                      key={k}
                      className={c}
                      onClick={() => click(i)}
                      onDoubleClick={() => open(i, before.current)}
                      onPointerEnter={() => setHover(i)}
                      title={`${fmtDay(d.start)} · ${d.total.toLocaleString()} messages${note ? "\n◆ " + note.map((x) => x.text).join("\n◆ ") : ""}`}
                    >
                      <svg aria-hidden>
                        <clipPath id={`${ids}c${i}`} clipPathUnits="objectBoundingBox">
                          <path clipRule="evenodd" d={agentClip} />
                        </clipPath>
                        <rect
                          x="-10%"
                          y="-10%"
                          width="120%"
                          height="120%"
                          style={{ fill: `url(#${ids}g)` }}
                          clipPath={`url(#${ids}c${i})`}
                        />
                        <svg viewBox={`${-Z} ${-Z} ${2 * Z} ${2 * Z}`} width="100%" height="100%" overflow="visible">
                          <path className="s-mark" fillRule="evenodd" d={split + borePath} />
                          <path className="s-2 corona-ns" d={borePath} />
                          <path className="s-2 corona-ns" d={split} />
                          <path className="s-1 corona-ns" d={outer} />
                        </svg>
                      </svg>
                      <span>{k + 1}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
        {noted.length > 0 && (
          <aside className="corona-notes">
            <header>
              <span className="corona-month-name">Notable days</span>
              <span className="corona-month-sum">◆ found automatically</span>
            </header>
            <div className="corona-notes-list">
              {noted.map(([i, t]) => (
                <button key={i} className={i >= a && i <= b ? undefined : "out"} onClick={() => open(i)} title={t.map((x) => x.text).join("\n")}>
                  <span className="corona-notes-day">{day(i)}</span>
                  <span className="corona-notes-t">
                  {t.map((x) => (
                    <span key={x.tag}>{x.text}</span>
                  ))}
                </span>
                </button>
              ))}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

/** The standalone Art piece: the same section, full stage, pure black and white, looping. */
export function CoronagraphVignette() {
  return (
    <div className="corona-stage">
      <SectionPlate stage />
      <NostrCard title="kind 9 · chat messages" tag="kind 9 · chat messages · counted in 15-minute buckets" kinds={[{ kind: 9, name: "Chat messages", note: "an auth tag marks an agent" }]}>
        Only times and authors are counted, never message text.
      </NostrCard>
    </div>
  );
}
