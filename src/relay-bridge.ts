// Bridge between Buzz's ctx.relay service, the optional local WebSocket firehose,
// and Buzz Vizz visualizations. Strictly read-only.
import type { Host, RelayData, RelaySnapshot } from "@buzz/author";
import { React } from "./react";
import {
  clearFirehoseCache as clearFirehoseCacheClient,
  firehoseAggregateDays,
  firehoseQuery,
  getFirehoseChannelMeta,
  getFirehoseState,
  isFirehoseLive,
  pairFirehose,
  setFirehoseHost,
  setFirehoseRelay,
  startFirehose,
  subscribeFirehoseDirectory,
  subscribeFirehoseState,
  unpairFirehose,
  useFirehoseState,
  type AggregateDayRange,
  type AggregateDayUpdate,
  type AggregatePagePayload,
  type FirehoseState,
  type FirehoseStatus,
  type QueryProjection,
} from "./firehose-client";

export {
  firehoseAggregateDays,
  getFirehoseState,
  isFirehoseLive,
  pairFirehose,
  subscribeFirehoseState,
  unpairFirehose,
  useFirehoseState,
  type AggregateDayRange,
  type AggregateDayUpdate,
  type AggregatePagePayload,
  type FirehoseState,
  type FirehoseStatus,
  type QueryProjection,
};

export function clearFirehoseCache(): Promise<void> {
  return clearFirehoseCacheClient(hostRef);
}

export type NostrEvent = {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: readonly (readonly string[])[];
  content: string;
  /** Original content byte length when the worker strips encrypted/private payloads. */
  contentLength?: number;
  sig?: string;
};

export type ReadFilter = {
  ids?: readonly string[];
  authors?: readonly string[];
  kinds?: readonly number[];
  since?: number;
  until?: number;
  limit?: number;
  "#h"?: readonly string[];
  "#e"?: readonly string[];
  "#p"?: readonly string[];
  "#d"?: readonly string[];
};

export type BridgeState = {
  status: "live" | "connecting" | "offline" | "error";
  pubkey: string | null;
};

export const tag = (e: NostrEvent, name: string) => e.tags.find((t) => t[0] === name)?.[1];
export const channelOf = (e: NostrEvent) => tag(e, "h");
export const isAgentEvent = (e: NostrEvent) => e.tags.some((t) => t[0] === "auth");
export const ownerOf = (e: NostrEvent) => tag(e, "auth") || null;

type LiveCb = (events: readonly NostrEvent[]) => void;
type StateCb = () => void;

const liveListeners = new Set<LiveCb>();
const stateListeners = new Set<StateCb>();
const scopeChangeListeners = new Set<StateCb>();

export function subscribeScopeChange(cb: StateCb): () => void {
  scopeChangeListeners.add(cb);
  return () => {
    scopeChangeListeners.delete(cb);
  };
}

function notifyScopeChange() {
  resetLiveDedup();
  invalidateChannelCache();
  lastFirehosePresenceAt = 0;
  scopeChangeListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // isolate listener errors
    }
  });
}

type NavLike = {
  open: (target: {
    version: 1;
    kind: "conversation";
    scope: { communityOrigin: string; viewer: string };
    channelId: string;
    messageId?: string;
    threadRootId?: string;
  }) => Promise<{ status: string; reason?: string }>;
};

let relayRef: RelayData | null = null;
let hostRef: Host | undefined = undefined;
let navRef: NavLike | null = null;
let currentState: BridgeState = { status: "offline", pubkey: null };
let bridgeController: AbortController | null = null;
let activeBridgeStop: (() => void) | null = null;

// Bounded FIFO of recently emitted event IDs so joined channels don't double-fire
// when both ctx.relay.subscribeLive and the direct Firehose WebSocket are live.
// A fresh Set iterator can scan thousands of deleted slots to reach the oldest ID.
// Keep the eviction order in a circular buffer instead.
const DEDUP_CAP = 16_384;
const seenEventIds = new Set<string>();
const liveIdRing: string[] = [];
let nextLiveId = 0;
let lastFirehosePresenceAt = 0;

