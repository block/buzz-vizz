// Persistent local IndexedDB cache for completed past calendar days in Buzz Vizz Trace.
// Re-visiting Yesterday or any earlier day loads instantaneously from local disk (~20–40ms)
// without re-querying the relay.
import type { NostrEvent } from "./relay-bridge";

const DB_NAME = "buzz-vizz-trace-days-v2";
const STORE_NAME = "days";
const MAX_PERSISTED_DAYS = 30;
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
  for (const cb of cacheClearedListeners) {
    try {
      cb();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export type CachedDayRecord = {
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
          db.createObjectStore(STORE_NAME, { keyPath: "dayKey" });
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

export async function readCachedDay(dayKey: string): Promise<CachedDayRecord | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(dayKey);
      req.onsuccess = () => {
        const val = req.result as CachedDayRecord | undefined;
        if (!val || !Array.isArray(val.events)) {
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

export async function writeCachedDay(record: CachedDayRecord): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const compact: CachedDayRecord = {
    ...record,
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
    const entries = await new Promise<Array<{ dayKey: string; savedAtMs: number }>>((resolve) => {
      const out: Array<{ dayKey: string; savedAtMs: number }> = [];
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(out);
          return;
        }
        const v = cursor.value as { dayKey?: string; savedAtMs?: number };
        if (v.dayKey) out.push({ dayKey: v.dayKey, savedAtMs: v.savedAtMs ?? 0 });
        cursor.continue();
      };
      req.onerror = () => resolve(out);
    });
    if (entries.length <= MAX_PERSISTED_DAYS) return;
    entries.sort((a, b) => a.savedAtMs - b.savedAtMs);
    const toDelete = entries.slice(0, entries.length - MAX_PERSISTED_DAYS);
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    for (const item of toDelete) {
      store.delete(item.dayKey);
    }
  } catch {
    // Best-effort cache maintenance
  }
}
