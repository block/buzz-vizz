// Pulsar: Joy Division "Unknown Pleasures" (CP 1919) stacked daily ridgeline visualization
// with a seamless 3D Stack <-> Profile Lines transformation inspired by the Visualized story
// of Peter Saville's sleeve and Harold Craft's pulsar diagram.
import { React } from "./react";
import { dayHistory, FINE_SLOTS, SLOTS, type DayRow, type HistoryProgress } from "./art-drafting-history";
import { midnight } from "./art-drafting-lib";
import { NostrCard } from "./art-nostr";
import {
  buildPulsarSeries,
  currentSlotForGrain,
  formatSlotRange,
  formatSlotTime,
  type PulsarGrain,
  type PulsarMetric,
  type PulsarOrder,
  type PulsarScale,
} from "./art-pulsar-model";
import {
  computePulsarLayout,
  DEFAULT_3D_PITCH,
  DEFAULT_3D_YAW,
  hitTestPulsar,
  renderPulsarCanvas,
  type PulsarLayout,
} from "./art-pulsar-renderer";
import type { VizComponentProps } from "./gallery";
import { isHostLightTheme, subscribeHostTheme } from "./host-theme";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import { isAgentEvent, peekProfile, type NostrEvent } from "./relay-bridge";

const GRAIN_OPTIONS: readonly { id: PulsarGrain; label: string; title: string }[] = [
  { id: "week", label: "Week", title: "One line per calendar week (Sun → Sat, 5m buckets) (w)" },
  { id: "day", label: "Day", title: "One line per day (00:00 → 24:00, 5m buckets) (w)" },
];

const METRIC_OPTIONS: readonly { id: PulsarMetric; label: string; title: string }[] = [
  { id: "all", label: "All", title: "Total kind 9 messages (1)" },
  { id: "humans", label: "Humans", title: "Human messages (2)" },
  { id: "agents", label: "Agents", title: "Agent messages (3)" },
  { id: "split", label: "Split", title: "Overlay human (ink) and agent (gold) ridges (4)" },
];

const WEEK_WINDOW_OPTIONS: readonly { id: number; label: string; title: string }[] = [
  { id: 8, label: "8w", title: "Last 8 weeks" },
  { id: 16, label: "16w", title: "Last 16 weeks" },
  { id: 0, label: "All", title: "All observed relay weeks" },
];

const DAY_WINDOW_OPTIONS: readonly { id: number; label: string; title: string }[] = [
  { id: 30, label: "30d", title: "Last 30 days" },
  { id: 60, label: "60d", title: "Last 60 days" },
  { id: 80, label: "80d", title: "Last 80 days (classic CP 1919 count)" },
  { id: 0, label: "All", title: "All observed relay days" },
];

const SCALE_OPTIONS: readonly { id: PulsarScale; label: string; title: string }[] = [
  { id: "linear", label: "Linear", title: "Linear amplitude (sharp natural peaks)" },
  { id: "peak", label: "Peak", title: "Exaggerated peaks (suppresses low background noise)" },
  { id: "sqrt", label: "Sqrt", title: "Square-root amplitude (balanced lift)" },
  { id: "log", label: "Log", title: "Logarithmic amplitude (reveals quiet periods)" },
];

