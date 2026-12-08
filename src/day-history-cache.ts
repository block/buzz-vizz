// Incremental binary IndexedDB cache for Buzz Vizz multi-day 5m/15m history (Coronagraph & Pulse).
// Replaces synchronous localStorage JSON.stringify writes (which blocked WKWebView every 4s and
// risked hitting the ~5 MB localStorage quota) with async structured-cloned Uint16Array records.

const DB_NAME = "buzz-vizz-day-history-v8";
const META_STORE = "meta";
const DAYS_STORE = "days";
const SCOPE_INDEX = "byScope";

export type StoredDayBinaryRecord = {
  cacheKey: string;
  scopeKey: string;
  start: number;
  human5m: Uint16Array;
  agent5m: Uint16Array;
  humans: number[];
  agents: number[];
};

export type DayHistoryDbLoadResult = {
  first: number | null;
  days: StoredDayBinaryRecord[];
};

type MetaRecord = {
  scopeKey: string;
  first: number | null;
  updatedAtMs: number;
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

export function isDayHistoryDbAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

function openDb(): Promise<IDBDatabase | null> {
  if (!isDayHistoryDbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: "scopeKey" });
        }
        if (!db.objectStoreNames.contains(DAYS_STORE)) {
          const store = db.createObjectStore(DAYS_STORE, { keyPath: "cacheKey" });
          store.createIndex(SCOPE_INDEX, "scopeKey", { unique: false });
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

/** Reset cached DB handle (for tests). */
export function resetDayHistoryDbHandle(): void {
  dbPromise = null;
}

export function buildDayCacheKey(scopeKey: string, start: number): string {
  return `${scopeKey}::${start}`;
}

export async function loadDayHistoryFromDb(scopeKey: string): Promise<DayHistoryDbLoadResult | null> {
  if (!scopeKey) return null;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([META_STORE, DAYS_STORE], "readonly");
      let first: number | null = null;
      const days: StoredDayBinaryRecord[] = [];

      const metaReq = tx.objectStore(META_STORE).get(scopeKey);
      metaReq.onsuccess = () => {
        const rec = metaReq.result as MetaRecord | undefined;
        if (rec && typeof rec.first === "number") first = rec.first;
      };

      const daysStore = tx.objectStore(DAYS_STORE);
      const idx = daysStore.index(SCOPE_INDEX);
      const daysReq = idx.getAll(scopeKey);
      daysReq.onsuccess = () => {
        const rows = (daysReq.result as StoredDayBinaryRecord[] | undefined) ?? [];
        for (const r of rows) {
          if (!r || !Number.isFinite(r.start)) continue;
          const human5m = r.human5m instanceof Uint16Array ? r.human5m : new Uint16Array(r.human5m ?? []);
          const agent5m = r.agent5m instanceof Uint16Array ? r.agent5m : new Uint16Array(r.agent5m ?? []);
          if (human5m.length === 0 || agent5m.length === 0) continue;
          days.push({
            cacheKey: r.cacheKey,
            scopeKey: r.scopeKey,
            start: r.start,
            human5m,
            agent5m,
            humans: Array.isArray(r.humans) ? r.humans : [],
            agents: Array.isArray(r.agents) ? r.agents : [],
          });
        }
      };

      tx.oncomplete = () => resolve({ first, days });
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveDayHistoryDeltaToDb(
  scopeKey: string,
  first: number | null,
  dirtyRows: readonly StoredDayBinaryRecord[],
): Promise<boolean> {
  if (!scopeKey) return false;
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([META_STORE, DAYS_STORE], "readwrite");
      const metaStore = tx.objectStore(META_STORE);
      metaStore.put({ scopeKey, first, updatedAtMs: Date.now() } satisfies MetaRecord);
      const daysStore = tx.objectStore(DAYS_STORE);
      for (const row of dirtyRows) {
        daysStore.put(row);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function clearDayHistoryDb(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([META_STORE, DAYS_STORE], "readwrite");
      tx.objectStore(META_STORE).clear();
      tx.objectStore(DAYS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
