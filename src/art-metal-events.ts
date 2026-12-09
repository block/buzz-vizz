// Shared full-aperture live relay event classifier for Buzz Vizz Metal WebGPU views.
// Accepts EVERY live event hitting the stream — open channels, private channels,
// encrypted DMs (NIP-59 kind:1059), Messages (9), Artifacts (45010), Reactions (7),
// User Status (30315), Typing (20002), Presence (20001), and Agent turns (44200) —
// while separating high-signal Hero events from high-frequency ambient heartbeats
// (98% Presence/Typing) so rare high-meaning events are never drowned out, and keeping
// private channels & encrypted DMs strictly anonymous in HUD readouts.

import type { RelayObserver } from "./observer";
import { isAgentEvent, ownerOf, type NostrEvent } from "./relay-bridge";
import { neighborhoodGroup, neighborhoodOf } from "./art-neighborhoods";

export type BridgeKind = "reply" | "citation" | "mention" | "agent-owner" | "actor";

export interface SignalBridge {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  fromGroup?: number;
  toGroup?: number;
  kind: BridgeKind;
  r: number;
  g: number;
  b: number;
  /** Relative visual intensity in (0, 1]. */
  strength: number;
}

export type SignalLane =
  | "message"
  | "artifact"
  | "reaction"
  | "status"
  | "agent"
  | "private"
  | "typing"
  | "pulse";

export type SignalPriority = "hero" | "ambient";

export interface ClassifiedSignal {
  lane: SignalLane;
  /** High-signal "hero" events get dedicated GPU slots so 50+/s presence never evicts them. */
  priority: SignalPriority;
  /** Raw Nostr event kind. */
  kind: number;
  /** RGB HDR accent tint for shaders. */
  r: number;
  g: number;
  b: number;
  /** Physical impulse intensity in [0.18, 1.0]. */
  energy: number;
  /** Deterministic spatial seed in [0, 1) (channel or author based). */
  seedX: number;
  seedY: number;
  /** Deterministic 3D unit sphere direction for 3D sculptures (Resonator). */
  dirX: number;
  dirY: number;
  dirZ: number;
  /** True when the event originates from a private channel, encrypted DM, or author-only kind. */
  isPrivate: boolean;
  /** True when authored by an agent or carrying agent runtime telemetry. */
  isAgent: boolean;
  /** Always-redacted, public-safe plain-English activity label (never reveals channel names or contents). */
  label: string;
  /** Optional open-channel / actor-enriched label shown only when Public data redaction is OFF (always undefined for private channels & DMs). */
  detailLabel?: string;
  /** Optional open channel name shown only when Public data redaction is OFF (always undefined for private channels & DMs). */
  channelName?: string;
  /** Working neighborhood group index from art-neighborhoods (-1 when unmapped). */
  neighborhoodGroup?: number;
  /** Optional real causal/relational bridges (reply, mention, citation, agent-owner, actor) for filament weaving. */
  bridges?: SignalBridge[];
}

const PRIVATE_ONLY_KINDS = new Set([
  1059,  // NIP-59 gift-wrapped encrypted DM
  30179, // private user/agent state
  30300, // private bookmark/state
  30350, // private preferences
  30622, // DM visibility
  41001, // DM creation
]);

const ARTIFACT_KINDS = new Set([
  1063,                                            // file metadata
  1617, 1618, 1619, 1621, 1630, 1631, 1632, 1633,  // git patches / issues / PRs
  30023,                                           // long-form note / doc
  30617, 30618, 30620, 30621, 30623,               // repo / workflow / pin list
  40100,                                           // Buzz channel Canvas
  45001, 45002, 45003, 45010, 45011,               // Buzz artifacts & forum items
  48001, 48100, 48101, 48102, 48103, 48104, 48106, // structured channel artifacts / huddles
]);

const MESSAGE_KINDS = new Set([
  1,
  5,     // delete
  9,     // channel message
  1111,  // thread reply
  24810, // huddle burst
  40002, 40003, 40004, 40005, 40006, 40007, 40008, 40010, 40011, 40099, // edit, pin, system message, stream v2
]);

