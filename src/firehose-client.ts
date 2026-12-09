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

export type FirehoseChannelMeta = {
  id: string;
  name?: string;
  visibility?: "public" | "private";
  channelType?: "stream" | "forum" | "dm" | "solo" | "system";
  archived?: boolean;
};

export type QueryProjection = {
  stripContent?: boolean;
  stripSig?: boolean;
  keepTags?: readonly string[];
};

export type AggregateDayRange = {
  start: number;
  end: number;
};

export type AggregateDayUpdate = {
  start: number;
  total: number;
  empty?: boolean;
  human5m?: readonly number[];
  agent5m?: readonly number[];
  humans?: readonly number[];
  agents?: readonly number[];
  completed: boolean;
};

export type AggregatePagePayload = {
  cursorSec: number;
  eventsFetched: number;
  days: readonly AggregateDayUpdate[];
};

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
let configuredHost: Host | undefined = undefined;
let activeHost: Host | undefined = undefined;
let activeOnEvents: ((events: readonly NostrEvent[]) => void) | null = null;
let relayUrlGetter: (() => string | null) | null = null;
let viewerGetter: (() => string | null) | null = null;
let lastSentScope: string | null = null;
let activeRunId = 0;
let spawnPromise: Promise<HostProcess | null> | null = null;
let querySeq = 0;
let fileOpSeq = 0;
let lastBotPubkeysKey: string | null = null;
const cacheClearedWaiters = new Set<() => void>();
const pendingFileOps = new Map<
  string,
  {
    resolve: (msg: Record<string, unknown>) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout> | null;
  }
>();

export type NativeSaveResult =
  | { status: "unsupported" }
  | { status: "canceled" }
  | { status: "saved"; path: string; dir: string; name: string };

export function setFirehoseHost(host: Host | undefined): void {
  configuredHost = host;
}
const firehoseDirectory = new Map<string, FirehoseChannelMeta>();
const directoryListeners = new Set<() => void>();

function notifyDirectoryListeners(): void {
  directoryListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // isolate
    }
  });
}

function clearFirehoseDirectory(): void {
  if (firehoseDirectory.size === 0) return;
  firehoseDirectory.clear();
  notifyDirectoryListeners();
}

export function getFirehoseChannelMeta(channelId: string): FirehoseChannelMeta | undefined {
  return firehoseDirectory.get(channelId);
}

export function subscribeFirehoseDirectory(cb: () => void): () => void {
  directoryListeners.add(cb);
  return () => {
    directoryListeners.delete(cb);
  };
}

const pendingQueries = new Map<
  string,
  {
    resolve: (events: readonly NostrEvent[]) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
    resetTimer: () => void;
    collected: NostrEvent[];
    onPage?: (page: readonly NostrEvent[]) => void;
  }
>();

