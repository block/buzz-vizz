import { isHostLightTheme } from "./host-theme";
import type { NostrEvent } from "./relay-bridge";

export type ColumnGroupId = "chat" | "live" | "channels" | "app" | "private";

export type NostrColumnSpec = {
  id: string;
  group: ColumnGroupId;
  groupLabel: string;
  /** Printed Nostr kind code on full-width headers */
  code: string;
  /** Compact kind code for narrow side panels */
  shortCode: string;
  /** Exact Nostr kind label shown in hover inspector */
  kindLabel: string;
  /** Human-readable Nostr event name */
  name: string;
  /** Concise explanation of what this Nostr event represents in Buzz */
  description: string;
  /** Relative column width weight */
  weight: number;
};

/**
 * Seventeen honest Nostr event-kind columns across five platen areas matching the full Buzz
 * relay subscription (including channel, global, gift-wrapped/encrypted, and self-scoped events).
 * LIVE columns (especially 20001/20003 Presence & 20002 Typing) carry generous width so concurrent
 * events on the same row are physically spaced without overlapping.
 */
export const NOSTR_COLUMNS: readonly NostrColumnSpec[] = [
  {
    id: "k9",
    group: "chat",
    groupLabel: "CHAT",
    code: "9",
    shortCode: "9",
    kindLabel: "kind 9",
    name: "Channel Message",
    description: "NIP-29 chat message posted in a channel or direct message.",
    weight: 1.05,
  },
  {
    id: "k1111",
    group: "chat",
    groupLabel: "CHAT",
    code: "1111",
    shortCode: "1111",
    kindLabel: "kind 1111",
    name: "Thread Reply",
    description: "NIP-22 threaded comment or subthread reply.",
    weight: 0.85,
  },
  {
    id: "k7",
    group: "chat",
    groupLabel: "CHAT",
    code: "7",
    shortCode: "7",
    kindLabel: "kind 7",
    name: "Reaction",
    description: "NIP-25 emoji reaction attached to a message.",
    weight: 0.8,
  },
  {
    id: "k5",
    group: "chat",
    groupLabel: "CHAT",
    code: "5",
    shortCode: "5",
    kindLabel: "kind 5",
    name: "Deletion",
    description: "NIP-09 author request to delete an earlier event.",
    weight: 0.65,
  },
  {
    id: "k1",
    group: "chat",
    groupLabel: "CHAT",
    code: "1",
    shortCode: "1",
    kindLabel: "kind 1",
    name: "Short Note",
    description: "NIP-01 short-form public text note.",
    weight: 0.65,
  },
  {
    id: "k30023",
    group: "chat",
    groupLabel: "CHAT",
    code: "30023",
    shortCode: "30k",
    kindLabel: "kind 30023",
    name: "Shared Note",
    description: "NIP-23 long-form shared note or team runbook.",
    weight: 0.75,
  },
  {
    id: "k20002",
    group: "live",
    groupLabel: "LIVE",
    code: "20002",
    shortCode: "20k2",
    kindLabel: "kind 20002 / 24810",
    name: "Typing & Bursts",
    description: "Ephemeral live typing pulses and huddle emoji reaction bursts.",
    weight: 2.15,
  },
  {
    id: "k20001",
    group: "live",
    groupLabel: "LIVE",
    code: "20001",
    shortCode: "20k1",
    kindLabel: "kind 20001 / 20003",
    name: "Presence",
    description: "Ephemeral human and agent online presence heartbeats broadcast across the relay.",
    weight: 5.9,
  },
  {
    id: "k30315",
    group: "live",
    groupLabel: "LIVE",
    code: "30315",
    shortCode: "30315",
    kindLabel: "kind 30315",
    name: "User Status",
    description: "NIP-38 custom user availability or status message.",
    weight: 0.85,
  },
  {
    id: "k0",
    group: "channels",
    groupLabel: "CHANNELS",
    code: "0",
    shortCode: "0",
    kindLabel: "kind 0 / 3 / 100xx",
    name: "Profiles & Lists",
    description: "User and agent profiles, contacts, lists, custom emojis, and verified profiles.",
    weight: 0.8,
  },
  {
    id: "k39000",
    group: "channels",
    groupLabel: "CHANNELS",
    code: "39000",
    shortCode: "39k",
    kindLabel: "kind 39000–39009",
    name: "Channel State",
    description: "NIP-29 channel metadata, admins, member rosters, roles, and relay summaries.",
    weight: 0.9,
  },
  {
    id: "k9000",
    group: "channels",
    groupLabel: "CHANNELS",
    code: "9000",
    shortCode: "9k",
    kindLabel: "kind 8000–9050 / 1353x",
    name: "Membership & Mod",
    description: "NIP-29/43 joins, leaves, member changes, moderation, and identity archival.",
    weight: 0.85,
  },
  {
    id: "k400xx",
    group: "app",
    groupLabel: "APP",
    code: "400xx",
    shortCode: "40k",
    kindLabel: "kind 40002–40100 / 30623 / 410xx",
    name: "Canvas, Pins & Files",
    description: "Channel canvas updates, pins, edits, diffs, files, system notices, and DM actions.",
    weight: 0.85,
  },
  {
    id: "k450xx",
    group: "app",
    groupLabel: "APP",
    code: "450xx",
    shortCode: "45k",
    kindLabel: "kind 45001–45011 / 16xx / 3061x",
    name: "Forum, Artifacts & Git",
    description: "Forum posts, votes, comments, NIP-AR artifacts, and NIP-34 Git repos, PRs, and projects.",
    weight: 0.85,
  },
  {
    id: "k48xxx",
    group: "app",
    groupLabel: "APP",
    code: "43–48k",
    shortCode: "48k",
    kindLabel: "kind 43k / 46k / 48k / 3017x",
    name: "Huddles, Jobs & Flows",
    description: "Huddles, agent jobs, workflows, agent/team definitions, feedback, and audit entries.",
    weight: 0.85,
  },
  {
    id: "k1059",
    group: "private",
    groupLabel: "PRIVATE",
    code: "WRAP",
    shortCode: "1059",
    kindLabel: "kind 1059 / 24200 / 44200 / 30174",
    name: "Gift Wrap & Encrypted",
    description: "NIP-59 gift-wrapped envelopes, encrypted agent observer frames, turn metrics, engrams, and pairing (ciphertext redacted).",
    weight: 0.85,
  },
  {
    id: "kpriv",
    group: "private",
    groupLabel: "PRIVATE",
    code: "PRIV",
    shortCode: "PRV",
    kindLabel: "kind 4410x / 30622 / 303xx / other",
    name: "Private & Other Relay",
    description: "Personal membership notices, DM visibility, reminders, push leases, read state, and unmapped custom kinds.",
    weight: 0.8,
  },
];

