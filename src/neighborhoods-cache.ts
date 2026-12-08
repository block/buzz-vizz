// Persistent compact IndexedDB cache for computed working-neighborhood layouts (kind: 39002).
// Stores the compact ~150 KB clustered layout (regions + pre-placed pubkey spots) instead of
// re-downloading ~13 MB of raw member lists and running TF-IDF + k-means on every session open.

const DB_NAME = "buzz-vizz-neighborhoods-v1";
const STORE_NAME = "layouts";
export const NEIGHBORHOOD_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export type PersistedNeighborhoodLayout = {
  scopeKey: string;
  savedAtMs: number;
  channels: number;
  x: Float64Array;
  y: Float64Array;
  r: Float64Array;
  size: Float64Array;
  loose: number;
  label: number[];
  related: number[][];
  groupChannels: number[];
  /** Compact pre-placed person spots: [pubkey, x, y, group]. */
  spots: Array<readonly [string, number, number, number]>;
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

export function isNeighborhoodsDbAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

function openDb(): Promise<IDBDatabase | null> {
  if (!isNeighborhoodsDbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "scopeKey" });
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
export function resetNeighborhoodsDbHandle(): void {
  dbPromise = null;
}

export async function loadNeighborhoodsFromDb(
  scopeKey: string,
  nowMs = Date.now(),
): Promise<PersistedNeighborhoodLayout | null> {
  if (!scopeKey) return null;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(scopeKey);
      req.onsuccess = () => {
        const rec = req.result as PersistedNeighborhoodLayout | undefined;
        if (!rec || typeof rec.savedAtMs !== "number") {
          resolve(null);
          return;
        }
        if (nowMs - rec.savedAtMs > NEIGHBORHOOD_CACHE_TTL_MS) {
          resolve(null);
          return;
        }
        resolve({
          scopeKey: rec.scopeKey,
          savedAtMs: rec.savedAtMs,
          channels: rec.channels,
          x: rec.x instanceof Float64Array ? rec.x : Float64Array.from(rec.x ?? []),
          y: rec.y instanceof Float64Array ? rec.y : Float64Array.from(rec.y ?? []),
          r: rec.r instanceof Float64Array ? rec.r : Float64Array.from(rec.r ?? []),
          size: rec.size instanceof Float64Array ? rec.size : Float64Array.from(rec.size ?? []),
          loose: rec.loose,
          label: Array.isArray(rec.label) ? rec.label : [],
          related: Array.isArray(rec.related) ? rec.related : [],
          groupChannels: Array.isArray(rec.groupChannels) ? rec.groupChannels : [],
          spots: Array.isArray(rec.spots) ? rec.spots : [],
        });
      };
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveNeighborhoodsToDb(record: PersistedNeighborhoodLayout): Promise<boolean> {
  if (!record.scopeKey) return false;
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function clearNeighborhoodsDb(): Promise<void> {
  const db = await openDb();
  if (!db) return;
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
