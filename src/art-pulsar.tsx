// Pulsar: Joy Division "Unknown Pleasures" (CP 1919) stacked 2D ridgeline visualization
// of all kind 9 relay activity at 5-minute fidelity (1 week/line Sun->Sat or 1 day/line),
// with a smooth 60fps backwards-in-time plotter cursor during historical backfill.
import { React } from "./react";
import { artPref } from "./art-audio";
import { dayHistory, FINE_SLOTS, SLOTS, type DayRow, type HistoryProgress } from "./art-drafting-history";
import { midnight } from "./art-drafting-lib";
import { NostrCard } from "./art-nostr";
import {
  buildPulsarSeries,
  currentSlotForGrain,
  findAdjacentActiveSlot,
  type PulsarGrain,
  type PulsarOrder,
  type PulsarScale,
} from "./art-pulsar-model";
import { PulsarInspector } from "./art-pulsar-inspector";
import {
  computePulsarLayout,
  hitTestPulsar,
  renderPulsarCanvas,
  type PulsarLayout,
} from "./art-pulsar-renderer";
import { exportPulsePoster, formatExportBytes, triggerBlobDownload } from "./art-pulsar-poster";
import type { VizComponentProps } from "./gallery";
import { isHostLightTheme, subscribeHostTheme } from "./host-theme";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import { isAgentEvent, peekProfile, type NostrEvent } from "./relay-bridge";

