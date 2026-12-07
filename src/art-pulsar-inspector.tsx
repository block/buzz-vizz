// Rich editorial detail panel for Pulsar:
// - Instant hover glance: rank vs average, 5-minute spike readout + rate, mini SVG oscilloscope,
//   weekday/period distribution bars, and human/agent voice composition.
// - Interactive pinned mode: scrubbable oscilloscope, clickable weekday/peak jumps, and live
//   on-demand 5-minute spike drill-down (top channels, top voices, and clickable message previews).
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

const WEEKDAY_TINY = ["S", "M", "T", "W", "T", "F", "S"] as const;
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const DAY_PERIODS = [
  { label: "00–06", title: "Night (00:00–06:00)", startSlot: 0, endSlot: 72 },
  { label: "06–12", title: "Morning (06:00–12:00)", startSlot: 72, endSlot: 144 },
  { label: "12–18", title: "Afternoon (12:00–18:00)", startSlot: 144, endSlot: 216 },
  { label: "18–24", title: "Evening (18:00–24:00)", startSlot: 216, endSlot: DAY_SLOTS },
] as const;

type SpikeChannelStat = {
  id: string;
  count: number;
};

type SpikeVoiceStat = {
  pubkey: string;
  count: number;
  isAgent: boolean;
};

type SpikeMessagePreview = {
  id: string;
  pubkey: string;
  channelId: string | undefined;
  createdAt: number;
  isAgent: boolean;
  snippet: string;
};

type SpikeSnapshot = {
  total: number;
  channels: SpikeChannelStat[];
  voices: SpikeVoiceStat[];
  messages: SpikeMessagePreview[];
};

const SPIKE_CACHE_CAP = 64;
const spikeCacheByObserver = new WeakMap<RelayObserver, Map<string, SpikeSnapshot>>();

function getSpikeCache(observer: RelayObserver): Map<string, SpikeSnapshot> {
  let cache = spikeCacheByObserver.get(observer);
  if (!cache) {
    cache = new Map<string, SpikeSnapshot>();
    spikeCacheByObserver.set(observer, cache);
  }
  return cache;
}

function formatCompactCount(n: number): string {
  if (n >= 100_000) return `${Math.round(n / 1000)}k`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function formatHms(sec: number): string {
  const d = new Date(sec * 1000);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function summarizeSnippet(raw: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return "[attachment / empty]";
  return cleaned.length > 96 ? `${cleaned.slice(0, 95)}…` : cleaned;
}

function buildSpikeSnapshot(events: readonly NostrEvent[], observer: RelayObserver): SpikeSnapshot {
  const seen = new Set<string>();
  const chCounts = new Map<string, number>();
  const voiceMap = new Map<string, { count: number; isAgent: boolean }>();
  const messages: SpikeMessagePreview[] = [];

  const sorted = [...events]
    .filter((e) => e.kind === 9)
    .sort((a, b) => b.created_at - a.created_at);

  for (const e of sorted) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const ch = channelOf(e);
    if (ch) chCounts.set(ch, (chCounts.get(ch) ?? 0) + 1);
    const prof = observer.getProfileSummary(e.pubkey);
    const agent = isAgentEvent(e) || prof.isAgent;
    const prev = voiceMap.get(e.pubkey);
    if (prev) {
      prev.count++;
      if (agent) prev.isAgent = true;
    } else {
      voiceMap.set(e.pubkey, { count: 1, isAgent: agent });
    }
    if (messages.length < 5) {
      messages.push({
        id: e.id,
        pubkey: e.pubkey,
        channelId: ch,
        createdAt: e.created_at,
        isAgent: agent,
        snippet: summarizeSnippet(e.content ?? ""),
      });
    }
  }

  const channels: SpikeChannelStat[] = [...chCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id, count]) => ({ id, count }));

  const voices: SpikeVoiceStat[] = [...voiceMap.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 4)
    .map(([pubkey, v]) => ({ pubkey, count: v.count, isAgent: v.isAgent }));

  return {
    total: seen.size,
    channels,
    voices,
    messages,
  };
}

export type PulsarInspectorProps = {
  row: PulsarRow;
  activeSlot: number;
  grain: PulsarGrain;
  scale: PulsarScale;
  ceiling: number;
  loadedRowCount: number;
  isPinned: boolean;
  docked?: boolean;
  observer: RelayObserver;
  onSelectSlot: (slot: number) => void;
  onUnpin: () => void;
};