export function getLastFirehosePresenceAt(): number {
  return lastFirehosePresenceAt;
}

export function resetLiveDedup(): void {
  seenEventIds.clear();
  liveIdRing.length = 0;
  nextLiveId = 0;
}

function mapStatus(snap: RelaySnapshot): BridgeState["status"] {
  if (snap.status === "ready") return "live";
  if (snap.status === "connecting") return "connecting";
  if (snap.status === "error") return "error";
  return "offline";
}

function updateState(snap: RelaySnapshot | null) {
  const next: BridgeState = snap
    ? { status: mapStatus(snap), pubkey: snap.viewer ?? snap.session.viewer ?? null }
    : { status: "offline", pubkey: null };
  if (next.status === currentState.status && next.pubkey === currentState.pubkey) return;
  currentState = next;
  stateListeners.forEach((cb) => cb());
}

export function emitLiveEvents(events: readonly NostrEvent[]) {
  if (!events.length) return;
  const fresh: NostrEvent[] = [];
  for (const e of events) {
    // Allow periodic presence refreshes (kind 20001) through so TTLs stay current.
    if (e.kind !== 20001 && e.id) {
      if (seenEventIds.has(e.id)) continue;
      if (liveIdRing.length === DEDUP_CAP) seenEventIds.delete(liveIdRing[nextLiveId]);
      liveIdRing[nextLiveId] = e.id;
      nextLiveId = (nextLiveId + 1) % DEDUP_CAP;
      seenEventIds.add(e.id);
    }
    fresh.push(e);
  }
  if (!fresh.length) return;
  liveListeners.forEach((cb) => {
    try {
      cb(fresh);
    } catch {
      // Isolate per-listener errors.
    }
  });
}

/**
 * Bind Buzz host services without starting any background streams or processes.
 * Observation starts only when activateRelayBridge() is called (e.g. user clicks
 * "Start observing" or opens a visualization).
 */
export function configureRelayBridge(relay: RelayData, host?: Host, navigation?: NavLike): () => void {
  deactivateRelayBridge();
  invalidateChannelCache();
  lastFirehosePresenceAt = 0;
  relayRef = relay;
  hostRef = host;
  setFirehoseHost(host);
  navRef = navigation ?? null;
  let lastScopeKey = extractCommunityScopeKey(relay.snapshot());
  let lastSession: RelaySnapshot["session"] | null = relay.snapshot()?.session ?? null;
  updateState(relay.snapshot());
  const stopRelayStateOnly = relay.subscribe(() => {
    const snap = relay.snapshot();
    updateState(snap);
    const nextScopeKey = extractCommunityScopeKey(snap);
    const nextSession = snap?.session ?? null;
    const scopeChanged = Boolean(lastScopeKey && nextScopeKey && nextScopeKey !== lastScopeKey);
    const sessionChanged = Boolean(lastSession && nextSession && nextSession !== lastSession);
    if (nextScopeKey) lastScopeKey = nextScopeKey;
    if (nextSession) lastSession = nextSession;
    if (scopeChanged || sessionChanged) {
      notifyScopeChange();
    }
  });
  return () => {
    deactivateRelayBridge();
    stopRelayStateOnly();
    if (relayRef === relay) {
      relayRef = null;
      hostRef = undefined;
      setFirehoseHost(undefined);
      navRef = null;
    }
    resetLiveDedup();
    invalidateChannelCache();
    lastFirehosePresenceAt = 0;
    updateState(null);
  };
}

export function isRelayBridgeActive(): boolean {
  return activeBridgeStop !== null;
}

export function activateRelayBridge(): boolean {
  if (activeBridgeStop) return true;
  if (!relayRef) return false;
  activeBridgeStop = startActiveBridge(relayRef, hostRef);
  return true;
}

