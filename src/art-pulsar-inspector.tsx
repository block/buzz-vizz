// Tufte-inspired sparkline & small-multiple data-viz inspector for Pulsar:
// - PulsarOverview (default docked rail): macro People vs. Agents trajectory sparkline,
//   all-time peak 5m burst, 7×24 circadian heatmap matrix (or 24h dual cadence in Day mode),
//   overall voice composition, and Top 5 busiest rows with inline waveform sparklines.
// - PulsarInspector (hover & pinned rail): timeline position sparkline, active 5m hero readout,
//   dual-trace People/Agents oscilloscope (scrubbable when pinned), zoomed ±1h (25×5m) stacked
//   burst-shape micro-bars, 7-day (or 4×6h) small-multiple aligned sparklines on a shared Y-scale,
//   and (when pinned) pure visual 5-minute burst anatomy: 30×10s arrival cadence histogram,
//   channel share horizontal bars, and voice concentration bars (no raw message prose).
import { React } from "./react";
import {
  DAY_SLOTS,
  findAdjacentActiveSlot,
  formatSlotRange,
  formatSlotTime,
  normalizeAmplitude,
  slotTimeRangeSec,
  type PulsarGrain,
  type PulsarRow,
  type PulsarScale,
} from "./art-pulsar-model";
import type { RelayObserver } from "./observer";
import { channelOf, isAgentEvent, type NostrEvent } from "./relay-bridge";

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const DAY_PERIODS = [
  { label: "00–06", title: "Night (00:00–06:00)", startSlot: 0, endSlot: 72 },
  { label: "06–12", title: "Morning (06:00–12:00)", startSlot: 72, endSlot: 144 },
  { label: "12–18", title: "Afternoon (12:00–18:00)", startSlot: 144, endSlot: 216 },
  { label: "18–24", title: "Evening (18:00–24:00)", startSlot: 216, endSlot: DAY_SLOTS },
] as const;

const CADENCE_BINS = 30; // 30 × 10-second bins across a 5-minute (300s) bucket

type SpikeChannelStat = {
  id: string;
  count: number;
};

type SpikeVoiceStat = {
  pubkey: string;
  count: number;
  isAgent: boolean;
};

type SpikeAnatomy = {
  total: number;
  humanCount: number;
  agentCount: number;
  humanBins: number[];
  agentBins: number[];
  maxBin: number;
  channels: SpikeChannelStat[];
  voices: SpikeVoiceStat[];
};

const SPIKE_CACHE_CAP = 64;
const spikeCacheByObserver = new WeakMap<RelayObserver, Map<string, SpikeAnatomy>>();

function getSpikeCache(observer: RelayObserver): Map<string, SpikeAnatomy> {
  let cache = spikeCacheByObserver.get(observer);
  if (!cache) {
    cache = new Map<string, SpikeAnatomy>();
    spikeCacheByObserver.set(observer, cache);
  }
  return cache;
}

function formatCompactCount(n: number): string {
  if (n >= 100_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

/** Max-pool a Uint32Array slice `[startSlot, endSlot)` into `bins` SVG polyline points. */
function buildSparklinePath(
  arr: Uint32Array,
  startSlot: number,
  endSlot: number,
  bins: number,
  w: number,
  h: number,
  refMax: number,
  scale: PulsarScale,
  padX = 1,
  padTop = 2,
  padBottom = 2,
): { line: string; area: string } {
  const span = Math.max(1, endSlot - startSlot);
  const count = Math.max(2, Math.min(bins, span));
  const usableW = Math.max(1, w - padX * 2);
  const baseY = h - padBottom;
  const usableH = Math.max(1, baseY - padTop);
  const safeMax = Math.max(1, refMax);

  const pts: string[] = [];
  for (let b = 0; b < count; b++) {
    const s0 = startSlot + Math.floor((b * span) / count);
    const s1 = startSlot + Math.max(Math.floor((b * span) / count) + 1, Math.floor(((b + 1) * span) / count));
    let peak = 0;
    for (let s = s0; s < s1 && s < endSlot; s++) {
      const v = arr[s] ?? 0;
      if (v > peak) peak = v;
    }
    const amp = normalizeAmplitude(peak, safeMax, scale);
    const x = padX + ((b + 0.5) / count) * usableW;
    const y = baseY - amp * usableH;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }

  const line = `M ${pts.join(" L ")}`;
  const area = `${line} L ${(w - padX).toFixed(1)},${baseY.toFixed(1)} L ${padX.toFixed(1)},${baseY.toFixed(1)} Z`;
  return { line, area };
}

function buildSpikeAnatomy(
  events: readonly NostrEvent[],
  startSec: number,
  endSec: number,
  observer: RelayObserver,
): SpikeAnatomy {
  const seen = new Set<string>();
  const chCounts = new Map<string, number>();
  const voiceMap = new Map<string, { count: number; isAgent: boolean }>();
  const humanBins = new Array<number>(CADENCE_BINS).fill(0);
  const agentBins = new Array<number>(CADENCE_BINS).fill(0);
  const duration = Math.max(1, endSec - startSec);
  let humanCount = 0;
  let agentCount = 0;

  for (const e of events) {
    if (e.kind !== 9) continue;
    if (seen.has(e.id)) continue;
    seen.add(e.id);

    const ch = channelOf(e);
    if (ch) chCounts.set(ch, (chCounts.get(ch) ?? 0) + 1);

    const prof = observer.getProfileSummary(e.pubkey);
    const agent = isAgentEvent(e) || prof.isAgent;
    if (agent) agentCount++;
    else humanCount++;

    const bin = Math.max(0, Math.min(CADENCE_BINS - 1, Math.floor(((e.created_at - startSec) / duration) * CADENCE_BINS)));
    if (agent) agentBins[bin]++;
    else humanBins[bin]++;

    const prev = voiceMap.get(e.pubkey);
    if (prev) {
      prev.count++;
      if (agent) prev.isAgent = true;
    } else {
      voiceMap.set(e.pubkey, { count: 1, isAgent: agent });
    }
  }

  let maxBin = 1;
  for (let i = 0; i < CADENCE_BINS; i++) {
    const sum = humanBins[i] + agentBins[i];
    if (sum > maxBin) maxBin = sum;
  }

  const channels: SpikeChannelStat[] = [...chCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id, count]) => ({ id, count }));

  const voices: SpikeVoiceStat[] = [...voiceMap.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 5)
    .map(([pubkey, v]) => ({ pubkey, count: v.count, isAgent: v.isAgent }));

  return {
    total: seen.size,
    humanCount,
    agentCount,
    humanBins,
    agentBins,
    maxBin,
    channels,
    voices,
  };
}

