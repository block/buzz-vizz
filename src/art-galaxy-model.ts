// Galaxy data model for Buzz Vizz:
// Unifies every known human and agent on the relay (online, away, active, and offline)
// into a logarithmic spiral cosmos organized by channel neighborhoods, with directed
// causal, citation, bridge, and fleet arcs derived from Buzz Vizz's Trace engine.
import {
  buildConnectomeGraph,
  eventTimestampMs,
  type ConnectomeGraph,
  type SynapseKind,
} from "./art-connectome-model";
import { neighborhoodGroup, neighborhoodOf } from "./art-neighborhoods";
import { isAgentEvent, ownerOf, tag, type NostrEvent, type ProfileSummary } from "./relay-bridge";

const HEX64 = /^[0-9a-f]{64}$/;
const SPIRAL_ARMS = 4;
const SPIRAL_TWIST = 3.15;
const TWO_PI = Math.PI * 2;

export type GalaxyStarStatus = "active" | "online" | "away" | "offline";
export type GalaxyArcKind = SynapseKind; // "causal" | "citation" | "bridge" | "fleet"
export type GalaxyStarFilter = "all" | "traced" | "online";
export type GalaxyArcFilter = "all" | "causal" | "citation" | "fleet";

export type GalaxyStar = {
  pubkey: string;
  index: number;
  name: string;
  username?: string;
  isAgent: boolean;
  ownerPubkey: string | null;
  status: GalaxyStarStatus;
  neighborhoodGroup: number;
  eventCount: number;
  traceDegree: number;
  lastActiveMs: number;
  lastPulseMs: number;
  /** Target galactic coordinates in normalized space roughly within radius 1.15. */
  x: number;
  y: number;
  z: number;
  /** Orbital parameters for GPU compute animation (agents orbit owner; humans gently drift in spiral). */
  orbitRadius: number;
  orbitSpeed: number;
  orbitPhase: number;
  orbitTilt: number;
  /** Index of owner star in snapshot.stars (-1 if none or human). */
  ownerIndex: number;
  /** 0..1 visual prominence derived from status + trace activity. */
  prominence: number;
};

export type GalaxyArc = {
  id: string;
  fromIndex: number;
  toIndex: number;
  fromPubkey: string;
  toPubkey: string;
  kind: GalaxyArcKind;
  weight: number;
  lastTsMs: number;
  /** Arc apex height above the galactic plane. */
  archHeight: number;
  /** Sample event metadata for inspection / deep-link into Buzz. */
  sampleChannelId?: string;
  sampleEventId?: string;
  sampleThreadId?: string;
  /** Normalized 0..1 intensity. */
  strength: number;
};

export type GalaxyStats = {
  totalStars: number;
  humans: number;
  agents: number;
  active: number;
  online: number;
  away: number;
  offline: number;
  totalArcs: number;
  causalArcs: number;
  citationArcs: number;
  fleetArcs: number;
  tracedStars: number;
};

export type GalaxySnapshot = {
  stars: GalaxyStar[];
  starByPubkey: Map<string, GalaxyStar>;
  arcs: GalaxyArc[];
  stats: GalaxyStats;
  /** Latest Trace graph underlying the causal arcs (if built). */
  connectome: ConnectomeGraph | null;
  builtAtMs: number;
};

export type GalaxyPeerLink = {
  peer: GalaxyStar;
  direction: "out" | "in" | "both";
  kind: GalaxyArcKind;
  weight: number;
  lastTsMs: number;
  sampleChannelId?: string;
  sampleEventId?: string;
  sampleThreadId?: string;
};

export type GalaxyFocus = {
  centerPubkey: string;
  centerIndex: number;
  /** 1-hop directly traced stars (includes center). */
  primaryIndices: Set<number>;
  /** 2-hop secondary constellation stars. */
  secondaryIndices: Set<number>;
  /** Arc indices directly incident to center or linking primary constellation. */
  primaryArcIndices: Set<number>;
  /** Arc indices connecting 1-hop to 2-hop peers. */
  secondaryArcIndices: Set<number>;
  /** Sorted peer links for the inspection HUD. */
  peers: GalaxyPeerLink[];
  /** Owned agents (if human) or owner (if agent). */
  ownedAgents: GalaxyStar[];
  owner: GalaxyStar | null;
};

export type GalaxyCatalogRecord = {
  pubkey: string;
  name?: string;
  username?: string;
  isAgent: boolean;
  ownerPubkey: string | null;
};

