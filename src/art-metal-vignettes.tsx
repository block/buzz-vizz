// Live Apple Metal / WebGPU visualization vignettes for Buzz Vizz:
//   - ResonatorVignette (Ferrofluid Resonator — 3D SDF raymarched liquid obsidian)
//   - FluidVignette     (Ink & Gold Fluid — 2D Navier-Stokes PDE + 2.5D silk relief)
//   - PrismVignette     (Prism Caustics — refracted-triangle Jacobian Cauchy dispersion)
//   - MyceliumVignette  (Living Mycelium — 220k-agent GPU compute vascular network)
//
// All four open the full live relay aperture (open channels, private channels,
// encrypted DMs kind:1059, ephemeral signals, and agent turns) via observer.subscribeLive
// with zero React re-renders inside rAF or event ingestion and strictly anonymized
// private/DM HUD readouts.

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
import { FluidWebGpuEngine, type FluidPalette } from "./art-fluid-webgpu";
import { PrismWebGpuEngine, type PrismMode } from "./art-prism-webgpu";
import { MyceliumWebGpuEngine, type MyceliumPalette } from "./art-mycelium-webgpu";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import { getWebGpuAdapterLabel } from "./webgpu-support";

type MetalVizKind = "resonator" | "fluid" | "prism" | "mycelium";

interface AnyMetalEngine {
  resize(cssW: number, cssH: number, dpr: number): void;
  injectSignal(sig: ClassifiedSignal): void;
  renderFrame(nowMs: number): void;
  getLastFrameMs(): number;
  destroy(): void;
}

interface PresetOption {
  id: string;
  label: string;
}

interface MetalVizSpec {
  kind: MetalVizKind;
  ariaLabel: string;
  idleWhisper: string;
  prefPresetKey: string;
  prefApertureKey: string;
  defaultPreset: string;
  presetGroupLabel: string;
  presets: readonly PresetOption[];
  secondaryAction?: {
    label: string;
    activeLabel?: string;
    title: string;
    hotkey: string;
  };
}

const RESONATOR_SPEC: MetalVizSpec = {
  kind: "resonator",
  ariaLabel: "Ferrofluid Resonator — WebGPU 3D liquid obsidian sculpture driven by all live relay events",
  idleWhisper: "Listening to all live events (open · private · DMs · agents) · drag to orbit · click to strike",
  prefPresetKey: "resonator_finish",
  prefApertureKey: "metal_aperture",
  defaultPreset: "obsidian",
  presetGroupLabel: "Ferrofluid finish",
  presets: [
    { id: "obsidian", label: "Obsidian" },
    { id: "chrome", label: "Chrome" },
    { id: "brass", label: "Brass" },
  ],
  secondaryAction: {
    label: "Orbit",
    activeLabel: "Orbiting",
    title: "Toggle gentle 3D camera orbit (O)",
    hotkey: "o",
  },
};

const FLUID_SPEC: MetalVizSpec = {
  kind: "fluid",
  ariaLabel: "Ink & Gold Fluid — WebGPU Navier-Stokes silk fluid driven by all live relay events",
  idleWhisper: "Listening to all live events (open · private · DMs · agents) · drag to stir silk",
  prefPresetKey: "fluid_palette",
  prefApertureKey: "metal_aperture",
  defaultPreset: "gold-ink",
  presetGroupLabel: "Fluid palette",
  presets: [
    { id: "gold-ink", label: "Gold & Ink" },
    { id: "sumi", label: "Sumi-e" },
    { id: "aurora", label: "Aurora" },
  ],
  secondaryAction: {
    label: "Clear",
    title: "Clear fluid canvas (C)",
    hotkey: "c",
  },
};

const PRISM_SPEC: MetalVizSpec = {
  kind: "prism",
  ariaLabel: "Optical Prism Caustics — WebGPU refracted spectral light driven by all live relay events",
  idleWhisper: "Listening to all live events (open · private · DMs · agents) · move pointer to bend light",
  prefPresetKey: "prism_mode",
  prefApertureKey: "metal_aperture",
  defaultPreset: "spectrum",
  presetGroupLabel: "Optical glass",
  presets: [
    { id: "spectrum", label: "Spectrum" },
    { id: "champagne", label: "Champagne" },
    { id: "ice", label: "Ice" },
  ],
};

