// Live tallies and rosters for the Presence vignette.
// Lifecycle-managed via startArtCounters() in apply(ctx)'s ctx.effect so nothing runs at module top level
// and everything cleans up on plugin reload/unload.
import {
  createBotClassifier,
  getRelayState,
  isAgentEvent,
  isFirehoseLive,
  ownerOf,
  peekProfile,
  queryEventsPaged,
  subscribeFirehoseState,
  subscribeLive,
  subscribeRelayState,
  tag,
  type NostrEvent,
} from "./relay-bridge";
import { getPrimaryTodayStore } from "./observer/today-store";

export const PRESENCE_KIND = 20001;
/** Redis keeps a presence for 180 s on the relay, so that is "here" too. */
export const PRESENCE_WINDOW_MS = 180_000;
/** How long a roster entry is kept, so a vignette can show a dot fading out after the window. */
export const ROSTER_MS = 300_000;

export type PresenceStatus = "online" | "away";
type Entry = { at: number; status: PresenceStatus; agent: boolean };
const presence = { total: 0, byKey: new Map<string, Entry>() };

/** An agent counts as here this long after its last event. */
export const AGENT_WINDOW_MS = 600_000;
const agents = new Map<string, { at: number; owner: string }>();
export type AgentActivity = { pubkey: string; owner: string };
const agentListeners = new Set<(a: AgentActivity) => void>();
export const subscribeAgents = (cb: (a: AgentActivity) => void) => {
  agentListeners.add(cb);
  requestCountersBackfill();
  return () => {
    agentListeners.delete(cb);
  };
};

/** A person counts as active this long after their last typing pulse, message or reaction. */
export const HUMAN_ACTIVE_MS = 300_000;
const ACTIVE_KINDS = new Set([9, 7, 1111, 20002]);
const humansActive = new Map<string, number>();
const humanListeners = new Set<(pubkey: string) => void>();
export const subscribeHumanActivity = (cb: (pubkey: string) => void) => {
  humanListeners.add(cb);
  requestCountersBackfill();
  return () => {
    humanListeners.delete(cb);
  };
};

const HEX64 = /^[0-9a-f]{64}$/;

function noteAgent(e: NostrEvent, at: number, live: boolean, isBotFn?: (pubkey: string) => boolean) {
  if (!isAgentEvent(e)) {
    if (!ACTIVE_KINDS.has(e.kind) || (humansActive.get(e.pubkey) ?? 0) >= at) return;
    if (agents.has(e.pubkey) || (isBotFn ? isBotFn(e.pubkey) : peekProfile(e.pubkey)?.bot)) return;
    humansActive.set(e.pubkey, at);
    if (live) humanListeners.forEach((l) => l(e.pubkey));
    return;
  }
  const owner = ownerOf(e);
  if (!owner || !HEX64.test(owner) || owner === e.pubkey) return;
  const cur = agents.get(e.pubkey);
  if (cur && cur.at >= at) return;
  agents.set(e.pubkey, { at, owner });
  if (live) agentListeners.forEach((l) => l({ pubkey: e.pubkey, owner }));
}

const ACTIVITY_POLL_MS = 30_000;
const BACKFILL_COOLDOWN_MS = 30_000;

let activeBackfillTrigger: ((windowMs?: number, maxEvents?: number, force?: boolean) => void) | null = null;
let lastBackfillAt = 0;
let lastBackfillViaFirehose = false;

function hasCountersDemand(): boolean {
  return (
    presenceListeners.size > 0 ||
    agentListeners.size > 0 ||
    humanListeners.size > 0 ||
    tapListeners.size > 0
  );
}

/**
 * Request an agent/human activity backfill on demand (used when Presence mounts).
 * Safe to call repeatedly: deduplicated single-flight with cooldown and automatic Firehose upgrade.
 */
export function requestCountersBackfill(windowMs = AGENT_WINDOW_MS, maxEvents = 5000): void {
  activeBackfillTrigger?.(windowMs, maxEvents, false);
}

