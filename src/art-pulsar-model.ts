// Pure data & geometry model for Pulsar — a Joy Division "Unknown Pleasures" (CP 1919)
// stacked ridgeline visualization of relay activity at 5-minute fidelity, supporting
// 1 Week / line (Sun -> Sat, 2,016 five-minute buckets) and 1 Day / line (00:00 -> 24:00, 288 buckets).
import { FINE_SLOTS, SLOTS, type DayRow } from "./art-drafting-history";
import { midnight } from "./art-drafting-lib";

export type PulsarGrain = "week" | "day";
export type PulsarMetric = "all" | "humans" | "agents" | "split";
export type PulsarScale = "linear" | "peak" | "sqrt" | "log";
export type PulsarOrder = "newest-front" | "oldest-front";

export const DAY_SLOTS = FINE_SLOTS; // 288 five-minute buckets per day
export const WEEK_SLOTS = 7 * FINE_SLOTS; // 2,016 five-minute buckets per week (Sun 00:00 -> Sat 24:00)

export type PulsarRow = {
  /** Local midnight Unix timestamp (seconds) of the start of the week (Sunday) or day. */
  start: number;
  /** Number of horizontal buckets in this row (168 for week, 96 for day). */
  slotCount: number;
  /** True for This Week (in week grain) or Today (in day grain). */
  isCurrent: boolean;
  /** True for Saturday/Sunday rows in day grain; always false in week grain. */
  isWeekend: boolean;
  /** Calendar weekday (0=Sun..6=Sat) for day grain; 0 for week grain. */
  weekday: number;
  /** Raw human message counts per bucket. */
  human: Uint32Array;
  /** Raw agent message counts per bucket. */
  agent: Uint32Array;
  humanTotal: number;
  agentTotal: number;
  total: number;
  humanAuthors: number;
  agentAuthors: number;
  /** Gaussian-smoothed profile for the primary series (all/humans/agents; human in split). */
  primaryProfile: Float32Array;
  /** Gaussian-smoothed profile for the secondary series (agent in split; null otherwise). */
  secondaryProfile: Float32Array | null;
  /** Raw count peak slot index for the active metric. */
  peakSlot: number;
  /** Raw count at peakSlot for the active metric. */
  peakCount: number;
  /** Metric total for this row. */
  metricTotal: number;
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
  humanMessages: number;
  agentMessages: number;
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
    return isCurrent ? `This week · ${left} – ${right}` : `Week of ${left} – ${right}`;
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

function sumTyped(arr: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s;
}

function combinedTyped(a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = (a[i] ?? 0) + (b[i] ?? 0);
  }
  return out;
}

type RawBucketRow = {
  start: number;
  slotCount: number;
  isCurrent: boolean;
  isWeekend: boolean;
  weekday: number;
  human: Uint32Array;
  agent: Uint32Array;
  humanAuthors: number;
  agentAuthors: number;
};

/**
 * Extract 5-minute counts (288 buckets/day) from a DayRow.
 * Uses native `human5m`/`agent5m` when available; falls back to an exact-sum split of legacy
 * 15-minute `human`/`agent` buckets while v7 history backfills.
 */
function expand15mTo5m(arr15m: Uint16Array): Uint16Array {
  const out = new Uint16Array(DAY_SLOTS);
  const len = Math.min(SLOTS, arr15m.length);
  for (let q = 0; q < len; q++) {
    const v = arr15m[q] ?? 0;
    if (v === 0) continue;
    const base = Math.floor(v / 3);
    const rem = v - base * 3;
    const dst = q * 3;
    out[dst] = base;
    out[dst + 1] = base + rem;
    out[dst + 2] = base;
  }
  return out;
}

function getDay5m(row: DayRow): { human: Uint16Array; agent: Uint16Array } {
  if (row.human5m && row.human5m.length === DAY_SLOTS && row.agent5m && row.agent5m.length === DAY_SLOTS) {
    return { human: row.human5m, agent: row.agent5m };
  }
  return {
    human: expand15mTo5m(row.human),
    agent: expand15mTo5m(row.agent),
  };
}

/**
 * Merge historical `dayHistory` rows with an optional live Today row, aggregate into either
 * Sunday-anchored calendar weeks (2,016 five-minute buckets) or individual days (288 five-minute buckets),
 * preserve sharp jagged 5-minute peaks, slice to the chosen window, and compute global ceiling & summary.
 */
