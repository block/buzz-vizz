// Client wrapper for Buzz Vizz's bundled Node WebSocket firehose process (ctx.host.spawn("firehose")).
// Streams live Nostr events from all public channels and serves fast paginated WebSocket queries.
import type { Host } from "@buzz/author";
import { React } from "./react";
import type { NostrEvent, ReadFilter } from "./relay-bridge";
import workerSource from "./firehose-worker.cjs?raw";

type HostProcess = Awaited<ReturnType<NonNullable<Host["spawn"]>>>;

export type FirehoseStatus =
  | "unavailable"
  | "starting"
  | "unpaired"
  | "pairing"
  | "connecting"
  | "authenticating"
  | "live"
  | "offline"
  | "error";

export type FirehoseState = {
  available: boolean;
  status: FirehoseStatus;
  channels: number;
  pubkey: string | null;
  error: string | null;
  paired: boolean;
  /** Wall-clock ms when the direct firehose delivered its first live event batch after entering "live". */
  firstEventAt: number | null;
  /** Wall-clock ms when the direct firehose reached full-density flow (presence kind 20001 seen + >= 25 live events). */
  readyAt: number | null;
};

const FIREHOSE_READY_MIN_EVENTS = 25;

const INITIAL_STATE: FirehoseState = {
  available: false,
  status: "unavailable",
  channels: 0,
  pubkey: null,
  error: null,
  paired: false,
  firstEventAt: null,
  readyAt: null,
};

let state: FirehoseState = INITIAL_STATE;
let firehoseLiveEvents = 0;
let firehosePresenceSeen = false;
const stateListeners = new Set<() => void>();
let proc: HostProcess | null = null;
let activeHost: Host | undefined = undefined;
let activeOnEvents: ((events: readonly NostrEvent[]) => void) | null = null;
let relayUrlGetter: (() => string | null) | null = null;
let viewerGetter: (() => string | null) | null = null;
let lastSentScope: string | null = null;
let activeRunId = 0;
let spawnPromise: Promise<HostProcess | null> | null = null;
let querySeq = 0;
const cacheClearedWaiters = new Set<() => void>();
const pendingQueries = new Map<
  string,
  {
    resolve: (events: readonly NostrEvent[]) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();

function setState(patch: Partial<FirehoseState>) {
  const next: FirehoseState = { ...state, ...patch };
  if (
    next.available === state.available &&
    next.status === state.status &&
    next.channels === state.channels &&
    next.pubkey === state.pubkey &&
    next.error === state.error &&
    next.paired === state.paired &&
    next.firstEventAt === state.firstEventAt &&
    next.readyAt === state.readyAt
  ) {
    return;
  }
  state = next;
  stateListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // isolate
    }
  });
}

export function getFirehoseState(): FirehoseState {
  return state;
}

export function isFirehoseLive(): boolean {
  return state.status === "live" && proc !== null;
}

export function subscribeFirehoseState(cb: () => void): () => void {
  stateListeners.add(cb);
  return () => {
    stateListeners.delete(cb);
  };
}

export function useFirehoseState(): FirehoseState {
  const [s, setS] = React.useState<FirehoseState>(() => getFirehoseState());
  React.useEffect(() => {
    setS(getFirehoseState());
    return subscribeFirehoseState(() => setS(getFirehoseState()));
  }, []);
  return s;
}

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function rejectAllPending(reason: string) {
  for (const [, p] of pendingQueries) {
    clearTimeout(p.timer);
    p.reject(new Error(reason));
  }
  pendingQueries.clear();
}

function sendCmd(obj: Record<string, unknown>): Promise<void> {
  if (!proc) return Promise.reject(new Error("Firehose process is not running"));
  return proc.write(`${JSON.stringify(obj)}\n`);
}

