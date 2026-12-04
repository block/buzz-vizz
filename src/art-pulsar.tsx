// Pulsar: Joy Division "Unknown Pleasures" (CP 1919) stacked daily ridgeline visualization.
// Each horizontal ridge is one calendar day (00:00 -> 24:00 local time); vertical amplitude
// shows quarter-hour relay chat activity (All, Humans, Agents, or Split overlay), with
// painter's-algorithm hidden-line occlusion and Today's live pulsing ridge in front.
import { React } from "./react";
import { dayHistory, SLOTS, type DayRow, type HistoryProgress } from "./art-drafting-history";
import { midnight } from "./art-drafting-lib";
import { NostrCard } from "./art-nostr";
import {
  buildPulsarSeries,
  formatSlotRange,
  formatSlotTime,
  slotForTimestamp,
  type PulsarMetric,
  type PulsarOrder,
  type PulsarScale,
  type PulsarWindow,
} from "./art-pulsar-model";
import {
  computePulsarLayout,
  hitTestPulsar,
  renderPulsarCanvas,
  type PulsarLayout,
} from "./art-pulsar-renderer";
import type { VizComponentProps } from "./gallery";
import { isHostLightTheme, subscribeHostTheme } from "./host-theme";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import { isAgentEvent, peekProfile, type NostrEvent } from "./relay-bridge";

const METRIC_OPTIONS: readonly { id: PulsarMetric; label: string; title: string }[] = [
  { id: "all", label: "All", title: "Total kind 9 messages per 15 minutes (1)" },
  { id: "humans", label: "Humans", title: "Human messages per 15 minutes (2)" },
  { id: "agents", label: "Agents", title: "Agent messages per 15 minutes (3)" },
  { id: "split", label: "Split", title: "Overlay human (ink) and agent (gold) ridges (4)" },
];

const WINDOW_OPTIONS: readonly { id: PulsarWindow; label: string; title: string }[] = [
  { id: 30, label: "30d", title: "Last 30 days" },
  { id: 60, label: "60d", title: "Last 60 days" },
  { id: 80, label: "80d", title: "Last 80 days (classic CP 1919 count)" },
  { id: 0, label: "All", title: "All observed relay history" },
];

const SCALE_OPTIONS: readonly { id: PulsarScale; label: string; title: string }[] = [
  { id: "sqrt", label: "Sqrt", title: "Square-root amplitude (balanced relief)" },
  { id: "linear", label: "Linear", title: "Linear raw count amplitude" },
  { id: "log", label: "Log", title: "Logarithmic amplitude (reveals quiet periods)" },
];

function createEmptyTodayRow(dayStart: number): DayRow {
  return {
    start: dayStart,
    human: new Uint16Array(SLOTS),
    agent: new Uint16Array(SLOTS),
    total: 0,
    humans: [],
    agents: [],
  };
}

function hashAuthor(pubkey: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < pubkey.length; i++) {
    h = Math.imul(h ^ pubkey.charCodeAt(i), 0x01000193);
  }
  return h >>> 0;
}

