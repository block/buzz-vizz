// Whole-relay 24-hour causal trace data model for Buzz Vizz:
// Stationary channel ordering, causal depth & cascade roots, strict causal pathway tracing
// (with optional actor bridges), and Mind / My Fleet focus.
// Every mark, arch, ring, root, and cross-channel ligature maps 1-to-1 to verifiable Nostr/Buzz relay events.
import { channelOf, isAgentEvent, ownerOf, tag, type NostrEvent } from "./relay-bridge";

const HEX64 = /^[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUZZ_MSG_RE = /buzz:\/\/message\?([^\s<>)\]"']+)/gi;
const BUZZ_CHAN_RE = /buzz:\/\/channel\/([0-9a-f-]{8,64})(?:\/([0-9a-f]{64}))?/gi;

export const DAY_MS = 24 * 3600_000;
export const SPARK_BINS = 24;
export const SPARK_WINDOW_MS = DAY_MS;

export type CausalVia = "request" | "reply" | "root" | "e";
export type SynapseKind = "causal" | "citation" | "bridge" | "fleet";

export type CitedLink = {
  channelId?: string;
  eventId?: string;
  threadId?: string;
};

export type ReactionGroup = {
  emoji: string;
  count: number;
  pubkeys: string[];
};

export type ConnectomeEvent = {
  id: string;
  event: NostrEvent;
  channelId: string;
  threadId: string;
  pubkey: string;
  isAgent: boolean;
  ownerPubkey: string | null;
  audience: "agents" | "everyone";
  tsMs: number;
  createdAt: number;
  content: string;
  preview: string;
  parentId: string | null;
  via: CausalVia | null;
  rootId: string | null;
  mentions: string[];
  citedLinks: CitedLink[];
  reactions: ReactionGroup[];
  parentLoaded: boolean;
  /** Resolved in-graph strict causal parent (reply/request or explicit buzz:// citation). */
  causalParentId: string | null;
  /** Depth from the depth-0 origin along strict causal edges (0 = unprompted/origin). */
  depth: number;
  /** Depth-0 origin event id for this cascade. */
  cascadeRootId: string;
  /** Total downstream descendants triggered by this message (strict causality). */
  descendantCount: number;
  /** Deterministic fractional branch offset in [-0.5, 0.5] among siblings for Cascade Field legibility. */
  branchOffset: number;
};

export type ThreadNeuron = {
  id: string;
  channelId: string;
  title: string;
  events: ConnectomeEvent[];
  actors: Set<string>;
  humanCount: number;
  agentCount: number;
  firstActivityMs: number;
  lastActivityMs: number;
  typingPubkeys: Set<string>;
  energy: number;
  agentsOnly: boolean;
};

export type ChannelRegion = {
  id: string;
  name: string;
  threads: ThreadNeuron[];
  eventCount: number;
  humanCount: number;
  agentCount: number;
  actors: Set<string>;
  lastActivityMs: number;
  typingActors: Set<string>;
  isCurrent: boolean;
  heat: number;
  agentRatio: number;
  sparkHuman: number[];
  sparkAgent: number[];
  sparkPeak: number;
  crossLinkCount: number;
};

export type Synapse = {
  id: string;
  kind: SynapseKind;
  fromChannelId: string;
  fromThreadId: string;
  fromEventId: string;
  toChannelId: string;
  toThreadId: string;
  toEventId: string;
  actorPubkey: string;
  isAgent: boolean;
  via: CausalVia | "citation" | "bridge" | "fleet";
  tsMs: number;
  deltaMs: number;
  crossChannel: boolean;
  strength: number;
};

export type CrossChannelBundle = {
  key: string;
  fromChannelId: string;
  toChannelId: string;
  citationCount: number;
  bridgeCount: number;
  fleetCount: number;
  sharedActors: string[];
  synapses: Synapse[];
  lastTsMs: number;
  strongestKind: "citation" | "bridge" | "fleet";
};

export type ActorSummary = {
  pubkey: string;
  name: string;
  isAgent: boolean;
  ownerPubkey: string | null;
  ownedAgents: string[];
  channels: Set<string>;
  threads: Set<string>;
  eventCount: number;
  lastActivityMs: number;
  isTyping: boolean;
};

export type TypingSignal = {
  channelId: string;
  threadRootId?: string;
  pubkey: string;
  atMs: number;
};

export type ConnectomeGraph = {
  channels: ChannelRegion[];
  channelById: Map<string, ChannelRegion>;
  /** Stationary channel slot order (persisted across live arrivals so staves & rings never jump). */
  channelOrder: string[];
  threads: ThreadNeuron[];
  threadById: Map<string, ThreadNeuron>;
  /** Every message in the active window across the entire relay (chronological). */
  events: ConnectomeEvent[];
  eventById: Map<string, ConnectomeEvent>;
  synapses: Synapse[];
  synapseById: Map<string, Synapse>;
  /** Pre-indexed outgoing non-fleet synapses by source event ID for O(1) hover tracing. */
  outByEvent: Map<string, Synapse[]>;
  /** Pre-indexed incoming non-fleet synapses by target event ID for O(1) hover tracing. */
  inByEvent: Map<string, Synapse[]>;
  crossChannelBundles: CrossChannelBundle[];
  actorByPubkey: Map<string, ActorSummary>;
  sparkScaleMax: number;
  minTsMs: number;
  maxTsMs: number;
  maxDepth: number;
  cascadeCount: number;
  tracedEventCount: number;
  totalEvents: number;
  activeChannelCount: number;
  crossChannelCount: number;
  citationLinkCount: number;
  humanCount: number;
  agentCount: number;
  typingCount: number;
};

export type TraceStepRelation =
  | "origin"
  | "asked-agent"
  | "agent-replied"
  | "replied"
  | "cited"
  | "bridged";

export type TraceStep = {
  index: number;
  event: ConnectomeEvent;
  channelName: string;
  actorName: string;
  relation: TraceStepRelation;
  relationLabel: string;
  deltaMs: number | null;
  isSelected: boolean;
  crossChannelFromPrev: boolean;
  isBridgeStep: boolean;
  parentEventId: string | null;
  parentStepIndex: number | null;
  parentActorName: string | null;
};

export type CausalPathway = {
  focusEventId: string;
  focusThreadId: string;
  includeBridges: boolean;
  availableBridgeCount: number;
  steps: TraceStep[];
  eventIds: Set<string>;
  threadIds: Set<string>;
  channelIds: Set<string>;
  channelFirstStep: Map<string, number>;
  synapseIds: Set<string>;
  synapses: Synapse[];
  humanActorCount: number;
  agentActorCount: number;
  spanMs: number;
  crossChannelHops: number;
  missingParentId: string | null;
};

export type MindFocus = {
  rootPubkey: string;
  label: string;
  isFleet: boolean;
  actorPubkeys: Set<string>;
  channelIds: Set<string>;
  threadIds: Set<string>;
  eventIds: Set<string>;
  synapseIds: Set<string>;
};

export type ParsedTraceTarget = {
  eventId?: string;
  channelId?: string;
};

/** Parse a `buzz-vizz:trace:<id>?h=<ch>`, `buzz://` link, or bare 64-hex event ID. */
export function parseTraceInput(raw: string): ParsedTraceTarget | null {
  const s = raw.trim();
  if (!s) return null;
  if (HEX64.test(s)) return { eventId: s };

  if (s.startsWith("buzz-vizz:trace:")) {
    const rest = s.slice("buzz-vizz:trace:".length);
    const [idPart, queryPart] = rest.split("?");
    const params = queryPart ? new URLSearchParams(queryPart) : null;
    const ch = params?.get("h") ?? params?.get("channel") ?? undefined;
    return {
      eventId: idPart && HEX64.test(idPart) ? idPart : undefined,
      channelId: ch && (UUID_RE.test(ch) || ch.length >= 6) ? ch : undefined,
    };
  }

  try {
    const url = new URL(s);
    if (url.protocol === "buzz:") {
      const ch = url.searchParams.get("channel") ?? url.searchParams.get("h") ?? undefined;
      const id = url.searchParams.get("id") ?? url.searchParams.get("thread") ?? undefined;
      if (url.hostname === "channel") {
        const parts = url.pathname.replace(/^\/+/, "").split("/").filter(Boolean);
        return {
          channelId: parts[0] || ch,
          eventId: parts[1] && HEX64.test(parts[1]) ? parts[1] : id && HEX64.test(id) ? id : undefined,
        };
      }
      if (id || ch) {
        return {
          eventId: id && HEX64.test(id) ? id : undefined,
          channelId: ch || undefined,
        };
      }
    }
  } catch {
    // Fallback regex scan below
  }

  const hexMatch = s.match(/\b[0-9a-f]{64}\b/);
  const uuidMatch = s.match(UUID_RE);
  if (hexMatch || uuidMatch) {
    return { eventId: hexMatch?.[0], channelId: uuidMatch?.[0] };
  }
  return null;
}

export function extractBuzzLinks(content: string): CitedLink[] {
  if (!content || !content.includes("buzz://")) return [];
  const out: CitedLink[] = [];
  const seen = new Set<string>();

  BUZZ_MSG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BUZZ_MSG_RE.exec(content)) !== null) {
    const params = new URLSearchParams(m[1]);
    const channelId = params.get("channel") ?? params.get("h") ?? undefined;
    const eventId = params.get("id") ?? undefined;
    const threadId = params.get("thread") ?? undefined;
    const cleanId = eventId && HEX64.test(eventId) ? eventId : undefined;
    const cleanThread = threadId && HEX64.test(threadId) ? threadId : undefined;
    if (!channelId && !cleanId) continue;
    const key = `${channelId ?? ""}|${cleanId ?? ""}|${cleanThread ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ channelId, eventId: cleanId, threadId: cleanThread });
  }

  BUZZ_CHAN_RE.lastIndex = 0;
  while ((m = BUZZ_CHAN_RE.exec(content)) !== null) {
    const channelId = m[1];
    const eventId = m[2] && HEX64.test(m[2]) ? m[2] : undefined;
    const key = `${channelId}|${eventId ?? ""}|`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ channelId, eventId });
  }
  return out;
}

export function buzzMessageLink(channelId: string, eventId: string, threadId?: string): string {
  const params = new URLSearchParams({ channel: channelId, id: eventId });
  if (threadId && threadId !== eventId) params.set("thread", threadId);
  return `buzz://message?${params.toString()}`;
}