export type PulsarInspectorProps = {
  row: PulsarRow;
  rowIndex: number;
  allRows: readonly PulsarRow[];
  activeSlot: number;
  grain: PulsarGrain;
  scale: PulsarScale;
  ceiling: number;
  loadedRowCount: number;
  isPinned: boolean;
  docked?: boolean;
  redact?: boolean;
  observer: RelayObserver;
  onSelectSlot: (slot: number) => void;
  onUnpin: () => void;
};

export function PulsarInspector({
  row,
  rowIndex,
  allRows,
  activeSlot,
  grain,
  scale,
  ceiling,
  loadedRowCount,
  isPinned,
  docked = false,
  redact = false,
  observer,
  onSelectSlot,
  onUnpin,
}: PulsarInspectorProps) {
  const svgRef = React.useRef<SVGSVGElement>(null);
  const draggingRef = React.useRef(false);
  const redactionRef = React.useRef({
    ch: new Map<string, string>(),
    human: new Map<string, string>(),
    agent: new Map<string, string>(),
  });
  const redactChannel = (id: string): string => {
    const m = redactionRef.current.ch;
    let label = m.get(id);
    if (!label) {
      label = `ch-${String(m.size + 1).padStart(2, "0")}`;
      m.set(id, label);
    }
    return label;
  };
  const redactVoice = (pubkey: string, isAgent: boolean): string => {
    const m = isAgent ? redactionRef.current.agent : redactionRef.current.human;
    let label = m.get(pubkey);
    if (!label) {
      label = `${isAgent ? "Agent" : "Human"} ${String(m.size + 1).padStart(2, "0")}`;
      m.set(pubkey, label);
    }
    return label;
  };

  const [spikeData, setSpikeData] = React.useState<SpikeAnatomy | null>(null);
  const [spikeLoading, setSpikeLoading] = React.useState(false);
  const [spikeErr, setSpikeErr] = React.useState<string | null>(null);
  const [, setMetaRev] = React.useState(0);

  // Re-render quietly when resolved profiles or channel names arrive.
  React.useEffect(() => {
    if (!isPinned) return;
    const offProf = observer.subscribeProfiles(() => setMetaRev((n) => n + 1));
    const offCh = observer.subscribeChannels(() => setMetaRev((n) => n + 1));
    return () => {
      offProf();
      offCh();
    };
  }, [isPinned, observer]);

  const clampedSlot = Math.max(0, Math.min(row.slotCount - 1, activeSlot));
  const slotTotal = row.counts[clampedSlot] ?? 0;
  const slotHuman = row.humanCounts[clampedSlot] ?? 0;
  const slotAgent = row.agentCounts[clampedSlot] ?? 0;
  const slotRatePerMin = slotTotal / 5;
  const isAtPeak = row.peakCount > 0 && clampedSlot === row.peakSlot;
  const peakPct = row.peakCount > 0 ? Math.min(100, Math.round((slotTotal / row.peakCount) * 100)) : 0;

  // On-demand 5-minute burst anatomy when pinned on a non-empty bucket.
  React.useEffect(() => {
    if (!isPinned || row.isPending || slotTotal <= 0) {
      setSpikeData(null);
      setSpikeLoading(false);
      setSpikeErr(null);
      return;
    }

    const { startSec, endSec } = slotTimeRangeSec(row, clampedSlot);
    const cache = getSpikeCache(observer);
    const cacheKey = `${startSec}-${endSec}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      setSpikeData(cached);
      setSpikeLoading(false);
      setSpikeErr(null);
      const keys = cached.voices.map((v) => v.pubkey);
      if (keys.length) observer.ensureProfiles(keys);
      return;
    }

    const controller = new AbortController();
    let active = true;
    setSpikeLoading(true);
    setSpikeErr(null);

    const timer = window.setTimeout(() => {
      void observer
        .queryEvents(
          { kinds: [9], since: startSec, until: endSec - 1, limit: 250 },
          { timeoutMs: 10_000, signal: controller.signal },
        )
        .then((events) => {
          if (!active || controller.signal.aborted) return;
          const snap = buildSpikeAnatomy(events, startSec, endSec, observer);
          if (cache.size >= SPIKE_CACHE_CAP) {
            const firstKey = cache.keys().next().value;
            if (firstKey) cache.delete(firstKey);
          }
          cache.set(cacheKey, snap);
          const keys = snap.voices.map((v) => v.pubkey);
          if (keys.length) observer.ensureProfiles(keys);
          setSpikeData(snap);
        })
        .catch((err) => {
          if (!active || controller.signal.aborted) return;
          setSpikeErr(err instanceof Error ? err.message : "Could not load burst");
        })
        .finally(() => {
          if (active) setSpikeLoading(false);
        });
    }, 130);

    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isPinned, row, clampedSlot, slotTotal, observer]);

  // 1. Timeline position sparkline: where this row sits across all visible rows.
  const timelineSpark = React.useMemo(() => {
    if (allRows.length < 2) return null;
    const W = 290;
    const H = 22;
    const padX = 3;
    const padY = 3;
    const usableW = W - padX * 2;
    const baseY = H - padY;
    const usableH = baseY - padY;

    let maxTot = 1;
    let sumTot = 0;
    let nonEmpty = 0;
    for (const r of allRows) {
      if (!r.isPending && r.total > maxTot) maxTot = r.total;
      if (!r.isPending && r.total > 0) {
        sumTot += r.total;
        nonEmpty++;
      }
    }
    const avgTot = nonEmpty > 0 ? sumTot / nonEmpty : 0;
    const pts: string[] = [];
    let focusX = padX;
    let focusY = baseY;

    for (let i = 0; i < allRows.length; i++) {
      const r = allRows[i];
      const frac = allRows.length > 1 ? i / (allRows.length - 1) : 0.5;
      const x = padX + frac * usableW;
      const y = baseY - (r.isPending ? 0 : (r.total / maxTot) * usableH);
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      if (i === rowIndex) {
        focusX = x;
        focusY = y;
      }
    }

    const avgY = baseY - (avgTot / maxTot) * usableH;
    return { W, H, baseY, padX, avgY, line: `M ${pts.join(" L ")}`, focusX, focusY };
  }, [allRows, rowIndex]);

  // 2. Dual-trace zoomed oscilloscope (total silhouette + People ink + Agents accent).
  const osc = React.useMemo(() => {
    const W = 290;
    const H = 52;
    const padX = 2;
    const padTop = 5;
    const baseY = H - 4;
    const usableW = W - padX * 2;
    const usableH = baseY - padTop;
    const bins = Math.min(168, row.slotCount);
    const refCeiling = Math.max(1, row.peakCount, ceiling * 0.4);

    const totalPath = buildSparklinePath(row.counts, 0, row.slotCount, bins, W, H, refCeiling, scale, padX, padTop, 4);
    const humanPath = buildSparklinePath(row.humanCounts, 0, row.slotCount, bins, W, H, refCeiling, scale, padX, padTop, 4);
    const agentPath = buildSparklinePath(row.agentCounts, 0, row.slotCount, bins, W, H, refCeiling, scale, padX, padTop, 4);

    const slotX = padX + ((clampedSlot + 0.5) / row.slotCount) * usableW;
    const slotAmp = normalizeAmplitude(row.counts[clampedSlot] ?? 0, refCeiling, scale);
    const slotY = baseY - slotAmp * usableH;

    const peakX = padX + ((row.peakSlot + 0.5) / row.slotCount) * usableW;
    const peakAmp = normalizeAmplitude(row.counts[row.peakSlot] ?? 0, refCeiling, scale);
    const peakY = baseY - peakAmp * usableH;

    return {
      W,
      H,
      padX,
      baseY,
      totalLine: totalPath.line,
      totalArea: totalPath.area,
      humanLine: humanPath.line,
      agentLine: agentPath.line,
      slotX,
      slotY,
      peakX,
      peakY,
    };
  }, [row, clampedSlot, ceiling, scale]);

  // 3. Zoomed ±60m (25 × 5-minute buckets) stacked micro-bars around clampedSlot.
  const localWindow = React.useMemo(() => {
    const radius = 12; // 12 before + active + 12 after = 25 buckets (2h 05m span)
    const start = Math.max(0, Math.min(row.slotCount - 25, clampedSlot - radius));
    const end = Math.min(row.slotCount, start + 25);
    let maxVal = 1;
    const bars: { slot: number; total: number; human: number; agent: number }[] = [];
    for (let s = start; s < end; s++) {
      const total = row.counts[s] ?? 0;
      const human = row.humanCounts[s] ?? 0;
      const agent = row.agentCounts[s] ?? 0;
      if (total > maxVal) maxVal = total;
      bars.push({ slot: s, total, human, agent });
    }
    return {
      bars,
      maxVal,
      startLabel: formatSlotTime(start, grain),
      endLabel: formatSlotTime(Math.max(start, end - 1), grain),
    };
  }, [row, clampedSlot, grain]);

  // 4. Small Multiples: 7 aligned daily sparklines (Week) or 4 aligned 6-hour sparklines (Day),
  // all sharing a single honest Y-scale (`sharedMax`).
  const smallMultiples = React.useMemo(() => {
    const W = 196;
    const H = 18;
    const sharedMax = Math.max(1, row.peakCount);

    if (grain === "week") {
      return WEEKDAY_SHORT.map((lbl, dIdx) => {
        const startSlot = dIdx * DAY_SLOTS;
        const endSlot = Math.min(row.slotCount, startSlot + DAY_SLOTS);
        const total = row.dayTotals[dIdx] ?? 0;
        const peak = row.dayPeaks[dIdx] ?? { slot: startSlot, count: 0 };
        const humanPath = buildSparklinePath(row.humanCounts, startSlot, endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
        const agentPath = buildSparklinePath(row.agentCounts, startSlot, endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
        const totalPath = buildSparklinePath(row.counts, startSlot, endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
        const isActive = clampedSlot >= startSlot && clampedSlot < endSlot;
        const cursorX = isActive
          ? 1 + ((clampedSlot - startSlot + 0.5) / Math.max(1, endSlot - startSlot)) * (W - 2)
          : null;
        return {
          key: `${lbl}-${dIdx}`,
          label: lbl,
          startSlot,
          endSlot,
          total,
          peakSlot: peak.slot,
          peakCount: peak.count,
          isActive,
          cursorX,
          totalArea: totalPath.area,
          humanLine: humanPath.line,
          agentLine: agentPath.line,
          W,
          H,
        };
      });
    }

    return DAY_PERIODS.map((p) => {
      let total = 0;
      let peakSlot = p.startSlot;
      let peakCount = 0;
      for (let s = p.startSlot; s < p.endSlot; s++) {
        const c = row.counts[s] ?? 0;
        total += c;
        if (c > peakCount) {
          peakCount = c;
          peakSlot = s;
        }
      }
      const humanPath = buildSparklinePath(row.humanCounts, p.startSlot, p.endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
      const agentPath = buildSparklinePath(row.agentCounts, p.startSlot, p.endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
      const totalPath = buildSparklinePath(row.counts, p.startSlot, p.endSlot, 72, W, H, sharedMax, scale, 1, 2, 2);
      const isActive = clampedSlot >= p.startSlot && clampedSlot < p.endSlot;
      const cursorX = isActive
        ? 1 + ((clampedSlot - p.startSlot + 0.5) / Math.max(1, p.endSlot - p.startSlot)) * (W - 2)
        : null;
      return {
        key: p.label,
        label: p.label,
        startSlot: p.startSlot,
        endSlot: p.endSlot,
        total,
        peakSlot,
        peakCount,
        isActive,
        cursorX,
        totalArea: totalPath.area,
        humanLine: humanPath.line,
        agentLine: agentPath.line,
        W,
        H,
      };
    });
  }, [row, grain, scale, clampedSlot]);

  const scrubFromClientX = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const slot = Math.max(0, Math.min(row.slotCount - 1, Math.floor(frac * row.slotCount)));
    onSelectSlot(slot);
  };

  const humanPct = row.total > 0 ? Math.round((row.humanTotal / row.total) * 100) : 0;
  const agentPct = row.total > 0 ? 100 - humanPct : 0;
  const canNav = !redact && observer.canNavigate();
  const prevActiveSlot = isPinned && !row.isPending ? findAdjacentActiveSlot(row.counts, clampedSlot, -1) : null;
  const nextActiveSlot = isPinned && !row.isPending ? findAdjacentActiveSlot(row.counts, clampedSlot, 1) : null;

  return (
    <aside
      className={`bv-pul-inspector${docked ? " docked" : ""}${isPinned ? " pinned" : ""}`}
      aria-label={grain === "week" ? "Selected week details" : "Selected day details"}
    >
      {/* 1. Header + inline history trajectory sparkline */}
      <div className="bv-pul-insp-top">
        <div className="bv-pul-insp-title-group">
          <strong className="bv-pul-insp-date">{row.labelFull}</strong>
          {!row.isPending && row.rank > 0 && loadedRowCount > 1 && (
            <span className="bv-pul-insp-rank">
              #{row.rank} of {loadedRowCount}
              {row.vsAvgPct !== null && (
                <span className={`bv-pul-insp-delta${row.vsAvgPct >= 0 ? " up" : " dn"}`}>
                  {" "}
                  {row.vsAvgPct >= 0 ? `+${row.vsAvgPct}%` : `${row.vsAvgPct}%`} avg
                </span>
              )}
            </span>
          )}
        </div>
        {isPinned && (
          <div className="bv-pul-insp-actions">
            {redact && <span className="bv-pul-insp-public">PUBLIC</span>}
            <span className="bv-pul-insp-pin">PINNED</span>
            <button
              type="button"
              className="bv-pul-insp-close"
              aria-label="Unpin ridge"
              title="Unpin (Esc or click ridge)"
              onClick={onUnpin}
            >
              ×
            </button>
          </div>
        )}
      </div>

      {timelineSpark && (
        <div className="bv-pul-pos-spark" aria-label="Position in timeline">
          <svg
            viewBox={`0 0 ${timelineSpark.W} ${timelineSpark.H}`}
            preserveAspectRatio="none"
            className="bv-pul-pos-svg"
          >
            <line
              x1={timelineSpark.padX}
              y1={timelineSpark.avgY}
              x2={timelineSpark.W - timelineSpark.padX}
              y2={timelineSpark.avgY}
              className="bv-pul-spark-avg"
            />
            <path d={timelineSpark.line} className="bv-pul-spark-line" />
            <line
              x1={timelineSpark.focusX}
              y1={timelineSpark.focusY}
              x2={timelineSpark.focusX}
              y2={timelineSpark.baseY}
              className="bv-pul-osc-cursor"
            />
            <circle cx={timelineSpark.focusX} cy={timelineSpark.focusY} r="2.6" className="bv-pul-osc-dot" />
          </svg>
        </div>
      )}

      {/* 2. Hero 5-minute bucket readout */}
      <div className="bv-pul-insp-hero">
        <div className="bv-pul-insp-hero-left">
          <div className="bv-pul-insp-time-row">
            <span className="bv-pul-insp-time">{formatSlotRange(clampedSlot, grain, row.start)}</span>
            {isAtPeak && <span className="bv-pul-insp-peak-badge">★ PEAK</span>}
          </div>
          {row.isPending ? (
            <div className="bv-pul-insp-sub">Backfilling 5-minute buckets…</div>
          ) : slotTotal > 0 ? (
            <div className="bv-pul-insp-sub">
              {slotRatePerMin >= 1 ? `${slotRatePerMin.toFixed(1)}/min` : `${slotRatePerMin.toFixed(2)}/min`}
              <span className="bv-pul-sep">·</span>
              {peakPct}% peak
              <span className="bv-pul-sep">·</span>
              {slotHuman}p / {slotAgent}a
            </div>
          ) : (
            <div className="bv-pul-insp-sub">Quiet 5-minute window</div>
          )}
        </div>
        {!row.isPending && (
          <div className="bv-pul-insp-big">
            <strong>{slotTotal.toLocaleString()}</strong>
            <span>msgs</span>
          </div>
        )}
      </div>

      {/* 3. Dual-trace zoomed oscilloscope (People ink + Agents accent) */}
      {!row.isPending && (
        <div className="bv-pul-insp-osc-wrap">
          <svg
            ref={svgRef}
            className={`bv-pul-insp-osc${isPinned ? " interactive" : ""}`}
            viewBox={`0 0 ${osc.W} ${osc.H}`}
            preserveAspectRatio="none"
            role={isPinned ? "slider" : "img"}
            aria-label={isPinned ? "Scrub 5-minute buckets" : "Row waveform preview"}
            aria-valuemin={0}
            aria-valuemax={row.slotCount - 1}
            aria-valuenow={clampedSlot}
            onPointerDown={(e) => {
              if (!isPinned) return;
              draggingRef.current = true;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              scrubFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!isPinned || !draggingRef.current) return;
              scrubFromClientX(e.clientX);
            }}
            onPointerUp={() => {
              draggingRef.current = false;
            }}
            onPointerCancel={() => {
              draggingRef.current = false;
            }}
          >
            <line
              x1={osc.padX}
              y1={osc.baseY}
              x2={osc.W - osc.padX}
              y2={osc.baseY}
              className="bv-pul-osc-base"
            />
            <path d={osc.totalArea} className="bv-pul-osc-area" />
            <path d={osc.humanLine} className="bv-pul-osc-human" />
            <path d={osc.agentLine} className="bv-pul-osc-agent" />
            {row.peakCount > 0 && (
              <circle cx={osc.peakX} cy={osc.peakY} r="2.0" className="bv-pul-osc-peak" />
            )}
            <line x1={osc.slotX} y1={2} x2={osc.slotX} y2={osc.baseY} className="bv-pul-osc-cursor" />
            <circle cx={osc.slotX} cy={osc.slotY} r="2.8" className="bv-pul-osc-dot" />
          </svg>

          <div className="bv-pul-insp-osc-foot">
            <span className="bv-pul-insp-osc-hint">
              {isPinned ? "Scrub · ←/→" : grain === "week" ? "Sun → Sat · people · agents" : "00:00 → 24:00"}
            </span>
            {isPinned && (
              <div className="bv-pul-insp-osc-btns">
                {row.peakCount > 0 && !isAtPeak && (
                  <button
                    type="button"
                    className="bv-pul-insp-jump"
                    onClick={() => onSelectSlot(row.peakSlot)}
                  >
                    ↗ Peak {formatSlotTime(row.peakSlot, grain)}
                  </button>
                )}
                <button
                  type="button"
                  className="bv-pul-insp-step"
                  disabled={prevActiveSlot === null}
                  aria-label="Previous active 5-minute burst"
                  title="Previous active burst (←)"
                  onClick={() => {
                    if (prevActiveSlot !== null) onSelectSlot(prevActiveSlot);
                  }}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="bv-pul-insp-step"
                  disabled={nextActiveSlot === null}
                  aria-label="Next active 5-minute burst"
                  title="Next active burst (→)"
                  onClick={() => {
                    if (nextActiveSlot !== null) onSelectSlot(nextActiveSlot);
                  }}
                >
                  ›
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. Zoomed ±1h window around active slot (25 × 5m stacked bars) */}
      {!row.isPending && (
        <div className="bv-pul-local-wrap" aria-label="Activity around this moment">
          <div className="bv-pul-drill-head">
            <span>AROUND THIS MOMENT</span>
            <span>
              {localWindow.startLabel} – {localWindow.endLabel}
            </span>
          </div>
          <div className="bv-pul-local-bars">
            {localWindow.bars.map((b) => {
              const totalPct = b.total > 0 ? Math.max(8, Math.round((b.total / localWindow.maxVal) * 100)) : 3;
              const humanShare = b.total > 0 ? (b.human / b.total) * 100 : 0;
              const agentShare = b.total > 0 ? 100 - humanShare : 0;
              const active = b.slot === clampedSlot;
              return (
                <button
                  key={b.slot}
                  type="button"
                  disabled={!isPinned}
                  className={`bv-pul-local-col${active ? " on" : ""}${isPinned ? " clickable" : ""}`}
                  title={`${formatSlotTime(b.slot, grain)}: ${b.total} msgs (${b.human}p / ${b.agent}a)`}
                  onClick={() => {
                    if (isPinned) onSelectSlot(b.slot);
                  }}
                >
                  <span className="bv-pul-local-stack" style={{ height: `${totalPct}%` }}>
                    {b.total > 0 ? (
                      <>
                        <span className="bv-pul-local-a" style={{ height: `${agentShare}%` }} />
                        <span className="bv-pul-local-h" style={{ height: `${humanShare}%` }} />
                      </>
                    ) : (
                      <span className="bv-pul-local-zero" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 5. Daily (Week) or 6-hour (Day) aligned activity traces */}
      {!row.isPending && (
        <div className="bv-pul-sm-sec" aria-label={grain === "week" ? "Activity by day" : "Activity by time of day"}>
          <div className="bv-pul-drill-head">
            <span>{grain === "week" ? "BY DAY" : "BY TIME OF DAY"}</span>
            <span>{grain === "week" ? "00–24h" : "6h blocks"}</span>
          </div>
          <div className="bv-pul-sm-grid">
            {smallMultiples.map((m) => (
              <button
                key={m.key}
                type="button"
                disabled={!isPinned || m.total <= 0}
                className={`bv-pul-sm-row${m.isActive ? " on" : ""}${isPinned && m.total > 0 ? " clickable" : ""}`}
                title={`${m.label}: ${m.total.toLocaleString()} msgs (peak ${m.peakCount})${isPinned && m.total > 0 ? " · click anywhere on trace to jump" : ""}`}
                onClick={(e) => {
                  if (!isPinned || m.total <= 0) return;
                  const svg = e.currentTarget.querySelector("svg");
                  if (svg) {
                    const rect = svg.getBoundingClientRect();
                    if (rect.width > 0 && e.clientX >= rect.left && e.clientX <= rect.right) {
                      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                      const span = Math.max(1, m.endSlot - m.startSlot);
                      onSelectSlot(Math.min(m.endSlot - 1, m.startSlot + Math.floor(frac * span)));
                      return;
                    }
                  }
                  onSelectSlot(m.peakSlot);
                }}
              >
                <span className="bv-pul-sm-lbl">{m.label}</span>
                <svg
                  className="bv-pul-sm-svg"
                  viewBox={`0 0 ${m.W} ${m.H}`}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <line x1={m.W * 0.25} y1={1} x2={m.W * 0.25} y2={m.H - 2} className="bv-pul-sm-guide" />
                  <line x1={m.W * 0.5} y1={1} x2={m.W * 0.5} y2={m.H - 2} className="bv-pul-sm-guide" />
                  <line x1={m.W * 0.75} y1={1} x2={m.W * 0.75} y2={m.H - 2} className="bv-pul-sm-guide" />
                  <line x1={1} y1={m.H - 2} x2={m.W - 1} y2={m.H - 2} className="bv-pul-osc-base" />
                  {m.total > 0 && (
                    <>
                      <path d={m.totalArea} className="bv-pul-osc-area" />
                      <path d={m.humanLine} className="bv-pul-osc-human" />
                      <path d={m.agentLine} className="bv-pul-osc-agent" />
                    </>
                  )}
                  {m.cursorX !== null && (
                    <line x1={m.cursorX} y1={0} x2={m.cursorX} y2={m.H} className="bv-pul-osc-cursor" />
                  )}
                </svg>
                <span className="bv-pul-sm-val">{m.total > 0 ? formatCompactCount(m.total) : "·"}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 6. Compact KPI strip + People/Agents hairline ratio */}
      {!row.isPending && (
        <div className="bv-pul-insp-stats">
          <div className="bv-pul-stat-grid">
            <div className="bv-pul-stat">
              <span className="bv-pul-stat-k">{grain === "week" ? "Week" : "Day"}</span>
              <strong className="bv-pul-stat-v">{row.total.toLocaleString()}</strong>
            </div>
            <div className="bv-pul-stat">
              <span className="bv-pul-stat-k">Peak 5m</span>
              <strong className="bv-pul-stat-v">
                {row.peakCount.toLocaleString()}
                <small> {formatSlotTime(row.peakSlot, grain)}</small>
              </strong>
            </div>
            <div className="bv-pul-stat">
              <span className="bv-pul-stat-k">Voices</span>
              <strong className="bv-pul-stat-v">{row.authors.toLocaleString()}</strong>
            </div>
          </div>

          {row.total > 0 && (
            <div className="bv-pul-ratio">
              <div className="bv-pul-ratio-bar" aria-hidden="true">
                <span className="bv-pul-ratio-h" style={{ width: `${humanPct}%` }} />
                <span className="bv-pul-ratio-a" style={{ width: `${agentPct}%` }} />
              </div>
              <div className="bv-pul-ratio-lbls">
                <span>
                  People <strong>{humanPct}%</strong> ({row.humanAuthors})
                </span>
                <span>
                  Agents <strong>{agentPct}%</strong> ({row.agentAuthors})
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 7. 5-Minute window breakdown when pinned */}
      {isPinned && !row.isPending && (
        <div className="bv-pul-insp-drill">
          <div className="bv-pul-drill-head">
            <span>WITHIN THIS 5-MIN WINDOW</span>
            {spikeLoading ? (
              <span className="bv-pul-drill-loading">reading…</span>
            ) : (
              spikeData && <span>10s intervals</span>
            )}
          </div>

          {slotTotal <= 0 ? (
            <div className="bv-pul-drill-empty">
              <span>Quiet 5-minute window.</span>
              {row.peakCount > 0 && (
                <button
                  type="button"
                  className="bv-pul-insp-jump"
                  onClick={() => onSelectSlot(row.peakSlot)}
                >
                  Jump to peak ({row.peakCount})
                </button>
              )}
            </div>
          ) : spikeErr ? (
            <div className="bv-pul-drill-empty">{spikeErr}</div>
          ) : spikeData ? (
            <>
              {/* 30 × 10-second arrival cadence micro-histogram */}
              <div className="bv-pul-cadence" aria-label="10-second arrival cadence across 5 minutes">
                {spikeData.humanBins.map((hCount, idx) => {
                  const aCount = spikeData.agentBins[idx] ?? 0;
                  const sum = hCount + aCount;
                  const pct = sum > 0 ? Math.max(10, Math.round((sum / spikeData.maxBin) * 100)) : 4;
                  const hPct = sum > 0 ? (hCount / sum) * 100 : 0;
                  const aPct = sum > 0 ? 100 - hPct : 0;
                  const secLabel = `${Math.floor((idx * 10) / 60)}:${String((idx * 10) % 60).padStart(2, "0")}`;
                  return (
                    <span
                      key={idx}
                      className="bv-pul-cad-col"
                      title={`+${secLabel}: ${sum} msgs (${hCount}p / ${aCount}a)`}
                    >
                      <span className="bv-pul-cad-stack" style={{ height: `${pct}%` }}>
                        {sum > 0 ? (
                          <>
                            <span className="bv-pul-local-a" style={{ height: `${aPct}%` }} />
                            <span className="bv-pul-local-h" style={{ height: `${hPct}%` }} />
                          </>
                        ) : (
                          <span className="bv-pul-local-zero" />
                        )}
                      </span>
                    </span>
                  );
                })}
              </div>
              <div className="bv-pul-cad-axis">
                <span>+0:00</span>
                <span>{spikeData.total} sampled · {spikeData.humanCount}p / {spikeData.agentCount}a</span>
                <span>+5:00</span>
              </div>

              {/* Active channels (clickable to open in Buzz) */}
              {spikeData.channels.length > 0 && (
                <div className="bv-pul-hbar-sec" aria-label="Channels in this 5-minute window">
                  <div className="bv-pul-drill-head">
                    <span>CHANNELS</span>
                    <span>{spikeData.channels.length} active</span>
                  </div>
                  <div className="bv-pul-hbars">
                    {spikeData.channels.map((ch) => {
                      const name = redact
                        ? redactChannel(ch.id)
                        : observer.getChannelName(ch.id) || ch.id.slice(0, 8);
                      const maxCh = Math.max(1, spikeData.channels[0]?.count ?? 1);
                      const wPct = Math.max(8, Math.round((ch.count / maxCh) * 100));
                      const sharePct = spikeData.total > 0 ? Math.round((ch.count / spikeData.total) * 100) : 0;
                      if (redact) {
                        return (
                          <div key={ch.id} className="bv-pul-hbar-row" title={`#${name}`}>
                            <span className="bv-pul-hbar-fill" style={{ width: `${wPct}%` }} aria-hidden="true" />
                            <span className="bv-pul-hbar-lbl">#{name}</span>
                            <span className="bv-pul-hbar-val">
                              {ch.count} <small>{sharePct}%</small>
                            </span>
                          </div>
                        );
                      }
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          disabled={!canNav}
                          className={`bv-pul-hbar-row${canNav ? " clickable" : ""}`}
                          title={canNav ? `Open #${name} in Buzz` : `#${name}`}
                          onClick={() => {
                            if (canNav) void observer.navigateToConversation(ch.id);
                          }}
                        >
                          <span className="bv-pul-hbar-fill" style={{ width: `${wPct}%` }} aria-hidden="true" />
                          <span className="bv-pul-hbar-lbl">#{name}</span>
                          <span className="bv-pul-hbar-val">
                            {ch.count} <small>{sharePct}%</small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Active voices */}
              {spikeData.voices.length > 0 && (
                <div className="bv-pul-hbar-sec" aria-label="Voices in this 5-minute window">
                  <div className="bv-pul-drill-head">
                    <span>VOICES</span>
                    <span>top {spikeData.voices.length}</span>
                  </div>
                  <div className="bv-pul-hbars">
                    {spikeData.voices.map((v) => {
                      const voiceName = redact
                        ? redactVoice(v.pubkey, v.isAgent)
                        : observer.getProfileSummary(v.pubkey).name;
                      const maxV = Math.max(1, spikeData.voices[0]?.count ?? 1);
                      const wPct = Math.max(8, Math.round((v.count / maxV) * 100));
                      return (
                        <div key={v.pubkey} className="bv-pul-hbar-row">
                          <span
                            className={`bv-pul-hbar-fill${v.isAgent ? " agent" : " human"}`}
                            style={{ width: `${wPct}%` }}
                            aria-hidden="true"
                          />
                          <span className="bv-pul-hbar-lbl">
                            {voiceName}
                            {v.isAgent && <span className="bv-pul-voice-tag">AI</span>}
                          </span>
                          <span className="bv-pul-hbar-val">{v.count}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {!isPinned && !row.isPending && (
        <div className="bv-pul-insp-foot">Click ridge to pin &amp; inspect</div>
      )}
    </aside>
  );
}

export type PulsarOverviewProps = {
  days: readonly PulsarRow[];
  grain: PulsarGrain;
  scale: PulsarScale;
  dateRangeLabel: string;
  totalMessages: number;
  avgPerRow: number;
  onPinRow: (rowIndex: number, slot: number) => void;
  onPreviewRow: (rowIndex: number | null) => void;
};

/**
 * Tufte sparkline & small-multiple overview when no ridge is hovered/pinned:
 * macro People vs. Agents trajectory sparkline, 7×24 circadian heatmap matrix (or 24h dual cadence),
 * all-time peak 5m burst, overall voice ratio, and Top 5 busiest rows with miniature inline waveforms.
 */
export function PulsarOverview({
  days,
  grain,
  scale,
  dateRangeLabel,
  totalMessages,
  avgPerRow,
  onPinRow,
  onPreviewRow,
}: PulsarOverviewProps) {
  const agg = React.useMemo(() => {
    let humanTotal = 0;
    let agentTotal = 0;
    let loadedRows = 0;
    let peakRowIdx = -1;
    let peakSlot = 0;
    let peakCount = 0;
    let maxRowTotal = 1;

    // 7 days × 24 hours matrix (168 cells) for Week grain; 24 hours People/Agents arrays for Day grain.
    const heatmap = Array.from({ length: 7 }, () => new Uint32Array(24));
    const hourHuman = new Uint32Array(24);
    const hourAgent = new Uint32Array(24);
    const ranked: { idx: number; row: PulsarRow }[] = [];

    for (let i = 0; i < days.length; i++) {
      const r = days[i];
      if (r.isPending) continue;
      if (r.total > 0) {
        loadedRows++;
        ranked.push({ idx: i, row: r });
        if (r.total > maxRowTotal) maxRowTotal = r.total;
      }
      humanTotal += r.humanTotal;
      agentTotal += r.agentTotal;
      if (r.peakCount > peakCount) {
        peakCount = r.peakCount;
        peakRowIdx = i;
        peakSlot = r.peakSlot;
      }

      if (grain === "week") {
        for (let d = 0; d < 7; d++) {
          const dayOffset = d * DAY_SLOTS;
          for (let h = 0; h < 24; h++) {
            const hStart = dayOffset + h * 12;
            let sum = 0;
            for (let k = 0; k < 12; k++) sum += r.counts[hStart + k] ?? 0;
            heatmap[d][h] += sum;
          }
        }
      } else {
        for (let h = 0; h < 24; h++) {
          const hStart = h * 12;
          let hSum = 0;
          let aSum = 0;
          for (let k = 0; k < 12; k++) {
            hSum += r.humanCounts[hStart + k] ?? 0;
            aSum += r.agentCounts[hStart + k] ?? 0;
          }
          hourHuman[h] += hSum;
          hourAgent[h] += aSum;
        }
      }
    }

    let maxHeat = 1;
    for (let d = 0; d < 7; d++) {
      for (let h = 0; h < 24; h++) {
        if (heatmap[d][h] > maxHeat) maxHeat = heatmap[d][h];
      }
    }

    let maxHour = 1;
    for (let h = 0; h < 24; h++) {
      const s = hourHuman[h] + hourAgent[h];
      if (s > maxHour) maxHour = s;
    }

    // Macro trajectory sparkline (People vs. Agents totals across all visible rows).
    const macroW = 290;
    const macroH = 44;
    const padX = 2;
    const baseY = macroH - 4;
    const usableW = macroW - padX * 2;
    const usableH = baseY - 4;
    const totalPts: string[] = [];
    const humanPts: string[] = [];
    const agentPts: string[] = [];

    for (let i = 0; i < days.length; i++) {
      const r = days[i];
      const frac = days.length > 1 ? i / (days.length - 1) : 0.5;
      const x = padX + frac * usableW;
      const yTot = baseY - (r.isPending ? 0 : (r.total / maxRowTotal) * usableH);
      const yHum = baseY - (r.isPending ? 0 : (r.humanTotal / maxRowTotal) * usableH);
      const yAgt = baseY - (r.isPending ? 0 : (r.agentTotal / maxRowTotal) * usableH);
      totalPts.push(`${x.toFixed(1)},${yTot.toFixed(1)}`);
      humanPts.push(`${x.toFixed(1)},${yHum.toFixed(1)}`);
      agentPts.push(`${x.toFixed(1)},${yAgt.toFixed(1)}`);
    }

    const totalLine = totalPts.length > 0 ? `M ${totalPts.join(" L ")}` : "";
    const totalArea =
      totalPts.length > 0
        ? `${totalLine} L ${(macroW - padX).toFixed(1)},${baseY} L ${padX},${baseY} Z`
        : "";
    const humanLine = humanPts.length > 0 ? `M ${humanPts.join(" L ")}` : "";
    const agentLine = agentPts.length > 0 ? `M ${agentPts.join(" L ")}` : "";
    const avgY = baseY - (avgPerRow / maxRowTotal) * usableH;

    // 24h dual sparkline for Day grain.
    const hourW = 290;
    const hourH = 42;
    const hourHumanPath = buildSparklinePath(hourHuman, 0, 24, 24, hourW, hourH, maxHour, "linear", 2, 4, 4);
    const hourAgentPath = buildSparklinePath(hourAgent, 0, 24, 24, hourW, hourH, maxHour, "linear", 2, 4, 4);

    ranked.sort((a, b) => b.row.total - a.row.total);
    const topRows = ranked.slice(0, 5).map(({ idx, row }) => {
      const mini = buildSparklinePath(
        row.counts,
        0,
        row.slotCount,
        48,
        64,
        16,
        Math.max(1, row.peakCount),
        scale,
        1,
        2,
        2,
      );
      return { idx, row, sparkLine: mini.line, sparkArea: mini.area };
    });

    const totalMix = humanTotal + agentTotal;
    const humanPct = totalMix > 0 ? Math.round((humanTotal / totalMix) * 100) : 0;
    const agentPct = totalMix > 0 ? 100 - humanPct : 0;

    return {
      humanTotal,
      agentTotal,
      humanPct,
      agentPct,
      loadedRows,
      peakRowIdx,
      peakRow: peakRowIdx >= 0 ? days[peakRowIdx] : null,
      peakSlot,
      peakCount,
      heatmap,
      maxHeat,
      hourW,
      hourH,
      hourHumanLine: hourHumanPath.line,
      hourAgentLine: hourAgentPath.line,
      macroW,
      macroH,
      baseY,
      padX,
      totalArea,
      humanLine,
      agentLine,
      avgY,
      topRows,
    };
  }, [days, grain, scale, avgPerRow]);

  const unit = grain === "week" ? "week" : "day";

  return (
    <aside className="bv-pul-inspector docked overview" aria-label="Overview">
      <div className="bv-pul-insp-top">
        <div className="bv-pul-insp-title-group">
          <strong className="bv-pul-insp-date">Overview</strong>
          <span className="bv-pul-insp-rank">
            {dateRangeLabel}
            {agg.loadedRows > 0 && ` · ${formatCompactCount(Math.round(avgPerRow))}/${unit} avg`}
          </span>
        </div>
        <span className="bv-pul-ov-badge">{days.length} {days.length === 1 ? unit : `${unit}s`}</span>
      </div>

      {/* 1. Volume over time (People vs. Agents) */}
      {days.length > 1 && (
        <div className="bv-pul-ov-sec" aria-label="Volume over time">
          <div className="bv-pul-drill-head">
            <span>VOLUME OVER TIME</span>
            <span>people · agents</span>
          </div>
          <svg
            className="bv-pul-insp-osc"
            viewBox={`0 0 ${agg.macroW} ${agg.macroH}`}
            preserveAspectRatio="none"
            role="img"
            aria-label="People and agents volume over time"
          >
            <line
              x1={agg.padX}
              y1={agg.avgY}
              x2={agg.macroW - agg.padX}
              y2={agg.avgY}
              className="bv-pul-spark-avg"
            />
            <line
              x1={agg.padX}
              y1={agg.baseY}
              x2={agg.macroW - agg.padX}
              y2={agg.baseY}
              className="bv-pul-osc-base"
            />
            {agg.totalArea && <path d={agg.totalArea} className="bv-pul-osc-area" />}
            {agg.humanLine && <path d={agg.humanLine} className="bv-pul-osc-human" />}
            {agg.agentLine && <path d={agg.agentLine} className="bv-pul-osc-agent" />}
          </svg>
        </div>
      )}

      {/* 2. All-time Peak 5-minute window */}
      {agg.peakRow && agg.peakCount > 0 && (
        <div className="bv-pul-insp-hero">
          <div className="bv-pul-insp-hero-left">
            <div className="bv-pul-insp-time-row">
              <span className="bv-pul-insp-peak-badge">PEAK 5 MIN</span>
            </div>
            <div className="bv-pul-insp-time">
              {agg.peakRow.labelShort} · {formatSlotTime(agg.peakSlot, grain)}
            </div>
            <div className="bv-pul-insp-sub">
              {(agg.peakCount / 5).toFixed(1)}/min
              <span className="bv-pul-sep">·</span>
              <button
                type="button"
                className="bv-pul-insp-link"
                onClick={() => onPinRow(agg.peakRowIdx, agg.peakSlot)}
              >
                Inspect ↗
              </button>
            </div>
          </div>
          <div className="bv-pul-insp-big">
            <strong>{agg.peakCount.toLocaleString()}</strong>
            <span>msgs</span>
          </div>
        </div>
      )}

      {/* 3. Hourly activity across the week (Week) or day (Day) */}
      <div className="bv-pul-ov-sec">
        <div className="bv-pul-drill-head">
          <span>ACTIVITY BY HOUR</span>
          <span>{totalMessages.toLocaleString()} msgs</span>
        </div>
        {grain === "week" ? (
          <div className="bv-pul-heat-wrap" aria-label="Hourly activity across the week">
            <div className="bv-pul-heat-grid">
              {WEEKDAY_SHORT.map((lbl, dIdx) => (
                <div key={lbl} className="bv-pul-heat-row">
                  <span className="bv-pul-heat-lbl">{lbl.slice(0, 2)}</span>
                  <div className="bv-pul-heat-cells">
                    {Array.from({ length: 24 }, (_, h) => {
                      const val = agg.heatmap[dIdx][h] ?? 0;
                      const intensity = val > 0 ? Math.pow(val / agg.maxHeat, 0.58) : 0;
                      return (
                        <span
                          key={h}
                          className={`bv-pul-heat-cell${intensity > 0.72 ? " hot" : ""}`}
                          style={{ opacity: val > 0 ? Number((0.14 + intensity * 0.86).toFixed(2)) : 0.05 }}
                          title={`${lbl} ${String(h).padStart(2, "0")}:00–${String((h + 1) % 24).padStart(2, "0")}:00 · ${val.toLocaleString()} msgs`}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div className="bv-pul-heat-axis">
              <span>00h</span>
              <span>06h</span>
              <span>12h</span>
              <span>18h</span>
              <span>24h</span>
            </div>
          </div>
        ) : (
          <svg
            className="bv-pul-insp-osc"
            viewBox={`0 0 ${agg.hourW} ${agg.hourH}`}
            preserveAspectRatio="none"
            aria-label="Hourly activity across the day"
          >
            <line x1={2} y1={agg.hourH - 4} x2={agg.hourW - 2} y2={agg.hourH - 4} className="bv-pul-osc-base" />
            <path d={agg.hourHumanLine} className="bv-pul-osc-human" />
            <path d={agg.hourAgentLine} className="bv-pul-osc-agent" />
          </svg>
        )}
      </div>

      {/* 4. Overall People vs. Agents ratio */}
      {totalMessages > 0 && (
        <div className="bv-pul-insp-stats">
          <div className="bv-pul-ratio">
            <div className="bv-pul-ratio-bar" aria-hidden="true">
              <span className="bv-pul-ratio-h" style={{ width: `${agg.humanPct}%` }} />
              <span className="bv-pul-ratio-a" style={{ width: `${agg.agentPct}%` }} />
            </div>
            <div className="bv-pul-ratio-lbls">
              <span>
                People <strong>{agg.humanPct}%</strong> ({formatCompactCount(agg.humanTotal)})
              </span>
              <span>
                Agents <strong>{agg.agentPct}%</strong> ({formatCompactCount(agg.agentTotal)})
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 5. Top 5 Busiest Rows */}
      {agg.topRows.length > 0 && (
        <div className="bv-pul-ov-sec bv-pul-ov-top">
          <div className="bv-pul-drill-head">
            <span>BUSIEST {grain === "week" ? "WEEKS" : "DAYS"}</span>
            <span>click to pin</span>
          </div>
          <div className="bv-pul-top-list" onPointerLeave={() => onPreviewRow(null)}>
            {agg.topRows.map(({ idx, row, sparkLine, sparkArea }, rankIdx) => (
              <button
                key={row.start}
                type="button"
                className="bv-pul-top-item"
                onPointerEnter={() => onPreviewRow(idx)}
                onFocus={() => onPreviewRow(idx)}
                onBlur={() => onPreviewRow(null)}
                onClick={() => {
                  onPreviewRow(null);
                  onPinRow(idx, row.peakSlot);
                }}
              >
                <span className="bv-pul-top-rank">#{rankIdx + 1}</span>
                <span className="bv-pul-top-lbl">{row.labelShort}</span>
                <svg className="bv-pul-top-spark" viewBox="0 0 64 16" preserveAspectRatio="none" aria-hidden="true">
                  <path d={sparkArea} className="bv-pul-osc-area" />
                  <path d={sparkLine} className="bv-pul-osc-line" />
                </svg>
                <span className="bv-pul-top-val">{formatCompactCount(row.total)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="bv-pul-insp-foot">Hover any ridge · Click to pin</div>
    </aside>
  );
}