export function PulsarVignette({ observer, compact = false, onControls }: VizComponentProps) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const layoutRef = React.useRef<PulsarLayout | null>(null);

  const [historyDays, setHistoryDays] = React.useState<DayRow[]>(() => dayHistory.list());
  const [progress, setProgress] = React.useState<HistoryProgress>(() => ({ ...dayHistory.progress }));
  const [todayRow, setTodayRow] = React.useState<DayRow | null>(null);
  const [todayLoading, setTodayLoading] = React.useState(false);

  const [metric, setMetric] = React.useState<PulsarMetric>("all");
  const [windowDays, setWindowDays] = React.useState<PulsarWindow>(80);
  const [scale, setScale] = React.useState<PulsarScale>("sqrt");
  const [relief, setRelief] = React.useState<number>(4.6);
  const [order, setOrder] = React.useState<PulsarOrder>("newest-front");

  const [hoverIdx, setHoverIdx] = React.useState<number | null>(null);
  const [hoverSlot, setHoverSlot] = React.useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = React.useState<number | null>(null);
  const [size, setSize] = React.useState<{ w: number; h: number }>({ w: 800, h: 600 });
  const [isLight, setIsLight] = React.useState<boolean>(() => isHostLightTheme());
  const [nowSlot, setNowSlot] = React.useState<number>(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    return slotForTimestamp(nowSec, midnight(nowSec));
  });

  // Live pulse animation state for Today's ridge beacon.
  const pulseRef = React.useRef<number>(0);
  const rafRef = React.useRef<number>(0);
  const reducedMotionRef = React.useRef<boolean>(false);

  // Mutable accumulator for Today's live kind 9 events so query + live stream dedupe cleanly.
  const todayAccRef = React.useRef<{
    start: number;
    end: number;
    human: Uint16Array;
    agent: Uint16Array;
    humanSet: Set<number>;
    agentSet: Set<number>;
    seenIds: Set<string>;
    total: number;
  } | null>(null);

  const snapshotToday = React.useCallback(() => {
    const acc = todayAccRef.current;
    if (!acc) return;
    setTodayRow({
      start: acc.start,
      human: new Uint16Array(acc.human),
      agent: new Uint16Array(acc.agent),
      total: acc.total,
      humans: [...acc.humanSet],
      agents: [...acc.agentSet],
    });
  }, []);

  const ensureTodayBucket = React.useCallback((nowSec: number) => {
    const start = midnight(nowSec);
    const end = midnight(start + 86400 + 7200);
    if (!todayAccRef.current || todayAccRef.current.start !== start) {
      todayAccRef.current = {
        start,
        end,
        human: new Uint16Array(SLOTS),
        agent: new Uint16Array(SLOTS),
        humanSet: new Set<number>(),
        agentSet: new Set<number>(),
        seenIds: new Set<string>(),
        total: 0,
      };
    }
    return todayAccRef.current;
  }, []);

  const foldEventsIntoToday = React.useCallback(
    (events: readonly NostrEvent[]): boolean => {
      const nowSec = Math.floor(Date.now() / 1000);
      const acc = ensureTodayBucket(nowSec);
      const span = Math.max(1, (acc.end - acc.start) / SLOTS);
      let added = 0;
      for (const e of events) {
        if (e.kind !== 9) continue;
        if (e.created_at < acc.start || e.created_at >= acc.end) continue;
        if (acc.seenIds.has(e.id)) continue;
        acc.seenIds.add(e.id);
        const slot = Math.min(SLOTS - 1, Math.max(0, Math.floor((e.created_at - acc.start) / span)));
        const isAgent = isAgentEvent(e) || !!peekProfile(e.pubkey)?.bot;
        const arr = isAgent ? acc.agent : acc.human;
        arr[slot] = Math.min(65535, arr[slot] + 1);
        (isAgent ? acc.agentSet : acc.humanSet).add(hashAuthor(e.pubkey));
        acc.total++;
        added++;
      }
      if (added > 0) {
        snapshotToday();
        return true;
      }
      return false;
    },
    [ensureTodayBucket, snapshotToday],
  );

  // Track prefers-reduced-motion.
  React.useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = !!mq?.matches;
    const onChange = () => {
      reducedMotionRef.current = !!mq?.matches;
    };
    mq?.addEventListener?.("change", onChange);
    return () => mq?.removeEventListener?.("change", onChange);
  }, []);

  // Sync light/dark theme with Buzz host.
  React.useEffect(() => {
    const el = wrapRef.current;
    setIsLight(isHostLightTheme(el));
    return subscribeHostTheme((nextLight) => setIsLight(nextLight), el);
  }, []);

  // Subscribe to multi-day relay history (instant from cache, streams older days progressively).
  React.useEffect(() => {
    const sync = () => {
      setHistoryDays(dayHistory.list());
      setProgress({ ...dayHistory.progress });
    };
    sync();
    return dayHistory.subscribe(sync);
  }, []);

  // Fetch Today's events so the frontmost ridge is live and up-to-the-minute.
  React.useEffect(() => {
    const controller = new AbortController();
    const nowSec = Math.floor(Date.now() / 1000);
    const todayStart = midnight(nowSec);
    ensureTodayBucket(nowSec);
    setTodayRow((prev) => prev ?? createEmptyTodayRow(todayStart));
    setTodayLoading(true);

    let active = true;
    void observer
      .queryEventsPaged({ kinds: [9], since: todayStart }, { maxEvents: 10_000, timeoutMs: 25_000, signal: controller.signal })
      .then((events) => {
        if (!active || controller.signal.aborted) return;
        foldEventsIntoToday(events);
      })
      .catch(() => {
        // Silently keep whatever partial/live events we have if relay is still warming up.
      })
      .finally(() => {
        if (active) setTodayLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [observer, ensureTodayBucket, foldEventsIntoToday]);

  // Keep current quarter-hour marker fresh.
  React.useEffect(() => {
    const id = window.setInterval(() => {
      const nowSec = Math.floor(Date.now() / 1000);
      setNowSlot(slotForTimestamp(nowSec, midnight(nowSec)));
    }, 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Measure canvas stage via ResizeObserver.
  React.useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize((prev) =>
          Math.abs(prev.w - rect.width) > 0.5 || Math.abs(prev.h - rect.height) > 0.5
            ? { w: rect.width, h: rect.height }
            : prev,
        );
      }
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Build sorted, windowed Pulsar series.
  const series = React.useMemo(
    () =>
      buildPulsarSeries({
        historyDays,
        todayRow,
        metric,
        windowDays,
        order,
      }),
    [historyDays, todayRow, metric, windowDays, order],
  );

  // Clamp pinned/hover index whenever window or order changes.
  React.useEffect(() => {
    setPinnedIdx((cur) => (cur !== null && cur >= series.days.length ? null : cur));
    setHoverIdx((cur) => (cur !== null && cur >= series.days.length ? null : cur));
  }, [series.days.length]);

  const activeIndex = hoverIdx !== null ? hoverIdx : pinnedIdx;
  const focusedDay = activeIndex !== null ? series.days[activeIndex] ?? null : null;

  // Draw function invoked on state changes or during brief live pulse ripples.
  const drawFrame = React.useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const pw = Math.max(1, Math.round(size.w * dpr));
    const ph = Math.max(1, Math.round(size.h * dpr));
    if (cv.width !== pw || cv.height !== ph) {
      cv.width = pw;
      cv.height = ph;
    }

    layoutRef.current = renderPulsarCanvas({
      ctx,
      width: size.w,
      height: size.h,
      dpr,
      days: series.days,
      ceiling: series.summary.ceiling,
      metric,
      scale,
      relief,
      light: isLight,
      compact,
      focusIndex: activeIndex,
      hoverSlot,
      nowSlot,
      livePulse: pulseRef.current,
    });
  }, [size.w, size.h, series.days, series.summary.ceiling, metric, scale, relief, isLight, compact, activeIndex, hoverSlot, nowSlot]);

  React.useEffect(() => {
    drawFrame();
  }, [drawFrame]);

  // Trigger a short, bounded pulse ripple animation on Today's ridge when live events arrive.
  const drawFrameRef = React.useRef(drawFrame);
  drawFrameRef.current = drawFrame;

  const triggerLivePulse = React.useCallback(() => {
    if (reducedMotionRef.current) return;
    pulseRef.current = 1;
    if (rafRef.current) return;
    let last = performance.now();
    const step = (ts: number) => {
      const dt = Math.min(0.08, Math.max(0.008, (ts - last) / 1000));
      last = ts;
      pulseRef.current = Math.max(0, pulseRef.current - dt * 1.65);
      drawFrameRef.current();
      if (pulseRef.current > 0.01) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        pulseRef.current = 0;
        rafRef.current = 0;
      }
    };
    rafRef.current = requestAnimationFrame(step);
  }, []);

  React.useEffect(() => {
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, []);

  // Subscribe to live kind 9 stream so Today's ridge rises in real time.
  React.useEffect(() => {
    return observer.subscribeLive((events) => {
      const changed = foldEventsIntoToday(events);
      if (changed) {
        const nowSec = Math.floor(Date.now() / 1000);
        setNowSlot(slotForTimestamp(nowSec, midnight(nowSec)));
        triggerLivePulse();
      }
    });
  }, [observer, foldEventsIntoToday, triggerLivePulse]);

  // Scoped keyboard navigation (only when focus/target is inside Buzz Vizz and not in an input).
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;
      if (!isEventInPluginScope(e, wrapRef.current)) return;

      if (e.key === "Escape") {
        setPinnedIdx(null);
        setHoverIdx(null);
        return;
      }
      if (e.key === "ArrowDown" || e.key === "j") {
        if (series.days.length === 0) return;
        e.preventDefault();
        setHoverIdx(null);
        setPinnedIdx((cur) => {
          if (cur === null) return 0;
          return Math.min(series.days.length - 1, cur + 1);
        });
        return;
      }
      if (e.key === "ArrowUp" || e.key === "k") {
        if (series.days.length === 0) return;
        e.preventDefault();
        setHoverIdx(null);
        setPinnedIdx((cur) => {
          if (cur === null) return series.days.length - 1;
          return Math.max(0, cur - 1);
        });
        return;
      }
      if (e.key === "1") setMetric("all");
      else if (e.key === "2") setMetric("humans");
      else if (e.key === "3") setMetric("agents");
      else if (e.key === "4") setMetric("split");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [series.days.length]);

  // Register subbar controls with BuzzVizzPage.
  React.useEffect(() => {
    onControls(
      <div className="bv-pul-ctls">
        <div className="bv-str-seg" role="group" aria-label="Metric">
          {METRIC_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`bv-btn${metric === opt.id ? " on" : ""}`}
              aria-pressed={metric === opt.id}
              title={opt.title}
              onClick={() => setMetric(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <span className="bv-sub-sep" aria-hidden />

        <div className="bv-str-seg" role="group" aria-label="Day window">
          {WINDOW_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`bv-btn${windowDays === opt.id ? " on" : ""}`}
              aria-pressed={windowDays === opt.id}
              title={opt.title}
              onClick={() => setWindowDays(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <span className="bv-sub-sep" aria-hidden />

        <div className="bv-str-seg" role="group" aria-label="Amplitude scale">
          {SCALE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`bv-btn${scale === opt.id ? " on" : ""}`}
              aria-pressed={scale === opt.id}
              title={opt.title}
              onClick={() => setScale(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <span className="bv-sub-sep" aria-hidden />

        <label className="bv-pul-slider-wrap" title="Adjust mountain peak relief / overlap">
          <span className="bv-pul-slider-lbl">Relief</span>
          <input
            type="range"
            className="bv-pul-slider"
            min={1.8}
            max={8.2}
            step={0.2}
            value={relief}
            aria-label="Peak relief"
            onChange={(e) => setRelief(Number(e.target.value))}
          />
          <span className="bv-pul-slider-val">{relief.toFixed(1)}×</span>
        </label>

        <button
          type="button"
          className="bv-btn"
          title="Flip chronological stack order"
          onClick={() => setOrder((cur) => (cur === "newest-front" ? "oldest-front" : "newest-front"))}
        >
          {order === "newest-front" ? "Newest ↓" : "Oldest ↓"}
        </button>
      </div>,
    );
    return () => onControls(null);
  }, [onControls, metric, windowDays, scale, relief, order]);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current;
    if (!cv || series.days.length === 0) return;
    const rect = cv.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const layout = layoutRef.current ?? computePulsarLayout(size.w, size.h, series.days.length, relief, compact);
    const hit = hitTestPulsar(x, y, series.days, series.summary.ceiling, scale, layout);
    if (hit) {
      setHoverIdx(hit.dayIndex);
      setHoverSlot(hit.slot);
    } else {
      setHoverIdx(null);
      setHoverSlot(null);
    }
  };

  const handlePointerLeave = () => {
    setHoverIdx(null);
    setHoverSlot(null);
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current;
    if (!cv || series.days.length === 0) return;
    const rect = cv.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const layout = layoutRef.current ?? computePulsarLayout(size.w, size.h, series.days.length, relief, compact);
    const hit = hitTestPulsar(x, y, series.days, series.summary.ceiling, scale, layout);
    if (!hit) {
      setPinnedIdx(null);
      return;
    }
    setPinnedIdx((cur) => (cur === hit.dayIndex ? null : hit.dayIndex));
    setHoverSlot(hit.slot);
  };

  const activeSlot = focusedDay ? (hoverSlot !== null ? hoverSlot : focusedDay.peakSlot) : null;
  const slotHuman = focusedDay && activeSlot !== null ? (focusedDay.human[activeSlot] ?? 0) : 0;
  const slotAgent = focusedDay && activeSlot !== null ? (focusedDay.agent[activeSlot] ?? 0) : 0;
  const slotAll = slotHuman + slotAgent;

  const isLoadingHistory = progress.phase === "loading";
  const isEmpty = series.days.length === 0 || (series.days.length === 1 && series.summary.totalMessages === 0 && (isLoadingHistory || todayLoading));

  const metricLabel =
    metric === "all"
      ? "all messages"
      : metric === "humans"
        ? "human messages"
        : metric === "agents"
          ? "agent messages"
          : "humans + agents";

  return (
    <div className="art-stage bv-pul-stage" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="art-canvas bv-pul-canvas"
        role="img"
        aria-label={`Pulsar daily ridgeline of ${metricLabel} across ${series.summary.dayCount} days`}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onClick={handleClick}
      />

      {/* Quiet top-left editorial plate header */}
      <div className="bv-pul-header" aria-live="off">
        <div className="bv-pul-title-row">
          <span className="bv-pul-kicker">PULSAR</span>
          <span className="bv-pul-meta">{series.summary.dateRangeLabel}</span>
          <span className="bv-pul-meta">
            <strong>{series.summary.dayCount}</strong> {series.summary.dayCount === 1 ? "day" : "days"}
          </span>
          <span className="bv-pul-meta">
            <strong>{series.summary.totalMessages.toLocaleString()}</strong> msgs
          </span>
          {metric === "split" && (
            <span className="bv-pul-legend" aria-label="Split legend">
              <span className="bv-pul-swatch human">Humans</span>
              <span className="bv-pul-swatch agent">Agents</span>
            </span>
          )}
          {isLoadingHistory && (
            <span className="bv-pul-status">
              indexing {progress.daysDone}/{Math.max(progress.daysDone, progress.daysWanted)}d…
            </span>
          )}
          {progress.phase === "failed" && progress.error && (
            <span className="bv-pul-status err">{progress.error}</span>
          )}
        </div>
      </div>

      {/* Hover / pinned day inspector card */}
      {focusedDay && activeSlot !== null ? (
        <aside className="bv-pul-inspector" aria-label="Selected day details">
          <div className="bv-pul-insp-top">
            <strong className="bv-pul-insp-date">{focusedDay.labelFull}</strong>
            {pinnedIdx !== null && hoverIdx === null && (
              <span className="bv-pul-insp-pin">PINNED · ESC</span>
            )}
          </div>
          <div className="bv-pul-insp-slot">
            <span className="bv-pul-insp-time">{formatSlotRange(activeSlot)}</span>
            <span className="bv-pul-insp-counts">
              <strong>{slotAll.toLocaleString()}</strong> msgs
              <span className="bv-pul-sep">·</span>
              {slotHuman.toLocaleString()} human
              <span className="bv-pul-sep">·</span>
              <span className="bv-pul-agent-val">{slotAgent.toLocaleString()} agent</span>
            </span>
          </div>
          <div className="bv-pul-insp-day">
            <span>
              Day: <strong>{focusedDay.total.toLocaleString()}</strong> msgs
            </span>
            <span className="bv-pul-sep">·</span>
            <span>
              Peak <strong>{focusedDay.peakCount.toLocaleString()}</strong> at {formatSlotTime(focusedDay.peakSlot)}
            </span>
            {(focusedDay.humanAuthors > 0 || focusedDay.agentAuthors > 0) && (
              <>
                <span className="bv-pul-sep">·</span>
                <span>
                  {focusedDay.humanAuthors}h / {focusedDay.agentAuthors}a
                </span>
              </>
            )}
          </div>
        </aside>
      ) : (
        !compact &&
        series.days.length > 0 && (
          <div className="bv-pul-hint" aria-hidden="true">
            Hover ridge · Click to pin · ↑↓ step
          </div>
        )
      )}

      {isEmpty && (
        <div className="bv-pul-empty" role="status">
          <div className="bv-pul-empty-line" />
          <div className="bv-pul-empty-copy">
            {isLoadingHistory || todayLoading
              ? "Reading daily relay pulses…"
              : "Waiting for kind 9 messages on the relay…"}
          </div>
        </div>
      )}

      <NostrCard
        title="kind 9 · daily 15m pulse"
        tag="kind 9 · daily 15m pulse · stacked ridgeline"
        kinds={[{ kind: 9, name: "Chat messages", note: "96 quarter-hour buckets per day" }]}
      />
    </div>
  );
}
