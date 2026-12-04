// Unified Apple Metal / WebGPU Resonator visualization for Buzz Vizz.
// Offers a live toggle between two sculptural obsidian Metal shaders fed from
// the full live relay aperture (open channels, private channels, encrypted DMs
// kind:1059, ephemeral signals, and agent turns):
//   1. Ferrofluid — 3D SDF raymarched obsidian liquid-metal sculpture
//   2. Mycelium   — Sculpted OLED liquid-black glass relief driven by 180k GPU compute agents
//
// Zero React re-renders inside requestAnimationFrame or live event ingestion;
// private channels and encrypted DMs remain strictly anonymous in HUD readouts.

import { React } from "./react";
import type { VizComponentProps } from "./gallery";
import { artPref } from "./art-audio";
import {
  classifyLiveSignal,
  makeSyntheticPulse,
  passesMetalAperture,
  type ClassifiedSignal,
  type MetalAperture,
} from "./art-metal-events";
import { ResonatorWebGpuEngine, type ResonatorFinish } from "./art-resonator-webgpu";
import { MyceliumWebGpuEngine, type MyceliumFinish } from "./art-mycelium-webgpu";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import { getWebGpuAdapterLabel } from "./webgpu-support";

export type ResonatorMode = "ferrofluid" | "mycelium";

interface AnyResonatorEngine {
  resize(cssW: number, cssH: number, dpr: number): void;
  injectSignal(sig: ClassifiedSignal): void;
  renderFrame(nowMs: number): void;
  getLastFrameMs(): number;
  destroy(): void;
}

const FERRO_FINISHES: ReadonlyArray<{ id: ResonatorFinish; label: string }> = [
  { id: "obsidian", label: "Obsidian" },
  { id: "oled-prism", label: "OLED Prism" },
  { id: "chrome", label: "Chrome" },
  { id: "brass", label: "Brass" },
];

const MYC_FINISHES: ReadonlyArray<{ id: MyceliumFinish; label: string }> = [
  { id: "oled-prism", label: "OLED Prism" },
  { id: "mercury", label: "Mercury" },
  { id: "ember", label: "Ember" },
];

function normalizeMode(raw: string): ResonatorMode {
  return raw === "mycelium" ? "mycelium" : "ferrofluid";
}

function normalizeFerroFinish(raw: string): ResonatorFinish {
  if (raw === "oled-prism" || raw === "chrome" || raw === "brass") return raw;
  return "obsidian";
}

function normalizeMycFinish(raw: string): MyceliumFinish {
  if (raw === "mercury" || raw === "ember") return raw;
  return "oled-prism";
}

function normalizeAperture(raw: string): MetalAperture {
  if (raw === "active" || raw === "private-agents") return raw;
  return "all";
}

