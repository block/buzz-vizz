// Pure data & geometry model for Pulsar — a Joy Division "Unknown Pleasures" (CP 1919)
// stacked ridgeline visualization of relay activity at 5-minute fidelity, supporting
// 1 Week / line (Sun -> Sat, 2,016 five-minute buckets) and 1 Day / line (00:00 -> 24:00, 288 buckets).
import { FINE_SLOTS, SLOTS, type DayRow } from "./art-drafting-history";
import { midnight } from "./art-drafting-lib";

export type PulsarGrain = "week" | "day";
export type PulsarScale = "linear" | "peak" | "sqrt" | "log";
export type PulsarOrder = "newest-front" | "oldest-front";

export const DAY_SLOTS = FINE_SLOTS; // 288 five-minute buckets per day
export const WEEK_SLOTS = 7 * FINE_SLOTS; // 2,016 five-minute buckets per week (Sun 00:00 -> Sat 24:00)

export type PulsarRow = {
  /** Local midnight Unix timestamp (seconds) of the start of the week (Sunday) or day. */
  start: number;
  /** Number of horizontal buckets in this row (2,016 for week, 288 for day). */
  slotCount: number;
  /** True for This Week (in week grain) or Today (in day grain). */
  isCurrent: boolean;
  /** True for Saturday/Sunday rows in day grain; always false in week grain. */
  isWeekend: boolean;
  /** True when none of this row's days have been fetched yet (flat baseline scaffold). */
  isPending: boolean;
  /** Local midnight timestamps for each day slot in this row (7 for week, 1 for day). */
  dayStarts: number[];
  /** Exclusive next-day local midnight timestamps matching `dayStarts` (DST-safe). */
  dayEnds: number[];
  /** Whether each day slot in this row has arrived from history or live stream. */
  dayLoaded: boolean[];
  /** Per-day message totals matching `dayStarts` (7 entries in week mode, 1 in day mode). */
  dayTotals: number[];
  /** Per-day peak slot (row-relative index) and count matching `dayStarts`. */
  dayPeaks: { slot: number; count: number }[];
  /** Calendar weekday (0=Sun..6=Sat) for day grain; 0 for week grain. */
  weekday: number;
  /** Raw combined message counts per 5-minute bucket. */
  counts: Uint32Array;
  /** Human message counts per 5-minute bucket (for rich inspector composition). */
  humanCounts: Uint32Array;
  /** Agent message counts per 5-minute bucket (for rich inspector composition). */
  agentCounts: Uint32Array;
  /** Total messages in this row. */
  total: number;
  /** Total human messages in this row. */
  humanTotal: number;
  /** Total agent messages in this row. */
  agentTotal: number;
  /** Distinct active authors in this row (humans + agents). */
  authors: number;
  /** Distinct active human authors in this row. */
  humanAuthors: number;
  /** Distinct active agent authors in this row. */
  agentAuthors: number;
  /** Plotted amplitude profile (raw 5-minute counts for crisp jagged spikes). */
  profile: Float32Array;
  /** Raw count peak slot index. */
  peakSlot: number;
  /** Raw count at peakSlot. */
  peakCount: number;
  /** Activity rank among loaded visible rows (1 = busiest, 0 = pending/empty). */
  rank: number;
  /** Percentage delta vs visible loaded average (null if pending or avg is 0). */
  vsAvgPct: number | null;
  labelShort: string;
  labelFull: string;
};

/** Backwards-compatible alias for tests & consumers. */
export type PulsarDay = PulsarRow;

export type PulsarSummary = {
  grain: PulsarGrain;
  rowCount: number;
  /** Alias for rowCount. */
  dayCount: number;
  totalMessages: number;
  avgPerRow: number;
  busiestRow: PulsarRow | null;
  peakSlotOverall: number;
  peakSlotValue: number;
  /** Global ceiling across visible rows for honest cross-row comparison. */
  ceiling: number;
  dateRangeLabel: string;
};

export type AxisTick = {
  slot: number;
  label: string;
  align: "left" | "center" | "right";
};

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const WEEKDAY_CAPS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Local Sunday 00:00 midnight (seconds) for the calendar week containing `sec`. */
export function weekStartSunday(sec: number): number {
  const d = new Date(sec * 1000);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return Math.floor(d.getTime() / 1000);
}

