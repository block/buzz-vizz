// Data model, calendar layout, notable-day detector, and polar geometry helpers
// for Buzz Vizz Small Multiples (time-grid calendar with pluggable daily cell renderers).
import { FINE_SLOTS, SLOTS, type DayRow } from "./art-drafting-history";
import { midnight, sum } from "./art-drafting-lib";

export type MultiplesScaleMode = "shared" | "per-day";
export type MultiplesOrder = "newest" | "oldest";
export type MultiplesColumns = "auto" | 1 | 2 | 3;
export type MultiplesLayout = "grid" | "calendar" | "flipbook";
export type MultiplesDateRange = "14d" | "30d" | "60d" | "90d" | "all";
/** Spatial density tier (0 = tightest overview, 3 = largest close-up) for zoom-adaptive renderers. */
export type MultiplesDetailTier = 0 | 1 | 2 | 3;

export const MULTIPLES_DATE_RANGE_DAYS: Record<MultiplesDateRange, number | null> = {
  "14d": 14,
  "30d": 30,
  "60d": 60,
  "90d": 90,
  all: null,
};

export type NotableNote = {
  text: string;
  tag: string;
};

export type MultiplesDay = {
  index: number;
  start: number;
  dayKey: string;
  isToday: boolean;
  row: DayRow;
  /** Circularly smoothed 96 quarter-hour total counts (human + agent). */
  smoothedTotal: number[];
  /** Circularly smoothed 96 quarter-hour agent counts. */
  smoothedAgent: number[];
  /** Raw 96 quarter-hour (15-minute) kind: 9 chat message counts (all authors combined). */
  rawSlotTotal: number[];
  /** Raw 48 half-hour (30-minute) kind: 9 chat message counts (always derived from 15m slots). */
  raw30mTotal: number[];
  /** Raw 144 ten-minute kind: 9 chat message counts when 5-minute data is available. */
  raw10mTotal: number[] | null;
  /** Raw 288 five-minute kind: 9 chat message counts when `row.human5m` + `row.agent5m` are present. */
  raw5mTotal: number[] | null;
  /** Number of 15-minute slots (0..96) with at least one kind: 9 chat message. */
  activeSlotCount: number;
  /** Number of 5-minute slots (0..288) with at least one kind: 9 chat message when 5m data is present. */
  active5mCount: number;
  totalCount: number;
  agentCount: number;
  humanCount: number;
  distinctHumans: number;
  distinctAgents: number;
  /** Maximum smoothed 15-minute total count within this day (>= 1). */
  peakSlotCount: number;
  /** Quarter-hour index (0..95) with the largest raw message count. */
  busiestSlot: number;
  busiestSlotRaw: number;
  /** Peak raw 30m, 10m, and 5m counts within this day. */
  peak30mRaw: number;
  peak10mRaw: number;
  peak5mRaw: number;
  /** Five-minute index (0..287) with the largest raw message count. */
  busiest5mSlot: number;
  /** Index into `dataset.days` for the same weekday 7 days earlier, if present. */
  prevWeekIdx: number | null;
  notables: NotableNote[];
};

export type MultiplesDataset = {
  days: MultiplesDay[];
  /** True when at least one day in this dataset includes exact 5-minute (288-slot) kind: 9 counts. */
  hasFineSlots: boolean;
  /** Shared ceiling across all days (maximum smoothed quarter-hour total, >= 1). */
  globalScale: number;
  /** Shared raw 30-minute ceiling across all loaded days (95th percentile of active blocks, >= 1). */
  globalRaw30mScale: number;
  /** Shared raw 15-minute ceiling across all loaded days (95th percentile of active blocks, >= 1). */
  globalRawSlotScale: number;
  /** Shared raw 10-minute ceiling across all loaded days (95th percentile of active blocks, >= 1). */
  globalRaw10mScale: number;
  /** Shared raw 5-minute ceiling across all loaded days (95th percentile of active blocks, >= 1). */
  globalRaw5mScale: number;
  /** Map of day index -> automatically detected notable findings. */
  notesByIndex: Map<number, NotableNote[]>;
  totalMessages: number;
  totalAgentMessages: number;
  totalHumanMessages: number;
};

