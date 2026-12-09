import { clearFirehoseCache, resetLiveDedup } from "../relay-bridge";
import { resetArtCounters } from "../art-counters";
import { clearNeighborhoodsCache } from "../art-neighborhoods";
import { dayHistory } from "../art-drafting-history";
import { clearDayHistoryDb } from "../day-history-cache";
import { clearNeighborhoodsDb } from "../neighborhoods-cache";
import { clearCachedDays } from "../trace-day-cache";
import { resetPrimaryTodayStore } from "./today-store";

/**
 * Wipe every local Buzz Vizz cache in one action:
 * - Trace IndexedDB day store
 * - Shared Today event store
 * - Coronagraph & Pulse binary IndexedDB + legacy localStorage day history
 * - Persisted working-neighborhoods IndexedDB + in-memory graph
 * - Live presence/agent/human rolling rosters & event dedup ring
 * - Firehose worker's persisted channel directory cache
 */
export async function clearAllCaches(): Promise<void> {
  // Abort in-flight background fetches first so they cannot repopulate cleared caches.
  dayHistory.clearCache();
  resetPrimaryTodayStore();
  clearNeighborhoodsCache();
  resetLiveDedup();
  resetArtCounters();
  await Promise.all([
    clearCachedDays().catch(() => {}),
    clearDayHistoryDb().catch(() => {}),
    clearNeighborhoodsDb().catch(() => {}),
    clearFirehoseCache().catch(() => {}),
  ]);
}