const pendingAggregations = new Map<
  string,
  {
    resolve: () => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
    resetTimer: () => void;
    onPage: (page: AggregatePagePayload) => void;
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function toBase64Utf8(str: string): string {
  return bytesToBase64(new TextEncoder().encode(str));
}

function rejectAllPending(reason: string) {
  for (const [, p] of pendingQueries) {
    clearTimeout(p.timer);
    p.reject(new Error(reason));
  }
  pendingQueries.clear();
  for (const [, a] of pendingAggregations) {
    clearTimeout(a.timer);
    a.reject(new Error(reason));
  }
  pendingAggregations.clear();
  for (const [, f] of pendingFileOps) {
    if (f.timer) clearTimeout(f.timer);
    f.reject(new Error(reason));
  }
  pendingFileOps.clear();
  lastBotPubkeysKey = null;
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
  lastBotPubkeysKey = null;
  clearFirehoseDirectory();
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
  clearFirehoseDirectory();
  if (!proc) return;
  await sendCmd({ cmd: "unpair" });
}

export async function clearFirehoseCache(hostOverride?: Host): Promise<void> {
  clearFirehoseDirectory();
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

const SAVE_CHUNK_RAW_BYTES = 384 * 1024; // 384 KiB -> ~512 KiB base64 JSON, well under 1 MiB host_process stdin cap

function dispatchFileOpMessage(msg: Record<string, unknown>, map: typeof pendingFileOps): boolean {
  const type = msg.type;
  const id = typeof msg.id === "string" ? msg.id : "";
  if (!id) return false;
  if (
    type === "saveFilePickResult" ||
    type === "saveFileAck" ||
    type === "saveFileDone" ||
    type === "revealFileResult"
  ) {
    const p = map.get(id);
    if (p) {
      if (p.timer) clearTimeout(p.timer);
      map.delete(id);
      p.resolve(msg);
    }
    return true;
  }
  if (type === "saveFilePickError" || type === "saveFileError" || type === "revealFileError") {
    const p = map.get(id);
    if (p) {
      if (p.timer) clearTimeout(p.timer);
      map.delete(id);
      p.reject(new Error(typeof msg.error === "string" ? msg.error : "Native file operation failed"));
    }
    return true;
  }
  return false;
}

interface FileWorkerChannel {
  request: (cmd: Record<string, unknown>, timeoutMs?: number) => Promise<Record<string, unknown>>;
  close: () => Promise<void>;
}

async function openFileWorkerChannel(hostOverride?: Host): Promise<FileWorkerChannel | null> {
  if (proc) {
    return {
      request(cmd, timeoutMs) {
        const id = typeof cmd.id === "string" ? cmd.id : `f-${++fileOpSeq}`;
        const payload = { ...cmd, id };
        return new Promise<Record<string, unknown>>((resolve, reject) => {
          const timer =
            timeoutMs && timeoutMs > 0
              ? setTimeout(() => {
                  pendingFileOps.delete(id);
                  reject(new Error("File save timed out."));
                }, timeoutMs)
              : null;
          pendingFileOps.set(id, { resolve, reject, timer });
          void sendCmd(payload).catch((err) => {
            if (timer) clearTimeout(timer);
            pendingFileOps.delete(id);
            reject(err instanceof Error ? err : new Error(String(err)));
          });
        });
      },
      async close() {
        // shared long-lived worker stays alive
      },
    };
  }

  const host = hostOverride ?? activeHost ?? configuredHost;
  if (!host?.spawn) return null;

  const localPending: typeof pendingFileOps = new Map();
  let buf = "";
  let exited = false;
  const b64 = toBase64Utf8(workerSource);
  const handle = await host.spawn("firehose", {
    onStdout(chunk) {
      if (!chunk) return;
      buf += chunk;
      const nl = buf.lastIndexOf("\n");
      if (nl === -1) return;
      const lines = buf.slice(0, nl).split("\n");
      buf = buf.slice(nl + 1);
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line) as Record<string, unknown>;
          dispatchFileOpMessage(msg, localPending);
        } catch {
          // ignore non-JSON output
        }
      }
    },
  });
  void handle.exited.then(() => {
    exited = true;
    for (const [, p] of localPending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new Error("File export helper exited unexpectedly."));
    }
    localPending.clear();
  });
  await handle.write(`${b64}\n`);

  return {
    request(cmd, timeoutMs) {
      if (exited) return Promise.reject(new Error("File export helper is not running."));
      const id = typeof cmd.id === "string" ? cmd.id : `f-${++fileOpSeq}`;
      const payload = { ...cmd, id };
      return new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer =
          timeoutMs && timeoutMs > 0
            ? setTimeout(() => {
                localPending.delete(id);
                reject(new Error("File save timed out."));
              }, timeoutMs)
            : null;
        localPending.set(id, { resolve, reject, timer });
        void handle.write(`${JSON.stringify(payload)}\n`).catch((err) => {
          if (timer) clearTimeout(timer);
          localPending.delete(id);
          reject(err instanceof Error ? err : new Error(String(err)));
        });
      });
    },
    async close() {
      await handle.kill().catch(() => {});
    },
  };
}

/**
 * Save a Blob via Buzz Vizz's native desktop helper (macOS Finder Save dialog with
 * remembered last directory, atomic chunked write, and recording start/end mtime).
 * Returns `{ status: "unsupported" }` when running outside Buzz desktop so callers
 * can fall back to standard browser downloads.
 */