export const TOTAL_COLUMNS = NOSTR_COLUMNS.length;

export function columnIndexForKind(kind: number): number {
  if (kind === 9) return 0;
  if (kind === 1111) return 1;
  if (kind === 7) return 2;
  if (kind === 5) return 3;
  if (kind === 1) return 4;
  if (kind === 30023) return 5;
  if (kind === 20002 || kind === 24810) return 6;
  if (kind === 20001 || kind === 20003) return 7;
  if (kind === 30315) return 8;
  if (
    kind === 0 ||
    kind === 3 ||
    (kind >= 10000 && kind <= 10030) ||
    kind === 30000 ||
    kind === 30003 ||
    kind === 30030 ||
    kind === 30180 ||
    kind === 30382
  ) {
    return 9;
  }
  if ((kind >= 39000 && kind <= 39009) || kind === 41 || kind === 40901 || kind === 40902) {
    return 10;
  }
  if (
    (kind >= 8000 && kind <= 8003) ||
    (kind >= 9000 && kind <= 9050) ||
    kind === 13534 ||
    kind === 13535 ||
    kind === 28936
  ) {
    return 11;
  }
  if (
    (kind >= 40000 && kind <= 40199) ||
    kind === 30623 ||
    kind === 1063 ||
    (kind >= 41000 && kind <= 41999)
  ) {
    return 12;
  }
  if (
    (kind >= 45000 && kind <= 45099) ||
    (kind >= 1617 && kind <= 1633) ||
    kind === 30617 ||
    kind === 30618 ||
    kind === 30621
  ) {
    return 13;
  }
  if (
    (kind >= 43000 && kind <= 43999) ||
    (kind >= 46000 && kind <= 46999) ||
    (kind >= 48000 && kind <= 48999) ||
    kind === 30620 ||
    (kind >= 30175 && kind <= 30178) ||
    kind === 10100 ||
    kind === 42000 ||
    kind === 1984
  ) {
    return 14;
  }
  if (
    kind === 1059 ||
    kind === 24200 ||
    kind === 44200 ||
    kind === 30174 ||
    kind === 24134 ||
    kind === 24245
  ) {
    return 15;
  }
  return 16;
}

