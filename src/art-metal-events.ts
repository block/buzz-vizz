// Shared full-aperture live relay event classifier for Buzz Vizz Metal WebGPU views.
// Accepts EVERY live event hitting the stream — open channels, private channels,
// encrypted DMs (NIP-59 kind:1059), ephemeral signals (20000-29999), agent turns &
// metrics, reactions, huddles, git/workflows, and relay sidecars — while keeping
// private channels and encrypted DMs strictly anonymous in HUD readouts.

import type { RelayObserver } from "./observer";
import type { NostrEvent } from "./relay-bridge";

export type MetalAperture = "all" | "active" | "private-agents";

export type SignalLane = "agent" | "private" | "message" | "typing" | "pulse";

export interface ClassifiedSignal {
  lane: SignalLane;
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

const AGENT_TELEMETRY_KINDS = new Set([
  20003, // agent presence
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

const MESSAGE_KINDS = new Set([
  1,
  9,
  1111,
  1617, 1618, 1619, 1621, 1630, 1631, 1632, 1633,
  24810, // huddle burst
  30023,
  30617, 30618, 30620, 30621,
  48001, 48100, 48101, 48102, 48103, 48104, 48106,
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
  signal: Pick<ClassifiedSignal, "lane" | "isPrivate" | "isAgent">,
  aperture: MetalAperture,
): boolean {
  if (aperture === "all") return true;
  if (aperture === "private-agents") {
    return signal.isPrivate || signal.isAgent;
  }
  // "active": everything except routine low-energy presence heartbeats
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
  const isAgent = Boolean(profile?.isAgent) || AGENT_TELEMETRY_KINDS.has(e.kind);
  const priv = isPrivateEvent(e, observer);

  let lane: SignalLane = "pulse";
  if (priv) {
    lane = "private";
  } else if (isAgent) {
    lane = "agent";
  } else if (MESSAGE_KINDS.has(e.kind)) {
    lane = "message";
  } else if (e.kind === 20002 || e.kind === 7) {
    lane = "typing";
  } else if (e.kind >= 20000 && e.kind < 30000) {
    lane = e.kind === 20001 ? "pulse" : "typing";
  } else {
    lane = "pulse";
  }

  // Deterministic anchor by channel (if open) or hashed pubkey/event so recurring activity
  // builds coherent spatial geography without leaking private channel identities.
  const anchorKey = priv
    ? `priv:${ch ?? e.pubkey ?? e.id ?? "dm"}`
    : (ch ?? e.pubkey ?? e.id ?? "relay");
  const u0 = hashUnit(`x:${anchorKey}`);
  const v0 = hashUnit(`y:${anchorKey}`);
  const jx = (jitterFn() - 0.5) * 0.14;
  const jy = (jitterFn() - 0.5) * 0.14;
  const seedX = Math.max(0.06, Math.min(0.94, 0.10 + u0 * 0.80 + jx));
  const seedY = Math.max(0.06, Math.min(0.94, 0.10 + v0 * 0.80 + jy));

  // Uniform Fibonacci-like 3D unit sphere direction from anchor + slight jitter
  const theta = (u0 + (jitterFn() - 0.5) * 0.08) * Math.PI * 2;
  const z = Math.max(-0.92, Math.min(0.92, (v0 * 2 - 1) * 0.86 + (jitterFn() - 0.5) * 0.16));
  const rXY = Math.sqrt(Math.max(0.001, 1 - z * z));
  const dirX = Math.cos(theta) * rXY;
  const dirY = z;
  const dirZ = Math.sin(theta) * rXY;

  // Color & physical energy by lane
  let r = 0.65;
  let g = 0.88;
  let b = 1.22;
  let energy = 0.34;

  if (lane === "private") {
    // Velvet amethyst-violet (or warm orchid-gold if an agent in a private channel)
    if (isAgent) {
      r = 1.18; g = 0.68; b = 1.28;
    } else {
      r = 0.88; g = 0.44; b = 1.44;
    }
    energy = e.kind === 1059 ? 0.92 : MESSAGE_KINDS.has(e.kind) ? 0.86 : e.kind === 20002 ? 0.62 : 0.48;
  } else if (lane === "agent") {
    // 24k burnished gold leaf
    r = 1.38; g = 0.94; b = 0.30;
    energy = MESSAGE_KINDS.has(e.kind) || e.kind === 44200 ? 0.94 : e.kind === 20002 ? 0.68 : 0.44;
  } else if (lane === "message") {
    // Luminous ivory-pearl
    r = 1.05; g = 1.04; b = 1.14;
    energy = e.kind === 24810 ? 0.96 : 0.88;
  } else if (lane === "typing") {
    // Crisp glacier-cyan
    r = 0.28; g = 0.94; b = 1.28;
    energy = e.kind === 7 ? 0.64 : 0.56;
  } else {
    // Cool titanium-silver ambient pulse
    r = 0.60; g = 0.84; b = 1.18;
    energy = e.kind === 20001 ? 0.24 : 0.38;
  }

  // Strictly privacy-preserving label for corner telemetry
  let label: string;
  if (priv) {
    if (e.kind === 1059) label = "Encrypted DM";
    else if (isAgent) label = "Private · Agent";
    else if (e.kind === 20002) label = "Private · Typing";
    else label = "Private signal";
  } else {
    const chName = ch ? observer.getChannelName(ch) : null;
    const kindWord =
      e.kind === 20002
        ? "Typing"
        : e.kind === 20001
          ? "Presence"
          : e.kind === 20003
            ? "Agent online"
            : e.kind === 7
              ? "Reaction"
              : e.kind === 24810
                ? "Huddle"
                : e.kind === 44200
                  ? "Agent turn"
                  : MESSAGE_KINDS.has(e.kind)
                    ? isAgent
                      ? "Agent post"
                      : "Message"
                    : `Kind ${e.kind}`;
    label = chName ? `${kindWord} · #${chName}` : kindWord;
  }

  return {
    lane,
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

/** Synthesize a tasteful multi-lane harmonic test burst for the "Pulse" button. */
export function makeSyntheticPulse(index: number): ClassifiedSignal {
  const lanes: SignalLane[] = ["agent", "message", "private", "typing", "agent", "private"];
  const lane = lanes[index % lanes.length];
  const golden = Math.PI * (3 - Math.sqrt(5));
  const y = 0.82 - ((index % 12) / 11) * 1.64;
  const rXY = Math.sqrt(Math.max(0.01, 1 - y * y));
  const th = golden * (index + 1) + performance.now() * 0.0007;
  const seedX = 0.18 + ((Math.cos(th) * 0.5 + 0.5) * 0.64);
  const seedY = 0.18 + ((Math.sin(th * 1.3) * 0.5 + 0.5) * 0.64);

  if (lane === "agent") {
    return {
      lane,
      r: 1.38, g: 0.94, b: 0.30,
      energy: 0.92,
      seedX, seedY,
      dirX: Math.cos(th) * rXY, dirY: y, dirZ: Math.sin(th) * rXY,
      isPrivate: false, isAgent: true, label: "Pulse · Agent",
    };
  }
  if (lane === "private") {
    return {
      lane,
      r: 0.88, g: 0.44, b: 1.44,
      energy: 0.88,
      seedX, seedY,
      dirX: Math.cos(th) * rXY, dirY: y, dirZ: Math.sin(th) * rXY,
      isPrivate: true, isAgent: false, label: "Pulse · Private",
    };
  }
  if (lane === "message") {
    return {
      lane,
      r: 1.05, g: 1.04, b: 1.14,
      energy: 0.86,
      seedX, seedY,
      dirX: Math.cos(th) * rXY, dirY: y, dirZ: Math.sin(th) * rXY,
      isPrivate: false, isAgent: false, label: "Pulse · Message",
    };
  }
  return {
    lane: "typing",
    r: 0.28, g: 0.94, b: 1.28,
    energy: 0.72,
    seedX, seedY,
    dirX: Math.cos(th) * rXY, dirY: y, dirZ: Math.sin(th) * rXY,
    isPrivate: false, isAgent: false, label: "Pulse · Ephemeral",
  };
}
