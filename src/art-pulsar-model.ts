// Pure data & geometry model for Pulsar — a Joy Division "Unknown Pleasures" (CP 1919)
// stacked daily ridgeline visualization of relay activity across 24 hours.
import { SLOTS, type DayRow } from "./art-drafting-history";
import { midnight } from "./art-drafting-lib";

export type PulsarMetric = "all" | "humans" | "agents" | "split";
export type PulsarScale = "sqrt" | "linear" | "log";
export type PulsarWindow = 30 | 60 | 80 | 0;
export type PulsarOrder = "newest-front" | "oldest-front";

export type PulsarDay = {
  /** Local midnight Unix timestamp (seconds). */
  start: number;
  isToday: boolean;
  isWeekend: boolean;
  weekday: number; // 0=Sun .. 6=Sat
  human: Uint16Array;
  agent: Uint16Array;
  humanTotal: number;
  agentTotal: number;
  total: number;
  humanAuthors: number;
  agentAuthors: number;
  /** Gently smoothed 96-slot profile for the primary series (all/humans/agents; human in split). */
  primaryProfile: Float32Array;
  /** Gently smoothed 96-slot profile for the secondary series (agent in split; null otherwise). */
  secondaryProfile: Float32Array | null;
  /** Raw count peak slot (0..95) for the active metric. */
  peakSlot: number;
  /** Raw count at peakSlot for the active metric. */
  peakCount: number;
  /** Metric total for the day. */
  metricTotal: number;
  labelShort: string;
  labelFull: string;
};

export type PulsarSummary = {
  dayCount: number;
  totalMessages: number;
  humanMessages: number;
  agentMessages: number;
  avgPerDay: number;
  busiestDay: PulsarDay | null;
  peakSlotOverall: number;
  peakSlotValue: number;
  /** Normalized ceiling used across all visible rows for consistent comparison. */
  ceiling: number;
  dateRangeLabel: string;
};

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Format a local midnight timestamp as concise month/day (e.g. "Dec 4"). */
export function formatShortDate(startSec: number, isToday = false): string {
  if (isToday) return "Today";
  const d = new Date(startSec * 1000);
  return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
}