export type GalaxyPresenceInput = {
  pubkey: string;
  status: "online" | "away";
  agent: boolean;
};

export type GalaxyActiveInput = {
  pubkey: string;
  atMs: number;
  owner?: string;
  isAgent?: boolean;
};

export type BuildGalaxyInput = {
  /** Extra pubkeys from profiles, kind 0, kind 10100, kind 39002 channel members, etc. */
  catalog: ReadonlyMap<string, GalaxyCatalogRecord>;
  /** All Trace events (24h + live messages). */
  traceEvents: readonly NostrEvent[];
  /** Presence roster entries (online/away). */
  presence: readonly GalaxyPresenceInput[];
  /** Recently active humans (typed/posted/reacted). */
  activeHumans: readonly { pubkey: string; ageMs: number }[];
  /** Recently active agents with owner. */
  activeAgents: readonly { pubkey: string; owner: string; ageMs: number }[];
  /** Recent live pulse timestamps by pubkey (wall-clock ms). */
  pulses: ReadonlyMap<string, number>;
  /** Lookup functions from RelayObserver. */
  getProfileSummary: (pubkey: string) => ProfileSummary;
  getChannelName: (channelId: string) => string | undefined;
  viewerPubkey?: string | null;
  nowMs?: number;
  /** Optional custom neighborhood lookup for tests. */
  lookupNeighborhood?: (pubkey: string) => { spot?: readonly [number, number]; group: number };
};

/** Deterministic uniform [0, 1) hash from hex pubkey slice. */
export function hashHexSlice(pk: string, start: number, len = 8): number {
  const slice = pk.slice(start, start + len);
  const parsed = Number.parseInt(slice, 16);
  if (!Number.isFinite(parsed)) return 0.5;
  const max = Math.pow(16, slice.length) - 1;
  return max > 0 ? parsed / max : 0.5;
}

/** Deterministic Gaussian-ish value in [-1, 1] using Box-Muller from pubkey hash. */
function hashSignedSpread(pk: string, offset: number): number {
  const u1 = Math.max(1e-6, hashHexSlice(pk, offset, 8));
  const u2 = hashHexSlice(pk, (offset + 8) % 56, 8);
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(TWO_PI * u2);
  return Math.max(-1, Math.min(1, z * 0.36));
}

/** Parse a kind 0 or kind 10100 profile event into a GalaxyCatalogRecord (strictly read-only, safe JSON). */
export function parseProfileCatalogEvent(e: NostrEvent): GalaxyCatalogRecord | null {
  if (!e || !HEX64.test(e.pubkey)) return null;
  let name: string | undefined;
  let username: string | undefined;
  let isAgent = e.kind === 10100 || isAgentEvent(e);
  let ownerPubkey = ownerOf(e);

  if (e.content && e.content.startsWith("{")) {
    try {
      const parsed = JSON.parse(e.content) as {
        display_name?: string;
        displayName?: string;
        name?: string;
        username?: string;
        bot?: boolean;
        isAgent?: boolean;
        is_agent?: boolean;
        owner?: string;
        ownerPubkey?: string;
        owner_pubkey?: string;
      };
      const rawName = (parsed.display_name || parsed.displayName || parsed.name || "").trim();
      if (rawName) name = rawName.slice(0, 64);
      const rawUser = (parsed.username || parsed.name || "").trim();
      if (rawUser) username = rawUser.slice(0, 48);
      if (parsed.bot || parsed.isAgent || parsed.is_agent) isAgent = true;
      const rawOwner = parsed.ownerPubkey || parsed.owner_pubkey || parsed.owner;
      if (!ownerPubkey && typeof rawOwner === "string" && HEX64.test(rawOwner) && rawOwner !== e.pubkey) {
        ownerPubkey = rawOwner;
        isAgent = true;
      }
    } catch {
      // ignore malformed JSON
    }
  }

  if (!ownerPubkey) {
    for (const t of e.tags) {
      if (
        (t[0] === "p" && (t[3] === "owner" || t[2] === "owner") && t[1] && HEX64.test(t[1])) ||
        (t[0] === "owner" && t[1] && HEX64.test(t[1]))
      ) {
        if (t[1] !== e.pubkey) {
          ownerPubkey = t[1];
          isAgent = true;
          break;
        }
      }
    }
  }

  if (!isAgent) {
    const lTag = tag(e, "L") || tag(e, "l") || "";
    if (lTag.toLowerCase().includes("agent") || lTag.toLowerCase().includes("bot")) {
      isAgent = true;
    }
  }

  return { pubkey: e.pubkey, name, username, isAgent, ownerPubkey };
}