export function deactivateRelayBridge(): void {
  const stop = activeBridgeStop;
  activeBridgeStop = null;
  stop?.();
}

function startActiveBridge(relay: RelayData, host?: Host): () => void {
  const controller = new AbortController();
  bridgeController = controller;

  let boundSession: RelaySnapshot["session"] | null = null;
  let stopLive: (() => void) | null = null;
  let stopChannelsWatch: (() => void) | null = null;

  const sync = () => {
    const snap = relay.snapshot();
    updateState(snap);
    setFirehoseRelay(extractRelayUrl(snap), extractViewerPubkey(snap));
    const nextSession = snap?.session ?? null;
    if (nextSession !== boundSession) {
      stopLive?.();
      stopLive = null;
      stopChannelsWatch?.();
      stopChannelsWatch = null;
      invalidateChannelCache();
      boundSession = nextSession;
      if (boundSession?.subscribeLive) {
        stopLive = boundSession.subscribeLive((batch) => {
          if (batch.events.length) emitLiveEvents(batch.events as readonly NostrEvent[]);
        });
      }
      if (boundSession?.channels?.subscribeList) {
        stopChannelsWatch = boundSession.channels.subscribeList(() => {
          invalidateChannelCache();
        });
      }
    }
  };

  sync();
  const stopRelay = relay.subscribe(sync);
  const stopFirehose = startFirehose(
    host,
    (events) => {
      for (const e of events) {
        if (e.kind === 20001) {
          lastFirehosePresenceAt = Date.now();
          break;
        }
      }
      emitLiveEvents(events);
    },
    getCurrentRelayUrl,
    getCurrentViewerPubkey,
  );

  return () => {
    controller.abort();
    if (bridgeController === controller) bridgeController = null;
    stopFirehose();
    stopLive?.();
    stopLive = null;
    stopChannelsWatch?.();
    stopChannelsWatch = null;
    invalidateChannelCache();
    lastFirehosePresenceAt = 0;
    stopRelay();
  };
}

export function startRelayBridge(relay: RelayData, host?: Host, navigation?: NavLike): () => void {
  const unbind = configureRelayBridge(relay, host, navigation);
  activateRelayBridge();
  return () => {
    unbind();
  };
}

const SCOPE_WITH_VIEWER_RE = /^(.+):([0-9a-f]{64})$/i;

export function parseCommunityScope(scope: string | undefined): { communityOrigin: string; viewer: string } | null {
  if (!scope) return null;
  const trimmed = scope.trim();
  const match = SCOPE_WITH_VIEWER_RE.exec(trimmed);
  if (!match) return null;
  const communityOrigin = match[1].trim();
  const viewer = match[2].toLowerCase();
  if (!/^https?:\/\/\S+$/i.test(communityOrigin) && !/^wss?:\/\/\S+$/i.test(communityOrigin)) {
    return null;
  }
  return { communityOrigin, viewer };
}

