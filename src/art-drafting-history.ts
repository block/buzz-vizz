// The relay's whole chat history (kind 9), reduced to per-day, per-quarter-hour counts of people
// and agents, for Coronagraph. Finished days are cached locally as counts only (never ids or text).
import {
  FIREHOSE_READ_LIMIT,
  getCurrentCommunityScopeKey,
  getRelayState,
  isAgentEvent,
  isFirehoseLive,
  MAX_READ_LIMIT,
  peekProfile,
  queryEvents,
  queryEventsPaged,
  subscribeFirehoseState,
} from "./relay-bridge";
import { midnight } from "./art-drafting-lib";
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
  first: number | null;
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
  progress: HistoryProgress = { phase: "idle", daysDone: 0, daysWanted: 0, first: null };

  private ensureCache() {
    const scopeKey = getCurrentCommunityScopeKey();
    if (this.loaded && this.loadedScopeKey === scopeKey) return;
    if (this.loadedScopeKey !== scopeKey) {
      this.days.clear();
      this.cached.clear();
      this.first = null;
      this.progress = { phase: "idle", daysDone: 0, daysWanted: 0, first: null };
    }
    this.loaded = true;
    this.loadedScopeKey = scopeKey;
    const storageKey = cacheKeyForScope(scopeKey, CACHE_PREFIX);
    if (!storageKey) return;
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
    // 2. Load authoritative v7 (5m) cache on top.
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
        }
      }
      this.progress.first = this.first;
    } catch {
      // Ignore corrupt cache.
    }
  }

  private save(scopeKey: string | null) {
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
    this.listeners.forEach((l) => l());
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
    this.progress = { phase: "idle", daysDone: 0, daysWanted: 0, first: null };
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
   * Fast binary-search probe for the earliest day with kind 9 history (within MAX_DAYS).
   * Takes 1 query if history spans >= MAX_DAYS, or at most ~8 tiny `limit: 1` queries otherwise.
   */
  private async probeEarliestDay(now: number, signal: AbortSignal): Promise<number | null> {
    const today = midnight(now);
    const oldestIdx = MAX_DAYS - 1;
    const oldestStart = midnight(now, oldestIdx);

    const hasEventAtOrBefore = async (untilSec: number): Promise<number | null> => {
      const got = await queryEvents(
        { kinds: [9], until: untilSec, limit: 1 },
        { timeoutMs: 12_000, signal },
      );
      let earliest = Infinity;
      for (const e of got) {
        if (e.kind === 9 && e.created_at <= untilSec && e.created_at < earliest) {
          earliest = e.created_at;
        }
      }
      return Number.isFinite(earliest) ? earliest : null;
    };

    try {
      // Shortcut: if any event exists on or before MAX_DAYS-1 ago, we're done in 1 query.
      const oldestEnd = midnight(now, oldestIdx - 1) - 1;
      const hitOldest = await hasEventAtOrBefore(oldestEnd);
      if (signal.aborted) return null;
      if (hitOldest !== null) return oldestStart;

      // Binary search day index in [0, oldestIdx] where hi has NO events at or before day hi.
      let lo = 0;
      let hi = oldestIdx;
      let bestStart: number | null = null;

      while (hi - lo > 1) {
        if (signal.aborted) return null;
        const mid = Math.floor((lo + hi) / 2);
        const dayEnd = midnight(now, mid - 1) - 1;
        const foundTs = await hasEventAtOrBefore(dayEnd);
        if (signal.aborted) return null;
        if (foundTs !== null) {
          const foundStart = Math.max(oldestStart, midnight(foundTs));
          bestStart = bestStart === null ? foundStart : Math.min(bestStart, foundStart);
          const foundDaysAgo = Math.min(hi - 1, Math.max(mid, Math.round((today - foundStart) / 86400)));
          lo = foundDaysAgo;
        } else {
          hi = mid;
        }
      }
      return bestStart ?? today;
    } catch (err) {
      if (signal.aborted) return null;
      // Non-fatal: fall back to full sequential scan if probe fails.
      return null;
    }
  }

  private async run(epoch: number, signal: AbortSignal, scopeKey: string | null) {
    const isStale = () => epoch !== this.runEpoch || signal.aborted;
    const p = this.progress;
    const now = Math.floor(Date.now() / 1000);
    const today = midnight(now);
    p.phase = "loading";
    p.probing = false;
    p.error = null;
    p.daysDone = 0;

    const buildWantList = (): number[] => {
      const list: number[] = [];
      for (let i = 1; i < MAX_DAYS; i++) {
        const start = midnight(now, i);
        if (this.first != null && start < this.first) break;
        const settled = midnight(start + 86400 + 7200) + SETTLE < now;
        if (!settled || !this.cached.has(start)) list.push(start);
      }
      return list;
    };

    let want = buildWantList();
    p.daysWanted = want.length;
    p.first = this.first;
    this.emit();

    // Fast path: everything back to known `first` is already cached in v7.
    if (this.first != null && want.length === 0) {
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
          await queryEvents({ kinds: [9], since: today, limit: 1 }, { timeoutMs: 15_000, signal });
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
      await sleep(1500, signal);
    }

    // Discover the exact earliest day on the relay first (~1-8 tiny limit:1 queries) so Pulsar
    // can immediately draw the full flat-baseline scaffold and we skip scanning empty history.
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
      this.emit();
    }

    if (want.length === 0) {
      this.save(scopeKey ?? getCurrentCommunityScopeKey());
      p.phase = "done";
      this.emit();
      return;
    }

    // Fetch missing days in reverse chronological order (newest -> oldest) with bounded parallelism
    // and batched localStorage writes so backfill is fast and streams cleanly up the timeline.
    const concurrency = isFirehoseLive() ? 4 : 2;
    let nextIdx = 0;
    let consecutiveFailed = 0;
    let abortedTooManyFailures = false;
    let dirtySinceSave = 0;
    let lastSaveMs = Date.now();
    let consecutiveEmpties = 0;

    const worker = async () => {
      while (!isStale() && !abortedTooManyFailures) {
        const idx = nextIdx++;
        if (idx >= want.length) break;
        const start = want[idx];
        const end = midnight(start + 86400 + 7200);
        let row: DayRow | null = null;
        let lastErr: string | null = null;
        for (let attempt = 0; attempt < 3 && !row; attempt++) {
          if (isStale()) return;
          if (attempt) await sleep(1500 * attempt, signal);
          if (isStale()) return;
          try {
            row = await this.fetchDay(start, end, signal, scopeKey);
          } catch (err) {
            if (isStale()) return;
            lastErr = err instanceof Error ? err.message : String(err);
          }
        }
        if (isStale()) return;
        if (!row) {
          p.error = lastErr;
          consecutiveFailed++;
          if (consecutiveFailed >= 10) {
            abortedTooManyFailures = true;
            break;
          }
          await sleep(Math.min(10_000, 1500 * consecutiveFailed), signal);
          continue;
        }
        consecutiveFailed = 0;
        p.error = null;
        this.days.set(start, row);
        if (end + SETTLE < now) this.cached.set(start, row);
        p.daysDone++;
        dirtySinceSave++;

        // Fallback early-stop only if `first` couldn't be probed ahead of time.
        if (this.first == null && row.total === 0 && start < today - 86400) {
          if (++consecutiveEmpties >= EMPTY_STOP) {
            const nonEmpty = [...this.days.values()].filter((d) => d.total > 0).map((d) => d.start);
            this.first = nonEmpty.length ? Math.min(...nonEmpty) : today;
            nextIdx = want.length;
          }
        } else if (row.total > 0) {
          consecutiveEmpties = 0;
        }

        const nowMs = Date.now();
        if (dirtySinceSave >= 6 || nowMs - lastSaveMs >= 1500) {
          dirtySinceSave = 0;
          lastSaveMs = nowMs;
          this.save(scopeKey ?? getCurrentCommunityScopeKey());
        }
        this.emit();
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, want.length) }, () => worker()));
    if (isStale()) return;

    this.save(scopeKey ?? getCurrentCommunityScopeKey());
    p.first = this.first;
    p.probing = false;
    p.phase = abortedTooManyFailures ? "failed" : "done";
    this.emit();
  }

  private async fetchSlice(
    dayStart: number,
    dayEnd: number,
    sliceStart: number,
    sliceEnd: number,
    s: string,
    signal: AbortSignal,
  ) {
    const human5m = new Uint16Array(FINE_SLOTS);
    const agent5m = new Uint16Array(FINE_SLOTS);
    const humans = new Set<number>();
    const agents = new Set<number>();
    let total = 0;
    let until = sliceEnd;
    const seen = new Set<string>();
    const span5m = (dayEnd - dayStart) / FINE_SLOTS;
    for (;;) {
      if (signal.aborted) throw new Error("Aborted");
      const pageLimit = isFirehoseLive() ? FIREHOSE_READ_LIMIT : MAX_READ_LIMIT;
      const got = await queryEvents(
        { kinds: [9], since: sliceStart, until, limit: pageLimit },
        { timeoutMs: 30_000, signal },
      );
      let oldest = Infinity;
      let fresh = 0;
      const ids = new Set<string>();
      for (const e of got) {
        ids.add(e.id);
        if (e.created_at < oldest) oldest = e.created_at;
        if (seen.has(e.id)) continue;
        fresh++;
        const slot5m = Math.min(FINE_SLOTS - 1, Math.max(0, Math.floor((e.created_at - dayStart) / span5m)));
        const a = isAgentEvent(e) || !!peekProfile(e.pubkey)?.bot;
        (a ? agent5m : human5m)[slot5m] = Math.min(65535, (a ? agent5m : human5m)[slot5m] + 1);
        (a ? agents : humans).add(tag(e.pubkey, s));
        total++;
      }
      if (got.length < pageLimit || fresh === 0 || !Number.isFinite(oldest)) break;
      until = oldest === until ? oldest - 1 : oldest;
      seen.clear();
      ids.forEach((id) => seen.add(id));
      if (until < sliceStart) break;
    }
    return { human5m, agent5m, humans, agents, total };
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
    this.progress = { phase: "idle", daysDone: 0, daysWanted: 0, first: null };
    this.emit();
  }

  private async fetchDay(start: number, end: number, signal: AbortSignal, scopeKey: string | null): Promise<DayRow> {
    const s = salt();
    // Reuse Trace's persisted IndexedDB day events when available so we avoid a duplicate relay fetch.
    try {
      const traceCached = await readCachedDay(localDayKeyFromSec(start), scopeKey);
      if (signal.aborted) throw new Error("Aborted");
      if (traceCached && traceCached.events.length > 0) {
        const human5m = new Uint16Array(FINE_SLOTS);
        const agent5m = new Uint16Array(FINE_SLOTS);
        const humans = new Set<number>();
        const agents = new Set<number>();
        const seen = new Set<string>();
        const span5m = (end - start) / FINE_SLOTS;
        let total = 0;
        for (const e of traceCached.events) {
          if (e.kind !== 9 || seen.has(e.id)) continue;
          if (e.created_at < start || e.created_at >= end) continue;
          seen.add(e.id);
          const slot5m = Math.min(FINE_SLOTS - 1, Math.max(0, Math.floor((e.created_at - start) / span5m)));
          const a = isAgentEvent(e) || !!peekProfile(e.pubkey)?.bot;
          (a ? agent5m : human5m)[slot5m] = Math.min(65535, (a ? agent5m : human5m)[slot5m] + 1);
          (a ? agents : humans).add(tag(e.pubkey, s));
          total++;
        }
        return {
          start,
          human: downsample5mTo15m(human5m),
          agent: downsample5mTo15m(agent5m),
          human5m,
          agent5m,
          total,
          humans: [...humans],
          agents: [...agents],
        };
      }
    } catch (err) {
      if (signal.aborted) throw err;
      // Fall through to relay query if IndexedDB is unavailable.
    }
    // Fast path when Firehose WebSocket is live: a single worker-side paged query per day avoids
    // 4× redundant REQ/EOSE round-trips on quiet days and pages internally at 1,000 events/page.
    if (isFirehoseLive()) {
      const events = await queryEventsPaged(
        { kinds: [9], since: start, until: end - 1 },
        { maxEvents: 50_000, timeoutMs: 45_000, signal },
      );
      if (signal.aborted) throw new Error("Aborted");
      const human5m = new Uint16Array(FINE_SLOTS);
      const agent5m = new Uint16Array(FINE_SLOTS);
      const humans = new Set<number>();
      const agents = new Set<number>();
      const seen = new Set<string>();
      const span5m = (end - start) / FINE_SLOTS;
      let total = 0;
      for (const e of events) {
        if (e.kind !== 9 || seen.has(e.id)) continue;
        if (e.created_at < start || e.created_at >= end) continue;
        seen.add(e.id);
        const slot5m = Math.min(FINE_SLOTS - 1, Math.max(0, Math.floor((e.created_at - start) / span5m)));
        const a = isAgentEvent(e) || !!peekProfile(e.pubkey)?.bot;
        (a ? agent5m : human5m)[slot5m] = Math.min(65535, (a ? agent5m : human5m)[slot5m] + 1);
        (a ? agents : humans).add(tag(e.pubkey, s));
        total++;
      }
      return {
        start,
        human: downsample5mTo15m(human5m),
        agent: downsample5mTo15m(agent5m),
        human5m,
        agent5m,
        total,
        humans: [...humans],
        agents: [...agents],
      };
    }
    const SLICES = 2;
    const step = Math.ceil((end - start) / SLICES);
    const slices = await Promise.all(
      Array.from({ length: SLICES }, (_, i) => {
        const s0 = start + i * step;
        const s1 = Math.min(end - 1, start + (i + 1) * step - 1);
        return s0 <= s1 ? this.fetchSlice(start, end, s0, s1, s, signal) : null;
      }),
    );
    const human5m = new Uint16Array(FINE_SLOTS);
    const agent5m = new Uint16Array(FINE_SLOTS);
    const humans = new Set<number>();
    const agents = new Set<number>();
    let total = 0;
    for (const sl of slices) {
      if (!sl) continue;
      total += sl.total;
      for (let i = 0; i < FINE_SLOTS; i++) {
        human5m[i] = Math.min(65535, human5m[i] + sl.human5m[i]);
        agent5m[i] = Math.min(65535, agent5m[i] + sl.agent5m[i]);
      }
      sl.humans.forEach((h) => humans.add(h));
      sl.agents.forEach((a) => agents.add(a));
    }
    return {
      start,
      human: downsample5mTo15m(human5m),
      agent: downsample5mTo15m(agent5m),
      human5m,
      agent5m,
      total,
      humans: [...humans],
      agents: [...agents],
    };
  }
}

export const dayHistory = new History();