async function backfillAgents(signal: AbortSignal, windowMs = AGENT_WINDOW_MS, maxEvents = 5000) {
  try {
    const nowMs = Date.now();
    const since = Math.floor((nowMs - windowMs) / 1000);
    const isBot = createBotClassifier();

    // Seed immediately from the shared TodayStore if already populated, avoiding duplicate
    // kind 9 & 1111 fetches when Pulse or Trace has already loaded Today.
    let skipChatKinds = false;
    const todaySnap = getPrimaryTodayStore()?.getSnapshot();
    if (todaySnap && todaySnap.events.size > 0) {
      for (const e of todaySnap.events.values()) {
        if (e.created_at >= since) noteAgent(e, e.created_at * 1000, true, isBot);
      }
      if (
        todaySnap.status === "ready" &&
        todaySnap.source === "firehose" &&
        todaySnap.dayStartSec <= since
      ) {
        skipChatKinds = true;
      }
    }

    const kinds = skipChatKinds ? [7, 40002] : [9, 7, 1111, 40002];
    const got = await queryEventsPaged(
      { kinds, since, limit: 500 },
      { maxEvents, timeoutMs: 30_000, signal },
    );
    if (signal.aborted) return;
    for (const e of got) noteAgent(e, e.created_at * 1000, true, isBot);
  } catch {
    // Offline or refused: agents then appear as they act.
  }
}

function statusOf(content: string): PresenceStatus | "offline" {
  let raw = content;
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as { status?: string };
      if (typeof parsed.status === "string") raw = parsed.status;
    } catch {
      // fall through
    }
  }
  const s = raw.trim().toLowerCase();
  if (s === "offline") return "offline";
  return s === "away" ? "away" : "online";
}

export type PresencePing = { pubkey: string; status: PresenceStatus | "offline"; agent: boolean };
const presenceListeners = new Set<(p: PresencePing) => void>();
export const subscribePresence = (cb: (p: PresencePing) => void) => {
  presenceListeners.add(cb);
  requestCountersBackfill();
  return () => {
    presenceListeners.delete(cb);
  };
};

/** One event Presence listens for, as it arrives live: for its telemetry and stream. */
export type PresenceTap = { kind: number; pubkey: string; agent: boolean; status?: string };
const TAP_KINDS = new Set([20001, 20002, 9, 1111, 7]);
const tapListeners = new Set<(t: PresenceTap) => void>();
export const subscribePresenceTap = (cb: (t: PresenceTap) => void) => {
  tapListeners.add(cb);
  requestCountersBackfill();
  return () => {
    tapListeners.delete(cb);
  };
};

let lastPurge = 0;