/**
 * Map a human star into a 3D logarithmic spiral galaxy coordinate.
 * When channel neighborhood coordinates exist, neighborhoods anchor coherent star clusters
 * woven along the spiral arms; otherwise, pubkey hash gives a stable spiral coordinate.
 * Higher activity gently draws stars closer to the luminous galactic core.
 */
function placeHumanInGalaxy(
  pk: string,
  spot: readonly [number, number] | undefined,
  group: number,
  activityPull: number,
): { x: number; y: number; z: number; orbitRadius: number; orbitSpeed: number; orbitPhase: number } {
  const h1 = hashHexSlice(pk, 0, 8);
  const h2 = hashHexSlice(pk, 8, 8);
  const h3 = hashHexSlice(pk, 16, 8);
  const scatter = hashSignedSpread(pk, 24);
  const zSpread = hashSignedSpread(pk, 40);

  let r: number;
  let theta: number;

  if (spot) {
    // Convert neighborhood disc (sx, sy) into spiral-arm polar space so channel clusters
    // sit as luminous star nurseries inside the galaxy arms rather than a flat blob.
    const [sx, sy] = spot;
    const rawR = Math.min(1, Math.hypot(sx, sy));
    const rawAng = Math.atan2(sy, sx);
    const armIndex = group >= 0 ? group % SPIRAL_ARMS : Math.floor(h1 * SPIRAL_ARMS);
    const armBase = (armIndex / SPIRAL_ARMS) * TWO_PI;
    // Blend the neighborhood's organic angle with its spiral arm angle
    const shapedR = 0.1 + 0.88 * Math.pow(rawR, 0.85) * (1 - activityPull * 0.28);
    const spiralOffset = SPIRAL_TWIST * Math.log(1 + shapedR * 2.6);
    // Preserve local neighborhood cohesion around the cluster's spiral sector
    const localJitter = rawAng * 0.42 + scatter * (0.22 + 0.18 * shapedR);
    r = Math.max(0.05, Math.min(1.06, shapedR));
    theta = armBase + spiralOffset + localJitter;
  } else {
    const armIndex = Math.floor(h1 * SPIRAL_ARMS);
    const armBase = (armIndex / SPIRAL_ARMS) * TWO_PI;
    // Bias radial density smoothly: dense glowing core + sprawling spiral arms
    const baseR = 0.08 + 0.94 * Math.pow(h2, 0.68);
    r = Math.max(0.04, Math.min(1.06, baseR * (1 - activityPull * 0.25)));
    const spiralOffset = SPIRAL_TWIST * Math.log(1 + r * 2.6);
    const armWidth = 0.28 + 0.44 * r;
    theta = armBase + spiralOffset + scatter * armWidth;
  }

  const x = Math.cos(theta) * r;
  const y = Math.sin(theta) * r;
  // Galactic bulge thicker near core, razor-thin disc further out
  const discThickness = 0.032 + 0.095 * Math.exp(-r * 3.1);
  const z = zSpread * discThickness + activityPull * 0.035;

  // Differential Keplerian-like gentle angular speed (inner rotates slightly faster)
  const orbitSpeed = 0.016 / (0.38 + r * 0.95);
  return { x, y, z, orbitRadius: r, orbitSpeed, orbitPhase: theta + h3 * 0.0001 };
}

/**
 * Build the complete Galaxy snapshot:
 * - Every known person and agent (even offline!)
 * - Live presence/active status
 * - Directed causal, citation, bridge, and fleet arcs from Trace
 */