/** Format a local midnight timestamp as concise month/day (e.g. "Dec 4"). */
export function formatShortDate(startSec: number, isCurrent = false, grain: PulsarGrain = "day"): string {
  if (isCurrent) return grain === "week" ? "This wk" : "Today";
  const d = new Date(startSec * 1000);
  return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
}

/** Format a local midnight timestamp as full label for a week or day. */
export function formatFullRowLabel(startSec: number, isCurrent: boolean, grain: PulsarGrain): string {
  const d0 = new Date(startSec * 1000);
  if (grain === "week") {
    const d1 = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + 6);
    const left = `${MONTH_SHORT[d0.getMonth()]} ${d0.getDate()}`;
    const right =
      d1.getMonth() === d0.getMonth()
        ? `${d1.getDate()}`
        : `${MONTH_SHORT[d1.getMonth()]} ${d1.getDate()}`;
    const span = `${left} – ${right}`;
    return isCurrent ? `This week · ${span}` : `Week of ${span}`;
  }
  const base = `${WEEKDAY_SHORT[d0.getDay()]} ${MONTH_SHORT[d0.getMonth()]} ${d0.getDate()}`;
  return isCurrent ? `Today · ${base}` : base;
}

/** Format a 5-minute slot as "Wed 14:25" (week) or "14:25" (day) in 24h local time. */
export function formatSlotTime(slot: number, grain: PulsarGrain = "day"): string {
  if (grain === "week") {
    const clamped = Math.max(0, Math.min(WEEK_SLOTS - 1, Math.floor(slot)));
    const dayIdx = Math.floor(clamped / DAY_SLOTS);
    const totalMin = (clamped % DAY_SLOTS) * 5;
    const hh = String(Math.floor(totalMin / 60)).padStart(2, "0");
    const mm = String(totalMin % 60).padStart(2, "0");
    return `${WEEKDAY_SHORT[dayIdx]} ${hh}:${mm}`;
  }
  const clamped = Math.max(0, Math.min(DAY_SLOTS - 1, Math.floor(slot)));
  const totalMin = clamped * 5;
  const hh = String(Math.floor(totalMin / 60)).padStart(2, "0");
  const mm = String(totalMin % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Format a 5-minute bucket range for the inspector ("Thu Dec 3 · 14:25–14:30" for week, "14:25–14:30" for day). */
export function formatSlotRange(slot: number, grain: PulsarGrain = "day", rowStartSec?: number): string {
  if (grain === "week") {
    const clamped = Math.max(0, Math.min(WEEK_SLOTS - 1, Math.floor(slot)));
    const dayIdx = Math.floor(clamped / DAY_SLOTS);
    const startMin = (clamped % DAY_SLOTS) * 5;
    const endMin = startMin + 5;
    const h0 = String(Math.floor(startMin / 60)).padStart(2, "0");
    const m0 = String(startMin % 60).padStart(2, "0");
    const h1 = String(Math.floor(endMin / 60)).padStart(2, "0");
    const m1 = String(endMin % 60).padStart(2, "0");
    if (typeof rowStartSec === "number") {
      const d = new Date(rowStartSec * 1000);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() + dayIdx);
      return `${WEEKDAY_SHORT[d.getDay()]} ${MONTH_SHORT[d.getMonth()]} ${d.getDate()} · ${h0}:${m0}–${h1}:${m1}`;
    }
    return `${WEEKDAY_SHORT[dayIdx]} ${h0}:${m0}–${h1}:${m1}`;
  }
  const clamped = Math.max(0, Math.min(DAY_SLOTS - 1, Math.floor(slot)));
  const startMin = clamped * 5;
  const endMin = startMin + 5;
  const h0 = String(Math.floor(startMin / 60)).padStart(2, "0");
  const m0 = String(startMin % 60).padStart(2, "0");
  const h1 = String(Math.floor(endMin / 60)).padStart(2, "0");
  const m1 = String(endMin % 60).padStart(2, "0");
  return `${h0}:${m0}–${h1}:${m1}`;
}

/** Return the exact DST-safe Unix `[startSec, endSec)` bounds for a 5-minute slot in `row`. */
export function slotTimeRangeSec(row: PulsarRow, slot: number): { startSec: number; endSec: number } {
  const clamped = Math.max(0, Math.min(row.slotCount - 1, Math.floor(slot)));
  const dayCount = row.dayStarts.length;
  const dayIdx = dayCount > 1 ? Math.min(dayCount - 1, Math.floor(clamped / DAY_SLOTS)) : 0;
  const slotInDay = clamped - dayIdx * DAY_SLOTS;
  const d0 = row.dayStarts[dayIdx];
  const d1 = row.dayEnds[dayIdx];
  const span5m = Math.max(60, (d1 - d0) / DAY_SLOTS);
  const startSec = Math.floor(d0 + slotInDay * span5m);
  const endSec = Math.max(startSec + 1, Math.floor(d0 + (slotInDay + 1) * span5m));
  return { startSec, endSec };
}

/** Return the current local 5-minute slot index for the active grain. */
export function currentSlotForGrain(nowSec: number, grain: PulsarGrain): number {
  const d = new Date(nowSec * 1000);
  const slotOfDay = Math.max(0, Math.min(DAY_SLOTS - 1, Math.floor((d.getHours() * 60 + d.getMinutes()) / 5)));
  if (grain === "week") {
    return Math.max(0, Math.min(WEEK_SLOTS - 1, d.getDay() * DAY_SLOTS + slotOfDay));
  }
  return slotOfDay;
}

/** Return the local 5-minute slot (0..287) for a given Unix timestamp in seconds. */
export function slotForTimestamp(sec: number, dayStartSec: number): number {
  const elapsed = Math.max(0, sec - dayStartSec);
  return Math.max(0, Math.min(DAY_SLOTS - 1, Math.floor(elapsed / 300)));
}

/** Axis ticks and subtle vertical guide slots for the chosen grain (5-minute buckets). */
export function getAxisSpec(grain: PulsarGrain): {
  slotCount: number;
  ticks: readonly AxisTick[];
  guideSlots: readonly number[];
} {
  if (grain === "week") {
    return {
      slotCount: WEEK_SLOTS,
      ticks: WEEKDAY_CAPS.map((label, dayIdx) => ({
        slot: dayIdx * DAY_SLOTS + DAY_SLOTS / 2,
        label,
        align: "center" as const,
      })),
      // Midnight boundaries between Sun|Mon|Tue|Wed|Thu|Fri|Sat
      guideSlots: [
        DAY_SLOTS,
        DAY_SLOTS * 2,
        DAY_SLOTS * 3,
        DAY_SLOTS * 4,
        DAY_SLOTS * 5,
        DAY_SLOTS * 6,
      ],
    };
  }
  return {
    slotCount: DAY_SLOTS,
    ticks: [
      { slot: 0, label: "00:00", align: "left" },
      { slot: 72, label: "06:00", align: "center" },
      { slot: 144, label: "12:00", align: "center" },
      { slot: 216, label: "18:00", align: "center" },
      { slot: DAY_SLOTS - 1, label: "24:00", align: "right" },
    ],
    guideSlots: [72, 144, 216],
  };
}

/**
 * Optional Gaussian smoothing kernel across horizontal buckets.
 * Pass `sigma <= 0` for raw, unblurred jagged pulsar spikes.
 */
export function sampleRidgeProfile(raw: ArrayLike<number>, sigma = 0): Float32Array {
  const n = raw.length;
  const out = new Float32Array(n);
  if (n === 0) return out;
  if (sigma <= 0) {
    for (let i = 0; i < n; i++) {
      out[i] = Math.max(0, raw[i] ?? 0);
    }
    return out;
  }
  const radius = Math.max(1, Math.ceil(sigma * 2.8));
  const weights = new Float64Array(radius * 2 + 1);
  let wSum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-(k * k) / (2 * sigma * sigma));
    weights[k + radius] = w;
    wSum += w;
  }
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = i + k;
      if (idx >= 0 && idx < n) {
        acc += raw[idx] * weights[k + radius];
      }
    }
    out[i] = Math.max(0, acc / wSum);
  }
  return out;
}