export function setFirehoseRelay(relayUrl: string | null, viewerPubkey?: string | null): void {
  if (!proc || !relayUrl) return;
  const viewer = viewerPubkey ?? viewerGetter?.() ?? null;
  const scopeKey = `${relayUrl}::${viewer ?? ""}`;
  if (scopeKey === lastSentScope) return;
  lastSentScope = scopeKey;
  void sendCmd(viewer ? { cmd: "start", relay: relayUrl, viewer } : { cmd: "start", relay: relayUrl }).catch(() => {});
}

export async function pairFirehose(relayUrl?: string): Promise<void> {
  if (!proc) {
    if (!activeHost?.spawn || !activeOnEvents) return;
    const spawned = await spawnFirehoseProcess(activeRunId, { sendInitialStart: false });
    if (!spawned) return;
  }
  const target = relayUrl ?? relayUrlGetter?.() ?? undefined;
  setState({ status: "pairing", error: null });
  await sendCmd(target ? { cmd: "pair", relay: target } : { cmd: "pair" });
}

export async function unpairFirehose(): Promise<void> {
  if (!proc) return;
  await sendCmd({ cmd: "unpair" });
}

export async function clearFirehoseCache(hostOverride?: Host): Promise<void> {
  if (proc) {
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        cacheClearedWaiters.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, 3000);
      cacheClearedWaiters.add(finish);
      void sendCmd({ cmd: "clearCache" }).catch(finish);
    });
    return;
  }

  const host = hostOverride ?? activeHost;
  if (!host?.spawn) return;

  // In Standby (or after worker exit), run a short one-shot clearCache worker command
  // so ~/.buzz-vizz/channels-cache.json is actually removed from disk.
  const b64 = toBase64Utf8(workerSource);
  let handle: HostProcess | null = null;
  try {
    await new Promise<void>((resolve) => {
      let finished = false;
      let buf = "";
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, 3000);
      void host
        .spawn!("firehose", {
          onStdout(chunk) {
            if (finished || !chunk) return;
            buf += chunk;
            const nl = buf.lastIndexOf("\n");
            if (nl === -1) return;
            const lines = buf.slice(0, nl).split("\n");
            buf = buf.slice(nl + 1);
            for (const line of lines) {
              if (!line.trim()) continue;
              try {
                const msg = JSON.parse(line) as { type?: string };
                if (msg.type === "cacheCleared") {
                  finish();
                  return;
                }
              } catch {
                // ignore non-JSON output
              }
            }
          },
        })
        .then(async (h) => {
          handle = h;
          if (finished) {
            await h.kill().catch(() => {});
            return;
          }
          await h.write(`${b64}\n`);
          await h.write(`${JSON.stringify({ cmd: "clearCache" })}\n`);
        })
        .catch(finish);
    });
  } finally {
    if (handle) {
      await (handle as HostProcess).kill().catch(() => {});
    }
  }
}