/** Format a local midnight timestamp as full weekday + date (e.g. "Fri Dec 4"). */
export function formatFullDate(startSec: number, isToday = false): string {
  const d = new Date(startSec * 1000);
  const base = `${WEEKDAY_SHORT[d.getDay()]} ${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
  return isToday ? `Today · ${base}` : base;
}

/** Format a quarter-hour slot (0..95) as "HH:MM" (24h local time). */
export function formatSlotTime(slot: number): string {
  const clamped = Math.max(0, Math.min(SLOTS - 1, Math.floor(slot)));
  const totalMin = clamped * 15;
  const hh = String(Math.floor(totalMin / 60)).padStart(2, "0");
  const mm = String(totalMin % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Format a quarter-hour slot range as "HH:MM–HH:MM". */
export function formatSlotRange(slot: number): string {
  const clamped = Math.max(0, Math.min(SLOTS - 1, Math.floor(slot)));
  const startMin = clamped * 15;
  const endMin = startMin + 15;
  const h0 = String(Math.floor(startMin / 60)).padStart(2, "0");
  const m0 = String(startMin % 60).padStart(2, "0");
  const h1 = String(Math.floor(endMin / 60)).padStart(2, "0");
  const m1 = String(endMin % 60).padStart(2, "0");
  return `${h0}:${m0}–${h1}:${m1}`;
}

/** Return the current local quarter-hour slot (0..95) for a given Unix timestamp in seconds. */
export function slotForTimestamp(sec: number, dayStartSec: number): number {
  const elapsed = Math.max(0, sec - dayStartSec);
  return Math.max(0, Math.min(SLOTS - 1, Math.floor(elapsed / 900)));
}

/**
 * Light 3-tap symmetric smoothing `[0.18, 0.64, 0.18]` across the 96 quarter-hour slots.
 * Preserves sharp, craggy pulsar peaks while removing single-bin aliasing.
 * Does NOT wrap midnight so 00:00 and 24:00 edges remain faithful to the day boundary.
 */
export function sampleRidgeProfile(raw: ArrayLike<number>): Float32Array {
  const n = raw.length;
  const out = new Float32Array(n);
  if (n === 0) return out;
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? raw[i - 1] : 0;
    const cur = raw[i];
    const next = i + 1 < n ? raw[i + 1] : 0;
    out[i] = Math.max(0, 0.18 * prev + 0.64 * cur + 0.18 * next);
  }
  return out;
}

/**
 * Normalize a non-negative ridge value against `ceiling` into `[0, 1]` using the selected curve.
 * - `sqrt`: balanced alpine relief — quiet days stay readable without clipping big peaks
 * - `linear`: raw proportional height
 * - `log`: high dynamic range — reveals overnight whispers and weekend activity
 */
export function normalizeAmplitude(value: number, ceiling: number, scale: PulsarScale): number {
  const v = Math.max(0, value);
  const top = Math.max(1e-6, ceiling);
  if (v <= 0) return 0;
  if (scale === "linear") {
    return Math.min(1, v / top);
  }
  if (scale === "log") {
    return Math.min(1, Math.log1p(v) / Math.log1p(top));
  }
  return Math.min(1, Math.sqrt(Math.min(1, v / top)));
}

function sumTyped(arr: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s;
}

function combinedSlots(human: Uint16Array, agent: Uint16Array): Float32Array {
  const out = new Float32Array(SLOTS);
  for (let i = 0; i < SLOTS; i++) {
    out[i] = (human[i] ?? 0) + (agent[i] ?? 0);
  }
  return out;
}

/**
 * Merge historical `dayHistory` rows with an optional live Today row, slice to the chosen window,
 * compute smoothed profiles, peak stats, global ceiling, and return the ordered stack ready to render.
 */
export function buildPulsarSeries(params: {
  historyDays: readonly DayRow[];
  todayRow?: DayRow | null;
  nowSec?: number;
  metric: PulsarMetric;
  windowDays: PulsarWindow;
  order: PulsarOrder;
}): { days: PulsarDay[]; summary: PulsarSummary } {
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const todayStart = midnight(nowSec);

  const byStart = new Map<number, DayRow>();
  for (const row of params.historyDays) {
    byStart.set(row.start, row);
  }
  if (params.todayRow) {
    byStart.set(params.todayRow.start, params.todayRow);
  }

  // Chronological ascending (oldest -> newest) before window slicing.
  let sorted = [...byStart.values()].sort((a, b) => a.start - b.start);

  // Trim leading empty days so the plot begins where relay history actually starts.
  let firstNonEmpty = 0;
  while (firstNonEmpty < sorted.length - 1 && sorted[firstNonEmpty].total === 0) {
    firstNonEmpty++;
  }
  if (firstNonEmpty > 0) {
    sorted = sorted.slice(firstNonEmpty);
  }

  if (params.windowDays > 0 && sorted.length > params.windowDays) {
    sorted = sorted.slice(sorted.length - params.windowDays);
  }

  let ceiling = 1;
  let totalMessages = 0;
  let humanMessages = 0;
  let agentMessages = 0;
  let busiestDay: PulsarDay | null = null;
  let peakSlotOverall = 0;
  let peakSlotValue = 0;

  const built: PulsarDay[] = sorted.map((row) => {
    const d = new Date(row.start * 1000);
    const weekday = d.getDay();
    const isWeekend = weekday === 0 || weekday === 6;
    const isToday = row.start === todayStart;
    const humanTotal = sumTyped(row.human);
    const agentTotal = sumTyped(row.agent);
    const total = humanTotal + agentTotal;

    let primaryRaw: ArrayLike<number>;
    let secondaryRaw: ArrayLike<number> | null = null;
    let metricTotal = total;

    if (params.metric === "humans") {
      primaryRaw = row.human;
      metricTotal = humanTotal;
    } else if (params.metric === "agents") {
      primaryRaw = row.agent;
      metricTotal = agentTotal;
    } else if (params.metric === "split") {
      primaryRaw = row.human;
      secondaryRaw = row.agent;
      metricTotal = total;
    } else {
      primaryRaw = combinedSlots(row.human, row.agent);
      metricTotal = total;
    }

    const primaryProfile = sampleRidgeProfile(primaryRaw);
    const secondaryProfile = secondaryRaw ? sampleRidgeProfile(secondaryRaw) : null;

    let peakSlot = 0;
    let peakCount = 0;
    for (let q = 0; q < SLOTS; q++) {
      const rawCount =
        params.metric === "humans"
          ? (row.human[q] ?? 0)
          : params.metric === "agents"
            ? (row.agent[q] ?? 0)
            : (row.human[q] ?? 0) + (row.agent[q] ?? 0);
      if (rawCount > peakCount) {
        peakCount = rawCount;
        peakSlot = q;
      }
      if (primaryProfile[q] > ceiling) ceiling = primaryProfile[q];
      if (secondaryProfile && secondaryProfile[q] > ceiling) ceiling = secondaryProfile[q];
    }

    if (peakCount > peakSlotValue) {
      peakSlotValue = peakCount;
      peakSlotOverall = peakSlot;
    }

    totalMessages += total;
    humanMessages += humanTotal;
    agentMessages += agentTotal;

    const item: PulsarDay = {
      start: row.start,
      isToday,
      isWeekend,
      weekday,
      human: row.human,
      agent: row.agent,
      humanTotal,
      agentTotal,
      total,
      humanAuthors: row.humans.length,
      agentAuthors: row.agents.length,
      primaryProfile,
      secondaryProfile,
      peakSlot,
      peakCount,
      metricTotal,
      labelShort: formatShortDate(row.start, isToday),
      labelFull: formatFullDate(row.start, isToday),
    };

    if (!busiestDay || item.metricTotal > busiestDay.metricTotal) {
      busiestDay = item;
    }
    return item;
  });

  const ordered = params.order === "oldest-front" ? [...built].reverse() : built;

  const firstDay = built[0];
  const lastDay = built[built.length - 1];
  const dateRangeLabel =
    firstDay && lastDay
      ? firstDay.start === lastDay.start
        ? firstDay.labelShort
        : `${formatShortDate(firstDay.start, false)} – ${lastDay.labelShort}`
      : "No days yet";

  const summary: PulsarSummary = {
    dayCount: built.length,
    totalMessages,
    humanMessages,
    agentMessages,
    avgPerDay: built.length > 0 ? Math.round(totalMessages / built.length) : 0,
    busiestDay,
    peakSlotOverall,
    peakSlotValue,
    ceiling,
    dateRangeLabel,
  };

  return { days: ordered, summary };
}

/**
 * Determine which row indices should display a quiet date label in the left margin
 * so labels stay evenly spaced and never vertically collide.
 */
export function pickMarginLabelIndices(
  days: readonly PulsarDay[],
  rowStepPx: number,
  minLabelGapPx = 22,
): Set<number> {
  const out = new Set<number>();
  if (days.length === 0) return out;
  const stride = Math.max(1, Math.ceil(minLabelGapPx / Math.max(1, rowStepPx)));

  // Always show Today (if present) and the top/bottom boundary rows when space allows.
  const todayIdx = days.findIndex((d) => d.isToday);
  if (todayIdx >= 0) out.add(todayIdx);

  // Prefer Mondays when stride is near a week; otherwise use clean regular stride.
  let lastPicked = -Infinity;
  for (let i = 0; i < days.length; i++) {
    if (todayIdx >= 0 && Math.abs(i - todayIdx) * rowStepPx < minLabelGapPx && i !== todayIdx) {
      continue;
    }
    const isBoundary = i === 0 || i === days.length - 1;
    const isMonday = days[i].weekday === 1;
    const farEnough = (i - lastPicked) * rowStepPx >= minLabelGapPx;

    if (i === 0) {
      out.add(i);
      lastPicked = i;
    } else if (stride >= 5 && stride <= 9) {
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