function normalizeRelayUrl(origin: string | undefined): string | null {
  const trimmed = origin?.trim();
  if (!trimmed) return null;
  const ws = trimmed.replace(/^http(s?):\/\//i, "ws$1://").replace(/\/+$/, "");
  return /^wss?:\/\/[^/\s]+/i.test(ws) ? ws : null;
}

function extractRelayUrl(snap: RelaySnapshot | null): string | null {
  if (!snap) return null;
  return normalizeRelayUrl(snap.origin ?? parseCommunityScope(snap.scope)?.communityOrigin ?? snap.scope);
}

function extractViewerPubkey(snap: RelaySnapshot | null): string | null {
  if (!snap) return null;
  const raw = snap.viewer ?? snap.session?.viewer ?? parseCommunityScope(snap.scope)?.viewer ?? null;
  return raw && HEX64.test(raw.toLowerCase()) ? raw.toLowerCase() : null;
}

function extractCommunityScopeKey(snap: RelaySnapshot | null): string | null {
  const relayUrl = extractRelayUrl(snap);
  if (!relayUrl) return null;
  const viewer = extractViewerPubkey(snap);
  return viewer ? `${relayUrl}::${viewer}` : `${relayUrl}::anon`;
}

export function getCurrentRelayUrl(): string | null {
  return relayRef ? extractRelayUrl(relayRef.snapshot()) : null;
}

export function getCurrentViewerPubkey(): string | null {
  return relayRef ? extractViewerPubkey(relayRef.snapshot()) : null;
}

export function getCurrentCommunityScopeKey(): string | null {
  return relayRef ? extractCommunityScopeKey(relayRef.snapshot()) : null;
}

export function canNavigate(): boolean {
  if (!navRef || !relayRef) return false;
  const snap = relayRef.snapshot() as { scope?: string };
  return Boolean(parseCommunityScope(snap.scope));
}

export async function navigateToConversation(
  channelId: string,
  opts?: { messageId?: string; threadRootId?: string },
): Promise<boolean> {
  if (!navRef || !relayRef || !channelId) return false;
  const snap = relayRef.snapshot() as { scope?: string };
  const scope = parseCommunityScope(snap.scope);
  if (!scope) return false;
  try {
    const res = await navRef.open({
      version: 1,
      kind: "conversation",
      scope,
      channelId,
      ...(opts?.messageId ? { messageId: opts.messageId } : {}),
      ...(opts?.messageId && opts?.threadRootId && opts.threadRootId !== opts.messageId
        ? { threadRootId: opts.threadRootId }
        : {}),
    });
    return res?.status === "opened";
  } catch {
    return false;
  }
}

export function subscribeLive(cb: LiveCb): () => void {
  liveListeners.add(cb);
  return () => {
    liveListeners.delete(cb);
  };
}

export function subscribeRelayState(cb: StateCb): () => void {
  stateListeners.add(cb);
  return () => {
    stateListeners.delete(cb);
  };
}

export function getRelayState(): BridgeState {
  return currentState;
}

export function useRelayState(): BridgeState {
  const [state, setState] = React.useState<BridgeState>(() => getRelayState());
  React.useEffect(() => {
    setState(getRelayState());
    return subscribeRelayState(() => setState(getRelayState()));
  }, []);
  return state;
}

const HEX64 = /^[0-9a-f]{64}$/;
let lastQueryError: string | null = null;

export function getLastQueryError(): string | null {
  return lastQueryError;
}

export function knownProfileKeys(): string[] {
  const map = relayRef?.snapshot().session.profiles.snapshot();
  if (!map) return [];
  const out: string[] = [];
  for (const k of map.keys()) {
    if (HEX64.test(k)) out.push(k);
  }
  return out;
}

export type ProfileSummary = {
  pubkey: string;
  name: string;
  username?: string;
  picture?: string;
  isAgent: boolean;
  owner?: string;
};

export type ChannelInfo = {
  id: string;
  name: string;
  channelType?: string;
  lastActivityAt?: number;
};

export type ChannelMeta = {
  id: string;
  name: string;
  channelType?: "stream" | "forum" | "dm" | "solo" | "system";
  visibility?: "public" | "private";
  description?: string;
  memberCount?: number;
  archived?: boolean;
  huddle?: boolean;
  ttlSeconds?: number;
  labels?: readonly string[];
};

export type TypingEntry = {
  channelId: string;
  threadRootId?: string;
  pubkey: string;
};

export function peekProfile(pubkey: string): { bot?: boolean; owner?: string } | undefined {
  const session = relayRef?.snapshot().session;
  if (!session) return undefined;
  const owner = session.profiles.owner?.(pubkey);
  const profile = session.profiles.snapshot().get(pubkey) as
    | { bot?: boolean; isAgent?: boolean; ownerPubkey?: string }
    | undefined;
  if (owner) return { bot: true, owner };
  if (profile) {
    const inferredOwner = profile.ownerPubkey;
    const bot = Boolean(profile.bot || profile.isAgent || inferredOwner);
    return inferredOwner ? { bot, owner: inferredOwner } : { bot };
  }
  return undefined;
}

/**
 * Capture the current profiles snapshot once and memoize per-pubkey bot checks
 * for tight event loops (avoids repeated snapshot() calls across thousands of events).
 */
export function createBotClassifier(): (pubkey: string) => boolean {
  const session = relayRef?.snapshot().session;
  if (!session) return () => false;
  const profilesMap = session.profiles.snapshot() as ReadonlyMap<
    string,
    { bot?: boolean; isAgent?: boolean; ownerPubkey?: string }
  >;
  const ownerFn = session.profiles.owner;
  const memo = new Map<string, boolean>();
  return (pubkey: string): boolean => {
    const hit = memo.get(pubkey);
    if (hit !== undefined) return hit;
    let bot = false;
    if (ownerFn?.(pubkey)) {
      bot = true;
    } else {
      const profile = profilesMap.get(pubkey);
      bot = Boolean(profile && (profile.bot || profile.isAgent || profile.ownerPubkey));
    }
    memo.set(pubkey, bot);
    return bot;
  };
}

/**
 * Return all pubkeys currently classified as agents/bots from the cached profiles snapshot
 * (used to sync bot classification into the Node firehose worker for worker-side aggregation).
 */
export function getKnownBotPubkeys(): string[] {
  const session = relayRef?.snapshot().session;
  if (!session) return [];
  const profilesMap = session.profiles.snapshot() as ReadonlyMap<
    string,
    { bot?: boolean; isAgent?: boolean; ownerPubkey?: string }
  >;
  const ownerFn = session.profiles.owner;
  const out: string[] = [];
  for (const [pk, profile] of profilesMap.entries()) {
    if (ownerFn?.(pk) || (profile && (profile.bot || profile.isAgent || profile.ownerPubkey))) {
      out.push(pk);
    }
  }
  return out;
}

export function getProfileSummary(pubkey: string): ProfileSummary {
  const session = relayRef?.snapshot().session;
  const short = pubkey.slice(0, 8);
  if (!session) return { pubkey, name: short, isAgent: false };
  const owner = session.profiles.owner?.(pubkey);
  const profile = session.profiles.snapshot().get(pubkey) as
    | {
        name?: string;
        username?: string;
        picture?: string;
        bot?: boolean;
        isAgent?: boolean;
        ownerPubkey?: string;
        nameIsFallback?: boolean;
      }
    | undefined;
  const resolvedOwner = owner || profile?.ownerPubkey;
  const isAgent = Boolean(resolvedOwner || profile?.isAgent || profile?.bot);
  const rawName = profile?.name?.trim() || profile?.username?.trim();
  const name = rawName && (!profile?.nameIsFallback || rawName.length <= 16) ? rawName : short;
  const rawPic = profile?.picture?.trim();
  const picture = rawPic && /^https?:\/\//i.test(rawPic) ? rawPic : undefined;
  return {
    pubkey,
    name,
    username: profile?.username,
    picture,
    isAgent,
    owner: resolvedOwner,
  };
}

export function ensureProfiles(pubkeys: readonly string[]): void {
  const session = relayRef?.snapshot().session;
  if (!session?.profiles?.ensure) return;
  const map = session.profiles.snapshot();
  const missing = [...new Set(pubkeys)].filter((k) => HEX64.test(k) && !map.has(k));
  if (!missing.length) return;
  void session.profiles.ensure(missing).catch(() => {});
}

export function subscribeProfiles(cb: () => void): () => void {
  const session = relayRef?.snapshot().session;
  if (!session?.profiles?.subscribe) return () => {};
  return session.profiles.subscribe(cb);
}

export function listChannels(): ChannelInfo[] {
  const session = relayRef?.snapshot().session;
  const channelsApi = session?.channels;
  if (!channelsApi?.list) return [];
  const list = channelsApi.list();
  if (list.status === "idle") {
    try {
      channelsApi.ensureList?.();
    } catch {
      // ignore
    }
  }
  return [...list.channels]
    .filter((c) => !c.archived && !c.hidden)
    .sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0))
    .map((c) => ({
      id: c.id,
      name: c.name || c.id.slice(0, 8),
      channelType: c.channelType,
      lastActivityAt: c.lastActivityAt,
    }));
}