export function eventTimestampMs(e: NostrEvent): number {
  const msTag = tag(e, "ms");
  const ms = msTag ? Number.parseInt(msTag, 10) : 0;
  return e.created_at * 1000 + (Number.isFinite(ms) && ms >= 0 && ms < 1000 ? ms : 0);
}

export function cleanPreview(content: string, maxLen = 110): string {
  const oneLine = content
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " [image] ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/buzz:\/\/\S+/g, " [link] ")
    .replace(/[#*_`>~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!oneLine) return "(attachment)";
  return oneLine.length <= maxLen ? oneLine : `${oneLine.slice(0, maxLen - 1)}…`;
}

function parseCausalTags(e: NostrEvent): {
  parentId: string | null;
  via: CausalVia | null;
  rootId: string | null;
  mentions: string[];
  extraETags: string[];
} {
  let requestId: string | null = null;
  let replyId: string | null = null;
  let rootId: string | null = null;
  let fallbackE: string | null = null;
  const mentions: string[] = [];
  const seenMention = new Set<string>();
  const extraETags: string[] = [];

  for (const t of e.tags) {
    if (t[0] === "buzz:request" && t[1] && HEX64.test(t[1]) && !requestId) {
      requestId = t[1];
    } else if (t[0] === "e" && t[1] && HEX64.test(t[1])) {
      const marker = t[3];
      if (marker === "reply" && !replyId) replyId = t[1];
      else if (marker === "root" && !rootId) rootId = t[1];
      else if (marker === "mention") extraETags.push(t[1]);
      else if (!marker) fallbackE = t[1];
    } else if (t[0] === "p" && t[1] && HEX64.test(t[1]) && !seenMention.has(t[1])) {
      seenMention.add(t[1]);
      mentions.push(t[1]);
    }
  }

  if (requestId) return { parentId: requestId, via: "request", rootId, mentions, extraETags };
  if (replyId) return { parentId: replyId, via: "reply", rootId, mentions, extraETags };
  if (rootId) return { parentId: rootId, via: "root", rootId, mentions, extraETags };
  if (fallbackE) return { parentId: fallbackE, via: "e", rootId: null, mentions, extraETags };
  return { parentId: null, via: null, rootId: null, mentions, extraETags };
}

function namePrefixScore(a: string, b: string): number {
  const la = a.toLowerCase().split(/[-_\s]+/);
  const lb = b.toLowerCase().split(/[-_\s]+/);
  if (!la[0] || !lb[0]) return 0;
  let score = 0;
  if (la[0] === lb[0] && la[0].length >= 2) score += 1.4;
  if (la.length > 1 && lb.length > 1 && la[la.length - 1] === lb[lb.length - 1] && la[la.length - 1].length >= 3) {
    score += 0.7;
  }
  return score;
}

/**
 * Compute a calm, cluster-preserving channel order that keeps related channels adjacent
 * AND preserves previously assigned slots so staves and rings NEVER jump as live events stream in.
 */
export function orderChannelsStationary(
  channels: readonly ChannelRegion[],
  bundles: readonly CrossChannelBundle[],
  prevOrder?: readonly string[],
): ChannelRegion[] {
  if (channels.length <= 1) return [...channels];
  const byId = new Map(channels.map((c) => [c.id, c]));

  const locked: ChannelRegion[] = [];
  const placed = new Set<string>();
  if (prevOrder && prevOrder.length > 0) {
    for (const id of prevOrder) {
      const ch = byId.get(id);
      if (ch && !placed.has(id)) {
        locked.push(ch);
        placed.add(id);
      }
    }
  }

  const remaining = channels.filter((c) => !placed.has(c.id));
  if (remaining.length <= 1) return [...locked, ...remaining];

  const affinity = new Map<string, number>();
  const addAff = (a: string, b: string, w: number) => {
    if (a === b) return;
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    affinity.set(k, (affinity.get(k) ?? 0) + w);
  };
  const getAff = (a: string, b: string) => affinity.get(a < b ? `${a}|${b}` : `${b}|${a}`) ?? 0;

  for (const b of bundles) {
    addAff(b.fromChannelId, b.toChannelId, b.citationCount * 4 + b.bridgeCount * 2 + b.fleetCount * 0.8);
  }
  for (let i = 0; i < remaining.length; i++) {
    for (let j = i + 1; j < remaining.length; j++) {
      const a = remaining[i];
      const b = remaining[j];
      const pref = namePrefixScore(a.name, b.name);
      if (pref > 0) addAff(a.id, b.id, pref);
      let shared = 0;
      for (const pk of a.actors) {
        if (b.actors.has(pk)) shared++;
      }
      if (shared >= 2) addAff(a.id, b.id, Math.min(2.5, shared * 0.45));
    }
  }

  remaining.sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    return b.eventCount - a.eventCount || b.crossLinkCount - a.crossLinkCount || a.name.localeCompare(b.name);
  });

  const walk: ChannelRegion[] = [];
  const pool = [...remaining];

  let cur = pool.shift()!;
  walk.push(cur);

  while (pool.length > 0) {
    let bestIdx = 0;
    let bestScore = -1;
    for (let i = 0; i < pool.length; i++) {
      const cand = pool[i];
      const score = getAff(cur.id, cand.id) * 10 + Math.log2(1 + cand.eventCount) * 0.35;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestScore <= 1.2) {
      pool.sort((a, b) => b.eventCount - a.eventCount || b.crossLinkCount - a.crossLinkCount || a.name.localeCompare(b.name));
      bestIdx = 0;
    }
    cur = pool.splice(bestIdx, 1)[0];
    walk.push(cur);
  }

  return [...locked, ...walk];
}

export type BuildConnectomeOptions = {
  nowMs: number;
  currentChannelId?: string;
  typingSignals: readonly TypingSignal[];
  resolveChannelName: (channelId: string) => string;
  resolveProfile: (pubkey: string) => { name: string; isAgent: boolean; owner?: string };
  cutoffMs?: number;
  windowStartMs?: number;
  prevChannelOrder?: readonly string[];
  /** Optional limit on staves/rings shown in channel-lane plates (default 64; all events stay in graph). */
  maxChannels?: number;
};

const BRIDGE_CROSS_CHANNEL_MAX_MS = 20 * 60_000;
const BRIDGE_SAME_CHANNEL_MAX_MS = 4 * 60_000;