export type CalendarMonthBlock = {
  key: string;
  year: number;
  month: number;
  label: string;
  /** Number of Monday-first leading blanks before day 1 (0 = Mon, 6 = Sun). */
  lead: number;
  /** One entry per calendar day of the month (1..daysInMonth): index into `dataset.days` or null. */
  days: (number | null)[];
  total: number;
  agent: number;
  human: number;
  activeDays: number;
};

export type RangeSummary = {
  lo: number;
  hi: number;
  dayCount: number;
  total: number;
  agent: number;
  human: number;
  avgPerDay: number;
  agentSharePct: number;
};

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function localDayKey(startSec: number): string {
  const d = new Date(startSec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Circular 3-tap binomial smoothing (1-2-1 / 4) across 96 quarter-hour slots (wraps at midnight). */
export function smoothSlots(a: ArrayLike<number>): number[] {
  const out = new Array<number>(SLOTS);
  for (let q = 0; q < SLOTS; q++) {
    out[q] = (a[(q + SLOTS - 1) % SLOTS] + 2 * a[q] + a[(q + 1) % SLOTS]) / 4;
  }
  return out;
}

/**
 * Square-root radial reach in [0, 1] matching Coronagraph: quiet days remain legible
 * (a quarter of peak reaches halfway) while the busiest slot touches the rim without clipping.
 */
export function reach(count: number, ceiling: number): number {
  if (ceiling <= 0) return 0;
  return Math.sqrt(Math.max(0, Math.min(1, count / ceiling)));
}

/**
 * Exact area-proportional split radius inside an annulus `[bore, rOuter]` so an inner group
 * with share `innerShare ∈ [0, 1]` occupies literally `innerShare` of the painted ring area
 * (`(rSplit² - bore²) / (rOuter² - bore²) === innerShare`) instead of getting inflated by `sqrt()`.
 */
export function areaSplitRadius(bore: number, rOuter: number, innerShare: number): number {
  if (rOuter <= bore) return bore;
  const f = Math.max(0, Math.min(1, innerShare));
  return Math.sqrt(bore * bore + f * (rOuter * rOuter - bore * bore));
}

/** Angle in radians for a 15-minute slot (0..95): midnight at 12 o'clock, clockwise. */
export function slotAngle(q: number): number {
  return (q / SLOTS) * Math.PI * 2 - Math.PI / 2;
}

/** Closed polar SVG path through one radius per quarter-hour slot. */
export function ringPath(cx: number, cy: number, radiusAt: (q: number) => number): string {
  let d = "";
  for (let q = 0; q < SLOTS; q++) {
    const a = slotAngle(q + 0.5);
    const r = radiusAt(q);
    d += `${q ? "L" : "M"}${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`;
  }
  return d + "Z";
}

/** Full circle SVG path centered at (cx, cy) with radius r. */
export function circlePath(cx: number, cy: number, r: number): string {
  return `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function isWeekday(startSec: number): boolean {
  const dow = new Date(startSec * 1000).getDay();
  return dow > 0 && dow < 6;
}

function fmtN(x: number): string {
  return Math.round(x).toLocaleString();
}

/**
 * Automatically detect notable days directly from counts (ported from Coronagraph's `notables()`):
 * - New record ("busiest so far") after the first 2 weeks (+20% over prior peak)
 * - Human spike (>= 2.5× local 14-day median) while agents stay flat (< 1.3× median)
 * - Quiet weekday (< 45% of nearby weekday median)
 * - First night agents sent > 1,000 messages before 6 am
 * - Full-week weekday step-up (>= 1.6× the busier of the two prior full weeks)
 */
export function detectNotableDays(
  rows: DayRow[],
  sums: { all: number[]; agent: number[]; human: number[] },
  options?: { ignoreTodayIndex?: number | null },
): Map<number, NotableNote[]> {
  const out = new Map<number, NotableNote[]>();
  const ignoreIdx = options?.ignoreTodayIndex ?? null;
  const add = (i: number, text: string, tag: string) => {
    out.set(i, [...(out.get(i) ?? []), { text, tag }]);
  };

  let best = 0;
  let night = false;

  rows.forEach((d, i) => {
    const all = sums.all[i];
    if (i >= 14 && all > best * 1.2) {
      add(i, `busiest day so far: ${fmtN(all)} messages`, "busiest so far");
    }
    best = Math.max(best, all);
    if (i < 7) return;

    const near = (arr: number[], k: number) =>
      arr.slice(Math.max(0, i - k), i + k + 1).filter((_, j) => j !== Math.min(i, k));
    const h = median(near(sums.human, 7));
    const a = median(near(sums.agent, 7));
    if (h > 0 && sums.human[i] > h * 2.5 && sums.agent[i] < a * 1.3) {
      add(i, `humans posted ${(sums.human[i] / h).toFixed(1)}× their usual; agents didn't`, "human spike");
    }

    // Don't flag an incomplete live "today" as a quiet weekday.
    if (i !== ignoreIdx && isWeekday(d.start)) {
      const wk: number[] = [];
      for (let j = Math.max(0, i - 14); j <= Math.min(rows.length - 1, i + 14); j++) {
        if (j !== i && j !== ignoreIdx && isWeekday(rows[j].start)) wk.push(sums.all[j]);
      }
      const m = median(wk);
      if (m > 0 && all < m * 0.45) {
        add(i, `quiet weekday: ${Math.round((all / m) * 100)}% of a normal one`, "quiet");
      }
    }

    if (!night) {
      let early = 0;
      for (let q = 0; q < 24; q++) early += d.agent[q];
      if (early > 1000) {
        night = true;
        add(i, "first night agents sent 1,000 messages before 6 am", "agents busy overnight");
      }
    }
  });

  // Full weeks whose weekdays averaged >= 1.6× the busier of the two prior full weeks.
  const weeks = new Map<number, number[]>();
  rows.forEach((d, i) => {
    if (i === ignoreIdx || !isWeekday(d.start)) return;
    const dt = new Date(d.start * 1000);
    dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    const k = midnight(dt.getTime() / 1000);
    weeks.set(k, [...(weeks.get(k) ?? []), i]);
  });

  const full: number[] = [];
  for (const dayIndices of weeks.values()) {
    if (dayIndices.length < 5) continue;
    const mean = dayIndices.reduce((t, i) => t + sums.all[i], 0) / dayIndices.length;
    const was = full.length ? Math.max(...full.slice(-2)) : 0;
    if (was && mean >= was * 1.6) {
      add(
        dayIndices[0],
        `weekday traffic jumped ${(mean / was).toFixed(1)}× over the two weeks before`,
        `busier week, ${(mean / was).toFixed(1)}×`,
      );
    }
    full.push(mean);
  }

  return out;
}

