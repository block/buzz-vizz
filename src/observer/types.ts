import type {
  BridgeState,
  ChannelInfo,
  ChannelMeta,
  FirehoseState,
  NostrEvent,
  ProfileSummary,
  QueryProjection,
  ReadFilter,
  TypingEntry,
} from "../relay-bridge";

/** Data capabilities a visualization declares in the gallery registry. */
export type ObserverCapability =
  | "live"
  | "presence"
  | "typing"
  | "neighborhoods"
  | "dayEvents"
  | "dayHistory";

export type ObserverState = {
  /** True once the user has initiated observation (via Start observing or opening a viz). */
  active: boolean;
  relay: BridgeState;
  firehose: FirehoseState;
  relayUrl: string | null;
};

/**
 * Unified read-only observation API handed to every visualization in the gallery.
 * Abstracts transport routing (direct Firehose WebSocket vs Buzz ctx.relay HTTP fallback),
 * deduplication, presence unwrapping, and unified caching behind one stable contract.
 */
export type RelayObserver = {
  getState: () => ObserverState;
  subscribeState: (cb: () => void) => () => void;
  start: () => void;
  pause: () => void;
  pairDirectStream: (relayUrl?: string) => Promise<void>;
  unpairDirectStream: () => Promise<void>;
  clearAllCaches: () => Promise<void>;
  subscribeLive: (cb: (events: readonly NostrEvent[]) => void) => () => void;
  queryEvents: (
    filter: ReadFilter,
    opts?: { timeoutMs?: number; signal?: AbortSignal; max?: number; projection?: QueryProjection },
  ) => Promise<readonly NostrEvent[]>;
  queryEventsPaged: (
    filter: ReadFilter,
    opts?: { maxEvents?: number; timeoutMs?: number; signal?: AbortSignal; projection?: QueryProjection },
  ) => Promise<NostrEvent[]>;
  pollPresenceForAuthors: (authors: readonly string[], signal?: AbortSignal) => Promise<number>;
  getProfileSummary: (pubkey: string) => ProfileSummary;
  ensureProfiles: (pubkeys: readonly string[]) => void;
  subscribeProfiles: (cb: () => void) => () => void;
  listChannels: () => ChannelInfo[];
  getChannelName: (channelId: string) => string | undefined;
  getChannelMeta: (channelId: string) => ChannelMeta | undefined;
  subscribeChannels: (cb: () => void) => () => void;
  getTypingSnapshot: () => readonly TypingEntry[];
  subscribeTyping: (cb: () => void) => () => void;
  canNavigate: () => boolean;
  navigateToConversation: (
    channelId: string,
    opts?: { messageId?: string; threadRootId?: string },
  ) => Promise<boolean>;
};