export function PulsarInspector({
  row,
  activeSlot,
  grain,
  scale,
  ceiling,
  loadedRowCount,
  isPinned,
  docked = false,
  observer,
  onSelectSlot,
  onUnpin,
}: PulsarInspectorProps) {
  const svgRef = React.useRef<SVGSVGElement>(null);
  const draggingRef = React.useRef(false);

  const [spikeData, setSpikeData] = React.useState<SpikeSnapshot | null>(null);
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

  // On-demand 5-minute spike drill-down when pinned on a non-empty bucket.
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
      const keys = [...new Set([...cached.voices.map((v) => v.pubkey), ...cached.messages.map((m) => m.pubkey)])];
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
          const snap = buildSpikeSnapshot(events, observer);
          if (cache.size >= SPIKE_CACHE_CAP) {
            const firstKey = cache.keys().next().value;
            if (firstKey) cache.delete(firstKey);
          }
          cache.set(cacheKey, snap);
          const keys = [...new Set([...snap.voices.map((v) => v.pubkey), ...snap.messages.map((m) => m.pubkey)])];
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

  // Build crisp max-pooled mini oscilloscope path (160 samples across row).
  const osc = React.useMemo(() => {
    const W = 280;
    const H = 48;
    const padX = 2;
    const padTop = 5;
    const baseY = H - 4;
    const usableW = W - padX * 2;
    const usableH = baseY - padTop;
    const bins = Math.min(160, row.slotCount);
    const localTop = Math.max(1, row.peakCount);
    // Blend global ceiling and row peak so quiet rows still show legible waveform shape.
    const refCeiling = Math.max(localTop, ceiling * 0.45);

    const pts: string[] = [];
    for (let b = 0; b < bins; b++) {
      const s0 = Math.floor((b * row.slotCount) / bins);
      const s1 = Math.max(s0 + 1, Math.floor(((b + 1) * row.slotCount) / bins));
      let maxVal = 0;
      for (let s = s0; s < s1; s++) {
        const v = row.profile[s] ?? 0;
        if (v > maxVal) maxVal = v;
      }
      const amp = normalizeAmplitude(maxVal, refCeiling, scale);
      const x = padX + ((b + 0.5) / bins) * usableW;
      const y = baseY - amp * usableH;
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }

    const linePath = pts.length > 0 ? `M ${pts.join(" L ")}` : `M ${padX},${baseY} L ${W - padX},${baseY}`;
    const areaPath = `${linePath} L ${(W - padX).toFixed(1)},${baseY} L ${padX},${baseY} Z`;

    const slotX = padX + ((clampedSlot + 0.5) / row.slotCount) * usableW;
    const slotAmp = normalizeAmplitude(row.profile[clampedSlot] ?? 0, refCeiling, scale);
    const slotY = baseY - slotAmp * usableH;

    const peakX = padX + ((row.peakSlot + 0.5) / row.slotCount) * usableW;
    const peakAmp = normalizeAmplitude(row.profile[row.peakSlot] ?? 0, refCeiling, scale);
    const peakY = baseY - peakAmp * usableH;

    return { W, H, padX, baseY, usableW, linePath, areaPath, slotX, slotY, peakX, peakY };
  }, [row, clampedSlot, ceiling, scale]);

  const scrubFromClientX = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const slot = Math.max(0, Math.min(row.slotCount - 1, Math.floor(frac * row.slotCount)));
    onSelectSlot(slot);
  };

  // Compute day-period totals for Day grain.
  const dayPeriods = React.useMemo(() => {
    if (grain !== "day") return null;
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
      return { ...p, total, peakSlot, peakCount };
    });
  }, [grain, row]);

  const activeDayIdx = grain === "week" ? Math.min(6, Math.floor(clampedSlot / DAY_SLOTS)) : 0;
  const maxDayTotal = Math.max(1, ...row.dayTotals);
  const maxPeriodTotal = dayPeriods ? Math.max(1, ...dayPeriods.map((p) => p.total)) : 1;

  const humanPct = row.total > 0 ? Math.round((row.humanTotal / row.total) * 100) : 0;
  const agentPct = row.total > 0 ? 100 - humanPct : 0;
  const canNav = observer.canNavigate();
  const prevActiveSlot = isPinned && !row.isPending ? findAdjacentActiveSlot(row.counts, clampedSlot, -1) : null;
  const nextActiveSlot = isPinned && !row.isPending ? findAdjacentActiveSlot(row.counts, clampedSlot, 1) : null;

  return (
    <aside
      className={`bv-pul-inspector${docked ? " docked" : ""}${isPinned ? " pinned" : ""}`}
      aria-label={grain === "week" ? "Selected week details" : "Selected day details"}
    >
      {/* 1. Header: date + rank & vs-average delta + unpin action */}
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
              {peakPct}% of {grain} peak
              {(slotHuman > 0 || slotAgent > 0) && (
                <>
                  <span className="bv-pul-sep">·</span>
                  {slotHuman}p / {slotAgent}a
                </>
              )}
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

      {/* 3. Mini zoomed oscilloscope (scrubbable when pinned) */}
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
            <path d={osc.areaPath} className="bv-pul-osc-area" />
            <path d={osc.linePath} className="bv-pul-osc-line" />
            {row.peakCount > 0 && (
              <circle cx={osc.peakX} cy={osc.peakY} r="2.1" className="bv-pul-osc-peak" />
            )}
            <line x1={osc.slotX} y1={2} x2={osc.slotX} y2={osc.baseY} className="bv-pul-osc-cursor" />
            <circle cx={osc.slotX} cy={osc.slotY} r="2.8" className="bv-pul-osc-dot" />
          </svg>

          <div className="bv-pul-insp-osc-foot">
            <span className="bv-pul-insp-osc-hint">
              {isPinned ? "Scrub · ←/→" : grain === "week" ? "Sun → Sat" : "00:00 → 24:00"}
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

      {/* 4. Weekday breakdown (Week mode) or 6-hour period breakdown (Day mode) */}
      {!row.isPending && grain === "week" && (
        <div className="bv-pul-insp-bars" aria-label="Daily distribution">
          {WEEKDAY_TINY.map((lbl, dIdx) => {
            const val = row.dayTotals[dIdx] ?? 0;
            const pct = Math.max(val > 0 ? 10 : 3, Math.round((val / maxDayTotal) * 100));
            const isActiveDay = dIdx === activeDayIdx;
            const peak = row.dayPeaks[dIdx];
            const clickable = isPinned && val > 0;
            return (
              <button
                key={lbl + dIdx}
                type="button"
                disabled={!clickable}
                className={`bv-pul-bar-col${isActiveDay ? " on" : ""}${clickable ? " clickable" : ""}`}
                title={`${WEEKDAY_SHORT[dIdx]}: ${val.toLocaleString()} msgs${clickable ? " (click to jump to peak)" : ""}`}
                onClick={() => {
                  if (clickable && peak) onSelectSlot(peak.slot);
                }}
              >
                <span className="bv-pul-bar-val">{val > 0 ? formatCompactCount(val) : "·"}</span>
                <span className="bv-pul-bar-track">
                  <span className="bv-pul-bar-fill" style={{ height: `${pct}%` }} />
                </span>
                <span className="bv-pul-bar-lbl">{lbl}</span>
              </button>
            );
          })}
        </div>
      )}

      {!row.isPending && grain === "day" && dayPeriods && (
        <div className="bv-pul-insp-bars periods" aria-label="Time-of-day distribution">
          {dayPeriods.map((p) => {
            const pct = Math.max(p.total > 0 ? 10 : 3, Math.round((p.total / maxPeriodTotal) * 100));
            const isActivePeriod = clampedSlot >= p.startSlot && clampedSlot < p.endSlot;
            const clickable = isPinned && p.total > 0;
            return (
              <button
                key={p.label}
                type="button"
                disabled={!clickable}
                className={`bv-pul-bar-col${isActivePeriod ? " on" : ""}${clickable ? " clickable" : ""}`}
                title={`${p.title}: ${p.total.toLocaleString()} msgs${clickable ? " (click to jump to peak)" : ""}`}
                onClick={() => {
                  if (clickable) onSelectSlot(p.peakSlot);
                }}
              >
                <span className="bv-pul-bar-val">{p.total > 0 ? formatCompactCount(p.total) : "·"}</span>
                <span className="bv-pul-bar-track">
                  <span className="bv-pul-bar-fill" style={{ height: `${pct}%` }} />
                </span>
                <span className="bv-pul-bar-lbl">{p.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* 5. Row totals + human/agent ratio bar */}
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

      {/* 6. Live on-demand 5-minute spike drill-down when pinned */}
      {isPinned && !row.isPending && (
        <div className="bv-pul-insp-drill">
          <div className="bv-pul-drill-head">
            <span>INSIDE THIS 5M WINDOW</span>
            {spikeLoading && <span className="bv-pul-drill-loading">reading relay…</span>}
          </div>

          {slotTotal <= 0 ? (
            <div className="bv-pul-drill-empty">
              <span>No messages in this 5-minute slot.</span>
              {row.peakCount > 0 && (
                <button
                  type="button"
                  className="bv-pul-insp-jump"
                  onClick={() => onSelectSlot(row.peakSlot)}
                >
                  Inspect peak ({row.peakCount} msgs)
                </button>
              )}
            </div>
          ) : spikeErr ? (
            <div className="bv-pul-drill-empty">{spikeErr}</div>
          ) : spikeData ? (
            <>
              {spikeData.channels.length > 0 && (
                <div className="bv-pul-drill-pills" aria-label="Active channels in this burst">
                  {spikeData.channels.map((ch) => {
                    const name = observer.getChannelName(ch.id) || ch.id.slice(0, 8);
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        disabled={!canNav}
                        className={`bv-pul-pill${canNav ? " clickable" : ""}`}
                        title={canNav ? `Open #${name} in Buzz` : `#${name}`}
                        onClick={() => {
                          if (canNav) void observer.navigateToConversation(ch.id);
                        }}
                      >
                        <span className="bv-pul-pill-name">#{name}</span>
                        <span className="bv-pul-pill-n">{ch.count}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {spikeData.voices.length > 0 && (
                <div className="bv-pul-drill-voices" aria-label="Top voices in this burst">
                  {spikeData.voices.map((v) => {
                    const prof = observer.getProfileSummary(v.pubkey);
                    return (
                      <span key={v.pubkey} className="bv-pul-voice">
                        <span className="bv-pul-voice-name">{prof.name}</span>
                        {v.isAgent && <span className="bv-pul-voice-tag">AI</span>}
                        <span className="bv-pul-voice-n">{v.count}</span>
                      </span>
                    );
                  })}
                </div>
              )}

              {spikeData.messages.length > 0 && (
                <div className="bv-pul-drill-msgs" aria-label="Sample messages in this burst">
                  {spikeData.messages.map((m) => {
                    const prof = observer.getProfileSummary(m.pubkey);
                    const chName = m.channelId ? observer.getChannelName(m.channelId) || m.channelId.slice(0, 8) : null;
                    const clickable = canNav && Boolean(m.channelId);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={!clickable}
                        className={`bv-pul-msg${clickable ? " clickable" : ""}`}
                        title={clickable ? "Open message in Buzz" : undefined}
                        onClick={() => {
                          if (clickable && m.channelId) {
                            void observer.navigateToConversation(m.channelId, { messageId: m.id });
                          }
                        }}
                      >
                        <div className="bv-pul-msg-meta">
                          <strong>{prof.name}</strong>
                          {chName && <span className="bv-pul-msg-ch">#{chName}</span>}
                          <span className="bv-pul-msg-t">{formatHms(m.createdAt)}</span>
                        </div>
                        <div className="bv-pul-msg-body">{m.snippet}</div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {!isPinned && !row.isPending && (
        <div className="bv-pul-insp-foot">Click ridge to pin, scrub waveform &amp; inspect messages</div>
      )}
    </aside>
  );
}

export type PulsarOverviewProps = {
  days: readonly PulsarRow[];
  grain: PulsarGrain;
  dateRangeLabel: string;
  totalMessages: number;
  avgPerRow: number;
  onPinRow: (rowIndex: number, slot: number) => void;
  onPreviewRow: (rowIndex: number | null) => void;
};

/**
 * Balanced default docked rail view when no ridge is hovered or pinned:
 * aggregate cadence, all-time peak 5-minute burst, People/Agents mix, and clickable Top 5 rows.
 */
export function PulsarOverview({
  days,
  grain,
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
    const weekdayTotals = [0, 0, 0, 0, 0, 0, 0];
    const periodTotals = [0, 0, 0, 0];
    const ranked: { idx: number; row: PulsarRow }[] = [];

    for (let i = 0; i < days.length; i++) {
      const r = days[i];
      if (r.isPending) continue;
      if (r.total > 0) {
        loadedRows++;
        ranked.push({ idx: i, row: r });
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
          weekdayTotals[d] += r.dayTotals[d] ?? 0;
        }
      } else {
        for (let p = 0; p < DAY_PERIODS.length; p++) {
          const { startSlot, endSlot } = DAY_PERIODS[p];
          let sum = 0;
          for (let s = startSlot; s < endSlot; s++) sum += r.counts[s] ?? 0;
          periodTotals[p] += sum;
        }
      }
    }

    ranked.sort((a, b) => b.row.total - a.row.total);
    const topRows = ranked.slice(0, 5);
    const maxWeekday = Math.max(1, ...weekdayTotals);
    const maxPeriod = Math.max(1, ...periodTotals);
    const maxTop = Math.max(1, topRows[0]?.row.total ?? 1);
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
      weekdayTotals,
      periodTotals,
      maxWeekday,
      maxPeriod,
      topRows,
      maxTop,
    };
  }, [days, grain]);

  const unit = grain === "week" ? "week" : "day";

  return (
    <aside className="bv-pul-inspector docked overview" aria-label="Relay pulse overview">
      <div className="bv-pul-insp-top">
        <div className="bv-pul-insp-title-group">
          <strong className="bv-pul-insp-date">Relay Overview</strong>
          <span className="bv-pul-insp-rank">
            {dateRangeLabel}
            {agg.loadedRows > 0 && ` · ${formatCompactCount(Math.round(avgPerRow))}/${unit} avg`}
          </span>
        </div>
        <span className="bv-pul-ov-badge">{days.length} {days.length === 1 ? unit : `${unit}s`}</span>
      </div>

      {/* All-time Peak 5m spike hero */}
      {agg.peakRow && agg.peakCount > 0 && (
        <div className="bv-pul-insp-hero">
          <div className="bv-pul-insp-hero-left">
            <div className="bv-pul-insp-time-row">
              <span className="bv-pul-insp-peak-badge">★ TOP 5M SPIKE</span>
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
                Inspect burst ↗
              </button>
            </div>
          </div>
          <div className="bv-pul-insp-big">
            <strong>{agg.peakCount.toLocaleString()}</strong>
            <span>msgs</span>
          </div>
        </div>
      )}

      {/* Aggregate weekday or 6h-period cadence */}
      <div className="bv-pul-ov-sec">
        <div className="bv-pul-drill-head">
          <span>{grain === "week" ? "WEEKDAY RHYTHM" : "TIME-OF-DAY RHYTHM"}</span>
          <span>{totalMessages.toLocaleString()} total</span>
        </div>
        {grain === "week" ? (
          <div className="bv-pul-insp-bars" aria-label="Aggregate weekday rhythm">
            {WEEKDAY_TINY.map((lbl, dIdx) => {
              const val = agg.weekdayTotals[dIdx] ?? 0;
              const pct = Math.max(val > 0 ? 10 : 3, Math.round((val / agg.maxWeekday) * 100));
              const isMax = val > 0 && val === agg.maxWeekday;
              return (
                <div
                  key={lbl + dIdx}
                  className={`bv-pul-bar-col${isMax ? " on" : ""}`}
                  title={`${WEEKDAY_SHORT[dIdx]}: ${val.toLocaleString()} msgs across visible weeks`}
                >
                  <span className="bv-pul-bar-val">{val > 0 ? formatCompactCount(val) : "·"}</span>
                  <span className="bv-pul-bar-track">
                    <span className="bv-pul-bar-fill" style={{ height: `${pct}%` }} />
                  </span>
                  <span className="bv-pul-bar-lbl">{lbl}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="bv-pul-insp-bars periods" aria-label="Aggregate time-of-day rhythm">
            {DAY_PERIODS.map((p, idx) => {
              const val = agg.periodTotals[idx] ?? 0;
              const pct = Math.max(val > 0 ? 10 : 3, Math.round((val / agg.maxPeriod) * 100));
              const isMax = val > 0 && val === agg.maxPeriod;
              return (
                <div
                  key={p.label}
                  className={`bv-pul-bar-col${isMax ? " on" : ""}`}
                  title={`${p.title}: ${val.toLocaleString()} msgs across visible days`}
                >
                  <span className="bv-pul-bar-val">{val > 0 ? formatCompactCount(val) : "·"}</span>
                  <span className="bv-pul-bar-track">
                    <span className="bv-pul-bar-fill" style={{ height: `${pct}%` }} />
                  </span>
                  <span className="bv-pul-bar-lbl">{p.label}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Overall People vs Agents ratio */}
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

      {/* Busiest rows leaderboard — hover highlights on canvas, click pins & drills in */}
      {agg.topRows.length > 0 && (
        <div className="bv-pul-ov-sec bv-pul-ov-top">
          <div className="bv-pul-drill-head">
            <span>BUSIEST {grain === "week" ? "WEEKS" : "DAYS"}</span>
            <span>click to pin</span>
          </div>
          <div className="bv-pul-top-list" onPointerLeave={() => onPreviewRow(null)}>
            {agg.topRows.map(({ idx, row }, rankIdx) => {
              const barW = Math.max(8, Math.round((row.total / agg.maxTop) * 100));
              return (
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
                  <span className="bv-pul-top-bar" style={{ width: `${barW}%` }} aria-hidden="true" />
                  <span className="bv-pul-top-rank">#{rankIdx + 1}</span>
                  <span className="bv-pul-top-lbl">{row.labelShort}</span>
                  <span className="bv-pul-top-val">{row.total.toLocaleString()}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="bv-pul-insp-foot">Hover any ridge to inspect · Click to pin &amp; read messages</div>
    </aside>
  );
}