/** True for gift-wrapped or NIP-44/NIP-59 encrypted envelope kinds rendered with a sealed outline. */
export function isWrappedOrEncryptedKind(kind: number): boolean {
  return kind === 1059 || kind === 24200 || kind === 44200 || kind === 30174 || kind === 24134;
}

/** Exact human-readable names for every registered Buzz & Nostr event kind. */
const BUZZ_KIND_NAMES: Readonly<Record<number, string>> = {
  0: "Profile",
  1: "Short Note",
  3: "Contact List",
  5: "Deletion",
  7: "Reaction",
  9: "Channel Message",
  41: "Channel Metadata",
  1059: "Gift Wrap",
  1063: "File Metadata",
  1111: "Thread Reply",
  1617: "Git Patch",
  1618: "Git Pull Request",
  1619: "Git PR Update",
  1621: "Git Issue",
  1630: "Git Status Open",
  1631: "Git Status Merged",
  1632: "Git Status Closed",
  1633: "Git Status Draft",
  1984: "Report",
  8000: "Member Added",
  8001: "Member Removed",
  8002: "Identity Archived",
  8003: "Identity Unarchived",
  9000: "Add Member",
  9001: "Remove Member",
  9002: "Edit Channel",
  9005: "Delete Event",
  9007: "Create Channel",
  9008: "Delete Channel",
  9009: "Create Invite",
  9021: "Join Request",
  9022: "Leave Request",
  9030: "Relay Add Member",
  9031: "Relay Remove Member",
  9032: "Relay Change Role",
  9033: "Workspace Profile",
  9035: "Archive Request",
  9036: "Unarchive Request",
  9040: "Moderation Ban",
  9041: "Moderation Unban",
  9042: "Moderation Timeout",
  9043: "Moderation Untimeout",
  9044: "Resolve Report",
  9050: "Solo Member Role",
  10000: "Mute List",
  10001: "Pin List",
  10002: "Relay List",
  10003: "Bookmark List",
  10030: "Emoji List",
  10100: "Agent Profile",
  13534: "Membership Roster",
  13535: "Archived Identities",
  20001: "Presence",
  20002: "Typing Pulse",
  20003: "Agent Presence",
  24134: "Device Pairing",
  24200: "Agent Observer Frame",
  24245: "Operator Listener",
  24810: "Huddle Reaction",
  28936: "Relay Leave Request",
  30000: "Follow Set",
  30003: "Bookmark Set",
  30023: "Shared Note",
  30030: "Emoji Set",
  30078: "Read State",
  30174: "Agent Engram",
  30175: "Agent Persona",
  30176: "Team",
  30177: "Managed Agent",
  30178: "Team Catalog",
  30179: "Private Managed Agent",
  30180: "Custom Emoji",
  30300: "Event Reminder",
  30315: "User Status",
  30350: "Push Lease",
  30382: "Verified Profile",
  30617: "Git Repository",
  30618: "Git Repo State",
  30620: "Workflow Definition",
  30621: "Multi-Repo Project",
  30622: "DM Visibility",
  30623: "Channel Pins",
  39000: "Channel Metadata",
  39001: "Channel Admins",
  39002: "Channel Members",
  39003: "Channel Roles",
  39005: "Thread Summary",
  39006: "Window Bounds",
  39007: "Thread Bounds",
  39008: "Membership Snapshot",
  39009: "Public Membership",
  40002: "Stream Message v2",
  40003: "Message Edit",
  40004: "Pinned Message",
  40005: "Bookmarked Message",
  40006: "Scheduled Message",
  40007: "Message Reminder",
  40008: "Diff Message",
  40010: "Pin Message",
  40011: "Unpin Message",
  40099: "System Message",
  40100: "Channel Canvas",
  40901: "Channel Summary",
  40902: "Presence Snapshot",
  41001: "DM Created",
  41010: "Open DM",
  41011: "DM Add Member",
  41012: "Hide DM",
  42000: "Product Feedback",
  43001: "Agent Job Request",
  43002: "Agent Job Accepted",
  43003: "Agent Job Progress",
  43004: "Agent Job Result",
  43005: "Agent Job Cancel",
  43006: "Agent Job Error",
  44100: "Member Added Notice",
  44101: "Member Removed Notice",
  44200: "Agent Turn Metric",
  45001: "Forum Post",
  45002: "Forum Vote",
  45003: "Forum Comment",
  45010: "Artifact",
  45011: "Artifact Removal",
  46001: "Workflow Triggered",
  46002: "Workflow Step Started",
  46003: "Workflow Step Completed",
  46004: "Workflow Step Failed",
  46005: "Workflow Completed",
  46006: "Workflow Failed",
  46007: "Workflow Cancelled",
  46010: "Workflow Approval Requested",
  46011: "Workflow Approval Granted",
  46012: "Workflow Approval Denied",
  46020: "Workflow Trigger",
  46030: "Approval Grant",
  46031: "Approval Deny",
  48001: "Audit Entry",
  48100: "Huddle Started",
  48101: "Huddle Joined",
  48102: "Huddle Left",
  48103: "Huddle Ended",
  48104: "Huddle Liveness",
  48106: "Huddle Guidelines",
};

