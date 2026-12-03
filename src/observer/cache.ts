import { clearFirehoseCache, resetLiveDedup } from "../relay-bridge";
import { resetArtCounters } from "../art-counters";
import { clearNeighborhoodsCache } from "../art-neighborhoods";
import { dayHistory } from "../art-drafting-history";
import { clearCachedDays } from "../trace-day-cache";

/**
 * Wipe every local Buzz Vizz cache in one action:
 * - Trace IndexedDB day store
 * - Coronagraph localStorage + in-memory day history
 * - Channel membership neighborhoods graph
 * - Live presence/agent/human rolling rosters & event dedup ring
 * - Firehose worker's persisted channel directory cache
 */
export async function clearAllCaches(): Promise<void> {
  resetLiveDedup();
  resetArtCounters();
  clearNeighborhoodsCache();
  dayHistory.clearCache();
  await Promise.all([
    clearCachedDays().catch(() => {}),
    clearFirehoseCache().catch(() => {}),
  ]);
}