/**
 * Assemble the Small Multiples dataset from completed `dayHistory` rows.
 * By default, excludes the incomplete current day (`start >= todayStart`) so every cell,
 * poster, and flipbook card shows a complete 24-hour rendering. Leading empty days are trimmed.
 */
export function buildMultiplesDataset(
  historyDays: DayRow[],
  todayRow: DayRow | null = null,
  options?: { firstSec?: number | null; nowSec?: number; includeToday?: boolean },
): MultiplesDataset {
  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const todayStart = midnight(nowSec);
  const todayKey = localDayKey(todayStart);
  const firstSec = options?.firstSec ?? null;
  const includeToday = options?.includeToday ?? false;

  const byKey = new Map<string, DayRow>();
  for (const row of historyDays) {
    if (firstSec != null && row.start < firstSec) continue;
    if (row.start >= todayStart) continue;
    byKey.set(localDayKey(row.start), row);
  }
  if (includeToday && todayRow && todayRow.total > 0) {
    byKey.set(localDayKey(todayRow.start), todayRow);
  }

  const orderedRows = [...byKey.values()].sort((a, b) => a.start - b.start);
  while (orderedRows.length > 0 && orderedRows[0].total === 0) {
    orderedRows.shift();
  }

  if (orderedRows.length === 0) {
    return {
      days: [],
      hasFineSlots: false,
      globalScale: 1,
      globalRaw30mScale: 1,
      globalRawSlotScale: 1,
      globalRaw10mScale: 1,
      globalRaw5mScale: 1,
      notesByIndex: new Map(),
      totalMessages: 0,
      totalAgentMessages: 0,
      totalHumanMessages: 0,
    };
  }

  const allSums: number[] = [];
  const agentSums: number[] = [];
  const humanSums: number[] = [];
  let ignoreTodayIdx: number | null = null;

  const indexByKey = new Map<string, number>();
  orderedRows.forEach((row, idx) => {
    const key = localDayKey(row.start);
    indexByKey.set(key, idx);
    if (key === todayKey) ignoreTodayIdx = idx;
    const ag = sum(row.agent);
    const hu = sum(row.human);
    const tot = row.total || ag + hu;
    allSums.push(tot);
    agentSums.push(ag);
    humanSums.push(hu);
  });

  const notesByIndex = detectNotableDays(
    orderedRows,
    { all: allSums, agent: agentSums, human: humanSums },
    { ignoreTodayIndex: ignoreTodayIdx },
  );

  let globalScale = 1;
  let hasFineSlots = false;
  let totalMessages = 0;
  let totalAgentMessages = 0;
  let totalHumanMessages = 0;

  const days: MultiplesDay[] = orderedRows.map((row, index) => {
    const rawSlotTotal = new Array<number>(SLOTS);
    const raw30mTotal = new Array<number>(SLOTS >> 1);
    let activeSlotCount = 0;
    let busiestSlot = 0;
    let busiestSlotRaw = 0;
    let peak30mRaw = 0;
    for (let q = 0; q < SLOTS; q++) {
      const v = (row.human[q] ?? 0) + (row.agent[q] ?? 0);
      rawSlotTotal[q] = v;
      if (v > 0) activeSlotCount++;
      if (v > busiestSlotRaw) {
        busiestSlotRaw = v;
        busiestSlot = q;
      }
    }
    for (let h = 0; h < raw30mTotal.length; h++) {
      const v30 = rawSlotTotal[h * 2] + rawSlotTotal[h * 2 + 1];
      raw30mTotal[h] = v30;
      if (v30 > peak30mRaw) peak30mRaw = v30;
    }

    const rowHasFine =
      row.human5m != null &&
      row.agent5m != null &&
      row.human5m.length === FINE_SLOTS &&
      row.agent5m.length === FINE_SLOTS;
    if (rowHasFine) hasFineSlots = true;

    let raw5mTotal: number[] | null = null;
    let raw10mTotal: number[] | null = null;
    let peak5mRaw = 0;
    let peak10mRaw = 0;
    let busiest5mSlot = busiestSlot * 3;
    let active5mCount = activeSlotCount * 3;

    if (rowHasFine && row.human5m && row.agent5m) {
      raw5mTotal = new Array<number>(FINE_SLOTS);
      raw10mTotal = new Array<number>(FINE_SLOTS >> 1);
      active5mCount = 0;
      busiest5mSlot = 0;
      for (let i = 0; i < FINE_SLOTS; i++) {
        const v5 = (row.human5m[i] ?? 0) + (row.agent5m[i] ?? 0);
        raw5mTotal[i] = v5;
        if (v5 > 0) active5mCount++;
        if (v5 > peak5mRaw) {
          peak5mRaw = v5;
          busiest5mSlot = i;
        }
      }
      for (let j = 0; j < raw10mTotal.length; j++) {
        const v10 = raw5mTotal[j * 2] + raw5mTotal[j * 2 + 1];
        raw10mTotal[j] = v10;
        if (v10 > peak10mRaw) peak10mRaw = v10;
      }
    }

    const smoothedTotal = smoothSlots(rawSlotTotal);
    const smoothedAgent = smoothSlots(row.agent);

    let peakSlotCount = 1;
    for (let q = 0; q < SLOTS; q++) {
      if (smoothedTotal[q] > peakSlotCount) peakSlotCount = smoothedTotal[q];
    }
    if (peakSlotCount > globalScale) globalScale = peakSlotCount;

    // Look up same weekday 7 calendar days earlier (DST-safe via Date#setDate).
    const dt = new Date(row.start * 1000);
    dt.setDate(dt.getDate() - 7);
    const prevWeekKey = localDayKey(Math.floor(dt.getTime() / 1000));
    const prevWeekIdx = indexByKey.get(prevWeekKey) ?? null;

    const totalCount = allSums[index];
    const agentCount = agentSums[index];
    const humanCount = humanSums[index];
    totalMessages += totalCount;
    totalAgentMessages += agentCount;
    totalHumanMessages += humanCount;

    const key = localDayKey(row.start);
    return {
      index,
      start: row.start,
      dayKey: key,
      isToday: key === todayKey,
      row,
      smoothedTotal,
      smoothedAgent,
      rawSlotTotal,
      raw30mTotal,
      raw10mTotal,
      raw5mTotal,
      activeSlotCount,
      active5mCount,
      totalCount,
      agentCount,
      humanCount,
      distinctHumans: row.humans.length,
      distinctAgents: row.agents.length,
      peakSlotCount,
      busiestSlot,
      busiestSlotRaw,
      peak30mRaw,
      peak10mRaw,
      peak5mRaw,
      busiest5mSlot,
      prevWeekIdx,
      notables: notesByIndex.get(index) ?? [],
    };
  });

  const rawScales = computeRawScalesP95(days);

  return {
    days,
    hasFineSlots,
    globalScale,
    ...rawScales,
    notesByIndex,
    totalMessages,
    totalAgentMessages,
    totalHumanMessages,
  };
}