export function ResonatorVignette({ observer, compact, onControls }: VizComponentProps) {
  const [mode, setMode] = React.useState<ResonatorMode>(() =>
    normalizeMode(artPref.get("resonator_mode", "ferrofluid")),
  );
  const [ferroFinish, setFerroFinish] = React.useState<ResonatorFinish>(() =>
    normalizeFerroFinish(artPref.get("resonator_finish", "obsidian")),
  );
  const [mycFinish, setMycFinish] = React.useState<MyceliumFinish>(() =>
    normalizeMycFinish(artPref.get("mycelium_finish", "oled-prism")),
  );
  const [aperture, setAperture] = React.useState<MetalAperture>(() =>
    normalizeAperture(artPref.get("metal_aperture", "all")),
  );
  const [autoOrbit, setAutoOrbit] = React.useState<boolean>(true);
  const [gpuError, setGpuError] = React.useState<string | null>(null);

  const stageRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const engineRef = React.useRef<AnyResonatorEngine | null>(null);
  const rectRef = React.useRef<{ left: number; top: number; width: number; height: number }>({
    left: 0,
    top: 0,
    width: 1,
    height: 1,
  });

  const modeRef = React.useRef(mode);
  const ferroFinishRef = React.useRef(ferroFinish);
  const mycFinishRef = React.useRef(mycFinish);
  const apertureRef = React.useRef(aperture);
  const orbitRef = React.useRef(autoOrbit);

  modeRef.current = mode;
  ferroFinishRef.current = ferroFinish;
  mycFinishRef.current = mycFinish;
  apertureRef.current = aperture;
  orbitRef.current = autoOrbit;

  const ptrRef = React.useRef<{ down: boolean; moved: boolean; lastX: number; lastY: number }>({
    down: false,
    moved: false,
    lastX: 0,
    lastY: 0,
  });

  const idleWhisper =
    mode === "ferrofluid"
      ? "All live events (open · private · DMs · agents) · drag to orbit · click to strike"
      : "All live events (open · private · DMs · agents) · move pointer to sculpt obsidian glass";

  const statsRef = React.useRef({
    total: 0,
    agents: 0,
    priv: 0,
    byLane: {
      message: 0,
      artifact: 0,
      reaction: 0,
      status: 0,
      agent: 0,
      private: 0,
      typing: 0,
      pulse: 0,
    },
    lastHeroAt: 0,
    lastHitAt: {
      message: 0,
      artifact: 0,
      reaction: 0,
      status: 0,
      agent: 0,
      private: 0,
      typing: 0,
      pulse: 0,
    },
    timestamps: [] as number[],
    lastWhisper: idleWhisper,
    dirty: false,
  });

  const whisperElRef = React.useRef<HTMLDivElement>(null);
  const countElRef = React.useRef<HTMLSpanElement>(null);
  const rateElRef = React.useRef<HTMLSpanElement>(null);
  const mixElRef = React.useRef<HTMLSpanElement>(null);
  const fpsElRef = React.useRef<HTMLSpanElement>(null);
  const laneCountElsRef = React.useRef<Record<string, HTMLElement | null>>({});
  const laneChipElsRef = React.useRef<Record<string, HTMLElement | null>>({});
  const pulseTimersRef = React.useRef<ReturnType<typeof setTimeout>[]>([]);
  const pulseCounterRef = React.useRef(0);

  const changeMode = React.useCallback((next: ResonatorMode) => {
    setMode(next);
    modeRef.current = next;
    artPref.set("resonator_mode", next);
  }, []);

  const changeFerroFinish = React.useCallback((next: ResonatorFinish) => {
    setFerroFinish(next);
    ferroFinishRef.current = next;
    artPref.set("resonator_finish", next);
    if (modeRef.current === "ferrofluid") {
      (engineRef.current as ResonatorWebGpuEngine | null)?.setOptions({ finish: next });
    }
  }, []);

  const changeMycFinish = React.useCallback((next: MyceliumFinish) => {
    setMycFinish(next);
    mycFinishRef.current = next;
    artPref.set("mycelium_finish", next);
    if (modeRef.current === "mycelium") {
      (engineRef.current as MyceliumWebGpuEngine | null)?.setOptions({ finish: next });
    }
  }, []);

  const changeAperture = React.useCallback((next: MetalAperture) => {
    setAperture(next);
    apertureRef.current = next;
    artPref.set("metal_aperture", next);
  }, []);

  const triggerPulse = React.useCallback(() => {
    for (const id of pulseTimersRef.current) clearTimeout(id);
    pulseTimersRef.current = [];
    const burst = modeRef.current === "ferrofluid" ? 7 : 6;
    for (let i = 0; i < burst; i++) {
      const id = setTimeout(() => {
        const idx = pulseCounterRef.current++;
        engineRef.current?.injectSignal(makeSyntheticPulse(idx));
      }, i * 95);
      pulseTimersRef.current.push(id);
    }
  }, []);

  const triggerSecondary = React.useCallback(() => {
    const eng = engineRef.current;
    if (modeRef.current === "ferrofluid") {
      setAutoOrbit((prev) => {
        const next = !prev;
        orbitRef.current = next;
        (eng as ResonatorWebGpuEngine | null)?.setOptions({ autoOrbit: next });
        return next;
      });
    } else {
      (eng as MyceliumWebGpuEngine | null)?.reseed();
    }
  }, []);

  // Mount the active Apple Metal WebGPU engine whenever `mode` switches (fresh <canvas key={mode}>)
  React.useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    let cancelled = false;
    let rafId = 0;
    let engine: AnyResonatorEngine | null = null;
    let ro: ResizeObserver | null = null;

    const updateSize = (eng: AnyResonatorEngine) => {
      const rect = stage.getBoundingClientRect();
      rectRef.current = {
        left: rect.left,
        top: rect.top,
        width: Math.max(1, rect.width),
        height: Math.max(1, rect.height),
      };
      eng.resize(rect.width || 960, rect.height || 600, window.devicePixelRatio || 1);
    };

    const createEngine = async (): Promise<AnyResonatorEngine> => {
      if (mode === "ferrofluid") {
        return ResonatorWebGpuEngine.create(canvas, {
          finish: ferroFinishRef.current,
          autoOrbit: orbitRef.current,
        });
      }
      return MyceliumWebGpuEngine.create(canvas, {
        finish: mycFinishRef.current,
      });
    };

    createEngine()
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

        let fpsFrames = 0;
        let fpsClock = performance.now();

        const tick = (now: number) => {
          if (cancelled) return;
          created.renderFrame(now);
          fpsFrames++;
          if (now - fpsClock >= 500) {
            const fps = Math.round((fpsFrames * 1000) / (now - fpsClock));
            if (fpsElRef.current) fpsElRef.current.textContent = `${fps} FPS`;
            fpsFrames = 0;
            fpsClock = now;
          }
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
  }, [mode]);

  // Subscribe to the FULL live relay stream (open, private, encrypted DMs, ephemeral, agent turns)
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

        st.total++;
        st.byLane[sig.lane]++;
        st.lastHitAt[sig.lane] = now;
        if (sig.isAgent) st.agents++;
        if (sig.isPrivate) st.priv++;
        st.timestamps.push(now);

        // Hold Hero events (Message, Artifact, Reaction, Status, Private/DM, Agent) in the
        // whisper line for at least 4.5s so 50+/s Presence never overwrites them
        if (sig.priority === "hero") {
          st.lastHeroAt = now;
          st.lastWhisper = `kind ${e.kind} · ${sig.label}`;
          st.dirty = true;
        } else if (now - st.lastHeroAt > 4500) {
          st.lastWhisper = `kind ${e.kind} · ${sig.label}`;
          st.dirty = true;
        }
      }
      if (st.timestamps.length > 600) {
        st.timestamps.splice(0, st.timestamps.length - 600);
      }
    });
    return unsubscribe;
  }, [observer]);

  // Low-frequency DOM-ref telemetry refresh (250ms, zero React re-renders)
  React.useEffect(() => {
    const lanes = [
      "message",
      "artifact",
      "reaction",
      "status",
      "private",
      "agent",
      "typing",
      "pulse",
    ] as const;
    const flush = () => {
      const st = statsRef.current;
      const now = Date.now();
      const cutoff = now - 10_000;
      let i = 0;
      while (i < st.timestamps.length && st.timestamps[i] < cutoff) i++;
      if (i > 0) st.timestamps.splice(0, i);

      const ratePerSec = st.timestamps.length / 10;
      if (countElRef.current) {
        countElRef.current.textContent =
          st.total === 1 ? "1 event" : `${st.total.toLocaleString()} events`;
      }
      if (rateElRef.current) {
        rateElRef.current.textContent =
          ratePerSec >= 10
            ? `${Math.round(ratePerSec)}/s`
            : ratePerSec > 0
              ? `${ratePerSec.toFixed(1)}/s`
              : "quiet";
      }
      if (mixElRef.current) {
        mixElRef.current.textContent = `${st.agents.toLocaleString()} agent · ${st.priv.toLocaleString()} priv`;
      }
      for (const lane of lanes) {
        const numEl = laneCountElsRef.current[lane];
        if (numEl) numEl.textContent = String(st.byLane[lane]);
        const chipEl = laneChipElsRef.current[lane];
        if (chipEl) {
          const lit = now - st.lastHitAt[lane] < 1400;
          chipEl.classList.toggle("is-lit", lit);
        }
      }
      if (st.dirty && whisperElRef.current) {
        whisperElRef.current.textContent = st.lastWhisper;
        st.dirty = false;
      }
    };
    flush();
    const timer = window.setInterval(flush, 250);
    return () => window.clearInterval(timer);
  }, []);

  // Scoped keyboard shortcuts: M = toggle Ferrofluid/Mycelium, Space = Pulse, O = Orbit, R = Reseed
  React.useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (!isEventInPluginScope(ev, stageRef.current)) return;
      if (isEditableTarget(ev.target)) return;
      if (ev.key === " " || ev.code === "Space") {
        ev.preventDefault();
        triggerPulse();
      } else if (ev.key === "m" || ev.key === "M") {
        ev.preventDefault();
        changeMode(modeRef.current === "ferrofluid" ? "mycelium" : "ferrofluid");
      } else if (modeRef.current === "ferrofluid" && (ev.key === "o" || ev.key === "O")) {
        ev.preventDefault();
        triggerSecondary();
      } else if (modeRef.current === "mycelium" && (ev.key === "r" || ev.key === "R")) {
        ev.preventDefault();
        triggerSecondary();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [changeMode, triggerPulse, triggerSecondary]);

  // Publish Resonator controls (with prominent Ferrofluid | Mycelium mode toggle) into top bar
  React.useEffect(() => {
    if (!onControls) return;
    onControls(
      <div className="bv-rain-controls">
        <div className="bv-seg" role="group" aria-label="Resonator form">
          <button
            type="button"
            className={`bv-seg-btn${mode === "ferrofluid" ? " is-active" : ""}`}
            title="3D raymarched obsidian ferrofluid sculpture (M)"
            onClick={() => changeMode("ferrofluid")}
          >
            Ferrofluid
          </button>
          <button
            type="button"
            className={`bv-seg-btn${mode === "mycelium" ? " is-active" : ""}`}
            title="Sculpted OLED liquid-black glass relief driven by 180k compute agents (M)"
            onClick={() => changeMode("mycelium")}
          >
            Mycelium
          </button>
        </div>

        {mode === "ferrofluid" ? (
          <div className="bv-seg" role="group" aria-label="Ferrofluid finish">
            {FERRO_FINISHES.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`bv-seg-btn${ferroFinish === f.id ? " is-active" : ""}`}
                onClick={() => changeFerroFinish(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="bv-seg" role="group" aria-label="Glass finish">
            {MYC_FINISHES.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`bv-seg-btn${mycFinish === f.id ? " is-active" : ""}`}
                onClick={() => changeMycFinish(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        <div className="bv-seg" role="group" aria-label="Live aperture">
          {(
            [
              ["all", "All live", "Every live event hitting the stream: open, private, encrypted DMs, ephemeral & agents"],
              ["active", "Active", "Messages, private/DMs, typing, reactions & agent turns (hides routine presence)"],
              ["private-agents", "Priv + Agents", "Focus on private channels, encrypted DMs, and agent activity"],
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

        {mode === "ferrofluid" ? (
          <button
            type="button"
            className={`bv-btn${autoOrbit ? " is-active" : ""}`}
            onClick={triggerSecondary}
            title="Toggle gentle 3D camera orbit (O)"
          >
            {autoOrbit ? "Orbiting" : "Orbit"}
          </button>
        ) : (
          <button
            type="button"
            className="bv-btn"
            onClick={triggerSecondary}
            title="Reseed the sculpted obsidian glass chambers (R)"
          >
            Reseed
          </button>
        )}

        <button
          type="button"
          className="bv-btn"
          onClick={triggerPulse}
          title="Send a local multi-lane test pulse without affecting relay counts (Space)"
        >
          Pulse
        </button>
      </div>,
    );
    return () => onControls(null);
  }, [
    onControls,
    mode,
    ferroFinish,
    mycFinish,
    aperture,
    autoOrbit,
    changeMode,
    changeFerroFinish,
    changeMycFinish,
    changeAperture,
    triggerSecondary,
    triggerPulse,
  ]);

  const pointerUv = React.useCallback((ev: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = rectRef.current;
    const u = (ev.clientX - r.left) / Math.max(1, r.width);
    const v = (ev.clientY - r.top) / Math.max(1, r.height);
    return [Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, v))];
  }, []);

  const onPointerDown = React.useCallback(
    (ev: React.PointerEvent<HTMLCanvasElement>) => {
      const [u, v] = pointerUv(ev);
      ptrRef.current = { down: true, moved: false, lastX: u, lastY: v };
      const eng = engineRef.current;
      if (!eng) return;
      if (modeRef.current === "ferrofluid") {
        (eng as ResonatorWebGpuEngine).setPointerMagnet(u, v, true);
      } else {
        (eng as MyceliumWebGpuEngine).setPointerAttractor(u, v, true);
      }
    },
    [pointerUv],
  );

  const onPointerMove = React.useCallback(
    (ev: React.PointerEvent<HTMLCanvasElement>) => {
      const [u, v] = pointerUv(ev);
      const p = ptrRef.current;
      const du = u - p.lastX;
      const dv = v - p.lastY;
      const eng = engineRef.current;
      if (!eng) return;

      if (modeRef.current === "ferrofluid") {
        if (p.down) {
          if (Math.hypot(du, dv) > 0.002) p.moved = true;
          (eng as ResonatorWebGpuEngine).orbitBy(-du * 3.8, dv * 2.6);
        } else {
          (eng as ResonatorWebGpuEngine).setPointerMagnet(u, v, true);
        }
      } else {
        (eng as MyceliumWebGpuEngine).setPointerAttractor(u, v, true);
      }
      p.lastX = u;
      p.lastY = v;
    },
    [pointerUv],
  );

  const onPointerUp = React.useCallback(() => {
    const p = ptrRef.current;
    if (modeRef.current === "ferrofluid" && p.down && !p.moved) {
      (engineRef.current as ResonatorWebGpuEngine | null)?.strikeAtPointer();
    }
    p.down = false;
    p.moved = false;
  }, []);

  const onPointerLeave = React.useCallback(() => {
    ptrRef.current.down = false;
    ptrRef.current.moved = false;
    const eng = engineRef.current;
    if (!eng) return;
    if (modeRef.current === "ferrofluid") {
      (eng as ResonatorWebGpuEngine).setPointerMagnet(0.5, 0.5, false);
    } else {
      (eng as MyceliumWebGpuEngine).setPointerAttractor(0.5, 0.5, false);
    }
  }, []);

  const adapterLabel = getWebGpuAdapterLabel() ?? "Metal WebGPU";

  return (
    <div
      ref={stageRef}
      className={`bv-rain-stage bv-metal-stage${compact ? " is-compact" : ""}`}
      tabIndex={0}
      aria-label="Resonator — Apple Metal WebGPU obsidian ferrofluid and sculpted glass relief driven by all live relay events"
    >
      <canvas
        key={mode}
        ref={canvasRef}
        className="bv-rain-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerLeave}
      />

      {gpuError ? (
        <div className="bv-rain-error">{gpuError}</div>
      ) : (
        <>
          <div className="bv-rain-hud bv-rain-hud-tl" aria-live="off">
            <div ref={whisperElRef} className="bv-rain-whisper">
              {idleWhisper}
            </div>
            {!compact && (
              <div className="bv-rain-legend" aria-label="Live event mix">
                {(
                  [
                    ["message", "is-message", "Msg"],
                    ["artifact", "is-artifact", "Art"],
                    ["reaction", "is-reaction", "React"],
                    ["status", "is-status", "Status"],
                    ["private", "is-private", "Priv"],
                    ["agent", "is-agent", "Agent"],
                    ["typing", "is-typing", "Typ"],
                    ["pulse", "is-presence", "Pres"],
                  ] as const
                ).map(([lane, dotCls, label]) => (
                  <span
                    key={lane}
                    className="bv-mix-chip"
                    ref={(el) => {
                      laneChipElsRef.current[lane] = el;
                    }}
                  >
                    <i className={`bv-rain-dot ${dotCls}`} />
                    {label}
                    <b
                      ref={(el) => {
                        laneCountElsRef.current[lane] = el;
                      }}
                    >
                      0
                    </b>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="bv-rain-hud bv-rain-hud-br" aria-live="off">
            <span ref={countElRef}>0 events</span>
            <span className="bv-rain-sep">·</span>
            <span ref={rateElRef}>quiet</span>
            {!compact && (
              <>
                <span className="bv-rain-sep">·</span>
                <span ref={mixElRef}>0 agent · 0 priv</span>
                <span className="bv-rain-sep">·</span>
                <span ref={fpsElRef}>-- FPS</span>
                <span className="bv-rain-sep">·</span>
                <span className="bv-rain-hw">{adapterLabel}</span>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