export function buildGalaxySnapshot(input: BuildGalaxyInput): GalaxySnapshot {
  const nowMs = input.nowMs ?? Date.now();

  // 1. Run Buzz Vizz's Trace engine over all available events to extract verified causal synapses
  const connectome = input.traceEvents.length
    ? buildConnectomeGraph(input.traceEvents, {
        nowMs,
        typingSignals: [],
        resolveChannelName: (chId) => input.getChannelName(chId) || chId.slice(0, 8),
        resolveProfile: (pk) => {
          const p = input.getProfileSummary(pk);
          return { name: p.name, isAgent: p.isAgent, owner: p.owner };
        },
      })
    : null;

  // 2. Collect every known pubkey across catalog, presence, active rosters, and Trace
  const allKeys = new Set<string>();
  const ownerMap = new Map<string, string>();
  const agentSet = new Set<string>();
  const catalogMeta = new Map<string, { name?: string; username?: string }>();

  const registerKey = (pk: string | null | undefined) => {
    if (pk && HEX64.test(pk)) allKeys.add(pk);
  };

  for (const [pk, rec] of input.catalog) {
    if (!HEX64.test(pk)) continue;
    allKeys.add(pk);
    if (rec.isAgent) agentSet.add(pk);
    if (rec.ownerPubkey && HEX64.test(rec.ownerPubkey) && rec.ownerPubkey !== pk) {
      ownerMap.set(pk, rec.ownerPubkey);
      agentSet.add(pk);
      allKeys.add(rec.ownerPubkey);
    }
    if (rec.name || rec.username) {
      catalogMeta.set(pk, { name: rec.name, username: rec.username });
    }
  }

  const presenceMap = new Map<string, "online" | "away">();
  for (const p of input.presence) {
    if (!HEX64.test(p.pubkey)) continue;
    allKeys.add(p.pubkey);
    presenceMap.set(p.pubkey, p.status);
    if (p.agent) agentSet.add(p.pubkey);
  }

  const activeSet = new Set<string>();
  const lastActiveMap = new Map<string, number>();

  for (const h of input.activeHumans) {
    if (!HEX64.test(h.pubkey)) continue;
    allKeys.add(h.pubkey);
    activeSet.add(h.pubkey);
    const at = Math.max(0, nowMs - h.ageMs);
    if ((lastActiveMap.get(h.pubkey) ?? 0) < at) lastActiveMap.set(h.pubkey, at);
  }

  for (const a of input.activeAgents) {
    if (!HEX64.test(a.pubkey)) continue;
    allKeys.add(a.pubkey);
    agentSet.add(a.pubkey);
    activeSet.add(a.pubkey);
    const at = Math.max(0, nowMs - a.ageMs);
    if ((lastActiveMap.get(a.pubkey) ?? 0) < at) lastActiveMap.set(a.pubkey, at);
    if (HEX64.test(a.owner) && a.owner !== a.pubkey) {
      ownerMap.set(a.pubkey, a.owner);
      allKeys.add(a.owner);
    }
  }

  if (connectome) {
    for (const [pk, actor] of connectome.actorByPubkey) {
      if (!HEX64.test(pk)) continue;
      allKeys.add(pk);
      if (actor.isAgent) agentSet.add(pk);
      if (actor.ownerPubkey && HEX64.test(actor.ownerPubkey) && actor.ownerPubkey !== pk) {
        ownerMap.set(pk, actor.ownerPubkey);
        agentSet.add(pk);
        allKeys.add(actor.ownerPubkey);
      }
      if ((lastActiveMap.get(pk) ?? 0) < actor.lastActivityMs) {
        lastActiveMap.set(pk, actor.lastActivityMs);
      }
    }
    for (const ev of connectome.events) {
      for (const m of ev.mentions) registerKey(m);
    }
  }

  if (input.viewerPubkey && HEX64.test(input.viewerPubkey)) {
    allKeys.add(input.viewerPubkey);
  }

  // Enrich with Buzz profile summaries (bot/owner detection + display names)
  const resolvedProfiles = new Map<string, ProfileSummary>();
  for (const pk of allKeys) {
    const prof = input.getProfileSummary(pk);
    resolvedProfiles.set(pk, prof);
    if (prof.isAgent) agentSet.add(pk);
    if (prof.owner && HEX64.test(prof.owner) && prof.owner !== pk) {
      if (!ownerMap.has(pk)) ownerMap.set(pk, prof.owner);
      agentSet.add(pk);
      allKeys.add(prof.owner);
      if (!resolvedProfiles.has(prof.owner)) {
        resolvedProfiles.set(prof.owner, input.getProfileSummary(prof.owner));
      }
    }
  }

  // Sort deterministically: humans first, then agents, sorted by pubkey for stable GPU buffer indexing
  const sortedKeys = [...allKeys].sort((a, b) => {
    const aAgent = agentSet.has(a) ? 1 : 0;
    const bAgent = agentSet.has(b) ? 1 : 0;
    if (aAgent !== bAgent) return aAgent - bAgent;
    return a < b ? -1 : a > b ? 1 : 0;
  });

  // 3. Build human stars first, then agent stars orbiting their owners
  const stars: GalaxyStar[] = [];
  const starByPubkey = new Map<string, GalaxyStar>();
  const ownerChildCounts = new Map<string, number>();

  const lookup =
    input.lookupNeighborhood ??
    ((pk: string) => ({
      spot: neighborhoodOf(pk),
      group: neighborhoodGroup(pk),
    }));

  for (const pk of sortedKeys) {
    const isAgent = agentSet.has(pk);
    const ownerPubkey = isAgent ? ownerMap.get(pk) ?? null : null;
    const prof = resolvedProfiles.get(pk);
    const cat = catalogMeta.get(pk);
    const actor = connectome?.actorByPubkey.get(pk);
    const eventCount = actor?.eventCount ?? 0;
    const lastActiveMs = Math.max(lastActiveMap.get(pk) ?? 0, actor?.lastActivityMs ?? 0);
    const lastPulseMs = input.pulses.get(pk) ?? 0;

    let status: GalaxyStarStatus = "offline";
    if (activeSet.has(pk) || (nowMs - lastPulseMs < 240_000 && lastPulseMs > 0)) {
      status = "active";
    } else if (presenceMap.get(pk) === "online") {
      status = "online";
    } else if (presenceMap.get(pk) === "away") {
      status = "away";
    } else if (isAgent && nowMs - lastActiveMs < 600_000 && lastActiveMs > 0) {
      status = "active";
    }

    const fallbackShort = pk.slice(0, 8);
    const name =
      (prof && prof.name !== fallbackShort ? prof.name : undefined) ??
      cat?.name ??
      cat?.username ??
      prof?.name ??
      fallbackShort;
    const username = prof?.username ?? cat?.username;

    const activityPull =
      status === "active"
        ? Math.min(1, 0.45 + Math.log1p(eventCount) * 0.16)
        : status === "online"
          ? 0.22 + Math.min(0.3, Math.log1p(eventCount) * 0.1)
          : Math.min(0.25, Math.log1p(eventCount) * 0.08);

    const statusBase =
      status === "active" ? 0.92 : status === "online" ? 0.68 : status === "away" ? 0.44 : 0.22;
    const prominence = Math.min(1, statusBase + Math.min(0.22, Math.log1p(eventCount) * 0.06));

    const index = stars.length;

    if (!isAgent) {
      const nb = lookup(pk);
      const pos = placeHumanInGalaxy(pk, nb.spot, nb.group, activityPull);
      const star: GalaxyStar = {
        pubkey: pk,
        index,
        name,
        username,
        isAgent: false,
        ownerPubkey: null,
        status,
        neighborhoodGroup: nb.group,
        eventCount,
        traceDegree: 0,
        lastActiveMs,
        lastPulseMs,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        orbitRadius: pos.orbitRadius,
        orbitSpeed: pos.orbitSpeed,
        orbitPhase: pos.orbitPhase,
        orbitTilt: 0,
        ownerIndex: -1,
        prominence,
      };
      stars.push(star);
      starByPubkey.set(pk, star);
    } else {
      const ownerStar = ownerPubkey ? starByPubkey.get(ownerPubkey) : undefined;
      if (ownerStar) {
        const slot = ownerChildCounts.get(ownerStar.pubkey) ?? 0;
        ownerChildCounts.set(ownerStar.pubkey, slot + 1);
        const h1 = hashHexSlice(pk, 0, 8);
        const h2 = hashHexSlice(pk, 12, 8);
        const orbitRadius = 0.026 + (slot % 4) * 0.0085 + h1 * 0.008;
        const orbitPhase = (slot * 2.39996 + h2 * TWO_PI) % TWO_PI; // golden angle spacing
        const orbitTilt = (h1 - 0.5) * 0.95;
        const orbitSpeed = (0.32 + (slot % 3) * 0.14) * (slot % 2 === 0 ? 1 : -1);
        const ox = Math.cos(orbitPhase) * orbitRadius;
        const oy = Math.sin(orbitPhase) * orbitRadius * Math.cos(orbitTilt);
        const oz = Math.sin(orbitPhase) * orbitRadius * Math.sin(orbitTilt) + 0.028;

        const star: GalaxyStar = {
          pubkey: pk,
          index,
          name,
          username,
          isAgent: true,
          ownerPubkey: ownerStar.pubkey,
          status,
          neighborhoodGroup: ownerStar.neighborhoodGroup,
          eventCount,
          traceDegree: 0,
          lastActiveMs,
          lastPulseMs,
          x: ownerStar.x + ox,
          y: ownerStar.y + oy,
          z: ownerStar.z + oz,
          orbitRadius,
          orbitSpeed,
          orbitPhase,
          orbitTilt,
          ownerIndex: ownerStar.index,
          prominence,
        };
        stars.push(star);
        starByPubkey.set(pk, star);
      } else {
        // Unowned agent: luminous outer halo ring slightly elevated above the disc
        const h1 = hashHexSlice(pk, 0, 8);
        const h2 = hashHexSlice(pk, 8, 8);
        const h3 = hashHexSlice(pk, 16, 8);
        const r = 0.72 + 0.34 * h1;
        const theta = h2 * TWO_PI;
        const z = 0.045 + (h3 - 0.5) * 0.07;
        const star: GalaxyStar = {
          pubkey: pk,
          index,
          name,
          username,
          isAgent: true,
          ownerPubkey: null,
          status,
          neighborhoodGroup: -1,
          eventCount,
          traceDegree: 0,
          lastActiveMs,
          lastPulseMs,
          x: Math.cos(theta) * r,
          y: Math.sin(theta) * r,
          z,
          orbitRadius: r,
          orbitSpeed: 0.011 / (0.4 + r),
          orbitPhase: theta,
          orbitTilt: 0,
          ownerIndex: -1,
          prominence,
        };
        stars.push(star);
        starByPubkey.set(pk, star);
      }
    }
  }

  // 4. Build directed Traced Connections from Connectome synapses + owner-agent fleet tethers
  type ArcAgg = {
    fromIndex: number;
    toIndex: number;
    fromPubkey: string;
    toPubkey: string;
    kind: GalaxyArcKind;
    weight: number;
    lastTsMs: number;
    sampleChannelId?: string;
    sampleEventId?: string;
    sampleThreadId?: string;
  };

  const arcAgg = new Map<string, ArcAgg>();

  const bumpArc = (
    fromStar: GalaxyStar,
    toStar: GalaxyStar,
    kind: GalaxyArcKind,
    tsMs: number,
    sample?: { channelId?: string; eventId?: string; threadId?: string },
  ) => {
    if (fromStar.index === toStar.index) return;
    const key = `${fromStar.pubkey}>${toStar.pubkey}:${kind}`;
    const existing = arcAgg.get(key);
    if (existing) {
      existing.weight++;
      if (tsMs >= existing.lastTsMs) {
        existing.lastTsMs = tsMs;
        if (sample?.eventId) {
          existing.sampleChannelId = sample.channelId;
          existing.sampleEventId = sample.eventId;
          existing.sampleThreadId = sample.threadId;
        }
      }
    } else {
      arcAgg.set(key, {
        fromIndex: fromStar.index,
        toIndex: toStar.index,
        fromPubkey: fromStar.pubkey,
        toPubkey: toStar.pubkey,
        kind,
        weight: 1,
        lastTsMs: tsMs,
        sampleChannelId: sample?.channelId,
        sampleEventId: sample?.eventId,
        sampleThreadId: sample?.threadId,
      });
    }
  };

  if (connectome) {
    for (const syn of connectome.synapses) {
      const fromEv = connectome.eventById.get(syn.fromEventId);
      const toEv = connectome.eventById.get(syn.toEventId);
      if (!fromEv || !toEv) continue;
      const fromStar = starByPubkey.get(fromEv.pubkey);
      const toStar = starByPubkey.get(toEv.pubkey);
      if (!fromStar || !toStar) continue;
      bumpArc(fromStar, toStar, syn.kind, syn.tsMs, {
        channelId: toEv.channelId,
        eventId: toEv.id,
        threadId: toEv.threadId,
      });
    }

    // Also trace explicit @mentions between distinct actors inside traced messages when no direct causal synapse exists
    for (const ev of connectome.events) {
      if (!ev.mentions.length) continue;
      const fromStar = starByPubkey.get(ev.pubkey);
      if (!fromStar) continue;
      for (const mentionedPk of ev.mentions) {
        const toStar = starByPubkey.get(mentionedPk);
        if (!toStar || toStar.index === fromStar.index) continue;
        // Skip if already linked by causal synapse in the same direction
        const causalKey = `${fromStar.pubkey}>${toStar.pubkey}:causal`;
        if (!arcAgg.has(causalKey)) {
          bumpArc(fromStar, toStar, "causal", ev.tsMs, {
            channelId: ev.channelId,
            eventId: ev.id,
            threadId: ev.threadId,
          });
        }
      }
    }
  }

  // Add subtle owner <-> agent fleet filaments for every owned agent (even offline!)
  for (const star of stars) {
    if (star.isAgent && star.ownerIndex >= 0) {
      const ownerStar = stars[star.ownerIndex];
      const fleetKey = `${ownerStar.pubkey}>${star.pubkey}:fleet`;
      if (!arcAgg.has(fleetKey)) {
        arcAgg.set(fleetKey, {
          fromIndex: ownerStar.index,
          toIndex: star.index,
          fromPubkey: ownerStar.pubkey,
          toPubkey: star.pubkey,
          kind: "fleet",
          weight: 1,
          lastTsMs: Math.max(star.lastActiveMs, ownerStar.lastActiveMs),
        });
      }
    }
  }

  // Convert aggregated arcs into GPU-ready GalaxyArcs and tally traceDegree per star
  const arcs: GalaxyArc[] = [];
  const tracedSet = new Set<number>();
  let causalArcs = 0;
  let citationArcs = 0;
  let fleetArcs = 0;

  // Sort arcs so strongest/most recent stay within GPU cap if relay is massive
  const sortedAggs = [...arcAgg.values()].sort((a, b) => {
    const aPri = a.kind === "citation" ? 3 : a.kind === "causal" ? 2 : a.kind === "bridge" ? 1 : 0;
    const bPri = b.kind === "citation" ? 3 : b.kind === "causal" ? 2 : b.kind === "bridge" ? 1 : 0;
    if (aPri !== bPri) return bPri - aPri;
    if (b.weight !== a.weight) return b.weight - a.weight;
    return b.lastTsMs - a.lastTsMs;
  });

  const MAX_ARCS = 12_000;
  const cappedAggs = sortedAggs.slice(0, MAX_ARCS);

  for (const agg of cappedAggs) {
    const fromStar = stars[agg.fromIndex];
    const toStar = stars[agg.toIndex];
    const dist = Math.hypot(toStar.x - fromStar.x, toStar.y - fromStar.y, toStar.z - fromStar.z);
    const recency =
      agg.lastTsMs > 0 ? Math.exp(-Math.max(0, nowMs - agg.lastTsMs) / (6 * 3600_000)) : 0.15;
    const weightScore = Math.min(1, Math.log1p(agg.weight) / Math.log(16));
    const kindBoost = agg.kind === "citation" ? 0.95 : agg.kind === "causal" ? 0.78 : agg.kind === "bridge" ? 0.55 : 0.34;
    const strength = Math.max(0.14, Math.min(1, kindBoost * (0.45 + 0.35 * weightScore + 0.2 * recency)));
    const archHeight =
      agg.kind === "fleet"
        ? Math.max(0.014, dist * 0.28)
        : Math.max(0.045, Math.min(0.52, dist * (agg.kind === "citation" ? 0.44 : 0.32)));

    arcs.push({
      id: `${agg.fromPubkey}>${agg.toPubkey}:${agg.kind}`,
      fromIndex: agg.fromIndex,
      toIndex: agg.toIndex,
      fromPubkey: agg.fromPubkey,
      toPubkey: agg.toPubkey,
      kind: agg.kind,
      weight: agg.weight,
      lastTsMs: agg.lastTsMs,
      archHeight,
      sampleChannelId: agg.sampleChannelId,
      sampleEventId: agg.sampleEventId,
      sampleThreadId: agg.sampleThreadId,
      strength,
    });

    if (agg.kind === "causal" || agg.kind === "bridge") {
      causalArcs++;
      fromStar.traceDegree++;
      toStar.traceDegree++;
      tracedSet.add(fromStar.index);
      tracedSet.add(toStar.index);
    } else if (agg.kind === "citation") {
      citationArcs++;
      fromStar.traceDegree++;
      toStar.traceDegree++;
      tracedSet.add(fromStar.index);
      tracedSet.add(toStar.index);
    } else {
      fleetArcs++;
    }
  }

  // Boost prominence slightly for heavily traced hub stars
  let humans = 0;
  let agents = 0;
  let active = 0;
  let online = 0;
  let away = 0;
  let offline = 0;

  for (const s of stars) {
    if (s.traceDegree > 0) {
      s.prominence = Math.min(1, s.prominence + Math.min(0.18, Math.log1p(s.traceDegree) * 0.055));
    }
    if (s.isAgent) agents++;
    else humans++;
    if (s.status === "active") active++;
    else if (s.status === "online") online++;
    else if (s.status === "away") away++;
    else offline++;
  }

  return {
    stars,
    starByPubkey,
    arcs,
    stats: {
      totalStars: stars.length,
      humans,
      agents,
      active,
      online,
      away,
      offline,
      totalArcs: arcs.length,
      causalArcs,
      citationArcs,
      fleetArcs,
      tracedStars: tracedSet.size,
    },
    connectome,
    builtAtMs: nowMs,
  };
}