export function buildConnectomeGraph(
  rawEvents: readonly NostrEvent[],
  opts: BuildConnectomeOptions,
): ConnectomeGraph {
  const {
    nowMs,
    currentChannelId,
    typingSignals,
    resolveChannelName,
    resolveProfile: lookupProfile,
    cutoffMs,
    windowStartMs,
    prevChannelOrder,
    maxChannels = 64,
  } = opts;
  const effectiveNowMs = cutoffMs ?? nowMs;

  // Resolve once per actor per build, so the next profile revision still takes effect.
  const profiles = new Map<string, ReturnType<typeof lookupProfile>>();
  const resolveProfile = (pk: string) => {
    let profile = profiles.get(pk);
    if (!profile) {
      profile = lookupProfile(pk);
      profiles.set(pk, profile);
    }
    return profile;
  };

  const msgById = new Map<string, NostrEvent>();
  const reactionMap = new Map<string, Map<string, Set<string>>>();

  for (const e of rawEvents) {
    const ts = eventTimestampMs(e);
    if (cutoffMs !== undefined && ts > cutoffMs) continue;
    if (windowStartMs !== undefined && ts < windowStartMs) continue;

    if (e.kind === 9 || e.kind === 1111) {
      const ch = channelOf(e);
      if (!ch) continue;
      if (!msgById.has(e.id)) msgById.set(e.id, e);
    } else if (e.kind === 7) {
      let target: string | null = null;
      for (let i = e.tags.length - 1; i >= 0; i--) {
        const t = e.tags[i];
        if (t[0] === "e" && t[1] && HEX64.test(t[1])) {
          target = t[1];
          break;
        }
      }
      if (!target) continue;
      const emoji = (e.content || "+").trim() || "+";
      let byEmoji = reactionMap.get(target);
      if (!byEmoji) {
        byEmoji = new Map();
        reactionMap.set(target, byEmoji);
      }
      let pks = byEmoji.get(emoji);
      if (!pks) {
        pks = new Set();
        byEmoji.set(emoji, pks);
      }
      pks.add(e.pubkey);
    }
  }

  const rawSorted = [...msgById.values()].sort((a, b) => eventTimestampMs(a) - eventTimestampMs(b));
  const eventById = new Map<string, ConnectomeEvent>();
  const extraETagsByEvent = new Map<string, string[]>();

  for (const e of rawSorted) {
    const ch = channelOf(e)!;
    const prof = resolveProfile(e.pubkey);
    const explicitOwner = ownerOf(e);
    const ownerPubkey = explicitOwner || prof.owner || null;
    const isAgent = isAgentEvent(e) || prof.isAgent || Boolean(ownerPubkey);
    const audience = tag(e, "audience") === "agents" ? "agents" : "everyone";
    const { parentId, via, rootId, mentions, extraETags } = parseCausalTags(e);
    const citedLinks = extractBuzzLinks(e.content);

    const reactions: ReactionGroup[] = [];
    const rMap = reactionMap.get(e.id);
    if (rMap) {
      for (const [emoji, pks] of rMap) {
        reactions.push({ emoji, count: pks.size, pubkeys: [...pks] });
      }
      reactions.sort((a, b) => b.count - a.count);
    }

    const node: ConnectomeEvent = {
      id: e.id,
      event: e,
      channelId: ch,
      threadId: rootId || e.id,
      pubkey: e.pubkey,
      isAgent,
      ownerPubkey,
      audience,
      tsMs: eventTimestampMs(e),
      createdAt: e.created_at,
      content: e.content,
      preview: cleanPreview(e.content),
      parentId,
      via,
      rootId,
      mentions,
      citedLinks,
      reactions,
      parentLoaded: false,
      causalParentId: null,
      depth: 0,
      cascadeRootId: e.id,
      descendantCount: 0,
      branchOffset: 0,
    };
    eventById.set(node.id, node);
    if (extraETags.length) extraETagsByEvent.set(node.id, extraETags);
  }

  // Cache the last reachable same-channel ancestor, including explicit roots.
  // A missing direct parent is the node's own thread ID, but descendants stop
  // at the last *loaded* node. Keep those two answers separate.
  const ancestorRoots = new Map<string, string>();
  const ancestorRoot = (node: ConnectomeEvent): string => {
    if (!node.parentId) return node.id;
    const cached = ancestorRoots.get(node.id);
    if (cached !== undefined) return cached;
    const direct = eventById.get(node.parentId);
    if (!direct || direct.channelId !== node.channelId) return node.id;
    const directRoot = direct.rootId ?? ancestorRoots.get(direct.id);
    if (directRoot !== undefined) {
      ancestorRoots.set(node.id, directRoot);
      return directRoot;
    }
    const path = new Set<string>();
    let cur = node;
    let root: string;
    for (;;) {
      path.add(cur.id);
      const parent = cur.parentId ? eventById.get(cur.parentId) : undefined;
      if (!parent || parent.channelId !== node.channelId) {
        root = cur.id;
        break;
      }
      if (path.has(parent.id)) {
        // Each starting point in a cycle stops just before revisiting itself.
        // Don't share that result with other nodes.
        return cur.id;
      }
      const known = parent.rootId ?? ancestorRoots.get(parent.id);
      if (known !== undefined) {
        root = known;
        break;
      }
      cur = parent;
    }
    for (const id of path) ancestorRoots.set(id, root);
    return root;
  };

  // Second pass: resolve parentLoaded, canonical threadId, and strict causalParentId
  const events: ConnectomeEvent[] = [];
  for (const node of eventById.values()) {
    node.parentLoaded = Boolean(node.parentId && eventById.has(node.parentId));
    node.threadId = node.rootId ?? (node.parentId && !node.parentLoaded ? node.parentId : ancestorRoot(node));

    // Resolve strict causal parent (prefer direct reply/request if earlier or equal; else explicit citation)
    let cParent: string | null = null;
    if (node.parentId && node.parentId !== node.id) {
      const p = eventById.get(node.parentId);
      if (p && p.tsMs <= node.tsMs) cParent = p.id;
    }
    if (!cParent) {
      for (const link of node.citedLinks) {
        if (link.eventId && link.eventId !== node.id) {
          const p = eventById.get(link.eventId);
          if (p && p.tsMs <= node.tsMs) {
            cParent = p.id;
            break;
          }
        }
      }
    }
    if (!cParent) {
      const extras = extraETagsByEvent.get(node.id);
      if (extras) {
        for (const refId of extras) {
          if (refId === node.id) continue;
          const p = eventById.get(refId);
          if (p && p.tsMs <= node.tsMs) {
            cParent = p.id;
            break;
          }
        }
      }
    }
    node.causalParentId = cParent;
    events.push(node);
  }

  // Events and their sibling lists follow rawSorted insertion order, including ties.
  // Third pass: compute causal depth, cascadeRootId, descendantCount, and sibling branchOffset
  const childrenByParent = new Map<string, ConnectomeEvent[]>();
  for (const ev of events) {
    if (ev.causalParentId) {
      let arr = childrenByParent.get(ev.causalParentId);
      if (!arr) {
        arr = [];
        childrenByParent.set(ev.causalParentId, arr);
      }
      arr.push(ev);
    }
  }

  let maxDepth = 0;
  for (const ev of events) {
    if (!ev.causalParentId) {
      ev.depth = 0;
      ev.cascadeRootId = ev.id;
      continue;
    }
    const parent = eventById.get(ev.causalParentId)!;
    // Strictly earlier parents are already resolved and cannot lead back to ev.
    // At the 48-hop limit the ancestor slides forward, so follow the links.
    if (parent.tsMs < ev.tsMs && parent.depth < 48) {
      ev.depth = parent.depth + 1;
      ev.cascadeRootId = parent.cascadeRootId;
    } else {
      let cur = ev;
      let ties: Set<string> | undefined;
      while (cur.causalParentId && ev.depth < 48) {
        const next = eventById.get(cur.causalParentId)!;
        // Causal timestamps never increase. Only tied timestamps can cycle.
        if (next.tsMs === cur.tsMs) {
          ties ??= new Set<string>();
          ties.add(cur.id);
          if (ties.has(next.id)) break;
        }
        cur = next;
        ev.depth++;
      }
      ev.cascadeRootId = cur.id;
    }
    if (ev.depth > maxDepth) maxDepth = ev.depth;
  }

  // Assign deterministic sibling branch offsets & propagate descendant counts bottom-up
  for (const [, kids] of childrenByParent) {
    if (kids.length <= 1) continue;
    for (let i = 0; i < kids.length; i++) {
      kids[i].branchOffset = i / (kids.length - 1) - 0.5;
    }
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev.causalParentId) {
      const p = eventById.get(ev.causalParentId);
      if (p) p.descendantCount += 1 + ev.descendantCount;
    }
  }

  let cascadeCount = 0;
  let tracedEventCount = 0;
  for (const ev of events) {
    if (ev.depth === 0 && ev.descendantCount > 0) cascadeCount++;
    if (ev.depth > 0 || ev.descendantCount > 0) tracedEventCount++;
  }

  // Build ChannelRegions & ThreadNeurons across ALL events
  const channelById = new Map<string, ChannelRegion>();
  const threadById = new Map<string, ThreadNeuron>();
  const threadMapByChannel = new Map<string, Map<string, ThreadNeuron>>();
  const actorByPubkey = new Map<string, ActorSummary>();

  const ensureChannel = (chId: string): ChannelRegion => {
    let reg = channelById.get(chId);
    if (!reg) {
      reg = {
        id: chId,
        name: resolveChannelName(chId),
        threads: [],
        eventCount: 0,
        humanCount: 0,
        agentCount: 0,
        actors: new Set(),
        lastActivityMs: 0,
        typingActors: new Set(),
        isCurrent: chId === currentChannelId,
        heat: 0,
        agentRatio: 0,
        sparkHuman: new Array<number>(SPARK_BINS).fill(0),
        sparkAgent: new Array<number>(SPARK_BINS).fill(0),
        sparkPeak: 0,
        crossLinkCount: 0,
      };
      channelById.set(chId, reg);
      threadMapByChannel.set(chId, new Map());
    }
    return reg;
  };

  const ensureActor = (pk: string, knownAgent?: boolean, knownOwner?: string | null): ActorSummary => {
    let a = actorByPubkey.get(pk);
    if (!a) {
      const prof = resolveProfile(pk);
      const owner = knownOwner ?? prof.owner ?? null;
      const isAgent = Boolean(knownAgent || prof.isAgent || owner);
      a = {
        pubkey: pk,
        name: prof.name,
        isAgent,
        ownerPubkey: owner,
        ownedAgents: [],
        channels: new Set(),
        threads: new Set(),
        eventCount: 0,
        lastActivityMs: 0,
        isTyping: false,
      };
      actorByPubkey.set(pk, a);
    } else {
      if (knownAgent) a.isAgent = true;
      if (knownOwner && !a.ownerPubkey) a.ownerPubkey = knownOwner;
    }
    return a;
  };

  if (currentChannelId) ensureChannel(currentChannelId);

  let minTsMs = Infinity;
  let maxTsMs = 0;
  for (const ev of events) {
    if (ev.tsMs < minTsMs) minTsMs = ev.tsMs;
    if (ev.tsMs > maxTsMs) maxTsMs = ev.tsMs;
  }

  const sparkEndMs = Math.max(effectiveNowMs, maxTsMs);
  const sparkSpanMs =
    windowStartMs !== undefined
      ? Math.max(60 * 60_000, sparkEndMs - windowStartMs)
      : SPARK_WINDOW_MS;
  const sparkStartMs = sparkEndMs - sparkSpanMs;

  for (const ev of events) {
    const reg = ensureChannel(ev.channelId);
    reg.eventCount++;
    reg.actors.add(ev.pubkey);
    if (ev.tsMs > reg.lastActivityMs) reg.lastActivityMs = ev.tsMs;

    if (ev.tsMs >= sparkStartMs && ev.tsMs <= sparkEndMs) {
      const frac = (ev.tsMs - sparkStartMs) / sparkSpanMs;
      const bin = Math.min(SPARK_BINS - 1, Math.max(0, Math.floor(frac * SPARK_BINS)));
      if (ev.isAgent) reg.sparkAgent[bin]++;
      else reg.sparkHuman[bin]++;
    }

    const chThreads = threadMapByChannel.get(ev.channelId)!;
    const threadKey = `${ev.channelId}:${ev.threadId}`;
    let th = chThreads.get(ev.threadId);
    if (!th) {
      th = {
        id: threadKey,
        channelId: ev.channelId,
        title: ev.preview,
        events: [],
        actors: new Set(),
        humanCount: 0,
        agentCount: 0,
        firstActivityMs: ev.tsMs,
        lastActivityMs: ev.tsMs,
        typingPubkeys: new Set(),
        energy: 0,
        agentsOnly: true,
      };
      chThreads.set(ev.threadId, th);
      threadById.set(th.id, th);
    }
    if (ev.id === ev.threadId) {
      th.title = ev.preview;
    }
    th.events.push(ev);
    th.actors.add(ev.pubkey);
    if (ev.tsMs < th.firstActivityMs) th.firstActivityMs = ev.tsMs;
    if (ev.tsMs > th.lastActivityMs) th.lastActivityMs = ev.tsMs;
    if (ev.audience === "everyone") th.agentsOnly = false;

    const actor = ensureActor(ev.pubkey, ev.isAgent, ev.ownerPubkey);
    actor.channels.add(ev.channelId);
    actor.threads.add(th.id);
    actor.eventCount++;
    if (ev.tsMs > actor.lastActivityMs) actor.lastActivityMs = ev.tsMs;
    if (actor.ownerPubkey) {
      const owner = ensureActor(actor.ownerPubkey, false, null);
      if (!owner.ownedAgents.includes(actor.pubkey)) owner.ownedAgents.push(actor.pubkey);
    }
  }

  let typingCount = 0;
  if (cutoffMs === undefined) {
    for (const sig of typingSignals) {
      if (!sig.channelId || !HEX64.test(sig.pubkey)) continue;
      if (effectiveNowMs - sig.atMs > 18_000) continue;
      const reg = ensureChannel(sig.channelId);
      reg.typingActors.add(sig.pubkey);
      if (sig.atMs > reg.lastActivityMs) reg.lastActivityMs = sig.atMs;

      const actor = ensureActor(sig.pubkey);
      actor.isTyping = true;
      actor.channels.add(sig.channelId);
      typingCount++;

      const chThreads = threadMapByChannel.get(sig.channelId)!;
      let targetThread = sig.threadRootId ? chThreads.get(sig.threadRootId) : undefined;
      if (!targetThread) {
        let latest: ThreadNeuron | undefined;
        for (const t of chThreads.values()) {
          if (!latest || t.lastActivityMs > latest.lastActivityMs) latest = t;
        }
        targetThread = latest;
      }
      if (targetThread) {
        targetThread.typingPubkeys.add(sig.pubkey);
        actor.threads.add(targetThread.id);
      }
    }
  }

  const candidateChannels: ChannelRegion[] = [];
  const peaks: number[] = [];

  for (const reg of channelById.values()) {
    const chThreads = [...(threadMapByChannel.get(reg.id)?.values() ?? [])].sort(
      (a, b) => a.firstActivityMs - b.firstActivityMs || a.id.localeCompare(b.id),
    );
    reg.threads = chThreads;

    let agentMsgs = 0;
    const chHumans = new Set<string>();
    const chAgents = new Set<string>();

    for (const th of chThreads) {
      let thHumans = 0;
      let thAgents = 0;
      for (const pk of th.actors) {
        const isAg = actorByPubkey.get(pk)?.isAgent ?? false;
        if (isAg) {
          thAgents++;
          chAgents.add(pk);
        } else {
          thHumans++;
          chHumans.add(pk);
        }
      }
      for (const ev of th.events) {
        if (ev.isAgent) agentMsgs++;
      }
      th.humanCount = thHumans;
      th.agentCount = thAgents;
      const ageMs = Math.max(0, effectiveNowMs - th.lastActivityMs);
      const recency = Math.exp(-ageMs / (60 * 60_000));
      const typingBoost = th.typingPubkeys.size > 0 ? 0.35 : 0;
      th.energy = Math.min(1, recency * 0.78 + Math.min(0.22, Math.log2(1 + th.events.length) * 0.06) + typingBoost);
    }

    let peak = 0;
    for (let i = 0; i < SPARK_BINS; i++) {
      if (reg.sparkHuman[i] > peak) peak = reg.sparkHuman[i];
      if (reg.sparkAgent[i] > peak) peak = reg.sparkAgent[i];
    }
    reg.sparkPeak = peak;
    if (peak > 0) peaks.push(peak);

    reg.humanCount = chHumans.size;
    reg.agentCount = chAgents.size;
    reg.agentRatio = reg.eventCount > 0 ? agentMsgs / reg.eventCount : 0;
    const chAgeMs = reg.lastActivityMs > 0 ? Math.max(0, effectiveNowMs - reg.lastActivityMs) : DAY_MS;
    const chRecency = Math.exp(-chAgeMs / (6 * 3600_000));
    const chVol = Math.min(1, Math.log2(1 + reg.eventCount) / 8);
    reg.heat = Math.min(1, chRecency * 0.45 + chVol * 0.55 + (reg.typingActors.size > 0 ? 0.15 : 0));

    if (reg.eventCount > 0 || reg.typingActors.size > 0 || reg.isCurrent) {
      candidateChannels.push(reg);
    }
  }

  // Build real, verifiable Synapses across ALL events
  const synapses: Synapse[] = [];
  const synapseById = new Map<string, Synapse>();
  const outByEvent = new Map<string, Synapse[]>();
  const inByEvent = new Map<string, Synapse[]>();

  const pushSynapse = (s: Synapse) => {
    if (synapseById.has(s.id)) return;
    synapseById.set(s.id, s);
    synapses.push(s);
    if (s.kind !== "fleet") {
      let o = outByEvent.get(s.fromEventId);
      if (!o) {
        o = [];
        outByEvent.set(s.fromEventId, o);
      }
      o.push(s);
      let i = inByEvent.get(s.toEventId);
      if (!i) {
        i = [];
        inByEvent.set(s.toEventId, i);
      }
      i.push(s);
    }
  };

  for (const ev of events) {
    const toThreadKey = `${ev.channelId}:${ev.threadId}`;

    if (ev.parentId && ev.parentLoaded) {
      const parent = eventById.get(ev.parentId)!;
      const fromThreadKey = `${parent.channelId}:${parent.threadId}`;
      const crossChannel = parent.channelId !== ev.channelId;
      pushSynapse({
        id: `causal:${parent.id}->${ev.id}`,
        kind: crossChannel ? "citation" : "causal",
        fromChannelId: parent.channelId,
        fromThreadId: fromThreadKey,
        fromEventId: parent.id,
        toChannelId: ev.channelId,
        toThreadId: toThreadKey,
        toEventId: ev.id,
        actorPubkey: ev.pubkey,
        isAgent: ev.isAgent,
        via: ev.via ?? "reply",
        tsMs: ev.tsMs,
        deltaMs: Math.max(0, ev.tsMs - parent.tsMs),
        crossChannel,
        strength: crossChannel ? 1.0 : ev.via === "request" ? 0.95 : 0.72,
      });
    }

    const extras = extraETagsByEvent.get(ev.id);
    if (extras) {
      for (const refId of extras) {
        const ref = eventById.get(refId);
        if (!ref || ref.id === ev.parentId) continue;
        const fromThreadKey = `${ref.channelId}:${ref.threadId}`;
        if (fromThreadKey === toThreadKey) continue;
        pushSynapse({
          id: `cite-e:${ref.id}->${ev.id}`,
          kind: "citation",
          fromChannelId: ref.channelId,
          fromThreadId: fromThreadKey,
          fromEventId: ref.id,
          toChannelId: ev.channelId,
          toThreadId: toThreadKey,
          toEventId: ev.id,
          actorPubkey: ev.pubkey,
          isAgent: ev.isAgent,
          via: "citation",
          tsMs: ev.tsMs,
          deltaMs: Math.max(0, ev.tsMs - ref.tsMs),
          crossChannel: ref.channelId !== ev.channelId,
          strength: 1.0,
        });
      }
    }

    for (const link of ev.citedLinks) {
      if (link.eventId && eventById.has(link.eventId)) {
        const ref = eventById.get(link.eventId)!;
        const fromThreadKey = `${ref.channelId}:${ref.threadId}`;
        if (fromThreadKey === toThreadKey) continue;
        pushSynapse({
          id: `cite-url:${ref.id}->${ev.id}`,
          kind: "citation",
          fromChannelId: ref.channelId,
          fromThreadId: fromThreadKey,
          fromEventId: ref.id,
          toChannelId: ev.channelId,
          toThreadId: toThreadKey,
          toEventId: ev.id,
          actorPubkey: ev.pubkey,
          isAgent: ev.isAgent,
          via: "citation",
          tsMs: ev.tsMs,
          deltaMs: Math.max(0, ev.tsMs - ref.tsMs),
          crossChannel: ref.channelId !== ev.channelId,
          strength: 1.0,
        });
      } else if (link.channelId && channelById.has(link.channelId) && link.channelId !== ev.channelId) {
        const targetCh = channelById.get(link.channelId);
        const targetTh = targetCh?.threads[targetCh.threads.length - 1];
        if (targetTh) {
          pushSynapse({
            id: `cite-ch:${targetTh.id}->${ev.id}`,
            kind: "citation",
            fromChannelId: link.channelId,
            fromThreadId: targetTh.id,
            fromEventId: targetTh.events[0]?.id ?? ev.id,
            toChannelId: ev.channelId,
            toThreadId: toThreadKey,
            toEventId: ev.id,
            actorPubkey: ev.pubkey,
            isAgent: ev.isAgent,
            via: "citation",
            tsMs: ev.tsMs,
            deltaMs: 0,
            crossChannel: true,
            strength: 0.92,
          });
        }
      }
    }
  }

  // Actor bridges (same person/agent jumping channels within 20m, or shifting threads within 4m)
  const lastEventByActor = new Map<string, ConnectomeEvent>();
  for (const ev of events) {
    const prev = lastEventByActor.get(ev.pubkey);
    lastEventByActor.set(ev.pubkey, ev);
    if (!prev) continue;
    const fromThreadKey = `${prev.channelId}:${prev.threadId}`;
    const toThreadKey = `${ev.channelId}:${ev.threadId}`;
    if (fromThreadKey === toThreadKey) continue;

    const deltaMs = ev.tsMs - prev.tsMs;
    const crossChannel = prev.channelId !== ev.channelId;
    const maxDelta = crossChannel ? BRIDGE_CROSS_CHANNEL_MAX_MS : BRIDGE_SAME_CHANNEL_MAX_MS;
    if (deltaMs < 0 || deltaMs > maxDelta) continue;

    pushSynapse({
      id: `bridge:${prev.id}->${ev.id}`,
      kind: "bridge",
      fromChannelId: prev.channelId,
      fromThreadId: fromThreadKey,
      fromEventId: prev.id,
      toChannelId: ev.channelId,
      toThreadId: toThreadKey,
      toEventId: ev.id,
      actorPubkey: ev.pubkey,
      isAgent: ev.isAgent,
      via: "bridge",
      tsMs: ev.tsMs,
      deltaMs,
      crossChannel,
      strength: crossChannel ? Math.max(0.4, 0.85 - deltaMs / (BRIDGE_CROSS_CHANNEL_MAX_MS * 1.4)) : 0.42,
    });
  }

  // Owner -> Agent fleet tethers
  for (const actor of actorByPubkey.values()) {
    if (!actor.isAgent || !actor.ownerPubkey) continue;
    const owner = actorByPubkey.get(actor.ownerPubkey);
    if (!owner || !owner.threads.size || !actor.threads.size) continue;

    let ownerLatestEv: ConnectomeEvent | null = null;
    for (const thId of owner.threads) {
      const th = threadById.get(thId);
      const last = th?.events[th.events.length - 1];
      if (last && (!ownerLatestEv || last.tsMs > ownerLatestEv.tsMs)) ownerLatestEv = last;
    }
    if (!ownerLatestEv) continue;
    const fromThKey = `${ownerLatestEv.channelId}:${ownerLatestEv.threadId}`;

    const latestByChannel = new Map<string, ConnectomeEvent>();
    for (const thId of actor.threads) {
      const th = threadById.get(thId);
      const last = th?.events[th.events.length - 1];
      if (!last || last.channelId === ownerLatestEv.channelId) continue;
      const cur = latestByChannel.get(last.channelId);
      if (!cur || last.tsMs > cur.tsMs) latestByChannel.set(last.channelId, last);
    }

    for (const agentEv of latestByChannel.values()) {
      const toThKey = `${agentEv.channelId}:${agentEv.threadId}`;
      pushSynapse({
        id: `fleet:${owner.pubkey}:${actor.pubkey}:${agentEv.channelId}`,
        kind: "fleet",
        fromChannelId: ownerLatestEv.channelId,
        fromThreadId: fromThKey,
        fromEventId: ownerLatestEv.id,
        toChannelId: agentEv.channelId,
        toThreadId: toThKey,
        toEventId: agentEv.id,
        actorPubkey: actor.pubkey,
        isAgent: true,
        via: "fleet",
        tsMs: agentEv.tsMs,
        deltaMs: Math.abs(agentEv.tsMs - ownerLatestEv.tsMs),
        crossChannel: true,
        strength: 0.55,
      });
    }
  }

  // Cross-channel bundles
  const bundleMap = new Map<string, CrossChannelBundle>();
  let citationLinkCount = 0;

  for (const s of synapses) {
    if (!s.crossChannel) continue;
    const [a, b] = s.fromChannelId < s.toChannelId ? [s.fromChannelId, s.toChannelId] : [s.toChannelId, s.fromChannelId];
    const key = `${a}|${b}`;
    let bundle = bundleMap.get(key);
    if (!bundle) {
      bundle = {
        key,
        fromChannelId: s.fromChannelId,
        toChannelId: s.toChannelId,
        citationCount: 0,
        bridgeCount: 0,
        fleetCount: 0,
        sharedActors: [],
        synapses: [],
        lastTsMs: s.tsMs,
        strongestKind: s.kind === "citation" ? "citation" : s.kind === "bridge" ? "bridge" : "fleet",
      };
      bundleMap.set(key, bundle);
    }
    bundle.synapses.push(s);
    if (s.kind === "citation") {
      bundle.citationCount++;
      citationLinkCount++;
      bundle.strongestKind = "citation";
    } else if (s.kind === "bridge") {
      bundle.bridgeCount++;
      if (bundle.strongestKind !== "citation") bundle.strongestKind = "bridge";
    } else if (s.kind === "fleet") {
      bundle.fleetCount++;
    }
    if (s.tsMs > bundle.lastTsMs) {
      bundle.lastTsMs = s.tsMs;
      bundle.fromChannelId = s.fromChannelId;
      bundle.toChannelId = s.toChannelId;
    }
    if (!bundle.sharedActors.includes(s.actorPubkey)) bundle.sharedActors.push(s.actorPubkey);
  }

  const bundles = [...bundleMap.values()].sort((a, b) => b.lastTsMs - a.lastTsMs);
  for (const b of bundles) {
    const ca = channelById.get(b.fromChannelId);
    const cb = channelById.get(b.toChannelId);
    if (ca) ca.crossLinkCount++;
    if (cb) cb.crossLinkCount++;
  }

  // Select & order visible channels cleanly while keeping ALL events in graph.events for Cascade Field & cross-channel traces
  const prevSet = new Set(prevChannelOrder ?? []);
  const keptPool = [...candidateChannels].sort((a, b) => {
    const aPinned = a.isCurrent || prevSet.has(a.id);
    const bPinned = b.isCurrent || prevSet.has(b.id);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    return b.eventCount - a.eventCount || b.heat - a.heat || a.name.localeCompare(b.name);
  });
  const selectedChannels = Number.isFinite(maxChannels) ? keptPool.slice(0, maxChannels) : keptPool;
  const orderedChannels = orderChannelsStationary(selectedChannels, bundles, prevChannelOrder);
  const channelOrder = orderedChannels.map((c) => c.id);

  peaks.sort((a, b) => a - b);
  const p90 = peaks.length ? peaks[Math.min(peaks.length - 1, Math.floor(peaks.length * 0.9))] : 1;
  const sparkScaleMax = Math.max(2, p90);

  let humanCount = 0;
  let agentCount = 0;
  for (const a of actorByPubkey.values()) {
    if (a.isAgent) agentCount++;
    else humanCount++;
  }

  return {
    channels: orderedChannels,
    channelById,
    channelOrder,
    threads: [...threadById.values()],
    threadById,
    events,
    eventById,
    synapses,
    synapseById,
    outByEvent,
    inByEvent,
    crossChannelBundles: bundles,
    actorByPubkey,
    sparkScaleMax,
    minTsMs: Number.isFinite(minTsMs) ? minTsMs : effectiveNowMs - DAY_MS,
    maxTsMs: maxTsMs || effectiveNowMs,
    maxDepth,
    cascadeCount,
    tracedEventCount,
    totalEvents: events.length,
    activeChannelCount: channelById.size,
    crossChannelCount: bundles.length,
    citationLinkCount,
    humanCount,
    agentCount,
    typingCount,
  };
}