type RawChannelRecord = {
  id: string;
  name?: string;
  channelType?: "stream" | "forum" | "dm" | "solo" | "system";
  visibility?: "public" | "private";
  private?: boolean;
  description?: string;
  members?: readonly string[];
  participants?: readonly string[];
  archived?: boolean;
  huddle?: boolean;
  ttlSeconds?: number;
  labels?: readonly string[];
};

const CHANNEL_INDEX_TTL_MS = 30_000;
let cachedChannelsApi: unknown = null;
let cachedChannelsListRef: readonly unknown[] | null = null;
let cachedChannelsBuiltAt = 0;
let cachedChannelById = new Map<string, RawChannelRecord>();

function invalidateChannelCache(): void {
  cachedChannelsApi = null;
  cachedChannelsListRef = null;
  cachedChannelsBuiltAt = 0;
  cachedChannelById.clear();
}

function lookupChannelFromList(
  channelsApi: NonNullable<RelaySnapshot["session"]["channels"]>,
  channelId: string,
): RawChannelRecord | undefined {
  const arr = channelsApi.list?.().channels as readonly RawChannelRecord[] | undefined;
  if (!arr?.length) return undefined;
  const now = Date.now();
  if (
    channelsApi !== cachedChannelsApi ||
    arr !== cachedChannelsListRef ||
    now - cachedChannelsBuiltAt > CHANNEL_INDEX_TTL_MS
  ) {
    cachedChannelById = new Map<string, RawChannelRecord>();
    for (let i = 0; i < arr.length; i++) {
      const ch = arr[i];
      if (ch?.id) cachedChannelById.set(ch.id, ch);
    }
    cachedChannelsApi = channelsApi;
    cachedChannelsListRef = arr;
    cachedChannelsBuiltAt = now;
  }
  return cachedChannelById.get(channelId);
}