export async function saveNativeFile(opts: {
  blob: Blob;
  filename: string;
  prompt?: string;
  startedAt?: number;
  endedAt?: number;
  hostOverride?: Host;
  onStage?: (stage: "preparing" | "writing", progress?: number) => void;
}): Promise<NativeSaveResult> {
  opts.onStage?.("preparing");
  const channel = await openFileWorkerChannel(opts.hostOverride);
  if (!channel) return { status: "unsupported" };

  const sessionId = `save-${++fileOpSeq}`;
  let writeStarted = false;
  try {
    // 1. Open native Save dialog FIRST (no timeout while user browses Finder; cancel costs 0 bytes)
    const picked = await channel.request({
      cmd: "saveFilePick",
      id: `${sessionId}-pick`,
      filename: opts.filename,
      prompt: opts.prompt,
    });
    if (picked.canceled === true || typeof picked.path !== "string" || !picked.path) {
      return { status: "canceled" };
    }
    const targetPath = picked.path;

    // 2. Open atomic staging file beside destination
    opts.onStage?.("writing", 0);
    const bytes = new Uint8Array(await opts.blob.arrayBuffer());
    await channel.request(
      {
        cmd: "saveFileStart",
        id: sessionId,
        path: targetPath,
        startedAt: opts.startedAt,
        endedAt: opts.endedAt,
      },
      15_000,
    );
    writeStarted = true;

    // 3. Stream base64 chunks under the 1 MiB host_process stdin write cap
    const total = Math.max(1, bytes.length);
    for (let offset = 0; offset < bytes.length; offset += SAVE_CHUNK_RAW_BYTES) {
      const end = Math.min(offset + SAVE_CHUNK_RAW_BYTES, bytes.length);
      const slice = bytes.subarray(offset, end);
      await channel.request(
        {
          cmd: "saveFileChunk",
          id: sessionId,
          b64: bytesToBase64(slice),
        },
        30_000,
      );
      opts.onStage?.("writing", end / total);
    }

    // 4. Finalize timestamps, atomic rename, and persist last save folder
    const done = await channel.request({ cmd: "saveFileFinish", id: sessionId }, 15_000);
    opts.onStage?.("writing", 1);
    writeStarted = false;
    return {
      status: "saved",
      path: typeof done.path === "string" ? done.path : targetPath,
      dir: typeof done.dir === "string" ? done.dir : "",
      name: typeof done.name === "string" ? done.name : opts.filename,
    };
  } catch (err) {
    if (writeStarted) {
      await channel.request({ cmd: "saveFileAbort", id: sessionId }, 5_000).catch(() => {});
    }
    throw err;
  } finally {
    await channel.close();
  }
}

/** Reveal a previously saved file in macOS Finder (or OS file manager). */
export async function revealNativeFile(filePath: string, hostOverride?: Host): Promise<boolean> {
  if (!filePath) return false;
  const channel = await openFileWorkerChannel(hostOverride);
  if (!channel) return false;
  try {
    await channel.request({ cmd: "revealFile", id: `reveal-${++fileOpSeq}`, path: filePath }, 10_000);
    return true;
  } finally {
    await channel.close();
  }
}