/**
 * Trace the causal pathway from any clicked or hovered eventId or threadId.
 * Default (`includeBridges: false`) follows STRICT verifiable causality only:
 * `buzz:request`, NIP-10 replies/roots, and explicit `buzz://` cross-channel citations.
 * Enabling `includeBridges: true` layers in 1-hop cross-channel actor bridges.
 */
export function traceCausalPathway(
  graph: ConnectomeGraph,
  focus: { eventId?: string; threadId?: string },
  resolveName: (pubkey: string) => string,
  opts?: { includeBridges?: boolean },
): CausalPathway | null {
  const includeBridges = Boolean(opts?.includeBridges);

  let seedEvent: ConnectomeEvent | undefined;
  if (focus.eventId) {
    seedEvent = graph.eventById.get(focus.eventId);
  }
  if (!seedEvent && focus.threadId) {
    const th = graph.threadById.get(focus.threadId);
    if (th && th.events.length) {
      seedEvent = th.events[th.events.length - 1];
    }
  }
  if (!seedEvent) return null;

  const focusThreadKey = `${seedEvent.channelId}:${seedEvent.threadId}`;
  const { outByEvent, inByEvent } = graph;

  const eventIds = new Set<string>([seedEvent.id]);
  const synapseIds = new Set<string>();
  const availableBridgeSynapses = new Set<string>();

  if (!focus.eventId && focus.threadId) {
    const th = graph.threadById.get(focus.threadId);
    if (th) {
      for (const ev of th.events) eventIds.add(ev.id);
    }
  }

  // Walk UPSTREAM
  const upQueue: Array<{ id: string; bridgeHops: number }> = [...eventIds].map((id) => ({ id, bridgeHops: 0 }));
  const upSeen = new Set<string>(eventIds);
  while (upQueue.length && eventIds.size < 64) {
    const cur = upQueue.shift()!;
    const incoming = inByEvent.get(cur.id) ?? [];
    for (const s of incoming) {
      if (s.kind === "bridge") {
        if (!s.crossChannel || s.deltaMs > 12 * 60_000) continue;
        availableBridgeSynapses.add(s.id);
        if (!includeBridges || cur.bridgeHops >= 1) continue;
      }
      synapseIds.add(s.id);
      if (!upSeen.has(s.fromEventId)) {
        upSeen.add(s.fromEventId);
        eventIds.add(s.fromEventId);
        upQueue.push({ id: s.fromEventId, bridgeHops: cur.bridgeHops + (s.kind === "bridge" ? 1 : 0) });
      }
    }
  }

  // Walk DOWNSTREAM
  const downQueue: Array<{ id: string; bridgeHops: number }> = [...eventIds].map((id) => ({ id, bridgeHops: 0 }));
  const downSeen = new Set<string>(eventIds);
  while (downQueue.length && eventIds.size < 80) {
    const cur = downQueue.shift()!;
    const outgoing = outByEvent.get(cur.id) ?? [];
    for (const s of outgoing) {
      if (s.kind === "bridge") {
        if (!s.crossChannel || s.deltaMs > 12 * 60_000) continue;
        availableBridgeSynapses.add(s.id);
        if (!includeBridges || cur.bridgeHops >= 1) continue;
      }
      synapseIds.add(s.id);
      if (!downSeen.has(s.toEventId)) {
        downSeen.add(s.toEventId);
        eventIds.add(s.toEventId);
        downQueue.push({ id: s.toEventId, bridgeHops: cur.bridgeHops + (s.kind === "bridge" ? 1 : 0) });
      }
    }
  }

  for (const id of eventIds) {
    const outgoing = outByEvent.get(id);
    if (!outgoing) continue;
    for (const s of outgoing) {
      if (s.kind === "bridge" && !includeBridges) continue;
      if (eventIds.has(s.toEventId)) {
        synapseIds.add(s.id);
      }
    }
  }

  const pathwaySynapses: Synapse[] = [];
  for (const sid of synapseIds) {
    const s = graph.synapseById.get(sid);
    if (s) pathwaySynapses.push(s);
  }

  const ordered = [...eventIds]
    .map((id) => graph.eventById.get(id))
    .filter((e): e is ConnectomeEvent => Boolean(e))
    .sort((a, b) => a.tsMs - b.tsMs);

  const threadIds = new Set<string>();
  const channelIds = new Set<string>();
  const channelFirstStep = new Map<string, number>();

  ordered.forEach((ev, i) => {
    threadIds.add(`${ev.channelId}:${ev.threadId}`);
    channelIds.add(ev.channelId);
    if (!channelFirstStep.has(ev.channelId)) {
      channelFirstStep.set(ev.channelId, i + 1);
    }
  });

  const earliest = ordered[0];
  const missingParentId = earliest?.parentId && !earliest.parentLoaded ? earliest.parentId : null;

  const indexByEventId = new Map<string, number>();
  ordered.forEach((ev, idx) => indexByEventId.set(ev.id, idx + 1));

  let crossChannelHops = 0;
  const steps: TraceStep[] = ordered.map((ev, i) => {
    const prev = i > 0 ? ordered[i - 1] : null;
    const crossChannelFromPrev = Boolean(prev && prev.channelId !== ev.channelId);
    if (crossChannelFromPrev) crossChannelHops++;

    const chName = graph.channelById.get(ev.channelId)?.name ?? ev.channelId.slice(0, 8);
    const actorName = resolveName(ev.pubkey);

    const incomingInTrace = (inByEvent.get(ev.id) ?? []).find((s) => synapseIds.has(s.id));
    const isBridgeStep = incomingInTrace?.kind === "bridge";

    let relation: TraceStepRelation = "replied";
    let relationLabel = "replied";
    if (i === 0) {
      relation = "origin";
      relationLabel = "origin";
    } else if (incomingInTrace?.kind === "citation") {
      relation = "cited";
      relationLabel = crossChannelFromPrev ? "cited across channels" : "cited thread";
    } else if (incomingInTrace?.kind === "bridge") {
      relation = "bridged";
      relationLabel = crossChannelFromPrev ? "actor bridge" : "shifted thread";
    } else if (ev.via === "request" || (ev.isAgent && incomingInTrace?.via === "request")) {
      relation = "agent-replied";
      relationLabel = "agent answered";
    } else if (!ev.isAgent && ev.mentions.some((m) => graph.actorByPubkey.get(m)?.isAgent)) {
      relation = "asked-agent";
      relationLabel = "prompted agent";
    } else if (ev.isAgent) {
      relation = "agent-replied";
      relationLabel = ev.audience === "agents" ? "agent whisper" : "agent replied";
    }

    const parentEv = incomingInTrace ? graph.eventById.get(incomingInTrace.fromEventId) : prev;
    const deltaMs = i === 0 || !parentEv ? null : Math.max(0, ev.tsMs - parentEv.tsMs);
    const causalParentEv = incomingInTrace ? graph.eventById.get(incomingInTrace.fromEventId) ?? null : null;
    const parentEventId = causalParentEv ? causalParentEv.id : null;
    const parentStepIndex = parentEventId ? (indexByEventId.get(parentEventId) ?? null) : null;
    const parentActorName = causalParentEv ? resolveName(causalParentEv.pubkey) : null;

    return {
      index: i + 1,
      event: ev,
      channelName: chName,
      actorName,
      relation,
      relationLabel,
      deltaMs,
      isSelected: ev.id === seedEvent.id,
      crossChannelFromPrev,
      isBridgeStep,
      parentEventId,
      parentStepIndex,
      parentActorName,
    };
  });

  const spanMs = ordered.length >= 2 ? Math.max(0, ordered[ordered.length - 1].tsMs - ordered[0].tsMs) : 0;
  const seenActors = new Set<string>();
  let humanActorCount = 0;
  let agentActorCount = 0;
  for (const ev of ordered) {
    if (seenActors.has(ev.pubkey)) continue;
    seenActors.add(ev.pubkey);
    if (ev.isAgent) agentActorCount++;
    else humanActorCount++;
  }

  return {
    focusEventId: seedEvent.id,
    focusThreadId: focusThreadKey,
    includeBridges,
    availableBridgeCount: availableBridgeSynapses.size,
    steps,
    eventIds,
    threadIds,
    channelIds,
    channelFirstStep,
    synapseIds,
    synapses: pathwaySynapses,
    humanActorCount,
    agentActorCount,
    spanMs,
    crossChannelHops,
    missingParentId,
  };
}

