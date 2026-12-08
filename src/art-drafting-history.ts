// The relay's whole chat history (kind 9), reduced to per-day 5-minute & quarter-hour counts of
// people and agents, for Coronagraph and Pulsar. Finished days are cached locally as counts only
// (never ids or text).
import {
  createBotClassifier,
  FIREHOSE_READ_LIMIT,
  firehoseAggregateDays,
  getCurrentCommunityScopeKey,
  getKnownBotPubkeys,
  getRelayState,
  isAgentEvent,
  isFirehoseLive,
  MAX_READ_LIMIT,
  queryEvents,
  subscribeFirehoseState,
} from "./relay-bridge";
import { midnight } from "./art-drafting-lib";
import {
  buildDayCacheKey,
  clearDayHistoryDb,
  isDayHistoryDbAvailable,
  loadDayHistoryFromDb,
  saveDayHistoryDeltaToDb,
  type StoredDayBinaryRecord,
} from "./day-history-cache";
import { readCachedDay } from "./trace-day-cache";

function localDayKeyFromSec(startSec: number): string {
  const d = new Date(startSec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export const SLOTS = 96; // quarter hours (15m)
export const FINE_SLOTS = 288; // 5-minute buckets (288/day)
/** `humans` and `agents` are the day's distinct authors, as anonymous tags (see `tag`). */
export type DayRow = {
  start: number;
  human: Uint16Array;
  agent: Uint16Array;
  /** Optional 5-minute resolution counts (288 buckets/day) for high-fidelity visualizations like Pulsar. */
  human5m?: Uint16Array;
  agent5m?: Uint16Array;
  total: number;
  humans: number[];
  agents: number[];
};
export type HistoryProgress = {
  phase: "idle" | "loading" | "done" | "failed";
  probing?: boolean;
  daysDone: number;
  daysWanted: number;
  /** Running count of kind 9 messages folded during the current backfill pass. */
  eventsFetched?: number;
  first: number | null;
  /**
   * Contiguous reverse-chronological backfill frontier (Unix seconds).
   * Every timestamp `>= frontierSec` (up to `today`) has already been received and folded into `days`.
   * Decreases monotonically from `todayStart` down to `first` as pages stream in.
   */
  frontierSec?: number | null;
  error?: string | null;
};

const LEGACY_CACHE = "buzz-vizz:drafting-days:v5";
const PREV_CACHE_PREFIX = "buzz-vizz:drafting-days:v6:";
const CACHE_PREFIX = "buzz-vizz:drafting-days:v7:";

function downsample5mTo15m(arr5m: Uint16Array): Uint16Array {
  const out = new Uint16Array(SLOTS);
  for (let i = 0; i < SLOTS; i++) {
    const base = i * 3;
    out[i] = Math.min(65535, (arr5m[base] ?? 0) + (arr5m[base + 1] ?? 0) + (arr5m[base + 2] ?? 0));
  }
  return out;
}

function cacheKeyForScope(scopeKey: string | null, prefix = CACHE_PREFIX): string | null {
  return scopeKey ? `${prefix}${scopeKey}` : null;
}

/** This Mac's salt for author tags, made once. */
function salt(): string {
  const k = "buzz-vizz:drafting-salt";
  let v = localStorage.getItem(k);
  if (!v) {
    v = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(k, v);
  }
  return v;
}

/** A pubkey as an anonymous 32-bit tag (FNV-1a over salt + pubkey). */
function tag(pubkey: string, s: string): number {
  let h = 0x811c9dc5;
  const str = s + pubkey;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const MAX_DAYS = 180;
const EMPTY_STOP = 7;
const SETTLE = 600;
const PAGE_TIMEOUT_MS = 12_000;
const EMIT_COALESCE_MS = 65;
const SAVE_INTERVAL_MS = 4_000;

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(t);
      resolve();
    };
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

type StoredV6 = { first?: number | null; days: Record<string, { h: number[]; a: number[]; hp?: number[]; ap?: number[] }> };
type StoredV7 = { first?: number | null; days: Record<string, { h5: number[]; a5: number[]; hp?: number[]; ap?: number[] }> };

type WantDay = {
  start: number;
  end: number;
  settled: boolean;
};

type ChunkState = {
  /** Contiguous days in this chunk, ordered newest -> oldest. */
  days: WantDay[];
  /** Oldest day's local midnight (inclusive). */
  chunkStart: number;
  /** Newest day's next local midnight (exclusive). */
  chunkEnd: number;
  /** Live reverse-chronological cursor inside this chunk; starts at chunkEnd and walks down to chunkStart. */
  cursorSec: number;
  done: boolean;
};

type DayAcc = {
  start: number;
  end: number;
  settled: boolean;
  span5m: number;
  human5m: Uint16Array;
  agent5m: Uint16Array;
  humans: Set<number>;
  agents: Set<number>;
  total: number;
  touched: boolean;
  finalized: boolean;
};

function snapshotDayAcc(d: DayAcc): DayRow {
  const human5m = new Uint16Array(d.human5m);
  const agent5m = new Uint16Array(d.agent5m);
  return {
    start: d.start,
    human: downsample5mTo15m(human5m),
    agent: downsample5mTo15m(agent5m),
    human5m,
    agent5m,
    total: d.total,
    humans: [...d.humans],
    agents: [...d.agents],
  };
}

class History {
  days = new Map<number, DayRow>();
  private cached = new Map<number, DayRow>();
  first: number | null = null;
  private listeners = new Set<() => void>();
  private running: Promise<void> | null = null;
  private runController: AbortController | null = null;
  private runEpoch = 0;
  private loaded = false;
  private loadedScopeKey: string | null = null;
  private dbHydrationPromise: Promise<void> | null = null;
  private dbHydrationScopeKey: string | null = null;
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEmitMs = 0;
  progress: HistoryProgress = {
    phase: "idle",
    daysDone: 0,
    daysWanted: 0,
    eventsFetched: 0,
    first: null,
    frontierSec: null,
  };

  private ensureCache() {
    const scopeKey = getCurrentCommunityScopeKey();
    if (this.loaded && this.loadedScopeKey === scopeKey) return;
    if (this.loadedScopeKey !== scopeKey) {
      this.days.clear();
      this.cached.clear();
      this.first = null;
      this.dbHydrationPromise = null;
      this.dbHydrationScopeKey = null;
      this.progress = {
        phase: "idle",
        daysDone: 0,
        daysWanted: 0,
        eventsFetched: 0,
        first: null,
        frontierSec: null,
      };
    }
    this.loaded = true;
    this.loadedScopeKey = scopeKey;
    const storageKey = cacheKeyForScope(scopeKey, CACHE_PREFIX);
    if (!storageKey || !scopeKey) return;
    // 1. Seed display immediately from v6 (15m) if present, without marking as v7-cached,
    //    so charts render instantly while background backfill upgrades each day to 5m precision.
    const prevKey = cacheKeyForScope(scopeKey, PREV_CACHE_PREFIX);
    if (prevKey) {
      try {
        const rawPrev = localStorage.getItem(prevKey);
        if (rawPrev) {
          const parsedPrev = JSON.parse(rawPrev) as StoredV6;
          if (typeof parsedPrev.first === "number") this.first = parsedPrev.first;
          for (const [k, v] of Object.entries(parsedPrev.days ?? {})) {
            const start = Number(k);
            if (!Number.isFinite(start) || !Array.isArray(v.h) || !Array.isArray(v.a)) continue;
            const human = new Uint16Array(v.h);
            const agent = new Uint16Array(v.a);
            let total = 0;
            for (let i = 0; i < human.length; i++) total += human[i] + agent[i];
            this.days.set(start, {
              start,
              human,
              agent,
              total,
              humans: Array.isArray(v.hp) ? v.hp : [],
              agents: Array.isArray(v.ap) ? v.ap : [],
            });
          }
        }
      } catch {
        // Ignore corrupt v6 cache.
      }
    }
    // 2. Load any legacy v7 (5m) localStorage cache for immediate display & one-time migration.
    const legacyV7Rows: StoredDayBinaryRecord[] = [];
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredV7;
        if (typeof parsed.first === "number") this.first = parsed.first;
        for (const [k, v] of Object.entries(parsed.days ?? {})) {
          const start = Number(k);
          if (!Number.isFinite(start) || !Array.isArray(v.h5) || !Array.isArray(v.a5)) continue;
          const human5m = new Uint16Array(v.h5);
          const agent5m = new Uint16Array(v.a5);
          const human = downsample5mTo15m(human5m);
          const agent = downsample5mTo15m(agent5m);
          let total = 0;
          for (let i = 0; i < human5m.length; i++) total += human5m[i] + agent5m[i];
          const row: DayRow = {
            start,
            human,
            agent,
            human5m,
            agent5m,
            total,
            humans: Array.isArray(v.hp) ? v.hp : [],
            agents: Array.isArray(v.ap) ? v.ap : [],
          };
          this.cached.set(start, row);
          this.days.set(start, row);
          legacyV7Rows.push({
            cacheKey: buildDayCacheKey(scopeKey, start),
            scopeKey,
            start,
            human5m,
            agent5m,
            humans: row.humans,
            agents: row.agents,
          });
        }
      }
      this.progress.first = this.first;
    } catch {
      // Ignore corrupt cache.
    }

    // 3. Hydrate authoritative binary IndexedDB cache asynchronously (zero main-thread JSON parse).
    if (isDayHistoryDbAvailable()) {
      this.dbHydrationScopeKey = scopeKey;
      this.dbHydrationPromise = this.hydrateFromDb(scopeKey, storageKey, legacyV7Rows);
    }
  }

  private async hydrateFromDb(
    scopeKey: string,
    legacyStorageKey: string,
    legacyV7Rows: StoredDayBinaryRecord[],
  ): Promise<void> {
    const loaded = await loadDayHistoryFromDb(scopeKey);
    if (this.loadedScopeKey !== scopeKey) return;

    let changed = false;
    const dbStarts = new Set<number>();
    if (loaded) {
      if (loaded.first != null && (this.first == null || loaded.first < this.first)) {
        this.first = loaded.first;
        this.progress.first = this.first;
        changed = true;
      }
      for (const rec of loaded.days) {
        dbStarts.add(rec.start);
        if (this.cached.has(rec.start)) continue;
        const human = downsample5mTo15m(rec.human5m);
        const agent = downsample5mTo15m(rec.agent5m);
        let total = 0;
        for (let i = 0; i < rec.human5m.length; i++) total += rec.human5m[i] + rec.agent5m[i];
        const row: DayRow = {
          start: rec.start,
          human,
          agent,
          human5m: rec.human5m,
          agent5m: rec.agent5m,
          total,
          humans: rec.humans,
          agents: rec.agents,
        };
        this.cached.set(rec.start, row);
        this.days.set(rec.start, row);
        changed = true;
      }
    }

    // Migrate any legacy localStorage v7 rows into IndexedDB once and reclaim localStorage quota.
    if (legacyV7Rows.length > 0) {
      const toMigrate = legacyV7Rows.filter((r) => !dbStarts.has(r.start));
      const migrated = await saveDayHistoryDeltaToDb(scopeKey, this.first, toMigrate);
      if (migrated && this.loadedScopeKey === scopeKey) {
        try {
          localStorage.removeItem(legacyStorageKey);
        } catch {
          // Ignore storage errors.
        }
      }
    }

    if (changed) this.emit();
  }

  private async waitForDbHydration(scopeKey: string | null): Promise<void> {
    if (!scopeKey || !this.dbHydrationPromise || this.dbHydrationScopeKey !== scopeKey) return;
    await this.dbHydrationPromise;
  }

  private save(scopeKey: string | null, dirtyRows?: ReadonlyMap<number, DayRow>) {
    if (!scopeKey) return;
    if (isDayHistoryDbAvailable()) {
      const batch: StoredDayBinaryRecord[] = [];
      const source = dirtyRows ?? this.cached;
      for (const [start, row] of source) {
        if (!row.human5m || !row.agent5m) continue;
        batch.push({
          cacheKey: buildDayCacheKey(scopeKey, start),
          scopeKey,
          start,
          human5m: row.human5m,
          agent5m: row.agent5m,
          humans: row.humans,
          agents: row.agents,
        });
      }
      void saveDayHistoryDeltaToDb(scopeKey, this.first, batch);
      return;
    }

    // Fallback for environments without IndexedDB (e.g., jsdom tests).
    const storageKey = cacheKeyForScope(scopeKey, CACHE_PREFIX);
    if (!storageKey) return;
    try {
      const days: StoredV7["days"] = {};
      for (const [k, v] of this.cached) {
        if (!v.human5m || !v.agent5m) continue;
        days[String(k)] = { h5: Array.from(v.human5m), a5: Array.from(v.agent5m), hp: v.humans, ap: v.agents };
      }
      localStorage.setItem(storageKey, JSON.stringify({ first: this.first, days }));
    } catch {
      // Storage full or unavailable.
    }
  }

  private emit() {
    if (this.emitTimer !== null) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    this.lastEmitMs = Date.now();
    this.listeners.forEach((l) => l());
  }

  private scheduleEmit() {
    const nowMs = Date.now();
    const elapsed = nowMs - this.lastEmitMs;
    if (elapsed >= EMIT_COALESCE_MS) {
      this.emit();
      return;
    }
    if (this.emitTimer !== null) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.lastEmitMs = Date.now();
      this.listeners.forEach((l) => l());
    }, EMIT_COALESCE_MS - elapsed);
  }

  onChange(cb: () => void) {
    this.ensureCache();
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private firehoseSubBound = false;

  abort(): void {
    this.runEpoch++;
    if (this.emitTimer !== null) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    if (this.runController) {
      const ctrl = this.runController;
      this.runController = null;
      ctrl.abort();
    }
    this.running = null;
    if (this.progress.phase === "loading") {
      this.progress = { ...this.progress, phase: "idle" };
      this.emit();
    }
  }

  resetForScopeChange(): void {
    this.abort();
    this.days.clear();
    this.cached.clear();
    this.first = null;
    this.loaded = false;
    this.loadedScopeKey = null;
    this.dbHydrationPromise = null;
    this.dbHydrationScopeKey = null;
    this.progress = {
      phase: "idle",
      daysDone: 0,
      daysWanted: 0,
      eventsFetched: 0,
      first: null,
      frontierSec: null,
    };
    this.ensureCache();
    this.emit();
    if (this.listeners.size > 0 && this.progress.phase !== "done") {
      void this.ensure();
    }
  }

  ensure(): Promise<void> {
    this.ensureCache();
    if (!this.firehoseSubBound) {
      this.firehoseSubBound = true;
      subscribeFirehoseState(() => {
        // When Firehose comes live after an earlier HTTP failure or stall, resume immediately.
        if (this.listeners.size > 0 && isFirehoseLive() && !this.running && this.progress.phase !== "done") {
          void this.ensure();
        }
      });
    }
    if (this.running) return this.running;
    const epoch = ++this.runEpoch;
    const controller = new AbortController();
    this.runController = controller;
    const scopeKey = getCurrentCommunityScopeKey();
    const runPromise = this.run(epoch, controller.signal, scopeKey).finally(() => {
      if (this.running === runPromise) this.running = null;
      if (this.runController === controller) this.runController = null;
    });
    this.running = runPromise;
    return runPromise;
  }

  subscribe(cb: () => void) {
    const off = this.onChange(cb);
    if (this.progress.phase !== "done") void this.ensure();
    return off;
  }

  list(): DayRow[] {
    this.ensureCache();
    return [...this.days.values()].sort((a, b) => a.start - b.start);
  }

  /**
   * Fast resilient bracket probe for the earliest day with kind 9 history (within MAX_DAYS).
   * Uses 2–3 parallel `limit: 1` queries per round with `Promise.allSettled` so one transient
   * timeout never aborts discovery; typically completes in 1–3 round-trips (~200–400ms).
   */
  private async probeEarliestDay(now: number, signal: AbortSignal): Promise<number | null> {
    const today = midnight(now);
    const oldestIdx = MAX_DAYS - 1;
    const oldestStart = midnight(now, oldestIdx);

    const hasEventAtOrBefore = async (untilSec: number): Promise<number | null> => {
      const got = await queryEvents(
        { kinds: [9], until: untilSec, limit: 1 },
        { timeoutMs: 10_000, signal },
      );
      let earliest = Infinity;
      for (const e of got) {
        if (e.kind === 9 && e.created_at <= untilSec && e.created_at < earliest) {
          earliest = e.created_at;
        }
      }
      return Number.isFinite(earliest) ? earliest : null;
    };

    const runProbes = async (indices: number[]): Promise<{ idx: number; foundTs: number | null }[]> => {
      const settled = await Promise.allSettled(
        indices.map(async (idx) => {
          const dayEnd = midnight(now, idx - 1) - 1;
          const foundTs = await hasEventAtOrBefore(dayEnd);
          return { idx, foundTs };
        }),
      );
      const ok: { idx: number; foundTs: number | null }[] = [];
      for (const s of settled) {
        if (s.status === "fulfilled") ok.push(s.value);
      }
      return ok;
    };

    try {
      // Round 1: check oldest bound + 2 interior checkpoints in parallel.
      const r1 = await runProbes([oldestIdx, 90, 30].filter((idx) => idx > 0 && idx <= oldestIdx));
      if (signal.aborted || r1.length === 0) return null;

      const oldestHit = r1.find((r) => r.idx === oldestIdx);
      if (oldestHit && oldestHit.foundTs !== null) return oldestStart;

      let lo = 0;
      let hi = oldestIdx;
      let bestStart: number | null = null;

      for (const r of r1) {
        if (r.foundTs !== null) {
          const foundStart = Math.max(oldestStart, midnight(r.foundTs));
          bestStart = bestStart === null ? foundStart : Math.min(bestStart, foundStart);
          const foundDaysAgo = Math.min(oldestIdx, Math.max(r.idx, Math.round((today - foundStart) / 86400)));
          if (foundDaysAgo > lo) lo = foundDaysAgo;
        } else if (r.idx < hi) {
          hi = r.idx;
        }
      }
      if (lo >= hi) lo = Math.max(0, hi - 1);

      // Rounds 2..5: narrow (lo, hi) with 2 parallel trisection probes per round.
      for (let round = 0; round < 5 && hi - lo > 1; round++) {
        if (signal.aborted) return null;
        const span = hi - lo;
        const probes: number[] = [];
        if (span <= 3) {
          for (let d = lo + 1; d < hi; d++) probes.push(d);
        } else {
          const t1 = lo + Math.floor(span / 3);
          const t2 = lo + Math.floor((2 * span) / 3);
          if (t1 > lo && t1 < hi) probes.push(t1);
          if (t2 > lo && t2 < hi && t2 !== t1) probes.push(t2);
        }
        if (probes.length === 0) break;

        const results = await runProbes(probes);
        if (signal.aborted || results.length === 0) break;

        let nextLo = lo;
        let nextHi = hi;
        for (const r of results) {
          if (r.foundTs !== null) {
            const foundStart = Math.max(oldestStart, midnight(r.foundTs));
            bestStart = bestStart === null ? foundStart : Math.min(bestStart, foundStart);
            const foundDaysAgo = Math.min(nextHi - 1, Math.max(r.idx, Math.round((today - foundStart) / 86400)));
            if (foundDaysAgo > nextLo) nextLo = foundDaysAgo;
          } else if (r.idx < nextHi) {
            nextHi = r.idx;
          }
        }
        if (nextLo >= nextHi) nextLo = Math.max(0, nextHi - 1);
        if (nextLo === lo && nextHi === hi) break;
        lo = nextLo;
        hi = nextHi;
      }

      return bestStart ?? today;
    } catch {
      if (signal.aborted) return null;
      return null;
    }
  }

  private async run(epoch: number, signal: AbortSignal, scopeKey: string | null) {
    const isStale = () => epoch !== this.runEpoch || signal.aborted;
    await this.waitForDbHydration(scopeKey ?? getCurrentCommunityScopeKey());
    if (isStale()) return;

    const p = this.progress;
    const now = Math.floor(Date.now() / 1000);
    const today = midnight(now);
    p.phase = "loading";
    p.probing = false;
    p.error = null;
    p.daysDone = 0;
    p.eventsFetched = 0;

    const buildWantList = (): WantDay[] => {
      const list: WantDay[] = [];
      for (let i = 1; i < MAX_DAYS; i++) {
        const start = midnight(now, i);
        if (this.first != null && start < this.first) break;
        const end = midnight(start + 86400 + 7200);
        const settled = end + SETTLE < now;
        if (!settled || !this.cached.has(start)) {
          list.push({ start, end, settled });
        }
      }
      return list;
    };

    let want = buildWantList();
    p.daysWanted = want.length;
    p.first = this.first;
    p.frontierSec = want.length > 0 ? want[0].end : (this.first ?? today);
    this.emit();

    // Fast path: everything back to known `first` is already cached in v7.
    if (this.first != null && want.length === 0) {
      p.frontierSec = this.first;
      p.phase = "done";
      this.emit();
      return;
    }

    // Wait for either the Firehose WebSocket or Buzz's relay session to be ready.
    let probeErr: string | null = null;
    for (let i = 0; ; i++) {
      if (isStale()) return;
      if (isFirehoseLive() || getRelayState().status === "live") {
        try {
          await queryEvents({ kinds: [9], since: today, limit: 1 }, { timeoutMs: 12_000, signal });
          if (isStale()) return;
          probeErr = null;
          break;
        } catch (err) {
          if (isStale()) return;
          probeErr = err instanceof Error ? err.message : String(err);
          if (i >= 3) {
            p.phase = "failed";
            p.error = probeErr;
            this.emit();
            return;
          }
        }
      }
      if (i > 20) {
        if (isStale()) return;
        p.phase = "failed";
        p.error = probeErr ?? "Relay is not ready";
        this.emit();
        return;
      }
      await sleep(1200, signal);
    }

    // Discover the exact earliest day on the relay first (~1-3 parallel round-trips) so Pulsar
    // immediately draws the full flat-baseline scaffold and skips scanning empty history.
    if (this.first == null) {
      p.probing = true;
      this.emit();
      const discovered = await this.probeEarliestDay(now, signal);
      if (isStale()) return;
      p.probing = false;
      if (discovered != null) {
        this.first = discovered;
        p.first = discovered;
        want = buildWantList();
        p.daysWanted = want.length;
      }
      p.frontierSec = want.length > 0 ? want[0].end : (this.first ?? today);
      this.emit();
    }

    if (want.length === 0) {
      this.save(scopeKey ?? getCurrentCommunityScopeKey(), new Map());
      p.frontierSec = this.first ?? today;
      p.phase = "done";
      this.emit();
      return;
    }

    // Group contiguous missing days (newest -> oldest) into compact chunks:
    // - First 4 chunks: 1 day each so the frontier sweeps smoothly with zero head-of-line blocking
    // - Next chunks (up to 30 days back): 2 days each
    // - Older sparse chunks: 3 days each (coalesces quiet weekends without trapping a worker)
    const chunkStates: ChunkState[] = [];
    {
      let i = 0;
      while (i < want.length) {
        const chunkIdx = chunkStates.length;
        const maxSize = chunkIdx < 4 ? 1 : i < 30 ? 2 : 3;
        const days: WantDay[] = [want[i]];
        i++;
        while (days.length < maxSize && i < want.length) {
          const prev = days[days.length - 1];
          const next = want[i];
          if (next.end !== prev.start) break;
          days.push(next);
          i++;
        }
        const chunkStart = days[days.length - 1].start;
        const chunkEnd = days[0].end;
        chunkStates.push({
          days,
          chunkStart,
          chunkEnd,
          cursorSec: chunkEnd,
          done: false,
        });
      }
    }

    const computeFrontierSec = (): number => {
      let frontier = today;
      for (const ch of chunkStates) {
        if (ch.done) {
          frontier = Math.min(frontier, ch.chunkStart);
        } else {
          frontier = Math.min(frontier, ch.cursorSec);
          break;
        }
      }
      return frontier;
    };

    p.frontierSec = computeFrontierSec();
    this.emit();

    const s = salt();
    const activeScope = scopeKey ?? getCurrentCommunityScopeKey();
    let nextChunkIdx = 0;
    let consecutiveFailed = 0;
    let abortedTooManyFailures = false;
    let dirtySinceSave = 0;
    const dirtyRows = new Map<number, DayRow>();
    let lastSaveMs = Date.now();
    let consecutiveEmpties = 0;

    const maybeSave = (force = false) => {
      const nowMs = Date.now();
      if (force || dirtySinceSave >= 12 || nowMs - lastSaveMs >= SAVE_INTERVAL_MS) {
        if (dirtyRows.size > 0 || force) {
          const snapshot = new Map(dirtyRows);
          dirtyRows.clear();
          dirtySinceSave = 0;
          lastSaveMs = nowMs;
          this.save(activeScope, snapshot);
        }
      }
    };

    const recordCompletedDay = (day: WantDay, row: DayRow, cacheable = true) => {
      this.days.set(day.start, row);
      if (cacheable && day.settled) {
        this.cached.set(day.start, row);
        dirtyRows.set(day.start, row);
      }
      p.daysDone++;
      dirtySinceSave++;

      // Fallback early-stop only if `first` couldn't be probed ahead of time.
      if (this.first == null && row.total === 0 && day.start < today - 86400) {
        if (++consecutiveEmpties >= EMPTY_STOP) {
          const nonEmpty = [...this.days.values()].filter((d) => d.total > 0).map((d) => d.start);
          this.first = nonEmpty.length ? Math.min(...nonEmpty) : today;
          nextChunkIdx = chunkStates.length;
        }
      } else if (row.total > 0) {
        consecutiveEmpties = 0;
      }
    };

    const processChunk = async (chunk: ChunkState) => {
      try {
        // 1. Check Trace's IndexedDB day cache in parallel to avoid redundant relay traffic.
        const uncachedDays: WantDay[] = [];
        const traceHits = await Promise.all(
          chunk.days.map(async (day) => {
            try {
              const cached = await readCachedDay(localDayKeyFromSec(day.start), activeScope);
              return { day, cached };
            } catch {
              return { day, cached: null };
            }
          }),
        );
        if (isStale()) return;

        let hadTraceHit = false;
        const isBotTrace = createBotClassifier();
        for (const { day, cached } of traceHits) {
          if (cached && cached.events.length > 0) {
            const human5m = new Uint16Array(FINE_SLOTS);
            const agent5m = new Uint16Array(FINE_SLOTS);
            const humans = new Set<number>();
            const agents = new Set<number>();
            const seen = new Set<string>();
            const span5m = Math.max(1, (day.end - day.start) / FINE_SLOTS);
            let total = 0;
            for (const e of cached.events) {
              if (e.kind !== 9 || seen.has(e.id)) continue;
              if (e.created_at < day.start || e.created_at >= day.end) continue;
              seen.add(e.id);
              const slot5m = Math.min(FINE_SLOTS - 1, Math.max(0, Math.floor((e.created_at - day.start) / span5m)));
              const a = isAgentEvent(e) || isBotTrace(e.pubkey);
              (a ? agent5m : human5m)[slot5m] = Math.min(65535, (a ? agent5m : human5m)[slot5m] + 1);
              (a ? agents : humans).add(tag(e.pubkey, s));
              total++;
            }
            p.eventsFetched = (p.eventsFetched ?? 0) + total;
            recordCompletedDay(day, {
              start: day.start,
              human: downsample5mTo15m(human5m),
              agent: downsample5mTo15m(agent5m),
              human5m,
              agent5m,
              total,
              humans: [...humans],
              agents: [...agents],
            });
            hadTraceHit = true;
          } else {
            uncachedDays.push(day);
          }
        }

        if (uncachedDays.length === 0) {
          return;
        }

        if (hadTraceHit) {
          chunk.cursorSec = Math.min(chunk.cursorSec, uncachedDays[0].end);
          p.frontierSec = computeFrontierSec();
          maybeSave();
          this.scheduleEmit();
        }

        // 2. Partition remaining uncached days into contiguous sub-ranges and stream pages backwards,
        //    emitting partial day buckets & frontierSec on every page!
        const subRanges: WantDay[][] = [];
        for (const day of uncachedDays) {
          const lastGroup = subRanges[subRanges.length - 1];
          if (lastGroup && day.end === lastGroup[lastGroup.length - 1].start) {
            lastGroup.push(day);
          } else {
            subRanges.push([day]);
          }
        }

        for (const rangeDays of subRanges) {
          if (isStale() || abortedTooManyFailures) return;
          let fallbackDays: WantDay[] = rangeDays;

          // Fast path: aggregate kind:9 directly inside the Node firehose worker so only ~2 KB
          // day-bucket snapshots cross stdout IPC instead of megabytes of raw event JSON.
          if (isFirehoseLive()) {
            const subStart = rangeDays[rangeDays.length - 1].start;
            const dayByStart = new Map<number, WantDay>();
            for (const d of rangeDays) dayByStart.set(d.start, d);
            const completedStarts = new Set<number>();
            try {
              await firehoseAggregateDays({
                days: rangeDays.map((d) => ({ start: d.start, end: d.end })),
                salt: s,
                botPubkeys: getKnownBotPubkeys(),
                timeoutMs: PAGE_TIMEOUT_MS,
                signal,
                onPage: (page) => {
                  if (isStale()) return;
                  consecutiveFailed = 0;
                  p.error = null;
                  p.eventsFetched = (p.eventsFetched ?? 0) + page.eventsFetched;
                  for (const u of page.days) {
                    const wantDay = dayByStart.get(u.start);
                    if (!wantDay || completedStarts.has(u.start)) continue;
                    const human5m =
                      u.empty || !u.human5m ? new Uint16Array(FINE_SLOTS) : Uint16Array.from(u.human5m);
                    const agent5m =
                      u.empty || !u.agent5m ? new Uint16Array(FINE_SLOTS) : Uint16Array.from(u.agent5m);
                    const row: DayRow = {
                      start: u.start,
                      human: downsample5mTo15m(human5m),
                      agent: downsample5mTo15m(agent5m),
                      human5m,
                      agent5m,
                      total: u.total,
                      humans: u.humans ? [...u.humans] : [],
                      agents: u.agents ? [...u.agents] : [],
                    };
                    if (u.completed) {
                      completedStarts.add(u.start);
                      recordCompletedDay(wantDay, row);
                    } else {
                      this.days.set(u.start, row);
                    }
                  }
                  chunk.cursorSec = Math.max(subStart, Math.min(chunk.cursorSec, page.cursorSec));
                  p.frontierSec = computeFrontierSec();
                  maybeSave();
                  this.scheduleEmit();
                },
              });
              if (isStale()) return;
              // Ensure any unemitted day in the range (e.g. if worker completed cleanly with 0 pages) is finalized.
              for (const d of rangeDays) {
                if (!completedStarts.has(d.start)) {
                  const empty5m = new Uint16Array(FINE_SLOTS);
                  recordCompletedDay(d, {
                    start: d.start,
                    human: new Uint16Array(SLOTS),
                    agent: new Uint16Array(SLOTS),
                    human5m: empty5m,
                    agent5m: new Uint16Array(FINE_SLOTS),
                    total: 0,
                    humans: [],
                    agents: [],
                  });
                }
              }
              continue;
            } catch (err) {
              if (isStale()) return;
              p.error = err instanceof Error ? err.message : String(err);
              fallbackDays = rangeDays.filter((d) => !completedStarts.has(d.start));
              if (!fallbackDays.length) continue;
            }
          }

          const subStart = fallbackDays[fallbackDays.length - 1].start;
          const subEnd = fallbackDays[0].end;
          const accs: DayAcc[] = fallbackDays.map((day) => ({
            start: day.start,
            end: day.end,
            settled: day.settled,
            span5m: Math.max(1, (day.end - day.start) / FINE_SLOTS),
            human5m: new Uint16Array(FINE_SLOTS),
            agent5m: new Uint16Array(FINE_SLOTS),
            humans: new Set<number>(),
            agents: new Set<number>(),
            total: 0,
            touched: false,
            finalized: false,
          }));

          let until = subEnd - 1;
          const seen = new Set<string>();

          for (;;) {
            if (isStale() || abortedTooManyFailures) return;
            const requestedLimit = isFirehoseLive() ? FIREHOSE_READ_LIMIT : MAX_READ_LIMIT;
            let got: readonly import("./relay-bridge").NostrEvent[] | null = null;
            let lastErr: string | null = null;

            for (let attempt = 0; attempt < 3 && !got; attempt++) {
              if (isStale()) return;
              if (attempt) await sleep(600 * attempt, signal);
              if (isStale()) return;
              try {
                got = await queryEvents(
                  { kinds: [9], since: subStart, until, limit: requestedLimit },
                  { timeoutMs: PAGE_TIMEOUT_MS, signal },
                );
              } catch (err) {
                if (isStale()) return;
                lastErr = err instanceof Error ? err.message : String(err);
              }
            }
            if (isStale()) return;

            if (!got) {
              // Publish any partial progress we already collected (without caching incomplete days),
              // then bail cleanly so the `finally` block advances `chunk.done` and never deadlocks frontierSec!
              p.error = lastErr;
              consecutiveFailed++;
              if (consecutiveFailed >= 8) {
                abortedTooManyFailures = true;
              }
              for (let k = 0; k < accs.length; k++) {
                const d = accs[k];
                if (!d.finalized && d.touched) {
                  this.days.set(d.start, snapshotDayAcc(d));
                  d.touched = false;
                }
              }
              return;
            }

            consecutiveFailed = 0;
            p.error = null;

            let oldest = Infinity;
            let fresh = 0;
            const pageIds = new Set<string>();
            const isBotPage = createBotClassifier();

            for (const e of got) {
              if (e.kind !== 9) continue;
              pageIds.add(e.id);
              if (e.created_at < oldest) oldest = e.created_at;
              if (seen.has(e.id)) continue;
              fresh++;
              if (e.created_at < subStart || e.created_at >= subEnd) continue;
              for (let k = 0; k < accs.length; k++) {
                const d = accs[k];
                if (e.created_at >= d.start && e.created_at < d.end) {
                  const slot5m = Math.min(FINE_SLOTS - 1, Math.max(0, Math.floor((e.created_at - d.start) / d.span5m)));
                  const a = isAgentEvent(e) || isBotPage(e.pubkey);
                  const arr = a ? d.agent5m : d.human5m;
                  arr[slot5m] = Math.min(65535, arr[slot5m] + 1);
                  (a ? d.agents : d.humans).add(tag(e.pubkey, s));
                  d.total++;
                  d.touched = true;
                  break;
                }
              }
            }

            p.eventsFetched = (p.eventsFetched ?? 0) + fresh;

            // If Firehose fell back to HTTP mid-call, `queryEvents` caps at MAX_READ_LIMIT (500).
            // Never mistake a full 500-event HTTP fallback page for the last page of a 1000-limit request.
            const effectivePageFull =
              got.length >= requestedLimit || (requestedLimit > MAX_READ_LIMIT && got.length === MAX_READ_LIMIT);
            const isLastPage = !effectivePageFull || fresh === 0 || !Number.isFinite(oldest);
            const nextUntil = isLastPage ? subStart - 1 : oldest === until ? oldest - 1 : oldest;

            // Publish live partial buckets & persist any days whose start has been passed!
            for (let k = 0; k < accs.length; k++) {
              const d = accs[k];
              const completedNow = !d.finalized && (isLastPage || nextUntil < d.start);
              if (d.touched || completedNow) {
                const row = snapshotDayAcc(d);
                d.touched = false;
                if (completedNow) {
                  d.finalized = true;
                  recordCompletedDay({ start: d.start, end: d.end, settled: d.settled }, row);
                } else {
                  this.days.set(d.start, row);
                }
              }
            }

            chunk.cursorSec = isLastPage ? subStart : Math.max(subStart, Math.min(chunk.cursorSec, nextUntil));
            p.frontierSec = computeFrontierSec();
            maybeSave();
            this.scheduleEmit();

            if (isLastPage || nextUntil < subStart) break;
            seen.clear();
            pageIds.forEach((id) => seen.add(id));
            until = nextUntil;
          }
        }
      } finally {
        // ALWAYS mark the chunk done on exit (unless aborted) so one transient failure can NEVER
        // deadlock `computeFrontierSec()` or freeze the backwards plotter cursor.
        if (!isStale()) {
          chunk.cursorSec = chunk.chunkStart;
          chunk.done = true;
          p.frontierSec = computeFrontierSec();
          maybeSave();
          this.scheduleEmit();
        }
      }
    };

    // Bounded worker pool: 2 workers always active on HTTP, 3 workers when Firehose WebSocket is live.
    // Keeps the relay well below subscription/rate caps while pipelining 3 concurrent 1,000-event streams.
    const maxWorkers = Math.min(3, chunkStates.length);
    const worker = async (workerId: number) => {
      while (!isStale() && !abortedTooManyFailures) {
        if (nextChunkIdx >= chunkStates.length) break;
        if (workerId >= 2 && !isFirehoseLive()) {
          await sleep(250, signal);
          continue;
        }
        const idx = nextChunkIdx++;
        if (idx >= chunkStates.length) break;
        await processChunk(chunkStates[idx]);
      }
    };

    await Promise.all(Array.from({ length: maxWorkers }, (_, idx) => worker(idx)));
    if (isStale()) return;

    maybeSave(true);
    p.first = this.first;
    p.probing = false;
    p.frontierSec = abortedTooManyFailures ? computeFrontierSec() : (this.first ?? chunkStates[chunkStates.length - 1].chunkStart);
    p.phase = abortedTooManyFailures ? "failed" : "done";
    this.emit();
  }

  clearCache(): void {
    this.abort();
    try {
      localStorage.removeItem(LEGACY_CACHE);
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith(CACHE_PREFIX) || k.startsWith(PREV_CACHE_PREFIX))) keysToRemove.push(k);
      }
      for (const k of keysToRemove) localStorage.removeItem(k);
    } catch {
      // Storage unavailable.
    }
    this.days.clear();
    this.cached.clear();
    this.first = null;
    this.loaded = false;
    this.loadedScopeKey = null;
    this.dbHydrationPromise = null;
    this.dbHydrationScopeKey = null;
    void clearDayHistoryDb();
    this.progress = {
      phase: "idle",
      daysDone: 0,
      daysWanted: 0,
      eventsFetched: 0,
      first: null,
      frontierSec: null,
    };
    this.emit();
    // If any visualization (like Pulsar or Coronagraph) is currently mounted, immediately
    // restart a fresh backfill sweep rather than leaving the view stuck in "idle".
    if (this.listeners.size > 0) {
      void this.ensure();
    }
  }
}

export const dayHistory = new History();