export function buildPulsarSeries(params: {
  historyDays: readonly DayRow[];
  todayRow?: DayRow | null;
  nowSec?: number;
  grain?: PulsarGrain;
  metric: PulsarMetric;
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

  // Trim leading empty days so the stack begins where relay history actually starts.
  let firstNonEmpty = 0;
  while (firstNonEmpty < sortedDays.length - 1 && sortedDays[firstNonEmpty].total === 0) {
    firstNonEmpty++;
  }
  if (firstNonEmpty > 0) {
    sortedDays = sortedDays.slice(firstNonEmpty);
  }

  let rawRows: RawBucketRow[];

  if (grain === "week") {
    // Aggregate daily 288 five-minute buckets into Sunday-anchored 2,016-bucket weeks (Sun 00:00 -> Sat 24:00).
    const weeks = new Map<
      number,
      {
        start: number;
        human: Uint32Array;
        agent: Uint32Array;
        humanAuthors: Set<number>;
        agentAuthors: Set<number>;
      }
    >();

    for (const dRow of sortedDays) {
      const ws = weekStartSunday(dRow.start);
      let wk = weeks.get(ws);
      if (!wk) {
        wk = {
          start: ws,
          human: new Uint32Array(WEEK_SLOTS),
          agent: new Uint32Array(WEEK_SLOTS),
          humanAuthors: new Set<number>(),
          agentAuthors: new Set<number>(),
        };
        weeks.set(ws, wk);
      }
      const dow = new Date(dRow.start * 1000).getDay(); // 0=Sun .. 6=Sat
      const fine = getDay5m(dRow);
      const offset = dow * DAY_SLOTS;
      for (let s = 0; s < DAY_SLOTS; s++) {
        wk.human[offset + s] += fine.human[s] ?? 0;
        wk.agent[offset + s] += fine.agent[s] ?? 0;
      }
      for (const h of dRow.humans) wk.humanAuthors.add(h);
      for (const a of dRow.agents) wk.agentAuthors.add(a);
    }

    rawRows = [...weeks.values()]
      .sort((a, b) => a.start - b.start)
      .map((wk) => ({
        start: wk.start,
        slotCount: WEEK_SLOTS,
        isCurrent: wk.start === thisWeekStart,
        isWeekend: false,
        weekday: 0,
        human: wk.human,
        agent: wk.agent,
        humanAuthors: wk.humanAuthors.size,
        agentAuthors: wk.agentAuthors.size,
      }));
  } else {
    rawRows = sortedDays.map((row) => {
      const weekday = new Date(row.start * 1000).getDay();
      const fine = getDay5m(row);
      return {
        start: row.start,
        slotCount: DAY_SLOTS,
        isCurrent: row.start === todayStart,
        isWeekend: weekday === 0 || weekday === 6,
        weekday,
        human: Uint32Array.from(fine.human),
        agent: Uint32Array.from(fine.agent),
        humanAuthors: row.humans.length,
        agentAuthors: row.agents.length,
      };
    });
  }

  if (maxRows > 0 && rawRows.length > maxRows) {
    rawRows = rawRows.slice(rawRows.length - maxRows);
  }

  // Zero blur: preserve raw 5-minute spikes so every burst renders as a jagged CP 1919 peak.
  const smoothSigma = 0;

  let ceiling = 1;
  let totalMessages = 0;
  let humanMessages = 0;
  let agentMessages = 0;
  let busiestRow: PulsarRow | null = null;
  let peakSlotOverall = 0;
  let peakSlotValue = 0;

  const built: PulsarRow[] = rawRows.map((row) => {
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
      primaryRaw = combinedTyped(row.human, row.agent);
      metricTotal = total;
    }

    const primaryProfile = sampleRidgeProfile(primaryRaw, smoothSigma);
    const secondaryProfile = secondaryRaw ? sampleRidgeProfile(secondaryRaw, smoothSigma) : null;

    let peakSlot = 0;
    let peakCount = 0;
    for (let q = 0; q < row.slotCount; q++) {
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

    const item: PulsarRow = {
      start: row.start,
      slotCount: row.slotCount,
      isCurrent: row.isCurrent,
      isWeekend: row.isWeekend,
      weekday: row.weekday,
      human: row.human,
      agent: row.agent,
      humanTotal,
      agentTotal,
      total,
      humanAuthors: row.humanAuthors,
      agentAuthors: row.agentAuthors,
      primaryProfile,
      secondaryProfile,
      peakSlot,
      peakCount,
      metricTotal,
      labelShort: formatShortDate(row.start, row.isCurrent, grain),
      labelFull: formatFullRowLabel(row.start, row.isCurrent, grain),
    };

    if (!busiestRow || item.metricTotal > busiestRow.metricTotal) {
      busiestRow = item;
    }
    return item;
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
    humanMessages,
    agentMessages,
    avgPerRow: built.length > 0 ? Math.round(totalMessages / built.length) : 0,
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

  // Always show the current week/day if present.
  const currentIdx = rows.findIndex((r) => r.isCurrent);
  if (currentIdx >= 0) out.add(currentIdx);

  let lastPicked = -Infinity;
  for (let i = 0; i < rows.length; i++) {
    if (currentIdx >= 0 && Math.abs(i - currentIdx) * rowStepPx < minLabelGapPx && i !== currentIdx) {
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
