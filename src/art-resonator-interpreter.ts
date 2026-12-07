// Field Interpreter snapshot builder for Resonator's click-to-pause overlay.
// Aggregates privacy-safe community neighborhood geometry (never naming channels
// or people), recent redacted events received by each neighborhood, and verified
// causal links connecting them at the exact frozen instant the user clicked.

import {
  FIELD_DISC_SCALE,
  type BridgeKind,
  type SignalLane,
  type SignalPriority,
} from "./art-metal-events";
import type { NeighborhoodRegion } from "./art-neighborhoods";

export interface RecordedSignal {
  id: number;
  ts: number;
  lane: SignalLane;
  priority: SignalPriority;
  label: string;
  /** Unredacted open-channel/actor detail (never populated for private channels or DMs). */
  detailLabel?: string;
  /** Open channel name when publicMode is off (never populated for private channels or DMs). */
  channelName?: string;
  x: number;
  y: number;
  group: number;
  isAgent: boolean;
  isPrivate: boolean;
  bridgeKind?: BridgeKind;
}

export interface RecordedBridge {
  ts: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  fromGroup: number;
  toGroup: number;
  kind: BridgeKind;
  lane: SignalLane;
}

export interface InterpretedPeerLink {
  regionId: number;
  label: string;
  title: string;
  count: number;
  kinds: BridgeKind[];
}

export interface InterpretedRegion {
  id: number;
  /** Compact architectural plate index: "01".."16", "U" (unclustered), or "A".."F" (fallback). */
  label: string;
  /** Plain-English heading: "Neighborhood 01", "Unclustered", or "Active Zone A". */
  title: string;
  loose: boolean;
  synthetic: boolean;
  /** Center and semi-axes in normalized field UV coordinates [0..1]. */
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** Approximate head count in this neighborhood (0 when synthetic). */
  people: number;
  /** Count of shared channels shaping this neighborhood. */
  channels: number;
  /** Most active open channel names seen in this neighborhood (only shown when Public data is off). */
  topChannels: string[];
  /** Group IDs with highest shared-channel affinity. */
  related: number[];
  totalEvents: number;
  heroCount: number;
  ambientCount: number;
  laneCounts: Record<SignalLane, number>;
  dominantLane: SignalLane | null;
  recentEvents: RecordedSignal[];
  plotEvents: RecordedSignal[];
  linkedPeers: InterpretedPeerLink[];
}

export interface InterpreterSnapshot {
  pausedAt: number;
  windowSec: number;
  usingRealNeighborhoods: boolean;
  regions: InterpretedRegion[];
  bridges: RecordedBridge[];
  totalEvents: number;
  totalHeroEvents: number;
  activeRegionCount: number;
  initialSelectedId: number | null;
}

export const BRIDGE_KIND_LABELS: Record<BridgeKind, string> = {
  reply: "Reply",
  citation: "Citation",
  mention: "Mention",
  "agent-owner": "Agent handoff",
  actor: "Shared actor",
};

const VISIBLE_LANE_ORDER: readonly SignalLane[] = [
  "message",
  "agent",
  "artifact",
  "reaction",
  "status",
  "private",
];

function emptyLaneCounts(): Record<SignalLane, number> {
  return {
    message: 0,
    artifact: 0,
    reaction: 0,
    status: 0,
    agent: 0,
    private: 0,
    typing: 0,
    pulse: 0,
  };
}

