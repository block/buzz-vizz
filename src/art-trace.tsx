// Whole-relay 24-hour gestural Trace for Buzz Vizz:
// Three bare, full-bleed Coronagraph/Plotter drafting plates on high-DPI canvas —
// Marey Score (`Score`), 24-Hour Dial (`Dial`), and Cascade Field (`Cascade`) —
// with progressive 24h relay backfill, instant hover/click trace isolation,
// on-sheet Tufte marginalia, and zero dashboard chrome.
import type { ReactNode } from "react";
import { React } from "./react";
import { artPref } from "./art-audio";
import {
  buildConnectomeGraph,
  classifyGraphTraces,
  computeMindFocus,
  createRedactionMap,
  describeContentShape,
  eventTimestampMs,
  formatClock,
  formatDayLabel,
  formatDuration,
  formatHourMin,
  localDayEndMs,
  localDayKey,
  localDayStartMs,
  parseTraceInput,
  shiftLocalDayMs,
  TRACE_TYPE_META,
  TRACE_TYPE_ORDER,
  traceCausalPathway,
  type CausalPathway,
  type ConnectomeGraph,
  type MindFocus,
  type TraceTypeKey,
  type TypingSignal,
} from "./art-connectome-model";
import {
  computePlateLayout,
  findNearestMark,
  getPlateTheme,
  renderBasePlate,
  renderInteractiveOverlay,
  type LiveRipple,
  type PlateLayout,
  type PlateViewport,
  type TracePlateMode,
  type TypeFilterHighlight,
  type ZoomBrush,
} from "./art-trace-plates";
import { TraceReader } from "./art-trace-reader";
import {
  canNavigate,
  channelOf,
  ensureProfiles,
  getChannelName,
  getCurrentCommunityScopeKey,
  getProfileSummary,
  getTypingSnapshot,
  isFirehoseLive,
  listChannels,
  navigateToConversation,
  queryEvents,
  subscribeChannels,
  subscribeLive,
  subscribeProfiles,
  subscribeTyping,
  tag,
  useFirehoseState,
  useRelayState,
  type ChannelMeta,
  type NostrEvent,
} from "./relay-bridge";
import { isHostLightTheme, subscribeHostTheme } from "./host-theme";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import { getTodayStore, relayObserver, type RelayObserver, type TodayStoreSnapshot } from "./observer";
import { readCachedDay, subscribeCacheCleared, writeCachedDay } from "./trace-day-cache";

export type TraceVignetteProps = {
  observer?: RelayObserver;
  channelId?: string;
  channelName?: string;
  focusEventId?: string;
  compact?: boolean;
  publicMode?: boolean;
  onControls?: (node: ReactNode) => void;
};

const HEX64 = /^[0-9a-f]{64}$/;
const MAX_CACHED_DAYS = 14;
const UNBOUNDED_SLICE_MAX = 1_000_000;

type SliceState = "pending" | "loading" | "done" | "error";

type LoadSliceInfo = {
  label: string;
  shortLabel: string;
  sinceSec: number;
  untilSec: number;
  state: SliceState;
  count: number;
};

type LoadProgress = {
  active: boolean;
  source: "cache" | "firehose" | "http" | null;
  slices: LoadSliceInfo[];
  doneCount: number;
  totalCount: number;
  messageCount: number;
};

const IDLE_LOAD_PROGRESS: LoadProgress = {
  active: false,
  source: null,
  slices: [],
  doneCount: 0,
  totalCount: 0,
  messageCount: 0,
};

function buildHourlyDaySlices(sinceSec: number, untilSec: number, hoursPerSlice: number): LoadSliceInfo[] {
  const stepSec = Math.max(1800, Math.round(hoursPerSlice * 3600));
  const slices: LoadSliceInfo[] = [];
  let cursor = sinceSec;
  let idx = 0;
  while (cursor <= untilSec) {
    const nextEnd = Math.min(untilSec, cursor + stepSec - 1);
    const h0 = new Date(cursor * 1000).getHours();
    const spanSec = untilSec - sinceSec + 1;
    const isFinalFullDay = nextEnd === untilSec && spanSec >= 82_000;
    const h1 = isFinalFullDay ? 24 : new Date((nextEnd + 1) * 1000).getHours();
    const label = `${String(h0).padStart(2, "0")}–${String(h1).padStart(2, "0")}`;
    const shortLabel = hoursPerSlice <= 1 ? (idx % 3 === 0 ? String(h0).padStart(2, "0") : "") : label;
    slices.push({
      label,
      shortLabel,
      sinceSec: cursor,
      untilSec: Math.max(cursor, nextEnd),
      state: "pending",
      count: 0,
    });
    cursor = nextEnd + 1;
    idx++;
  }
  return slices;
}

type DayBucket = {
  key: string;
  dayStartMs: number;
  dayEndMs: number;
  events: Map<string, NostrEvent>;
  stableOrder: string[];
  complete: boolean;
  source: "http" | "firehose" | null;
  lastAccessedMs: number;
};

const PLATE_LABELS: Record<TracePlateMode, { short: string; aria: string }> = {
  score: {
    short: "Score",
    aria: "Marey Score: full 24-hour calendar day across by active channels stacked as bare hairlines",
  },
  dial: {
    short: "Dial",
    aria: "24-Hour Dial: full 24-hour calendar clock around by active channels as concentric hairline rings",
  },
  cascade: {
    short: "Cascade",
    aria: "Cascade Field: full 24-hour calendar day across by causal depth descending from the origin horizon",
  },
};

function readIsLight(el?: Element | null): boolean {
  return isHostLightTheme(el);
}

const CAL_WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
const CAL_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const CAL_MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const CAL_DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function formatPickerDate(dayStartMs: number, todayMs: number): string {
  const d = new Date(dayStartMs);
  const now = new Date(todayMs);
  const mon = CAL_MONTHS_SHORT[d.getMonth()];
  if (d.getFullYear() === now.getFullYear()) {
    return `${CAL_DAYS_SHORT[d.getDay()]}, ${mon} ${d.getDate()}`;
  }
  return `${mon} ${d.getDate()}, ${d.getFullYear()}`;
}

type TraceDateControlProps = {
  selectedDayStartMs: number;
  isToday: boolean;
  dayFullLabel: string;
  onSelectDay: (dayStartMs: number) => void;
  onStepDay: (deltaDays: number) => void;
  onToday: () => void;
};

