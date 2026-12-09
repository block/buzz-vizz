// The Typing vignette: kind 20002 (ephemeral, never stored) as a Bayer-dithered
// field of discs (humans on the left, agents on the right) with optional
// synthesized mechanical/felted keyboard sound.
import type { ReactNode } from "react";
import { React } from "./react";
import { ArtAudio, planOffsets, TypingSynth } from "./art-audio";
import { NostrCard } from "./art-nostr";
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
  const [stats, setStats] = React.useState<TypingStats>(EMPTY);
  const [ms, setMs] = React.useState(0);
  const [soundOn, setSoundOn] = React.useState(false);
  const [volume, setVolume] = React.useState(0.6);

  React.useEffect(() => {
    const el = wrap.current!;
    const cv = canvas.current!;
    const audio = new ArtAudio();
    audioRef.current = audio;
    setSoundOn(!audio.muted);
    setVolume(audio.volume);
    const unsubAudio = audio.subscribe(() => {
      setSoundOn(!audio.muted);
      setVolume(audio.volume);
    });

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

    const unsubLive = subscribeLive((batch) => {
      if (document.hidden) return;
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
    let visible = !document.hidden;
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
      if (visible) start();
      else stop();
    });
    start();

    const poll = window.setInterval(() => {
      if (visible) {
        setStats(scene.stats(performance.now()));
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
      unsubAudio();
      if (fitRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(fitRaf);
      ro?.disconnect();
      motion?.removeEventListener?.("change", onMotion);
      audio.dispose();
      if (audioRef.current === audio) audioRef.current = null;
    };
  }, []);

  React.useEffect(() => {
    if (!onControls) return;
    onControls(
      <div className="bv-typing-ctls">
        <button
          type="button"
          className={`bv-sound-btn${soundOn ? " on" : ""}`}
          aria-pressed={soundOn}
          aria-label={soundOn ? "Mute typing sound" : "Unmute typing sound"}
          onClick={() => audioRef.current?.toggle()}
          title={soundOn ? "Mute typing sound" : "Unmute typing sound"}
        >
          {soundOn ? (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M11 5 6 9H2v6h4l5 4V5Z" />
              <line x1="22" y1="2" x2="2" y2="22" />
            </svg>
          )}
          <span aria-hidden>{soundOn ? "Sound on" : "Sound off"}</span>
        </button>
        {soundOn && (
          <label className="bv-sound-vol" title="Keyboard synth volume">
            <span className="bv-sr-only">Volume</span>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={volume}
              aria-label="Sound volume"
              onChange={(e) => audioRef.current?.setVolume(Number(e.target.value))}
            />
          </label>
        )}
      </div>,
    );
    return () => onControls(null);
  }, [onControls, soundOn, volume]);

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