/**
 * Normalize a non-negative ridge value against `ceiling` into `[0, 1]` using the selected curve.
 * - `linear`: honest proportional peaks with calm quiet baselines (default)
 * - `peak`: power curve (`v^1.38`) suppressing background hum so dramatic bursts tower cleanly
 * - `sqrt`: balanced lift for quiet periods
 * - `log`: high dynamic range for sparse overnight signals
 */
export function normalizeAmplitude(value: number, ceiling: number, scale: PulsarScale): number {
  const v = Math.max(0, value);
  const top = Math.max(1e-6, ceiling);
  if (v <= 0) return 0;
  const ratio = Math.min(1, v / top);
  if (scale === "linear") return ratio;
  if (scale === "peak") return Math.pow(ratio, 1.38);
  if (scale === "log") return Math.min(1, Math.log1p(v) / Math.log1p(top));
  return Math.sqrt(ratio);
}

/**
 * Extract 5-minute human & agent counts (288 buckets/day) from a DayRow.
 * Uses native `human5m`/`agent5m` when available; falls back to an exact-sum split of legacy
 * 15-minute `human`/`agent` buckets while v7 history backfills.
 */
function getDaySplit5m(row: DayRow): { human: Uint32Array; agent: Uint32Array } {
  const human = new Uint32Array(DAY_SLOTS);
  const agent = new Uint32Array(DAY_SLOTS);
  if (row.human5m && row.human5m.length === DAY_SLOTS && row.agent5m && row.agent5m.length === DAY_SLOTS) {
    for (let s = 0; s < DAY_SLOTS; s++) {
      human[s] = row.human5m[s] ?? 0;
      agent[s] = row.agent5m[s] ?? 0;
    }
    return { human, agent };
  }
  const len = Math.min(SLOTS, row.human.length, row.agent.length);
  for (let q = 0; q < len; q++) {
    const h = row.human[q] ?? 0;
    const a = row.agent[q] ?? 0;
    const dst = q * 3;
    if (h > 0) {
      const base = Math.floor(h / 3);
      const rem = h - base * 3;
      human[dst] = base;
      human[dst + 1] = base + rem;
      human[dst + 2] = base;
    }
    if (a > 0) {
      const base = Math.floor(a / 3);
      const rem = a - base * 3;
      agent[dst] = base;
      agent[dst + 1] = base + rem;
      agent[dst + 2] = base;
    }
  }
  return { human, agent };
}