export function firehoseQuery(
  filter: ReadFilter,
  opts?: { max?: number; timeoutMs?: number; signal?: AbortSignal },
): Promise<readonly NostrEvent[]> {
  if (!isFirehoseLive() || !proc) {
    return Promise.reject(new Error("Firehose is not live"));
  }
  const id = `fh-${++querySeq}`;
  const timeoutMs = opts?.timeoutMs ?? 25_000;
  const effectiveMax = opts?.max ?? filter.limit ?? 1000;
  const pageSize = Math.max(1, Math.min(1000, filter.limit ?? 1000));
  const estPages = Math.max(1, Math.ceil(effectiveMax / pageSize));
  const ipcTimeoutMs = Math.min(120_000, timeoutMs * Math.min(4, estPages) + 4_000);
  return new Promise<readonly NostrEvent[]>((resolve, reject) => {
    const onAbort = () => {
      const entry = pendingQueries.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pendingQueries.delete(id);
      void sendCmd({ cmd: "cancelQuery", id }).catch(() => {});
      reject(new Error("Aborted"));
    };
    if (opts?.signal?.aborted) {
      reject(new Error("Aborted"));
      return;
    }
    opts?.signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      opts?.signal?.removeEventListener("abort", onAbort);
      pendingQueries.delete(id);
      void sendCmd({ cmd: "cancelQuery", id }).catch(() => {});
      reject(new Error("Firehose query timed out"));
    }, ipcTimeoutMs);

    pendingQueries.set(id, {
      resolve: (events) => {
        opts?.signal?.removeEventListener("abort", onAbort);
        resolve(events);
      },
      reject: (err) => {
        opts?.signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
      timer,
    });

    void sendCmd({
      cmd: "query",
      id,
      filter,
      max: effectiveMax,
      timeoutMs,
    }).catch((err) => {
      const entry = pendingQueries.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pendingQueries.delete(id);
      opts?.signal?.removeEventListener("abort", onAbort);
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

function spawnFirehoseProcess(
  runId: number,
  opts: { sendInitialStart: boolean },
): Promise<HostProcess | null> {
  if (proc) return Promise.resolve(proc);
  if (spawnPromise) return spawnPromise;
  const host = activeHost;
  const onEvents = activeOnEvents;
  if (!host?.spawn || !onEvents) return Promise.resolve(null);

  const bufChunks: string[] = [];
  let stderrTail = "";

  const handleLine = (line: string) => {
    if (runId !== activeRunId || !line.trim()) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (msg.type === "status") {
      const nextStatus = (msg.status as FirehoseStatus) ?? "offline";
      if (nextStatus !== "live") {
        firehoseLiveEvents = 0;
        firehosePresenceSeen = false;
      }
      setState({
        available: true,
        status: nextStatus,
        channels: typeof msg.channels === "number" ? msg.channels : state.channels,
        pubkey: typeof msg.pubkey === "string" ? msg.pubkey : state.pubkey,
        error: typeof msg.error === "string" ? msg.error : null,
        paired: Boolean(msg.paired),
        firstEventAt: nextStatus === "live" ? state.firstEventAt : null,
        readyAt: nextStatus === "live" ? state.readyAt : null,
      });
    } else if (msg.type === "events" && Array.isArray(msg.events)) {
      const evs = msg.events as readonly NostrEvent[];
      if (evs.length > 0 && state.status === "live") {
        const now = Date.now();
        firehoseLiveEvents += evs.length;
        if (!firehosePresenceSeen && evs.some((e) => e.kind === 20001)) {
          firehosePresenceSeen = true;
        }
        const patch: Partial<FirehoseState> = {};
        if (state.firstEventAt === null) patch.firstEventAt = now;
        if (
          state.readyAt === null &&
          firehosePresenceSeen &&
          firehoseLiveEvents >= FIREHOSE_READY_MIN_EVENTS
        ) {
          patch.readyAt = now;
        }
        if (patch.firstEventAt !== undefined || patch.readyAt !== undefined) {
          setState(patch);
        }
      }
      onEvents(evs);
    } else if (msg.type === "cacheCleared") {
      for (const cb of [...cacheClearedWaiters]) cb();
    } else if (msg.type === "queryResult" && typeof msg.id === "string") {
      const p = pendingQueries.get(msg.id);
      if (p) {
        clearTimeout(p.timer);
        pendingQueries.delete(msg.id);
        p.resolve(Array.isArray(msg.events) ? (msg.events as readonly NostrEvent[]) : []);
      }
    } else if (msg.type === "queryError" && typeof msg.id === "string") {
      const p = pendingQueries.get(msg.id);
      if (p) {
        clearTimeout(p.timer);
        pendingQueries.delete(msg.id);
        p.reject(new Error(typeof msg.error === "string" ? msg.error : "Firehose query failed"));
      }
    }
  };

  firehoseLiveEvents = 0;
  firehosePresenceSeen = false;
  setState({ available: true, status: "starting", error: null, firstEventAt: null, readyAt: null });

  const b64 = toBase64Utf8(workerSource);
  const promise = host
    .spawn("firehose", {
      onStdout(chunk) {
        if (runId !== activeRunId || !chunk) return;
        const nl = chunk.lastIndexOf("\n");
        if (nl === -1) {
          bufChunks.push(chunk);
          return;
        }
        const head = bufChunks.length > 0 ? bufChunks.join("") + chunk.slice(0, nl) : chunk.slice(0, nl);
        bufChunks.length = 0;
        const tail = chunk.slice(nl + 1);
        if (tail) bufChunks.push(tail);
        for (const line of head.split("\n")) {
          if (line) handleLine(line);
        }
      },
      onStderr(chunk) {
        if (runId !== activeRunId) return;
        stderrTail = (stderrTail + chunk).slice(-1024);
      },
    })
    .then(async (handle) => {
      if (runId !== activeRunId) {
        await handle.kill().catch(() => {});
        return null;
      }
      proc = handle;
      await handle.write(`${b64}\n`);
      if (runId !== activeRunId) {
        if (proc === handle) proc = null;
        await handle.kill().catch(() => {});
        return null;
      }
      if (opts.sendInitialStart) {
        const initialRelay = relayUrlGetter?.() ?? null;
        const initialViewer = viewerGetter?.() ?? null;
        lastSentScope = initialRelay ? `${initialRelay}::${initialViewer ?? ""}` : null;
        const cmd: Record<string, unknown> = { cmd: "start" };
        if (initialRelay) cmd.relay = initialRelay;
        if (initialViewer) cmd.viewer = initialViewer;
        await sendCmd(cmd);
      }
      void handle.exited.then((code) => {
        if (proc === handle) proc = null;
        rejectAllPending("Relay observer exited");
        for (const cb of [...cacheClearedWaiters]) cb();
        if (runId === activeRunId) {
          firehoseLiveEvents = 0;
          firehosePresenceSeen = false;
          setState({
            available: true,
            status: "error",
            error: stderrTail.trim() || `Relay observer exited (${code ?? "signal"}).`,
            firstEventAt: null,
            readyAt: null,
          });
        }
      });
      return handle;
    })
    .catch((err) => {
      if (runId !== activeRunId) return null;
      const msg = err instanceof Error ? err.message : String(err);
      firehoseLiveEvents = 0;
      firehosePresenceSeen = false;
      setState({
        available: false,
        status: "unavailable",
        error: msg,
        firstEventAt: null,
        readyAt: null,
      });
      return null;
    })
    .finally(() => {
      if (spawnPromise === promise) spawnPromise = null;
    });

  spawnPromise = promise;
  return promise;
}

export function startFirehose(
  host: Host | undefined,
  onEvents: (events: readonly NostrEvent[]) => void,
  getRelayUrl?: () => string | null,
  getViewerPubkey?: () => string | null,
): () => void {
  const runId = ++activeRunId;
  activeHost = host;
  activeOnEvents = onEvents;
  relayUrlGetter = getRelayUrl ?? null;
  viewerGetter = getViewerPubkey ?? null;
  lastSentScope = null;
  if (!host?.spawn) {
    firehoseLiveEvents = 0;
    firehosePresenceSeen = false;
    setState({
      available: false,
      status: "unavailable",
      channels: 0,
      pubkey: null,
      error: null,
      paired: false,
      firstEventAt: null,
      readyAt: null,
    });
    return () => {
      if (activeRunId === runId) {
        activeRunId++;
        activeHost = undefined;
        activeOnEvents = null;
        relayUrlGetter = null;
        viewerGetter = null;
        lastSentScope = null;
      }
    };
  }

  void spawnFirehoseProcess(runId, { sendInitialStart: true });

  return () => {
    if (activeRunId === runId) activeRunId++;
    activeHost = undefined;
    activeOnEvents = null;
    relayUrlGetter = null;
    viewerGetter = null;
    lastSentScope = null;
    firehoseLiveEvents = 0;
    firehosePresenceSeen = false;
    rejectAllPending("Firehose stopped");
    for (const cb of [...cacheClearedWaiters]) cb();
    const active = proc;
    proc = null;
    if (active) void active.kill().catch(() => {});
    setState(INITIAL_STATE);
  };
}