const MYCELIUM_SPEC: MetalVizSpec = {
  kind: "mycelium",
  ariaLabel: "Living Mycelium — WebGPU 220k-agent filament network driven by all live relay events",
  idleWhisper: "Listening to all live events (open · private · DMs · agents) · move pointer to attract filaments",
  prefPresetKey: "mycelium_palette",
  prefApertureKey: "metal_aperture",
  defaultPreset: "gilded",
  presetGroupLabel: "Filament palette",
  presets: [
    { id: "gilded", label: "Gilded" },
    { id: "biolume", label: "Biolume" },
    { id: "alabaster", label: "Alabaster" },
  ],
  secondaryAction: {
    label: "Reseed",
    title: "Reseed 220k compute filaments (R)",
    hotkey: "r",
  },
};

function normalizeAperture(raw: string): MetalAperture {
  if (raw === "active" || raw === "private-agents") return raw;
  return "all";
}

function normalizePreset(spec: MetalVizSpec, raw: string): string {
  return spec.presets.some((p) => p.id === raw) ? raw : spec.defaultPreset;
}

function MetalStage({
  spec,
  observer,
  compact,
  onControls,
}: VizComponentProps & { spec: MetalVizSpec }) {
  const [preset, setPreset] = React.useState<string>(() =>
    normalizePreset(spec, artPref.get(spec.prefPresetKey, spec.defaultPreset)),
  );
  const [aperture, setAperture] = React.useState<MetalAperture>(() =>
    normalizeAperture(artPref.get(spec.prefApertureKey, "all")),
  );
  const [autoOrbit, setAutoOrbit] = React.useState<boolean>(true);
  const [gpuError, setGpuError] = React.useState<string | null>(null);

  const stageRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const engineRef = React.useRef<AnyMetalEngine | null>(null);
  const rectRef = React.useRef<{ left: number; top: number; width: number; height: number }>({
    left: 0,
    top: 0,
    width: 1,
    height: 1,
  });

  const presetRef = React.useRef(preset);
  const apertureRef = React.useRef(aperture);
  const orbitRef = React.useRef(autoOrbit);
  presetRef.current = preset;
  apertureRef.current = aperture;
  orbitRef.current = autoOrbit;

  // Pointer drag state
  const ptrRef = React.useRef<{ down: boolean; moved: boolean; lastX: number; lastY: number }>({
    down: false,
    moved: false,
    lastX: 0,
    lastY: 0,
  });

  // Zero-re-render telemetry refs
  const statsRef = React.useRef({
    total: 0,
    agents: 0,
    priv: 0,
    timestamps: [] as number[],
    lastWhisper: spec.idleWhisper,
    dirty: false,
  });
  const whisperElRef = React.useRef<HTMLDivElement>(null);
  const countElRef = React.useRef<HTMLSpanElement>(null);
  const rateElRef = React.useRef<HTMLSpanElement>(null);
  const mixElRef = React.useRef<HTMLSpanElement>(null);
  const fpsElRef = React.useRef<HTMLSpanElement>(null);
  const pulseTimersRef = React.useRef<ReturnType<typeof setTimeout>[]>([]);
  const pulseCounterRef = React.useRef(0);

  const changePreset = React.useCallback(
    (next: string) => {
      setPreset(next);
      presetRef.current = next;
      artPref.set(spec.prefPresetKey, next);
      const eng = engineRef.current;
      if (!eng) return;
      if (spec.kind === "resonator") {
        (eng as ResonatorWebGpuEngine).setOptions({ finish: next as ResonatorFinish });
      } else if (spec.kind === "fluid") {
        (eng as FluidWebGpuEngine).setOptions({ palette: next as FluidPalette });
      } else if (spec.kind === "prism") {
        (eng as PrismWebGpuEngine).setOptions({ mode: next as PrismMode });
      } else {
        (eng as MyceliumWebGpuEngine).setOptions({ palette: next as MyceliumPalette });
      }
    },
    [spec.kind, spec.prefPresetKey],
  );

  const changeAperture = React.useCallback(
    (next: MetalAperture) => {
      setAperture(next);
      apertureRef.current = next;
      artPref.set(spec.prefApertureKey, next);
    },
    [spec.prefApertureKey],
  );

  const triggerPulse = React.useCallback(() => {
    for (const id of pulseTimersRef.current) clearTimeout(id);
    pulseTimersRef.current = [];
    const burst = spec.kind === "resonator" ? 7 : 6;
    for (let i = 0; i < burst; i++) {
      const id = setTimeout(() => {
        const idx = pulseCounterRef.current++;
        engineRef.current?.injectSignal(makeSyntheticPulse(idx));
      }, i * 95);
      pulseTimersRef.current.push(id);
    }
  }, [spec.kind]);

  const triggerSecondary = React.useCallback(() => {
    const eng = engineRef.current;
    if (spec.kind === "resonator") {
      setAutoOrbit((prev) => {
        const next = !prev;
        orbitRef.current = next;
        (eng as ResonatorWebGpuEngine | null)?.setOptions({ autoOrbit: next });
        return next;
      });
    } else if (spec.kind === "fluid") {
      (eng as FluidWebGpuEngine | null)?.clearFluid();
    } else if (spec.kind === "mycelium") {
      (eng as MyceliumWebGpuEngine | null)?.reseed();
    }
  }, [spec.kind]);

  // Initialize Apple Metal WebGPU engine once on mount
  React.useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    let cancelled = false;
    let rafId = 0;
    let engine: AnyMetalEngine | null = null;
    let ro: ResizeObserver | null = null;

    const updateSize = (eng: AnyMetalEngine) => {
      const rect = stage.getBoundingClientRect();
      rectRef.current = {
        left: rect.left,
        top: rect.top,
        width: Math.max(1, rect.width),
        height: Math.max(1, rect.height),
      };
      eng.resize(rect.width || 960, rect.height || 600, window.devicePixelRatio || 1);
    };

    const createEngine = async (): Promise<AnyMetalEngine> => {
      if (spec.kind === "resonator") {
        return ResonatorWebGpuEngine.create(canvas, {
          finish: presetRef.current as ResonatorFinish,
          autoOrbit: orbitRef.current,
        });
      }
      if (spec.kind === "fluid") {
        return FluidWebGpuEngine.create(canvas, {
          palette: presetRef.current as FluidPalette,
        });
      }
      if (spec.kind === "prism") {
        return PrismWebGpuEngine.create(canvas, {
          mode: presetRef.current as PrismMode,
        });
      }
      return MyceliumWebGpuEngine.create(canvas, {
        palette: presetRef.current as MyceliumPalette,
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
  }, [spec.kind]);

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
        if (sig.isAgent) st.agents++;
        if (sig.isPrivate) st.priv++;
        st.timestamps.push(now);
        st.lastWhisper = `kind ${e.kind} · ${sig.label}`;
        st.dirty = true;
      }
      if (st.timestamps.length > 600) {
        st.timestamps.splice(0, st.timestamps.length - 600);
      }
    });
    return unsubscribe;
  }, [observer]);

  // Low-frequency DOM-ref telemetry refresh (350ms, zero React re-renders)
  React.useEffect(() => {
    const flush = () => {
      const st = statsRef.current;
      const cutoff = Date.now() - 10_000;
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
      if (st.dirty && whisperElRef.current) {
        whisperElRef.current.textContent = st.lastWhisper;
        st.dirty = false;
      }
    };
    flush();
    const timer = window.setInterval(flush, 350);
    return () => window.clearInterval(timer);
  }, []);

  // Scoped keyboard shortcuts (Space = pulse, plus view-specific hotkey)
  React.useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (!isEventInPluginScope(ev, stageRef.current)) return;
      if (isEditableTarget(ev.target)) return;
      if (ev.key === " " || ev.code === "Space") {
        ev.preventDefault();
        triggerPulse();
      } else if (spec.secondaryAction && ev.key.toLowerCase() === spec.secondaryAction.hotkey) {
        ev.preventDefault();
        triggerSecondary();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [spec.secondaryAction, triggerPulse, triggerSecondary]);

  // Publish compact controls into Buzz Vizz's top header bar
  React.useEffect(() => {
    if (!onControls) return;
    const sec = spec.secondaryAction;
    const secLabel =
      sec && spec.kind === "resonator"
        ? autoOrbit
          ? sec.activeLabel ?? sec.label
          : sec.label
        : sec?.label;

    onControls(
      <div className="bv-rain-controls">
        <div className="bv-seg" role="group" aria-label={spec.presetGroupLabel}>
          {spec.presets.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`bv-seg-btn${preset === p.id ? " is-active" : ""}`}
              onClick={() => changePreset(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>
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
        {sec && secLabel && (
          <button
            type="button"
            className={`bv-btn${spec.kind === "resonator" && autoOrbit ? " is-active" : ""}`}
            onClick={triggerSecondary}
            title={sec.title}
          >
            {secLabel}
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
    spec.kind,
    spec.presetGroupLabel,
    spec.presets,
    spec.secondaryAction,
    preset,
    aperture,
    autoOrbit,
    changePreset,
    changeAperture,
    triggerSecondary,
    triggerPulse,
  ]);

  // Tactile pointer interaction customized per Metal simulation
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
      if (spec.kind === "resonator") {
        (eng as ResonatorWebGpuEngine).setPointerMagnet(u, v, true);
      } else if (spec.kind === "prism") {
        (eng as PrismWebGpuEngine).setPointerLens(u, v, true);
        eng.injectSignal({
          lane: "message",
          r: 1.05, g: 1.04, b: 1.14,
          energy: 0.92,
          seedX: u, seedY: v,
          dirX: 0, dirY: 0, dirZ: 1,
          isPrivate: false, isAgent: false, label: "Touch",
        });
      } else if (spec.kind === "mycelium") {
        (eng as MyceliumWebGpuEngine).setPointerAttractor(u, v, true);
      }
    },
    [pointerUv, spec.kind],
  );

  const onPointerMove = React.useCallback(
    (ev: React.PointerEvent<HTMLCanvasElement>) => {
      const [u, v] = pointerUv(ev);
      const p = ptrRef.current;
      const du = u - p.lastX;
      const dv = v - p.lastY;
      const eng = engineRef.current;
      if (!eng) return;

      if (spec.kind === "resonator") {
        if (p.down) {
          if (Math.hypot(du, dv) > 0.002) p.moved = true;
          (eng as ResonatorWebGpuEngine).orbitBy(-du * 3.8, dv * 2.6);
        } else {
          (eng as ResonatorWebGpuEngine).setPointerMagnet(u, v, true);
        }
      } else if (spec.kind === "fluid") {
        if (p.down || Math.hypot(du, dv) > 0.004) {
          (eng as FluidWebGpuEngine).stirPointer(u, v, du * (p.down ? 1.5 : 0.7), dv * (p.down ? 1.5 : 0.7));
        }
      } else if (spec.kind === "prism") {
        (eng as PrismWebGpuEngine).setPointerLens(u, v, true);
      } else if (spec.kind === "mycelium") {
        (eng as MyceliumWebGpuEngine).setPointerAttractor(u, v, true);
      }
      p.lastX = u;
      p.lastY = v;
    },
    [pointerUv, spec.kind],
  );

  const onPointerUp = React.useCallback(() => {
    const p = ptrRef.current;
    if (spec.kind === "resonator" && p.down && !p.moved) {
      (engineRef.current as ResonatorWebGpuEngine | null)?.strikeAtPointer();
    }
    p.down = false;
    p.moved = false;
  }, [spec.kind]);

  const onPointerLeave = React.useCallback(() => {
    ptrRef.current.down = false;
    ptrRef.current.moved = false;
    const eng = engineRef.current;
    if (!eng) return;
    if (spec.kind === "resonator") {
      (eng as ResonatorWebGpuEngine).setPointerMagnet(0.5, 0.5, false);
    } else if (spec.kind === "prism") {
      (eng as PrismWebGpuEngine).setPointerLens(0.5, 0.5, false);
    } else if (spec.kind === "mycelium") {
      (eng as MyceliumWebGpuEngine).setPointerAttractor(0.5, 0.5, false);
    }
  }, [spec.kind]);

  const adapterLabel = getWebGpuAdapterLabel() ?? "Metal WebGPU";

  return (
    <div
      ref={stageRef}
      className={`bv-rain-stage bv-metal-stage${compact ? " is-compact" : ""}`}
      tabIndex={0}
      aria-label={spec.ariaLabel}
    >
      <canvas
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
              {spec.idleWhisper}
            </div>
            {!compact && (
              <div className="bv-rain-legend">
                <span><i className="bv-rain-dot is-agent" />Agent</span>
                <span><i className="bv-rain-dot is-private" />Private / DM</span>
                <span><i className="bv-rain-dot is-message" />Message</span>
                <span><i className="bv-rain-dot is-typing" />Ephemeral</span>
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

export function ResonatorVignette(props: VizComponentProps) {
  return <MetalStage {...props} spec={RESONATOR_SPEC} />;
}

export function FluidVignette(props: VizComponentProps) {
  return <MetalStage {...props} spec={FLUID_SPEC} />;
}

export function PrismVignette(props: VizComponentProps) {
  return <MetalStage {...props} spec={PRISM_SPEC} />;
}

export function MyceliumVignette(props: VizComponentProps) {
  return <MetalStage {...props} spec={MYCELIUM_SPEC} />;
}
