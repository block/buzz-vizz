// The Typing vignette: kind 20002 (ephemeral, never stored) as a Bayer-dithered
// field of discs (humans on the left, agents on the right) with synthesized
// mechanical/felted keyboard sound controlled via the unified bottom-right
// StageMuteControl (and M shortcut).
import type { ReactNode } from "react";
import { React } from "./react";
import { ArtAudio, planOffsets, TypingSynth } from "./art-audio";
import { StageMuteControl } from "./art-audio-control";
import { NostrCard } from "./art-nostr";
import { registerActiveCaptureBridge } from "./art-recorder";
import { TypingScene, type TypingStats } from "./art-typing-scene";
import { subscribeHostTheme } from "./host-theme";
import { observeElementVisibility } from "./visibility";
import {
  channelOf,
  getTypingSnapshot,
  isAgentEvent,
  peekProfile,
  subscribeLive,
  subscribeTyping,
  type NostrEvent,
} from "./relay-bridge";

const TYPING_KIND = 20002;
const BATCH_MS = 120;
const MAX_PER_BATCH = 80;
const EMPTY: TypingStats = { perSec: 0, channels: 0, humans: 0, agents: 0 };

export function TypingVignette({ onControls }: { onControls?: (controls: ReactNode) => void }) {
  const wrap = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const audioRef = React.useRef<ArtAudio | null>(null);
  const statsRef = React.useRef<TypingStats>(EMPTY);
  const [audioEngine, setAudioEngine] = React.useState<ArtAudio | null>(null);
  const [stats, setStats] = React.useState<TypingStats>(EMPTY);
  const [ms, setMs] = React.useState(0);

  React.useEffect(() => {
    const el = wrap.current!;
    const cv = canvas.current!;
    const audio = new ArtAudio();
    audioRef.current = audio;
    setAudioEngine(audio);
    audio.autoStart();

    const scene = new TypingScene(cv);
    const synth = new TypingSynth(audio);
    scene.onSend = (channel, agent) => synth.send({ channel, kind: agent ? "agent" : "human" });

    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const onMotion = () => scene.setReducedMotion(Boolean(motion?.matches));
    onMotion();
    motion?.addEventListener?.("change", onMotion);

    const fit = () => {
      const r = el.getBoundingClientRect();
      scene.resize(Math.max(1, r.width), Math.max(1, r.height), Math.min(window.devicePixelRatio || 1, 2));
    };
    fit();
    let fitRaf = 0;
    const scheduleFit = () => {
      if (typeof requestAnimationFrame !== "function") {
        fit();
        return;
      }
      if (fitRaf) return;
      fitRaf = requestAnimationFrame(() => {
        fitRaf = 0;
        fit();
      });
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleFit) : null;
    ro?.observe(el);

    // Agents sign typing with an `auth` tag; the rest are told apart by profile.
    // Once seen as an agent, always one.
    const agents = new Set<string>();
    const isAgent = (e: NostrEvent) => {
      if (agents.has(e.pubkey)) return true;
      const a = isAgentEvent(e) || !!peekProfile(e.pubkey)?.bot;
      if (a) agents.add(e.pubkey);
      return a;
    };

    // Track last live kind-20002 strike per pubkey so the Buzz typing-store fallback
    // never double-fires when the full relay firehose is already delivering events.
    const liveSeenAt = new Map<string, number>();

    let visible = !document.hidden;
    const unsubLive = subscribeLive((batch) => {
      if (!visible) return;
      const typing = batch.filter((e) => e.kind === TYPING_KIND).slice(0, MAX_PER_BATCH);
      if (!typing.length) return;
      const cutoff = Date.now() / 1000 - 4;
      const fresh = typing.filter((e) => e.created_at >= cutoff);
      if (!fresh.length) return;
      const now = performance.now();
      const offs = planOffsets(fresh.length, BATCH_MS);
      fresh.forEach((e, i) => {
        const channel = channelOf(e) ?? "?";
        const agent = isAgent(e);
        liveSeenAt.set(e.pubkey, now);
        scene.schedule({ channel, pubkey: e.pubkey, agent }, now, offs[i]);
        synth.strike({ channel, kind: agent ? "agent" : "human" }, offs[i]);
      });
    });

    // Fallback for unpaired mode: mirror Buzz's built-in typing snapshot for joined channels.
    const offTheme = subscribeHostTheme(() => scene.refreshTheme(), cv);
    const feedSnapshot = () => {
      if (!visible) return;
      const entries = getTypingSnapshot();
      if (!entries.length) return;
      const now = performance.now();
      const fresh = entries.filter((entry) => now - (liveSeenAt.get(entry.pubkey) ?? -Infinity) > 2200);
      if (!fresh.length) return;
      const offs = planOffsets(fresh.length, BATCH_MS);
      fresh.forEach((entry, i) => {
        const agent = agents.has(entry.pubkey) || !!peekProfile(entry.pubkey)?.bot;
        if (agent) agents.add(entry.pubkey);
        scene.schedule({ channel: entry.channelId || "?", pubkey: entry.pubkey, agent }, now, offs[i]);
        synth.strike({ channel: entry.channelId || "?", kind: agent ? "agent" : "human" }, offs[i]);
      });
    };
    const unsubTyping = subscribeTyping(feedSnapshot);
    feedSnapshot();
    const typingPulse = window.setInterval(feedSnapshot, 2600);

    let raf = 0;
    const loop = (t: number) => {
      if (!visible) {
        raf = 0;
        return;
      }
      scene.frame(t);
      raf = requestAnimationFrame(loop);
    };
    const start = () => {
      if (!raf && visible) raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const offVis = observeElementVisibility(wrap.current ?? el, (nextVisible) => {
      visible = nextVisible;
      audio.setSurfaceHidden(!nextVisible);
      if (visible) start();
      else stop();
    });
    start();

    const poll = window.setInterval(() => {
      if (visible) {
        const nextStats = scene.stats(performance.now());
        statsRef.current = nextStats;
        setStats(nextStats);
        setMs(scene.frameMs);
      }
    }, 500);

    return () => {
      stop();
      offVis();
      offTheme();
      window.clearInterval(poll);
      window.clearInterval(typingPulse);
      unsubLive();
      unsubTyping();
      if (fitRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(fitRaf);
      ro?.disconnect();
      motion?.removeEventListener?.("change", onMotion);
      audio.dispose();
      if (audioRef.current === audio) audioRef.current = null;
      setAudioEngine((cur) => (cur === audio ? null : cur));
    };
  }, []);

  // Register Typing's live audio stream for 16:9 video export when unmuted.
  React.useEffect(() => {
    return registerActiveCaptureBridge("typing", {
      getAudioStream: () => audioRef.current?.getMediaStream() ?? null,
      getLiveTelemetry: () => {
        const rate = statsRef.current.perSec;
        if (rate <= 0) return null;
        return `${rate.toFixed(1)} typing/s`;
      },
    });
  }, []);

  // No top subbar clutter: audio mute/unmute lives in the unified bottom-right stage control.
  React.useEffect(() => {
    onControls?.(null);
    return () => onControls?.(null);
  }, [onControls]);

  const total = stats.humans + stats.agents;
  return (
    <div className="art-stage art-typing" ref={wrap}>
      <canvas ref={canvas} className="art-canvas" aria-label="Typing across the relay, as a field of keys" role="img" />
      <div className="art-readout" aria-live="off">
        <span className="art-rate">
          <strong>{stats.perSec.toFixed(1)}</strong> typing/s
        </span>
        <span>
          <strong>{stats.channels}</strong> channels
        </span>
        <span className="art-dot art-dot-human" title="People typing in the last few seconds">
          <strong>{stats.humans}</strong> human
        </span>
        <span className="art-dot art-dot-agent" title="Agents typing in the last few seconds">
          <strong>{stats.agents}</strong> agent
        </span>
        {location.hash.includes("perf") && <span title="Build, dither and draw, per frame">{ms.toFixed(2)} ms/frame</span>}
        {total === 0 && <span className="muted">listening…</span>}
      </div>
      <StageMuteControl audio={audioEngine} scopeRef={wrap} />
      <NostrCard
        title="kind 20002 · typing"
        tag="kind 20002 · typing · ephemeral"
        kinds={[{ kind: 20002, name: "Typing", note: "tags h (channel), e (thread)" }]}
      >
        Ephemeral (20000–29999): the relay forwards it to whoever is subscribed right now and never stores it. Each is signed by the typer; Buzz sends one every ~3 s while someone types or an agent works.
      </NostrCard>
    </div>
  );
}