export type ComputedColumn = NostrColumnSpec & {
  colIndex: number;
  x: number;
  w: number;
};

export type ComputedGroup = {
  id: ColumnGroupId;
  label: string;
  x: number;
  w: number;
  startCol: number;
  endCol: number;
};

/** A single punched Nostr event traveling continuously down the infinite card strip. */
export type StreamPunch = {
  uid: number;
  event: NostrEvent;
  colIndex: number;
  channelId?: string;
  replyToId?: string;
  /** Distinct Nostr event IDs explicitly referenced via e, q, or buzz:request tags. */
  refEventIds: string[];
  isAgent: boolean;
  hasOwner: boolean;
  /** Quiet author tag for hover specimen */
  authorLabel: string;
  /** Physically spaced horizontal position [0.08, 0.92] inside its single Nostr kind column */
  spread: number;
  /** Current vertical coordinate on the viewport (px), advancing smoothly downward */
  y: number;
  /** Computed horizontal center in px (updated each frame for hit-testing) */
  x: number;
  /** Punch slot height (px) for message kinds, scaled subtly by payload length */
  slotH: number;
  /** Timestamp (ms) when event occurred */
  tsMs: number;
  /** Age in seconds since punched at the top head */
  age: number;
  /** Short hex signature */
  sig: string;
  /** Content byte length */
  bytes: number;
};

