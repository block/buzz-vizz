// Buzz Vizz Stream: continuous fanfold stream printout of live Nostr events.
// Pure consumer of RelayObserver — zero direct relay plumbing.
//
// Seventeen Nostr event-kind columns across five platen areas:
//   CHAT     : 9 (Message), 1111 (Reply), 7 (Reaction), 5 (Delete), 1 (Note), 30023 (Shared Note)
//   LIVE     : 20002 (Typing & Bursts), 20001 (Presence & Agent Presence), 30315 (Status)
//   CHANNELS : 0 (Profiles & Lists), 39000 (Channel State), 9000 (Membership & Mod)
//   APP      : 400xx (Canvas, Pins & Files), 450xx (Forum, Artifacts & Git), 43–48k (Huddles, Jobs & Flows)
//   PRIVATE  : WRAP (Gift Wrap & Encrypted), PRIV (Private & Other Relay)
// Archival carbon / silver-ivory ink marks on continuous fanfold telemetry paper:
//   Humans = round / circular / capsule marks
//   Agents = sharp rectangular / square / diamond marks
import { React } from "./react";
import { subscribeHostTheme } from "./host-theme";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import type { FirehoseState, FirehoseStatus, NostrEvent } from "./relay-bridge";
import { observeElementVisibility } from "./visibility";
import type { VizComponentProps } from "./gallery";
import {
  columnIndexForKind,
  compactAuthorTag,
  extractReferencedEventIds,
  hash01,
  kindLabel,
  NOSTR_COLUMNS,
  pickHonestColumnSpread,
  primaryReplyTargetId,
  readStreamPalette,
  resolveStreamEventTimeMs,
  tagValue,
  TOTAL_COLUMNS,
  type ColumnTally,
  type StreamPalette,
  type StreamPunch,
} from "./art-stream-types";
import {
  CARD_HEAD_H,
  computeCardLayout,
  renderStreamPrintout,
  type ColPulse,
} from "./art-stream-renderers";

/** High ceiling so minutes of live relay traffic stay buffered while paused or time-shifted. */
const MAX_PUNCHES = 15000;
const CARD_SPEED_PX_PER_SEC = 46;
const POISED_TONGUE_PX = 22;
/** Print new events behind the top header bar so marks glide smoothly into view. */
const SPAWN_Y = CARD_HEAD_H - 10;
/** Small jitter buffer behind wall clock so normal relay latency (~30-650ms) glides out from behind the platen without clamping or pop-in. */
const LIVE_LAG_MS = 500;
/** Ignore stale/replayed durable events older than this when arriving on the live subscription. */
const MAX_LIVE_STALE_MS = 2500;
/** Minimum ms ahead of the visible platen lip so marks always print behind the bar and glide out smoothly. */
const PRINT_HEAD_GUARD_MS = 65;
/** Show the "Jump to live" button once playback falls behind live by at least this many seconds. */
const JUMP_TO_LIVE_THRESHOLD_SEC = 4;
/** Time offset (ms) between SPAWN_Y and the visible bottom edge of CARD_HEAD_H so fold timestamps match marks exactly. */
const HEAD_EDGE_OFFSET_MS = ((CARD_HEAD_H - SPAWN_Y) / CARD_SPEED_PX_PER_SEC) * 1000;
/** Keep offscreen history below the viewport so users can scroll down while paused. */
const BUFFER_BELOW_H = 2200;
const TAPE_CAP_BELOW_H = 2800;
/** Hold the paper poised while the direct firehose is starting up so we don't roll out a sparse ramp-up. */
const FIREHOSE_WARMING_STATUSES = new Set<FirehoseStatus>([
  "starting",
  "connecting",
  "authenticating",
  "pairing",
]);
/** Settle window measured after the firehose reaches full-density flow (presence + >=25 live events) so initial EOSE floods drain completely before printing starts. */
const FIREHOSE_EOSE_SETTLE_MS = 1200;
/** If a quiet relay delivers events without reaching full presence density, release the hold after this grace period from firstEventAt. */
const FIREHOSE_READY_WAIT_MAX_MS = 4500;
/** Safety fallback so Stream never stays poised indefinitely if the relay is completely quiet or stalled. */
const FIREHOSE_HOLD_MAX_MS = 12_000;

function describeStreamWaitStatus(fh: FirehoseState, nowMs: number): string {
  if (fh.status === "pairing") return "Waiting on direct stream pairing…";
  if (fh.status === "authenticating") return "Waiting on relay authentication…";
  if (fh.status === "starting" || fh.status === "connecting") return "Waiting on relay connection…";
  if (fh.status === "live") {
    if (fh.readyAt === null) {
      if (fh.firstEventAt !== null) return "Waiting on live presence & typing flow…";
      if (fh.channels > 0) {
        return `Waiting on ${fh.channels.toLocaleString()} channel subscriptions…`;
      }
      return "Waiting on channel directory…";
    }
    if (fh.readyAt + FIREHOSE_EOSE_SETTLE_MS > nowMs) {
      return "Settling live observations before feed…";
    }
  }
  return "Waiting on live observations…";
}

