// Persistent local IndexedDB cache for completed past calendar days in Buzz Vizz Trace.
// Re-visiting Yesterday or any earlier day loads instantaneously from local disk (~20–40ms)
// without re-querying the relay.
import { getCurrentCommunityScopeKey, type NostrEvent } from "./relay-bridge";

const DB_NAME = "buzz-vizz-trace-days-v3";
const LEGACY_DB_NAME = "buzz-vizz-trace-days-v2";
const STORE_NAME = "days";
const MAX_PERSISTED_DAYS_PER_SCOPE = 30;
const MAX_PERSISTED_DAYS_TOTAL = 90;
const MAX_CONTENT_CHARS = 4000;
const KEEP_TAGS = new Set([
  "h",
  "e",
  "q",
  "p",
  "auth",
  "audience",
  "buzz:request",
  "ms",
  "d",
  "name",
  "imeta",
  "about",
  "t",
]);
const BUZZ_LINK_RE = /buzz:\/\/[^\s<>)"'`]+/gi;

const cacheClearedListeners = new Set<() => void>();

export function subscribeCacheCleared(cb: () => void): () => void {
  cacheClearedListeners.add(cb);
  return () => {
    cacheClearedListeners.delete(cb);
  };
}

export function notifyTraceCacheInvalidated(): void {
  for (const cb of cacheClearedListeners) {
    try {
      cb();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export async function clearCachedDays(): Promise<void> {
  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  if (typeof indexedDB !== "undefined") {
    try {
      indexedDB.deleteDatabase(LEGACY_DB_NAME);
    } catch {
      // Best-effort legacy cleanup
    }
  }
  notifyTraceCacheInvalidated();
}

export type CachedDayRecord = {
  cacheKey?: string;
  scopeKey?: string;
  dayKey: string;
  dayStartMs: number;
  dayEndMs: number;
  source: "firehose" | "http";
  savedAtMs: number;
  events: NostrEvent[];
  channelNames?: Array<[string, string]>;
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "cacheKey" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function buildCacheKey(scopeKey: string, dayKey: string): string {
  return `${scopeKey}::${dayKey}`;
}

/** Strip unused Nostr tags & cap mega-blobs while preserving all buzz:// citation links. */
export function compactTraceEvent(ev: NostrEvent): NostrEvent {
  const tags: (readonly string[])[] = [];
  for (const t of ev.tags) {
    if (t.length >= 2 && KEEP_TAGS.has(t[0])) {
      tags.push([...t]);
    }
  }
  let content = ev.content;
  if (content.length > MAX_CONTENT_CHARS) {
    const head = content.slice(0, MAX_CONTENT_CHARS);
    const tail = content.slice(MAX_CONTENT_CHARS);
    const tailLinks = tail.match(BUZZ_LINK_RE);
    content = tailLinks?.length ? `${head}\n${tailLinks.join(" ")}` : head;
  }
  return {
    id: ev.id,
    pubkey: ev.pubkey,
    created_at: ev.created_at,
    kind: ev.kind,
    tags,
    content,
  };
}

export async function readCachedDay(dayKey: string, scopeKey?: string | null): Promise<CachedDayRecord | null> {
  const resolvedScope = scopeKey ?? getCurrentCommunityScopeKey();
  if (!resolvedScope) return null;
  const db = await openDb();
  if (!db) return null;
  const cacheKey = buildCacheKey(resolvedScope, dayKey);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(cacheKey);
      req.onsuccess = () => {
        const val = req.result as CachedDayRecord | undefined;
        if (!val || !Array.isArray(val.events) || val.scopeKey !== resolvedScope) {
          resolve(null);
          return;
        }
        resolve(val);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function writeCachedDay(record: CachedDayRecord, scopeKey?: string | null): Promise<void> {
  const resolvedScope = scopeKey ?? record.scopeKey ?? getCurrentCommunityScopeKey();
  if (!resolvedScope) return;
  const db = await openDb();
  if (!db) return;
  const compact: CachedDayRecord = {
    ...record,
    scopeKey: resolvedScope,
    cacheKey: buildCacheKey(resolvedScope, record.dayKey),
    events: record.events.map(compactTraceEvent),
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(compact);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  void pruneOldDays(db);
}

async function pruneOldDays(db: IDBDatabase): Promise<void> {
  try {
    const entries = await new Promise<Array<{ cacheKey: string; scopeKey: string; savedAtMs: number }>>((resolve) => {
      const out: Array<{ cacheKey: string; scopeKey: string; savedAtMs: number }> = [];
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(out);
          return;
        }
        const v = cursor.value as { cacheKey?: string; scopeKey?: string; savedAtMs?: number };
        if (v.cacheKey) out.push({ cacheKey: v.cacheKey, scopeKey: v.scopeKey ?? "", savedAtMs: v.savedAtMs ?? 0 });
        cursor.continue();
      };
      req.onerror = () => resolve(out);
    });
    const toDelete = new Set<string>();
    const byScope = new Map<string, Array<{ cacheKey: string; savedAtMs: number }>>();
    for (const item of entries) {
      let arr = byScope.get(item.scopeKey);
      if (!arr) {
        arr = [];
        byScope.set(item.scopeKey, arr);
      }
      arr.push(item);
    }
    for (const list of byScope.values()) {
      if (list.length <= MAX_PERSISTED_DAYS_PER_SCOPE) continue;
      list.sort((a, b) => a.savedAtMs - b.savedAtMs);
      for (const item of list.slice(0, list.length - MAX_PERSISTED_DAYS_PER_SCOPE)) {
        toDelete.add(item.cacheKey);
      }
    }
    const remaining = entries.filter((e) => !toDelete.has(e.cacheKey));
    if (remaining.length > MAX_PERSISTED_DAYS_TOTAL) {
      remaining.sort((a, b) => a.savedAtMs - b.savedAtMs);
      for (const item of remaining.slice(0, remaining.length - MAX_PERSISTED_DAYS_TOTAL)) {
        toDelete.add(item.cacheKey);
      }
    }
    if (!toDelete.size) return;
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    for (const key of toDelete) {
      store.delete(key);
    }
  } catch {
    // Best-effort cache maintenance
  }
}