export type ColumnTally = {
  total: number;
  humans: number;
  agents: number;
};

export type CardLayout = {
  w: number;
  h: number;
  compact: boolean;
  /** Top printed header / punch-head bar height */
  headH: number;
  /** Card outer bounds */
  cardX: number;
  cardW: number;
  /** Left/right tractor-feed sprocket rail widths */
  railW: number;
  /** Left printed timestamp margin */
  leftMarginW: number;
  /** Active punch matrix bounds */
  matrixX: number;
  matrixW: number;
  /** Computed 1-to-1 Nostr event-kind columns */
  columns: readonly ComputedColumn[];
  /** Computed super-groups spanning the columns */
  groups: readonly ComputedGroup[];
};

export type StreamPalette = {
  light: boolean;
  /** Matte printer platen underneath the continuous fanfold paper (shows through tractor-feed holes) */
  bed: string;
  /** Archival continuous fanfold telemetry paper stock */
  card: string;
  /** Subtle outer cut-paper edge highlight */
  cardEdge: string;
  /** Print-head / platen bar surface */
  headTop: string;
  headBottom: string;
  headBorder: string;
  /** Archival letterpress graphite / silver ink for printed rules, labels & trace curves */
  ink: string;
  inkRgb: string;
  /** Secondary printed ink for rules & captions */
  muted: string;
  hairline: string;
  hairlineStrong: string;
  /** Fanfold crease shadow & highlight */
  foldDark: string;
  foldLight: string;
  /** Subtle tactile shadow/rim tokens */
  bevelDark: string;
  bevelLight: string;
  /** Primary printed/plotted ink fill for event marks (carbon ribbon ink in light; silver-ivory thermal ink in dark) */
  hole: string;
  /** Physical tractor-feed sprocket hole fill (empty uses bedFill so the dark platen shines through) */
  sprocket: string;
};

export function readStreamPalette(el?: Element | null): StreamPalette {
  const light = isHostLightTheme(el);
  if (light) {
    return {
      light: true,
      bed: "#ffffff",
      card: "#e8e6dd",
      cardEdge: "#d2cfc3",
      headTop: "#e3e1d7",
      headBottom: "#e8e6dd",
      headBorder: "rgba(63, 66, 61, 0.42)",
      ink: "#3f423d",
      inkRgb: "63, 66, 61",
      muted: "rgba(63, 66, 61, 0.62)",
      hairline: "rgba(63, 66, 61, 0.14)",
      hairlineStrong: "rgba(63, 66, 61, 0.34)",
      foldDark: "rgba(42, 44, 40, 0.18)",
      foldLight: "rgba(255, 255, 255, 0.62)",
      bevelDark: "rgba(24, 24, 22, 0.22)",
      bevelLight: "rgba(255, 255, 255, 0.72)",
      hole: "#262729",
      sprocket: "",
    };
  }
  // Dark mode: desaturated archival charcoal telemetry paper over obsidian printer platen,
  // with crisp silver-ivory plotter ink marks and dark platen-through tractor-feed sprocket holes.
  return {
    light: false,
    bed: "#0d0d0e",
    card: "#1f2021",
    cardEdge: "#343537",
    headTop: "#191a1b",
    headBottom: "#1f2021",
    headBorder: "rgba(216, 213, 204, 0.36)",
    ink: "#d8d5cc",
    inkRgb: "216, 213, 204",
    muted: "rgba(216, 213, 204, 0.6)",
    hairline: "rgba(216, 213, 204, 0.13)",
    hairlineStrong: "rgba(216, 213, 204, 0.3)",
    foldDark: "rgba(216, 213, 204, 0.16)",
    foldLight: "rgba(0, 0, 0, 0.35)",
    bevelDark: "rgba(0, 0, 0, 0.55)",
    bevelLight: "rgba(216, 213, 204, 0.22)",
    hole: "#dddad0",
    sprocket: "",
  };
}

