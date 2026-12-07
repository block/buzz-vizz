// Apple Metal / WebGPU Resonator visualization for Buzz Vizz.
// A single living luminous silver-white filament field shaped in real time by
// activity across the community (open channels, private channels, encrypted
// DMs, artifacts, reactions, status updates, and agent turns).
//
// Features:
//   - Whisper-clean abstract-art chrome with one-key Clean mode (`H`) for
//     uncluttered viewing and sharing.
//   - Soft spatial hover tooltip & gossamer hotspot reticle describing what
//     sparked the hovered area in plain English (zero React re-renders on move).
//   - Plain-English About overlay (`?`) with zero protocol jargon.
//   - Zero `backdrop-filter` on live HUD layers so macOS WKWebView stays locked
//     at silky 60 FPS on Retina displays.
//   - Private channels and encrypted DMs stay strictly anonymous everywhere.

import { React } from "./react";
import type { VizComponentProps } from "./gallery";
import { artPref } from "./art-audio";
import {
  classifyLiveSignal,
  makeSyntheticPulse,
  passesMetalAperture,
  type MetalAperture,
  type SignalLane,
} from "./art-metal-events";
import {
  ResonatorFieldEngine,
  type ResonatorHotspot,
} from "./art-resonator-field-webgpu";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";

interface VisualLaneMeta {
  lane: SignalLane;
  short: string;
  name: string;
  color: string;
  plainDesc: string;
  waveHint: string;
}