/**
 * Compute a Mind / Fleet focus overlay (e.g. "My Fleet" or following any person/agent).
 */
export function computeMindFocus(
  graph: ConnectomeGraph,
  rootPubkey: string,
  opts: { includeFleet: boolean; label: string },
): MindFocus {
  const actorPubkeys = new Set<string>([rootPubkey]);
  const root = graph.actorByPubkey.get(rootPubkey);

  if (opts.includeFleet) {
    if (root?.isAgent && root.ownerPubkey) {
      actorPubkeys.add(root.ownerPubkey);
      const owner = graph.actorByPubkey.get(root.ownerPubkey);
      if (owner) {
        for (const ag of owner.ownedAgents) actorPubkeys.add(ag);
      }
    } else {
      for (const a of graph.actorByPubkey.values()) {
        if (a.ownerPubkey === rootPubkey) actorPubkeys.add(a.pubkey);
      }
    }
  }

  const channelIds = new Set<string>();
  const threadIds = new Set<string>();
  const eventIds = new Set<string>();
  const synapseIds = new Set<string>();

  for (const ev of graph.events) {
    const involved =
      actorPubkeys.has(ev.pubkey) ||
      ev.mentions.some((m) => actorPubkeys.has(m)) ||
      (ev.ownerPubkey !== null && actorPubkeys.has(ev.ownerPubkey));
    if (involved) {
      eventIds.add(ev.id);
      threadIds.add(`${ev.channelId}:${ev.threadId}`);
      channelIds.add(ev.channelId);
    }
  }

  for (const ch of graph.channels) {
    for (const pk of ch.typingActors) {
      if (actorPubkeys.has(pk)) channelIds.add(ch.id);
    }
  }

  for (const s of graph.synapses) {
    if (
      actorPubkeys.has(s.actorPubkey) ||
      (eventIds.has(s.fromEventId) && eventIds.has(s.toEventId)) ||
      (s.kind === "fleet" && (actorPubkeys.has(s.actorPubkey) || eventIds.has(s.fromEventId)))
    ) {
      synapseIds.add(s.id);
      channelIds.add(s.fromChannelId);
      channelIds.add(s.toChannelId);
      threadIds.add(s.fromThreadId);
      threadIds.add(s.toThreadId);
    }
  }

  return {
    rootPubkey,
    label: opts.label,
    isFleet: opts.includeFleet,
    actorPubkeys,
    channelIds,
    threadIds,
    eventIds,
    synapseIds,
  };
}