export function hash01(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 0xffffffff;
}

export function tagValue(event: NostrEvent, key: string): string | undefined {
  for (const t of event.tags ?? []) {
    if (t[0] === key && t[1]) return t[1];
  }
  return undefined;
}

const HEX64_RE = /^[0-9a-f]{64}$/i;

function isEventIdRef(value: string | undefined): value is string {
  if (!value) return false;
  return HEX64_RE.test(value) || (value.length >= 4 && !/\s/.test(value));
}

/**
 * Extract all distinct Nostr event IDs explicitly referenced by this event's protocol tags
 * (`e` reply/root/target, `q` quote, `buzz:request` causal trigger), excluding self-references.
 */
export function extractReferencedEventIds(event: NostrEvent): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of event.tags ?? []) {
    if (!t || t.length < 2) continue;
    const tag = t[0];
    if (tag !== "e" && tag !== "q" && tag !== "buzz:request") continue;
    const id = t[1];
    if (!isEventIdRef(id) || id === event.id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Resolve the primary parent message ID for ambient reply arcs (request > reply > root > first e). */
export function primaryReplyTargetId(event: NostrEvent): string | undefined {
  let requestId: string | undefined;
  let replyId: string | undefined;
  let rootId: string | undefined;
  let fallbackE: string | undefined;
  for (const t of event.tags ?? []) {
    if (!t || t.length < 2) continue;
    const id = t[1];
    if (!isEventIdRef(id) || id === event.id) continue;
    if (t[0] === "buzz:request" && !requestId) {
      requestId = id;
    } else if (t[0] === "e") {
      const marker = t[3];
      if (marker === "reply" && !replyId) replyId = id;
      else if (marker === "root" && !rootId) rootId = id;
      else if (!marker && !fallbackE) fallbackE = id;
    }
  }
  return requestId ?? replyId ?? rootId ?? fallbackE;
}

/**
 * Resolve an event's honest millisecond timestamp for vertical placement on the telemetry strip:
 * - Uses exact `created_at * 1000 + ms` when Buzz's `["ms", "<0..999>"]` tag is present.
 * - For Nostr events carrying integer-second `created_at` only (e.g. kind 20001/20002),
 *   places each event deterministically (`hash01(event.id)`) within its feasible emission window
 *   inside `[created_at * 1000, min(created_at * 1000 + 999, receivedMs)]` so events stay strictly
 *   inside their true `created_at` second without piling up on `.999` second boundaries or 60ms IPC batch rows.
 * - Guards against severely misconfigured future sender clocks (> 2s ahead of local wall clock).
 */
export function resolveStreamEventTimeMs(
  event: NostrEvent,
  receivedMs: number,
  wallMs = receivedMs,
): number {
  const MAX_FUTURE_SKEW_MS = 2000;
  let tsMs: number;
  // NIP-59 gift wraps (kind 1059) intentionally fuzz `created_at` (up to ±2 days) for metadata privacy.
  // When a live gift wrap arrives with a fuzzed timestamp, plot it at its true live arrival time.
  const isFuzzedGiftWrap =
    event.kind === 1059 &&
    typeof event.created_at === "number" &&
    Number.isFinite(event.created_at) &&
    Math.abs(receivedMs - event.created_at * 1000) > 60_000;
  if (
    !isFuzzedGiftWrap &&
    typeof event.created_at === "number" &&
    Number.isFinite(event.created_at) &&
    event.created_at > 0
  ) {
    const secStart = event.created_at * 1000;
    const secEnd = secStart + 999;
    const msTag = tagValue(event, "ms");
    const parsedMs = msTag !== undefined ? Number.parseInt(msTag, 10) : Number.NaN;
    if (Number.isFinite(parsedMs) && parsedMs >= 0 && parsedMs < 1000) {
      tsMs = secStart + parsedMs;
    } else {
      const jitter = hash01(event.id || `${event.pubkey}:${event.created_at}`);
      if (receivedMs <= secStart) {
        // Mildly ahead sender clock: stay inside its true created_at second without stacking onto .000
        tsMs = secStart <= wallMs + MAX_FUTURE_SKEW_MS ? secStart + jitter * 120 : wallMs;
      } else if (receivedMs <= secEnd) {
        // Arrived inside its own second: spread across the realistic relay+batching window up to receipt
        const lo = Math.max(secStart, receivedMs - 260);
        tsMs = lo + jitter * (receivedMs - lo);
      } else {
        // Crossed the second boundary in transit: spread across the tail emission window of its true second
        // instead of clamping every late-arriving event onto the single millisecond `secStart + 999`.
        const lo = Math.max(secStart, Math.min(receivedMs - 340, secEnd - 180));
        tsMs = lo + jitter * (secEnd - lo);
      }
    }
  } else {
    tsMs = receivedMs;
  }
  if (tsMs > wallMs + MAX_FUTURE_SKEW_MS) {
    tsMs = wallMs;
  }
  return tsMs;
}

/**
 * Compute an honest continuous horizontal position in `[0.08, 0.92]` inside a column.
 * Avoids discrete grid quantization (so narrow/transient widths can never collapse tracks into
 * evenly spaced vertical bars or a single center spine) while still nudging truly simultaneous
 * events (`±260ms`) apart by `pitchPx` so marks stay legible without overlapping.
 */
export function pickHonestColumnSpread(
  colIndex: number,
  colW: number,
  preferredHash: number,
  tsMs: number,
  punches: readonly StreamPunch[],
): number {
  const minSpread = 0.08;
  const maxSpread = 0.92;
  const usableSpan = maxSpread - minSpread;
  const clampedHash = Number.isFinite(preferredHash) ? Math.max(0, Math.min(1, preferredHash)) : 0.5;
  const home = minSpread + clampedHash * usableSpan;

  const pitchPx = colIndex === 7 ? 7 : colIndex === 6 ? 13 : 9;
  const effectiveColW = Math.max(24, colW);
  const minClearanceNorm = pitchPx / effectiveColW;
  if (minClearanceNorm >= usableSpan * 0.65) {
    return home;
  }

  const timeWindowMs = 260;
  const nearbySpreads: number[] = [];
  for (let i = punches.length - 1; i >= 0; i--) {
    const p = punches[i];
    if (p.colIndex !== colIndex) continue;
    if (Math.abs(p.tsMs - tsMs) <= timeWindowMs) {
      nearbySpreads.push(p.spread);
    }
  }
  if (nearbySpreads.length === 0) return home;

  const isClear = (candidate: number): boolean => {
    for (let i = 0; i < nearbySpreads.length; i++) {
      if (Math.abs(nearbySpreads[i] - candidate) < minClearanceNorm) return false;
    }
    return true;
  };

  if (isClear(home)) return home;

  const maxSteps = Math.ceil(usableSpan / minClearanceNorm) + 1;
  for (let step = 1; step <= maxSteps; step++) {
    const offset = step * minClearanceNorm;
    const right = home + offset;
    if (right <= maxSpread && isClear(right)) return right;
    const left = home - offset;
    if (left >= minSpread && isClear(left)) return left;
  }

  return home;
}

export function kindLabel(kind: number): string {
  const exact = BUZZ_KIND_NAMES[kind];
  if (exact) return `${exact} (kind ${kind})`;
  const col = NOSTR_COLUMNS[columnIndexForKind(kind)];
  if (col && col.id !== "kpriv") return `${col.name} (kind ${kind})`;
  return `Kind ${kind}`;
}

export function compactAuthorTag(name: string, pubkey: string): string {
  const clean = name.trim().replace(/^@+/, "");
  if (clean) return clean.length > 14 ? `${clean.slice(0, 13)}…` : clean;
  return pubkey.slice(0, 6);
}