const VISIBLE_LANES: ReadonlyArray<VisualLaneMeta> = [
  {
    lane: "message",
    short: "Msg",
    name: "Messages",
    color: "#f0f4ff",
    plainDesc: "Messages and replies send bright white waves rippling along nearby threads.",
    waveHint: "White wave rippling along nearby threads",
  },
  {
    lane: "artifact",
    short: "Art",
    name: "Artifacts & Canvas",
    color: "#5cc2ff",
    plainDesc: "Shared files, docs, and canvas updates send wide ice-blue pulses across the field.",
    waveHint: "Ice-blue pulse opening fresh filaments",
  },
  {
    lane: "reaction",
    short: "React",
    name: "Reactions",
    color: "#ff9a44",
    plainDesc: "Emoji reactions spark quick warm amber shimmers through local junctions.",
    waveHint: "Warm amber shimmer racing through junctions",
  },
  {
    lane: "status",
    short: "Status",
    name: "Status & Members",
    color: "#ffd678",
    plainDesc: "Status updates and channel joins send soft champagne ripples through the weave.",
    waveHint: "Champagne ripple braiding nearby loops",
  },
  {
    lane: "private",
    short: "Priv",
    name: "Private & DMs",
    color: "#b47cff",
    plainDesc: "Private channels and encrypted DMs glow violet — always strictly anonymous.",
    waveHint: "Private & anonymous · violet ripple fading",
  },
  {
    lane: "agent",
    short: "Agent",
    name: "Agent Activity",
    color: "#f5be4f",
    plainDesc: "Agent turns send warm gold currents that gently weave neighboring strands together.",
    waveHint: "Warm gold current weaving nearby threads",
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

const LANE_HINT_MAP: Record<SignalLane, string> = {
  message: "White wave rippling along nearby threads",
  artifact: "Ice-blue pulse opening fresh filaments",
  reaction: "Warm amber shimmer racing through junctions",
  status: "Champagne ripple braiding nearby loops",
  private: "Private & anonymous · violet glow",
  agent: "Warm gold current weaving nearby threads",
  typing: "Soft breath of live typing",
  pulse: "Gentle background presence",
};

const SCOPE_SAMPLES = 40;

function normalizeAperture(raw: string): MetalAperture {
  if (raw === "active" || raw === "private-agents") return raw;
  return "all";
}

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

function formatAgo(msAgo: number): string {
  const sec = Math.max(0, Math.round(msAgo / 1000));
  if (sec <= 1) return "just now";
  return `${sec}s ago`;
}

function describeHotspotDetail(h: ResonatorHotspot, nowMs: number): string {
  const hint = LANE_HINT_MAP[h.lane] ?? "Threads resonating softly";
  const age = formatAgo(nowMs - h.updatedAt);
  if (h.hits > 1) {
    return `${hint} · ${h.hits} pulses · ${age}`;
  }
  return `${hint} · ${age}`;
}

export function ResonatorVignette({ observer, compact, onControls }: VizComponentProps) {
  const [aperture, setAperture] = React.useState<MetalAperture>(() =>
    normalizeAperture(artPref.get("metal_aperture", "all")),
  );
  const [redact, setRedact] = React.useState<boolean>(() =>
    artPref.get("resonator-redact", "0") === "1",
  );
  const [showAbout, setShowAbout] = React.useState<boolean>(false);
  const [uiHidden, setUiHidden] = React.useState<boolean>(false);
  const [gpuError, setGpuError] = React.useState<string | null>(null);

  const stageRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const engineRef = React.useRef<ResonatorFieldEngine | null>(null);
  const rectRef = React.useRef<{ left: number; top: number; width: number; height: number }>({
    left: 0,
    top: 0,
    width: 1,
    height: 1,
  });

  const apertureRef = React.useRef(aperture);
  const redactRef = React.useRef(redact);
  const uiHiddenRef = React.useRef(uiHidden);
  const showAboutRef = React.useRef(showAbout);
  apertureRef.current = aperture;
  redactRef.current = redact;
  uiHiddenRef.current = uiHidden;
  showAboutRef.current = showAbout;

  // Hover state kept strictly in refs so pointermove causes zero React re-renders
  const hoverRef = React.useRef<{
    active: boolean;
    px: number;
    py: number;
    u: number;
    v: number;
  }>({
    active: false,
    px: 0,
    py: 0,
    u: 0.5,
    v: 0.5,
  });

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
    latestPublicLabel: "Listening to the live stream…",
    latestColor: "#f0f4ff",
    latestDirty: false,
  });

  // Direct DOM refs for zero-re-render HUD & soft hover tooltip
  const wavePolyRef = React.useRef<SVGPolylineElement>(null);
  const latestPipRef = React.useRef<HTMLSpanElement>(null);
  const latestTextRef = React.useRef<HTMLSpanElement>(null);
  const vuColRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const vuFillRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const rateNumRef = React.useRef<HTMLSpanElement>(null);
  const rateUnitRef = React.useRef<HTMLSpanElement>(null);

  const tooltipRef = React.useRef<HTMLDivElement>(null);
  const tooltipDotRef = React.useRef<HTMLSpanElement>(null);
  const tooltipTitleRef = React.useRef<HTMLSpanElement>(null);
  const tooltipDetailRef = React.useRef<HTMLDivElement>(null);
  const reticleRef = React.useRef<HTMLDivElement>(null);

  const pulseTimersRef = React.useRef<ReturnType<typeof setTimeout>[]>([]);
  const pulseCounterRef = React.useRef(0);

  const changeAperture = React.useCallback((next: MetalAperture) => {
    setAperture(next);
    apertureRef.current = next;
    artPref.set("metal_aperture", next);
  }, []);

  const toggleRedact = React.useCallback(() => {
    setRedact((cur) => {
      const next = !cur;
      redactRef.current = next;
      artPref.set("resonator-redact", next ? "1" : "0");
      statsRef.current.latestDirty = true;
      return next;
    });
  }, []);

  const hideHoverUi = React.useCallback(() => {
    if (tooltipRef.current) {
      tooltipRef.current.classList.remove("is-visible", "is-quiet");
    }
    if (reticleRef.current) {
      reticleRef.current.classList.remove("is-visible");
    }
  }, []);

  const paintHoverUi = React.useCallback(() => {
    const h = hoverRef.current;
    const tip = tooltipRef.current;
    const ret = reticleRef.current;
    if (!tip || !ret) return;

    if (!h.active || uiHiddenRef.current || showAboutRef.current || compact) {
      tip.classList.remove("is-visible", "is-quiet");
      ret.classList.remove("is-visible");
      return;
    }

    const eng = engineRef.current;
    const rect = rectRef.current;
    const nowWall = Date.now();
    const spot = eng ? eng.getHotspotAt(h.u, h.v, nowWall) : null;

    // Position tooltip gently offset from cursor and safely inside stage bounds
    const tipW = 304;
    const tipH = 56;
    const pad = 16;
    let tx = h.px + 18;
    let ty = h.py - 16;
    if (tx + tipW > rect.width - pad) {
      tx = h.px - tipW - 18;
    }
    if (tx < pad) tx = pad;
    if (ty + tipH > rect.height - pad) {
      ty = rect.height - tipH - pad;
    }
    if (ty < pad) ty = pad;
    tip.style.transform = `translate3d(${Math.round(tx)}px, ${Math.round(ty)}px, 0)`;

    if (spot) {
      tip.classList.add("is-visible");
      tip.classList.remove("is-quiet");
      if (tooltipDotRef.current) {
        tooltipDotRef.current.style.setProperty("--tip-col", spot.color);
      }
      if (tooltipTitleRef.current) {
        tooltipTitleRef.current.textContent = redactRef.current ? spot.publicLabel : spot.label;
      }
      if (tooltipDetailRef.current) {
        tooltipDetailRef.current.textContent = describeHotspotDetail(spot, nowWall);
      }
      const rx = spot.x * rect.width;
      const ry = spot.y * rect.height;
      ret.style.setProperty("--tip-col", spot.color);
      ret.style.transform = `translate3d(${Math.round(rx)}px, ${Math.round(ry)}px, 0)`;
      ret.classList.add("is-visible");
    } else {
      tip.classList.add("is-visible", "is-quiet");
      ret.classList.remove("is-visible");
      if (tooltipDotRef.current) {
        tooltipDotRef.current.style.setProperty("--tip-col", "rgba(220, 232, 250, 0.55)");
      }
      if (tooltipTitleRef.current) {
        tooltipTitleRef.current.textContent = "Calm currents";
      }
      if (tooltipDetailRef.current) {
        tooltipDetailRef.current.textContent =
          "Quiet threads drifting · hover a glowing wave to see what sparked it";
      }
    }
  }, [compact]);

  React.useEffect(() => {
    if (uiHidden || showAbout) hideHoverUi();
  }, [uiHidden, showAbout, hideHoverUi]);

  React.useEffect(() => {
    if (latestTextRef.current) {
      const st = statsRef.current;
      latestTextRef.current.textContent = redact ? st.latestPublicLabel : st.latestLabel;
    }
    if (hoverRef.current.active) paintHoverUi();
  }, [redact, paintHoverUi]);

  const triggerPulse = React.useCallback(() => {
    for (const id of pulseTimersRef.current) clearTimeout(id);
    pulseTimersRef.current = [];
    for (let i = 0; i < 6; i++) {
      const id = setTimeout(() => {
        const idx = pulseCounterRef.current++;
        const sig = makeSyntheticPulse(idx);
        engineRef.current?.injectSignal(sig);
        const st = statsRef.current;
        st.heroBucket = Math.min(3.6, st.heroBucket + 0.85);
        st.vuLevel[sig.lane] = Math.min(1, Math.max(st.vuLevel[sig.lane], 0.86));
        st.lastHitAt[sig.lane] = Date.now();
        st.latestLabel = `Test wave · ${sig.label}`;
        st.latestPublicLabel = `Test wave · ${sig.publicLabel}`;
        st.latestColor = LANE_COLOR_MAP[sig.lane];
        st.latestDirty = true;
      }, i * 105);
      pulseTimersRef.current.push(id);
    }
  }, []);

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
      rectRef.current = {
        left: rect.left,
        top: rect.top,
        width: Math.max(1, rect.width),
        height: Math.max(1, rect.height),
      };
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
      for (const id of pulseTimersRef.current) clearTimeout(id);
      pulseTimersRef.current = [];
      ro?.disconnect();
      engineRef.current = null;
      engine?.destroy();
    };
  }, []);

  // Subscribe to the full live relay stream (open, private, encrypted DMs, agents, ephemeral)
  React.useEffect(() => {
    if (!observer) return;
    const unsubscribe = observer.subscribeLive((batch) => {
      const eng = engineRef.current;
      const st = statsRef.current;
      const now = Date.now();
      const ap = apertureRef.current;

      for (const e of batch) {
        const sig = classifyLiveSignal(e, observer);
        if (!passesMetalAperture(sig, ap)) continue;

        eng?.injectSignal(sig);

        st.lastHitAt[sig.lane] = now;
        st.timestamps.push(now);

        const kick = sig.priority === "hero" ? 0.58 + sig.energy * 0.22 : 0.1;
        st.vuLevel[sig.lane] = Math.min(1, st.vuLevel[sig.lane] + kick);

        if (sig.priority === "hero") {
          st.heroBucket = Math.min(4.5, st.heroBucket + 0.68 + sig.energy * 0.3);
          st.lastHeroAt = now;
          st.latestLabel = sig.label;
          st.latestPublicLabel = sig.publicLabel;
          st.latestColor = LANE_COLOR_MAP[sig.lane];
          st.latestDirty = true;
        } else if (now - st.lastHeroAt > 6000) {
          st.latestLabel = sig.label;
          st.latestPublicLabel = sig.publicLabel;
          st.latestColor = LANE_COLOR_MAP[sig.lane];
          st.latestDirty = true;
        }
      }
      if (st.timestamps.length > 500) {
        st.timestamps.splice(0, st.timestamps.length - 500);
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
          latestPipRef.current.style.setProperty("--lane-col", st.latestColor);
        }
        if (latestTextRef.current) {
          latestTextRef.current.textContent = redactRef.current
            ? st.latestPublicLabel
            : st.latestLabel;
        }
        st.latestDirty = false;
      }

      const ratePerSec = st.timestamps.length / 10;
      if (rateNumRef.current) {
        rateNumRef.current.textContent =
          ratePerSec >= 10
            ? ratePerSec.toFixed(0)
            : ratePerSec > 0
              ? ratePerSec.toFixed(1)
              : "";
      }
      if (rateUnitRef.current) {
        rateUnitRef.current.textContent = ratePerSec > 0 ? "/s" : "quiet";
      }

      if (hoverRef.current.active) {
        paintHoverUi();
      }
    };

    flush();
    const timer = window.setInterval(flush, 125);
    return () => window.clearInterval(timer);
  }, [paintHoverUi]);

  // Scoped keyboard shortcuts: Space = Pulse, ? / I = About, H = Clean mode, Esc = Close About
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
      } else if (ev.key === "h" || ev.key === "H") {
        ev.preventDefault();
        setUiHidden((prev) => !prev);
      } else if (ev.key === " " || ev.code === "Space") {
        ev.preventDefault();
        triggerPulse();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [triggerPulse, showAbout]);

  // Minimal top-bar controls: Aperture filter + Public redaction toggle + Pulse
  React.useEffect(() => {
    if (!onControls) return;
    onControls(
      <div className="bv-rain-controls">
        <div className="bv-seg" role="group" aria-label="Live aperture">
          {(
            [
              ["all", "All live", "Every live event across your community"],
              ["active", "Active", "Messages, artifacts, reactions, status, private & agent activity"],
              ["private-agents", "Private + Agents", "Focus on private channels, encrypted DMs, and agents"],
            ] as const
          ).map(([id, label, tip]) => (
            <button
              key={id}
              type="button"
              className={`bv-seg-btn${aperture === id ? " is-active" : ""}`}
              title={tip}
              onClick={() => changeAperture(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`bv-btn${redact ? " on" : ""}`}
          aria-pressed={redact}
          onClick={toggleRedact}
          title="Public mode: hide channel names on hover and in the HUD for safe sharing and screenshots"
        >
          Public
        </button>

        <button
          type="button"
          className="bv-btn"
          onClick={triggerPulse}
          title="Send a gentle test wave across the threads (Space)"
        >
          Pulse
        </button>
      </div>,
    );
    return () => onControls(null);
  }, [onControls, aperture, redact, changeAperture, toggleRedact, triggerPulse]);

  const onPointerMove = React.useCallback(
    (ev: React.PointerEvent<HTMLCanvasElement>) => {
      const stage = stageRef.current;
      if (stage) {
        const rect = stage.getBoundingClientRect();
        rectRef.current = {
          left: rect.left,
          top: rect.top,
          width: Math.max(1, rect.width),
          height: Math.max(1, rect.height),
        };
      }
      const r = rectRef.current;
      const px = Math.max(0, Math.min(r.width, ev.clientX - r.left));
      const py = Math.max(0, Math.min(r.height, ev.clientY - r.top));
      hoverRef.current = {
        active: true,
        px,
        py,
        u: px / Math.max(1, r.width),
        v: py / Math.max(1, r.height),
      };
      paintHoverUi();
    },
    [paintHoverUi],
  );

  const onPointerLeave = React.useCallback(() => {
    hoverRef.current.active = false;
    hideHoverUi();
  }, [hideHoverUi]);

  return (
    <div
      ref={stageRef}
      className={`bv-rain-stage bv-metal-stage${compact ? " is-compact" : ""}`}
      tabIndex={0}
      aria-label="Resonator — living abstract field of luminous threads shaped by live Buzz activity"
    >
      <canvas
        ref={canvasRef}
        className="bv-rain-canvas"
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
      />

      {gpuError ? (
        <div className="bv-rain-error">{gpuError}</div>
      ) : (
        <>
          {/* Whisper-subtle corner framing hairlines */}
          <div className={`bv-res-frame${uiHidden ? " is-hidden" : ""}`} aria-hidden="true">
            <span className="bv-res-corner tl" />
            <span className="bv-res-corner tr" />
            <span className="bv-res-corner bl" />
            <span className="bv-res-corner br" />
          </div>

          {/* Soft Spatial Hover Reticle + Floating Tooltip (zero React re-renders) */}
          <div ref={reticleRef} className="bv-res-reticle" aria-hidden="true" />
          <div ref={tooltipRef} className="bv-res-tooltip" role="status" aria-live="off">
            <div className="bv-res-tooltip-head">
              <span ref={tooltipDotRef} className="bv-res-tooltip-dot" />
              <span ref={tooltipTitleRef} className="bv-res-tooltip-title">
                Calm currents
              </span>
            </div>
            <div ref={tooltipDetailRef} className="bv-res-tooltip-detail">
              Quiet threads drifting · hover a glowing wave to see what sparked it
            </div>
          </div>

          {/* Top-Left: Quiet Title + Micro Pulse Wave + Latest Plain-English Spark */}
          <div className={`bv-res-tl${uiHidden ? " is-hidden" : ""}`} aria-live="off">
            <div className="bv-res-idbar">
              <span className="bv-res-beacon" />
              <strong>RESONATOR</strong>
              {redact && <span className="bv-res-public-tag">PUBLIC</span>}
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
                  style={{ ["--lane-col" as string]: "#f0f4ff" }}
                />
                <span ref={latestTextRef} className="bv-res-latest-text">
                  Listening to the live stream…
                </span>
              </div>
            )}
          </div>

          {uiHidden && (
            <div className="bv-res-clean-restore">
              <button
                type="button"
                className="bv-res-pillbtn"
                onClick={() => setUiHidden(false)}
                title="Show interface (H)"
              >
                <span className="bv-res-kbd">H</span>
                <span>Show</span>
              </button>
            </div>
          )}

          {/* Bottom-Left: Minimal 6-Band Whisper Equalizer */}
          {!compact && (
            <div
              className={`bv-res-bl${uiHidden ? " is-hidden" : ""}`}
              aria-label="Live activity colors"
            >
              <div className="bv-res-eq">
                {VISIBLE_LANES.map((spec) => (
                  <div
                    key={spec.lane}
                    className="bv-res-eq-col"
                    style={{ ["--lane-col" as string]: spec.color }}
                    title={`${spec.name} — ${spec.plainDesc}`}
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
            </div>
          )}

          {/* Bottom-Right: Quiet Tempo Breath */}
          <div className={`bv-res-br${uiHidden ? " is-hidden" : ""}`} aria-live="off">
            <span ref={rateNumRef} className="bv-res-rate-num" />
            <span ref={rateUnitRef} className="bv-res-rate-unit">
              quiet
            </span>
          </div>
        </>
      )}

      {/* Top-Right: Plain-English About & Hide UI */}
      <div className={`bv-res-tr${uiHidden && !gpuError ? " is-hidden" : ""}`}>
        <button
          type="button"
          className={`bv-res-pillbtn${showAbout ? " is-active" : ""}`}
          onClick={() => setShowAbout((v) => !v)}
          title="What you're seeing and how Resonator works (?)"
          aria-expanded={showAbout}
        >
          <span className="bv-res-kbd">?</span>
          <span>About</span>
        </button>
        {!compact && !gpuError && (
          <button
            type="button"
            className="bv-res-pillbtn"
            onClick={() => setUiHidden(true)}
            title="Hide UI for clean abstract-art viewing & recording (H)"
          >
            <span className="bv-res-kbd">H</span>
            <span>Hide</span>
          </button>
        )}
      </div>

      {/* Plain-English About Overlay */}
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
                <h2 className="bv-about-title">A living artwork shaped by your community</h2>
              </div>
              <button
                type="button"
                className="bv-about-close"
                onClick={() => setShowAbout(false)}
              >
                <span>Close</span>
                <span className="bv-res-kbd">ESC</span>
              </button>
            </div>

            <div className="bv-about-body">
              <div className="bv-about-story">
                <p>
                  Resonator turns real-time Buzz activity into a quiet, constantly shifting web of
                  luminous threads. Rather than reading like a dashboard, it is designed as an
                  abstract portrait of how your community is breathing right now.
                </p>
                <p>
                  Different areas of the canvas belong to different channels and conversations. When
                  something meaningful happens, a wave of colored light travels outward along nearby
                  threads and gently weaves fresh filaments together. Background typing and presence
                  only add a faint breath so busy moments never crowd the picture.
                </p>
                <div className="bv-about-tip">
                  <strong>Hover to explore:</strong> Move your cursor over any glowing ripple to
                  softly see what sparked that spot.
                </div>
                <div className="bv-about-privacy">
                  <strong>Private stays private:</strong> Private channels and encrypted DMs still
                  shape the violet waves, but their names, authors, and contents are never read or
                  shown. Turn on <strong>Public</strong> in the top bar to redact all channel names
                  on hover too.
                </div>
              </div>

              <div className="bv-about-legend">
                <div className="bv-about-sec">What the colors mean</div>
                {VISIBLE_LANES.map((spec) => (
                  <div
                    key={spec.lane}
                    className="bv-about-row"
                    style={{ ["--lane-col" as string]: spec.color }}
                  >
                    <span className="bv-about-swatch" />
                    <div>
                      <div className="bv-about-lane-name">{spec.name}</div>
                      <div className="bv-about-lane-desc">{spec.plainDesc}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bv-about-foot">
              <span className="bv-about-key">
                <span className="bv-res-kbd">Space</span> Send a wave
              </span>
              <span className="bv-about-key">
                <span className="bv-res-kbd">H</span> Hide UI for sharing
              </span>
              <span className="bv-about-key">
                <span className="bv-res-kbd">?</span> About
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
