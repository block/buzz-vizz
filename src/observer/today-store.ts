// Shared observer-level Today event store for Buzz Vizz.
// Single watermarked midnight-to-now backfill + live firehose tail for kind 9 & 1111 events,
// feeding Pulse (pre-aggregated 5m/15m DayRow), Trace (raw Today events + slice progress),
// and Counters (instant agent/human activity seeding) with zero duplicate Today queries.

import { FINE_SLOTS, SLOTS, type DayRow } from "../art-drafting-history";
import { midnight } from "../art-drafting-lib";
import { createBotClassifier, isAgentEvent, type NostrEvent } from "../relay-bridge";
import type { RelayObserver } from "./types";

const WINDOW_MAX_EVENTS = 25_000;
const DELTA_REFRESH_GAP_SEC = 30;
const DELTA_OVERLAP_SEC = 15;
const LIVE_EMIT_COALESCE_MS = 120;

export type TodaySliceInfo = {
  sinceSec: number;
  untilSec: number;
  label: string;
  state: "pending" | "loading" | "done" | "error";
  count: number;
};

export type TodayStoreStatus = "idle" | "loading" | "ready" | "error";

export type TodayStoreSnapshot = {
  dayStartSec: number;
  dayEndSec: number;
  events: ReadonlyMap<string, NostrEvent>;
  dayRow: DayRow;
  status: TodayStoreStatus;
  source: "firehose" | "http" | null;
  watermarkSec: number | null;
  slices: readonly TodaySliceInfo[];
  doneCount: number;
  totalCount: number;
  messageCount: number;
  error: string | null;
  rev: number;
  liveSeq: number;
};