export function formatPausedAgo(msAgo: number): string {
  const sec = Math.max(0, Math.round(msAgo / 1000));
  if (sec <= 1) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const m = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${m}m ${rem}s ago` : `${m}m ago`;
}

function padTwo(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function nearestRegionForPoint(
  x: number,
  y: number,
  regions: readonly InterpretedRegion[],
): number {
  let bestId = -1;
  let bestScore = Infinity;
  for (const r of regions) {
    const dx = (x - r.cx) / Math.max(0.035, r.rx);
    const dy = (y - r.cy) / Math.max(0.035, r.ry);
    const normDist = Math.hypot(dx, dy);
    // Prefer regions whose boundary encloses the point, then closest normalized distance
    const score = normDist <= 1.08 ? normDist * 0.6 : normDist;
    if (score < bestScore) {
      bestScore = score;
      bestId = r.id;
    }
  }
  return bestId;
}

function buildFallbackZones(events: readonly RecordedSignal[]): InterpretedRegion[] {
  if (events.length === 0) return [];
  // Greedy spatial clustering newest-first so active clusters get clear centers
  const ordered = [...events].sort((a, b) => b.ts - a.ts);
  const clusters: Array<{ cx: number; cy: number; count: number; spread: number }> = [];
  const MERGE_DIST = 0.17;
  const MAX_ZONES = 6;

  for (const ev of ordered) {
    let bestIdx = -1;
    let bestD = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const d = Math.hypot(ev.x - clusters[i].cx, ev.y - clusters[i].cy);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && (bestD <= MERGE_DIST || clusters.length >= MAX_ZONES)) {
      const c = clusters[bestIdx];
      const n = c.count + 1;
      c.cx = (c.cx * c.count + ev.x) / n;
      c.cy = (c.cy * c.count + ev.y) / n;
      c.spread = Math.max(c.spread, Math.min(0.14, bestD));
      c.count = n;
    } else {
      clusters.push({ cx: ev.x, cy: ev.y, count: 1, spread: 0.075 });
    }
  }

  clusters.sort((a, b) => b.count - a.count);
  const letters = "ABCDEF";
  return clusters.map((c, idx) => {
    const rad = Math.max(0.068, Math.min(0.135, c.spread + 0.035));
    const letter = letters[idx] ?? String(idx + 1);
    return {
      id: idx,
      label: letter,
      title: `Active Zone ${letter}`,
      loose: false,
      synthetic: true,
      cx: Math.max(0.12, Math.min(0.88, c.cx)),
      cy: Math.max(0.14, Math.min(0.86, c.cy)),
      rx: rad,
      ry: rad,
      people: 0,
      channels: 0,
      topChannels: [],
      related: [],
      totalEvents: 0,
      heroCount: 0,
      ambientCount: 0,
      laneCounts: emptyLaneCounts(),
      dominantLane: null,
      recentEvents: [],
      plotEvents: [],
      linkedPeers: [],
    };
  });
}

export function buildInterpreterSnapshot(params: {
  regions: readonly NeighborhoodRegion[];
  events: readonly RecordedSignal[];
  bridges: readonly RecordedBridge[];
  pausedAt: number;
  windowMs?: number;
  clickUv?: readonly [number, number] | null;
}): InterpreterSnapshot {
  const windowMs = params.windowMs ?? 90_000;
  const cutoff = params.pausedAt - windowMs;
  const recentEvents = params.events.filter((e) => e.ts >= cutoff);
  const recentBridges = params.bridges.filter((b) => b.ts >= params.pausedAt - Math.min(windowMs, 60_000));

  const usingRealNeighborhoods = params.regions.length > 0;
  let regions: InterpretedRegion[];

  if (usingRealNeighborhoods) {
    regions = params.regions
      .map((reg) => {
        const cx = Math.max(0.09, Math.min(0.91, 0.5 + reg.x * FIELD_DISC_SCALE));
        const cy = Math.max(0.1, Math.min(0.9, 0.5 + reg.y * FIELD_DISC_SCALE));
        const rad = Math.max(0.034, reg.r * FIELD_DISC_SCALE);
        const label = reg.loose ? "U" : padTwo(reg.label);
        const title = reg.loose ? "Unclustered" : `Neighborhood ${padTwo(reg.label)}`;
        return {
          id: reg.group,
          label,
          title,
          loose: reg.loose,
          synthetic: false,
          cx,
          cy,
          rx: rad,
          ry: rad,
          people: reg.people,
          channels: reg.channels,
          topChannels: [] as string[],
          related: [...reg.related],
          totalEvents: 0,
          heroCount: 0,
          ambientCount: 0,
          laneCounts: emptyLaneCounts(),
          dominantLane: null,
          recentEvents: [] as RecordedSignal[],
          plotEvents: [] as RecordedSignal[],
          linkedPeers: [] as InterpretedPeerLink[],
        };
      })
      .sort((a, b) => {
        if (a.loose !== b.loose) return a.loose ? 1 : -1;
        return Number(a.label) - Number(b.label);
      });
  } else {
    regions = buildFallbackZones(recentEvents);
  }

  const byId = new Map<number, InterpretedRegion>();
  for (const r of regions) byId.set(r.id, r);

  // Assign each recent event to its neighborhood
  const regionEvents = new Map<number, RecordedSignal[]>();
  for (const r of regions) regionEvents.set(r.id, []);

  for (const ev of recentEvents) {
    let targetId = usingRealNeighborhoods && byId.has(ev.group) ? ev.group : -1;
    if (targetId < 0 && regions.length > 0) {
      targetId = nearestRegionForPoint(ev.x, ev.y, regions);
    }
    const r = byId.get(targetId);
    if (!r) continue;
    r.totalEvents++;
    if (ev.priority === "hero") r.heroCount++;
    else r.ambientCount++;
    r.laneCounts[ev.lane] = (r.laneCounts[ev.lane] ?? 0) + 1;
    regionEvents.get(r.id)!.push(ev);
  }

  // Resolve bridges onto region IDs and build per-region peer summaries
  const resolvedBridges: RecordedBridge[] = [];
  const peerAcc = new Map<number, Map<number, { count: number; kinds: Set<BridgeKind> }>>();
  const noteLink = (a: number, b: number, kind: BridgeKind) => {
    if (a < 0 || b < 0 || a === b) return;
    let m = peerAcc.get(a);
    if (!m) {
      m = new Map();
      peerAcc.set(a, m);
    }
    let entry = m.get(b);
    if (!entry) {
      entry = { count: 0, kinds: new Set() };
      m.set(b, entry);
    }
    entry.count++;
    entry.kinds.add(kind);
  };

  for (const br of recentBridges) {
    let fromId = usingRealNeighborhoods && byId.has(br.fromGroup) ? br.fromGroup : -1;
    let toId = usingRealNeighborhoods && byId.has(br.toGroup) ? br.toGroup : -1;
    if (fromId < 0 && regions.length > 0) fromId = nearestRegionForPoint(br.fromX, br.fromY, regions);
    if (toId < 0 && regions.length > 0) toId = nearestRegionForPoint(br.toX, br.toY, regions);
    resolvedBridges.push({
      ...br,
      fromGroup: fromId,
      toGroup: toId,
    });
    noteLink(fromId, toId, br.kind);
    noteLink(toId, fromId, br.kind);
  }

  // Finalize per-region dominant lane, recent event feed, spatial plot dots, and peer links
  for (const r of regions) {
    const evs = regionEvents.get(r.id) ?? [];
    evs.sort((a, b) => b.ts - a.ts);

    // Dominant substantive lane (or typing/pulse fallback)
    let bestLane: SignalLane | null = null;
    let bestCount = 0;
    for (const lane of VISIBLE_LANE_ORDER) {
      const c = r.laneCounts[lane];
      if (c > bestCount) {
        bestCount = c;
        bestLane = lane;
      }
    }
    if (!bestLane && r.totalEvents > 0) {
      bestLane = r.laneCounts.typing >= r.laneCounts.pulse ? "typing" : "pulse";
    }
    r.dominantLane = bestLane;

    // Recent event list: prioritize substantive hero events, fall back to ambient if quiet
    const heroes = evs.filter((e) => e.priority === "hero");
    r.recentEvents = (heroes.length > 0 ? heroes : evs).slice(0, 24);
    r.plotEvents = (heroes.length > 0 ? heroes : evs).slice(0, 14);

    // Most active open channels seen in this neighborhood (never populated for private events)
    const chCounts = new Map<string, number>();
    for (const e of evs) {
      if (!e.isPrivate && e.channelName) {
        chCounts.set(e.channelName, (chCounts.get(e.channelName) ?? 0) + 1);
      }
    }
    r.topChannels = [...chCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name]) => name);

    // Peer links sorted by bridge volume
    const peers = peerAcc.get(r.id);
    if (peers) {
      r.linkedPeers = [...peers.entries()]
        .map(([peerId, data]) => {
          const peer = byId.get(peerId);
          return {
            regionId: peerId,
            label: peer?.label ?? String(peerId),
            title: peer?.title ?? `Neighborhood ${peerId}`,
            count: data.count,
            kinds: [...data.kinds],
          };
        })
        .sort((a, b) => b.count - a.count)
        .slice(0, 5);
    }
  }

  // Pick initial selected region: hit-test the user's click first, else most recently active
  let initialSelectedId: number | null = null;
  if (params.clickUv && regions.length > 0) {
    const [u, v] = params.clickUv;
    let insideId: number | null = null;
    let insideScore = Infinity;
    for (const r of regions) {
      const d = Math.hypot((u - r.cx) / Math.max(0.04, r.rx), (v - r.cy) / Math.max(0.04, r.ry));
      if (d <= 1.15 && d < insideScore) {
        insideScore = d;
        insideId = r.id;
      }
    }
    if (insideId !== null) {
      initialSelectedId = insideId;
    }
  }

  if (initialSelectedId === null && regions.length > 0) {
    const ranked = [...regions].sort((a, b) => {
      if (b.heroCount !== a.heroCount) return b.heroCount - a.heroCount;
      if (b.totalEvents !== a.totalEvents) return b.totalEvents - a.totalEvents;
      return b.people - a.people;
    });
    initialSelectedId = ranked[0].id;
  }

  const totalHeroEvents = recentEvents.reduce((acc, e) => acc + (e.priority === "hero" ? 1 : 0), 0);
  const activeRegionCount = regions.filter((r) => r.totalEvents > 0).length;

  return {
    pausedAt: params.pausedAt,
    windowSec: Math.round(windowMs / 1000),
    usingRealNeighborhoods,
    regions,
    bridges: resolvedBridges.slice(-36),
    totalEvents: recentEvents.length,
    totalHeroEvents,
    activeRegionCount,
    initialSelectedId,
  };
}
