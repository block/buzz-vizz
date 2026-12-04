// Shared full-aperture live relay event classifier for Buzz Vizz Metal WebGPU views.
// Accepts EVERY live event hitting the stream — open channels, private channels,
// encrypted DMs (NIP-59 kind:1059), Messages (9), Artifacts (45010), Reactions (7),
// User Status (30315), Typing (20002), Presence (20001), and Agent turns (44200) —
// while separating high-signal Hero events from high-frequency ambient heartbeats
// (98% Presence/Typing) so rare high-meaning events are never drowned out, and keeping
// private channels & encrypted DMs strictly anonymous in HUD readouts.

import type { RelayObserver } from "./observer";
import type { NostrEvent } from "./relay-bridge";

export type MetalAperture = "all" | "active" | "private-agents";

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
  /** Safe, privacy-preserving short label for the corner telemetry ticker. */
  label: string;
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
  1617, 1618, 1619, 1621, 1630, 1631, 1632, 1633, // git patches / issues / PRs
  30023,                                           // long-form note / doc
  30617, 30618, 30620, 30621,                      // repo / canvas / shared artifacts
  45001, 45002, 45003, 45010, 45011,               // Buzz artifacts & canvases
  48001, 48100, 48101, 48102, 48103, 48104, 48106, // structured channel artifacts
]);

const MESSAGE_KINDS = new Set([
  1,
  9,
  1111,
  24810, // huddle burst
]);

const STATUS_KINDS = new Set([
  30315, // NIP-38 user status
  30382, // status / badge
]);

const AGENT_TELEMETRY_KINDS = new Set([
  24200, // observer frame
  30174, // agent engram
  30175,
  30176,
  30177,
  30178,
  30180,
  44200, // turn metrics
  46001, 46002, 46003, 46004, 46005, 46006, 46007, 46010, 46011, 46012, // jobs/workflows
]);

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

export function passesMetalAperture(
  signal: Pick<ClassifiedSignal, "lane" | "priority" | "isPrivate" | "isAgent">,
  aperture: MetalAperture,
): boolean {
  if (aperture === "all") return true;
  if (aperture === "private-agents") {
    return signal.isPrivate || signal.isAgent;
  }
  // "active" (Signals): show high-signal events (Messages, Artifacts, Reactions, Status, Private/DMs, Agent turns)
  // and typing, while hiding routine presence heartbeats.
  return signal.lane !== "pulse";
}

/**
 * Map any live Nostr event on the relay firehose to a normalized GPU signal.
 * Private channels & encrypted DMs are anonymized in `label` while preserving
 * full physical visual presence on the Metal canvas.
 */
export function classifyLiveSignal(
  e: NostrEvent,
  observer: RelayObserver,
  jitterFn: () => number = Math.random,
): ClassifiedSignal {
  const ch = extractChannelId(e);
  const profile = e.pubkey ? observer.getProfileSummary(e.pubkey) : undefined;
  const isAgent =
    Boolean(profile?.isAgent) || e.kind === 20003 || AGENT_TELEMETRY_KINDS.has(e.kind);
  const priv = isPrivateEvent(e, observer);

  let lane: SignalLane = "pulse";
  let priority: SignalPriority = "ambient";

  if (priv) {
    lane = "private";
    priority = e.kind === 20001 || e.kind === 20003 ? "ambient" : "hero";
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

  // Strictly privacy-preserving label for corner telemetry
  let label: string;
  if (priv) {
    if (e.kind === 1059) label = "Encrypted DM";
    else if (isAgent) label = "Private · Agent";
    else if (MESSAGE_KINDS.has(e.kind)) label = "Private · Message";
    else if (ARTIFACT_KINDS.has(e.kind)) label = "Private · Artifact";
    else if (e.kind === 20002) label = "Private · Typing";
    else label = "Private signal";
  } else {
    const chName = ch ? observer.getChannelName(ch) : null;
    const kindWord =
      lane === "message"
        ? e.kind === 24810
          ? "Huddle"
          : isAgent
            ? "Agent message"
            : "Message"
        : lane === "artifact"
          ? isAgent
            ? "Agent artifact"
            : "Artifact"
          : lane === "reaction"
            ? "Reaction"
            : lane === "status"
              ? "User status"
              : lane === "agent"
                ? e.kind === 44200
                  ? "Agent turn"
                  : "Agent signal"
                : e.kind === 20002
                  ? "Typing"
                  : e.kind === 20001
                    ? "Presence"
                    : e.kind === 20003
                      ? "Agent online"
                      : `Kind ${e.kind}`;
    label = chName ? `${kindWord} · #${chName}` : kindWord;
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
  };
}

/** Synthesize a multi-lane showcase burst covering all hero event families for the "Pulse" button. */
export function makeSyntheticPulse(index: number): ClassifiedSignal {
  const lanes: SignalLane[] = [
    "message",
    "artifact",
    "reaction",
    "status",
    "agent",
    "private",
    "message",
    "artifact",
  ];
  const lane = lanes[index % lanes.length];
  const golden = Math.PI * (3 - Math.sqrt(5));
  const y = 0.80 - ((index % 12) / 11) * 1.60;
  const rXY = Math.sqrt(Math.max(0.01, 1 - y * y));
  const th = golden * (index + 1) + performance.now() * 0.0007;
  const seedX = 0.16 + (Math.cos(th) * 0.5 + 0.5) * 0.68;
  const seedY = 0.16 + (Math.sin(th * 1.3) * 0.5 + 0.5) * 0.68;
  const dir = { dirX: Math.cos(th) * rXY, dirY: y, dirZ: Math.sin(th) * rXY };

  if (lane === "message") {
    return {
      lane,
      priority: "hero",
      kind: 9,
      r: 1.24, g: 1.28, b: 1.40,
      energy: 0.98,
      seedX, seedY, ...dir,
      isPrivate: false, isAgent: false, label: "Pulse · Message",
    };
  }
  if (lane === "artifact") {
    return {
      lane,
      priority: "hero",
      kind: 45010,
      r: 0.24, g: 0.92, b: 1.72,
      energy: 0.95,
      seedX, seedY, ...dir,
      isPrivate: false, isAgent: false, label: "Pulse · Artifact",
    };
  }
  if (lane === "reaction") {
    return {
      lane,
      priority: "hero",
      kind: 7,
      r: 1.65, g: 0.82, b: 0.18,
      energy: 0.88,
      seedX, seedY, ...dir,
      isPrivate: false, isAgent: false, label: "Pulse · Reaction",
    };
  }
  if (lane === "status") {
    return {
      lane,
      priority: "hero",
      kind: 30315,
      r: 1.48, g: 1.12, b: 0.42,
      energy: 0.90,
      seedX, seedY, ...dir,
      isPrivate: false, isAgent: false, label: "Pulse · User status",
    };
  }
  if (lane === "agent") {
    return {
      lane,
      priority: "hero",
      kind: 44200,
      r: 1.45, g: 0.96, b: 0.26,
      energy: 0.95,
      seedX, seedY, ...dir,
      isPrivate: false, isAgent: true, label: "Pulse · Agent turn",
    };
  }
  return {
    lane: "private",
    priority: "hero",
    kind: 1059,
    r: 0.72, g: 0.48, b: 1.62,
    energy: 0.94,
    seedX, seedY, ...dir,
    isPrivate: true, isAgent: false, label: "Pulse · Encrypted DM",
  };
}