function TraceDateControl({
  selectedDayStartMs,
  isToday,
  dayFullLabel,
  onSelectDay,
  onStepDay,
  onToday,
}: TraceDateControlProps) {
  const [open, setOpen] = React.useState(false);
  const [viewYear, setViewYear] = React.useState(() => new Date(selectedDayStartMs).getFullYear());
  const [viewMonth, setViewMonth] = React.useState(() => new Date(selectedDayStartMs).getMonth());
  const wrapRef = React.useRef<HTMLDivElement>(null);

  // Sync calendar month whenever selected day changes or popover opens
  React.useEffect(() => {
    const d = new Date(selectedDayStartMs);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  }, [selectedDayStartMs, open]);

  // Close on outside pointerdown or Escape
  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const todayStart = localDayStartMs(Date.now());
  const todayDate = new Date(todayStart);
  const todayKey = localDayKey(todayStart);
  const selectedKey = localDayKey(selectedDayStartMs);
  const canNextMonth =
    viewYear < todayDate.getFullYear() ||
    (viewYear === todayDate.getFullYear() && viewMonth < todayDate.getMonth());

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  // Build 6-week (42-day) grid or trimmed 5-week grid starting on Sunday
  const firstOfMonth = new Date(viewYear, viewMonth, 1);
  const startOffset = firstOfMonth.getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const cellCount = startOffset + daysInMonth > 35 ? 42 : 35;
  const cells: Array<{ ms: number; num: number; inMonth: boolean; key: string; future: boolean }> = [];
  for (let i = 0; i < cellCount; i++) {
    const d = new Date(viewYear, viewMonth, 1 - startOffset + i);
    const ms = localDayStartMs(d.getTime());
    cells.push({
      ms,
      num: d.getDate(),
      inMonth: d.getMonth() === viewMonth,
      key: localDayKey(ms),
      future: ms > todayStart,
    });
  }

  const pickDay = (ms: number) => {
    onSelectDay(ms);
    setOpen(false);
  };

  const buttonLabel = formatPickerDate(selectedDayStartMs, todayStart);

  return (
    <div className="bv-day-group" ref={wrapRef}>
      <button
        type="button"
        className="bv-btn bv-day-today-btn"
        disabled={isToday}
        onClick={onToday}
        title={isToday ? "Viewing Today" : "Jump back to Today (T)"}
      >
        Today
      </button>
      <div className="bv-trace-seg bv-day-pager" role="group" aria-label="Day navigation">
        <button
          type="button"
          className="bv-trace-seg-btn bv-day-step"
          onClick={() => onStepDay(-1)}
          aria-label="Previous day"
          title="Previous day ([)"
        >
          ‹
        </button>
        <button
          type="button"
          className={`bv-date-trigger${open ? " on" : ""}`}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label="Choose date"
          title={`${dayFullLabel} — click to open calendar`}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="bv-date-trigger-text">{buttonLabel}</span>
        </button>
        <button
          type="button"
          className="bv-trace-seg-btn bv-day-step"
          disabled={isToday}
          onClick={() => onStepDay(1)}
          aria-label="Next day"
          title={isToday ? "Already on Today" : "Next day (])"}
        >
          ›
        </button>
      </div>
      {open && (
        <div className="bv-cal-pop" role="dialog" aria-label="Choose date">
          <div className="bv-cal-head">
            <button
              type="button"
              className="bv-cal-nav"
              aria-label="Previous month"
              onClick={() => stepMonth(-1)}
            >
              ‹
            </button>
            <span className="bv-cal-title">
              {CAL_MONTHS[viewMonth]} {viewYear}
            </span>
            <button
              type="button"
              className="bv-cal-nav"
              aria-label="Next month"
              disabled={!canNextMonth}
              onClick={() => stepMonth(1)}
            >
              ›
            </button>
          </div>
          <div className="bv-cal-dow" aria-hidden>
            {CAL_WEEKDAYS.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          <div className="bv-cal-grid">
            {cells.map((c) => {
              const isSelected = c.key === selectedKey;
              const isCellToday = c.key === todayKey;
              return (
                <button
                  key={c.key}
                  type="button"
                  disabled={c.future}
                  aria-pressed={isSelected}
                  aria-label={c.key}
                  className={`bv-cal-day${c.inMonth ? "" : " out"}${isSelected ? " on" : ""}${isCellToday ? " today" : ""}`}
                  onClick={() => pickDay(c.ms)}
                >
                  {c.num}
                </button>
              );
            })}
          </div>
          <div className="bv-cal-foot">
            <button
              type="button"
              className="bv-cal-quick"
              disabled={isToday}
              onClick={() => pickDay(todayStart)}
            >
              Today
            </button>
            <button
              type="button"
              className="bv-cal-quick"
              onClick={() => pickDay(shiftLocalDayMs(todayStart, -1))}
            >
              Yesterday
            </button>
            <button
              type="button"
              className="bv-cal-quick"
              onClick={() => pickDay(shiftLocalDayMs(todayStart, -7))}
            >
              7d ago
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function TraceVignette({
  observer = relayObserver,
  channelId,
  channelName,
  focusEventId,
  compact = false,
  publicMode,
  onControls,
}: TraceVignetteProps) {
  const todayStore = React.useMemo(() => getTodayStore(observer), [observer]);
  const relayState = useRelayState();
  const firehose = useFirehoseState();
  const viewerPk = relayState.pubkey ?? null;

  const dayCacheRef = React.useRef<Map<string, DayBucket>>(new Map());
  const extraEventsRef = React.useRef<Map<string, NostrEvent>>(new Map());
  const channelNamesRef = React.useRef<Map<string, string>>(new Map());
  const channelMetaFallbackRef = React.useRef<Map<string, Partial<ChannelMeta>>>(new Map());
  const requestedMetaRef = React.useRef<Set<string>>(new Set());
  const typingRef = React.useRef<Map<string, TypingSignal>>(new Map());

  const stageRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const baseCanvasRef = React.useRef<HTMLCanvasElement | null>(null);

  const [plateMode, setPlateMode] = React.useState<TracePlateMode>(() => {
    const saved = artPref.get("trace-plate-v2", "dial");
    return saved === "score" || saved === "cascade" ? saved : "dial";
  });
  const [traceTypeFilter, setTraceTypeFilter] = React.useState<TraceTypeKey>("all");
  const redact = publicMode ?? (artPref.get("public-mode", artPref.get("trace-redact", "0")) === "1");
  const [cacheEpoch, setCacheEpoch] = React.useState(0);
  const [isLight, setIsLight] = React.useState<boolean>(() => readIsLight());
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = React.useState<{ w: number; h: number }>({ w: 960, h: 600 });

  const [dataRev, setDataRev] = React.useState(0);
  const [profileRev, setProfileRev] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const loadingRef = React.useRef(true);
  loadingRef.current = loading;
  const [loadProgress, setLoadProgress] = React.useState<LoadProgress>(IDLE_LOAD_PROGRESS);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  // Hover & pinned trace state
  const [hoveredEventId, setHoveredEventId] = React.useState<string | null>(null);
  const [pinnedEventId, setPinnedEventId] = React.useState<string | null>(() => focusEventId ?? null);
  const [activeStepEventId, setActiveStepEventId] = React.useState<string | null>(() => focusEventId ?? null);
  const [frozenSnapshot, setFrozenSnapshot] = React.useState<CausalPathway | null>(null);
  const [snapshotKey, setSnapshotKey] = React.useState<string>("");
  const [readerHoverEventId, setReaderHoverEventId] = React.useState<string | null>(null);

  // Mind / My Fleet lens
  const [lens, setLens] = React.useState<"relay" | "fleet">("relay");
  const [mindTarget, setMindTarget] = React.useState<{ pubkey: string; label: string; includeFleet: boolean } | null>(
    null,
  );

  // Calendar day selection (full 00:00–24:00 local day) & viewport zoom
  const [nowAnchorMs, setNowAnchorMs] = React.useState<number>(() => Date.now());
  const [selectedDayStartMs, setSelectedDayStartMs] = React.useState<number>(() => localDayStartMs(Date.now()));
  const lastTodayStartRef = React.useRef<number>(localDayStartMs(Date.now()));
  const selectedDayEndMs = React.useMemo(() => localDayEndMs(selectedDayStartMs), [selectedDayStartMs]);
  const selectedDayKey = React.useMemo(() => localDayKey(selectedDayStartMs), [selectedDayStartMs]);
  const selectedDayKeyRef = React.useRef<string>(selectedDayKey);
  selectedDayKeyRef.current = selectedDayKey;
  const dayLabel = React.useMemo(
    () => formatDayLabel(selectedDayStartMs, nowAnchorMs),
    [selectedDayStartMs, nowAnchorMs],
  );
  const isToday = dayLabel.isToday;

  const [customWindow, setCustomWindow] = React.useState<{ startMs: number; endMs: number } | null>(null);
  const [scoreScrollY, setScoreScrollY] = React.useState(0);
  const [dialTransform, setDialTransform] = React.useState<{ zoom: number; panX: number; panY: number }>({
    zoom: 1,
    panX: 0,
    panY: 0,
  });

  // Pointer, zoom brush & live ripples
  const pointerRef = React.useRef<{ x: number | null; y: number | null }>({ x: null, y: null });
  const dragRef = React.useRef<{
    kind: "brush" | "pan" | null;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    moved: boolean;
  }>({ kind: null, startX: 0, startY: 0, origPanX: 0, origPanY: 0, moved: false });
  const [zoomBrush, setZoomBrush] = React.useState<ZoomBrush | null>(null);
  const ripplesRef = React.useRef<LiveRipple[]>([]);
  const [overlayTick, setOverlayTick] = React.useState(0);

  // Find popover
  const [findOpen, setFindOpen] = React.useState(false);
  const [findInput, setFindInput] = React.useState("");
  const [findError, setFindError] = React.useState<string | null>(null);

  // React to "Clear local cache" or community/session switch
  React.useEffect(() => {
    return subscribeCacheCleared(() => {
      dayCacheRef.current.clear();
      extraEventsRef.current.clear();
      channelNamesRef.current.clear();
      if (channelId && channelName) {
        channelNamesRef.current.set(channelId, channelName);
      }
      setDataRev((v) => v + 1);
      setCacheEpoch((v) => v + 1);
    });
  }, [channelId, channelName]);

  React.useEffect(() => {
    if (channelId && channelName) {
      channelNamesRef.current.set(channelId, channelName);
    }
  }, [channelId, channelName]);

  // Listen to Buzz host light & dark theme switches (falling back to OS prefers-color-scheme)
  React.useEffect(() => {
    const el = rootRef.current;
    setIsLight(readIsLight(el));
    return subscribeHostTheme(setIsLight, el);
  }, []);

  // Keep `now` gliding forward and smoothly advance if local midnight rolls over while viewing Today
  React.useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setNowAnchorMs(now);
      const nextToday = localDayStartMs(now);
      if (nextToday !== lastTodayStartRef.current) {
        const prevToday = lastTodayStartRef.current;
        lastTodayStartRef.current = nextToday;
        setSelectedDayStartMs((cur) => (cur === prevToday ? nextToday : cur));
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  // Measure full-bleed stage container
  React.useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setStageSize((cur) =>
          Math.abs(cur.w - rect.width) < 1 && Math.abs(cur.h - rect.height) < 1
            ? cur
            : { w: Math.round(rect.width), h: Math.round(rect.height) },
        );
      }
    };
    measure();
    let resizeRaf = 0;
    const scheduleMeasure = () => {
      if (typeof requestAnimationFrame !== "function") {
        measure();
        return;
      }
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        measure();
      });
    };
    const ro = new ResizeObserver(scheduleMeasure);
    ro.observe(el);
    return () => {
      if (resizeRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(resizeRaf);
      ro.disconnect();
    };
  }, []);

  const switchPlate = React.useCallback((next: TracePlateMode) => {
    setPlateMode(next);
    artPref.set("trace-plate-v2", next);
  }, []);

  const getOrCreateBucket = React.useCallback((dayStartMs: number): DayBucket => {
    const key = localDayKey(dayStartMs);
    const cache = dayCacheRef.current;
    let bucket = cache.get(key);
    if (bucket) {
      bucket.lastAccessedMs = Date.now();
      return bucket;
    }
    bucket = {
      key,
      dayStartMs,
      dayEndMs: localDayEndMs(dayStartMs),
      events: new Map(),
      stableOrder: [],
      complete: false,
      source: null,
      lastAccessedMs: Date.now(),
    };
    cache.set(key, bucket);

    // Keep cache bounded to recent accessed days (never evicting Today or the active day)
    if (cache.size > MAX_CACHED_DAYS) {
      const todayKey = localDayKey(localDayStartMs(Date.now()));
      const activeKey = selectedDayKeyRef.current;
      let oldestKey: string | null = null;
      let oldestAt = Infinity;
      for (const [k, b] of cache) {
        if (k === todayKey || k === activeKey || k === key) continue;
        if (b.lastAccessedMs < oldestAt) {
          oldestAt = b.lastAccessedMs;
          oldestKey = k;
        }
      }
      if (oldestKey) cache.delete(oldestKey);
    }
    return bucket;
  }, []);

  const findCachedEvent = React.useCallback((eventId: string): NostrEvent | undefined => {
    const extra = extraEventsRef.current.get(eventId);
    if (extra) return extra;
    for (const bucket of dayCacheRef.current.values()) {
      const hit = bucket.events.get(eventId);
      if (hit) return hit;
    }
    return undefined;
  }, []);

  // Ingest relay events cleanly into their exact local calendar-day bucket
  const ingestEvents = React.useCallback(
    (incoming: readonly NostrEvent[], markLive = false, opts?: { addExtra?: boolean }) => {
      let visibleChanged = false;
      const pks: string[] = [];
      const nowPerf = performance.now();
      const activeKey = selectedDayKeyRef.current;

      for (const e of incoming) {
        if (e.kind === 39000) {
          const d = tag(e, "d");
          const nm = tag(e, "name");
          if (d) {
            if (nm && channelNamesRef.current.get(d) !== nm) {
              channelNamesRef.current.set(d, nm);
              visibleChanged = true;
            }
            const rawType = tag(e, "channel_type") ?? tag(e, "type");
            const chType =
              rawType === "stream" ||
              rawType === "forum" ||
              rawType === "dm" ||
              rawType === "solo" ||
              rawType === "system"
                ? rawType
                : undefined;
            const vis = e.tags.some((t) => t[0] === "private")
              ? "private"
              : e.tags.some((t) => t[0] === "public")
                ? "public"
                : undefined;
            const archived = e.tags.some((t) => t[0] === "archived") || undefined;
            const about = tag(e, "about");
            const prev = channelMetaFallbackRef.current.get(d);
            channelMetaFallbackRef.current.set(d, {
              ...prev,
              id: d,
              name: nm ?? prev?.name ?? d.slice(0, 8),
              ...(chType ? { channelType: chType } : {}),
              ...(vis ? { visibility: vis } : {}),
              ...(archived ? { archived } : {}),
              ...(about ? { description: about } : {}),
            });
          }
          continue;
        }
        if (e.kind === 20002) {
          const ch = channelOf(e);
          if (ch && HEX64.test(e.pubkey)) {
            const thRoot = tag(e, "e");
            typingRef.current.set(`${ch}:${e.pubkey}`, {
              channelId: ch,
              threadRootId: thRoot,
              pubkey: e.pubkey,
              atMs: Date.now(),
            });
            pks.push(e.pubkey);
            if (activeKey === localDayKey(localDayStartMs(Date.now()))) visibleChanged = true;
          }
          continue;
        }
        if (e.kind !== 9 && e.kind !== 1111 && e.kind !== 7) continue;

        const tsMs = eventTimestampMs(e);
        const evDayStart = localDayStartMs(tsMs);
        const evDayKey = localDayKey(evDayStart);

        if (opts?.addExtra && evDayKey !== activeKey) {
          if (!extraEventsRef.current.has(e.id)) {
            extraEventsRef.current.set(e.id, e);
            visibleChanged = true;
          }
        } else {
          const bucket = getOrCreateBucket(evDayStart);
          if (bucket.events.has(e.id)) continue;
          bucket.events.set(e.id, e);
          if (evDayKey === activeKey) {
            visibleChanged = true;
            if (markLive && (e.kind === 9 || e.kind === 1111)) {
              const isAg = e.tags.some((t) => t[0] === "auth");
              ripplesRef.current.push({ eventId: e.id, isAgent: isAg, startedAtMs: nowPerf });
              if (ripplesRef.current.length > 20) ripplesRef.current.shift();
              setNowAnchorMs(Date.now());
            }
          }
        }

        pks.push(e.pubkey);
        for (const t of e.tags) {
          if ((t[0] === "p" || t[0] === "auth") && t[1] && HEX64.test(t[1])) pks.push(t[1]);
        }
      }

      if (pks.length) ensureProfiles(pks);
      if (visibleChanged) setDataRev((v) => v + 1);
    },
    [getOrCreateBucket],
  );

  // Resolve unknown channel names in batches
  const resolveMissingChannelNames = React.useCallback(
    async (events: readonly NostrEvent[], signal?: AbortSignal) => {
      const missing: string[] = [];
      for (const e of events) {
        if (e.kind !== 9 && e.kind !== 1111 && e.kind !== 20002) continue;
        const ch = channelOf(e);
        if (ch && !getChannelName(ch) && !channelNamesRef.current.has(ch) && !requestedMetaRef.current.has(ch)) {
          requestedMetaRef.current.add(ch);
          missing.push(ch);
        }
      }
      if (!missing.length) return;
      for (let i = 0; i < missing.length; i += 80) {
        if (signal?.aborted) return;
        const batch = missing.slice(i, i + 80);
        const meta = await queryEvents(
          { kinds: [39000], "#d": batch, limit: batch.length },
          {
            timeoutMs: 10_000,
            signal,
            projection: {
              stripContent: true,
              stripSig: true,
              keepTags: ["d", "name", "channel_type", "type", "private", "public", "archived", "about"],
            },
          },
        ).catch(() => [] as readonly NostrEvent[]);
        if (!signal?.aborted && meta.length) ingestEvents(meta, false);
      }
    },
    [ingestEvents],
  );

  // Subscribe to profile & channel directory updates (debounced so batches never thrash graph/canvas rebuilds)
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleProfileBump = () => {
      if (loadingRef.current || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        if (!loadingRef.current) setProfileRev((v) => v + 1);
      }, 180);
    };
    const syncChannelList = () => {
      for (const c of listChannels()) {
        if (c.name) channelNamesRef.current.set(c.id, c.name);
      }
      scheduleProfileBump();
    };
    syncChannelList();
    const offP = subscribeProfiles(scheduleProfileBump);
    const offC = subscribeChannels(syncChannelList);
    return () => {
      if (timer !== null) clearTimeout(timer);
      offP();
      offC();
    };
  }, []);

  // Subscribe to typing snapshot
  React.useEffect(() => {
    const syncTyping = () => {
      const now = Date.now();
      const next = new Map<string, TypingSignal>();
      for (const [k, v] of typingRef.current) {
        if (now - v.atMs < 15_000) next.set(k, v);
      }
      for (const t of getTypingSnapshot()) {
        next.set(`${t.channelId}:${t.pubkey}`, {
          channelId: t.channelId,
          threadRootId: t.threadRootId,
          pubkey: t.pubkey,
          atMs: now,
        });
      }
      typingRef.current = next;
    };
    syncTyping();
    return subscribeTyping(syncTyping);
  }, []);

  // Live firehose stream
  React.useEffect(() => {
    return subscribeLive((batch) => {
      ingestEvents(batch, true);
      void resolveMissingChannelNames(batch);
    });
  }, [ingestEvents, resolveMissingChannelNames]);

  // Pure-loading-step calendar-day loader:
  // 0) Today -> shared observer TodayStore (0ms when Pulse/Trace already loaded Today)
  // 1) In-memory day cache hit -> instant (0ms)
  // 2) Persistent IndexedDB hit for completed past days -> instant (~25ms)
  // 3) Parallel time-slice fetch across [00:00, 24:00) -> ZERO mid-load graph/canvas redraws -> single crisp draw when done
  React.useEffect(() => {
    if (relayState.status !== "live" && firehose.status !== "live") return;
    const ctrl = new AbortController();
    let active = true;

    if (isToday) {
      const loadScopeKey = getCurrentCommunityScopeKey();
      const bucket = getOrCreateBucket(selectedDayStartMs);
      bucket.lastAccessedMs = Date.now();
      const firehoseOn = isFirehoseLive();
      const sourceKind: "firehose" | "http" = firehoseOn ? "firehose" : "http";

      const syncFromTodayStore = (snap: TodayStoreSnapshot, added?: readonly NostrEvent[]) => {
        if (!active || ctrl.signal.aborted || getCurrentCommunityScopeKey() !== loadScopeKey) return;
        if (snap.status === "loading") {
          if (bucket.events.size === 0) setLoading(true);
          setLoadError(null);
          setLoadProgress({
            active: true,
            source: snap.source ?? sourceKind,
            slices: snap.slices.map((s, idx) => {
              const h0 = new Date(s.sinceSec * 1000).getHours();
              const hoursPerSlice = Math.max(1, Math.round((s.untilSec - s.sinceSec) / 3600));
              const shortLabel = hoursPerSlice <= 1 ? (idx % 3 === 0 ? String(h0).padStart(2, "0") : "") : s.label;
              return { ...s, shortLabel };
            }),
            doneCount: snap.doneCount,
            totalCount: snap.totalCount,
            messageCount: snap.messageCount,
          });
          return;
        }
        if (snap.status === "error" && snap.events.size === 0) {
          setLoading(false);
          setLoadProgress(IDLE_LOAD_PROGRESS);
          setLoadError(snap.error ?? "Failed to load Today's events");
          return;
        }
        if (snap.status === "ready" || snap.events.size > 0) {
          const freshEvents: NostrEvent[] = [];
          const pks: string[] = [];
          // The live subscription normally put these events in the bucket already.
          // Full syncs still cover mount, source changes and completed backfills.
          for (const ev of added ?? snap.events.values()) {
            if (bucket.events.has(ev.id)) continue;
            bucket.events.set(ev.id, ev);
            freshEvents.push(ev);
            pks.push(ev.pubkey);
            for (const t of ev.tags) {
              if ((t[0] === "p" || t[0] === "auth") && t[1] && HEX64.test(t[1])) pks.push(t[1]);
            }
          }
          if (pks.length) ensureProfiles(pks);
          if (freshEvents.length) void resolveMissingChannelNames(freshEvents, ctrl.signal);
          bucket.complete = snap.status === "ready";
          bucket.source = snap.source ?? sourceKind;
          setLoading(false);
          setLoadError(null);
          setLoadProgress(IDLE_LOAD_PROGRESS);
          if (freshEvents.length > 0 || !added) {
            setDataRev((v) => v + 1);
          }
        }
      };

      const off = todayStore.subscribe((added) => syncFromTodayStore(todayStore.getSnapshot(), added));
      syncFromTodayStore(todayStore.getSnapshot());
      void todayStore.ensure();
      return () => {
        active = false;
        ctrl.abort();
        off();
      };
    }

    const loadDay = async () => {
      const loadScopeKey = getCurrentCommunityScopeKey();
      const bucket = getOrCreateBucket(selectedDayStartMs);
      bucket.lastAccessedMs = Date.now();
      const firehoseOn = isFirehoseLive();
      const sourceKind: "firehose" | "http" = firehoseOn ? "firehose" : "http";

      // 1) In-memory cache hit
      if (bucket.complete && (!firehoseOn || bucket.source === "firehose")) {
        setLoading(false);
        setLoadError(null);
        setLoadProgress(IDLE_LOAD_PROGRESS);
        return;
      }

      // 2) Persistent IndexedDB cache hit for completed past days
      if (!isToday && !bucket.complete) {
        setLoading(true);
        setLoadError(null);
        setLoadProgress({
          active: true,
          source: "cache",
          slices: [],
          doneCount: 0,
          totalCount: 0,
          messageCount: 0,
        });
        const cached = await readCachedDay(bucket.key, loadScopeKey);
        if (!active || ctrl.signal.aborted || getCurrentCommunityScopeKey() !== loadScopeKey) return;
        if (cached && (!firehoseOn || cached.source === "firehose")) {
          if (cached.channelNames) {
            for (const [chId, chName] of cached.channelNames) {
              if (!channelNamesRef.current.has(chId)) channelNamesRef.current.set(chId, chName);
            }
          }
          const pks: string[] = [];
          for (const ev of cached.events) {
            if (!bucket.events.has(ev.id)) {
              bucket.events.set(ev.id, ev);
              pks.push(ev.pubkey);
              for (const t of ev.tags) {
                if ((t[0] === "p" || t[0] === "auth") && t[1] && HEX64.test(t[1])) pks.push(t[1]);
              }
            }
          }
          bucket.complete = true;
          bucket.source = cached.source;
          if (pks.length) ensureProfiles(pks);
          void resolveMissingChannelNames(cached.events, ctrl.signal);
          setLoading(false);
          setLoadProgress(IDLE_LOAD_PROGRESS);
          setDataRev((v) => v + 1);
          return;
        }
      }

      // 3) Pure loading step with clock-aligned parallel slices paginated completely until done
      const sinceSec = Math.floor(selectedDayStartMs / 1000);
      const untilSec = isToday ? Math.floor(Date.now() / 1000) + 5 : Math.floor(selectedDayEndMs / 1000) - 1;
      const hoursPerSlice = firehoseOn ? 1 : 2;
      const slices = buildHourlyDaySlices(sinceSec, untilSec, hoursPerSlice);
      const concurrency = firehoseOn ? 6 : 4;

      // Pure loading state: hide canvas redraw thrash while fetching a fresh day
      const showPureLoader = bucket.events.size === 0 || !isToday;
      if (showPureLoader) setLoading(true);
      setLoadError(null);

      const staged = new Map<string, NostrEvent>(bucket.events);
      const sliceStates: LoadSliceInfo[] = slices.map((s) => ({ ...s }));
      let doneCount = 0;
      let hadError = false;
      let firstError: string | null = null;

      const emitProgress = () => {
        if (!active || ctrl.signal.aborted) return;
        setLoadProgress({
          active: true,
          source: sourceKind,
          slices: sliceStates.map((s) => ({ ...s })),
          doneCount,
          totalCount: sliceStates.length,
          messageCount: staged.size,
        });
      };

      emitProgress();

      const fetchRangeRaw = async (rangeSince: number, rangeUntil: number): Promise<readonly NostrEvent[]> => {
        if (firehoseOn) {
          return queryEvents(
            { kinds: [9, 1111], since: rangeSince, until: rangeUntil, limit: 1000 },
            { max: UNBOUNDED_SLICE_MAX, timeoutMs: 25_000, signal: ctrl.signal },
          );
        }
        // HTTP path: paginate completely backwards until EOSE < limit or rangeSince is reached
        const collected = new Map<string, NostrEvent>();
        let until = rangeUntil;
        const limit = 500;
        while (active && !ctrl.signal.aborted) {
          const got = await queryEvents(
            { kinds: [9, 1111], since: rangeSince, until, limit },
            { timeoutMs: 22_000, signal: ctrl.signal },
          );
          if (!active || ctrl.signal.aborted) break;
          let oldest = Infinity;
          let fresh = 0;
          for (const ev of got) {
            if (ev.created_at < oldest) oldest = ev.created_at;
            if (!collected.has(ev.id)) {
              collected.set(ev.id, ev);
              fresh++;
            }
          }
          if (got.length < limit || fresh === 0 || !Number.isFinite(oldest) || oldest <= rangeSince) break;
          until = oldest === until ? oldest - 1 : oldest;
          if (until < rangeSince) break;
        }
        return [...collected.values()];
      };

      // Adaptive bisection: if a busy slice times out or errors, split into two smaller halves and fetch both completely
      const fetchRangeComplete = async (
        rangeSince: number,
        rangeUntil: number,
        depth = 0,
      ): Promise<readonly NostrEvent[]> => {
        try {
          return await fetchRangeRaw(rangeSince, rangeUntil);
        } catch (err) {
          if (!active || ctrl.signal.aborted) throw err;
          if (depth < 2 && rangeUntil - rangeSince >= 600) {
            const mid = Math.floor((rangeSince + rangeUntil) / 2);
            const [older, newer] = await Promise.all([
              fetchRangeComplete(rangeSince, mid, depth + 1),
              fetchRangeComplete(mid + 1, rangeUntil, depth + 1),
            ]);
            return [...older, ...newer];
          }
          if (depth === 0) {
            return fetchRangeRaw(rangeSince, rangeUntil);
          }
          throw err;
        }
      };

      // Fetch newest slices first so Today's latest activity and Yesterday's evening arrive immediately
      const order = sliceStates.map((_, i) => sliceStates.length - 1 - i);
      let cursor = 0;

      const worker = async () => {
        while (active && !ctrl.signal.aborted) {
          const pos = cursor++;
          if (pos >= order.length) return;
          const idx = order[pos];
          const slice = sliceStates[idx];
          slice.state = "loading";
          emitProgress();
          try {
            const got = await fetchRangeComplete(slice.sinceSec, slice.untilSec);
            if (!active || ctrl.signal.aborted) return;
            for (const ev of got) {
              if (ev.kind !== 9 && ev.kind !== 1111 && ev.kind !== 7) continue;
              if (ev.created_at < sinceSec || ev.created_at > untilSec) continue;
              if (!staged.has(ev.id)) staged.set(ev.id, ev);
            }
            slice.count = got.length;
            slice.state = "done";
          } catch (err) {
            if (!active || ctrl.signal.aborted) return;
            hadError = true;
            if (!firstError) firstError = err instanceof Error ? err.message : "Slice query failed";
            slice.state = "error";
          } finally {
            doneCount++;
            emitProgress();
          }
        }
      };

      try {
        await Promise.all(Array.from({ length: Math.min(concurrency, sliceStates.length) }, () => worker()));
        if (!active || ctrl.signal.aborted) return;

        // Fallback: query known channels if relay refused unfiltered global reads
        if (staged.size === 0 && !hadError) {
          const targetIds: string[] = [];
          if (channelId) targetIds.push(channelId);
          for (const c of listChannels()) {
            if (!targetIds.includes(c.id)) targetIds.push(c.id);
            if (targetIds.length >= 20) break;
          }
          if (targetIds.length > 0) {
            const sub = await queryEvents(
              { kinds: [9, 1111], "#h": targetIds, since: sinceSec, until: untilSec, limit: firehoseOn ? 1000 : 500 },
              { max: UNBOUNDED_SLICE_MAX, timeoutMs: 25_000, signal: ctrl.signal },
            );
            if (!active || ctrl.signal.aborted) return;
            for (const ev of sub) {
              if (ev.kind === 9 || ev.kind === 1111 || ev.kind === 7) staged.set(ev.id, ev);
            }
          }
        }

        // Single atomic commit into the day bucket -> ONE graph build + ONE 2x canvas paint (zero sampling/drops)
        for (const ev of staged.values()) {
          bucket.events.set(ev.id, ev);
        }

        const pks: string[] = [];
        const persistedEvents = [...bucket.events.values()];
        for (const ev of persistedEvents) {
          pks.push(ev.pubkey);
          for (const t of ev.tags) {
            if ((t[0] === "p" || t[0] === "auth") && t[1] && HEX64.test(t[1])) pks.push(t[1]);
          }
        }
        if (pks.length) ensureProfiles(pks);
        void resolveMissingChannelNames(persistedEvents, ctrl.signal);

        if (!hadError || bucket.events.size > 0) {
          bucket.complete = !hadError;
          bucket.source = sourceKind;
        } else if (firstError) {
          setLoadError(firstError);
        }

        // Persist completed past days to IndexedDB so re-visiting any day is instant (~25ms)
        if (!isToday && !hadError && persistedEvents.length > 0) {
          const chPairs: Array<[string, string]> = [];
          const seenCh = new Set<string>();
          for (const ev of persistedEvents) {
            const ch = channelOf(ev);
            if (!ch || seenCh.has(ch)) continue;
            seenCh.add(ch);
            const nm = getChannelName(ch) || channelNamesRef.current.get(ch);
            if (nm) chPairs.push([ch, nm]);
          }
          if (getCurrentCommunityScopeKey() === loadScopeKey) {
            void writeCachedDay(
              {
                dayKey: bucket.key,
                dayStartMs: bucket.dayStartMs,
                dayEndMs: bucket.dayEndMs,
                source: sourceKind,
                savedAtMs: Date.now(),
                events: persistedEvents,
                channelNames: chPairs,
              },
              loadScopeKey,
            );
          }
        }
      } catch (err) {
        if (!active || ctrl.signal.aborted) return;
        if (bucket.events.size === 0) {
          setLoadError(err instanceof Error ? err.message : "Could not load relay activity for this day");
        }
      } finally {
        if (active) {
          setLoading(false);
          setLoadProgress(IDLE_LOAD_PROGRESS);
          setDataRev((v) => v + 1);
        }
      }
    };

    void loadDay();
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [
    todayStore,
    selectedDayStartMs,
    selectedDayEndMs,
    isToday,
    relayState.status,
    firehose.status,
    channelId,
    cacheEpoch,
    getOrCreateBucket,
    resolveMissingChannelNames,
  ]);

  // If opened directly via "Trace in Buzz Vizz" on a specific message, load it, jump to its day & load its channel
  React.useEffect(() => {
    if (!focusEventId) return;
    setPinnedEventId(focusEventId);
    setActiveStepEventId(focusEventId);
    setFrozenSnapshot(null);
    setSnapshotKey("");
    setReaderHoverEventId(null);
    const ctrl = new AbortController();

    const ensureFocused = async () => {
      try {
        let ev = findCachedEvent(focusEventId);
        if (!ev) {
          const got = await queryEvents({ ids: [focusEventId], limit: 1 }, { timeoutMs: 12_000, signal: ctrl.signal });
          if (got.length) {
            ingestEvents(got, false);
            ev = got[0];
          }
        }
        let targetDayStart: number | null = null;
        if (ev) {
          targetDayStart = localDayStartMs(eventTimestampMs(ev));
          setSelectedDayStartMs((cur) => (cur === targetDayStart ? cur : targetDayStart!));
        }
        const ch = (ev ? channelOf(ev) : undefined) ?? channelId;
        if (ch) {
          const chFilter: { kinds: number[]; "#h": string[]; since?: number; until?: number; limit: number } = {
            kinds: [9, 1111],
            "#h": [ch],
            limit: 200,
          };
          if (targetDayStart !== null) {
            chFilter.since = Math.floor(targetDayStart / 1000);
            chFilter.until = Math.floor(localDayEndMs(targetDayStart) / 1000) - 1;
          }
          const chEvents = await queryEvents(chFilter, { timeoutMs: 14_000, signal: ctrl.signal }).catch(
            () => [] as readonly NostrEvent[],
          );
          if (chEvents.length) {
            ingestEvents(chEvents, false);
            void resolveMissingChannelNames(chEvents, ctrl.signal);
          }
        }
      } catch {
        // Best effort
      }
    };
    void ensureFocused();
    return () => ctrl.abort();
  }, [focusEventId, channelId, findCachedEvent, ingestEvents, resolveMissingChannelNames]);

  const resolveChannelName = React.useCallback((chId: string) => {
    return getChannelName(chId) || channelNamesRef.current.get(chId) || chId.slice(0, 8);
  }, []);

  const resolveProfile = React.useCallback((pk: string) => {
    const p = getProfileSummary(pk);
    return { name: p.name, isAgent: p.isAgent, owner: p.owner };
  }, []);

  const resolveActorName = React.useCallback((pk: string) => getProfileSummary(pk).name, []);

  // Build selected calendar day's causal graph (stationary channel slots preserved per day)
  const graph: ConnectomeGraph = React.useMemo(() => {
    void dataRev;
    void profileRev;
    const bucket = dayCacheRef.current.get(selectedDayKey);
    const raw: NostrEvent[] = bucket ? [...bucket.events.values()] : [];
    if (extraEventsRef.current.size > 0) {
      const seen = new Set(raw.map((e) => e.id));
      for (const ex of extraEventsRef.current.values()) {
        if (!seen.has(ex.id)) raw.push(ex);
      }
    }
    const built = buildConnectomeGraph(raw, {
      nowMs: isToday ? nowAnchorMs : selectedDayEndMs,
      currentChannelId: channelId,
      typingSignals: isToday ? [...typingRef.current.values()] : [],
      resolveChannelName,
      resolveProfile,
      prevChannelOrder: bucket && bucket.stableOrder.length > 0 ? bucket.stableOrder : undefined,
      maxChannels: 60,
    });
    if (bucket && built.channelOrder.length > 0) {
      bucket.stableOrder = built.channelOrder;
    }
    return built;
  }, [
    dataRev,
    profileRev,
    selectedDayKey,
    selectedDayEndMs,
    isToday,
    nowAnchorMs,
    channelId,
    resolveChannelName,
    resolveProfile,
  ]);

  // Index every strict causal trace by archetype for instant toolbar filtering
  const traceTypes = React.useMemo(() => classifyGraphTraces(graph), [graph]);

  const activeTypeFilter: TypeFilterHighlight | null = React.useMemo(() => {
    if (traceTypeFilter === "all") return null;
    return {
      key: traceTypeFilter,
      label: TRACE_TYPE_META[traceTypeFilter].shortLabel,
      traceCount: traceTypes.counts[traceTypeFilter],
      eventIds: traceTypes.eventIdsByType[traceTypeFilter],
      synapseIds: traceTypes.synapseIdsByType[traceTypeFilter],
    };
  }, [traceTypeFilter, traceTypes]);

  const redaction = React.useMemo(
    () => (redact ? createRedactionMap(graph) : null),
    [redact, graph],
  );

  // Compute live pathway for pinned event (strict causal + citation only; freeze snapshot so it stays steady)
  const livePinnedPathway: CausalPathway | null = React.useMemo(() => {
    if (!pinnedEventId) return null;
    return traceCausalPathway(graph, { eventId: pinnedEventId }, resolveActorName, { includeBridges: false });
  }, [graph, pinnedEventId, resolveActorName]);

  const desiredKey = pinnedEventId ?? "";

  React.useEffect(() => {
    if (!pinnedEventId) {
      if (frozenSnapshot !== null) setFrozenSnapshot(null);
      if (snapshotKey !== "") setSnapshotKey("");
      return;
    }
    if (!livePinnedPathway) return;
    if (snapshotKey !== desiredKey || !frozenSnapshot) {
      setFrozenSnapshot(livePinnedPathway);
      setSnapshotKey(desiredKey);
    }
  }, [pinnedEventId, livePinnedPathway, desiredKey, snapshotKey, frozenSnapshot]);

  const pinnedPathway = frozenSnapshot ?? livePinnedPathway;

  // Hovered trace (when nothing is pinned)
  const hoveredPathway: CausalPathway | null = React.useMemo(() => {
    if (pinnedPathway || !hoveredEventId) return null;
    return traceCausalPathway(graph, { eventId: hoveredEventId }, resolveActorName, { includeBridges: false });
  }, [pinnedPathway, hoveredEventId, graph, resolveActorName]);

  const activePathway = pinnedPathway ?? hoveredPathway;
  const focusedEventId = React.useMemo(() => {
    if (pinnedPathway) {
      if (hoveredEventId && pinnedPathway.eventIds.has(hoveredEventId)) return hoveredEventId;
      if (activeStepEventId && pinnedPathway.eventIds.has(activeStepEventId)) return activeStepEventId;
      return pinnedPathway.focusEventId;
    }
    return hoveredEventId;
  }, [pinnedPathway, hoveredEventId, activeStepEventId]);

  const focusedStep = React.useMemo(() => {
    if (!pinnedPathway) return null;
    return (
      pinnedPathway.steps.find((s) => s.event.id === (activeStepEventId ?? pinnedPathway.focusEventId)) ??
      pinnedPathway.steps[0] ??
      null
    );
  }, [pinnedPathway, activeStepEventId]);

  const hoveredStep = React.useMemo(() => {
    if (!hoveredPathway || !hoveredEventId) return null;
    return hoveredPathway.steps.find((s) => s.event.id === hoveredEventId) ?? hoveredPathway.steps[0] ?? null;
  }, [hoveredPathway, hoveredEventId]);

  const describeStepContext = React.useCallback(
    (pathway: CausalPathway, step: CausalPathway["steps"][number]) => {
      const actor = graph.actorByPubkey.get(step.event.pubkey);
      const ownerName = actor?.ownerPubkey ? resolveActorName(actor.ownerPubkey) : null;
      const ch = graph.channelById.get(step.event.channelId);

      const channelTrail: string[] = [];
      for (const st of pathway.steps) {
        if (!channelTrail.includes(st.channelName)) channelTrail.push(st.channelName);
      }
      const trailText =
        channelTrail.length <= 3
          ? channelTrail.map((c) => `#${c}`).join(" → ")
          : `${channelTrail
              .slice(0, 2)
              .map((c) => `#${c}`)
              .join(" → ")} → +${channelTrail.length - 2} more`;

      const partBits: string[] = [];
      if (pathway.humanActorCount > 0) {
        partBits.push(`${pathway.humanActorCount} ${pathway.humanActorCount === 1 ? "human" : "humans"}`);
      }
      if (pathway.agentActorCount > 0) {
        partBits.push(`${pathway.agentActorCount} ${pathway.agentActorCount === 1 ? "agent" : "agents"}`);
      }

      const msgBits: string[] = [];
      if (step.event.depth > 0) msgBits.push(`depth ${step.event.depth}`);
      if (step.event.descendantCount > 0) {
        msgBits.push(`${step.event.descendantCount} ${step.event.descendantCount === 1 ? "reply" : "replies"}`);
      }
      if (step.event.audience === "agents") msgBits.push("agents-only");
      if (step.event.citedLinks.length > 0) {
        msgBits.push(
          `${step.event.citedLinks.length} ${step.event.citedLinks.length === 1 ? "citation" : "citations"}`,
        );
      }

      return {
        ownerName,
        actorDayMsgs: actor?.eventCount ?? 1,
        actorDayChannels: actor?.channels.size ?? 1,
        channelDayMsgs: ch?.eventCount ?? 1,
        trailText,
        participantsText: partBits.join(", "),
        msgBitsText: msgBits.join(" · "),
      };
    },
    [graph, resolveActorName],
  );

  // Mind / My Fleet focus
  const mindFocus: MindFocus | null = React.useMemo(() => {
    if (mindTarget) {
      return computeMindFocus(graph, mindTarget.pubkey, {
        includeFleet: mindTarget.includeFleet,
        label: mindTarget.label,
      });
    }
    if (lens === "fleet" && viewerPk) {
      return computeMindFocus(graph, viewerPk, { includeFleet: true, label: "My Fleet" });
    }
    return null;
  }, [graph, mindTarget, lens, viewerPk]);

  // Effective viewport: full calendar day 00:00 -> 24:00 (unless drag/wheel zoomed inside the day)
  const viewport: PlateViewport = React.useMemo(() => {
    const viewStartMs = customWindow ? customWindow.startMs : selectedDayStartMs;
    const viewEndMs = customWindow ? customWindow.endMs : selectedDayEndMs;
    return {
      viewStartMs,
      viewEndMs,
      scoreScrollY,
      dialZoom: dialTransform.zoom,
      dialPanX: dialTransform.panX,
      dialPanY: dialTransform.panY,
    };
  }, [selectedDayStartMs, selectedDayEndMs, customWindow, scoreScrollY, dialTransform]);

  const isZoomed =
    Boolean(customWindow) ||
    (plateMode === "dial" && (dialTransform.zoom > 1.02 || dialTransform.panX !== 0 || dialTransform.panY !== 0));

  const resetZoom = React.useCallback(() => {
    setCustomWindow(null);
    setScoreScrollY(0);
    setDialTransform({ zoom: 1, panX: 0, panY: 0 });
  }, []);

  const theme = React.useMemo(() => getPlateTheme(isLight), [isLight]);

  // Compute stationary layout & spatial index for the selected calendar day
  const layout: PlateLayout = React.useMemo(() => {
    return computePlateLayout(plateMode, graph, stageSize.w, stageSize.h, viewport, nowAnchorMs, {
      compact,
      dayStartMs: selectedDayStartMs,
      dayEndMs: selectedDayEndMs,
      isToday,
      dayLabel: dayLabel.dial,
    });
  }, [plateMode, graph, stageSize.w, stageSize.h, viewport, nowAnchorMs, compact, selectedDayStartMs, selectedDayEndMs, isToday, dayLabel.dial]);

  // Render stationary resting 24h plate onto offscreen `baseCanvas` (skipped during pure loading step)
  React.useEffect(() => {
    if (typeof document === "undefined" || loading) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let base = baseCanvasRef.current;
    if (!base) {
      base = document.createElement("canvas");
      baseCanvasRef.current = base;
    }
    const targetW = Math.max(1, Math.round(layout.width * dpr));
    const targetH = Math.max(1, Math.round(layout.height * dpr));
    if (base.width !== targetW || base.height !== targetH) {
      base.width = targetW;
      base.height = targetH;
    }
    const bctx = base.getContext("2d");
    if (!bctx) return;
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderBasePlate(bctx, layout, graph, theme, { redaction, typeFilter: activeTypeFilter });
    setOverlayTick((v) => v + 1);
  }, [loading, layout, graph, theme, redaction, activeTypeFilter]);

  // Render interactive foreground onto visible canvas (O(1) base composite + isolated gesture)
  React.useEffect(() => {
    if (loading) return;
    const canvas = canvasRef.current;
    const base = baseCanvasRef.current;
    if (!canvas || !base) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.round(layout.width * dpr));
    const targetH = Math.max(1, Math.round(layout.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const nowPerf = performance.now();
    ripplesRef.current = ripplesRef.current.filter((r) => nowPerf - r.startedAtMs < 1350);

    renderInteractiveOverlay(ctx, base, layout, graph, theme, {
      activePathway,
      isPinned: Boolean(pinnedPathway),
      focusedEventId,
      hoveredEventId,
      readerHoverEventId,
      mindFocus,
      typeFilter: activeTypeFilter,
      redaction,
      pointerX: pointerRef.current.x,
      pointerY: pointerRef.current.y,
      zoomBrush,
      ripples: ripplesRef.current,
      animNowMs: nowPerf,
    });
  }, [
    overlayTick,
    layout,
    graph,
    theme,
    activePathway,
    pinnedPathway,
    focusedEventId,
    hoveredEventId,
    readerHoverEventId,
    mindFocus,
    activeTypeFilter,
    redaction,
    zoomBrush,
    loading,
  ]);

  // Animate live ink-drop ripples cleanly when new firehose messages arrive
  React.useEffect(() => {
    if (ripplesRef.current.length === 0) return;
    let raf = 0;
    const step = () => {
      const nowPerf = performance.now();
      ripplesRef.current = ripplesRef.current.filter((r) => nowPerf - r.startedAtMs < 1350);
      setOverlayTick((v) => v + 1);
      if (ripplesRef.current.length > 0) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [dataRev]);

  // Actions: pin, step, day pagination, fetch earlier parent, open in Buzz, copy link, find
  const pinEvent = React.useCallback((evId: string) => {
    setPinnedEventId(evId);
    setActiveStepEventId(evId);
    setReaderHoverEventId(null);
  }, []);

  const clearPin = React.useCallback(() => {
    setPinnedEventId(null);
    setActiveStepEventId(null);
    setFrozenSnapshot(null);
    setSnapshotKey("");
    setReaderHoverEventId(null);
  }, []);

  const goToDay = React.useCallback(
    (targetDayStartMs: number) => {
      const todayStart = localDayStartMs(Date.now());
      const clamped = Math.min(localDayStartMs(targetDayStartMs), todayStart);
      if (clamped === selectedDayStartMs) return;
      extraEventsRef.current.clear();
      ripplesRef.current = [];
      setSelectedDayStartMs(clamped);
      setCustomWindow(null);
      setScoreScrollY(0);
      setDialTransform({ zoom: 1, panX: 0, panY: 0 });
      setHoveredEventId(null);
      setLoadError(null);
      clearPin();
    },
    [selectedDayStartMs, clearPin],
  );

  const stepDay = React.useCallback(
    (deltaDays: number) => {
      goToDay(shiftLocalDayMs(selectedDayStartMs, deltaDays));
    },
    [selectedDayStartMs, goToDay],
  );

  const goToToday = React.useCallback(() => {
    goToDay(localDayStartMs(Date.now()));
  }, [goToDay]);

  const stepPinned = React.useCallback(
    (delta: number) => {
      if (!pinnedPathway || pinnedPathway.steps.length === 0) return;
      const curIdx = pinnedPathway.steps.findIndex(
        (s) => s.event.id === (activeStepEventId ?? pinnedPathway.focusEventId),
      );
      const nextIdx = Math.max(0, Math.min(pinnedPathway.steps.length - 1, (curIdx < 0 ? 0 : curIdx) + delta));
      setActiveStepEventId(pinnedPathway.steps[nextIdx].event.id);
    },
    [pinnedPathway, activeStepEventId],
  );

  const toggleZoomToTrace = React.useCallback(() => {
    if (!pinnedPathway || pinnedPathway.steps.length === 0) return;
    if (customWindow) {
      setCustomWindow(null);
      return;
    }
    let minTs = Infinity;
    let maxTs = -Infinity;
    for (const st of pinnedPathway.steps) {
      if (st.event.tsMs < minTs) minTs = st.event.tsMs;
      if (st.event.tsMs > maxTs) maxTs = st.event.tsMs;
    }
    if (!Number.isFinite(minTs) || !Number.isFinite(maxTs)) return;
    const rawSpan = Math.max(60_000, maxTs - minTs);
    const pad = Math.max(90_000, rawSpan * 0.35);
    const startMs = Math.max(selectedDayStartMs, minTs - pad);
    const endMs = Math.min(selectedDayEndMs, maxTs + pad);
    if (endMs - startMs >= (selectedDayEndMs - selectedDayStartMs) * 0.96) return;
    if (plateMode === "dial") {
      setPlateMode("score");
    }
    setCustomWindow({ startMs, endMs });
  }, [pinnedPathway, customWindow, selectedDayStartMs, selectedDayEndMs, plateMode]);

  const handleFindSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const parsed = parseTraceInput(findInput);
      if (!parsed || (!parsed.eventId && !parsed.channelId)) {
        setFindError("Paste a buzz:// message link or 64-hex event ID");
        return;
      }
      setFindError(null);
      if (parsed.eventId) {
        let ev = findCachedEvent(parsed.eventId);
        if (!ev) {
          try {
            const got = await queryEvents({ ids: [parsed.eventId], limit: 1 }, { timeoutMs: 10_000 });
            if (got.length) {
              ingestEvents(got, false);
              ev = got[0];
            }
          } catch {
            // ignore
          }
        }
        if (ev) {
          const evDayStart = localDayStartMs(eventTimestampMs(ev));
          if (evDayStart !== selectedDayStartMs) {
            extraEventsRef.current.clear();
            setSelectedDayStartMs(evDayStart);
            setCustomWindow(null);
            setScoreScrollY(0);
          }
        }
        pinEvent(parsed.eventId);
        setFindOpen(false);
        setFindInput("");
        return;
      }
      if (parsed.channelId) {
        const ch = graph.channelById.get(parsed.channelId);
        const latest = ch?.threads[ch.threads.length - 1]?.events.slice(-1)[0];
        if (latest) {
          pinEvent(latest.id);
          setFindOpen(false);
          setFindInput("");
        } else {
          setFindError(`No messages loaded for that channel on ${dayLabel.short}`);
        }
      }
    },
    [findInput, graph, findCachedEvent, ingestEvents, pinEvent, selectedDayStartMs, dayLabel.short],
  );

  // Keyboard shortcuts: 1/2/3 plate switch, [ / ] (or Left/Right when unpinned) day pagination, t Today, Esc release
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isEventInPluginScope(e, rootRef.current)) return;
      if (isEditableTarget(e.target)) {
        if (e.key === "Escape") setFindOpen(false);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") {
        if (findOpen) setFindOpen(false);
        else if (pinnedEventId) clearPin();
        else if (mindTarget) setMindTarget(null);
        else if (traceTypeFilter !== "all") setTraceTypeFilter("all");
        else if (isZoomed) resetZoom();
      } else if (e.key === "[") {
        e.preventDefault();
        stepDay(-1);
      } else if (e.key === "]") {
        if (!isToday) {
          e.preventDefault();
          stepDay(1);
        }
      } else if (e.key === "t" || e.key === "T") {
        if (!isToday) {
          e.preventDefault();
          goToToday();
        }
      } else if (e.key === "ArrowLeft" || (e.key === "ArrowUp" && pinnedPathway)) {
        e.preventDefault();
        if (pinnedPathway) stepPinned(-1);
        else stepDay(-1);
      } else if (e.key === "ArrowRight" || (e.key === "ArrowDown" && pinnedPathway)) {
        if (pinnedPathway) {
          e.preventDefault();
          stepPinned(1);
        } else if (!isToday) {
          e.preventDefault();
          stepDay(1);
        }
      } else if ((e.key === "z" || e.key === "Z") && pinnedPathway) {
        e.preventDefault();
        toggleZoomToTrace();
      } else if (e.key === "1") {
        switchPlate("dial");
      } else if (e.key === "2") {
        switchPlate("score");
      } else if (e.key === "3") {
        switchPlate("cascade");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    findOpen,
    pinnedEventId,
    pinnedPathway,
    mindTarget,
    traceTypeFilter,
    isZoomed,
    isToday,
    clearPin,
    resetZoom,
    stepPinned,
    toggleZoomToTrace,
    stepDay,
    goToToday,
    switchPlate,
  ]);

  // Canvas pointer & wheel handlers
  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement> | React.WheelEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const pt = getCanvasPoint(e);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (plateMode === "dial") {
      dragRef.current = {
        kind: "pan",
        startX: pt.x,
        startY: pt.y,
        origPanX: dialTransform.panX,
        origPanY: dialTransform.panY,
        moved: false,
      };
    } else if (pt.x >= layout.plotLeft && pt.x <= layout.plotRight) {
      dragRef.current = {
        kind: "brush",
        startX: pt.x,
        startY: pt.y,
        origPanX: 0,
        origPanY: 0,
        moved: false,
      };
    } else {
      dragRef.current = { kind: null, startX: pt.x, startY: pt.y, origPanX: 0, origPanY: 0, moved: false };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getCanvasPoint(e);
    pointerRef.current = { x: pt.x, y: pt.y };
    const drag = dragRef.current;

    if (drag.kind === "brush") {
      if (Math.abs(pt.x - drag.startX) > 6) {
        drag.moved = true;
        setZoomBrush({ startX: drag.startX, currentX: pt.x });
      }
      setOverlayTick((v) => v + 1);
      return;
    }

    if (drag.kind === "pan" && dialTransform.zoom > 1.02) {
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      if (Math.hypot(dx, dy) > 4) {
        drag.moved = true;
        setDialTransform((cur) => ({ ...cur, panX: drag.origPanX + dx, panY: drag.origPanY + dy }));
      }
      return;
    }

    const hit = findNearestMark(layout, pt.x, pt.y, 16, activeTypeFilter?.eventIds);
    const nextHover = hit ? hit.event.id : null;
    if (nextHover !== hoveredEventId) {
      setHoveredEventId(nextHover);
    } else {
      setOverlayTick((v) => v + 1);
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getCanvasPoint(e);
    const drag = dragRef.current;
    e.currentTarget.releasePointerCapture?.(e.pointerId);

    if (drag.kind === "brush" && drag.moved) {
      const x0 = Math.max(layout.plotLeft, Math.min(drag.startX, pt.x));
      const x1 = Math.min(layout.plotRight, Math.max(drag.startX, pt.x));
      const w = Math.max(1, layout.plotRight - layout.plotLeft);
      if (x1 - x0 >= 14) {
        const span = layout.windowEndMs - layout.windowStartMs;
        const nextStart = layout.windowStartMs + ((x0 - layout.plotLeft) / w) * span;
        const nextEnd = layout.windowStartMs + ((x1 - layout.plotLeft) / w) * span;
        if (nextEnd - nextStart >= 30_000) {
          setCustomWindow({ startMs: nextStart, endMs: nextEnd });
        }
      }
      setZoomBrush(null);
      dragRef.current.kind = null;
      dragRef.current.moved = false;
      return;
    }

    const wasPan = drag.kind === "pan" && drag.moved;
    dragRef.current.kind = null;
    dragRef.current.moved = false;
    setZoomBrush(null);
    if (wasPan) return;

    // Click: pin hit mark, or release if clicking empty paper
    const hit = findNearestMark(layout, pt.x, pt.y, 16, activeTypeFilter?.eventIds);
    if (hit) {
      if (pinnedPathway && pinnedPathway.eventIds.has(hit.event.id)) {
        setActiveStepEventId(hit.event.id);
      } else {
        pinEvent(hit.event.id);
      }
    } else if (pinnedEventId) {
      clearPin();
    }
  };

  const onPointerLeave = () => {
    pointerRef.current = { x: null, y: null };
    if (dragRef.current.kind === null) {
      setHoveredEventId(null);
      setOverlayTick((v) => v + 1);
    }
  };

  const onDoubleClick = () => {
    if (isZoomed) resetZoom();
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const pt = getCanvasPoint(e);
    const absX = Math.abs(e.deltaX);
    const absY = Math.abs(e.deltaY);
    const isHorizontal = absX > absY && absX > 0.5;
    const isShiftHorizontal = e.shiftKey && absY > 0.5 && absX === 0;
    const horizDelta = isShiftHorizontal ? e.deltaY : e.deltaX;

    if (plateMode === "dial") {
      e.preventDefault();
      if (isHorizontal || isShiftHorizontal) {
        // Horizontal scroll pans the Dial left/right when zoomed in
        setDialTransform((cur) => {
          if (cur.zoom <= 1.01) return cur;
          const limit = Math.max(80, layout.dialOuterR * 0.85);
          const nextPanX = Math.max(-limit, Math.min(limit, cur.panX - horizDelta));
          return { ...cur, panX: nextPanX };
        });
        return;
      }
      // Vertical scroll zooms smoothly into/out of the Dial around the cursor
      const clampedY = Math.max(-120, Math.min(120, e.deltaY));
      const factor = Math.pow(1.0032, -clampedY);
      setDialTransform((cur) => {
        const nextZoom = Math.max(1, Math.min(6, cur.zoom * factor));
        if (nextZoom <= 1.01) return { zoom: 1, panX: 0, panY: 0 };
        const ratio = nextZoom / cur.zoom;
        const cx = stageSize.w / 2 + cur.panX;
        const cy = (stageSize.h - 26) / 2 + cur.panY;
        const nextPanX = cur.panX + (pt.x - cx) * (1 - ratio);
        const nextPanY = cur.panY + (pt.y - cy) * (1 - ratio);
        return { zoom: nextZoom, panX: nextPanX, panY: nextPanY };
      });
      return;
    }

    // Score left channel margin: vertical scroll pans the channel list when staves overflow
    if (plateMode === "score" && layout.scoreMaxScroll > 0 && pt.x < layout.plotLeft && !isHorizontal && !isShiftHorizontal) {
      e.preventDefault();
      setScoreScrollY((cur) => Math.max(0, Math.min(layout.scoreMaxScroll, cur + e.deltaY * 0.7)));
      return;
    }

    const daySpanMs = Math.max(60_000, selectedDayEndMs - selectedDayStartMs);
    const span = layout.windowEndMs - layout.windowStartMs;
    const plotW = Math.max(1, layout.plotRight - layout.plotLeft);

    // Horizontal scroll pans the time window left/right across the 24h day
    if (isHorizontal || isShiftHorizontal) {
      e.preventDefault();
      if (span >= daySpanMs * 0.995) return;
      const shiftMs = (horizDelta / plotW) * span;
      let nextStart = layout.windowStartMs + shiftMs;
      let nextEnd = layout.windowEndMs + shiftMs;
      if (nextStart < selectedDayStartMs) {
        nextStart = selectedDayStartMs;
        nextEnd = Math.min(selectedDayEndMs, nextStart + span);
      }
      if (nextEnd > selectedDayEndMs) {
        nextEnd = selectedDayEndMs;
        nextStart = Math.max(selectedDayStartMs, nextEnd - span);
      }
      setCustomWindow({ startMs: nextStart, endMs: nextEnd });
      return;
    }

    // Vertical scroll zooms into/out of the chart centered on cursor (Score & Cascade)
    if (absY > 0.25) {
      e.preventDefault();
      const clampedY = Math.max(-120, Math.min(120, e.deltaY));
      const factor = Math.pow(1.0036, clampedY);
      const nextSpan = Math.max(60_000, Math.min(daySpanMs, span * factor));
      if (nextSpan >= daySpanMs * 0.99) {
        setCustomWindow(null);
        return;
      }
      const clampedX = Math.max(layout.plotLeft, Math.min(layout.plotRight, pt.x));
      const frac = (clampedX - layout.plotLeft) / plotW;
      const focusT = layout.windowStartMs + frac * span;
      let nextStart = focusT - frac * nextSpan;
      let nextEnd = nextStart + nextSpan;
      if (nextEnd > selectedDayEndMs) {
        nextEnd = selectedDayEndMs;
        nextStart = Math.max(selectedDayStartMs, nextEnd - nextSpan);
      }
      if (nextStart < selectedDayStartMs) {
        nextStart = selectedDayStartMs;
        nextEnd = Math.min(selectedDayEndMs, nextStart + nextSpan);
      }
      setCustomWindow({ startMs: nextStart, endMs: nextEnd });
    }
  };

  // Inject minimal Buzz-native controls into the top bar (Today + calendar date picker first, fixed-width)
  React.useEffect(() => {
    if (!onControls) return;
    onControls(
      <>
        <TraceDateControl
          selectedDayStartMs={selectedDayStartMs}
          isToday={isToday}
          dayFullLabel={dayLabel.full}
          onSelectDay={goToDay}
          onStepDay={stepDay}
          onToday={goToToday}
        />
        <div className="bv-trace-seg" role="group" aria-label="Trace plate">
          {(["dial", "score", "cascade"] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={`bv-trace-seg-btn${plateMode === m ? " on" : ""}`}
              aria-pressed={plateMode === m}
              onClick={() => switchPlate(m)}
            >
              {PLATE_LABELS[m].short}
            </button>
          ))}
        </div>
        <span className="bv-bar-sep" aria-hidden />
        <button
          type="button"
          className={`bv-btn${lens === "fleet" && !mindTarget ? " on" : ""}`}
          aria-pressed={lens === "fleet" && !mindTarget}
          disabled={!viewerPk}
          onClick={() => {
            setMindTarget(null);
            setLens((cur) => (cur === "fleet" ? "relay" : "fleet"));
          }}
          title="Isolate your and your agents' traces on this day"
        >
          My Fleet
        </button>
        {isZoomed && (
          <button type="button" className="bv-btn" onClick={resetZoom} title="Reset to full 00:00–24:00 day">
            Reset day
          </button>
        )}
        <button
          type="button"
          className={`bv-btn${findOpen ? " on" : ""}`}
          aria-expanded={findOpen}
          onClick={() => {
            setFindOpen((v) => !v);
            setFindError(null);
          }}
          title="Jump to a buzz:// message link or event ID"
        >
          Find
        </button>
      </>,
    );
  }, [
    onControls,
    plateMode,
    switchPlate,
    selectedDayStartMs,
    dayLabel.full,
    isToday,
    goToDay,
    stepDay,
    goToToday,
    lens,
    mindTarget,
    viewerPk,
    isZoomed,
    resetZoom,
    findOpen,
  ]);

  React.useEffect(() => {
    return () => {
      onControls?.(null);
    };
  }, [onControls]);

  const navSupported = canNavigate();
  const daySpanMs = Math.max(60_000, selectedDayEndMs - selectedDayStartMs);
  const isFullDayWindow = layout.mode === "dial" || layout.windowEndMs - layout.windowStartMs >= daySpanMs * 0.985;
  const windowTag = isFullDayWindow
    ? `${dayLabel.short} · 00:00–24:00`
    : `${dayLabel.short} · ${formatHourMin(layout.windowStartMs)}–${formatHourMin(layout.windowEndMs)}`;

  const hoverCtx = React.useMemo(
    () => (hoveredPathway && hoveredStep ? describeStepContext(hoveredPathway, hoveredStep) : null),
    [hoveredPathway, hoveredStep, describeStepContext],
  );

  const hasPinnedReader = Boolean(!loading && pinnedPathway && focusedStep);
  const hoverShape = hoveredStep ? describeContentShape(hoveredStep.event) : null;

  return (
    <div className={`bv-plate-root${hasPinnedReader ? " has-reader" : ""}`} ref={rootRef}>
      <div className="bv-plate-main">
        {/* Hairline Trace Type filter bar across Score, Dial, and Cascade */}
        <div className="bv-type-bar" role="group" aria-label="Filter trace types">
          <span className="bv-type-bar-label">Trace type</span>
          <div className="bv-type-bar-items">
            {TRACE_TYPE_ORDER.map((key) => {
              const meta = TRACE_TYPE_META[key];
              const count = traceTypes.counts[key];
              const active = traceTypeFilter === key;
              const empty = key !== "all" && count === 0;
              return (
                <button
                  key={key}
                  type="button"
                  className={`bv-type-btn${active ? " on" : ""}${empty ? " empty" : ""}`}
                  aria-pressed={active}
                  title={meta.description}
                  onClick={() => setTraceTypeFilter((cur) => (cur === key && key !== "all" ? "all" : key))}
                >
                  <span className="bv-type-btn-name">{meta.shortLabel}</span>
                  <span className="bv-type-btn-count">{count.toLocaleString()}</span>
                </button>
              );
            })}
          </div>
          {redact && <span className="bv-type-bar-redact">Anonymous · redacted</span>}
        </div>

        <div className="bv-plate-stage" ref={stageRef}>
          <canvas
            ref={canvasRef}
            className={`bv-plate-canvas${hoveredEventId ? " has-hit" : ""}${loading ? " is-loading" : ""}`}
            role="img"
            aria-label={PLATE_LABELS[plateMode].aria}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerLeave}
            onDoubleClick={onDoubleClick}
            onWheel={onWheel}
          />

          {/* Whisper-quiet top-right status when following an actor or refreshing in background */}
          {(mindTarget || (!loading && loadProgress.active)) && (
            <div className="bv-plate-note-tr">
              {mindTarget && (
                <button
                  type="button"
                  className="bv-plate-inline-btn"
                  onClick={() => setMindTarget(null)}
                  title="Clear actor focus"
                >
                  following {redact && redaction ? redaction.actorName(mindTarget.pubkey) : mindTarget.label} ×
                </button>
              )}
              {!loading && loadProgress.active && (
                <span className="bv-plate-loading">
                  <span className="corona-loading-dot" aria-hidden />
                  {loadProgress.doneCount}/{loadProgress.totalCount} slices ·{" "}
                  {loadProgress.messageCount.toLocaleString()} ev
                </span>
              )}
            </div>
          )}

          {/* Quiet inline Find sheet (only when Find is toggled) */}
          {findOpen && (
            <form className="bv-plate-find" onSubmit={(e) => void handleFindSubmit(e)}>
              <input
                type="text"
                className="bv-plate-find-input"
                placeholder="Paste buzz:// link or 64-hex event ID…"
                value={findInput}
                onChange={(e) => {
                  setFindInput(e.target.value);
                  setFindError(null);
                }}
                autoFocus
              />
              <button type="submit" className="bv-plate-inline-btn">
                Trace
              </button>
              <button type="button" className="bv-plate-inline-btn" onClick={() => setFindOpen(false)}>
                ×
              </button>
              {findError && <span className="bv-plate-find-err">{findError}</span>}
            </form>
          )}

          {/* Pure loading step: crisp 24-hour slice progress bar with zero intermediate canvas thrash */}
          {loading && (
            <div className="bv-plate-loader" role="status" aria-live="polite">
              <div className="bv-plate-loader-title">
                <span className="corona-loading-dot" aria-hidden />
                <span>
                  {loadProgress.source === "cache" ? `Restoring ${dayLabel.full}…` : `Observing ${dayLabel.full}…`}
                </span>
              </div>
              {loadProgress.slices.length > 0 && (
                <div className="bv-plate-loader-slices" aria-label="24-hour slice progress">
                  {loadProgress.slices.map((sl) => (
                    <div key={sl.label} className={`bv-plate-slice is-${sl.state}`} title={`${sl.label}: ${sl.count} ev`}>
                      <span className="bv-plate-slice-bar" />
                      <span className="bv-plate-slice-lbl">{sl.shortLabel || "\u00A0"}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="bv-plate-loader-meta">
                {loadProgress.source === "cache"
                  ? "Reading local day cache"
                  : `${loadProgress.doneCount}/${Math.max(1, loadProgress.totalCount)} slices · ${loadProgress.messageCount.toLocaleString()} ev · ${loadProgress.source === "firehose" ? "Relay stream" : "Relay HTTP"}`}
              </div>
            </div>
          )}
          {!loading && loadError && graph.totalEvents === 0 && (
            <div className="bv-plate-empty" role="alert">
              {loadError}
            </div>
          )}
          {!loading && !loadError && graph.totalEvents === 0 && (
            <div className="bv-plate-empty">
              {isToday ? "No events observed yet today." : `No events recorded on ${dayLabel.full}.`}
            </div>
          )}

          {/* Public-safe hover readout (protocol + shape only, zero raw prose) */}
          {!loading && !hasPinnedReader && hoveredPathway && hoveredStep && hoverCtx && hoverShape && (
            <section className="bv-plate-caption hover-preview" aria-label="Hovered trace readout">
              <div className="bv-plate-cap-row">
                <span className="bv-plate-cap-step">
                  {hoveredPathway.steps.length > 1 ? `${hoveredStep.index}/${hoveredPathway.steps.length}` : "1"}
                </span>
                <span className="bv-plate-cap-clock">{formatClock(hoveredStep.event.tsMs)}</span>
                <span className="bv-plate-cap-ch">
                  #{redact && redaction ? redaction.channelName(hoveredStep.event.channelId) : hoveredStep.channelName} (
                  {hoverCtx.channelDayMsgs.toLocaleString()})
                </span>
                <span className={`bv-plate-cap-who${hoveredStep.event.isAgent ? " agent" : ""}`}>
                  {redact && redaction
                    ? redaction.actorName(hoveredStep.event.pubkey, hoveredStep.event.isAgent)
                    : hoveredStep.actorName}
                </span>
                <span className={`bv-plate-cap-rel${hoveredStep.relation === "cited" ? " cite" : ""}`}>
                  {hoveredPathway.steps.length > 1
                    ? `${hoveredStep.relationLabel}${hoveredStep.deltaMs !== null ? ` · +${formatDuration(hoveredStep.deltaMs)}` : ""}`
                    : "standalone"}
                </span>
                <span className="bv-plate-cap-meta">
                  kind:{hoveredStep.event.event.kind} ·{" "}
                  {redact && redaction ? redaction.eventId(hoveredStep.event.id) : hoveredStep.event.id.slice(0, 6)} ·{" "}
                  {hoverShape.summary}
                </span>
                <span className="bv-plate-cap-hint">click to inspect linkage</span>
              </div>
            </section>
          )}
        </div>

        {/* Non-overlapping bottom colophon sits in flex flow below the canvas so it never covers Dial/Cascade */}
        <footer className="bv-plate-colophon" aria-label="Plate summary and reading guide">
          <span className="bv-plate-col-stat">
            <strong>{windowTag}</strong> · {graph.totalEvents.toLocaleString()} ev · {graph.activeChannelCount} ch ·{" "}
            {graph.cascadeCount.toLocaleString()} chains
          </span>
          <span className="bv-plate-col-key">
            {plateMode === "dial" ? (
              <>
                <span className="bv-plate-key-h">↗ human</span>
                <span className="bv-plate-key-a">↙ agent</span>
                <span className="bv-plate-key-c">— citation</span>
                <span className="bv-plate-key-rings">rings: inner quiet → outer busiest</span>
              </>
            ) : plateMode === "cascade" ? (
              <>
                <span className="bv-plate-key-h">↑ human</span>
                <span className="bv-plate-key-a">↓ agent</span>
                <span className="bv-plate-key-c">— citation</span>
                <span className="bv-plate-key-rings">y-axis: reply depth from origin</span>
              </>
            ) : (
              <>
                <span className="bv-plate-key-h">↑ human</span>
                <span className="bv-plate-key-a">↓ agent</span>
                <span className="bv-plate-key-c">— citation</span>
              </>
            )}
          </span>
          <span className="bv-plate-col-hint">
            {hasPinnedReader
              ? "click any bead or row to sync · Esc closes sheet"
              : plateMode === "dial"
                ? "scroll ↕ zoom · ↔ pan · click inspect · [ ] days"
                : "scroll ↕ zoom · ↔ pan · drag brush · [ ] days"}
          </span>
        </footer>
      </div>

      {/* Sparse, public-safe Nostr Linkage Sheet beside the 24-hour plate whenever a trace is pinned */}
      {hasPinnedReader && pinnedPathway && focusedStep && (
        <TraceReader
          graph={graph}
          pathway={pinnedPathway}
          focusedEventId={focusedStep.event.id}
          hoveredEventId={readerHoverEventId}
          mindFocus={mindFocus}
          isZoomed={Boolean(customWindow)}
          redact={redact}
          redaction={redaction}
          channelMetaFallback={channelMetaFallbackRef.current}
          onSelectEvent={(eventId) => setActiveStepEventId(eventId)}
          onHoverEvent={(eventId) => setReaderHoverEventId(eventId)}
          onStepDelta={(delta) => stepPinned(delta)}
          onFollowActor={(pk) => {
            const label = resolveActorName(pk);
            setLens("relay");
            setMindTarget((cur) =>
              cur && cur.pubkey === pk ? null : { pubkey: pk, label, includeFleet: true },
            );
          }}
          onZoomToTrace={toggleZoomToTrace}
          onJumpToEvent={
            navSupported
              ? (chId, evId) => {
                  const st = pinnedPathway.steps.find((s) => s.event.id === evId);
                  void navigateToConversation(chId, {
                    messageId: evId,
                    threadRootId: st?.event.threadId,
                  });
                }
              : undefined
          }
          onClose={clearPin}
        />
      )}
    </div>
  );
}