function hashAuthor(pk: string): number {
  let h = 2166136261;
  for (let i = 0; i < pk.length; i++) {
    h ^= pk.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildClockSlices(sinceSec: number, untilSec: number, hoursPerSlice: number): TodaySliceInfo[] {
  const stepSec = Math.max(1800, Math.min(2 * 3600, Math.round(hoursPerSlice * 3600)));
  const out: TodaySliceInfo[] = [];
  const fmt = (sec: number) => {
    const d = new Date(sec * 1000);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  let start = sinceSec;
  const endLimit = Math.max(untilSec, sinceSec + 60);
  while (start < endLimit) {
    const end = Math.min(endLimit, start + stepSec);
    out.push({
      sinceSec: start,
      untilSec: end,
      label: `${fmt(start)}–${fmt(end)}`,
      state: "pending",
      count: 0,
    });
    start = end;
  }
  return out;
}

export class TodayStore {
  private readonly observer: RelayObserver;
  private dayStartSec = 0;
  private dayEndSec = 0;
  private events = new Map<string, NostrEvent>();

  // Pre-aggregated kind 9 counts for Pulse (zero re-aggregation on view switch).
  private human = new Uint16Array(SLOTS);
  private agent = new Uint16Array(SLOTS);
  private human5m = new Uint16Array(FINE_SLOTS);
  private agent5m = new Uint16Array(FINE_SLOTS);
  private humanSet = new Set<number>();
  private agentSet = new Set<number>();
  private kind9Total = 0;
  private cachedDayRow: DayRow | null = null;
  private dayRowDirty = true;

  private status: TodayStoreStatus = "idle";
  private source: "firehose" | "http" | null = null;
  private watermarkSec: number | null = null;
  private slices: TodaySliceInfo[] = [];
  private doneCount = 0;
  private error: string | null = null;
  private rev = 0;
  private liveSeq = 0;

  private listeners = new Set<(added?: readonly NostrEvent[]) => void>();
  private pendingAdditions: NostrEvent[] = [];
  private running: Promise<void> | null = null;
  private runController: AbortController | null = null;
  private runEpoch = 0;
  private stopLiveSub: (() => void) | null = null;
  private stopStateSub: (() => void) | null = null;
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEmitMs = 0;
  private cachedSnapshot: TodayStoreSnapshot | null = null;

  constructor(observer: RelayObserver) {
    this.observer = observer;
    this.ensureDayBucket(Math.floor(Date.now() / 1000));
  }

  private ensureDayBucket(nowSec: number): boolean {
    const start = midnight(nowSec);
    const end = midnight(start + 86400 + 7200);
    if (this.dayStartSec === start && this.dayEndSec === end) return false;
    this.dayStartSec = start;
    this.dayEndSec = end;
    this.events.clear();
    this.pendingAdditions = [];
    this.human = new Uint16Array(SLOTS);
    this.agent = new Uint16Array(SLOTS);
    this.human5m = new Uint16Array(FINE_SLOTS);
    this.agent5m = new Uint16Array(FINE_SLOTS);
    this.humanSet.clear();
    this.agentSet.clear();
    this.kind9Total = 0;
    this.dayRowDirty = true;
    this.cachedDayRow = null;
    this.status = "idle";
    this.source = null;
    this.watermarkSec = null;
    this.slices = [];
    this.doneCount = 0;
    this.error = null;
    this.cachedSnapshot = null;
    return true;
  }

  private getDayRow(): DayRow {
    if (!this.dayRowDirty && this.cachedDayRow) return this.cachedDayRow;
    this.cachedDayRow = {
      start: this.dayStartSec,
      human: new Uint16Array(this.human),
      agent: new Uint16Array(this.agent),
      human5m: new Uint16Array(this.human5m),
      agent5m: new Uint16Array(this.agent5m),
      total: this.kind9Total,
      humans: [...this.humanSet],
      agents: [...this.agentSet],
    };
    this.dayRowDirty = false;
    return this.cachedDayRow;
  }

  private emitNow(): void {
    if (this.emitTimer !== null) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    this.rev++;
    this.cachedSnapshot = null;
    this.lastEmitMs = Date.now();
    const added = this.status === "ready" && this.pendingAdditions.length ? this.pendingAdditions : undefined;
    this.pendingAdditions = [];
    for (const cb of this.listeners) {
      try {
        cb(added);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  private emitCoalesced(): void {
    const elapsed = Date.now() - this.lastEmitMs;
    if (elapsed >= LIVE_EMIT_COALESCE_MS) {
      this.emitNow();
      return;
    }
    if (this.emitTimer !== null) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emitNow();
    }, LIVE_EMIT_COALESCE_MS - elapsed);
  }

  private attachStreams(): void {
    if (!this.stopLiveSub) {
      this.stopLiveSub = this.observer.subscribeLive((batch) => {
        const added = this.ingest(batch, true);
        if (added > 0) {
          this.liveSeq++;
          this.cachedSnapshot = null;
          this.emitCoalesced();
        }
      });
    }
    if (!this.stopStateSub) {
      this.stopStateSub = this.observer.subscribeState(() => {
        if (this.listeners.size === 0) return;
        const st = this.observer.getState();
        if (st.firehose.status === "live" && this.source !== "firehose" && !this.running) {
          void this.ensure();
        }
      });
    }
  }

  private detachStreams(): void {
    if (this.stopLiveSub) {
      this.stopLiveSub();
      this.stopLiveSub = null;
    }
    if (this.stopStateSub) {
      this.stopStateSub();
      this.stopStateSub = null;
    }
  }

  /** Fold a batch of kind 9 / 1111 events into Today's store (deduped by event.id). */
  ingest(batch: readonly NostrEvent[], fromLive = false): number {
    if (!batch.length) return 0;
    const nowSec = Math.floor(Date.now() / 1000);
    const rolled = this.ensureDayBucket(nowSec);
    if (rolled) {
      this.abortInFlight();
    }
    const span = Math.max(1, (this.dayEndSec - this.dayStartSec) / SLOTS);
    const span5m = Math.max(1, (this.dayEndSec - this.dayStartSec) / FINE_SLOTS);
    const isBot = createBotClassifier();
    let added = 0;

    for (const e of batch) {
      if (e.kind !== 9 && e.kind !== 1111) continue;
      if (e.created_at < this.dayStartSec || e.created_at >= this.dayEndSec) continue;
      if (this.events.has(e.id)) continue;
      this.events.set(e.id, e);
      if (this.status === "ready" && this.listeners.size) this.pendingAdditions.push(e);
      added++;

      if (e.kind === 9) {
        const slot = Math.min(SLOTS - 1, Math.max(0, Math.floor((e.created_at - this.dayStartSec) / span)));
        const slot5m = Math.min(
          FINE_SLOTS - 1,
          Math.max(0, Math.floor((e.created_at - this.dayStartSec) / span5m)),
        );
        const isAgent = isAgentEvent(e) || isBot(e.pubkey);
        const arr = isAgent ? this.agent : this.human;
        const arr5m = isAgent ? this.agent5m : this.human5m;
        arr[slot] = Math.min(65535, arr[slot] + 1);
        arr5m[slot5m] = Math.min(65535, arr5m[slot5m] + 1);
        (isAgent ? this.agentSet : this.humanSet).add(hashAuthor(e.pubkey));
        this.kind9Total++;
        this.dayRowDirty = true;
      }
    }

    if (added > 0) {
      this.cachedSnapshot = null;
      if (fromLive && this.status === "ready") {
        this.watermarkSec = Math.max(this.watermarkSec ?? 0, nowSec);
      }
    }
    return added;
  }

  getSnapshot(): TodayStoreSnapshot {
    const nowSec = Math.floor(Date.now() / 1000);
    this.ensureDayBucket(nowSec);
    if (this.cachedSnapshot) return this.cachedSnapshot;
    this.cachedSnapshot = {
      dayStartSec: this.dayStartSec,
      dayEndSec: this.dayEndSec,
      events: this.events,
      dayRow: this.getDayRow(),
      status: this.status,
      source: this.source,
      watermarkSec: this.watermarkSec,
      slices: this.slices.map((s) => ({ ...s })),
      doneCount: this.doneCount,
      totalCount: this.slices.length,
      messageCount: this.events.size,
      error: this.error,
      rev: this.rev,
      liveSeq: this.liveSeq,
    };
    return this.cachedSnapshot;
  }

  /** After initial sync, ready-state additions are coalesced. Other changes require a full snapshot. */
  subscribe(cb: (added?: readonly NostrEvent[]) => void): () => void {
    this.listeners.add(cb);
    this.attachStreams();
    return () => {
      this.listeners.delete(cb);
    };
  }

  private abortInFlight(): void {
    this.runEpoch++;
    if (this.runController) {
      const ctrl = this.runController;
      this.runController = null;
      ctrl.abort();
    }
    this.running = null;
  }

  /** Abort in-flight queries and detach live tail while preserving already-loaded events & watermark. */
  abort(): void {
    this.abortInFlight();
    this.detachStreams();
    if (this.emitTimer !== null) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    if (this.status === "loading") {
      this.status = this.watermarkSec != null ? "ready" : "idle";
      this.emitNow();
    }
  }

  /** Full reset for community scope change or explicit cache clear. */
  reset(): void {
    this.abortInFlight();
    this.detachStreams();
    if (this.emitTimer !== null) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    this.dayStartSec = 0;
    this.dayEndSec = 0;
    this.ensureDayBucket(Math.floor(Date.now() / 1000));
    this.emitNow();
  }

  /**
   * Ensure Today's [midnight, now] window is loaded.
   * - Instant 0ms return when already ready and up to date.
   * - Single-flight deduplication when multiple views mount concurrently.
   * - Incremental delta-only fetch when resuming after a pause.
   */
  ensure(): Promise<void> {
    const nowSec = Math.floor(Date.now() / 1000);
    const rolled = this.ensureDayBucket(nowSec);
    if (rolled) this.abortInFlight();
    this.attachStreams();

    const st = this.observer.getState();
    const firehoseLive = st.firehose.status === "live";

    // Fast path: already loaded with the best available source.
    if (this.status === "ready" && (this.source === "firehose" || !firehoseLive)) {
      const gap = this.watermarkSec != null ? nowSec - this.watermarkSec : Infinity;
      if (gap <= DELTA_REFRESH_GAP_SEC) {
        return Promise.resolve();
      }
      if (!this.running) {
        const epoch = ++this.runEpoch;
        const ctrl = new AbortController();
        this.runController = ctrl;
        const p = this.runDelta(epoch, ctrl.signal, Math.max(this.dayStartSec, (this.watermarkSec ?? nowSec) - DELTA_OVERLAP_SEC), nowSec).finally(() => {
          if (this.running === p) this.running = null;
          if (this.runController === ctrl) this.runController = null;
        });
        this.running = p;
      }
      return this.running;
    }

    if (this.running) return this.running;

    const epoch = ++this.runEpoch;
    const ctrl = new AbortController();
    this.runController = ctrl;
    const p = this.runFull(epoch, ctrl.signal).finally(() => {
      if (this.running === p) this.running = null;
      if (this.runController === ctrl) this.runController = null;
    });
    this.running = p;
    return p;
  }

  private async waitUntilReady(signal: AbortSignal): Promise<void> {
    const isReady = () => {
      const st = this.observer.getState();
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
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const off = this.observer.subscribeState(() => {
        if (isReady()) finish();
      });
      const timer = setTimeout(finish, 12_000);
      signal.addEventListener("abort", finish, { once: true });
    });
  }

  private async fetchRangeComplete(
    rangeSince: number,
    rangeUntil: number,
    signal: AbortSignal,
    depth = 0,
  ): Promise<readonly NostrEvent[]> {
    const fetchOnce = async (): Promise<readonly NostrEvent[]> => {
      const collected = new Map<string, NostrEvent>();
      let subUntil = rangeUntil;
      for (let subPage = 0; subPage < 4; subPage++) {
        if (signal.aborted) return [...collected.values()];
        let events: readonly NostrEvent[] | null = null;
        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 2 && !events; attempt++) {
          if (signal.aborted) return [...collected.values()];
          if (attempt > 0) {
            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, 600);
              signal.addEventListener(
                "abort",
                () => {
                  clearTimeout(t);
                  resolve();
                },
                { once: true },
              );
            });
            if (signal.aborted) return [...collected.values()];
          }
          try {
            events = await this.observer.queryEventsPaged(
              { kinds: [9, 1111], since: rangeSince, until: subUntil },
              { maxEvents: WINDOW_MAX_EVENTS, timeoutMs: 30_000, signal },
            );
          } catch (err) {
            lastErr = err;
          }
        }
        if (!events) {
          if (collected.size > 0) return [...collected.values()];
          throw lastErr ?? new Error("Today slice query failed");
        }
        let oldest = Infinity;
        for (const e of events) {
          if (e.created_at < oldest) oldest = e.created_at;
          if (!collected.has(e.id)) collected.set(e.id, e);
        }
        if (events.length < WINDOW_MAX_EVENTS || !Number.isFinite(oldest) || oldest <= rangeSince) {
          break;
        }
        subUntil = oldest === subUntil ? oldest - 1 : oldest;
      }
      return [...collected.values()];
    };

    try {
      return await fetchOnce();
    } catch (err) {
      if (signal.aborted) throw err;
      if (depth < 2 && rangeUntil - rangeSince >= 600) {
        const mid = Math.floor((rangeSince + rangeUntil) / 2);
        const [older, newer] = await Promise.all([
          this.fetchRangeComplete(rangeSince, mid, signal, depth + 1),
          this.fetchRangeComplete(mid + 1, rangeUntil, signal, depth + 1),
        ]);
        return [...older, ...newer];
      }
      throw err;
    }
  }

  private async runDelta(epoch: number, signal: AbortSignal, sinceSec: number, untilSec: number): Promise<void> {
    const isStale = () => epoch !== this.runEpoch || signal.aborted;
    try {
      const got = await this.fetchRangeComplete(sinceSec, untilSec, signal);
      if (isStale()) return;
      const added = this.ingest(got, false);
      this.watermarkSec = Math.max(this.watermarkSec ?? 0, untilSec);
      if (added > 0) this.emitNow();
    } catch {
      // Non-fatal: live stream remains active and next ensure will retry delta.
    }
  }

  private async runFull(epoch: number, signal: AbortSignal): Promise<void> {
    const isStale = () => epoch !== this.runEpoch || signal.aborted;
    this.status = "loading";
    this.error = null;
    this.doneCount = 0;
    this.emitNow();

    await this.waitUntilReady(signal);
    if (isStale()) return;

    const nowSec = Math.floor(Date.now() / 1000);
    this.ensureDayBucket(nowSec);

    const st = this.observer.getState();
    const firehoseOn = st.firehose.status === "live";
    const sourceKind: "firehose" | "http" = firehoseOn ? "firehose" : "http";
    const hoursPerSlice = firehoseOn ? 1 : 2;
    const slices = buildClockSlices(this.dayStartSec, Math.max(nowSec, this.dayStartSec + 60), hoursPerSlice);
    this.slices = slices;
    this.doneCount = 0;
    this.emitNow();

    // Fetch newest slices first so the most recent activity appears immediately.
    const order = slices.map((_, i) => slices.length - 1 - i);
    let cursor = 0;
    let hadError = false;
    let firstError: string | null = null;
    const concurrency = Math.min(firehoseOn ? 4 : 2, slices.length);

    const worker = async () => {
      while (!isStale()) {
        const pos = cursor++;
        if (pos >= order.length) return;
        const slice = slices[order[pos]];
        slice.state = "loading";
        this.emitCoalesced();
        try {
          const got = await this.fetchRangeComplete(slice.sinceSec, slice.untilSec, signal);
          if (isStale()) return;
          this.ingest(got, false);
          slice.count = got.length;
          slice.state = "done";
        } catch (err) {
          if (isStale()) return;
          hadError = true;
          if (!firstError) firstError = err instanceof Error ? err.message : "Slice query failed";
          slice.state = "error";
        } finally {
          if (!isStale()) {
            this.doneCount++;
            this.emitCoalesced();
          }
        }
      }
    };

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    if (isStale()) return;

    // Fallback: query known channels if relay refused unfiltered global reads.
    if (this.events.size === 0 && !hadError) {
      const targetIds: string[] = [];
      for (const c of this.observer.listChannels()) {
        if (!targetIds.includes(c.id)) targetIds.push(c.id);
        if (targetIds.length >= 20) break;
      }
      if (targetIds.length > 0) {
        try {
          const sub = await this.observer.queryEventsPaged(
            { kinds: [9, 1111], "#h": targetIds, since: this.dayStartSec, until: nowSec },
            { maxEvents: WINDOW_MAX_EVENTS, timeoutMs: 25_000, signal },
          );
          if (!isStale()) this.ingest(sub, false);
        } catch {
          // Best-effort fallback
        }
      }
    }

    if (isStale()) return;
    if (!hadError || this.events.size > 0) {
      this.source = sourceKind;
      this.watermarkSec = Math.max(this.watermarkSec ?? 0, nowSec);
      this.status = "ready";
      this.error = null;
    } else {
      this.status = "error";
      this.error = firstError ?? "Could not load Today's events";
    }
    this.emitNow();
  }
}

const storesByObserver = new WeakMap<RelayObserver, TodayStore>();
let primaryStore: TodayStore | null = null;

/** Register the primary singleton observer's TodayStore (used by cache reset & counters). */
export function setPrimaryTodayStore(store: TodayStore): void {
  primaryStore = store;
}

export function getPrimaryTodayStore(): TodayStore | null {
  return primaryStore;
}

export function resetPrimaryTodayStore(): void {
  primaryStore?.reset();
}

/**
 * Returns the shared TodayStore bound to a RelayObserver instance.
 * All Buzz Vizz views receive the same singleton `relayObserver`, so they share one
 * watermarked midnight-to-now backfill and live tail; isolated test mocks get isolated stores.
 */
export function getTodayStore(observer: RelayObserver): TodayStore {
  let store = storesByObserver.get(observer);
  if (!store) {
    store = new TodayStore(observer);
    storesByObserver.set(observer, store);
  }
  return store;
}