type RawBucketRow = {
  start: number;
  slotCount: number;
  isCurrent: boolean;
  isWeekend: boolean;
  isPending: boolean;
  dayStarts: number[];
  dayEnds: number[];
  dayLoaded: boolean[];
  weekday: number;
  counts: Uint32Array;
  humanCounts: Uint32Array;
  agentCounts: Uint32Array;
  authors: number;
  humanAuthors: number;
  agentAuthors: number;
};

/** Advance a local midnight Unix timestamp by `deltaDays` calendar days (DST-safe). */
function addLocalDays(midnightSec: number, deltaDays: number): number {
  const d = new Date(midnightSec * 1000);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + deltaDays);
  return Math.floor(d.getTime() / 1000);
}

/**
 * Merge historical `dayHistory` rows with an optional live Today row, aggregate into either
 * Sunday-anchored calendar weeks (2,016 five-minute buckets) or individual days (288 five-minute buckets),
 * optionally scaffold flat pending baselines back to `earliestStartSec`, preserve raw jagged 5-minute peaks
 * across all messages, slice to the chosen window, and compute ceiling, ranks & summary.
 */
export function buildPulsarSeries(params: {
  historyDays: readonly DayRow[];
  todayRow?: DayRow | null;
  /** Optional earliest known relay midnight (seconds) from probe; scaffolds pending baselines back to here. */
  earliestStartSec?: number | null;
  nowSec?: number;
  grain?: PulsarGrain;
  /** Maximum rows to display (0 = all available). */
  windowCount?: number;
  /** Alias for windowCount (kept for compatibility). */
  windowDays?: number;
  order: PulsarOrder;
}): { days: PulsarRow[]; rows: PulsarRow[]; summary: PulsarSummary } {
  const grain: PulsarGrain = params.grain ?? "week";
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const todayStart = midnight(nowSec);
  const thisWeekStart = weekStartSunday(nowSec);
  const maxRows = params.windowCount ?? params.windowDays ?? 0;

  const byStart = new Map<number, DayRow>();
  for (const row of params.historyDays) {
    byStart.set(row.start, row);
  }
  if (params.todayRow) {
    byStart.set(params.todayRow.start, params.todayRow);
  }

  let sortedDays = [...byStart.values()].sort((a, b) => a.start - b.start);

  // Trim leading empty days only when we don't have an explicit probed earliest timestamp.
  if (params.earliestStartSec == null) {
    let firstNonEmpty = 0;
    while (firstNonEmpty < sortedDays.length - 1 && sortedDays[firstNonEmpty].total === 0) {
      firstNonEmpty++;
    }
    if (firstNonEmpty > 0) {
      sortedDays = sortedDays.slice(firstNonEmpty);
    }
  }

  let rawRows: RawBucketRow[];

  if (grain === "week") {
    const weeks = new Map<
      number,
      {
        start: number;
        counts: Uint32Array;
        humanCounts: Uint32Array;
        agentCounts: Uint32Array;
        humanSet: Set<number>;
        agentSet: Set<number>;
        authorSet: Set<number>;
        dayStarts: number[];
        dayEnds: number[];
        dayLoaded: boolean[];
      }
    >();

    const ensureWeek = (ws: number) => {
      let wk = weeks.get(ws);
      if (!wk) {
        const dayStarts = Array.from({ length: 7 }, (_, d) => addLocalDays(ws, d));
        const dayEnds = Array.from({ length: 7 }, (_, d) => addLocalDays(ws, d + 1));
        wk = {
          start: ws,
          counts: new Uint32Array(WEEK_SLOTS),
          humanCounts: new Uint32Array(WEEK_SLOTS),
          agentCounts: new Uint32Array(WEEK_SLOTS),
          humanSet: new Set<number>(),
          agentSet: new Set<number>(),
          authorSet: new Set<number>(),
          dayStarts,
          dayEnds,
          dayLoaded: [false, false, false, false, false, false, false],
        };
        weeks.set(ws, wk);
      }
      return wk;
    };

    // If earliestStartSec is known, scaffold every calendar week from earliest -> This Week
    // so the full stack of flat baselines renders immediately while history backfills.
    if (typeof params.earliestStartSec === "number" && Number.isFinite(params.earliestStartSec)) {
      const startWs = weekStartSunday(Math.min(params.earliestStartSec, todayStart));
      for (let ws = startWs; ws <= thisWeekStart; ws = addLocalDays(ws, 7)) {
        ensureWeek(ws);
      }
    }

    for (const dRow of sortedDays) {
      const ws = weekStartSunday(dRow.start);
      const wk = ensureWeek(ws);
      const dow = new Date(dRow.start * 1000).getDay(); // 0=Sun .. 6=Sat
      wk.dayStarts[dow] = dRow.start;
      wk.dayEnds[dow] = addLocalDays(dRow.start, 1);
      wk.dayLoaded[dow] = true;
      const split = getDaySplit5m(dRow);
      const offset = dow * DAY_SLOTS;
      for (let s = 0; s < DAY_SLOTS; s++) {
        wk.humanCounts[offset + s] += split.human[s];
        wk.agentCounts[offset + s] += split.agent[s];
        wk.counts[offset + s] += split.human[s] + split.agent[s];
      }
      for (const h of dRow.humans) {
        wk.humanSet.add(h);
        wk.authorSet.add(h);
      }
      for (const a of dRow.agents) {
        wk.agentSet.add(a);
        wk.authorSet.add(a);
      }
    }

    rawRows = [...weeks.values()]
      .sort((a, b) => a.start - b.start)
      .map((wk) => {
        const anyLoaded = wk.dayLoaded.some(Boolean);
        return {
          start: wk.start,
          slotCount: WEEK_SLOTS,
          isCurrent: wk.start === thisWeekStart,
          isWeekend: false,
          isPending: !anyLoaded,
          dayStarts: wk.dayStarts,
          dayEnds: wk.dayEnds,
          dayLoaded: wk.dayLoaded,
          weekday: 0,
          counts: wk.counts,
          humanCounts: wk.humanCounts,
          agentCounts: wk.agentCounts,
          authors: wk.authorSet.size,
          humanAuthors: wk.humanSet.size,
          agentAuthors: wk.agentSet.size,
        };
      });
  } else {
    const dayMap = new Map<number, RawBucketRow>();

    if (typeof params.earliestStartSec === "number" && Number.isFinite(params.earliestStartSec)) {
      const firstDay = midnight(Math.min(params.earliestStartSec, todayStart));
      for (let d = firstDay; d <= todayStart; d = addLocalDays(d, 1)) {
        const weekday = new Date(d * 1000).getDay();
        dayMap.set(d, {
          start: d,
          slotCount: DAY_SLOTS,
          isCurrent: d === todayStart,
          isWeekend: weekday === 0 || weekday === 6,
          isPending: true,
          dayStarts: [d],
          dayEnds: [addLocalDays(d, 1)],
          dayLoaded: [false],
          weekday,
          counts: new Uint32Array(DAY_SLOTS),
          humanCounts: new Uint32Array(DAY_SLOTS),
          agentCounts: new Uint32Array(DAY_SLOTS),
          authors: 0,
          humanAuthors: 0,
          agentAuthors: 0,
        });
      }
    }

    for (const row of sortedDays) {
      const weekday = new Date(row.start * 1000).getDay();
      const humanSet = new Set<number>(row.humans);
      const agentSet = new Set<number>(row.agents);
      const authorSet = new Set<number>([...row.humans, ...row.agents]);
      const split = getDaySplit5m(row);
      const counts = new Uint32Array(DAY_SLOTS);
      for (let s = 0; s < DAY_SLOTS; s++) counts[s] = split.human[s] + split.agent[s];
      dayMap.set(row.start, {
        start: row.start,
        slotCount: DAY_SLOTS,
        isCurrent: row.start === todayStart,
        isWeekend: weekday === 0 || weekday === 6,
        isPending: false,
        dayStarts: [row.start],
        dayEnds: [addLocalDays(row.start, 1)],
        dayLoaded: [true],
        weekday,
        counts,
        humanCounts: split.human,
        agentCounts: split.agent,
        authors: authorSet.size,
        humanAuthors: humanSet.size,
        agentAuthors: agentSet.size,
      });
    }

    rawRows = [...dayMap.values()].sort((a, b) => a.start - b.start);
  }

  if (maxRows > 0 && rawRows.length > maxRows) {
    rawRows = rawRows.slice(rawRows.length - maxRows);
  }

  let ceiling = 1;
  let totalMessages = 0;
  let busiestRow: PulsarRow | null = null;
  let peakSlotOverall = 0;
  let peakSlotValue = 0;

  const built: PulsarRow[] = rawRows.map((row) => {
    const profile = sampleRidgeProfile(row.counts, 0);

    let total = 0;
    let humanTotal = 0;
    let agentTotal = 0;
    let peakSlot = 0;
    let peakCount = 0;
    const dayCount = row.dayStarts.length;
    const dayTotals = new Array<number>(dayCount).fill(0);
    const dayPeaks = Array.from({ length: dayCount }, (_, d) => ({ slot: d * DAY_SLOTS, count: 0 }));

    for (let q = 0; q < row.slotCount; q++) {
      const c = row.counts[q];
      const h = row.humanCounts[q];
      const a = row.agentCounts[q];
      total += c;
      humanTotal += h;
      agentTotal += a;
      const dIdx = dayCount > 1 ? Math.min(dayCount - 1, Math.floor(q / DAY_SLOTS)) : 0;
      dayTotals[dIdx] += c;
      if (c > dayPeaks[dIdx].count) {
        dayPeaks[dIdx].count = c;
        dayPeaks[dIdx].slot = q;
      }
      if (c > peakCount) {
        peakCount = c;
        peakSlot = q;
      }
      if (profile[q] > ceiling) ceiling = profile[q];
    }

    if (peakCount > peakSlotValue) {
      peakSlotValue = peakCount;
      peakSlotOverall = peakSlot;
    }

    totalMessages += total;

    const item: PulsarRow = {
      start: row.start,
      slotCount: row.slotCount,
      isCurrent: row.isCurrent,
      isWeekend: row.isWeekend,
      isPending: row.isPending,
      dayStarts: row.dayStarts,
      dayEnds: row.dayEnds,
      dayLoaded: row.dayLoaded,
      dayTotals,
      dayPeaks,
      weekday: row.weekday,
      counts: row.counts,
      humanCounts: row.humanCounts,
      agentCounts: row.agentCounts,
      total,
      humanTotal,
      agentTotal,
      authors: row.authors,
      humanAuthors: row.humanAuthors,
      agentAuthors: row.agentAuthors,
      profile,
      peakSlot,
      peakCount,
      rank: 0,
      vsAvgPct: null,
      labelShort: formatShortDate(row.start, row.isCurrent, grain),
      labelFull: formatFullRowLabel(row.start, row.isCurrent, grain),
    };

    if (!busiestRow || item.total > busiestRow.total) {
      busiestRow = item;
    }
    return item;
  });

  // Compute activity rank & % vs average across loaded non-pending rows.
  const loadedRows = built.filter((r) => !r.isPending && r.total > 0);
  const loadedAvg = loadedRows.length > 0 ? loadedRows.reduce((acc, r) => acc + r.total, 0) / loadedRows.length : 0;
  const byTotalDesc = [...loadedRows].sort((a, b) => b.total - a.total);
  byTotalDesc.forEach((r, idx) => {
    r.rank = idx + 1;
    if (loadedAvg > 0) {
      r.vsAvgPct = Math.round(((r.total - loadedAvg) / loadedAvg) * 100);
    }
  });

  const ordered = params.order === "oldest-front" ? [...built].reverse() : built;

  const firstRow = built[0];
  const lastRow = built[built.length - 1];
  const dateRangeLabel =
    firstRow && lastRow
      ? firstRow.start === lastRow.start
        ? firstRow.labelShort
        : `${formatShortDate(firstRow.start, false, grain)} – ${lastRow.labelShort}`
      : "No data yet";

  const summary: PulsarSummary = {
    grain,
    rowCount: built.length,
    dayCount: built.length,
    totalMessages,
    avgPerRow: loadedRows.length > 0 ? Math.round(loadedAvg) : built.length > 0 ? Math.round(totalMessages / built.length) : 0,
    busiestRow,
    peakSlotOverall,
    peakSlotValue,
    ceiling,
    dateRangeLabel,
  };

  return { days: ordered, rows: ordered, summary };
}