export function getChannelName(channelId: string): string | undefined {
  const session = relayRef?.snapshot().session;
  const channelsApi = session?.channels;
  if (channelsApi) {
    const direct = channelsApi.get?.(channelId);
    if (direct?.name) return direct.name;
  }
  const fhName = getFirehoseChannelMeta(channelId)?.name;
  if (fhName) return fhName;
  if (channelsApi) {
    const fromList = lookupChannelFromList(channelsApi, channelId)?.name;
    if (fromList) return fromList;
  }
  return undefined;
}

export function getChannelMeta(channelId: string): ChannelMeta | undefined {
  const session = relayRef?.snapshot().session;
  const channelsApi = session?.channels;
  const fh = getFirehoseChannelMeta(channelId);
  const direct = channelsApi?.get?.(channelId) as RawChannelRecord | undefined;
  // Avoid scanning channelsApi.list() (thousands of channels) on every unjoined firehose event
  // when O(1) direct lookup missed and the Firehose directory already has the channel metadata.
  const raw = direct ?? (!fh && channelsApi ? lookupChannelFromList(channelsApi, channelId) : undefined);
  if (!raw && !fh) return undefined;
  if (!raw && fh) {
    return {
      id: fh.id,
      name: fh.name || fh.id.slice(0, 8),
      channelType: fh.channelType,
      visibility: fh.visibility,
      archived: fh.archived,
    };
  }
  const r = raw!;
  const memberCount = r.members?.length ?? r.participants?.length;
  const visibility = r.visibility ?? (r.private ? "private" : fh?.visibility);
  return {
    id: r.id,
    name: r.name || fh?.name || r.id.slice(0, 8),
    channelType: r.channelType ?? fh?.channelType,
    visibility,
    description: r.description,
    memberCount,
    archived: r.archived ?? fh?.archived,
    huddle: r.huddle,
    ttlSeconds: r.ttlSeconds,
    labels: r.labels,
  };
}