export function latencyBarRatio(ms: number): number {
  if (ms <= 0) return 0;
  return Math.min(1, Math.max(0.08, Math.log10(1 + ms / 500) / Math.log10(1 + 1200)));
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  const sec = ms / 1000;
  if (sec < 60) return sec < 10 ? `${sec.toFixed(1)}s` : `${Math.round(sec)}s`;
  const min = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  if (min < 60) return remSec > 0 ? `${min}m ${remSec}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr}h ${remMin}m` : `${hr}h`;
}

export function formatAgo(tsMs: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - tsMs);
  if (diff < 8_000) return "now";
  if (diff < 60_000) return `${Math.round(diff / 1000)}s`;
  if (diff < 3600_000) return `${Math.round(diff / 60_000)}m`;
  const hrs = diff / 3600_000;
  return hrs < 24 ? `${hrs.toFixed(1).replace(/\.0$/, "")}h` : `${Math.round(hrs / 24)}d`;
}

export function formatClock(tsMs: number): string {
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function formatHourMin(tsMs: number): string {
  const d = new Date(tsMs);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Local calendar midnight (00:00:00.000) of the day containing `tsMs`. */
export function localDayStartMs(tsMs: number): number {
  const d = new Date(tsMs);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Shift a local calendar day start by `deltaDays` (DST-safe). */
export function shiftLocalDayMs(dayStartMs: number, deltaDays: number): number {
  const d = new Date(dayStartMs);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + deltaDays);
  return d.getTime();
}

/** Exclusive end of a local calendar day (next day's 00:00:00.000, DST-safe). */
export function localDayEndMs(dayStartMs: number): number {
  return shiftLocalDayMs(dayStartMs, 1);
}

/** Stable local YYYY-MM-DD key for per-day caching. */
export function localDayKey(dayStartMs: number): string {
  const d = new Date(dayStartMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export type DayLabel = {
  short: string;
  dial: string;
  full: string;
  isToday: boolean;
  isYesterday: boolean;
};

const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function formatDayLabel(dayStartMs: number, nowMs: number): DayLabel {
  const todayStart = localDayStartMs(nowMs);
  const yesterdayStart = shiftLocalDayMs(todayStart, -1);
  const key = localDayKey(dayStartMs);
  const isToday = key === localDayKey(todayStart);
  const isYesterday = key === localDayKey(yesterdayStart);

  const d = new Date(dayStartMs);
  const nowD = new Date(nowMs);
  const wd = WEEKDAYS_SHORT[d.getDay()];
  const mon = MONTHS_SHORT[d.getMonth()];
  const num = d.getDate();
  const sameYear = d.getFullYear() === nowD.getFullYear();
  const datePart = sameYear ? `${mon} ${num}` : `${mon} ${num}, ${d.getFullYear()}`;

  if (isToday) {
    return {
      short: `Today · ${datePart}`,
      dial: "Today",
      full: `Today · ${wd}, ${datePart}`,
      isToday: true,
      isYesterday: false,
    };
  }
  if (isYesterday) {
    return {
      short: `${wd} ${datePart}`,
      dial: `${wd} ${num}`,
      full: `Yesterday · ${wd}, ${datePart}`,
      isToday: false,
      isYesterday: true,
    };
  }
  return {
    short: `${wd} ${datePart}`,
    dial: `${mon} ${num}`,
    full: `${wd}, ${datePart}`,
    isToday: false,
    isYesterday: false,
  };
}

// ---------------------------------------------------------------------------
// Trace Typology, Content-Shape Fingerprints, Protocol Tags & Public Redaction
// ---------------------------------------------------------------------------

export type TraceTypeKey =
  | "all"
  | "cross"
  | "swarm"
  | "deep"
  | "agent"
  | "human"
  | "standalone";

export type ConcreteTraceType = Exclude<TraceTypeKey, "all">;

export type TraceTypeMeta = {
  key: TraceTypeKey;
  label: string;
  shortLabel: string;
  description: string;
};

export const TRACE_TYPE_ORDER: readonly TraceTypeKey[] = [
  "all",
  "cross",
  "swarm",
  "deep",
  "agent",
  "human",
  "standalone",
] as const;

export const TRACE_TYPE_META: Record<TraceTypeKey, TraceTypeMeta> = {
  all: {
    key: "all",
    label: "All traces",
    shortLabel: "All",
    description: "Every Nostr event and strict causal trace in this 24-hour plate.",
  },
  cross: {
    key: "cross",
    label: "Cross-channel",
    shortLabel: "Cross-Ch",
    description: "Traces spanning two or more channels via explicit buzz:// citation links.",
  },
  swarm: {
    key: "swarm",
    label: "Agent swarm",
    shortLabel: "Swarm",
    description: "Multi-agent orchestration (2+ agents, agents-only handoffs, or agent fan-out).",
  },
  deep: {
    key: "deep",
    label: "Deep cascade",
    shortLabel: "Deep",
    description: "Long strict causal chains reaching depth 3+ (4 or more linked steps deep).",
  },
  agent: {
    key: "agent",
    label: "Human ↔ Agent",
    shortLabel: "Agent",
    description: "Focused 1-agent turn or dialogue with a human participant.",
  },
  human: {
    key: "human",
    label: "Human thread",
    shortLabel: "Human",
    description: "Conversation strictly between human participants with no agent events.",
  },
  standalone: {
    key: "standalone",
    label: "Standalone",
    shortLabel: "Solo",
    description: "Single unlinked root event with no replies or citations in this day.",
  },
};

export type TraceTypeIndex = {
  counts: Record<TraceTypeKey, number>;
  eventIdsByType: Record<TraceTypeKey, Set<string>>;
  synapseIdsByType: Record<TraceTypeKey, Set<string>>;
  primaryByEvent: Map<string, ConcreteTraceType>;
  tagsByEvent: Map<string, ConcreteTraceType[]>;
};

export type PathwayArchetype = {
  primary: ConcreteTraceType;
  label: string;
  tags: ConcreteTraceType[];
  maxDepth: number;
};

function classifyEventsGroup(events: readonly ConnectomeEvent[]): PathwayArchetype {
  if (events.length <= 1) {
    const maxDepth = events[0]?.depth ?? 0;
    return {
      primary: "standalone",
      label: TRACE_TYPE_META.standalone.label,
      tags: ["standalone"],
      maxDepth,
    };
  }

  const channelIds = new Set<string>();
  const agentPubkeys = new Set<string>();
  const humanPubkeys = new Set<string>();
  const agentChildrenByParent = new Map<string, number>();
  let hasAgentsAudience = false;
  let minDepth = Infinity;
  let maxDepth = 0;

  for (const ev of events) {
    channelIds.add(ev.channelId);
    if (ev.isAgent) {
      agentPubkeys.add(ev.pubkey);
      if (ev.causalParentId) {
        agentChildrenByParent.set(
          ev.causalParentId,
          (agentChildrenByParent.get(ev.causalParentId) ?? 0) + 1,
        );
      }
    } else {
      humanPubkeys.add(ev.pubkey);
    }
    if (ev.audience === "agents") hasAgentsAudience = true;
    if (ev.depth < minDepth) minDepth = ev.depth;
    if (ev.depth > maxDepth) maxDepth = ev.depth;
  }

  let maxAgentFanout = 0;
  for (const n of agentChildrenByParent.values()) {
    if (n > maxAgentFanout) maxAgentFanout = n;
  }

  const relDepth = Number.isFinite(minDepth) ? Math.max(0, maxDepth - minDepth) : maxDepth;
  const isCross = channelIds.size >= 2;
  const isSwarm = agentPubkeys.size >= 2 || hasAgentsAudience || maxAgentFanout >= 2;
  const isDeep = relDepth >= 3;
  const isHumanOnly = agentPubkeys.size === 0;
  const isSingleAgent = !isSwarm && agentPubkeys.size >= 1;

  const tags: ConcreteTraceType[] = [];
  if (isCross) tags.push("cross");
  if (isSwarm) tags.push("swarm");
  if (isDeep) tags.push("deep");
  if (isSingleAgent) tags.push("agent");
  if (isHumanOnly) tags.push("human");
  if (tags.length === 0) {
    tags.push(humanPubkeys.size > 0 && agentPubkeys.size === 0 ? "human" : "agent");
  }

  const primary = tags[0];
  return {
    primary,
    label: TRACE_TYPE_META[primary].label,
    tags,
    maxDepth: relDepth,
  };
}

export function classifyPathwayArchetype(pathway: CausalPathway): PathwayArchetype {
  return classifyEventsGroup(pathway.steps.map((s) => s.event));
}

/**
 * Partition the whole day's graph into strict causal connected components
 * (causal + citation edges only — never heuristic bridges) and index every
 * event and synapse by TraceTypeKey for instant toolbar filtering.
 */
export function classifyGraphTraces(graph: ConnectomeGraph): TraceTypeIndex {
  const counts: Record<TraceTypeKey, number> = {
    all: 0,
    cross: 0,
    swarm: 0,
    deep: 0,
    agent: 0,
    human: 0,
    standalone: 0,
  };
  const eventIdsByType: Record<TraceTypeKey, Set<string>> = {
    all: new Set<string>(),
    cross: new Set<string>(),
    swarm: new Set<string>(),
    deep: new Set<string>(),
    agent: new Set<string>(),
    human: new Set<string>(),
    standalone: new Set<string>(),
  };
  const synapseIdsByType: Record<TraceTypeKey, Set<string>> = {
    all: new Set<string>(),
    cross: new Set<string>(),
    swarm: new Set<string>(),
    deep: new Set<string>(),
    agent: new Set<string>(),
    human: new Set<string>(),
    standalone: new Set<string>(),
  };
  const primaryByEvent = new Map<string, ConcreteTraceType>();
  const tagsByEvent = new Map<string, ConcreteTraceType[]>();

  const visited = new Set<string>();

  for (const seed of graph.events) {
    if (visited.has(seed.id)) continue;

    // BFS over strict causal + citation undirected edges.
    const compEvents: ConnectomeEvent[] = [seed];
    const compSynapses = new Set<string>();
    visited.add(seed.id);

    for (let i = 0; i < compEvents.length; i++) {
      const cur = compEvents[i];

      const outs = graph.outByEvent.get(cur.id) ?? [];
      for (const s of outs) {
        if (s.kind !== "causal" && s.kind !== "citation") continue;
        compSynapses.add(s.id);
        if (!visited.has(s.toEventId)) {
          const next = graph.eventById.get(s.toEventId);
          if (next) {
            visited.add(next.id);
            compEvents.push(next);
          }
        }
      }

      const ins = graph.inByEvent.get(cur.id) ?? [];
      for (const s of ins) {
        if (s.kind !== "causal" && s.kind !== "citation") continue;
        compSynapses.add(s.id);
        if (!visited.has(s.fromEventId)) {
          const prev = graph.eventById.get(s.fromEventId);
          if (prev) {
            visited.add(prev.id);
            compEvents.push(prev);
          }
        }
      }
    }

    const arch = classifyEventsGroup(compEvents);
    counts.all += 1;
    for (const ev of compEvents) {
      eventIdsByType.all.add(ev.id);
      primaryByEvent.set(ev.id, arch.primary);
      tagsByEvent.set(ev.id, arch.tags);
    }
    for (const sid of compSynapses) {
      synapseIdsByType.all.add(sid);
    }

    for (const t of arch.tags) {
      counts[t] += 1;
      for (const ev of compEvents) eventIdsByType[t].add(ev.id);
      for (const sid of compSynapses) synapseIdsByType[t].add(sid);
    }
  }

  return {
    counts,
    eventIdsByType,
    synapseIdsByType,
    primaryByEvent,
    tagsByEvent,
  };
}

export type ContentShape = {
  chars: number;
  words: number;
  lines: number;
  codeBlocks: number;
  urls: number;
  buzzLinks: number;
  mediaCount: number;
  mentionCount: number;
  reactionTotal: number;
  summary: string;
};

const CODE_FENCE_RE = /```/g;
const HTTP_URL_RE = /\bhttps?:\/\/[^\s<>)\]"']+/gi;

/**
 * Compute a zero-prose structural fingerprint of a Nostr event's content and
 * attachments — safe for public screenshots and demos without exposing message body text.
 */
export function describeContentShape(ev: ConnectomeEvent): ContentShape {
  const raw = ev.content ?? "";
  const trimmed = raw.trim();
  const chars = trimmed.length;
  const words = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
  const lines = trimmed ? trimmed.split(/\r?\n/).length : 0;
  const fenceMatches = trimmed.match(CODE_FENCE_RE);
  const codeBlocks = fenceMatches ? Math.floor(fenceMatches.length / 2) : 0;
  const urlMatches = trimmed.match(HTTP_URL_RE);
  const urls = urlMatches ? urlMatches.length : 0;
  const buzzLinks = ev.citedLinks.length;
  const mediaCount = ev.event.tags.filter((t) => t[0] === "imeta").length;
  const mentionCount = ev.mentions.length;
  const reactionTotal = ev.reactions.reduce((acc, r) => acc + r.count, 0);

  const parts: string[] = [];
  parts.push(chars > 0 ? `${chars} ch` : "empty");
  if (codeBlocks > 0) parts.push(`${codeBlocks} code`);
  if (mediaCount > 0) parts.push(`${mediaCount} media`);
  if (buzzLinks > 0) parts.push(`${buzzLinks} cite`);
  if (urls > 0) parts.push(`${urls} url`);
  if (mentionCount > 0) parts.push(`${mentionCount} @p`);
  if (reactionTotal > 0) parts.push(`${reactionTotal} rxn`);

  return {
    chars,
    words,
    lines,
    codeBlocks,
    urls,
    buzzLinks,
    mediaCount,
    mentionCount,
    reactionTotal,
    summary: parts.join(" · "),
  };
}

export type ProtocolTagToken = {
  key: string;
  value?: string;
  display: string;
};

/**
 * Summarize Nostr protocol tags on an event without leaking sensitive strings.
 */
export function describeEventTags(
  ev: ConnectomeEvent,
  opts?: { redact?: boolean; redactChannel?: (id: string) => string; redactEvent?: (id: string) => string },
): ProtocolTagToken[] {
  const out: ProtocolTagToken[] = [];
  const tags = ev.event.tags;
  const shortId = (id: string, kind: "ch" | "ev") => {
    if (opts?.redact) {
      if (kind === "ch" && opts.redactChannel) return opts.redactChannel(id);
      if (kind === "ev" && opts.redactEvent) return opts.redactEvent(id);
      return "····";
    }
    return id.slice(0, 6);
  };

  let pCount = 0;
  let imetaCount = 0;
  let hasMs = false;
  let hasAuth = false;
  let sawRequest = false;
  let sawReply = false;
  let sawRoot = false;
  let sawQ = false;

  for (const t of tags) {
    const k = t[0];
    if (!k) continue;
    if (k === "h" && t[1]) {
      out.push({ key: "h", value: t[1], display: `h:${shortId(t[1], "ch")}` });
    } else if (k === "buzz:request" && t[1] && !sawRequest) {
      sawRequest = true;
      out.push({ key: "buzz:request", value: t[1], display: `req→${shortId(t[1], "ev")}` });
    } else if (k === "e" && t[1]) {
      const marker = t[3];
      if (marker === "reply" && !sawReply) {
        sawReply = true;
        out.push({ key: "e:reply", value: t[1], display: `reply→${shortId(t[1], "ev")}` });
      } else if (marker === "root" && !sawRoot) {
        sawRoot = true;
        out.push({ key: "e:root", value: t[1], display: `root→${shortId(t[1], "ev")}` });
      } else if (!marker && !sawReply && !sawRoot) {
        sawReply = true;
        out.push({ key: "e", value: t[1], display: `e→${shortId(t[1], "ev")}` });
      }
    } else if (k === "q" && t[1] && !sawQ) {
      sawQ = true;
      out.push({ key: "q", value: t[1], display: `q→${shortId(t[1], "ev")}` });
    } else if (k === "p") {
      pCount += 1;
    } else if (k === "audience" && t[1]) {
      out.push({ key: "audience", value: t[1], display: `aud:${t[1]}` });
    } else if (k === "imeta") {
      imetaCount += 1;
    } else if (k === "auth") {
      hasAuth = true;
    } else if (k === "ms") {
      hasMs = true;
    }
  }

  if (pCount > 0) out.push({ key: "p", display: `p×${pCount}` });
  if (imetaCount > 0) out.push({ key: "imeta", display: `imeta×${imetaCount}` });
  if (hasAuth) out.push({ key: "auth", display: "auth" });
  if (hasMs) out.push({ key: "ms", display: "ms" });

  return out;
}

export type RedactionMap = {
  channelName: (channelId: string) => string;
  channelShort: (channelId: string) => string;
  actorName: (pubkey: string, isAgent?: boolean) => string;
  eventId: (eventId: string) => string;
};

/**
 * Deterministic public-safe pseudonymizer for screen-sharing and demos.
 * Preserves graph topology, human/agent roles, and identity consistency across
 * channels and traces without exposing real channel names, usernames, or event hashes.
 */
export function createRedactionMap(graph: ConnectomeGraph): RedactionMap {
  const chMap = new Map<string, string>();
  const chShortMap = new Map<string, string>();
  let chSeq = 0;
  for (const cid of graph.channelOrder) {
    chSeq += 1;
    const code = `ch-${String(chSeq).padStart(2, "0")}`;
    chMap.set(cid, code);
    chShortMap.set(cid, code);
  }
  for (const ch of graph.channels) {
    if (!chMap.has(ch.id)) {
      chSeq += 1;
      const code = `ch-${String(chSeq).padStart(2, "0")}`;
      chMap.set(ch.id, code);
      chShortMap.set(ch.id, code);
    }
  }

  const actorMap = new Map<string, string>();
  const actors = [...graph.actorByPubkey.values()].sort(
    (a, b) => b.eventCount - a.eventCount || a.pubkey.localeCompare(b.pubkey),
  );
  let humanSeq = 0;
  let agentSeq = 0;
  for (const a of actors) {
    if (a.isAgent) {
      agentSeq += 1;
      actorMap.set(a.pubkey, `Agent ${String(agentSeq).padStart(2, "0")}`);
    } else {
      humanSeq += 1;
      actorMap.set(a.pubkey, `Human ${String(humanSeq).padStart(2, "0")}`);
    }
  }

  const evMap = new Map<string, string>();
  graph.events.forEach((ev, idx) => {
    evMap.set(ev.id, `ev-${String(idx + 1).padStart(3, "0")}`);
  });

  return {
    channelName(channelId: string) {
      let label = chMap.get(channelId);
      if (!label) {
        chSeq += 1;
        label = `ch-${String(chSeq).padStart(2, "0")}`;
        chMap.set(channelId, label);
        chShortMap.set(channelId, label);
      }
      return label;
    },
    channelShort(channelId: string) {
      return chShortMap.get(channelId) ?? this.channelName(channelId);
    },
    actorName(pubkey: string, isAgent?: boolean) {
      let label = actorMap.get(pubkey);
      if (!label) {
        if (isAgent) {
          agentSeq += 1;
          label = `Agent ${String(agentSeq).padStart(2, "0")}`;
        } else {
          humanSeq += 1;
          label = `Human ${String(humanSeq).padStart(2, "0")}`;
        }
        actorMap.set(pubkey, label);
      }
      return label;
    },
    eventId(id: string) {
      return evMap.get(id) ?? "ev-···";
    },
  };
}