const STATUS_KINDS = new Set([
  0,     // Profile metadata
  3,     // Contacts
  8000, 8001, 8002, 8003, // NIP-43 membership
  9000, 9001, 9002, 9005, 9007, 9008, 9009, 9021, 9022, // NIP-29 channel membership & metadata
  9030, 9031, 9032, 9033, 9035, 9036, 9040, 9041, 9042, 9043, 9044, 9050,
  30315, // NIP-38 user status
  30382, // verified profile / status
  39000, 39001, 39002, 39003, 39005, 39006, 39007, 39008, 39009, // channel directory & group state
]);

const AGENT_TELEMETRY_KINDS = new Set([
  10100, // agent profile
  24200, // observer frame
  30174, // agent engram
  30175,
  30176,
  30177, // managed agent
  30178,
  30180,
  43001, 43002, 43003, 43004, 43005, 43006, // agent jobs
  44200, // turn metrics
  46001, 46002, 46003, 46004, 46005, 46006, 46007,
  46010, 46011, 46012, 46020, 46030, 46031, // workflows
]);

const KIND_LABELS: Record<number, string> = {
  0: "Profile",
  1: "Note",
  3: "Contacts",
  5: "Delete",
  7: "Reaction",
  9: "Message",
  1059: "Encrypted DM",
  1063: "File",
  1111: "Reply",
  9000: "Add member",
  9001: "Remove member",
  9002: "Channel update",
  9007: "Create channel",
  10100: "Agent profile",
  20001: "Presence",
  20002: "Typing",
  20003: "Agent online",
  24810: "Huddle",
  30023: "Note",
  30177: "Managed agent",
  30315: "User status",
  30382: "Status",
  40003: "Edit",
  40004: "Pin",
  40099: "System message",
  40100: "Canvas",
  44200: "Agent turn",
  45010: "Artifact",
  45011: "Artifact update",
};

/** Fast deterministic FNV-1a hash in [0, 1). */
export function hashUnit(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) / 4294967296;
}

export function extractChannelId(e: NostrEvent): string | null {
  for (const tag of e.tags) {
    if (tag[0] === "h" && tag[1]) return tag[1];
  }
  return null;
}

export function isPrivateEvent(e: NostrEvent, observer: RelayObserver): boolean {
  if (PRIVATE_ONLY_KINDS.has(e.kind)) return true;
  const ch = extractChannelId(e);
  if (ch) {
    const meta = observer.getChannelMeta(ch);
    if (meta?.visibility === "private") return true;
  }
  return false;
}

/**
 * Map any live Nostr event on the relay firehose to a normalized GPU signal.
 * Labels are always redacted for public viewing — channel names, private/DM
 * identities, and message contents are never exposed.
 */