function createEmptyTodayRow(dayStart: number): DayRow {
  return {
    start: dayStart,
    human: new Uint16Array(SLOTS),
    agent: new Uint16Array(SLOTS),
    human5m: new Uint16Array(FINE_SLOTS),
    agent5m: new Uint16Array(FINE_SLOTS),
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

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function PulsarVignette({ observer, compact = false, onControls }: VizComponentProps) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const layoutRef = React.useRef<PulsarLayout | null>(null);

  const [historyDays, setHistoryDays] = React.useState<DayRow[]>(() => dayHistory.list());
  const [progress, setProgress] = React.useState<HistoryProgress>(() => ({ ...dayHistory.progress }));
  const [todayRow, setTodayRow] = React.useState<DayRow | null>(null);
  const [todayLoading, setTodayLoading] = React.useState(false);

  const [grain, setGrain] = React.useState<PulsarGrain>("week");
  const [metric, setMetric] = React.useState<PulsarMetric>("all");
  const [windowCount, setWindowCount] = React.useState<number>(0);
  const [scale, setScale] = React.useState<PulsarScale>("linear");
  const [relief, setRelief] = React.useState<number>(4.6);
  const [order, setOrder] = React.useState<PulsarOrder>("newest-front");

  const selectGrain = React.useCallback((next: PulsarGrain) => {
    setGrain((cur) => {
      if (cur === next) return cur;
      setWindowCount(next === "week" ? 0 : 80);
      setPinnedIdx(null);
      setHoverIdx(null);
      setHoverSlot(null);
      setNowSlot(currentSlotForGrain(Math.floor(Date.now() / 1000), next));
      return next;
    });
  }, []);

  // 3D Stack (0) <-> Profile Lines (1) morph state + interactive 3D orbit camera.
  const prefersReduced =
    typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  const [morph, setMorph] = React.useState<number>(() => (prefersReduced ? 1 : 0));
  const [yaw, setYaw] = React.useState<number>(DEFAULT_3D_YAW);
  const [pitch, setPitch] = React.useState<number>(DEFAULT_3D_PITCH);
  const [dragging, setDragging] = React.useState<boolean>(false);

  const [hoverIdx, setHoverIdx] = React.useState<number | null>(null);
  const [hoverSlot, setHoverSlot] = React.useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = React.useState<number | null>(null);
  const [size, setSize] = React.useState<{ w: number; h: number }>({ w: 800, h: 600 });
  const [isLight, setIsLight] = React.useState<boolean>(() => isHostLightTheme());
  const [nowSlot, setNowSlot] = React.useState<number>(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    return currentSlotForGrain(nowSec, "week");
  });

  // Animation refs (live pulse ripple + smooth 3D <-> Lines morph).
  const pulseRef = React.useRef<number>(0);
  const pulseRafRef = React.useRef<number>(0);
  const morphRef = React.useRef<number>(morph);
  morphRef.current = morph;
  const morphRafRef = React.useRef<number>(0);
  const introTimerRef = React.useRef<number>(0);
  const introPlayedRef = React.useRef<boolean>(prefersReduced);
  const userTouchedMorphRef = React.useRef<boolean>(false);
  const reducedMotionRef = React.useRef<boolean>(prefersReduced);

  // Drag-to-orbit pointer gesture ref.
  const dragRef = React.useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startYaw: number;
    startPitch: number;
    moved: boolean;
  } | null>(null);

  // Mutable accumulator for Today's live kind 9 events so query + live stream dedupe cleanly.
  const todayAccRef = React.useRef<{
    start: number;
    end: number;
    human: Uint16Array;
    agent: Uint16Array;
    human5m: Uint16Array;
    agent5m: Uint16Array;
    humanSet: Set<number>;
    agentSet: Set<number>;
    seenIds: Set<string>;
    total: number;
  } | null>(null);

  const stopMorphAnim = React.useCallback(() => {
    if (morphRafRef.current) {
      cancelAnimationFrame(morphRafRef.current);
      morphRafRef.current = 0;
    }
    if (introTimerRef.current) {
      window.clearTimeout(introTimerRef.current);
      introTimerRef.current = 0;
    }
  }, []);

  const animateMorphTo = React.useCallback(
    (target: number, durationMs = 2100) => {
      stopMorphAnim();
      const clampedTarget = Math.max(0, Math.min(1, target));
      if (reducedMotionRef.current || durationMs <= 0) {
        setMorph(clampedTarget);
        return;
      }
      const from = morphRef.current;
      if (Math.abs(clampedTarget - from) < 0.002) {
        setMorph(clampedTarget);
        return;
      }
      const startTime = performance.now();
      const tick = (now: number) => {
        const elapsed = now - startTime;
        const t = Math.max(0, Math.min(1, elapsed / durationMs));
        const val = from + (clampedTarget - from) * easeInOutCubic(t);
        setMorph(val);
        if (t < 1) {
          morphRafRef.current = requestAnimationFrame(tick);
        } else {
          morphRafRef.current = 0;
        }
      };
      morphRafRef.current = requestAnimationFrame(tick);
    },
    [stopMorphAnim],
  );

  const snapshotToday = React.useCallback(() => {
    const acc = todayAccRef.current;
    if (!acc) return;
    setTodayRow({
      start: acc.start,
      human: new Uint16Array(acc.human),
      agent: new Uint16Array(acc.agent),
      human5m: new Uint16Array(acc.human5m),
      agent5m: new Uint16Array(acc.agent5m),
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
        human5m: new Uint16Array(FINE_SLOTS),
        agent5m: new Uint16Array(FINE_SLOTS),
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
      const span5m = Math.max(1, (acc.end - acc.start) / FINE_SLOTS);
      let added = 0;
      for (const e of events) {
        if (e.kind !== 9) continue;
        if (e.created_at < acc.start || e.created_at >= acc.end) continue;
        if (acc.seenIds.has(e.id)) continue;
        acc.seenIds.add(e.id);
        const slot = Math.min(SLOTS - 1, Math.max(0, Math.floor((e.created_at - acc.start) / span)));
        const slot5m = Math.min(FINE_SLOTS - 1, Math.max(0, Math.floor((e.created_at - acc.start) / span5m)));
        const isAgent = isAgentEvent(e) || !!peekProfile(e.pubkey)?.bot;
        const arr = isAgent ? acc.agent : acc.human;
        const arr5m = isAgent ? acc.agent5m : acc.human5m;
        arr[slot] = Math.min(65535, arr[slot] + 1);
        arr5m[slot5m] = Math.min(65535, arr5m[slot5m] + 1);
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
      .queryEventsPaged(
        { kinds: [9], since: todayStart },
        { maxEvents: 10_000, timeoutMs: 25_000, signal: controller.signal },
      )
      .then((events) => {
        if (!active || controller.signal.aborted) return;
        foldEventsIntoToday(events);
      })
      .catch(() => {
        // Keep partial/live events if relay is still warming up.
      })
      .finally(() => {
        if (active) setTodayLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [observer, ensureTodayBucket, foldEventsIntoToday]);

  // Keep current slot marker fresh.
  React.useEffect(() => {
    const updateNow = () => {
      const nowSec = Math.floor(Date.now() / 1000);
      setNowSlot(currentSlotForGrain(nowSec, grain));
    };
    updateNow();
    const id = window.setInterval(updateNow, 30_000);
    return () => window.clearInterval(id);
  }, [grain]);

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
        grain,
        metric,
        windowCount,
        order,
      }),
    [historyDays, todayRow, grain, metric, windowCount, order],
  );

  // Opening choreography: pause briefly in sculpted 3D Stack once data arrives, then sweep
  // smoothly into the flat Unknown Pleasures profile lines (unless user interacts first).
  React.useEffect(() => {
    if (introPlayedRef.current || userTouchedMorphRef.current || reducedMotionRef.current) return;
    if (series.days.length < 2 || series.summary.totalMessages === 0) return;
    introPlayedRef.current = true;
    introTimerRef.current = window.setTimeout(() => {
      introTimerRef.current = 0;
      if (!userTouchedMorphRef.current) {
        animateMorphTo(1, 2600);
      }
    }, 1100);
  }, [series.days.length, series.summary.totalMessages, animateMorphTo]);

  // Clamp pinned/hover index whenever window or order changes.
  React.useEffect(() => {
    setPinnedIdx((cur) => (cur !== null && cur >= series.days.length ? null : cur));
    setHoverIdx((cur) => (cur !== null && cur >= series.days.length ? null : cur));
  }, [series.days.length]);

  const activeIndex = hoverIdx !== null ? hoverIdx : pinnedIdx;
  const focusedDay = activeIndex !== null ? series.days[activeIndex] ?? null : null;

  // Render canvas frame.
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
      grain,
      metric,
      scale,
      relief,
      morph,
      yaw,
      pitch,
      light: isLight,
      compact,
      focusIndex: activeIndex,
      hoverSlot,
      nowSlot,
      livePulse: pulseRef.current,
    });
  }, [
    size.w,
    size.h,
    series.days,
    series.summary.ceiling,
    grain,
    metric,
    scale,
    relief,
    morph,
    yaw,
    pitch,
    isLight,
    compact,
    activeIndex,
    hoverSlot,
    nowSlot,
  ]);

  React.useEffect(() => {
    drawFrame();
  }, [drawFrame]);

  // Trigger a bounded live pulse ripple on Today's ridge when new messages arrive.
  const drawFrameRef = React.useRef(drawFrame);
  drawFrameRef.current = drawFrame;

  const triggerLivePulse = React.useCallback(() => {
    if (reducedMotionRef.current) return;
    pulseRef.current = 1;
    if (pulseRafRef.current) return;
    let last = performance.now();
    const step = (ts: number) => {
      const dt = Math.min(0.08, Math.max(0.008, (ts - last) / 1000));
      last = ts;
      pulseRef.current = Math.max(0, pulseRef.current - dt * 1.65);
      drawFrameRef.current();
      if (pulseRef.current > 0.01) {
        pulseRafRef.current = requestAnimationFrame(step);
      } else {
        pulseRef.current = 0;
        pulseRafRef.current = 0;
      }
    };
    pulseRafRef.current = requestAnimationFrame(step);
  }, []);

  React.useEffect(() => {
    return () => {
      stopMorphAnim();
      if (pulseRafRef.current) {
        cancelAnimationFrame(pulseRafRef.current);
        pulseRafRef.current = 0;
      }
    };
  }, [stopMorphAnim]);

  // Subscribe to live kind 9 stream so the current ridge rises in real time.
  React.useEffect(() => {
    return observer.subscribeLive((events) => {
      const changed = foldEventsIntoToday(events);
      if (changed) {
        const nowSec = Math.floor(Date.now() / 1000);
        setNowSlot(currentSlotForGrain(nowSec, grain));
        triggerLivePulse();
      }
    });
  }, [observer, grain, foldEventsIntoToday, triggerLivePulse]);

  // Scoped keyboard shortcuts (only when focus/target is inside Buzz Vizz and not in an input).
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
      if (e.key === " ") {
        e.preventDefault();
        userTouchedMorphRef.current = true;
        animateMorphTo(morphRef.current < 0.5 ? 1 : 0, 2200);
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
      if (e.key === "w") {
        selectGrain(grain === "week" ? "day" : "week");
        return;
      }
      if (e.key === "1") setMetric("all");
      else if (e.key === "2") setMetric("humans");
      else if (e.key === "3") setMetric("agents");
      else if (e.key === "4") setMetric("split");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [series.days.length, grain, selectGrain, animateMorphTo]);

  // Register subbar controls with BuzzVizzPage.
  React.useEffect(() => {
    const is3DActive = morph < 0.5;
    const windowOptions = grain === "week" ? WEEK_WINDOW_OPTIONS : DAY_WINDOW_OPTIONS;
    onControls(
      <div className="bv-pul-ctls">
        <div className="bv-str-seg" role="group" aria-label="Projection mode">
          <button
            type="button"
            className={`bv-btn${is3DActive ? " on" : ""}`}
            aria-pressed={is3DActive}
            title="Sculpted 3D profile stacks (Space to morph)"
            onClick={() => {
              userTouchedMorphRef.current = true;
              animateMorphTo(0, 2000);
            }}
          >
            3D Stack
          </button>
          <button
            type="button"
            className={`bv-btn${!is3DActive ? " on" : ""}`}
            aria-pressed={!is3DActive}
            title="Flat Unknown Pleasures profile lines (Space to morph)"
            onClick={() => {
              userTouchedMorphRef.current = true;
              animateMorphTo(1, 2200);
            }}
          >
            Lines
          </button>
        </div>

        <label className="bv-pul-slider-wrap" title="Scrub smoothly between 3D Stack and Profile Lines">
          <span className="bv-pul-slider-lbl">Morph</span>
          <input
            type="range"
            className="bv-pul-slider"
            min={0}
            max={100}
            step={1}
            value={Math.round(morph * 100)}
            aria-label="Morph from 3D stacks to profile lines"
            onChange={(e) => {
              userTouchedMorphRef.current = true;
              stopMorphAnim();
              setMorph(Number(e.target.value) / 100);
            }}
          />
          <span className="bv-pul-slider-val">{Math.round(morph * 100)}%</span>
        </label>

        <span className="bv-sub-sep" aria-hidden />

        <div className="bv-str-seg" role="group" aria-label="Line granularity">
          {GRAIN_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`bv-btn${grain === opt.id ? " on" : ""}`}
              aria-pressed={grain === opt.id}
              title={opt.title}
              onClick={() => selectGrain(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <span className="bv-sub-sep" aria-hidden />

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

        <div className="bv-str-seg" role="group" aria-label={grain === "week" ? "Week window" : "Day window"}>
          {windowOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`bv-btn${windowCount === opt.id ? " on" : ""}`}
              aria-pressed={windowCount === opt.id}
              title={opt.title}
              onClick={() => setWindowCount(opt.id)}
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
  }, [onControls, morph, grain, selectGrain, metric, windowCount, scale, relief, order, animateMorphTo, stopMorphAnim]);

  const canOrbit = morph < 0.92;

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    if (canOrbit) {
      userTouchedMorphRef.current = true;
      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startYaw: yaw,
        startPitch: pitch,
        moved: false,
      };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current;
    if (!cv || series.days.length === 0) return;

    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 4) {
        drag.moved = true;
        setDragging(true);
        setHoverIdx(null);
      }
      if (drag.moved) {
        setYaw(Math.max(-0.95, Math.min(0.95, drag.startYaw + dx * 0.0055)));
        setPitch(Math.max(0.16, Math.min(1.18, drag.startPitch + dy * 0.0045)));
        return;
      }
    }

    const rect = cv.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const layout = layoutRef.current ?? computePulsarLayout(size.w, size.h, series.days.length, relief, compact);
    const hit = hitTestPulsar(x, y, series.days, series.summary.ceiling, scale, layout, morph, yaw, pitch);
    if (hit) {
      setHoverIdx(hit.dayIndex);
      setHoverSlot(hit.slot);
    } else {
      setHoverIdx(null);
      setHoverSlot(null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      const wasDrag = drag.moved;
      dragRef.current = null;
      setDragging(false);
      e.currentTarget.releasePointerCapture?.(e.pointerId);
      if (wasDrag) return;
    }

    const cv = canvasRef.current;
    if (!cv || series.days.length === 0) return;
    const rect = cv.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const layout = layoutRef.current ?? computePulsarLayout(size.w, size.h, series.days.length, relief, compact);
    const hit = hitTestPulsar(x, y, series.days, series.summary.ceiling, scale, layout, morph, yaw, pitch);
    if (!hit) {
      setPinnedIdx(null);
      return;
    }
    setPinnedIdx((cur) => (cur === hit.dayIndex ? null : hit.dayIndex));
    setHoverSlot(hit.slot);
  };

  const handlePointerLeave = () => {
    if (dragRef.current) return;
    setHoverIdx(null);
    setHoverSlot(null);
  };

  const handleDoubleClick = () => {
    if (!canOrbit) return;
    setYaw(DEFAULT_3D_YAW);
    setPitch(DEFAULT_3D_PITCH);
  };

  const activeSlot = focusedDay ? (hoverSlot !== null ? hoverSlot : focusedDay.peakSlot) : null;
  const slotHuman = focusedDay && activeSlot !== null ? (focusedDay.human[activeSlot] ?? 0) : 0;
  const slotAgent = focusedDay && activeSlot !== null ? (focusedDay.agent[activeSlot] ?? 0) : 0;
  const slotAll = slotHuman + slotAgent;

  const isLoadingHistory = progress.phase === "loading";
  const isEmpty =
    series.days.length === 0 ||
    (series.days.length === 1 && series.summary.totalMessages === 0 && (isLoadingHistory || todayLoading));

  const metricLabel =
    metric === "all"
      ? "all messages"
      : metric === "humans"
        ? "human messages"
        : metric === "agents"
          ? "agent messages"
          : "humans + agents";

  const unitLabel =
    grain === "week"
      ? series.summary.rowCount === 1
        ? "week"
        : "weeks"
      : series.summary.rowCount === 1
        ? "day"
        : "days";

  const canvasClass = `art-canvas bv-pul-canvas${canOrbit ? (dragging ? " grabbing" : " grabbable") : ""}`;

  return (
    <div className="art-stage bv-pul-stage" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className={canvasClass}
        role="img"
        aria-label={`Pulsar ${grain === "week" ? "weekly" : "daily"} ridgeline of ${metricLabel} across ${series.summary.rowCount} ${unitLabel}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={handleDoubleClick}
      />

      {/* Quiet top-left editorial plate header */}
      <div className="bv-pul-header" aria-live="off">
        <div className="bv-pul-title-row">
          <span className="bv-pul-kicker">PULSAR</span>
          <span className="bv-pul-meta">{series.summary.dateRangeLabel}</span>
          <span className="bv-pul-meta">
            <strong>{series.summary.rowCount}</strong> {unitLabel}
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

      {/* Hover / pinned row inspector card */}
      {focusedDay && activeSlot !== null ? (
        <aside className="bv-pul-inspector" aria-label={grain === "week" ? "Selected week details" : "Selected day details"}>
          <div className="bv-pul-insp-top">
            <strong className="bv-pul-insp-date">{focusedDay.labelFull}</strong>
            {pinnedIdx !== null && hoverIdx === null && (
              <span className="bv-pul-insp-pin">PINNED · ESC</span>
            )}
          </div>
          <div className="bv-pul-insp-slot">
            <span className="bv-pul-insp-time">{formatSlotRange(activeSlot, grain, focusedDay.start)}</span>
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
              {grain === "week" ? "Week" : "Day"}: <strong>{focusedDay.total.toLocaleString()}</strong> msgs
            </span>
            <span className="bv-pul-sep">·</span>
            <span>
              Peak <strong>{focusedDay.peakCount.toLocaleString()}</strong> at{" "}
              {formatSlotTime(focusedDay.peakSlot, grain)}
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
            {canOrbit
              ? "Drag to orbit · Space morph to lines · Double-click reset"
              : "Space morph to 3D · Hover ridge · Click to pin"}
          </div>
        )
      )}

      {isEmpty && (
        <div className="bv-pul-empty" role="status">
          <div className="bv-pul-empty-line" />
          <div className="bv-pul-empty-copy">
            {isLoadingHistory || todayLoading
              ? grain === "week"
                ? "Reading weekly relay pulses…"
                : "Reading daily relay pulses…"
              : "Waiting for kind 9 messages on the relay…"}
          </div>
        </div>
      )}

      <NostrCard
        title={grain === "week" ? "kind 9 · weekly 5m pulse" : "kind 9 · daily 5m pulse"}
        tag={
          grain === "week"
            ? "kind 9 · 1 week / line (5m buckets, Sun–Sat) · 3D stack ↔ ridgeline"
            : "kind 9 · 1 day / line (5m buckets) · 3D stack ↔ ridgeline"
        }
        kinds={[
          {
            kind: 9,
            name: "Chat messages",
            note:
              grain === "week"
                ? "2,016 five-minute buckets per calendar week (Sun → Sat)"
                : "288 five-minute buckets per day",
          },
        ]}
      />
    </div>
  );
}