export function subscribeChannels(cb: () => void): () => void {
  const session = relayRef?.snapshot().session;
  const offSession = session?.channels?.subscribeList ? session.channels.subscribeList(cb) : null;
  const offFh = subscribeFirehoseDirectory(cb);
  return () => {
    offSession?.();
    offFh();
  };
}

export function getTypingSnapshot(): readonly TypingEntry[] {
  const session = relayRef?.snapshot().session;
  if (!session?.typing?.snapshot) return [];
  return session.typing.snapshot();
}

export function subscribeTyping(cb: () => void): () => void {
  const session = relayRef?.snapshot().session;
  if (!session?.typing?.subscribe) return () => {};
  return session.typing.subscribe(cb);
}

export const MAX_READ_LIMIT = 500;
export const FIREHOSE_READ_LIMIT = 1000;

export async function queryEvents(
  filter: ReadFilter,
  opts?: { timeoutMs?: number; signal?: AbortSignal; max?: number; projection?: QueryProjection },
): Promise<readonly NostrEvent[]> {
  const signals: AbortSignal[] = [];
  if (bridgeController) signals.push(bridgeController.signal);
  if (opts?.signal) signals.push(opts.signal);
  if (opts?.timeoutMs) signals.push(AbortSignal.timeout(opts.timeoutMs));
  const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];

  // Prefer the direct Firehose WebSocket when live (1,000 events/page, no HTTP throttling),
  // EXCEPT for kind 20001 presence lookups: only Buzz's HTTP bridge synthesizes kind 20001 from Redis.
  if (isFirehoseLive() && !filter.kinds?.includes(20001)) {
    try {
      const fhLimit = Math.min(FIREHOSE_READ_LIMIT, Math.max(1, filter.limit ?? FIREHOSE_READ_LIMIT));
      const fhMax = opts?.max !== undefined ? Math.max(fhLimit, opts.max) : fhLimit;
      const events = await firehoseQuery(
        { ...filter, limit: fhLimit },
        { max: fhMax, timeoutMs: opts?.timeoutMs ?? 25_000, signal, projection: opts?.projection },
      );
      lastQueryError = null;
      return events;
    } catch (err) {
      if (signal?.aborted) throw err;
      // Fall through to ctx.relay if the firehose drops mid-query.
    }
  }

  const snap = relayRef?.snapshot();
  if (!snap || snap.status !== "ready") {
    throw new Error("Relay is not ready");
  }
  const normalized = {
    ...filter,
    limit: Math.min(MAX_READ_LIMIT, Math.max(1, filter.limit ?? MAX_READ_LIMIT)),
  };
  const readOpts = signal ? { signal } : {};

  if (snap.session.snapshotRead) {
    try {
      const events = await snap.session.snapshotRead([normalized as never], readOpts);
      lastQueryError = null;
      return events as readonly NostrEvent[];
    } catch (err) {
      if (signal?.aborted) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      lastQueryError = msg;
      console.warn("[buzz-vizz] snapshotRead failed:", msg, normalized);
      if (!snap.session.readRemote) throw err;
      try {
        const events = await snap.session.readRemote([normalized as never], readOpts);
        lastQueryError = null;
        return events as readonly NostrEvent[];
      } catch (err2) {
        lastQueryError = err2 instanceof Error ? err2.message : String(err2);
        throw err2;
      }
    }
  }

  if (!snap.session.readRemote) {
    throw new Error("Relay reader is not available");
  }
  try {
    const events = await snap.session.readRemote([normalized as never], readOpts);
    lastQueryError = null;
    return events as readonly NostrEvent[];
  } catch (err) {
    lastQueryError = err instanceof Error ? err.message : String(err);
    throw err;
  }
}

