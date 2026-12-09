import type { Host, RelayData } from "@buzz/author";
import { React } from "../react";
import { resetArtCounters, startArtCounters } from "../art-counters";
import { dayHistory } from "../art-drafting-history";
import { cancelNeighborhoodsLoad, clearNeighborhoodsCache } from "../art-neighborhoods";
import {
  activateRelayBridge,
  canNavigate,
  configureRelayBridge,
  deactivateRelayBridge,
  ensureProfiles,
  getChannelMeta,
  getChannelName,
  getCurrentRelayUrl,
  getFirehoseState,
  getProfileSummary,
  getRelayState,
  getTypingSnapshot,
  isRelayBridgeActive,
  listChannels,
  navigateToConversation,
  pairFirehose,
  pollPresenceForAuthors,
  queryEvents,
  queryEventsPaged,
  subscribeChannels,
  subscribeFirehoseState,
  subscribeLive,
  subscribeProfiles,
  subscribeRelayState,
  subscribeScopeChange,
  subscribeTyping,
  unpairFirehose,
} from "../relay-bridge";
import { notifyTraceCacheInvalidated } from "../trace-day-cache";
import { clearAllCaches } from "./cache";
import { getTodayStore, setPrimaryTodayStore } from "./today-store";
import type { ObserverState, RelayObserver } from "./types";

export type { ObserverCapability, ObserverState, RelayObserver } from "./types";
export { clearAllCaches } from "./cache";
export {
  getPrimaryTodayStore,
  getTodayStore,
  resetPrimaryTodayStore,
  TodayStore,
  type TodaySliceInfo,
  type TodayStoreSnapshot,
  type TodayStoreStatus,
} from "./today-store";

type NavLike = Parameters<typeof configureRelayBridge>[2];

const IDLE_SUSPEND_MS = 60_000;

let countersStop: (() => void) | null = null;
let mountedSurfaces = 0;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
const observerListeners = new Set<() => void>();

function notifyObserverListeners() {
  observerListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // isolate listener errors
    }
  });
}

function clearIdleTimer() {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

/**
 * Bind Buzz host services in apply(ctx) without starting any background streams,
 * polling, or child processes. Observation activates only when requested.
 */
export function configureObserver(relay: RelayData, host?: Host, navigation?: NavLike): () => void {
  const unbindBridge = configureRelayBridge(relay, host, navigation);
  const stopRelaySub = subscribeRelayState(notifyObserverListeners);
  const stopFirehoseSub = subscribeFirehoseState(notifyObserverListeners);
  const stopScopeSub = subscribeScopeChange(() => {
    resetArtCounters();
    clearNeighborhoodsCache();
    dayHistory.resetForScopeChange();
    getTodayStore(relayObserver).reset();
    notifyTraceCacheInvalidated();
    notifyObserverListeners();
  });
  notifyObserverListeners();

  return () => {
    clearIdleTimer();
    pauseObserving();
    stopScopeSub();
    stopFirehoseSub();
    stopRelaySub();
    unbindBridge();
    notifyObserverListeners();
  };
}

/** Start live observation (relay live stream, counters, and Firehose daemon if available). */
export function startObserving(): void {
  clearIdleTimer();
  const wasActive = isRelayBridgeActive();
  if (!activateRelayBridge()) return;
  if (!countersStop) {
    countersStop = startArtCounters();
  }
  if (!wasActive) notifyObserverListeners();
}

/** Immediately suspend live observation, terminating the Firehose worker and stopping all timers. */
export function pauseObserving(): void {
  clearIdleTimer();
  const wasActive = isRelayBridgeActive() || countersStop !== null;
  dayHistory.abort();
  getTodayStore(relayObserver).abort();
  cancelNeighborhoodsLoad();
  if (countersStop) {
    const stop = countersStop;
    countersStop = null;
    stop();
  }
  deactivateRelayBridge();
  if (wasActive) notifyObserverListeners();
}

/** Track mounted Buzz Vizz surfaces so closing the plugin auto-suspends after an idle grace window. */
export function mountObserverSurface(): () => void {
  mountedSurfaces++;
  clearIdleTimer();
  return () => {
    mountedSurfaces = Math.max(0, mountedSurfaces - 1);
    if (mountedSurfaces === 0 && isRelayBridgeActive()) {
      clearIdleTimer();
      idleTimer = setTimeout(() => {
        idleTimer = null;
        if (mountedSurfaces === 0) pauseObserving();
      }, IDLE_SUSPEND_MS);
    }
  };
}

export function getObserverState(): ObserverState {
  return {
    active: isRelayBridgeActive(),
    relay: getRelayState(),
    firehose: getFirehoseState(),
    relayUrl: getCurrentRelayUrl(),
  };
}

export function subscribeObserverState(cb: () => void): () => void {
  observerListeners.add(cb);
  return () => {
    observerListeners.delete(cb);
  };
}

export function useObserverState(): ObserverState {
  const [snap, setSnap] = React.useState<ObserverState>(() => getObserverState());
  React.useEffect(() => {
    setSnap(getObserverState());
    return subscribeObserverState(() => setSnap(getObserverState()));
  }, []);
  return snap;
}

export const relayObserver: RelayObserver = {
  getState: getObserverState,
  subscribeState: subscribeObserverState,
  start: startObserving,
  pause: pauseObserving,
  pairDirectStream: async (relayUrl?: string) => {
    startObserving();
    await pairFirehose(relayUrl);
  },
  unpairDirectStream: unpairFirehose,
  clearAllCaches,
  subscribeLive,
  queryEvents,
  queryEventsPaged,
  pollPresenceForAuthors,
  getProfileSummary,
  ensureProfiles,
  subscribeProfiles,
  listChannels,
  getChannelName,
  getChannelMeta,
  subscribeChannels,
  getTypingSnapshot,
  subscribeTyping,
  canNavigate,
  navigateToConversation,
};

setPrimaryTodayStore(getTodayStore(relayObserver));
