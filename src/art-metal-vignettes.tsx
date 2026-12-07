// Apple Metal / WebGPU Resonator visualization for Buzz Vizz.
// A single living luminous silver-white filament field shaped in real time by
// activity across the community (open channels, private channels, encrypted
// DMs, artifacts, reactions, status updates, and agent turns).
//
// Features:
//   - Whisper-clean abstract-art chrome with a single minimal About trigger.
//   - Plain-English About overlay with zero protocol jargon.
//   - Zero `backdrop-filter` on live HUD layers so macOS WKWebView stays locked
//     at silky 60 FPS on Retina displays.

import { React } from "./react";
import type { VizComponentProps } from "./gallery";
import { BuzzLogo } from "./art-logo";
import { RelationalTracker, type SignalLane } from "./art-metal-events";
import { followNeighborhoods, knownNeighborhoodPeople } from "./art-neighborhoods";
import { ResonatorAudioEngine } from "./art-resonator-audio";
import { ResonatorFieldEngine } from "./art-resonator-field-webgpu";
import { isHostLightTheme, subscribeHostTheme } from "./host-theme";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";

interface VisualLaneMeta {
  lane: SignalLane;
  short: string;
  name: string;
  color: string;
  lightColor: string;
  brief: string;
}

const VISIBLE_LANES: ReadonlyArray<VisualLaneMeta> = [
  {
    lane: "message",
    short: "Msg",
    name: "Messages",
    color: "#f0f4ff",
    lightColor: "#1b3358",
    brief: "Posts & replies",
  },
  {
    lane: "artifact",
    short: "Art",
    name: "Artifacts",
    color: "#5cc2ff",
    lightColor: "#0b74b8",
    brief: "Files, docs & canvas",
  },
  {
    lane: "reaction",
    short: "React",
    name: "Reactions",
    color: "#ff9a44",
    lightColor: "#cc5a14",
    brief: "Emoji sparks",
  },
  {
    lane: "status",
    short: "Status",
    name: "Status",
    color: "#ffd678",
    lightColor: "#a6750c",
    brief: "Status & joins",
  },
  {
    lane: "private",
    short: "Priv",
    name: "Private & DMs",
    color: "#b47cff",
    lightColor: "#6c3bc0",
    brief: "Direct & encrypted",
  },
  {
    lane: "agent",
    short: "Agent",
    name: "Agents",
    color: "#f5be4f",
    lightColor: "#b57206",
    brief: "Agent turns",
  },
];

const LANE_COLOR_MAP: Record<SignalLane, string> = {
  message: "#f0f4ff",
  artifact: "#5cc2ff",
  reaction: "#ff9a44",
  status: "#ffd678",
  private: "#b47cff",
  agent: "#f5be4f",
  typing: "#5cd8ff",
  pulse: "#78aaff",
};

const LANE_COLOR_MAP_LIGHT: Record<SignalLane, string> = {
  message: "#1b3358",
  artifact: "#0b74b8",
  reaction: "#cc5a14",
  status: "#a6750c",
  private: "#6c3bc0",
  agent: "#b57206",
  typing: "#0c7ea8",
  pulse: "#2a5699",
};

const SCOPE_SAMPLES = 40;

function buildPolylinePoints(
  samples: number[],
  width: number,
  height: number,
  baselineY: number,
  scale: number,
): string {
  const n = samples.length;
  if (n < 2) return "";
  const stepX = width / (n - 1);
  let out = "";
  for (let i = 0; i < n; i++) {
    const x = (i * stepX).toFixed(1);
    const v = Math.min(1, Math.max(0, samples[i] * scale));
    const y = (baselineY - v * (height - 4)).toFixed(1);
    out += i === 0 ? `${x},${y}` : ` ${x},${y}`;
  }
  return out;
}