/**
 * Determine which row indices should display a quiet date label in the left margin
 * so labels stay evenly spaced and never vertically collide.
 */
export function pickMarginLabelIndices(
  rows: readonly PulsarRow[],
  rowStepPx: number,
  minLabelGapPx = 22,
): Set<number> {
  const out = new Set<number>();
  if (rows.length === 0) return out;
  const stride = Math.max(1, Math.ceil(minLabelGapPx / Math.max(1, rowStepPx)));

  // Always anchor the current week/day if present, otherwise the bottommost row.
  const currentIdx = rows.findIndex((r) => r.isCurrent);
  const anchorIdx = currentIdx >= 0 ? currentIdx : rows.length - 1;
  if (anchorIdx >= 0) out.add(anchorIdx);

  let lastPicked = -Infinity;
  for (let i = 0; i < rows.length; i++) {
    if (anchorIdx >= 0 && Math.abs(i - anchorIdx) * rowStepPx < minLabelGapPx && i !== anchorIdx) {
      continue;
    }
    const isBoundary = i === 0 || i === rows.length - 1;
    const isMonday = rows[i].weekday === 1;
    const farEnough = (i - lastPicked) * rowStepPx >= minLabelGapPx;

    if (i === 0) {
      out.add(i);
      lastPicked = i;
    } else if (stride >= 5 && stride <= 9 && rows[i].slotCount === DAY_SLOTS) {
      if (isMonday && farEnough) {
        out.add(i);
        lastPicked = i;
      }
    } else if (farEnough && (i % stride === 0 || isBoundary)) {
      out.add(i);
      lastPicked = i;
    }
  }
  return out;
}

/** Find the nearest non-empty 5-minute bucket in direction `dir` (-1 or +1) from `fromSlot`. */
export function findAdjacentActiveSlot(
  counts: Uint32Array,
  fromSlot: number,
  dir: -1 | 1,
): number | null {
  for (let s = fromSlot + dir; s >= 0 && s < counts.length; s += dir) {
    if ((counts[s] ?? 0) > 0) return s;
  }
  return null;
}