/**
 * Group days into Monday-first calendar month blocks.
 * Days before history begins or without data remain `null` cells so the calendar stays geometrically honest.
 */
export function buildCalendarMonths(days: MultiplesDay[], order: MultiplesOrder): CalendarMonthBlock[] {
  if (days.length === 0) return [];

  const byKey = new Map<string, number>();
  for (const d of days) byKey.set(d.dayKey, d.index);

  const first = new Date(days[0].start * 1000);
  const last = new Date(days[days.length - 1].start * 1000);
  const multiYear = first.getFullYear() !== last.getFullYear();

  const out: CalendarMonthBlock[] = [];
  for (
    let m = new Date(first.getFullYear(), first.getMonth(), 1);
    m <= last;
    m = new Date(m.getFullYear(), m.getMonth() + 1, 1)
  ) {
    const year = m.getFullYear();
    const month = m.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const monthDays: (number | null)[] = [];
    let total = 0;
    let agent = 0;
    let human = 0;
    let activeDays = 0;

    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const k = `${year}-${String(month + 1).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
      const idx = byKey.get(k) ?? null;
      monthDays.push(idx);
      if (idx != null) {
        total += days[idx].totalCount;
        agent += days[idx].agentCount;
        human += days[idx].humanCount;
        activeDays++;
      }
    }

    const label = m.toLocaleDateString([], multiYear ? { month: "long", year: "numeric" } : { month: "long" });
    out.push({
      key: `${year}-${String(month + 1).padStart(2, "0")}`,
      year,
      month,
      label,
      lead: (m.getDay() + 6) % 7,
      days: monthDays,
      total,
      agent,
      human,
      activeDays,
    });
  }

  if (order === "newest") out.reverse();
  return out;
}

/**
 * Compute continuous hotel-stay range outline edges (`e-t`, `e-r`, `e-b`, `e-l`)
 * for a single calendar cell at `cellPos` (0-based day-of-month index).
 */
export function computeRangeEdges(
  monthDays: (number | null)[],
  lead: number,
  cellPos: number,
  rangeLo: number,
  rangeHi: number,
): string {
  const idx = monthDays[cellPos];
  if (idx == null || idx < rangeLo || idx > rangeHi) return "";
  const inRange = (pos: number) => {
    if (pos < 0 || pos >= monthDays.length) return false;
    const j = monthDays[pos];
    return j != null && j >= rangeLo && j <= rangeHi;
  };
  const col = (lead + cellPos) % 7;
  const edges: string[] = [];
  if (!inRange(cellPos - 7)) edges.push("e-t");
  if (!(col < 6 && inRange(cellPos + 1))) edges.push("e-r");
  if (!inRange(cellPos + 7)) edges.push("e-b");
  if (!(col > 0 && inRange(cellPos - 1))) edges.push("e-l");
  return edges.join(" ");
}

/** Aggregate statistics across an inclusive day-index range `[lo, hi]`. */
export function summarizeRange(days: MultiplesDay[], lo: number, hi: number): RangeSummary {
  const clampedLo = Math.max(0, Math.min(lo, hi));
  const clampedHi = Math.min(days.length - 1, Math.max(lo, hi));
  let total = 0;
  let agent = 0;
  let human = 0;
  let dayCount = 0;
  for (let i = clampedLo; i <= clampedHi; i++) {
    const d = days[i];
    if (!d) continue;
    total += d.totalCount;
    agent += d.agentCount;
    human += d.humanCount;
    dayCount++;
  }
  return {
    lo: clampedLo,
    hi: clampedHi,
    dayCount,
    total,
    agent,
    human,
    avgPerDay: dayCount > 0 ? Math.round(total / dayCount) : 0,
    agentSharePct: total > 0 ? Math.round((agent / total) * 100) : 0,
  };
}

export function formatShortDate(startSec: number): string {
  return new Date(startSec * 1000).toLocaleDateString([], { month: "short", day: "numeric" });
}

export function formatFullDay(startSec: number): string {
  const d = new Date(startSec * 1000);
  return `${WEEKDAY_SHORT[d.getDay()]} ${d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}`;
}

export function formatWeekdayShortDate(startSec: number): string {
  const d = new Date(startSec * 1000);
  return `${WEEKDAY_SHORT[d.getDay()]} ${d.toLocaleDateString([], { month: "short", day: "numeric" })}`;
}

export function formatMinuteClock(totalMin: number): string {
  const clamped = ((Math.floor(totalMin) % 1440) + 1440) % 1440;
  const h24 = Math.floor(clamped / 60);
  const m = clamped % 60;
  const suffix = h24 < 12 ? "am" : "pm";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function formatSlotClock(slot: number): string {
  const clamped = ((slot % SLOTS) + SLOTS) % SLOTS;
  return formatMinuteClock(clamped * 15);
}

type RawScaleAnchor = {
  globalRaw30mScale: number;
  globalRawSlotScale: number;
  globalRaw10mScale: number;
  globalRaw5mScale: number;
};

/**
 * Compute an interpolated percentile over active (`> 0`) raw time-block counts so outlier
 * bursts clamp cleanly at the top color stop instead of washing out the rest of the quilt.
 */
export function computeActivePercentile(activeCounts: number[], q = 0.95): number {
  const n = activeCounts.length;
  if (n === 0) return 1;
  activeCounts.sort((a, b) => a - b);
  const pos = (n - 1) * Math.max(0, Math.min(1, q));
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, Math.ceil(pos));
  const frac = pos - lo;
  const val = activeCounts[lo] + (activeCounts[hi] - activeCounts[lo]) * frac;
  return Math.max(1, val);
}

function computeRawScalesP95(days: readonly MultiplesDay[]): RawScaleAnchor {
  const active30m: number[] = [];
  const active15m: number[] = [];
  const active10m: number[] = [];
  const active5m: number[] = [];

  for (const d of days) {
    for (let i = 0; i < d.raw30mTotal.length; i++) {
      const v = d.raw30mTotal[i];
      if (v > 0) active30m.push(v);
    }
    for (let i = 0; i < d.rawSlotTotal.length; i++) {
      const v = d.rawSlotTotal[i];
      if (v > 0) active15m.push(v);
    }
    if (d.raw10mTotal) {
      for (let i = 0; i < d.raw10mTotal.length; i++) {
        const v = d.raw10mTotal[i];
        if (v > 0) active10m.push(v);
      }
    }
    if (d.raw5mTotal) {
      for (let i = 0; i < d.raw5mTotal.length; i++) {
        const v = d.raw5mTotal[i];
        if (v > 0) active5m.push(v);
      }
    }
  }

  return {
    globalRaw30mScale: computeActivePercentile(active30m, 0.95),
    globalRawSlotScale: computeActivePercentile(active15m, 0.95),
    globalRaw10mScale: computeActivePercentile(active10m, 0.95),
    globalRaw5mScale: computeActivePercentile(active5m, 0.95),
  };
}

function reindexDatasetDays(kept: MultiplesDay[], anchorScales?: RawScaleAnchor): MultiplesDataset {
  const indexByKey = new Map<string, number>();
  kept.forEach((d, idx) => indexByKey.set(d.dayKey, idx));

  let globalScale = 1;
  let hasFineSlots = false;
  let totalMessages = 0;
  let totalAgentMessages = 0;
  let totalHumanMessages = 0;
  const notesByIndex = new Map<number, NotableNote[]>();

  const reindexed: MultiplesDay[] = kept.map((d, idx) => {
    if (d.peakSlotCount > globalScale) globalScale = d.peakSlotCount;
    if (d.raw5mTotal !== null) hasFineSlots = true;
    totalMessages += d.totalCount;
    totalAgentMessages += d.agentCount;
    totalHumanMessages += d.humanCount;
    if (d.notables.length > 0) notesByIndex.set(idx, d.notables);

    const dt = new Date(d.start * 1000);
    dt.setDate(dt.getDate() - 7);
    const prevKey = localDayKey(Math.floor(dt.getTime() / 1000));
    return {
      ...d,
      index: idx,
      prevWeekIdx: indexByKey.get(prevKey) ?? null,
    };
  });

  // Preserve the all-days P95 raw ceiling when slicing to a shorter date range so changing
  // date range acts as a pure crop without shifting any day's color intensity.
  const rawScales = anchorScales ?? computeRawScalesP95(reindexed);

  return {
    days: reindexed,
    hasFineSlots,
    globalScale,
    ...rawScales,
    notesByIndex,
    totalMessages,
    totalAgentMessages,
    totalHumanMessages,
  };
}

/**
 * Slice a `MultiplesDataset` to the trailing `range` window (by calendar date from the latest day).
 * Recomputes smoothed `globalScale` for the visible slice while anchoring raw Heatmap P95 ceilings
 * to the full dataset so colors never shift when changing date ranges.
 */
export function sliceDatasetToRange(dataset: MultiplesDataset, range: MultiplesDateRange): MultiplesDataset {
  const maxDays = MULTIPLES_DATE_RANGE_DAYS[range];
  if (maxDays == null || dataset.days.length <= 1) return dataset;

  const latest = dataset.days[dataset.days.length - 1];
  const cutoffDate = new Date(latest.start * 1000);
  cutoffDate.setHours(0, 0, 0, 0);
  cutoffDate.setDate(cutoffDate.getDate() - (maxDays - 1));
  const cutoffSec = Math.floor(cutoffDate.getTime() / 1000);

  const kept = dataset.days.filter((d) => d.start >= cutoffSec);
  if (kept.length === dataset.days.length) return dataset;
  return reindexDatasetDays(kept, {
    globalRaw30mScale: dataset.globalRaw30mScale,
    globalRawSlotScale: dataset.globalRawSlotScale,
    globalRaw10mScale: dataset.globalRaw10mScale,
    globalRaw5mScale: dataset.globalRaw5mScale,
  });
}

/**
 * Slice a `MultiplesDataset` to an inclusive `[fromKey, toKey]` (YYYY-MM-DD) custom window,
 * anchoring raw Heatmap P95 ceilings to the full dataset.
 */
export function sliceDatasetToCustomRange(
  dataset: MultiplesDataset,
  fromKey: string,
  toKey: string,
): MultiplesDataset {
  if (dataset.days.length === 0) return dataset;
  const lo = fromKey <= toKey ? fromKey : toKey;
  const hi = fromKey <= toKey ? toKey : fromKey;
  const kept = dataset.days.filter((d) => d.dayKey >= lo && d.dayKey <= hi);
  if (kept.length === dataset.days.length) return dataset;
  return reindexDatasetDays(kept, {
    globalRaw30mScale: dataset.globalRaw30mScale,
    globalRawSlotScale: dataset.globalRawSlotScale,
    globalRaw10mScale: dataset.globalRaw10mScale,
    globalRaw5mScale: dataset.globalRaw5mScale,
  });
}

export type TimeGridSlot =
  | { kind: "lead"; key: string }
  | { kind: "empty"; key: string; dayKey: string }
  | { kind: "day"; key: string; day: MultiplesDay };

/**
 * Build a continuous Monday-first 7-column time grid from the first day in `days`
 * through the latest day — no month breaks, no future empty days, while keeping
 * exact weekday column alignment (Mon..Sun) across weeks.
 */
export function buildContinuousTimeSlots(days: MultiplesDay[]): TimeGridSlot[] {
  if (days.length === 0) return [];

  const byKey = new Map<string, MultiplesDay>();
  for (const d of days) byKey.set(d.dayKey, d);

  const first = new Date(days[0].start * 1000);
  first.setHours(0, 0, 0, 0);
  const last = new Date(days[days.length - 1].start * 1000);
  last.setHours(0, 0, 0, 0);

  const slots: TimeGridSlot[] = [];
  const lead = (first.getDay() + 6) % 7; // Monday = 0 .. Sunday = 6
  for (let i = 0; i < lead; i++) {
    slots.push({ kind: "lead", key: `lead-${i}` });
  }

  for (let cur = new Date(first.getTime()); cur <= last; cur.setDate(cur.getDate() + 1)) {
    const dayKey = localDayKey(Math.floor(cur.getTime() / 1000));
    const day = byKey.get(dayKey);
    if (day) {
      slots.push({ kind: "day", key: dayKey, day });
    } else {
      slots.push({ kind: "empty", key: `empty-${dayKey}`, dayKey });
    }
  }

  return slots;
}

export type MinimalCalendarCell =
  | { kind: "lead"; key: string }
  | { kind: "empty"; key: string; dayNum: number }
  | { kind: "day"; key: string; dayNum: number; day: MultiplesDay };

export type MinimalCalendarMonth = {
  key: string;
  label: string;
  cells: MinimalCalendarCell[];
};

/**
 * Group `days` into minimal Monday-first calendar months, trimming empty weeks
 * before the range starts and after the range ends so there is never dead space.
 */
export function buildMinimalCalendarMonths(days: MultiplesDay[]): MinimalCalendarMonth[] {
  if (days.length === 0) return [];

  const byKey = new Map<string, MultiplesDay>();
  for (const d of days) byKey.set(d.dayKey, d);

  const firstDate = new Date(days[0].start * 1000);
  firstDate.setHours(0, 0, 0, 0);
  const lastDate = new Date(days[days.length - 1].start * 1000);
  lastDate.setHours(0, 0, 0, 0);
  const multiYear = firstDate.getFullYear() !== lastDate.getFullYear();

  const out: MinimalCalendarMonth[] = [];
  for (
    let m = new Date(firstDate.getFullYear(), firstDate.getMonth(), 1);
    m <= lastDate;
    m = new Date(m.getFullYear(), m.getMonth() + 1, 1)
  ) {
    const year = m.getFullYear();
    const month = m.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const isFirstMonth = year === firstDate.getFullYear() && month === firstDate.getMonth();
    const isLastMonth = year === lastDate.getFullYear() && month === lastDate.getMonth();

    const startDay = isFirstMonth ? firstDate.getDate() : 1;
    const endDay = isLastMonth ? lastDate.getDate() : daysInMonth;

    const firstShown = new Date(year, month, startDay);
    const lead = (firstShown.getDay() + 6) % 7; // Mon = 0 .. Sun = 6

    const cells: MinimalCalendarCell[] = [];
    for (let i = 0; i < lead; i++) {
      cells.push({ kind: "lead", key: `${year}-${month}-lead-${i}` });
    }
    for (let dayNum = startDay; dayNum <= endDay; dayNum++) {
      const k = `${year}-${String(month + 1).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
      const day = byKey.get(k);
      if (day) {
        cells.push({ kind: "day", key: k, dayNum, day });
      } else {
        cells.push({ kind: "empty", key: `${k}-empty`, dayNum });
      }
    }

    const label = m
      .toLocaleDateString([], multiYear ? { month: "short", year: "numeric" } : { month: "short" })
      .toUpperCase();

    out.push({
      key: `${year}-${String(month + 1).padStart(2, "0")}`,
      label,
      cells,
    });
  }

  return out;
}