/**
 * Page a finite query backwards with `until`. Uses the Firehose WebSocket directly when live
 * (1,000 events/page in a single worker round-trip), otherwise pages ctx.relay at 500/page.
 */
export async function queryEventsPaged(
  filter: ReadFilter,
  opts?: { maxEvents?: number; timeoutMs?: number; signal?: AbortSignal; projection?: QueryProjection },
): Promise<NostrEvent[]> {
  const maxEvents = opts?.maxEvents ?? 20_000;
  if (isFirehoseLive()) {
    try {
      const events = await firehoseQuery(
        { ...filter, limit: Math.min(FIREHOSE_READ_LIMIT, maxEvents) },
        { max: maxEvents, timeoutMs: opts?.timeoutMs ?? 60_000, signal: opts?.signal, projection: opts?.projection },
      );
      return [...events];
    } catch (err) {
      if (opts?.signal?.aborted || bridgeController?.signal.aborted) throw err;
      // Fall through to ctx.relay if the firehose drops.
    }
  }
  const pageSize = Math.min(MAX_READ_LIMIT, Math.max(1, filter.limit ?? MAX_READ_LIMIT));
  const out: NostrEvent[] = [];
  const seen = new Set<string>();
  let until = filter.until;

  while (out.length < maxEvents) {
    const req: ReadFilter = { ...filter, limit: Math.min(pageSize, maxEvents - out.length) };
    if (until !== undefined) req.until = until;
    const got = await queryEvents(req, opts);
    if (!got.length) break;
    let oldest = Infinity;
    let fresh = 0;
    for (const e of got) {
      if (e.created_at < oldest) oldest = e.created_at;
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      out.push(e);
      fresh++;
    }
    if (got.length < (req.limit ?? pageSize) || fresh === 0 || !Number.isFinite(oldest)) break;
    until = oldest === until ? oldest - 1 : oldest;
    if (filter.since !== undefined && until < filter.since) break;
  }
  return out;
}

/**
 * Fetch presence heartbeats (kind 20001) in batches of 256 authors (Buzz's HTTP presence
 * admission cap) and feed them into the live event stream so Presence shows who is online/away.
 *
 * Buzz's HTTP bridge synthesizes kind 20001 events signed by the relay keypair with the
 * subject's pubkey in the `["p", pubkey]` tag; unwrap that tag so each person maps to
 * their own dot instead of collapsing onto the relay's pubkey.
 */
const PRESENCE_BATCH = 256;
const PRESENCE_CONCURRENCY = 4;
export async function pollPresenceForAuthors(authors: readonly string[], signal?: AbortSignal): Promise<number> {
  const unique = [...new Set(authors)].filter((k) => HEX64.test(k));
  if (!unique.length) return 0;
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += PRESENCE_BATCH) {
    batches.push(unique.slice(i, i + PRESENCE_BATCH));
  }
  let cursor = 0;
  let total = 0;
  const worker = async () => {
    while (cursor < batches.length) {
      if (signal?.aborted || bridgeController?.signal.aborted) break;
      const batch = batches[cursor++];
      try {
        const got = await queryEvents(
          { kinds: [20001], authors: batch, limit: batch.length },
          { timeoutMs: 15_000, signal },
        );
        if (got.length) {
          const unwrapped = got.map((e) => {
            const subject = tag(e, "p");
            return subject && HEX64.test(subject) ? { ...e, pubkey: subject } : e;
          });
          total += unwrapped.length;
          emitLiveEvents(unwrapped);
        }
      } catch {
        // Best effort: skip failed batch and continue.
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PRESENCE_CONCURRENCY, batches.length) }, () => worker()),
  );
  return total;
}