/**
 * Compute the traced constellation around a hovered or pinned star:
 * 1-hop direct traced peers + 2-hop extended constellation + owned agents/owner.
 */
export function computeGalaxyFocus(snapshot: GalaxySnapshot, centerPubkey: string): GalaxyFocus | null {
  const center = snapshot.starByPubkey.get(centerPubkey);
  if (!center) return null;

  const primaryIndices = new Set<number>([center.index]);
  const secondaryIndices = new Set<number>();
  const primaryArcIndices = new Set<number>();
  const secondaryArcIndices = new Set<number>();

  type PeerAgg = {
    peer: GalaxyStar;
    out: boolean;
    inc: boolean;
    kind: GalaxyArcKind;
    weight: number;
    lastTsMs: number;
    sampleChannelId?: string;
    sampleEventId?: string;
    sampleThreadId?: string;
  };
  const peerMap = new Map<number, PeerAgg>();

  const rankKind = (k: GalaxyArcKind) => (k === "citation" ? 3 : k === "causal" ? 2 : k === "bridge" ? 1 : 0);

  // 1-hop scan
  snapshot.arcs.forEach((arc, ai) => {
    const isOut = arc.fromIndex === center.index;
    const isIn = arc.toIndex === center.index;
    if (!isOut && !isIn) return;
    primaryArcIndices.add(ai);
    const otherIndex = isOut ? arc.toIndex : arc.fromIndex;
    primaryIndices.add(otherIndex);
    const other = snapshot.stars[otherIndex];
    const cur = peerMap.get(otherIndex);
    if (!cur) {
      peerMap.set(otherIndex, {
        peer: other,
        out: isOut,
        inc: isIn,
        kind: arc.kind,
        weight: arc.weight,
        lastTsMs: arc.lastTsMs,
        sampleChannelId: arc.sampleChannelId,
        sampleEventId: arc.sampleEventId,
        sampleThreadId: arc.sampleThreadId,
      });
    } else {
      cur.out = cur.out || isOut;
      cur.inc = cur.inc || isIn;
      cur.weight += arc.weight;
      if (rankKind(arc.kind) > rankKind(cur.kind)) cur.kind = arc.kind;
      if (arc.lastTsMs >= cur.lastTsMs) {
        cur.lastTsMs = arc.lastTsMs;
        if (arc.sampleEventId) {
          cur.sampleChannelId = arc.sampleChannelId;
          cur.sampleEventId = arc.sampleEventId;
          cur.sampleThreadId = arc.sampleThreadId;
        }
      }
    }
  });

  // 2-hop scan (only along causal/citation/bridge edges so constellations stay sharp)
  snapshot.arcs.forEach((arc, ai) => {
    if (primaryArcIndices.has(ai) || arc.kind === "fleet") return;
    const fromIn = primaryIndices.has(arc.fromIndex);
    const toIn = primaryIndices.has(arc.toIndex);
    if (fromIn && toIn) {
      primaryArcIndices.add(ai);
    } else if (fromIn || toIn) {
      secondaryArcIndices.add(ai);
      secondaryIndices.add(fromIn ? arc.toIndex : arc.fromIndex);
    }
  });

  const ownedAgents = snapshot.stars
    .filter((s) => s.isAgent && s.ownerIndex === center.index)
    .sort((a, b) => b.prominence - a.prominence);
  const owner = center.ownerIndex >= 0 ? snapshot.stars[center.ownerIndex] : null;

  const peers: GalaxyPeerLink[] = [...peerMap.values()]
    .map((p) => ({
      peer: p.peer,
      direction: p.out && p.inc ? ("both" as const) : p.out ? ("out" as const) : ("in" as const),
      kind: p.kind,
      weight: p.weight,
      lastTsMs: p.lastTsMs,
      sampleChannelId: p.sampleChannelId,
      sampleEventId: p.sampleEventId,
      sampleThreadId: p.sampleThreadId,
    }))
    .sort((a, b) => {
      if (rankKind(b.kind) !== rankKind(a.kind)) return rankKind(b.kind) - rankKind(a.kind);
      if (b.weight !== a.weight) return b.weight - a.weight;
      return b.lastTsMs - a.lastTsMs;
    });

  return {
    centerPubkey,
    centerIndex: center.index,
    primaryIndices,
    secondaryIndices,
    primaryArcIndices,
    secondaryArcIndices,
    peers,
    ownedAgents,
    owner,
  };
}
