// The Presence vignette: kind 20001 (heartbeat) + activity (20002, 9, 1111, 7) on a 3D disc
// with soft channel neighborhoods and active agents tethered to their owners.
import type { CSSProperties, ReactNode } from "react";
import { React } from "./react";
import { NostrCard } from "./art-nostr";
import {
  agentRoster,
  humanActiveRoster,
  presenceRoster,
  subscribeAgents,
  subscribeHumanActivity,
  subscribePresence,
} from "./art-counters";
import { followNeighborhoods, knownNeighborhoodPeople, neighborhoodsReady, regroupNeighborhoods } from "./art-neighborhoods";
import { PresenceScene, type HoverInfo, type PresenceStats } from "./art-presence-scene";
import { PresenceTelemetry } from "./art-presence-telemetry";
import { artPref } from "./art-audio";
import { subscribeHostTheme } from "./host-theme";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import {
  getLastFirehosePresenceAt,
  getLastQueryError,
  isFirehoseLive,
  knownProfileKeys,
  pollPresenceForAuthors,
  useRelayState,
} from "./relay-bridge";
import { observeElementVisibility } from "./visibility";

const PRESENCE_EMPTY: PresenceStats = { online: 0, away: 0, active: 0, humans: 0, agents: 0, busy: 0 };
const PRESENCE_POLL_MS = 45_000;
const FIREHOSE_PRESENCE_FRESH_MS = 90_000;
const perf = () => location.hash.includes("perf");