function formatBehind(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${String(rem).padStart(2, "0")}s`;
}

function hitTestPunch(
  punches: readonly StreamPunch[],
  x: number,
  y: number,
  panY: number,
  effTapeBottomY: number,
): StreamPunch | null {
  if (y <= CARD_HEAD_H || y > effTapeBottomY) return null;
  let best: StreamPunch | null = null;
  let bestDist = 22;
  for (let i = punches.length - 1; i >= 0; i--) {
    const p = punches[i];
    const py = p.y + panY;
    if (py < CARD_HEAD_H - 6 || py > effTapeBottomY + 10) continue;
    const isMsg = p.event.kind === 9 || p.event.kind === 1111;
    const maxR = isMsg ? 22 : 14;
    const dist = Math.hypot(p.x - x, py - y);
    const weighted = isMsg ? dist * 0.72 : dist;
    if (dist < maxR && weighted < bestDist) {
      bestDist = weighted;
      best = p;
    }
  }
  return best;
}

function makeColPulses(): ColPulse[] {
  const arr: ColPulse[] = [];
  for (let i = 0; i < TOTAL_COLUMNS; i++) arr.push({ intensity: 0, isAgent: false });
  return arr;
}

function makeColTallies(): ColumnTally[] {
  const arr: ColumnTally[] = [];
  for (let i = 0; i < TOTAL_COLUMNS; i++) arr.push({ total: 0, humans: 0, agents: 0 });
  return arr;
}

export function StreamVignette({ observer, compact = false, publicMode = false, onControls }: VizComponentProps) {
  const initFh = observer.getState().firehose;
  const initWaitingForFirehose =
    FIREHOSE_WARMING_STATUSES.has(initFh.status) ||
    (initFh.status === "live" && initFh.readyAt === null);
  const initSettleUntil =
    initFh.status === "live" && initFh.readyAt !== null
      ? initFh.readyAt + FIREHOSE_EOSE_SETTLE_MS
      : 0;
  const [paused, setPaused] = React.useState(false);
  const [feedStarted, setFeedStarted] = React.useState(false);
  const [waitStatus, setWaitStatus] = React.useState(() => describeStreamWaitStatus(initFh, Date.now()));
  const [behindSec, setBehindSec] = React.useState(0);
  const [stats, setStats] = React.useState({ perSec: 0, active: 0, humans: 0, agents: 0 });
  const [hovered, setHovered] = React.useState<StreamPunch | null>(null);
  const [selected, setSelected] = React.useState<StreamPunch | null>(null);
  const [hoveredHeader, setHoveredHeader] = React.useState<{
    colIndex: number;
    anchorX: number;
    tally: ColumnTally;
  } | null>(null);

  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const hostRef = React.useRef<HTMLDivElement>(null);
  const paletteRef = React.useRef<StreamPalette>(readStreamPalette());
  const requestFrameRef = React.useRef<() => void>(() => {});
  const punchesRef = React.useRef<StreamPunch[]>([]);
  const colPulsesRef = React.useRef<ColPulse[]>(makeColPulses());
  const colTalliesRef = React.useRef<ColumnTally[]>(makeColTallies());

  // Paper feed starts poised at the top platen and rolls out once full live data is flowing.
  // Vertical position of every printed mark, fold crease, and watermark is derived strictly from paperClockMs.
  const feedStartedRef = React.useRef(false);
  const firehoseWarmingRef = React.useRef(initWaitingForFirehose);
  const holdStartedAtRef = React.useRef<number | null>(
    initWaitingForFirehose || initSettleUntil > Date.now() ? Date.now() : null,
  );
  const firehoseSettleUntilRef = React.useRef(initSettleUntil);
  const originClockMsRef = React.useRef<number | null>(null);
  const paperClockMsRef = React.useRef<number | null>(null);
  /** True once user pauses, so Resume continues at 1x through all events collected during the pause (DVR mode). */
  const delayedPlaybackRef = React.useRef(false);
  const behindSecRef = React.useRef(0);
  const scrollPxRef = React.useRef(0);
  const tapeBottomYRef = React.useRef(CARD_HEAD_H + POISED_TONGUE_PX);
  /** Manual vertical pan offset while paused (0 = live top, negative = scrolled down to inspect lower events). */
  const panYRef = React.useRef(0);
  const speedMultRef = React.useRef(1);
  const uidRef = React.useRef(0);

  const pausedRef = React.useRef(paused);
  pausedRef.current = paused;
  const compactRef = React.useRef(compact);
  compactRef.current = compact;
  const autoPausedBySelectRef = React.useRef(false);

  const pointerRef = React.useRef<{ x: number; y: number } | null>(null);
  const hoveredUidRef = React.useRef<number | null>(null);
  const selectedUidRef = React.useRef<number | null>(null);
  const hoveredHeaderColRef = React.useRef<number | null>(null);
  const recentTimestampsRef = React.useRef<number[]>([]);
  const sizeRef = React.useRef({ w: 800, h: 640 });

  const makePunch = React.useCallback(
    (event: NostrEvent, tsMs: number, paperClockMs: number): StreamPunch => {
      const prof = observer.getProfileSummary(event.pubkey);
      const authOwner = tagValue(event, "auth");
      const channelId = tagValue(event, "h");
      const replyToId = primaryReplyTargetId(event);
      const refEventIds = extractReferencedEventIds(event);
      const isAgent = Boolean(prof.isAgent || authOwner);
      const hasOwner = Boolean(prof.owner || authOwner);

      const colIndex = columnIndexForKind(event.kind);
      const laneKey = channelId || event.pubkey;
      const bytes =
        typeof event.contentLength === "number" ? event.contentLength : (event.content ?? "").length;
      const isMsg = event.kind === 9 || event.kind === 1111;
      const slotH = isMsg ? Math.max(10, Math.min(18, 10 + Math.sqrt(bytes) * 0.42)) : 6;

      const { w, h } = sizeRef.current;
      const layout = computeCardLayout(w, h, compactRef.current);
      const col = layout.columns[colIndex];
      const spread = pickHonestColumnSpread(colIndex, col.w, hash01(laneKey), tsMs, punchesRef.current);
      const x = col.x + spread * col.w;
      const ageSec = (paperClockMs - tsMs) / 1000;
      const y = SPAWN_Y + ageSec * CARD_SPEED_PX_PER_SEC;

      return {
        uid: ++uidRef.current,
        event,
        colIndex,
        channelId,
        replyToId,
        refEventIds,
        isAgent,
        hasOwner,
        authorLabel: compactAuthorTag(prof.name, event.pubkey),
        spread,
        y,
        x,
        slotH,
        tsMs,
        age: Math.max(0, ageSec),
        sig: event.id.slice(0, 6),
        bytes,
      };
    },
    [observer],
  );

  // Track firehose startup so Stream holds ready at the platen until full-density live data is flowing
  // and initial EOSE bursts settle, while falling back immediately to Buzz's built-in reader if unpaired.
  React.useEffect(() => {
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const clearSettleTimer = () => {
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
    };

    const syncFirehoseGate = () => {
      clearSettleTimer();
      const fh = observer.getState().firehose;
      const now = Date.now();
      setWaitStatus(describeStreamWaitStatus(fh, now));

      if (FIREHOSE_WARMING_STATUSES.has(fh.status)) {
        firehoseWarmingRef.current = true;
        firehoseSettleUntilRef.current = 0;
        if (holdStartedAtRef.current === null) holdStartedAtRef.current = now;
        return;
      }
      if (fh.status === "live") {
        if (fh.readyAt === null) {
          // Wait until the direct firehose reaches full-density flow (presence kind 20001 seen + >= 25 live events)
          // so both channel typing and global presence roll out at full density together with no startup ramp-up or pile-up bar.
          firehoseWarmingRef.current = true;
          firehoseSettleUntilRef.current = 0;
          if (holdStartedAtRef.current === null) holdStartedAtRef.current = now;
          return;
        }
        firehoseWarmingRef.current = false;
        const settleUntil = fh.readyAt + FIREHOSE_EOSE_SETTLE_MS;
        firehoseSettleUntilRef.current = settleUntil;
        const remaining = settleUntil - now;
        if (remaining > 0) {
          settleTimer = setTimeout(() => {
            settleTimer = null;
            setWaitStatus(describeStreamWaitStatus(observer.getState().firehose, Date.now()));
          }, remaining + 20);
        }
        return;
      }
      firehoseWarmingRef.current = false;
      firehoseSettleUntilRef.current = 0;
      holdStartedAtRef.current = null;
    };

    syncFirehoseGate();
    const unsub = observer.subscribeState(syncFirehoseGate);
    return () => {
      clearSettleTimer();
      unsub();
    };
  }, [observer]);

  // Subscribe directly to live relay batches; keep collecting continuously even while paused
  // so resuming never leaves blank gaps on the fanfold paper.
  React.useEffect(() => {
    const seenIds = new Set<string>();

    const unsubscribe = observer.subscribeLive((events) => {
      if (events.length === 0) return;

      const wallMs = Date.now();

      // Hold poised while the firehose is warming up, subscribing (channel + global), or draining its initial EOSE flood
      if (!feedStartedRef.current) {
        const fh = observer.getState().firehose;
        const holdTimedOut =
          (holdStartedAtRef.current !== null && wallMs - holdStartedAtRef.current >= FIREHOSE_HOLD_MAX_MS) ||
          (fh.firstEventAt !== null &&
            fh.readyAt === null &&
            wallMs - fh.firstEventAt >= FIREHOSE_READY_WAIT_MAX_MS);
        if (!holdTimedOut) {
          if (firehoseWarmingRef.current) {
            for (let i = 0; i < events.length; i++) seenIds.add(events[i].id);
            return;
          }
          if (firehoseSettleUntilRef.current > wallMs) {
            for (let i = 0; i < events.length; i++) seenIds.add(events[i].id);
            return;
          }
        }
      }

      const liveTargetMs = wallMs - LIVE_LAG_MS;
      const liveHeadEdgeMs = liveTargetMs - HEAD_EDGE_OFFSET_MS;
      const pulses = colPulsesRef.current;
      const tallies = colTalliesRef.current;
      const newPubkeys: string[] = [];

      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (seenIds.has(ev.id)) continue;
        seenIds.add(ev.id);
        if (seenIds.size > 24000) seenIds.clear();

        const rawTsMs = resolveStreamEventTimeMs(ev, wallMs, wallMs);

        // Ignore stale / EOSE-replayed events so multi-second backlog bursts never crush onto a
        // single horizontal pile-up line at the print head.
        const isEphemeral =
          ev.kind === 20001 || ev.kind === 20002 || ev.kind === 20003 || ev.kind === 30315;
        if (liveTargetMs - rawTsMs > MAX_LIVE_STALE_MS) continue;

        const currentHeadEdgeMs = feedStartedRef.current
          ? (paperClockMsRef.current ?? liveTargetMs) - HEAD_EDGE_OFFSET_MS
          : liveHeadEdgeMs;
        const printFloorMs = currentHeadEdgeMs + PRINT_HEAD_GUARD_MS;

        // Hard anti-pile-up invariant: when live, drop any ephemeral event (presence/typing/status)
        // whose honest timestamp is already behind the print head instead of clamping it onto
        // `printFloorMs`, making horizontal pile-up bars mathematically impossible.
        if (isEphemeral && !pausedRef.current && !delayedPlaybackRef.current && rawTsMs < printFloorMs) {
          continue;
        }

        if (!feedStartedRef.current) {
          feedStartedRef.current = true;
          paperClockMsRef.current = liveTargetMs;
          originClockMsRef.current = liveTargetMs;
          setFeedStarted(true);
        }

        const clockMs = paperClockMsRef.current ?? liveTargetMs;
        // Physical print-head invariant: marks are always struck behind the top platen bar
        // (<= CARD_HEAD_H) and glide out smoothly, never teleporting onto already-scrolled paper.
        // For rare late durable events (< floorMs), spread across a 90ms behind-platen slot so
        // late durable bursts never stack onto one shared Y pixel either.
        const floorMs = clockMs - HEAD_EDGE_OFFSET_MS + PRINT_HEAD_GUARD_MS;
        const tsMs = rawTsMs >= floorMs ? rawTsMs : floorMs + hash01(ev.id) * 90;
        const punch = makePunch(ev, tsMs, clockMs);
        punchesRef.current.push(punch);
        recentTimestampsRef.current.push(wallMs);
        if (ev.kind === 9 || ev.kind === 1111 || ev.kind === 7 || ev.kind === 20002) {
          newPubkeys.push(ev.pubkey);
        }

        const tally = tallies[punch.colIndex];
        if (tally) {
          tally.total++;
          if (punch.isAgent) tally.agents++;
          else tally.humans++;
        }

        // Only pulse the top punch head immediately for events arriving at/behind the live head while running
        // (buffered future events pulse right as they cross the punch head during playback).
        if (!pausedRef.current && tsMs <= clockMs && clockMs - tsMs < 1500) {
          const pin = pulses[punch.colIndex];
          if (pin) {
            pin.intensity = ev.kind === 9 || ev.kind === 1111 ? 1.0 : Math.max(pin.intensity, 0.62);
            pin.isAgent = punch.isAgent;
          }
        }
      }

      if (newPubkeys.length > 0) observer.ensureProfiles(newPubkeys);

      if (punchesRef.current.length > MAX_PUNCHES) {
        const selUid = selectedUidRef.current;
        let excess = punchesRef.current.length - MAX_PUNCHES;
        let writeIdx = 0;
        for (let i = 0; i < punchesRef.current.length; i++) {
          const p = punchesRef.current[i];
          if (excess > 0 && p.uid !== selUid) {
            excess--;
            continue;
          }
          punchesRef.current[writeIdx++] = p;
        }
        punchesRef.current.length = writeIdx;
      }
    });

    return unsubscribe;
  }, [observer, makePunch]);

  // Cache theme palette on mount & host theme changes (avoids getComputedStyle() in the 60fps rAF loop)
  React.useEffect(() => {
    const sync = () => {
      paletteRef.current = readStreamPalette(hostRef.current);
      requestFrameRef.current();
    };
    sync();
    return subscribeHostTheme(sync, hostRef.current);
  }, []);

  // Refresh author metadata when profiles resolve asynchronously
  React.useEffect(() => {
    return observer.subscribeProfiles(() => {
      const punches = punchesRef.current;
      for (let i = 0; i < punches.length; i++) {
        const p = punches[i];
        const prof = observer.getProfileSummary(p.event.pubkey);
        if (prof.name) p.authorLabel = compactAuthorTag(prof.name, p.event.pubkey);
        if (prof.isAgent) p.isAgent = true;
        if (prof.owner) p.hasOwner = true;
      }
      requestFrameRef.current();
    });
  }, [observer]);

  // Canvas resize observer — ignore collapsed transient 0px measurements so widths never poison layout
  React.useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const resize = () => {
      const rect = host.getBoundingClientRect();
      if (rect.width >= 100 && rect.height >= 100) {
        sizeRef.current = { w: Math.floor(rect.width), h: Math.floor(rect.height) };
      }
      const { w, h } = sizeRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      requestFrameRef.current();
    };
    resize();
    let resizeRaf = 0;
    const scheduleResize = () => {
      if (typeof requestAnimationFrame !== "function") {
        resize();
        return;
      }
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        resize();
      });
    };
    const ro = new ResizeObserver(scheduleResize);
    ro.observe(host);
    return () => {
      if (resizeRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(resizeRaf);
      ro.disconnect();
    };
  }, []);

  // Main continuous printout feed loop (strictly timestamp-driven so stalls or hover never compress spacing).
  // Automatically suspends rAF when hidden (including keepMounted collapsed panels) or settled while paused.
  React.useEffect(() => {
    let raf = 0;
    let pausedTimer: ReturnType<typeof setInterval> | null = null;
    let visible = typeof document === "undefined" ? true : !document.hidden;
    let lastTs = performance.now();
    let lastStatsMs = 0;

    const stopPausedTimer = () => {
      if (pausedTimer !== null) {
        clearInterval(pausedTimer);
        pausedTimer = null;
      }
    };

    const syncPausedMetrics = () => {
      if (!visible) return;
      const wallMs = Date.now();
      const liveTargetMs = wallMs - LIVE_LAG_MS;
      const paperClockMs = paperClockMsRef.current ?? liveTargetMs;
      const cutoff = wallMs - 5000;
      const ts = recentTimestampsRef.current;
      while (ts.length > 0 && ts[0] < cutoff) ts.shift();
      const nextBehindSec = feedStartedRef.current
        ? Math.max(0, Math.floor((liveTargetMs - paperClockMs) / 1000))
        : 0;
      if (nextBehindSec !== behindSecRef.current) {
        behindSecRef.current = nextBehindSec;
        setBehindSec(nextBehindSec);
      }
    };

    const ensurePausedTimer = () => {
      if (pausedTimer === null && visible && pausedRef.current) {
        pausedTimer = setInterval(syncPausedMetrics, 500);
      }
    };

    const scheduleFrame = () => {
      if (!visible || raf) return;
      lastTs = performance.now();
      raf = requestAnimationFrame(frame);
    };

    requestFrameRef.current = () => {
      if (!pausedRef.current) {
        stopPausedTimer();
      } else {
        ensurePausedTimer();
      }
      scheduleFrame();
    };

    const frame = (now: number) => {
      raf = 0;
      if (!visible) return;
      const rawDt = Math.min(0.1, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) {
        if (!pausedRef.current) raf = requestAnimationFrame(frame);
        return;
      }

      const { w, h } = sizeRef.current;
      // Resync backing store whenever the window moves between Retina (2x) and non-Retina (1x) displays
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.floor(w * dpr);
      const targetH = Math.floor(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      const wallMs = Date.now();
      const liveTargetMs = wallMs - LIVE_LAG_MS;
      const isPaused = pausedRef.current;
      const pal = paletteRef.current;
      const layout = computeCardLayout(w, h, compactRef.current);

      // Card stays poised until first live event arrives, then advances strictly on real time
      const prevPaperClockMs = paperClockMsRef.current;
      if (feedStartedRef.current) {
        if (paperClockMsRef.current === null) paperClockMsRef.current = liveTargetMs;
        if (originClockMsRef.current === null) originClockMsRef.current = paperClockMsRef.current;

        if (!isPaused) {
          const isHoveringPunch = hoveredUidRef.current != null;
          const targetMult = isHoveringPunch ? 0.18 : 1;
          speedMultRef.current += (targetMult - speedMultRef.current) * Math.min(1, rawDt * 12);

          if (isHoveringPunch) {
            // Gently steady the tape while inspecting a punch without ever distorting inter-event spacing
            paperClockMsRef.current = Math.min(
              liveTargetMs,
              paperClockMsRef.current + rawDt * 1000 * speedMultRef.current,
            );
          } else if (delayedPlaybackRef.current) {
            // After a pause, play back continuously at 1x through all collected events with zero gaps
            paperClockMsRef.current = Math.min(
              liveTargetMs,
              paperClockMsRef.current + rawDt * 1000,
            );
            if (liveTargetMs - paperClockMsRef.current <= 45) {
              paperClockMsRef.current = liveTargetMs;
              delayedPlaybackRef.current = false;
            }
          } else {
            const lagMs = liveTargetMs - paperClockMsRef.current;
            if (Math.abs(lagMs) <= 45) {
              paperClockMsRef.current = liveTargetMs;
            } else {
              const catchup = lagMs * Math.min(1, rawDt * 5.2);
              paperClockMsRef.current += Math.max(rawDt * 1000, catchup);
              if (paperClockMsRef.current > liveTargetMs) paperClockMsRef.current = liveTargetMs;
            }
          }
        } else {
          speedMultRef.current = 0;
        }

        const clockMs = paperClockMsRef.current;
        const originMs = originClockMsRef.current;
        scrollPxRef.current = Math.max(0, ((clockMs - originMs) / 1000) * CARD_SPEED_PX_PER_SEC);
        tapeBottomYRef.current = Math.min(
          h + TAPE_CAP_BELOW_H,
          CARD_HEAD_H + POISED_TONGUE_PX + scrollPxRef.current,
        );
      }

      // Smoothly glide manual scroll offset back to the live punch head on resume
      if (!isPaused && panYRef.current !== 0) {
        panYRef.current *= Math.max(0, 1 - rawDt * 14);
        if (Math.abs(panYRef.current) < 0.5) panYRef.current = 0;
      }

      // Decay top punch-head actuator pins
      const pulses = colPulsesRef.current;
      for (let i = 0; i < pulses.length; i++) {
        if (pulses[i].intensity > 0.005) {
          pulses[i].intensity = Math.max(0, pulses[i].intensity - rawDt * 3.8);
        }
      }

      const paperClockMs = paperClockMsRef.current ?? liveTargetMs;
      const headEdgeClockMs = paperClockMs - HEAD_EDGE_OFFSET_MS;
      const panY = panYRef.current;
      const effTapeBottomY = tapeBottomYRef.current + panY;
      const pulseWindowActive =
        !isPaused &&
        prevPaperClockMs !== null &&
        paperClockMs > prevPaperClockMs &&
        paperClockMs - prevPaperClockMs <= 1000;

      // Position every punch strictly from its true relay timestamp against paperClockMs
      const punches = punchesRef.current;
      for (let i = punches.length - 1; i >= 0; i--) {
        const p = punches[i];
        const col = layout.columns[p.colIndex];
        p.x = col.x + p.spread * col.w;
        const ageSec = (paperClockMs - p.tsMs) / 1000;
        p.age = Math.max(0, ageSec);
        p.y = SPAWN_Y + ageSec * CARD_SPEED_PX_PER_SEC;

        if (pulseWindowActive && p.tsMs > prevPaperClockMs && p.tsMs <= paperClockMs) {
          const pin = pulses[p.colIndex];
          if (pin) {
            const isMsg = p.event.kind === 9 || p.event.kind === 1111;
            pin.intensity = isMsg ? 1.0 : Math.max(pin.intensity, 0.62);
            pin.isAgent = p.isAgent;
          }
        }

        if (!isPaused && p.y > h + BUFFER_BELOW_H) {
          punches.splice(i, 1);
        }
      }

      // Pointer hit-testing: top print-head column hover vs event mark hover
      const ptr = pointerRef.current;
      let nextHeaderCol: number | null = null;
      let headerAnchorX = 0;
      let hit: StreamPunch | null = null;

      if (ptr && ptr.y >= 0 && ptr.y <= CARD_HEAD_H) {
        for (let i = 0; i < layout.columns.length; i++) {
          const c = layout.columns[i];
          if (ptr.x >= c.x && ptr.x <= c.x + c.w) {
            nextHeaderCol = i;
            headerAnchorX = c.x + c.w * 0.5;
            break;
          }
        }
      } else if (ptr) {
        hit = hitTestPunch(punches, ptr.x, ptr.y, panY, effTapeBottomY);
      }

      if (nextHeaderCol !== hoveredHeaderColRef.current) {
        hoveredHeaderColRef.current = nextHeaderCol;
        if (nextHeaderCol == null) {
          setHoveredHeader(null);
        } else {
          const t = colTalliesRef.current[nextHeaderCol];
          setHoveredHeader({
            colIndex: nextHeaderCol,
            anchorX: headerAnchorX,
            tally: { total: t.total, humans: t.humans, agents: t.agents },
          });
        }
      }

      const nextUid = hit ? hit.uid : null;
      if (nextUid !== hoveredUidRef.current) {
        hoveredUidRef.current = nextUid;
        setHovered(hit);
      }

      renderStreamPrintout({
        ctx,
        layout,
        palette: pal,
        punches,
        scrollPx: scrollPxRef.current,
        tapeBottomY: tapeBottomYRef.current,
        panY,
        baseNowMs: headEdgeClockMs,
        speedPxPerSec: CARD_SPEED_PX_PER_SEC,
        colPulses: pulses,
        hoveredUid: hoveredUidRef.current,
        selectedUid: selectedUidRef.current,
        hoveredHeaderCol: hoveredHeaderColRef.current,
      });

      // Quiet throttled HUD metrics (counting currently visible punches) + hovered header tally
      if (now - lastStatsMs > 250) {
        lastStatsMs = now;
        const cutoff = wallMs - 5000;
        const ts = recentTimestampsRef.current;
        while (ts.length > 0 && ts[0] < cutoff) ts.shift();
        let humans = 0;
        let agents = 0;
        for (let i = 0; i < punches.length; i++) {
          const py = punches[i].y + panY;
          if (py < SPAWN_Y - 30 || py > h) continue;
          if (punches[i].isAgent) agents++;
          else humans++;
        }
        const nextPerSec = Math.round((ts.length / 5) * 10) / 10;
        const nextActive = humans + agents;
        setStats((prev) =>
          prev.perSec === nextPerSec &&
          prev.active === nextActive &&
          prev.humans === humans &&
          prev.agents === agents
            ? prev
            : {
                perSec: nextPerSec,
                active: nextActive,
                humans,
                agents,
              },
        );

        const nextBehindSec = feedStartedRef.current
          ? Math.max(0, Math.floor((liveTargetMs - paperClockMs) / 1000))
          : 0;
        if (nextBehindSec !== behindSecRef.current) {
          behindSecRef.current = nextBehindSec;
          setBehindSec(nextBehindSec);
        }

        const hc = hoveredHeaderColRef.current;
        if (hc != null) {
          const t = colTalliesRef.current[hc];
          const col = layout.columns[hc];
          const anchorX = col.x + col.w * 0.5;
          setHoveredHeader((prev) =>
            prev &&
            prev.colIndex === hc &&
            prev.anchorX === anchorX &&
            prev.tally.total === t.total &&
            prev.tally.humans === t.humans &&
            prev.tally.agents === t.agents
              ? prev
              : {
                  colIndex: hc,
                  anchorX,
                  tally: { total: t.total, humans: t.humans, agents: t.agents },
                },
          );
        }
      }

      if (visible) {
        if (isPaused) {
          ensurePausedTimer();
        } else {
          stopPausedTimer();
          raf = requestAnimationFrame(frame);
        }
      }
    };

    const offVis = observeElementVisibility(hostRef.current, (nextVisible) => {
      visible = nextVisible;
      if (!visible) {
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
        stopPausedTimer();
      } else {
        if (pausedRef.current) {
          ensurePausedTimer();
          scheduleFrame();
        } else {
          stopPausedTimer();
          scheduleFrame();
        }
      }
    });

    if (visible) {
      raf = requestAnimationFrame(frame);
    }
    return () => {
      offVis();
      stopPausedTimer();
      if (raf) cancelAnimationFrame(raf);
      requestFrameRef.current = () => {};
    };
  }, [observer]);

  const adjustPanY = React.useCallback((deltaY: number) => {
    const { h } = sizeRef.current;
    const punches = punchesRef.current;
    let deepestY = CARD_HEAD_H;
    for (let i = 0; i < punches.length; i++) {
      if (punches[i].y > deepestY) deepestY = punches[i].y;
    }
    const clearance = Math.min(320, Math.max(180, Math.round(h * 0.48)));
    const targetBottomY = Math.max(CARD_HEAD_H + 36, h - clearance);
    const minPanY = Math.min(0, targetBottomY - deepestY);
    panYRef.current = Math.max(minPanY, Math.min(0, panYRef.current - deltaY));
    requestFrameRef.current();
  }, []);

  // Scroll the printout freely with wheel/trackpad while paused so marks/connections behind the detail card can be lifted into view
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      if (!pausedRef.current || e.ctrlKey) return;
      if (Math.abs(e.deltaY) < 0.01) return;
      e.preventDefault();
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 24;
      else if (e.deltaMode === 2) dy *= sizeRef.current.h * 0.85;
      adjustPanY(dy);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [adjustPanY]);

  const dismissSelection = React.useCallback((shouldResume: boolean) => {
    selectedUidRef.current = null;
    setSelected(null);
    if (shouldResume && autoPausedBySelectRef.current) {
      autoPausedBySelectRef.current = false;
      pausedRef.current = false;
      setPaused(false);
    } else if (!shouldResume) {
      autoPausedBySelectRef.current = false;
    }
    requestFrameRef.current();
  }, []);

  const togglePause = React.useCallback(() => {
    if (pausedRef.current) {
      autoPausedBySelectRef.current = false;
      selectedUidRef.current = null;
      setSelected(null);
      pausedRef.current = false;
      setPaused(false);
    } else {
      autoPausedBySelectRef.current = false;
      delayedPlaybackRef.current = true;
      pausedRef.current = true;
      setPaused(true);
    }
    requestFrameRef.current();
  }, []);

  const jumpToLive = React.useCallback(() => {
    const liveTargetMs = Date.now() - LIVE_LAG_MS;
    autoPausedBySelectRef.current = false;
    selectedUidRef.current = null;
    setSelected(null);
    delayedPlaybackRef.current = false;
    pausedRef.current = false;
    setPaused(false);
    panYRef.current = 0;
    paperClockMsRef.current = liveTargetMs;
    if (originClockMsRef.current === null) {
      originClockMsRef.current = liveTargetMs;
    }
    behindSecRef.current = 0;
    setBehindSec(0);
    requestFrameRef.current();
  }, []);

  // Keyboard shortcuts: Space toggles pause; Esc closes & resumes; arrows / PageUp / PageDown scroll while paused
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isEventInPluginScope(e, hostRef.current)) return;
      const target = e.target as HTMLElement | null;
      const inEditable = isEditableTarget(target);
      if (e.key === "Escape" && selected) {
        dismissSelection(true);
        return;
      }
      if (e.code === "Space" && !inEditable && target?.tagName !== "BUTTON" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        togglePause();
        return;
      }
      if (!pausedRef.current || inEditable) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        adjustPanY(48);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        adjustPanY(-48);
      } else if (e.key === "PageDown") {
        e.preventDefault();
        adjustPanY(sizeRef.current.h * 0.55);
      } else if (e.key === "PageUp") {
        e.preventDefault();
        adjustPanY(-sizeRef.current.h * 0.55);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, dismissSelection, adjustPanY, togglePause]);

  // Stream runs full-bleed with no top sub-navigation bar
  React.useEffect(() => {
    onControls(null);
    return () => onControls(null);
  }, [onControls]);

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    pointerRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    if (pausedRef.current) requestFrameRef.current();
  };

  const onPointerLeave = () => {
    pointerRef.current = null;
    if (hoveredUidRef.current !== null) {
      hoveredUidRef.current = null;
      setHovered(null);
    }
    if (hoveredHeaderColRef.current !== null) {
      hoveredHeaderColRef.current = null;
      setHoveredHeader(null);
    }
    if (pausedRef.current) requestFrameRef.current();
  };

  const onClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    // Hit-test directly at click coordinates with current pan offset so clicks match scrolled positions
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const panY = panYRef.current;
    const target = hitTestPunch(
      punchesRef.current,
      cx,
      cy,
      panY,
      tapeBottomYRef.current + panY,
    );

    if (!target) {
      if (selectedUidRef.current !== null) dismissSelection(true);
      return;
    }

    // Clicking the already-pinned punch toggles it off and resumes
    if (selectedUidRef.current === target.uid) {
      dismissSelection(true);
      return;
    }

    // Pin this event and pause the stream so the user can read its full details and scroll the card
    if (!pausedRef.current) {
      autoPausedBySelectRef.current = true;
      delayedPlaybackRef.current = true;
      pausedRef.current = true;
      setPaused(true);
    }
    selectedUidRef.current = target.uid;
    setSelected(target);
    observer.ensureProfiles([target.event.pubkey]);
    requestFrameRef.current();
  };

  const inspected = selected ?? hovered;
  const isPinned = selected !== null;
  const inspectedProfile = inspected ? observer.getProfileSummary(inspected.event.pubkey) : null;
  const inspectedOwner =
    inspectedProfile?.owner ? observer.getProfileSummary(inspectedProfile.owner) : null;
  const inspectedChannel = inspected?.channelId
    ? observer.getChannelName(inspected.channelId)
    : undefined;
  const inspectedTimeMs = inspected
    ? inspected.event.kind === 1059 &&
      inspected.event.created_at &&
      Math.abs(inspected.event.created_at * 1000 - inspected.tsMs) > 60_000
      ? inspected.tsMs
      : inspected.event.created_at
        ? inspected.event.created_at * 1000
        : inspected.tsMs
    : 0;
  const inspectedTime = inspected
    ? new Date(inspectedTimeMs).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      })
    : "";
  const canOpenInBuzz = Boolean(
    inspected &&
      (inspected.event.kind === 9 || inspected.event.kind === 1111) &&
      inspected.channelId,
  );
  const rawInspectedContent = inspected?.event.content?.trim() ?? "";
  const previewLimit = isPinned ? 600 : 240;
  const inspectedContent =
    rawInspectedContent.length > previewLimit
      ? `${rawInspectedContent.slice(0, previewLimit)}…`
      : rawInspectedContent;
  const inspectedTags = React.useMemo(() => {
    if (!inspected || !isPinned) return [];
    return (inspected.event.tags ?? [])
      .filter((t) => t.length >= 2)
      .slice(0, 6)
      .map(([k, v]) => `${k}:${v.length > 18 ? `${v.slice(0, 16)}…` : v}`);
  }, [inspected, isPinned]);

  const headerSpec = hoveredHeader ? NOSTR_COLUMNS[hoveredHeader.colIndex] : null;
  const tipHalf = Math.min(168, sizeRef.current.w * 0.5);
  const headerTipLeft = hoveredHeader
    ? Math.max(tipHalf, Math.min(sizeRef.current.w - tipHalf, hoveredHeader.anchorX))
    : 0;

  return (
    <div className={`bv-str-stage${compact ? " compact" : ""}`} ref={hostRef}>
      <canvas
        ref={canvasRef}
        className="bv-str-canvas"
        role="img"
        aria-label="Continuous fanfold telemetry printer of live Nostr events across the relay"
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        onClick={onClick}
        style={{
          cursor: hovered ? "pointer" : hoveredHeader ? "help" : "default",
        }}
      />

      {/* Interactive Nostr kind header inspector tooltip */}
      {hoveredHeader && headerSpec && (
        <div
          className="bv-str-col-tip"
          role="tooltip"
          style={{ left: `${headerTipLeft}px` }}
        >
          <div className="bv-str-col-tip-top">
            <span className="bv-str-col-tip-kind">{headerSpec.kindLabel}</span>
            <span className="bv-str-col-tip-group">{headerSpec.groupLabel}</span>
          </div>
          <div className="bv-str-col-tip-name">{headerSpec.name}</div>
          <div className="bv-str-col-tip-desc">{headerSpec.description}</div>
          <div className="bv-str-col-tip-stats">
            <span>
              <strong>{hoveredHeader.tally.total}</strong> printed
            </span>
            <span className="bv-str-sep" aria-hidden>
              ·
            </span>
            <span className="bv-str-stat">
              <span className="bv-str-swatch human" aria-hidden />
              {hoveredHeader.tally.humans} human
            </span>
            <span className="bv-str-stat">
              <span className="bv-str-swatch agent" aria-hidden />
              {hoveredHeader.tally.agents} agent
            </span>
          </div>
        </div>
      )}

      {!feedStarted && (
        <div className="bv-str-quiet" aria-live="polite">
          <div className="bv-str-quiet-title">Paper ready to print</div>
          <div className="bv-str-quiet-roll">
            <span key={waitStatus} className="bv-str-quiet-line">
              <span className="bv-str-quiet-dot" aria-hidden />
              {waitStatus}
            </span>
          </div>
        </div>
      )}

      {/* Quiet bottom-left telemetry, Pause/Resume, delayed Jump to live & pure-geometry key */}
      <div className="bv-str-key" aria-live="polite">
        <button
          type="button"
          className={`bv-str-pause${paused ? " on" : ""}`}
          aria-pressed={paused}
          onClick={togglePause}
          title={paused ? "Resume stream (Space)" : "Pause stream (Space)"}
        >
          {paused ? "Resume" : "Pause"}
        </button>
        {behindSec >= JUMP_TO_LIVE_THRESHOLD_SEC && (
          <>
            <span className="bv-str-sep" aria-hidden>
              ·
            </span>
            <button
              type="button"
              className="bv-str-jump"
              onClick={jumpToLive}
              title={`Jump to live relay stream (${formatBehind(behindSec)} behind)`}
            >
              <span className="bv-str-jump-dot" aria-hidden />
              Jump to live
              <span className="bv-str-jump-lag">−{formatBehind(behindSec)}</span>
            </button>
          </>
        )}
        <span className="bv-str-sep" aria-hidden>
          ·
        </span>
        <span className="bv-str-stat">
          <strong>{stats.perSec.toFixed(1)}</strong> ev/s
        </span>
        <span className="bv-str-sep" aria-hidden>
          ·
        </span>
        <span
          className="bv-str-stat"
          aria-label={`${stats.humans} human events`}
          title="Human events — round marks"
        >
          <span className="bv-str-swatch human" aria-hidden />
          {stats.humans}
        </span>
        <span
          className="bv-str-stat"
          aria-label={`${stats.agents} agent events`}
          title="Agent events — rectangular marks"
        >
          <span className="bv-str-swatch agent" aria-hidden />
          {stats.agents}
        </span>
      </div>

      {/* Archival card-reader specimen strip (preview on hover; pinned & paused on click) */}
      {inspected && (
        <div
          className={`bv-str-card${isPinned ? " pinned" : ""}`}
          role={isPinned ? "region" : "status"}
          aria-label={isPinned ? "Pinned event details" : undefined}
        >
          <div className="bv-str-card-top">
            <span className={`bv-str-badge${inspected.isAgent ? " agent" : ""}`}>
              <span
                className={`bv-str-swatch ${inspected.isAgent ? "agent" : "human"}`}
                aria-hidden
              />
              {inspected.isAgent ? "Agent" : "Human"}
            </span>
            <span className="bv-str-author">
              {publicMode
                ? "Redacted"
                : inspectedProfile?.name || inspected.event.pubkey.slice(0, 10)}
            </span>
            {!publicMode && inspectedOwner && (
              <span className="bv-str-owner">by {inspectedOwner.name}</span>
            )}
            <span className="bv-str-meta">
              {kindLabel(inspected.event.kind)}
              {!publicMode && inspectedChannel ? ` · #${inspectedChannel}` : ""} · {inspectedTime}
            </span>
            {isPinned && (
              <button
                type="button"
                className="bv-str-card-close"
                aria-label="Close event details and resume"
                onClick={() => dismissSelection(true)}
              >
                ×
              </button>
            )}
          </div>

          {!publicMode && inspectedContent && (
            <div className={`bv-str-body${isPinned ? " full" : ""}`}>
              {inspectedContent}
            </div>
          )}

          {isPinned && (
            <div className="bv-str-card-meta-row">
              {publicMode ? (
                <>
                  <span>kind {inspected.event.kind}</span>
                  {inspected.bytes > 0 && (
                    <>
                      <span>·</span>
                      <span>{inspected.bytes} B</span>
                    </>
                  )}
                  <span>·</span>
                  <span>Anonymous mode (names &amp; content hidden)</span>
                </>
              ) : (
                <>
                  <span>id {inspected.event.id.slice(0, 12)}</span>
                  <span>·</span>
                  <span>pubkey {inspected.event.pubkey.slice(0, 10)}</span>
                  {inspected.bytes > 0 && (
                    <>
                      <span>·</span>
                      <span>{inspected.bytes} B</span>
                    </>
                  )}
                  {inspectedTags.length > 0 && (
                    <>
                      <span>·</span>
                      <span>{inspectedTags.join(" ")}</span>
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {isPinned ? (
            <div className="bv-str-card-actions">
              {!publicMode && canOpenInBuzz && inspected.channelId && (
                <button
                  type="button"
                  className="bv-str-card-btn primary"
                  onClick={() => {
                    void observer.navigateToConversation(inspected.channelId!, {
                      messageId: inspected.event.id,
                    });
                  }}
                >
                  Open in Buzz
                </button>
              )}
              <button
                type="button"
                className="bv-str-card-btn"
                onClick={() => dismissSelection(true)}
              >
                {autoPausedBySelectRef.current ? "Resume" : "Close"}
              </button>
              <span className="bv-str-hint">Paused · scroll paper · click another mark or Esc</span>
            </div>
          ) : (
            <div className="bv-str-hint">Click to pause &amp; read details</div>
          )}
        </div>
      )}
    </div>
  );
}