export function classifyLiveSignal(
  e: NostrEvent,
  observer: RelayObserver,
  jitterFn: () => number = Math.random,
  preResolved?: {
    ch?: string | null;
    profile?: ReturnType<RelayObserver["getProfileSummary"]>;
  },
): ClassifiedSignal {
  const ch = preResolved && "ch" in preResolved ? (preResolved.ch ?? null) : extractChannelId(e);
  const profile =
    preResolved && "profile" in preResolved
      ? preResolved.profile
      : e.pubkey
        ? observer.getProfileSummary(e.pubkey)
        : undefined;
  const isAgent =
    Boolean(profile?.isAgent) ||
    isAgentEvent(e) ||
    e.kind === 20003 ||
    AGENT_TELEMETRY_KINDS.has(e.kind);
  const chMeta = !PRIVATE_ONLY_KINDS.has(e.kind) && ch ? observer.getChannelMeta(ch) : undefined;
  const priv = PRIVATE_ONLY_KINDS.has(e.kind) || chMeta?.visibility === "private";

  let lane: SignalLane = "pulse";
  let priority: SignalPriority = "ambient";

  if (priv) {
    lane = "private";
    priority = e.kind === 20001 || e.kind === 20002 || e.kind === 20003 ? "ambient" : "hero";
  } else if (ARTIFACT_KINDS.has(e.kind)) {
    lane = "artifact";
    priority = "hero";
  } else if (MESSAGE_KINDS.has(e.kind)) {
    lane = "message";
    priority = "hero";
  } else if (e.kind === 7) {
    lane = "reaction";
    priority = "hero";
  } else if (STATUS_KINDS.has(e.kind)) {
    lane = "status";
    priority = "hero";
  } else if (AGENT_TELEMETRY_KINDS.has(e.kind)) {
    lane = "agent";
    priority = "hero";
  } else if (e.kind === 20002) {
    lane = "typing";
    priority = "ambient";
  } else if (e.kind === 20001 || e.kind === 20003) {
    lane = "pulse";
    priority = "ambient";
  } else if (isAgent) {
    lane = "agent";
    priority = "hero";
  } else if (e.kind >= 20000 && e.kind < 30000) {
    lane = "typing";
    priority = "ambient";
  } else {
    lane = "pulse";
    priority = "ambient";
  }

  // Deterministic anchor by channel (if open) or hashed pubkey/event so recurring activity
  // builds coherent spatial geography without leaking private channel identities.
  const anchorKey = priv
    ? `priv:${ch ?? e.pubkey ?? e.id ?? "dm"}`
    : (ch ?? e.pubkey ?? e.id ?? "relay");
  const u0 = hashUnit(`x:${anchorKey}`);
  const v0 = hashUnit(`y:${anchorKey}`);
  // Slightly wider organic jitter for messages/artifacts so repeat posts in one busy channel bloom instead of stacking on 1 pixel
  const jSpread = priority === "hero" ? 0.22 : 0.14;
  const jx = (jitterFn() - 0.5) * jSpread;
  const jy = (jitterFn() - 0.5) * jSpread;
  const seedX = Math.max(0.08, Math.min(0.92, 0.10 + u0 * 0.80 + jx));
  const seedY = Math.max(0.08, Math.min(0.92, 0.10 + v0 * 0.80 + jy));

  // Uniform Fibonacci-like 3D unit sphere direction from anchor + jitter
  const theta = (u0 + (jitterFn() - 0.5) * 0.14) * Math.PI * 2;
  const z = Math.max(-0.90, Math.min(0.90, (v0 * 2 - 1) * 0.84 + (jitterFn() - 0.5) * 0.22));
  const rXY = Math.sqrt(Math.max(0.001, 1 - z * z));
  const dirX = Math.cos(theta) * rXY;
  const dirY = z;
  const dirZ = Math.sin(theta) * rXY;

  // Color & physical energy by lane (HDR-calibrated for obsidian/OLED shaders)
  let r = 0.60;
  let g = 0.84;
  let b = 1.18;
  let energy = 0.24;

  if (lane === "message") {
    // Luminous pure white-silver chrome (warm gold edge when authored by an agent)
    if (isAgent) {
      r = 1.42; g = 1.08; b = 0.52;
    } else {
      r = 1.24; g = 1.28; b = 1.40;
    }
    energy = e.kind === 24810 ? 1.0 : 0.96;
  } else if (lane === "artifact") {
    // Electric cobalt-cyan architectural prism
    r = 0.24; g = 0.92; b = 1.72;
    energy = 0.94;
  } else if (lane === "reaction") {
    // Fiery molten tangerine-gold jewel burst
    r = 1.65; g = 0.82; b = 0.18;
    energy = 0.86;
  } else if (lane === "status") {
    // Radiant champagne-amber horizon wave
    r = 1.48; g = 1.12; b = 0.42;
    energy = 0.88;
  } else if (lane === "private") {
    // Deep sapphire-amethyst internal refraction
    if (isAgent) {
      r = 1.22; g = 0.70; b = 1.38;
    } else {
      r = 0.72; g = 0.48; b = 1.62;
    }
    energy = e.kind === 1059 ? 0.96 : MESSAGE_KINDS.has(e.kind) || ARTIFACT_KINDS.has(e.kind) ? 0.90 : e.kind === 20002 ? 0.46 : 0.34;
  } else if (lane === "agent") {
    // 24k burnished gold leaf
    r = 1.45; g = 0.96; b = 0.26;
    energy = e.kind === 44200 ? 0.94 : 0.80;
  } else if (lane === "typing") {
    // Subtle glacier-cyan micro-ripple
    r = 0.28; g = 0.86; b = 1.24;
    energy = 0.36;
  } else {
    // Quiet titanium-blue ambient presence shimmer
    r = 0.48; g = 0.72; b = 1.08;
    energy = 0.20;
  }

  // Always-redacted public-safe plain-English label (never reveals channel names or contents)
  let label: string;
  let detailLabel: string | undefined;
  let channelName: string | undefined;
  if (priv) {
    if (e.kind === 1059) label = "Encrypted DM";
    else if (e.kind === 20002) label = "Private typing";
    else if (e.kind === 20001 || e.kind === 20003) label = "Private presence";
    else if (isAgent) label = "Private agent activity";
    else if (MESSAGE_KINDS.has(e.kind)) label = "Private message";
    else if (ARTIFACT_KINDS.has(e.kind)) label = "Private artifact";
    else label = "Private activity";
  } else {
    const named = KIND_LABELS[e.kind];
    label = named
      ? e.kind === 9 && isAgent
        ? "Agent message"
        : e.kind === 45010 && isAgent
          ? "Agent artifact"
          : named
      : lane === "message"
        ? isAgent
          ? "Agent message"
          : "Message"
        : lane === "artifact"
          ? isAgent
            ? "Agent artifact"
            : "Artifact"
          : lane === "reaction"
            ? "Reaction"
            : lane === "status"
              ? "Status update"
              : lane === "agent"
                ? "Agent activity"
                : "Live activity";

    const chNameRaw = chMeta?.name || (ch ? observer.getChannelName(ch) : null);
    if (chNameRaw && chNameRaw.trim()) {
      channelName = chNameRaw.trim().replace(/^#/, "");
    }
    const actorRaw = profile?.name?.trim();
    const actorName = actorRaw && actorRaw.length > 0 ? actorRaw : undefined;
    if (actorName && channelName) {
      detailLabel = `${actorName} · ${label} in #${channelName}`;
    } else if (channelName) {
      detailLabel = `${label} in #${channelName}`;
    } else if (actorName) {
      detailLabel = `${actorName} · ${label}`;
    }
  }

  return {
    lane,
    priority,
    kind: e.kind,
    r,
    g,
    b,
    energy,
    seedX,
    seedY,
    dirX,
    dirY,
    dirZ,
    isPrivate: priv,
    isAgent,
    label,
    detailLabel,
    channelName,
  };
}

const HEX64 = /^[0-9a-f]{64}$/;
const BUZZ_MSG_RE = /buzz:\/\/message\?([^\s<>)\]"']+)/gi;
const BUZZ_CHAN_RE = /buzz:\/\/channel\/([0-9a-f-]{8,64})(?:\/([0-9a-f]{64}))?/gi;

interface TrackedEventPos {
  x: number;
  y: number;
  group: number;
  channelId: string | null;
  pubkey: string;
  ts: number;
}

interface TrackedChannelPos {
  x: number;
  y: number;
  group: number;
  ts: number;
}

interface TrackedActorPos {
  channelId: string;
  x: number;
  y: number;
  group: number;
  ts: number;
}

export const FIELD_DISC_SCALE = 0.36;

function clampField(v: number): number {
  return Math.max(0.11, Math.min(0.89, v));
}

export function mapDiscToField(nx: number, ny: number): [number, number] {
  return [clampField(0.5 + nx * FIELD_DISC_SCALE), clampField(0.5 + ny * FIELD_DISC_SCALE)];
}

function pruneOldest<K, V>(map: Map<K, V>, max: number): void {
  if (map.size <= max) return;
  const excess = map.size - max;
  let removed = 0;
  for (const key of map.keys()) {
    map.delete(key);
    if (++removed >= excess) break;
  }
}

/**
 * Resolves live relay events into real social-neighborhood coordinates and
 * verified causal/relational bridges (replies, mentions, citations, agent-owner
 * tethers, and cross-channel actor bridges) while keeping all labels strictly
 * redacted for public viewing.
 */
export class RelationalTracker {
  private readonly eventCoords = new Map<string, TrackedEventPos>();
  private readonly channelCoords = new Map<string, TrackedChannelPos>();
  private readonly authorLastChannel = new Map<string, TrackedActorPos>();
  private readonly lookupNeighborhood: (pk: string) => readonly [number, number] | undefined;
  private readonly lookupGroup: (pk: string) => number;

  constructor(
    lookupNeighborhood: (pk: string) => readonly [number, number] | undefined = neighborhoodOf,
    lookupGroup: (pk: string) => number = neighborhoodGroup,
  ) {
    this.lookupNeighborhood = lookupNeighborhood;
    this.lookupGroup = lookupGroup;
  }

  private resolvePersonField(
    pk: string | null | undefined,
    observer: RelayObserver,
    knownProfile?: ReturnType<RelayObserver["getProfileSummary"]>,
  ): { pos: [number, number]; group: number } | null {
    if (!pk) return null;
    const spot = this.lookupNeighborhood(pk);
    if (spot) return { pos: mapDiscToField(spot[0], spot[1]), group: this.lookupGroup(pk) };
    // For agents without their own neighborhood row, anchor beside their owner's neighborhood
    const prof = knownProfile !== undefined ? knownProfile : observer.getProfileSummary(pk);
    if (prof?.owner) {
      const ownerSpot = this.lookupNeighborhood(prof.owner);
      if (ownerSpot) return { pos: mapDiscToField(ownerSpot[0], ownerSpot[1]), group: this.lookupGroup(prof.owner) };
    }
    const last = this.authorLastChannel.get(pk);
    if (last) return { pos: [last.x, last.y], group: last.group };
    return null;
  }

  resolve(
    e: NostrEvent,
    observer: RelayObserver,
    jitterFn: () => number = Math.random,
    nowMs: number = Date.now(),
  ): ClassifiedSignal {
    const ch = extractChannelId(e);
    const authorProfile = e.pubkey ? observer.getProfileSummary(e.pubkey) : undefined;
    const sig = classifyLiveSignal(e, observer, jitterFn, { ch, profile: authorProfile });
    const ownerPk = ownerOf(e) || authorProfile?.owner || null;

    // 1. Place event in real community neighborhood topography when available
    let resolved = this.resolvePersonField(e.pubkey, observer, authorProfile);
    if (!resolved && ownerPk) {
      resolved = this.resolvePersonField(ownerPk, observer);
    }
    // For NIP-59 gift-wrapped DMs, anchor near the recipient's real neighborhood if known
    if (!resolved && e.kind === 1059) {
      for (const t of e.tags) {
        if (t[0] === "p" && t[1]) {
          resolved = this.resolvePersonField(t[1], observer);
          if (resolved) break;
        }
      }
    }
    if (!resolved && ch) {
      const chPos = this.channelCoords.get(ch);
      if (chPos) resolved = { pos: [chPos.x, chPos.y], group: chPos.group };
    }

    const myGroup = resolved ? resolved.group : -1;
    sig.neighborhoodGroup = myGroup;

    if (resolved) {
      const spread = sig.priority === "hero" ? 0.085 : 0.065;
      sig.seedX = clampField(resolved.pos[0] + (jitterFn() - 0.5) * spread);
      sig.seedY = clampField(resolved.pos[1] + (jitterFn() - 0.5) * spread);
    }

    // Update running channel centroid from real participants
    if (ch) {
      const prevCh = this.channelCoords.get(ch);
      if (prevCh) {
        prevCh.x = prevCh.x * 0.78 + sig.seedX * 0.22;
        prevCh.y = prevCh.y * 0.78 + sig.seedY * 0.22;
        if (myGroup >= 0) prevCh.group = myGroup;
        prevCh.ts = nowMs;
      } else {
        this.channelCoords.set(ch, { x: sig.seedX, y: sig.seedY, group: myGroup, ts: nowMs });
        pruneOldest(this.channelCoords, 400);
      }
    }

    // 2. Extract real causal/relational bridges for high-signal hero events (max 2 per event)
    const bridges: SignalBridge[] = [];
    const seenTargets = new Set<string>();
    const addBridge = (
      fromX: number,
      fromY: number,
      toX: number,
      toY: number,
      kind: BridgeKind,
      strength: number,
      fromGroup = -1,
      toGroup = -1,
    ) => {
      if (bridges.length >= 2) return;
      const dist = Math.hypot(toX - fromX, toY - fromY);
      if (dist < 0.045) return;
      const key = `${Math.round(fromX * 40)},${Math.round(fromY * 40)}->${Math.round(toX * 40)},${Math.round(toY * 40)}`;
      if (seenTargets.has(key)) return;
      seenTargets.add(key);
      bridges.push({
        fromX: clampField(fromX),
        fromY: clampField(fromY),
        toX: clampField(toX),
        toY: clampField(toY),
        fromGroup,
        toGroup,
        kind,
        r: sig.r,
        g: sig.g,
        b: sig.b,
        strength,
      });
    };

    if (sig.priority === "hero") {
      // (a) Direct reply / request / reaction causal edge (`request` or `e` tag)
      let parentEventId: string | null = null;
      for (const t of e.tags) {
        if (t[0] === "request" && t[1]) {
          parentEventId = t[1];
          break;
        }
      }
      if (!parentEventId) {
        let fallbackE: string | null = null;
        for (const t of e.tags) {
          if (t[0] === "e" && t[1]) {
            if (t[3] === "reply") {
              parentEventId = t[1];
              break;
            }
            if (!fallbackE) fallbackE = t[1];
          }
        }
        if (!parentEventId) parentEventId = fallbackE;
      }
      if (parentEventId) {
        const parent = this.eventCoords.get(parentEventId);
        if (parent) {
          // Reactions flow from reactor -> target; replies flow from parent -> reply
          if (e.kind === 7) {
            addBridge(sig.seedX, sig.seedY, parent.x, parent.y, "reply", 0.85, myGroup, parent.group);
          } else {
            addBridge(parent.x, parent.y, sig.seedX, sig.seedY, "reply", 0.96, parent.group, myGroup);
          }
        }
      }

      // (b) Explicit cross-channel `buzz://` citations in content
      if (bridges.length < 2 && typeof e.content === "string" && e.content.includes("buzz://")) {
        BUZZ_MSG_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = BUZZ_MSG_RE.exec(e.content)) !== null && bridges.length < 2) {
          const qs = new URLSearchParams(m[1]);
          const citedEv = qs.get("id") || qs.get("event");
          const citedCh = qs.get("channel") || qs.get("h");
          const evTarget = citedEv ? this.eventCoords.get(citedEv) : undefined;
          const chTarget = citedCh ? this.channelCoords.get(citedCh) : undefined;
          if (evTarget) {
            addBridge(evTarget.x, evTarget.y, sig.seedX, sig.seedY, "citation", 1.0, evTarget.group, myGroup);
          } else if (chTarget) {
            addBridge(chTarget.x, chTarget.y, sig.seedX, sig.seedY, "citation", 0.92, chTarget.group, myGroup);
          }
        }
        BUZZ_CHAN_RE.lastIndex = 0;
        while ((m = BUZZ_CHAN_RE.exec(e.content)) !== null && bridges.length < 2) {
          const citedCh = m[1];
          const chTarget = citedCh ? this.channelCoords.get(citedCh) : undefined;
          if (chTarget) {
            addBridge(chTarget.x, chTarget.y, sig.seedX, sig.seedY, "citation", 0.92, chTarget.group, myGroup);
          }
        }
      }

      // (c) Direct @mentions / delegations (`p` tags excluding self, capped at 8 scans per event)
      if (bridges.length < 2) {
        let pChecked = 0;
        for (const t of e.tags) {
          if (bridges.length >= 2 || pChecked >= 8) break;
          if (t[0] === "p" && t[1] && t[1] !== e.pubkey && HEX64.test(t[1])) {
            pChecked += 1;
            const target = this.resolvePersonField(t[1], observer);
            if (target) {
              addBridge(sig.seedX, sig.seedY, target.pos[0], target.pos[1], "mention", 0.88, myGroup, target.group);
            }
          }
        }
      }

      // (d) Agent <-> Owner tether
      if (bridges.length < 2 && sig.isAgent && ownerPk && ownerPk !== e.pubkey) {
        const owner = this.resolvePersonField(ownerPk, observer);
        if (owner) {
          addBridge(owner.pos[0], owner.pos[1], sig.seedX, sig.seedY, "agent-owner", 0.78, owner.group, myGroup);
        }
      }

      // (e) Cross-channel actor bridge (same person/agent bridging two channels within 10 min)
      if (bridges.length === 0 && e.pubkey && ch) {
        const prevActor = this.authorLastChannel.get(e.pubkey);
        if (prevActor && prevActor.channelId !== ch && nowMs - prevActor.ts < 10 * 60_000) {
          addBridge(prevActor.x, prevActor.y, sig.seedX, sig.seedY, "actor", 0.68, prevActor.group, myGroup);
        }
      }
    }

    // Record this event & author position for future causal edges
    if (e.id && sig.priority === "hero") {
      this.eventCoords.set(e.id, {
        x: sig.seedX,
        y: sig.seedY,
        group: myGroup,
        channelId: ch,
        pubkey: e.pubkey,
        ts: nowMs,
      });
      pruneOldest(this.eventCoords, 500);
    }
    if (e.pubkey && ch) {
      this.authorLastChannel.set(e.pubkey, {
        channelId: ch,
        x: sig.seedX,
        y: sig.seedY,
        group: myGroup,
        ts: nowMs,
      });
      pruneOldest(this.authorLastChannel, 400);
    }

    if (bridges.length > 0) {
      sig.bridges = bridges;
    }
    return sig;
  }
}
