import { expect, it, vi } from "vitest";
import { buildConnectomeGraph } from "./art-connectome-model";
import { midnight } from "./art-drafting-lib";
import { buildPulsarSeries, type PulsarSeriesCache } from "./art-pulsar-model";
import { TodayStore } from "./observer/today-store";
import type { RelayObserver } from "./observer/types";
import { emitLiveEvents, resetLiveDedup, subscribeLive, type NostrEvent } from "./relay-bridge";
import workerSource from "./firehose-worker.cjs?raw";

function event(i: number, kind = 9): NostrEvent {
  return {
    id: i.toString(16).padStart(64, "0"),
    pubkey: "a".repeat(64),
    tags: [["h", "channel"]],
    content: "",
    created_at: Math.floor(Date.now() / 1000),
    kind,
  };
}

it("keeps FIFO order through bridge wraparound, repeated presence and reset", () => {
  resetLiveDedup();
  const ids: string[] = [];
  const off = subscribeLive((events) => {
    for (const e of events) ids.push(e.id);
  });
  try {
    emitLiveEvents(Array.from({ length: 16_384 }, (_, i) => event(i)));
    ids.length = 0;
    emitLiveEvents([event(0), event(1, 20001), event(1, 20001), event(16_384), event(1), event(0), event(1)]);
    expect(ids).toEqual([1, 1, 16_384, 0, 1].map((i) => event(i).id));
    resetLiveDedup();
    ids.length = 0;
    emitLiveEvents([event(1), event(1)]);
    expect(ids).toEqual([event(1).id]);
  } finally {
    off();
    resetLiveDedup();
  }
});

it("evicts exactly the oldest worker ID at capacity and forgets prior scope IDs", () => {
  const load = new Function("require", "process", "onCommand", "emit", "setTimeout",
    workerSource + "\nreturn firehose;");
  const worker = load(() => ({ existsSync: () => false, join: () => "", homedir: () => "" }),
    { env: {} }, () => {}, () => {}, () => 0);
  for (let i = 0; i < 50_000; i++) worker.onLive(event(i));
  for (const i of [0, 50_000, 1, 0, 1]) worker.onLive(event(i));
  expect(worker.liveQueue.map((e: NostrEvent) => e.id)).toEqual([50_000, 0, 1].map((i) => event(i).id));
  expect(worker.seen.size).toBe(50_000);
  worker.resetLiveIds();
  worker.onLive(event(1));
  expect(worker.seen.size).toBe(1);
  expect(worker.liveQueue).toHaveLength(4);
});

it("delivers only new events between ready snapshots and clears pending additions on reset", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 9, 1, 12));
  let live!: (batch: readonly NostrEvent[]) => void;
  const store = new TodayStore({
    subscribeLive: (cb: typeof live) => { live = cb; return () => {}; },
    subscribeState: () => () => {},
    getState: () => ({ firehose: { status: "live" }, relay: { status: "live" } }),
    queryEventsPaged: async () => [event(1)],
  } as unknown as RelayObserver);
  const changes = vi.fn();
  const off = store.subscribe(changes);
  try {
    await store.ensure();
    expect(store.getSnapshot().messageCount).toBe(1);
    changes.mockClear();
    const second = event(2);
    const third = event(3, 1111);
    live([event(1), second]);
    live([second, third]);
    vi.advanceTimersByTime(125);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(changes).toHaveBeenCalledWith([second, third]);
    live([event(4)]);
    store.reset();
    vi.advanceTimersByTime(125);
    expect(changes).toHaveBeenCalledTimes(2);
    expect(changes).toHaveBeenLastCalledWith(undefined);
    expect(store.getSnapshot().messageCount).toBe(0);
  } finally {
    off();
    store.abort();
    vi.useRealTimers();
  }
});

it("shares only unchanged Pulse profiles while recomputing ranks, windows and rollover", () => {
  const cache: PulsarSeriesCache = new Map();
  const nowSec = new Date(2026, 10, 1, 12).getTime() / 1000;
  const day = (back: number, total: number) => ({
    start: midnight(nowSec, back),
    human: Uint16Array.of(total),
    agent: Uint16Array.of(0),
    humans: [back, 99], agents: [99], total,
  });
  const historyDays = [day(12, 12), day(1, 4)];
  const params = { historyDays, todayRow: day(0, 1), nowSec, order: "newest-front" as const };
  const first = buildPulsarSeries(params, cache);
  const next = { ...params, todayRow: day(0, 100) };
  const second = buildPulsarSeries(next, cache);
  expect(second).toEqual(buildPulsarSeries(next));
  expect(first.days[0].profile).toBe(second.days[0].profile);
  expect(first.days.at(-1)!.profile).not.toBe(second.days.at(-1)!.profile);
  expect(first.days.at(-1)!.rank).toBe(3);
  expect(second.days.at(-1)!.rank).toBe(1);
  for (const change of [
    { earliestStartSec: midnight(nowSec, 30), historyDays: [day(12, 9), day(8, 3)] },
    { grain: "day" as const, order: "oldest-front" as const },
    { grain: "day" as const, nowSec: midnight(nowSec, -1), windowCount: 2 },
    { historyDays: [], todayRow: null },
  ]) {
    const input = { ...next, ...change };
    const result = buildPulsarSeries(input, cache);
    expect(result).toEqual(buildPulsarSeries(input));
    expect(cache.size).toBe(result.days.length);
  }
});

it("preserves missing parents, cycles, explicit roots and the 48-hop Trace limit", () => {
  const reply = (i: number, parent: number, ts = i) => ({
    ...event(i), created_at: ts, tags: [["h", "channel"], ["e", event(parent).id, "", "reply"]],
  });
  const explicit = reply(80, 3);
  explicit.tags.push(["e", event(42).id, "", "root"]);
  const resolveProfile = vi.fn(() => ({ name: "actor", isAgent: false }));
  const graph = buildConnectomeGraph([
    ...Array.from({ length: 55 }, (_, i) => reply(i + 1, i)),
    reply(70, 71, 70), reply(71, 70, 70), explicit, reply(81, 80),
  ], { nowMs: 100000, typingSignals: [], resolveChannelName: (id) => id, resolveProfile });
  const node = (i: number) => graph.eventById.get(event(i).id)!;
  expect(node(1).threadId).toBe(event(0).id);
  expect(node(55)).toMatchObject({ threadId: event(1).id, depth: 48, cascadeRootId: event(7).id });
  expect(node(70).threadId).toBe(event(71).id);
  expect(node(71).threadId).toBe(event(70).id);
  expect(node(81).threadId).toBe(event(42).id);
  expect(resolveProfile).toHaveBeenCalledTimes(1);
});