const GRAIN_OPTIONS: readonly { id: PulsarGrain; label: string; title: string }[] = [
  { id: "week", label: "Week", title: "One line per calendar week (Sun → Sat, 5m buckets) (w)" },
  { id: "day", label: "Day", title: "One line per day (00:00 → 24:00, 5m buckets) (w)" },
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

export function PulsarVignette({ observer, compact = false, publicMode, onControls }: VizComponentProps) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const mainRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const layoutRef = React.useRef<PulsarLayout | null>(null);

  const [historyDays, setHistoryDays] = React.useState<DayRow[]>(() => dayHistory.list());
  const [progress, setProgress] = React.useState<HistoryProgress>(() => ({ ...dayHistory.progress }));
  const [todayRow, setTodayRow] = React.useState<DayRow | null>(null);
  const [todayLoading, setTodayLoading] = React.useState(false);

  const [grain, setGrain] = React.useState<PulsarGrain>("week");
  const [windowCount, setWindowCount] = React.useState<number>(0);
  const [scale, setScale] = React.useState<PulsarScale>("linear");
  const [relief, setRelief] = React.useState<number>(7.0);
  const [order, setOrder] = React.useState<PulsarOrder>("newest-front");
  const [localRedact, setLocalRedact] = React.useState<boolean>(() => artPref.get("pulse-redact", "0") === "1");
  const redact = publicMode ?? localRedact;
  const toggleRedact = React.useCallback(() => {
    setLocalRedact((cur) => {
      const next = !cur;
      artPref.set("pulse-redact", next ? "1" : "0");
      return next;
    });
  }, []);

  const [hoverIdx, setHoverIdx] = React.useState<number | null>(null);
  const [hoverSlot, setHoverSlot] = React.useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = React.useState<number | null>(null);
  const [pinnedSlot, setPinnedSlot] = React.useState<number | null>(null);
  const [stageWidth, setStageWidth] = React.useState<number>(() => (compact ? 420 : 1120));
  const [size, setSize] = React.useState<{ w: number; h: number }>({ w: 800, h: 600 });
  const [isLight, setIsLight] = React.useState<boolean>(() => isHostLightTheme());
  const [nowSlot, setNowSlot] = React.useState<number>(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    return currentSlotForGrain(nowSec, "week");
  });

  // When a user clicks the currently pinned row to unclick/unpin it, suppress immediate hover
  // re-highlight on that exact row until the pointer moves to a different row or leaves.
  const unclickSuppressIdxRef = React.useRef<number | null>(null);

  // Live pulse ripple & 60fps backwards plotter cursor animation refs (zero React re-renders/frame).
  const prefersReduced =
    typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  const pulseRef = React.useRef<number>(0);
  const animRafRef = React.useRef<number>(0);
  const reducedMotionRef = React.useRef<boolean>(prefersReduced);

  const todayStartSecRef = React.useRef<number>(midnight(Math.floor(Date.now() / 1000)));
  const grainRef = React.useRef<PulsarGrain>(grain);
  grainRef.current = grain;

  const cursorSecRef = React.useRef<number | null>(null);
  const cursorVelRef = React.useRef<number>(0);
  const cursorAlphaRef = React.useRef<number>(0);
  const cursorBreathRef = React.useRef<number>(0);
  const frontierSecRef = React.useRef<number | null>(progress.frontierSec ?? null);
  const progressPhaseRef = React.useRef<HistoryProgress["phase"]>(progress.phase);
  const earliestStartRef = React.useRef<number | null>(progress.first);

  const displayCeilingRef = React.useRef<number>(0);
  const targetCeilingRef = React.useRef<number>(1);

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

  const selectGrain = React.useCallback((next: PulsarGrain) => {
    setGrain((cur) => {
      if (cur === next) return cur;
      setWindowCount(next === "week" ? 0 : 80);
      setPinnedIdx(null);
      setPinnedSlot(null);
      setHoverIdx(null);
      setHoverSlot(null);
      unclickSuppressIdxRef.current = null;
      setNowSlot(currentSlotForGrain(Math.floor(Date.now() / 1000), next));
      return next;
    });
  }, []);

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
    todayStartSecRef.current = start;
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
      if (reducedMotionRef.current) {
        cursorSecRef.current = null;
        cursorAlphaRef.current = 0;
      }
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

  // Fetch Today's events in 2-hour windows (newest -> oldest) so busy weekdays (>10k msgs/day)
  // never truncate early-morning activity behind a single queryEventsPaged maxEvents ceiling,
  // and each window folds into the ridge immediately as it lands.
  React.useEffect(() => {
    const controller = new AbortController();
    const nowSec = Math.floor(Date.now() / 1000);
    const todayStart = midnight(nowSec);
    ensureTodayBucket(nowSec);
    setTodayRow((prev) => prev ?? createEmptyTodayRow(todayStart));
    setTodayLoading(true);

    let active = true;
    const WINDOW_SEC = 2 * 3600;
    const WINDOW_MAX_EVENTS = 25_000;
    const windows: Array<{ since: number; until: number }> = [];
    for (let end = Math.max(nowSec, todayStart + 60); end > todayStart; end -= WINDOW_SEC) {
      windows.push({ since: Math.max(todayStart, end - WINDOW_SEC), until: end });
    }

    const waitUntilReady = async () => {
      const isReady = () => {
        const st = observer.getState();
        return st.firehose.status === "live" || st.relay.status === "live";
      };
      if (isReady()) return;
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          off();
          controller.signal.removeEventListener("abort", finish);
          resolve();
        };
        const off = observer.subscribeState(() => {
          if (isReady()) finish();
        });
        const timer = window.setTimeout(finish, 12_000);
        controller.signal.addEventListener("abort", finish, { once: true });
      });
    };

    const fetchWindow = async (w: { since: number; until: number }) => {
      let subUntil = w.until;
      for (let subPage = 0; subPage < 4; subPage++) {
        if (!active || controller.signal.aborted) return;
        let events: readonly NostrEvent[] | null = null;
        for (let attempt = 0; attempt < 3 && !events; attempt++) {
          if (!active || controller.signal.aborted) return;
          if (attempt > 0) {
            await new Promise<void>((resolve) => {
              const t = window.setTimeout(resolve, 700 * attempt);
              controller.signal.addEventListener(
                "abort",
                () => {
                  clearTimeout(t);
                  resolve();
                },
                { once: true },
              );
            });
            if (!active || controller.signal.aborted) return;
          }
          try {
            events = await observer.queryEventsPaged(
              { kinds: [9], since: w.since, until: subUntil },
              { maxEvents: WINDOW_MAX_EVENTS, timeoutMs: 30_000, signal: controller.signal },
            );
          } catch {
            // Retry transient relay/firehose errors before moving to next window.
          }
        }
        if (!active || controller.signal.aborted || !events || events.length === 0) return;
        foldEventsIntoToday(events);
        if (events.length < WINDOW_MAX_EVENTS) return;
        let oldest = Infinity;
        for (const e of events) {
          if (e.created_at < oldest) oldest = e.created_at;
        }
        if (!Number.isFinite(oldest) || oldest <= w.since) return;
        subUntil = oldest === subUntil ? oldest - 1 : oldest;
      }
    };

    void (async () => {
      try {
        await waitUntilReady();
        if (!active || controller.signal.aborted) return;
        let cursor = 0;
        const workerCount = Math.min(2, windows.length);
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (active && !controller.signal.aborted) {
              const idx = cursor++;
              if (idx >= windows.length) break;
              await fetchWindow(windows[idx]);
            }
          }),
        );
      } finally {
        if (active) setTodayLoading(false);
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [observer, ensureTodayBucket, foldEventsIntoToday]);

  // Keep current 5-minute slot marker fresh.
  React.useEffect(() => {
    const updateNow = () => {
      const nowSec = Math.floor(Date.now() / 1000);
      todayStartSecRef.current = midnight(nowSec);
      setNowSlot(currentSlotForGrain(nowSec, grain));
    };
    updateNow();
    const id = window.setInterval(updateNow, 30_000);
    return () => window.clearInterval(id);
  }, [grain]);

  // Measure outer stage width (for docked rail breakpoint) and inner canvas pane size.
  React.useEffect(() => {
    const outer = wrapRef.current;
    const main = mainRef.current;
    if (!outer && !main) return;
    const update = () => {
      if (outer) {
        const oRect = outer.getBoundingClientRect();
        if (oRect.width > 0) {
          setStageWidth((prev) => (Math.abs(prev - oRect.width) > 0.5 ? oRect.width : prev));
        }
      }
      if (main) {
        const mRect = main.getBoundingClientRect();
        if (mRect.width > 0 && mRect.height > 0) {
          setSize((prev) =>
            Math.abs(prev.w - mRect.width) > 0.5 || Math.abs(prev.h - mRect.height) > 0.5
              ? { w: mRect.width, h: mRect.height }
              : prev,
          );
        }
      }
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    if (outer) ro.observe(outer);
    if (main) ro.observe(main);
    return () => ro.disconnect();
  }, []);

  // Build sorted, windowed Pulsar series (all messages), scaffolding flat baselines back to earliest probed day.
  const series = React.useMemo(
    () =>
      buildPulsarSeries({
        historyDays,
        todayRow,
        earliestStartSec: progress.first,
        grain,
        windowCount,
        order,
      }),
    [historyDays, todayRow, progress.first, grain, windowCount, order],
  );

  // Keep target ceiling & backfill refs synced for the 60fps RAF loop.
  targetCeilingRef.current = series.summary.ceiling;
  if (displayCeilingRef.current <= 0 || reducedMotionRef.current) {
    displayCeilingRef.current = series.summary.ceiling;
  }
  frontierSecRef.current = progress.frontierSec ?? null;
  progressPhaseRef.current = progress.phase;
  earliestStartRef.current = progress.first;

  // Clamp pinned/hover index whenever window or order changes.
  React.useEffect(() => {
    setPinnedIdx((cur) => (cur !== null && cur >= series.days.length ? null : cur));
    setHoverIdx((cur) => (cur !== null && cur >= series.days.length ? null : cur));
  }, [series.days.length]);

  // Hover highlights ONLY the ridge line on the canvas; clicking opens/pins the detail panel.
  // Clicking another ridge switches the selection; clicking the same ridge, empty space, ×, or Esc closes it.
  const isPinned = pinnedIdx !== null && series.days[pinnedIdx] !== undefined;
  const pinnedRow = isPinned ? series.days[pinnedIdx] : null;
  const pinnedActiveSlot = pinnedRow
    ? pinnedSlot !== null
      ? pinnedSlot
      : pinnedRow.peakSlot
    : null;
  const canvasFocusIndex = isPinned ? pinnedIdx : hoverIdx;
  const canvasFocusSlot = isPinned
    ? pinnedActiveSlot
    : hoverIdx !== null && series.days[hoverIdx]
      ? hoverSlot !== null
        ? hoverSlot
        : series.days[hoverIdx].peakSlot
      : null;
  const canDockRail = stageWidth >= 640;
  const railWidth = stageWidth >= 900 ? 336 : 304;
  const loadedRowCount = React.useMemo(
    () => series.days.filter((d) => !d.isPending && d.total > 0).length,
    [series.days],
  );

  // Render pure 2D canvas frame.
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

    const effectiveCeiling =
      displayCeilingRef.current > 0 ? displayCeilingRef.current : series.summary.ceiling;
    const trailSpanSec = grain === "week" ? 9 * 3600 : 2.2 * 3600;

    layoutRef.current = renderPulsarCanvas({
      ctx,
      width: size.w,
      height: size.h,
      dpr,
      days: series.days,
      ceiling: effectiveCeiling,
      grain,
      scale,
      relief,
      light: isLight,
      compact,
      focusIndex: canvasFocusIndex,
      focusSlot: canvasFocusSlot,
      nowSlot,
      livePulse: pulseRef.current,
      cursorSec: cursorSecRef.current,
      cursorTrailSec: trailSpanSec,
      cursorAlpha: cursorAlphaRef.current,
      cursorBreath: cursorBreathRef.current,
      todayStartSec: todayStartSecRef.current,
    });
  }, [
    size.w,
    size.h,
    series.days,
    series.summary.ceiling,
    grain,
    scale,
    relief,
    isLight,
    compact,
    canvasFocusIndex,
    canvasFocusSlot,
    nowSlot,
  ]);

  React.useEffect(() => {
    drawFrame();
  }, [drawFrame]);

  // Unified bounded 60fps RAF driver for:
  // 1) Smooth backwards-in-time pen-plotter cursor chasing `progress.frontierSec` with inertial glide
  // 2) Smooth ceiling breathing as taller weeks stream in
  // 3) Live message pulse ripples on the current row
  // Automatically halts at 0% CPU once backfill & fade-out settle.
  const drawFrameRef = React.useRef(drawFrame);
  drawFrameRef.current = drawFrame;

  const ensureAnimLoop = React.useCallback(() => {
    if (reducedMotionRef.current || animRafRef.current) return;
    let last = performance.now();
    const step = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (ts - last) / 1000));
      last = ts;

      let keepGoing = false;

      if (pulseRef.current > 0.01) {
        pulseRef.current = Math.max(0, pulseRef.current - dt * 1.65);
        if (pulseRef.current > 0.01) keepGoing = true;
        else pulseRef.current = 0;
      }

      // Smoothly ease display ceiling toward target ceiling so taller weeks breathe organically.
      const targetC = targetCeilingRef.current;
      if (displayCeilingRef.current <= 0) {
        displayCeilingRef.current = targetC;
      } else {
        const diff = targetC - displayCeilingRef.current;
        if (Math.abs(diff) > Math.max(0.15, targetC * 0.003)) {
          displayCeilingRef.current += diff * Math.min(1, dt * 7.5);
          keepGoing = true;
        } else {
          displayCeilingRef.current = targetC;
        }
      }

      // Advance continuous backwards plotter cursor.
      if (cursorSecRef.current !== null) {
        const trailSpanSec = grainRef.current === "week" ? 9 * 3600 : 2.2 * 3600;
        const phase = progressPhaseRef.current;
        const todayStart = todayStartSecRef.current;
        const earliest = earliestStartRef.current ?? (todayStart - 86400);
        const frontier = frontierSecRef.current ?? todayStart;
        const targetSec =
          phase !== "loading"
            ? Math.min(frontier, earliest) - trailSpanSec
            : frontier;

        const gap = cursorSecRef.current - targetSec;
        const totalSpan = Math.max(86400, todayStart - earliest);

        let desiredVel = 0;
        if (gap > 1) {
          const minSpeed = grainRef.current === "week" ? 4.2 * 86400 : 1.5 * 86400;
          const maxSpeed =
            grainRef.current === "week"
              ? Math.max(28 * 86400, totalSpan / 2.0)
              : Math.max(20 * 86400, totalSpan / 2.3);
          desiredVel = Math.min(maxSpeed, Math.max(minSpeed, gap * 2.6));
        }

        // Smooth galvanometer-like inertia so chunk boundaries feel completely seamless.
        cursorVelRef.current += (desiredVel - cursorVelRef.current) * Math.min(1, dt * 11);

        if (gap > 0) {
          const stepSec = Math.max(0, cursorVelRef.current * dt);
          cursorSecRef.current = Math.max(targetSec, cursorSecRef.current - stepSec);
        }

        cursorBreathRef.current = 0.5 + 0.5 * Math.sin(ts * 0.0075);

        if (phase !== "loading" && cursorSecRef.current <= targetSec + 60) {
          cursorAlphaRef.current = Math.max(0, cursorAlphaRef.current - dt * 2.4);
          if (cursorAlphaRef.current <= 0.01) {
            cursorSecRef.current = null;
            cursorVelRef.current = 0;
            cursorAlphaRef.current = 0;
          } else {
            keepGoing = true;
          }
        } else {
          cursorAlphaRef.current = Math.min(1, cursorAlphaRef.current + dt * 5);
          keepGoing = true;
        }
      }

      drawFrameRef.current();

      if (keepGoing) {
        animRafRef.current = requestAnimationFrame(step);
      } else {
        animRafRef.current = 0;
      }
    };
    animRafRef.current = requestAnimationFrame(step);
  }, []);

  // Activate the backwards plotter cursor when historical backfill starts streaming,
  // and reset cleanly if history is cleared (cache wipe or community switch).
  React.useEffect(() => {
    if ((progress.phase === "idle" && historyDays.length === 0) || progress.probing) {
      cursorSecRef.current = null;
      cursorVelRef.current = 0;
      cursorAlphaRef.current = 0;
      if (historyDays.length === 0) displayCeilingRef.current = 0;
      return;
    }

    if (reducedMotionRef.current) {
      cursorSecRef.current = null;
      cursorAlphaRef.current = 0;
      return;
    }

    if (progress.phase === "loading" && !progress.probing && progress.daysWanted > 0) {
      if (cursorSecRef.current === null) {
        const yesterdayEdge = todayStartSecRef.current - 1;
        const startAnchor =
          progress.daysDone >= 2 && progress.frontierSec != null
            ? Math.min(yesterdayEdge, progress.frontierSec)
            : yesterdayEdge;
        cursorSecRef.current = startAnchor;
        cursorVelRef.current = 0;
        cursorAlphaRef.current = 1;
      }
      ensureAnimLoop();
    } else if (cursorSecRef.current !== null) {
      // Ensure fade-out / final wake sweep completes cleanly after phase -> "done" / "failed".
      ensureAnimLoop();
    } else if (Math.abs(targetCeilingRef.current - displayCeilingRef.current) > 0.5) {
      ensureAnimLoop();
    }
  }, [progress.phase, progress.probing, progress.daysWanted, progress.daysDone, progress.frontierSec, historyDays.length, ensureAnimLoop]);

  const triggerLivePulse = React.useCallback(() => {
    if (reducedMotionRef.current) return;
    pulseRef.current = 1;
    ensureAnimLoop();
  }, [ensureAnimLoop]);

  React.useEffect(() => {
    return () => {
      if (animRafRef.current) {
        cancelAnimationFrame(animRafRef.current);
        animRafRef.current = 0;
      }
    };
  }, []);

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
        setPinnedSlot(null);
        setHoverIdx(null);
        setHoverSlot(null);
        unclickSuppressIdxRef.current = null;
        return;
      }
      if (e.key === "w") {
        selectGrain(grain === "week" ? "day" : "week");
        return;
      }
      if (e.key === "ArrowDown" || e.key === "j") {
        if (series.days.length === 0) return;
        e.preventDefault();
        setHoverIdx(null);
        setPinnedSlot(null);
        unclickSuppressIdxRef.current = null;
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
        setPinnedSlot(null);
        unclickSuppressIdxRef.current = null;
        setPinnedIdx((cur) => {
          if (cur === null) return series.days.length - 1;
          return Math.max(0, cur - 1);
        });
        return;
      }
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && pinnedIdx !== null) {
        const row = series.days[pinnedIdx];
        if (!row || row.isPending) return;
        const dir: -1 | 1 = e.key === "ArrowLeft" ? -1 : 1;
        const curSlot = pinnedSlot !== null ? pinnedSlot : row.peakSlot;
        const nextSlot = findAdjacentActiveSlot(row.counts, curSlot, dir);
        if (nextSlot !== null) {
          e.preventDefault();
          setPinnedSlot(nextSlot);
          setHoverSlot(nextSlot);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [series.days, pinnedIdx, pinnedSlot, grain, selectGrain]);

  const [exportState, setExportState] = React.useState<{
    status: "idle" | "busy" | "saved" | "error";
    detail?: string;
  }>({ status: "idle" });
  const exportResetTimerRef = React.useRef<number | null>(null);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (exportResetTimerRef.current !== null) {
        window.clearTimeout(exportResetTimerRef.current);
        exportResetTimerRef.current = null;
      }
    };
  }, []);

  const handleExportPoster = React.useCallback(async () => {
    if (exportState.status === "busy" || series.days.length === 0) return;
    if (exportResetTimerRef.current !== null) {
      window.clearTimeout(exportResetTimerRef.current);
      exportResetTimerRef.current = null;
    }
    setExportState({ status: "busy" });

    // Yield one frame so "Exporting…" renders cleanly before offscreen rasterization.
    await new Promise<void>((resolve) => {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => resolve());
      else setTimeout(resolve, 0);
    });

    try {
      const windowOptions = grain === "week" ? WEEK_WINDOW_OPTIONS : DAY_WINDOW_OPTIONS;
      const windowLabel = windowOptions.find((o) => o.id === windowCount)?.label ?? "all";
      const result = await exportPulsePoster({
        days: series.days,
        summary: series.summary,
        grain,
        windowLabel,
        scale,
        relief,
        order,
        light: isLight,
        redact,
        nowSlot,
        relayUrl: observer.getState().relayUrl,
      });
      triggerBlobDownload(result.blob, result.filename);
      if (!mountedRef.current) return;
      setExportState({ status: "saved", detail: formatExportBytes(result.bytes) });
    } catch {
      if (!mountedRef.current) return;
      setExportState({ status: "error" });
    }

    exportResetTimerRef.current = window.setTimeout(() => {
      exportResetTimerRef.current = null;
      if (mountedRef.current) setExportState({ status: "idle" });
    }, 2600);
  }, [exportState.status, series.days, series.summary, grain, windowCount, scale, relief, order, isLight, redact, nowSlot, observer]);

  // Register subbar controls with BuzzVizzPage.
  React.useEffect(() => {
    const windowOptions = grain === "week" ? WEEK_WINDOW_OPTIONS : DAY_WINDOW_OPTIONS;
    onControls(
      <div className="bv-pul-ctls">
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
            min={2.0}
            max={12.0}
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

        <span className="bv-sub-sep" aria-hidden />

        {publicMode === undefined && (
          <button
            type="button"
            className={`bv-btn${redact ? " on" : ""}`}
            aria-pressed={redact}
            onClick={toggleRedact}
            title="Public mode: pseudonymize channel names and voices for safe sharing and screenshots"
          >
            Public
          </button>
        )}

        <button
          type="button"
          className={`bv-btn${exportState.status === "saved" ? " on" : ""}`}
          disabled={exportState.status === "busy" || series.days.length === 0}
          onClick={handleExportPoster}
          title="Export current view as an optimized 3:4 poster PNG (1800×2400, 300 DPI)"
        >
          {exportState.status === "busy"
            ? "Exporting…"
            : exportState.status === "saved"
              ? `Saved · ${exportState.detail}`
              : exportState.status === "error"
                ? "Export failed"
                : "Export"}
        </button>
      </div>,
    );
    return () => onControls(null);
  }, [
    onControls,
    grain,
    selectGrain,
    windowCount,
    scale,
    relief,
    order,
    publicMode,
    redact,
    toggleRedact,
    exportState,
    series.days.length,
    handleExportPoster,
  ]);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current;
    if (!cv || series.days.length === 0) return;

    const rect = cv.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const layout = layoutRef.current ?? computePulsarLayout(size.w, size.h, series.days.length, relief, compact);
    const hit = hitTestPulsar(x, y, series.days, series.summary.ceiling, scale, layout);
    if (!hit) {
      unclickSuppressIdxRef.current = null;
      setHoverIdx(null);
      setHoverSlot(null);
      return;
    }
    if (unclickSuppressIdxRef.current !== null) {
      if (hit.dayIndex === unclickSuppressIdxRef.current) {
        return;
      }
      unclickSuppressIdxRef.current = null;
    }
    setHoverIdx(hit.dayIndex);
    setHoverSlot(hit.slot);
  };

  const handlePointerClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current;
    if (!cv || series.days.length === 0) return;
    const rect = cv.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const layout = layoutRef.current ?? computePulsarLayout(size.w, size.h, series.days.length, relief, compact);
    const hit = hitTestPulsar(x, y, series.days, series.summary.ceiling, scale, layout);
    if (!hit) {
      unclickSuppressIdxRef.current = null;
      setPinnedIdx(null);
      setPinnedSlot(null);
      setHoverIdx(null);
      setHoverSlot(null);
      return;
    }
    if (pinnedIdx === hit.dayIndex) {
      // Unclick / unpin the selected ridge with immediate visual feedback.
      unclickSuppressIdxRef.current = hit.dayIndex;
      setPinnedIdx(null);
      setPinnedSlot(null);
      setHoverIdx(null);
      setHoverSlot(null);
      return;
    }
    unclickSuppressIdxRef.current = null;
    setPinnedIdx(hit.dayIndex);
    setPinnedSlot(hit.slot);
    setHoverIdx(hit.dayIndex);
    setHoverSlot(hit.slot);
  };

  const handlePointerLeave = () => {
    unclickSuppressIdxRef.current = null;
    setHoverIdx(null);
    setHoverSlot(null);
  };

  const isLoadingHistory = progress.phase === "loading";
  const isEmpty =
    series.days.length === 0 ||
    (series.days.length === 1 && series.summary.totalMessages === 0 && (isLoadingHistory || todayLoading));

  const unitLabel =
    grain === "week"
      ? series.summary.rowCount === 1
        ? "week"
        : "weeks"
      : series.summary.rowCount === 1
        ? "day"
        : "days";

  return (
    <div
      className={`art-stage bv-pul-stage${canDockRail && isPinned ? " has-rail" : ""}${stageWidth < 900 ? " rail-mid" : ""}`}
      style={{ ["--pul-rail-w" as string]: `${railWidth}px` }}
      ref={wrapRef}
    >
      <div className="bv-pul-main" ref={mainRef}>
        <canvas
          ref={canvasRef}
          className="art-canvas bv-pul-canvas"
          role="img"
          aria-label={`Pulse ${grain === "week" ? "weekly" : "daily"} ridgeline across ${series.summary.rowCount} ${unitLabel}`}
          onPointerMove={handlePointerMove}
          onClick={handlePointerClick}
          onPointerLeave={handlePointerLeave}
        />

        {/* Quiet top editorial plate header */}
        <div className="bv-pul-header" aria-live="off">
          <div className="bv-pul-title-row">
            <span className="bv-pul-kicker">PULSE</span>
            <span className="bv-pul-meta">{series.summary.dateRangeLabel}</span>
            <span className="bv-pul-meta">
              <strong>{series.summary.rowCount}</strong> {unitLabel}
            </span>
            <span className="bv-pul-meta">
              <strong>{series.summary.totalMessages.toLocaleString()}</strong> msgs
            </span>
            {redact && <span className="bv-pul-redact-badge">Public mode · redacted</span>}
            {isLoadingHistory && (
              <span className="bv-pul-status">
                {progress.probing
                  ? "probing history…"
                  : (() => {
                      const frontierLabel =
                        progress.frontierSec != null
                          ? new Date(progress.frontierSec * 1000).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                            })
                          : "";
                      const evCount = progress.eventsFetched ?? 0;
                      const evSuffix = evCount > 0 ? ` · ${evCount.toLocaleString()} read` : "";
                      return `scanning ${frontierLabel ? `${frontierLabel} · ` : ""}${progress.daysDone}/${Math.max(progress.daysDone, progress.daysWanted)}d${evSuffix}`;
                    })()}
              </span>
            )}
            {progress.phase === "failed" && (
              <span className="bv-pul-status err">
                {progress.error ?? "Backfill interrupted"}{" "}
                <button
                  type="button"
                  className="bv-btn"
                  style={{ marginLeft: 6, padding: "1px 6px", fontSize: 10 }}
                  onClick={() => void dayHistory.ensure()}
                >
                  Retry
                </button>
              </span>
            )}
          </div>
        </div>

        {/* Floating detail panel only on very narrow viewports (< 640px, shown on click) */}
        {!canDockRail && isPinned && pinnedRow && pinnedIdx !== null && pinnedActiveSlot !== null && (
          <PulsarInspector
            row={pinnedRow}
            rowIndex={pinnedIdx}
            allRows={series.days}
            activeSlot={pinnedActiveSlot}
            grain={grain}
            scale={scale}
            ceiling={series.summary.ceiling}
            loadedRowCount={loadedRowCount}
            isPinned
            redact={redact}
            observer={observer}
            onSelectSlot={(slot) => {
              setPinnedSlot(slot);
              setHoverSlot(slot);
            }}
            onUnpin={() => {
              unclickSuppressIdxRef.current = pinnedIdx;
              setPinnedIdx(null);
              setPinnedSlot(null);
              setHoverIdx(null);
              setHoverSlot(null);
            }}
          />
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
              ? "kind 9 · 1 week / line (5m buckets, Sun–Sat)"
              : "kind 9 · 1 day / line (5m buckets)"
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

      {/* Animated right detail rail when stage is >= 640px: completely hidden on load/hover, slides in on click */}
      {canDockRail && (
        <div className={`bv-pul-rail${isPinned ? " open" : ""}`} aria-hidden={!isPinned}>
          {isPinned && pinnedRow && pinnedIdx !== null && pinnedActiveSlot !== null && (
            <div className="bv-pul-rail-inner" key={pinnedRow.start}>
              <PulsarInspector
                docked
                row={pinnedRow}
                rowIndex={pinnedIdx}
                allRows={series.days}
                activeSlot={pinnedActiveSlot}
                grain={grain}
                scale={scale}
                ceiling={series.summary.ceiling}
                loadedRowCount={loadedRowCount}
                isPinned
                redact={redact}
                observer={observer}
                onSelectSlot={(slot) => {
                  setPinnedSlot(slot);
                  setHoverSlot(slot);
                }}
                onUnpin={() => {
                  unclickSuppressIdxRef.current = pinnedIdx;
                  setPinnedIdx(null);
                  setPinnedSlot(null);
                  setHoverIdx(null);
                  setHoverSlot(null);
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