export function firehoseQuery(
  filter: ReadFilter,
  opts?: {
    max?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
    projection?: QueryProjection;
    onPage?: (page: readonly NostrEvent[]) => void;
  },
): Promise<readonly NostrEvent[]> {
  if (!isFirehoseLive() || !proc) {
    return Promise.reject(new Error("Firehose is not live"));
  }
  const id = `fh-${++querySeq}`;
  const timeoutMs = opts?.timeoutMs ?? 25_000;
  const effectiveMax = opts?.max ?? filter.limit ?? 1000;
  const stream = effectiveMax > 1000 || Boolean(opts?.onPage);
  const pageSize = Math.max(1, Math.min(1000, filter.limit ?? 1000));
  const estPages = Math.max(1, Math.ceil(effectiveMax / pageSize));
  // Streaming queries reset the inactivity timer on each incoming page.
  const ipcTimeoutMs = stream
    ? Math.min(120_000, timeoutMs + 6_000)
    : Math.min(120_000, timeoutMs * Math.min(4, estPages) + 4_000);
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

    const makeTimer = () =>
      setTimeout(() => {
        opts?.signal?.removeEventListener("abort", onAbort);
        pendingQueries.delete(id);
        void sendCmd({ cmd: "cancelQuery", id }).catch(() => {});
        reject(new Error("Firehose query timed out"));
      }, ipcTimeoutMs);

    const entry = {
      resolve: (events: readonly NostrEvent[]) => {
        opts?.signal?.removeEventListener("abort", onAbort);
        resolve(events);
      },
      reject: (err: Error) => {
        opts?.signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
      timer: makeTimer(),
      resetTimer: () => {
        clearTimeout(entry.timer);
        entry.timer = makeTimer();
      },
      collected: [] as NostrEvent[],
      onPage: opts?.onPage,
    };
    pendingQueries.set(id, entry);

    const cmd: Record<string, unknown> = {
      cmd: "query",
      id,
      filter,
      max: effectiveMax,
      timeoutMs,
    };
    if (stream) cmd.stream = true;
    if (opts?.projection) cmd.projection = opts.projection;

    void sendCmd(cmd).catch((err) => {
      const cur = pendingQueries.get(id);
      if (!cur) return;
      clearTimeout(cur.timer);
      pendingQueries.delete(id);
      opts?.signal?.removeEventListener("abort", onAbort);
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

export async function firehoseAggregateDays(opts: {
  days: readonly AggregateDayRange[];
  salt: string;
  botPubkeys?: readonly string[];
  timeoutMs?: number;
  signal?: AbortSignal;
  onPage: (page: AggregatePagePayload) => void;
}): Promise<void> {
  if (!isFirehoseLive() || !proc) {
    throw new Error("Firehose is not live");
  }
  if (!opts.days.length) return;
  if (opts.signal?.aborted) {
    throw new Error("Aborted");
  }

  // Sync known bot pubkeys to worker only when the list changes.
  if (opts.botPubkeys) {
    const key = `${opts.botPubkeys.length}:${opts.botPubkeys[0] ?? ""}:${opts.botPubkeys[opts.botPubkeys.length - 1] ?? ""}`;
    if (key !== lastBotPubkeysKey) {
      lastBotPubkeysKey = key;
      await sendCmd({ cmd: "setBotPubkeys", pubkeys: opts.botPubkeys });
    }
  }

  const id = `agg-${++querySeq}`;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const ipcTimeoutMs = Math.min(120_000, timeoutMs + 6_000);

  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      const entry = pendingAggregations.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pendingAggregations.delete(id);
      void sendCmd({ cmd: "cancelQuery", id }).catch(() => {});
      reject(new Error("Aborted"));
    };
    if (opts.signal?.aborted) {
      reject(new Error("Aborted"));
      return;
    }
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    const makeTimer = () =>
      setTimeout(() => {
        opts.signal?.removeEventListener("abort", onAbort);
        pendingAggregations.delete(id);
        void sendCmd({ cmd: "cancelQuery", id }).catch(() => {});
        reject(new Error("Firehose query timed out"));
      }, ipcTimeoutMs);

    const entry = {
      resolve: () => {
        opts.signal?.removeEventListener("abort", onAbort);
        resolve();
      },
      reject: (err: Error) => {
        opts.signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
      timer: makeTimer(),
      resetTimer: () => {
        clearTimeout(entry.timer);
        entry.timer = makeTimer();
      },
      onPage: opts.onPage,
    };
    pendingAggregations.set(id, entry);

    void sendCmd({
      cmd: "aggregateDays",
      id,
      days: opts.days,
      salt: opts.salt,
      timeoutMs,
    }).catch((err) => {
      const cur = pendingAggregations.get(id);
      if (!cur) return;
      clearTimeout(cur.timer);
      pendingAggregations.delete(id);
      opts.signal?.removeEventListener("abort", onAbort);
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
    } else if (msg.type === "channelDirectory" && Array.isArray(msg.channels)) {
      if (msg.replace === true) {
        firehoseDirectory.clear();
      }
      let changed = msg.replace === true;
      for (const raw of msg.channels as readonly FirehoseChannelMeta[]) {
        if (!raw || typeof raw.id !== "string" || !raw.id) continue;
        firehoseDirectory.set(raw.id, raw);
        changed = true;
      }
      if (changed) notifyDirectoryListeners();
    } else if (msg.type === "cacheCleared") {
      clearFirehoseDirectory();
      for (const cb of [...cacheClearedWaiters]) cb();
    } else if (msg.type === "queryPage" && typeof msg.id === "string") {
      const p = pendingQueries.get(msg.id);
      if (p) {
        p.resetTimer();
        const pageEvents = Array.isArray(msg.events) ? (msg.events as readonly NostrEvent[]) : [];
        if (pageEvents.length > 0) {
          if (p.onPage) {
            try {
              p.onPage(pageEvents);
            } catch {
              // isolate callback errors
            }
          } else {
            for (let i = 0; i < pageEvents.length; i++) p.collected.push(pageEvents[i]);
          }
        }
      }
    } else if (msg.type === "queryDone" && typeof msg.id === "string") {
      const p = pendingQueries.get(msg.id);
      if (p) {
        clearTimeout(p.timer);
        pendingQueries.delete(msg.id);
        if (!p.onPage && p.collected.length > 1) {
          p.collected.sort((a, b) => b.created_at - a.created_at);
        }
        p.resolve(p.collected);
      }
    } else if (msg.type === "queryResult" && typeof msg.id === "string") {
      const p = pendingQueries.get(msg.id);
      if (p) {
        clearTimeout(p.timer);
        pendingQueries.delete(msg.id);
        const evs = Array.isArray(msg.events) ? (msg.events as readonly NostrEvent[]) : [];
        if (p.onPage && evs.length > 0) {
          try {
            p.onPage(evs);
          } catch {
            // isolate
          }
          p.resolve([]);
        } else {
          p.resolve(evs);
        }
      }
    } else if (msg.type === "queryError" && typeof msg.id === "string") {
      const p = pendingQueries.get(msg.id);
      if (p) {
        clearTimeout(p.timer);
        pendingQueries.delete(msg.id);
        p.reject(new Error(typeof msg.error === "string" ? msg.error : "Firehose query failed"));
      }
    } else if (msg.type === "aggregatePage" && typeof msg.id === "string") {
      const a = pendingAggregations.get(msg.id);
      if (a) {
        a.resetTimer();
        try {
          a.onPage({
            cursorSec: typeof msg.cursorSec === "number" ? msg.cursorSec : 0,
            eventsFetched: typeof msg.eventsFetched === "number" ? msg.eventsFetched : 0,
            days: Array.isArray(msg.days) ? (msg.days as readonly AggregateDayUpdate[]) : [],
          });
        } catch {
          // isolate
        }
      }
    } else if (msg.type === "aggregateDone" && typeof msg.id === "string") {
      const a = pendingAggregations.get(msg.id);
      if (a) {
        clearTimeout(a.timer);
        pendingAggregations.delete(msg.id);
        a.resolve();
      }
    } else if (msg.type === "aggregateError" && typeof msg.id === "string") {
      const a = pendingAggregations.get(msg.id);
      if (a) {
        clearTimeout(a.timer);
        pendingAggregations.delete(msg.id);
        a.reject(new Error(typeof msg.error === "string" ? msg.error : "Firehose aggregation failed"));
      }
    } else {
      dispatchFileOpMessage(msg, pendingFileOps);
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
    clearFirehoseDirectory();
    rejectAllPending("Firehose stopped");
    for (const cb of [...cacheClearedWaiters]) cb();
    const active = proc;
    proc = null;
    if (active) void active.kill().catch(() => {});
    setState(INITIAL_STATE);
  };
}