export function ResonatorVignette({ observer, compact, onControls }: VizComponentProps) {
  const [showAbout, setShowAbout] = React.useState<boolean>(false);
  const [soundOn, setSoundOn] = React.useState<boolean>(false);
  const [isLight, setIsLight] = React.useState<boolean>(() => isHostLightTheme());
  const [gpuError, setGpuError] = React.useState<string | null>(null);

  const stageRef = React.useRef<HTMLDivElement>(null);
  const isLightRef = React.useRef<boolean>(isLight);
  isLightRef.current = isLight;
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const engineRef = React.useRef<ResonatorFieldEngine | null>(null);
  const audioRef = React.useRef<ResonatorAudioEngine | null>(null);
  if (!audioRef.current) audioRef.current = new ResonatorAudioEngine();
  const trackerRef = React.useRef<RelationalTracker | null>(null);
  if (!trackerRef.current) trackerRef.current = new RelationalTracker();

  const statsRef = React.useRef({
    heroBucket: 0,
    wave: new Array<number>(SCOPE_SAMPLES).fill(0),
    vuLevel: {
      message: 0.08,
      artifact: 0.08,
      reaction: 0.08,
      status: 0.08,
      agent: 0.08,
      private: 0.08,
      typing: 0.06,
      pulse: 0.06,
    } as Record<SignalLane, number>,
    lastHitAt: {
      message: 0,
      artifact: 0,
      reaction: 0,
      status: 0,
      agent: 0,
      private: 0,
      typing: 0,
      pulse: 0,
    } as Record<SignalLane, number>,
    lastHeroAt: 0,
    timestamps: [] as number[],
    latestLabel: "Listening to the live stream…",
    latestLane: "message" as SignalLane,
    latestDirty: false,
  });

  // Direct DOM refs for zero-re-render HUD
  const wavePolyRef = React.useRef<SVGPolylineElement>(null);
  const latestPipRef = React.useRef<HTMLSpanElement>(null);
  const latestTextRef = React.useRef<HTMLSpanElement>(null);
  const vuColRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const vuFillRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const rateNumRef = React.useRef<HTMLSpanElement>(null);
  const rateUnitRef = React.useRef<HTMLSpanElement>(null);

  // Mount single Apple Metal WebGPU Resonator engine
  React.useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    let cancelled = false;
    let rafId = 0;
    let engine: ResonatorFieldEngine | null = null;
    let ro: ResizeObserver | null = null;

    const updateSize = (eng: ResonatorFieldEngine) => {
      const rect = stage.getBoundingClientRect();
      eng.resize(rect.width || 960, rect.height || 600, window.devicePixelRatio || 1);
    };

    ResonatorFieldEngine.create(canvas)
      .then((created) => {
        if (cancelled) {
          created.destroy();
          return;
        }
        engine = created;
        engineRef.current = created;
        created.setLightMode(isLightRef.current, true);
        setGpuError(null);
        updateSize(created);

        if (typeof ResizeObserver !== "undefined") {
          ro = new ResizeObserver(() => updateSize(created));
          ro.observe(stage);
        }

        const tick = (now: number) => {
          if (cancelled) return;
          created.renderFrame(now);
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      })
      .catch((err) => {
        if (!cancelled) {
          setGpuError(err instanceof Error ? err.message : "Could not initialize WebGPU.");
        }
      });

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      engineRef.current = null;
      engine?.destroy();
    };
  }, []);

  // Sync live with Buzz host light/dark theme (and smoothly cross-dissolve GPU shader)
  React.useEffect(() => {
    const sync = () => {
      const next = isHostLightTheme(stageRef.current);
      setIsLight(next);
      engineRef.current?.setLightMode(next);
      statsRef.current.latestDirty = true;
    };
    sync();
    return subscribeHostTheme(sync, stageRef.current);
  }, []);

  // Start the spatial foley soundscape by default (unless previously muted), stay synced
  // with actual running audio state, and dispose cleanly on unmount.
  React.useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const sync = () => setSoundOn(audio.audible);
    const unsub = audio.subscribe(sync);
    audio.autoStart();
    sync();
    return () => {
      unsub();
      audio.dispose();
      audioRef.current = null;
    };
  }, []);

  // Load community working neighborhoods once per session so regions mirror real clusters
  React.useEffect(() => {
    return followNeighborhoods(() => knownNeighborhoodPeople(), () => {});
  }, []);

  // Subscribe to the full live relay stream (everything on the relay, always)
  React.useEffect(() => {
    if (!observer) return;
    const unsubscribe = observer.subscribeLive((batch) => {
      const eng = engineRef.current;
      const audio = audioRef.current;
      const tracker = trackerRef.current;
      const st = statsRef.current;
      const now = Date.now();

      for (const e of batch) {
        const sig = tracker ? tracker.resolve(e, observer, Math.random, now) : null;
        if (!sig) continue;

        eng?.injectSignal(sig);
        audio?.triggerSignal(sig);

        st.lastHitAt[sig.lane] = now;
        st.timestamps.push(now);

        const kick = sig.priority === "hero" ? 0.58 + sig.energy * 0.22 : 0.1;
        st.vuLevel[sig.lane] = Math.min(1, st.vuLevel[sig.lane] + kick);

        if (sig.priority === "hero") {
          st.heroBucket = Math.min(4.5, st.heroBucket + 0.68 + sig.energy * 0.3);
          st.lastHeroAt = now;
          st.latestLabel = sig.label;
          st.latestLane = sig.lane;
          st.latestDirty = true;
        } else if (now - st.lastHeroAt > 6000) {
          st.latestLabel = sig.label;
          st.latestLane = sig.lane;
          st.latestDirty = true;
        }
      }
      // Prune timestamps older than the 10s rate window (no artificial 50/s cap)
      const trimCutoff = now - 10_000;
      let drop = 0;
      while (drop < st.timestamps.length && st.timestamps[drop] < trimCutoff) drop++;
      if (drop > 0) st.timestamps.splice(0, drop);
      if (st.timestamps.length > 50_000) {
        st.timestamps.splice(0, st.timestamps.length - 50_000);
      }
    });
    return unsubscribe;
  }, [observer]);

  // Lightweight 8 Hz direct DOM-ref HUD & tooltip age refresh (zero React re-renders)
  React.useEffect(() => {
    const flush = () => {
      const st = statsRef.current;
      const now = Date.now();
      const cutoff = now - 10_000;
      let i = 0;
      while (i < st.timestamps.length && st.timestamps[i] < cutoff) i++;
      if (i > 0) st.timestamps.splice(0, i);

      st.wave.shift();
      st.wave.push(Math.min(1, st.heroBucket * 0.45));
      st.heroBucket *= 0.28;

      if (wavePolyRef.current) {
        wavePolyRef.current.setAttribute(
          "points",
          buildPolylinePoints(st.wave, 112, 22, 20, 1.0),
        );
      }

      for (const spec of VISIBLE_LANES) {
        const lane = spec.lane;
        st.vuLevel[lane] = Math.max(0.08, st.vuLevel[lane] * 0.85);
        const fillEl = vuFillRefs.current[lane];
        if (fillEl) {
          fillEl.style.height = `${Math.round(st.vuLevel[lane] * 100)}%`;
        }
        const colEl = vuColRefs.current[lane];
        if (colEl) {
          colEl.classList.toggle("is-lit", now - st.lastHitAt[lane] < 1400);
        }
      }

      if (st.latestDirty) {
        if (latestPipRef.current) {
          const palette = isLightRef.current ? LANE_COLOR_MAP_LIGHT : LANE_COLOR_MAP;
          latestPipRef.current.style.setProperty("--lane-col", palette[st.latestLane]);
        }
        if (latestTextRef.current) {
          latestTextRef.current.textContent = st.latestLabel;
        }
        st.latestDirty = false;
      }

      const ratePerSec = st.timestamps.length / 10;
      audioRef.current?.setActivity(ratePerSec);
      if (rateNumRef.current) {
        rateNumRef.current.textContent =
          ratePerSec >= 10
            ? ratePerSec.toFixed(0)
            : ratePerSec > 0
              ? ratePerSec.toFixed(1)
              : "";
      }
      if (rateUnitRef.current) {
        rateUnitRef.current.textContent =
          ratePerSec > 0 ? "Nostr events/s" : "quiet";
      }
    };

    flush();
    const timer = window.setInterval(flush, 125);
    return () => window.clearInterval(timer);
  }, []);

  // Scoped keyboard shortcuts: Esc = Close About, ? / I = Toggle About, M = Toggle Sound
  React.useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (!isEventInPluginScope(ev, stageRef.current)) return;
      if (isEditableTarget(ev.target)) return;
      if (ev.key === "Escape" && showAbout) {
        ev.preventDefault();
        setShowAbout(false);
        return;
      }
      if (ev.key === "?" || ev.key === "i" || ev.key === "I") {
        ev.preventDefault();
        setShowAbout((prev) => !prev);
      } else if (ev.key === "m" || ev.key === "M") {
        ev.preventDefault();
        audioRef.current?.toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showAbout]);

  // No top-bar clutter: Resonator always shows the full relay stream, always redacted for public view
  React.useEffect(() => {
    onControls?.(null);
    return () => onControls?.(null);
  }, [onControls]);

  return (
    <div
      ref={stageRef}
      className={`bv-rain-stage bv-metal-stage${compact ? " is-compact" : ""}${isLight ? " is-light" : ""}`}
      tabIndex={0}
      aria-label="Resonator — living abstract field of luminous threads shaped by live Buzz activity"
    >
      <canvas ref={canvasRef} className="bv-rain-canvas" />

      {gpuError ? (
        <div className="bv-rain-error">{gpuError}</div>
      ) : (
        <>
          {/* Top-Left: Buzz Mark + Quiet Title + Micro Pulse Wave + Latest Redacted Spark */}
          <div className="bv-res-tl" aria-live="off">
            <BuzzLogo
              className="bv-res-brand"
              width={compact ? 22 : 30}
              height={compact ? 15 : 20}
            />
            <span className="bv-res-brand-rule" aria-hidden="true" />
            <div className="bv-res-tl-stack">
              <div className="bv-res-idbar">
                <span className="bv-res-beacon" />
                <strong>RESONATOR</strong>
                <svg
                  className="bv-res-wave"
                  viewBox="0 0 112 22"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <line className="bv-res-wave-base" x1="0" y1="20" x2="112" y2="20" />
                  <polyline ref={wavePolyRef} className="bv-res-wave-line" points="0,20 112,20" />
                </svg>
              </div>
              {!compact && (
                <div className="bv-res-latest">
                  <span
                    ref={latestPipRef}
                    className="bv-res-latest-pip"
                    style={{ ["--lane-col" as string]: isLight ? "#1b3358" : "#f0f4ff" }}
                  />
                  <span ref={latestTextRef} className="bv-res-latest-text">
                    Listening to the live stream…
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Bottom-Left: Live Event Telemetry (6-Band Equalizer + Events/sec Counter) */}
          <div className="bv-res-bl" aria-label="Live activity telemetry">
            {!compact && (
              <>
                <div className="bv-res-eq">
                  {VISIBLE_LANES.map((spec) => (
                    <div
                      key={spec.lane}
                      className="bv-res-eq-col"
                      style={{ ["--lane-col" as string]: isLight ? spec.lightColor : spec.color }}
                      title={`${spec.name} — ${spec.brief}`}
                      onClick={() => setShowAbout(true)}
                      ref={(el) => {
                        vuColRefs.current[spec.lane] = el;
                      }}
                    >
                      <div className="bv-res-eq-track">
                        <div
                          className="bv-res-eq-fill"
                          ref={(el) => {
                            vuFillRefs.current[spec.lane] = el;
                          }}
                        />
                      </div>
                      <span className="bv-res-eq-label">{spec.short}</span>
                    </div>
                  ))}
                </div>
                <span className="bv-res-bl-rule" aria-hidden="true" />
              </>
            )}
            <div className="bv-res-tempo" aria-live="off">
              <span ref={rateNumRef} className="bv-res-rate-num" />
              <span ref={rateUnitRef} className="bv-res-rate-unit">
                quiet
              </span>
            </div>
          </div>

          {/* Bottom-Right: Solo Mute / Unmute Control (video-player placement) */}
          {audioRef.current?.supported && (
            <div className="bv-res-br">
              <button
                type="button"
                className={`bv-res-mute-btn${soundOn ? " is-on" : ""}`}
                onClick={() => audioRef.current?.toggle()}
                aria-pressed={!soundOn}
                aria-label={soundOn ? "Mute sound" : "Unmute sound"}
                title={soundOn ? "Mute sound (M)" : "Unmute sound (M)"}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3.5 7.75H6.8L10.75 4.25V15.75L6.8 12.25H3.5V7.75Z" />
                  {soundOn ? (
                    <>
                      <path d="M13.5 7.3C14.55 8.15 15.15 9.05 15.15 10C15.15 10.95 14.55 11.85 13.5 12.7" />
                      <path d="M15.7 5.2C17.25 6.45 18.1 8.1 18.1 10C18.1 11.9 17.25 13.55 15.7 14.8" />
                    </>
                  ) : (
                    <>
                      <path d="M13.75 7.75L18 12.25" />
                      <path d="M18 7.75L13.75 12.25" />
                    </>
                  )}
                </svg>
              </button>
            </div>
          )}
        </>
      )}

      {/* Top-Right: Minimal About trigger */}
      <div className="bv-res-tr">
        <button
          type="button"
          className={`bv-res-about-btn${showAbout ? " is-active" : ""}`}
          onClick={() => setShowAbout((v) => !v)}
          aria-expanded={showAbout}
        >
          About
        </button>
      </div>

      {/* Editorial Plain-English About Overlay (zero boxed callouts) */}
      {showAbout && (
        <div
          className="bv-about-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="About Resonator"
          onClick={(ev) => {
            if (ev.target === ev.currentTarget) setShowAbout(false);
          }}
        >
          <div className="bv-about-sheet">
            <div className="bv-about-head">
              <div>
                <div className="bv-about-kicker">RESONATOR</div>
                <h2 className="bv-about-title">Live community activity, rendered as light</h2>
              </div>
              <button
                type="button"
                className="bv-about-close"
                onClick={() => setShowAbout(false)}
              >
                Close
              </button>
            </div>

            <div className="bv-about-body">
              <div className="bv-about-story">
                <p>
                  Regions mirror the community&rsquo;s working neighborhoods. When someone replies,
                  mentions, hands work to an agent, or links across channels, a pulse of light
                  travels along the threads between those regions and gently weaves living filaments
                  along the connection.
                </p>

                <div className="bv-about-rule" aria-hidden="true" />

                <div className="bv-about-notes">
                  <div className="bv-about-note">
                    <span className="bv-about-note-label">Sound</span>
                    <p>
                      Each pulse triggers a spatial texture in the room soundscape. Use the
                      bottom-right speaker control (or press M) to mute or unmute.
                    </p>
                  </div>
                </div>
              </div>

              <div className="bv-about-legend">
                <div className="bv-about-sec">Signal Colors</div>
                {VISIBLE_LANES.map((spec) => (
                  <div
                    key={spec.lane}
                    className="bv-about-row"
                    style={{ ["--lane-col" as string]: isLight ? spec.lightColor : spec.color }}
                  >
                    <span className="bv-about-swatch" />
                    <span className="bv-about-lane-name">{spec.name}</span>
                    <span className="bv-about-lane-desc">{spec.brief}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