export function startArtCounters(): () => void {
  const controller = new AbortController();

  const stopLive = subscribeLive((batch) => {
    const now = Date.now();
    const isBot = batch.length > 1 ? createBotClassifier() : undefined;
    for (const e of batch) {
      noteAgent(e, now, true, isBot);
      if (tapListeners.size && TAP_KINDS.has(e.kind)) {
        const t: PresenceTap = {
          kind: e.kind,
          pubkey: e.pubkey,
          agent: isAgentEvent(e) || agents.has(e.pubkey),
          status: e.kind === PRESENCE_KIND ? statusOf(e.content) : undefined,
        };
        tapListeners.forEach((l) => l(t));
      }
      if (e.kind === PRESENCE_KIND) {
        const subject = tag(e, "p");
        const pk = subject && HEX64.test(subject) ? subject : e.pubkey;
        presence.total++;
        const status = statusOf(e.content);
        const agent =
          isAgentEvent(e) ||
          (isBot ? isBot(pk) : !!peekProfile(pk)?.bot) ||
          !!presence.byKey.get(pk)?.agent;
        if (status === "offline") presence.byKey.delete(pk);
        else presence.byKey.set(pk, { at: now, status, agent });
        presenceListeners.forEach((l) => l({ pubkey: pk, status, agent }));
      }
    }
    if (now - lastPurge > 30_000) {
      lastPurge = now;
      for (const [k, v] of presence.byKey) if (now - v.at > ROSTER_MS) presence.byKey.delete(k);
      for (const [k, v] of agents) if (now - v.at > AGENT_WINDOW_MS) agents.delete(k);
      for (const [k, at] of humansActive) if (now - at > HUMAN_ACTIVE_MS) humansActive.delete(k);
    }
  });

  let inFlightAbort: AbortController | null = null;
  let inFlightViaFirehose = false;

  const triggerBackfill = (windowMs = AGENT_WINDOW_MS, maxEvents = 5000, force = false) => {
    if (controller.signal.aborted || !hasCountersDemand()) return;
    const fh = isFirehoseLive();
    const live = fh || getRelayState().status === "live";
    if (!live) return;

    const now = Date.now();
    const upgradingToFirehose = fh && !lastBackfillViaFirehose;

    if (inFlightAbort) {
      // If an HTTP fallback backfill is in flight and Firehose just came live, upgrade to Firehose.
      if (fh && !inFlightViaFirehose) {
        inFlightAbort.abort();
        inFlightAbort = null;
      } else {
        return;
      }
    }

    if (!force && !upgradingToFirehose && now - lastBackfillAt < BACKFILL_COOLDOWN_MS) {
      return;
    }

    const reqAbort = new AbortController();
    inFlightAbort = reqAbort;
    inFlightViaFirehose = fh;
    lastBackfillAt = now;
    lastBackfillViaFirehose = fh;

    const onParentAbort = () => reqAbort.abort();
    controller.signal.addEventListener("abort", onParentAbort, { once: true });

    void backfillAgents(reqAbort.signal, windowMs, maxEvents).finally(() => {
      controller.signal.removeEventListener("abort", onParentAbort);
      if (inFlightAbort === reqAbort) {
        inFlightAbort = null;
      }
    });
  };

  activeBackfillTrigger = triggerBackfill;

  let wasLive = false;
  const onState = () => {
    const live = getRelayState().status === "live" || isFirehoseLive();
    if (live && !wasLive) triggerBackfill();
    wasLive = live;
  };
  const stopState = subscribeRelayState(onState);
  let wasFirehose = isFirehoseLive();
  const stopFirehoseState = subscribeFirehoseState(() => {
    const fh = isFirehoseLive();
    if (fh && !wasFirehose) triggerBackfill();
    wasFirehose = fh;
  });
  onState();

  // When Firehose isn't live and a Presence view is actively mounted, periodically poll recent
  // relay-wide activity so active humans and agents stay fresh.
  const activityTimer = setInterval(() => {
    if (
      hasCountersDemand() &&
      !isFirehoseLive() &&
      getRelayState().status === "live" &&
      (typeof document === "undefined" || !document.hidden)
    ) {
      triggerBackfill(120_000, 1500, true);
    }
  }, ACTIVITY_POLL_MS);

  return () => {
    if (activeBackfillTrigger === triggerBackfill) activeBackfillTrigger = null;
    inFlightAbort?.abort();
    inFlightAbort = null;
    controller.abort();
    clearInterval(activityTimer);
    stopFirehoseState();
    stopLive();
    stopState();
  };
}

export function presenceRoster(now = Date.now()) {
  const out: { pubkey: string; ageMs: number; status: PresenceStatus; agent: boolean }[] = [];
  const isBot = presence.byKey.size > 0 ? createBotClassifier() : null;
  for (const [pubkey, v] of presence.byKey) {
    const ageMs = now - v.at;
    if (ageMs <= ROSTER_MS) out.push({ pubkey, ageMs, status: v.status, agent: v.agent || Boolean(isBot?.(pubkey)) });
  }
  return out.sort((a, b) => a.ageMs - b.ageMs);
}

export function isKnownAgent(pubkey: string): boolean {
  return agents.has(pubkey);
}

export function agentRoster(now = Date.now()) {
  const out: { pubkey: string; owner: string; ageMs: number }[] = [];
  for (const [pubkey, v] of agents) {
    if (now - v.at <= AGENT_WINDOW_MS) out.push({ pubkey, owner: v.owner, ageMs: Math.max(0, now - v.at) });
  }
  return out.sort((a, b) => a.ageMs - b.ageMs);
}

export function humanActiveRoster(now = Date.now()) {
  const out: { pubkey: string; ageMs: number }[] = [];
  for (const [pubkey, at] of humansActive) {
    if (now - at <= HUMAN_ACTIVE_MS) out.push({ pubkey, ageMs: Math.max(0, now - at) });
  }
  return out;
}

export function resetArtCounters(): void {
  presence.total = 0;
  presence.byKey.clear();
  agents.clear();
  humansActive.clear();
  lastBackfillAt = 0;
  lastBackfillViaFirehose = false;
}