export function PresenceVignette({
  onControls,
  publicMode = false,
}: {
  onControls?: (node: ReactNode) => void;
  publicMode?: boolean;
}) {
  const stage = React.useRef<HTMLDivElement>(null);
  const body = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const sceneRef = React.useRef<PresenceScene | null>(null);
  const visibleRef = React.useRef(typeof document === "undefined" ? true : !document.hidden);
  const [stats, setStats] = React.useState<PresenceStats>(PRESENCE_EMPTY);
  const [ms, setMs] = React.useState(0);

  const relayState = useRelayState();
  const myKey = /pme=([0-9a-f]{64})/.exec(location.hash)?.[1] ?? relayState.pubkey ?? null;
  const [findMe, setFindMe] = React.useState(() => artPref.get("presence-me", "0") === "1");
  const effectiveFindMe = findMe && !publicMode;
  React.useEffect(() => {
    sceneRef.current?.setMe(effectiveFindMe && myKey ? [myKey] : []);
  }, [effectiveFindMe, myKey]);

  const [hover, setHover] = React.useState<HoverInfo | null>(null);
  const [grouped, setGrouped] = React.useState(false);
  const [seq, setSeq] = React.useState(false);
  const [caption, setCaption] = React.useState<ReturnType<PresenceScene["seqCaption"]>>(null);

  React.useEffect(() => {
    const sameHover = (a: HoverInfo | null, b: HoverInfo | null) =>
      a === b ||
      (a !== null &&
        b !== null &&
        a.label === b.label &&
        a.loose === b.loose &&
        a.here === b.here &&
        a.active === b.active &&
        a.online === b.online &&
        a.away === b.away &&
        a.agents === b.agents &&
        a.busy === b.busy &&
        a.channels === b.channels &&
        Math.abs(a.x - b.x) < 1 &&
        Math.abs(a.y - b.y) < 1);
    const t = setInterval(() => {
      if (!visibleRef.current) return;
      const sc = sceneRef.current;
      if (!sc) return;
      const h = sc.hoverInfo(performance.now());
      setHover((cur) => (sameHover(cur, h) ? cur : h));
      const nextSeq = !!sc.sequencing;
      setSeq((cur) => (cur === nextSeq ? cur : nextSeq));
      const nextGrouped = sc.isGrouped;
      setGrouped((cur) => (cur === nextGrouped ? cur : nextGrouped));
      const cap = sc.seqCaption();
      setCaption((cur) => (cur?.card === cap?.card && cur?.clusters === cap?.clusters ? cur : cap));
    }, 150);
    return () => clearInterval(t);
  }, []);

  const title = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!caption?.card) return;
    let raf = 0;
    const tick = () => {
      if (visibleRef.current) {
        const at = sceneRef.current?.titleAt;
        const el = title.current;
        if (at && el) el.style.transform = `translate(${at.x.toFixed(1)}px, ${((72 + at.y) / 2).toFixed(1)}px) translate(-50%, -50%)`;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [caption?.card]);

  const applyGrouping = React.useCallback((next: boolean) => {
    const sc = sceneRef.current;
    if (sc) {
      if (next && neighborhoodsReady()) regroupNeighborhoods(sc.humanKeys());
      sc.setGrouped(next);
      setSeq(sc.sequencing);
    }
    setGrouped(next);
  }, []);

  const playSeq = React.useCallback(() => {
    const sc = sceneRef.current;
    if (!sc) return;
    if (!sc.sequencing && neighborhoodsReady()) regroupNeighborhoods(sc.humanKeys());
    const running = sc.playSequence();
    setSeq(running);
    setGrouped(sc.isGrouped);
  }, []);

  const flipMe = React.useCallback(() => {
    if (publicMode) return;
    setFindMe((v) => {
      artPref.set("presence-me", v ? "0" : "1");
      return !v;
    });
  }, [publicMode]);

  // Push contextual controls up to the Buzz Vizz top bar.
  React.useEffect(() => {
    if (!onControls) return;
    onControls(
      <>
        <div className="bv-trace-seg" role="group" aria-label="Presence grouping">
          <button
            type="button"
            className={`bv-trace-seg-btn${!grouped ? " on" : ""}`}
            aria-pressed={!grouped}
            onClick={() => applyGrouping(false)}
            title="Natural ungrouped distribution across the disc (G)"
          >
            Ungrouped
          </button>
          <button
            type="button"
            className={`bv-trace-seg-btn${grouped ? " on" : ""}`}
            aria-pressed={grouped}
            onClick={() => applyGrouping(true)}
            title="Animate people into channel neighborhoods (G)"
          >
            Group by channel
          </button>
        </div>
        <span className="bv-bar-sep" aria-hidden />
        <button
          type="button"
          className={`bv-btn${effectiveFindMe ? " on" : ""}`}
          aria-pressed={effectiveFindMe}
          disabled={!myKey || publicMode}
          onClick={flipMe}
          title={publicMode ? "Hidden in Public data mode" : "Mark your own dot in blue (M)"}
        >
          Find me
        </button>
        <button
          type="button"
          className={`bv-btn${seq ? " on" : ""}`}
          aria-pressed={seq}
          onClick={playSeq}
          title="Zoom tour through channel groups (P). Drag, scroll or press P again to stop."
        >
          {seq ? "Stop" : "Play sequence"}
        </button>
      </>,
    );
  }, [onControls, grouped, applyGrouping, effectiveFindMe, myKey, publicMode, seq, flipMe, playSeq]);

  React.useEffect(() => {
    return () => onControls?.(null);
  }, [onControls]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isEventInPluginScope(e, stage.current)) return;
      const key = e.key.toLowerCase();
      if ((key !== "b" && key !== "g" && key !== "m" && key !== "p") || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;
      if (key === "b") sceneRef.current?.toggleDof();
      else if (key === "g") applyGrouping(!sceneRef.current?.isGrouped);
      else if (key === "p") playSeq();
      else flipMe();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [applyGrouping, playSeq, flipMe]);

  React.useEffect(() => {
    const el = body.current!;
    const cv = canvas.current!;
    const scene = new PresenceScene(cv);
    sceneRef.current = scene;
    if (!publicMode && artPref.get("presence-me", "0") === "1" && myKey) scene.setMe([myKey]);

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
    if (stage.current) ro?.observe(stage.current);

    const now = performance.now();
    scene.seed(presenceRoster(), now);
    scene.seedAgents(agentRoster(), now);
    scene.seedActive(humanActiveRoster(), now);

    const pollController = new AbortController();
    let regroupedAfterPoll = false;
    let pollInFlight = false;
    let pollQueued = false;
    const runPresencePoll = () => {
      if (pollController.signal.aborted) return;
      if (pollInFlight) {
        pollQueued = true;
        return;
      }
      const authors = new Set<string>(knownNeighborhoodPeople());
      for (const pk of knownProfileKeys()) authors.add(pk);
      if (myKey) authors.add(myKey);
      for (const h of humanActiveRoster()) authors.add(h.pubkey);
      for (const a of agentRoster()) authors.add(a.owner);
      if (!authors.size) return;
      pollInFlight = true;
      void pollPresenceForAuthors([...authors], pollController.signal)
        .then((count) => {
          if (pollController.signal.aborted) return;
          if (!regroupedAfterPoll && count > 0 && neighborhoodsReady()) {
            regroupedAfterPoll = true;
            if (regroupNeighborhoods(scene.humanKeys())) scene.regroup();
          }
        })
        .finally(() => {
          pollInFlight = false;
          if (pollQueued && !pollController.signal.aborted) {
            pollQueued = false;
            runPresencePoll();
          }
        });
    };

    const offP = subscribePresence((p) => scene.ping(p.pubkey, p.status, performance.now()));
    const offA = subscribeAgents((a) => scene.agentSeen(a.pubkey, a.owner, performance.now()));
    const offH = subscribeHumanActivity((pk) => scene.humanActive(pk, performance.now()));
    const offN = followNeighborhoods(
      () => scene.humanKeys(),
      () => {
        scene.regroup();
        runPresencePoll();
      },
    );
    if (neighborhoodsReady()) {
      scene.regroup();
      runPresencePoll();
    } else {
      runPresencePoll();
    }
    const presenceTimer = setInterval(() => {
      if (!visibleRef.current) return;
      // Skip redundant batched HTTP presence sweeps when Firehose is live and actively delivering kind:20001.
      if (isFirehoseLive() && Date.now() - getLastFirehosePresenceAt() < FIREHOSE_PRESENCE_FRESH_MS) return;
      runPresencePoll();
    }, PRESENCE_POLL_MS);

    const offTheme = subscribeHostTheme(() => scene.refreshTheme(), cv);
    let raf = 0;
    const loop = (t: number) => {
      if (!visibleRef.current) {
        raf = 0;
        return;
      }
      scene.frame(t);
      raf = requestAnimationFrame(loop);
    };
    const start = () => {
      scene.setActive(true);
      if (!raf && visibleRef.current) raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      scene.setActive(false);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const offVis = observeElementVisibility(stage.current ?? el, (nextVisible) => {
      visibleRef.current = nextVisible;
      if (nextVisible) start();
      else stop();
    });
    visibleRef.current = typeof document === "undefined" ? true : !document.hidden;
    if (visibleRef.current) start();

    const tick = () => {
      if (!visibleRef.current) return;
      setStats(scene.stats(performance.now()));
      setMs(scene.frameMs);
    };
    tick();
    const poll = setInterval(tick, 500);

    return () => {
      pollController.abort();
      clearInterval(presenceTimer);
      stop();
      offVis();
      offTheme();
      clearInterval(poll);
      offN();
      offP();
      offA();
      offH();
      if (fitRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(fitRaf);
      ro?.disconnect();
      motion?.removeEventListener?.("change", onMotion);
      sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const here = stats.online + stats.away;
  return (
    <div className="art-stage art-typing art-live" ref={stage}>
      <div className="art-live-body" ref={body}>
        <canvas
          ref={canvas}
          className="art-canvas"
          aria-label="Everyone who has pinged, as a disc of dots that pulse on each heartbeat, with active agents on a layer above, tethered to their owners. Drag to tilt."
          role="img"
        />
        {here === 0 && (
          <div className="art-live-await">
            <span>listening for heartbeats</span>
            {getLastQueryError() && <small>{getLastQueryError()}</small>}
          </div>
        )}
        {hover && (() => {
          const bw = body.current?.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 800);
          const bh = body.current?.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 600);
          const estW = 290;
          const estH = hover.loose ? 78 : 98;
          const pad = 12;
          const left = hover.x + 16 + estW > bw - pad ? Math.max(pad, hover.x - estW - 12) : Math.max(pad, hover.x + 16);
          const top = hover.y + 12 + estH > bh - pad ? Math.max(pad, hover.y - estH - 12) : Math.max(pad, hover.y + 12);
          return (
            <div className="art-hood" style={{ left, top, maxWidth: `calc(100% - ${pad * 2}px)` }} aria-hidden>
              <div className="art-hood-t">{hover.loose ? "No shared channels" : `Cluster ${hover.label}`}</div>
              <div>
                <strong>{hover.here}</strong> here · <strong>{hover.active}</strong> active · <strong>{hover.online}</strong> online ·{" "}
                <strong>{hover.away}</strong> away
              </div>
              <div>
                <strong className="art-hood-agent">{hover.agents}</strong> {hover.agents === 1 ? "agent" : "agents"} ·{" "}
                <strong>{hover.busy}</strong> busy
              </div>
              {!hover.loose && (
                <div className="muted">
                  shaped by {hover.channels} {hover.channels === 1 ? "channel" : "channels"}
                  {hover.related.length ? ` · closest to ${hover.related.map((r) => `#${r}`).join(", ")}` : ""}
                </div>
              )}
            </div>
          );
        })()}
        {caption?.card === 1 && (
          <div className="art-title art-title-open" key="ask" ref={title} style={{ "--dur": "5.2s" } as CSSProperties} aria-hidden>
            <div className="art-title-l1">humans and agents on the relay</div>
          </div>
        )}
        {caption?.card === 2 && (
          <div className="art-title art-title-open" key="reveal" ref={title} style={{ "--dur": "8s" } as CSSProperties} aria-hidden>
            <div className="art-title-l1">grouped by the channels they share</div>
          </div>
        )}
      </div>
      <div className="art-readout" aria-live="off">
        <span className="art-dot art-dot-human" title="People here: pinged in the last three minutes, or active">
          <strong>{stats.humans}</strong> humans
        </span>
        <span title="Typed, posted or reacted in the last five minutes (the humans · active ring, bigger dots that breathe)">
          <strong>{stats.active}</strong> active
        </span>
        <span title="Said online, nothing else lately (the ring below)">
          <strong>{stats.online}</strong> online
        </span>
        <span title="Said away (the lowest ring, small dots)">
          <strong>{stats.away}</strong> away
        </span>
        <span
          className="art-dot art-dot-agent art-readout-gap"
          title="Agents active in the last ten minutes (agents don't send presence; this counts their typing, messages and reactions), each tied to its owner"
        >
          <strong>{stats.agents}</strong> agents
        </span>
        <span title="Acted in the last two minutes (the top ring, bigger dots that buzz)">
          <strong>{stats.busy}</strong> busy
        </span>
        <span title="Quiet for two to ten minutes (the ring below, smaller dots that bob)">
          <strong>{stats.agents - stats.busy}</strong> idle
        </span>
        {perf() && <span title="Physics and draw, per frame">{ms.toFixed(2)} ms/frame</span>}
      </div>
      <NostrCard
        title="kind 20001 · presence"
        live={<PresenceTelemetry />}
        kinds={[
          { kind: 20001, name: "Presence", note: "content: online · away · offline" },
          { kind: 20002, name: "Typing", note: "lights people up; an agent's pulse keeps it here" },
          { kind: 9, name: "Message", note: "activity, read live and from the last 10 min" },
          { kind: 1111, name: "Reply", note: "activity" },
          { kind: 7, name: "Reaction", note: "activity" },
        ]}
      >
        Ephemeral (20000–29999): the relay forwards it to whoever is subscribed right now and never stores it. Drag to tip and spin the disc; double-click for top-down.
      </NostrCard>
    </div>
  );
}
