// Unified Apple Metal / WebGPU Resonator visualization for Buzz Vizz.
// Offers a live toggle between two sculptural Metal shaders fed from
// the full live relay aperture (open channels, private channels, encrypted DMs
// kind:1059, ephemeral signals, and agent turns):
//   1. Ferrofluid — 3D SDF raymarched obsidian liquid-metal sculpture
//   2. Mycelium   — 220k-agent luminous silver-white Physarum vascular labyrinth
//
// Features a Spatial Synaptic Telemetry Deck (live dual-trace phosphor
// oscilloscope, 3-row rolling signal tape, 8-band vertical VU spectrum deck
// with peak hold, expressive rate readout, Cinema HUD toggle, and an
// architectural "How It Works" Field-Guide overlay).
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
  type SignalLane,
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

interface LaneMeta {
  lane: SignalLane;
  code: string;
  name: string;
  color: string;
  tier: "HERO" | "ATTN";
  kinds: string;
  ferroEffect: string;
  mycEffect: string;
}

const LANE_SPEC: ReadonlyArray<LaneMeta> = [
  {
    lane: "message",
    code: "MSG",
    name: "Messages",
    color: "#edf2ff",
    tier: "HERO",
    kinds: "9 · 1 · 40003 · 40099",
    ferroEffect: "Tall luminous white-silver liquid spires with slow viscous hold",
    mycEffect: "Bright pearl-white capillary waves surging outward along veins",
  },
  {
    lane: "artifact",
    code: "ART",
    name: "Artifacts & Canvas",
    color: "#38a8ff",
    tier: "HERO",
    kinds: "45010 · 40100 · 1063 · 30023",
    ferroEffect: "Broad cobalt harmonic ridges & sweeping spherical surface ripples",
    mycEffect: "Wide electric ice-cyan neural pulses & new vascular branch hubs",
  },
  {
    lane: "reaction",
    code: "RCT",
    name: "Reactions",
    color: "#ff8b2b",
    tier: "HERO",
    kinds: "7",
    ferroEffect: "Warm tangerine-amber crisp harmonic sparks on the liquid crown",
    mycEffect: "Amber-gold shimmer flashes racing through local filament junctions",
  },
  {
    lane: "status",
    code: "STS",
    name: "Status & Members",
    color: "#ffd266",
    tier: "HERO",
    kinds: "30315 · 9000 · 0 · 39005",
    ferroEffect: "Champagne-gold crests marking status updates, joins & profile shifts",
    mycEffect: "Pale ivory-gold ripples gently braiding nearby vascular loops",
  },
  {
    lane: "private",
    code: "PRV",
    name: "Private & DMs",
    color: "#a86bff",
    tier: "HERO",
    kinds: "1059 · private channels",
    ferroEffect: "Deep moonlit-amethyst viscous swells (strictly anonymous)",
    mycEffect: "Violet capillary pulses along the web (zero metadata ever shown)",
  },
  {
    lane: "agent",
    code: "AGT",
    name: "Agent Turns",
    color: "#f5b942",
    tier: "HERO",
    kinds: "44200 · 30177 · 430xx · 460xx",
    ferroEffect: "High-energy 24k gold-leaf resonant peaks & long harmonic ripples",
    mycEffect: "Warm gold-leaf neural impulses pulling fresh filament bridges",
  },
  {
    lane: "typing",
    code: "TYP",
    name: "Typing",
    color: "#38e8ff",
    tier: "ATTN",
    kinds: "20002",
    ferroEffect: "Attenuated cyan micro-tremor (rate-limited ~380ms, 1 capped slot)",
    mycEffect: "Whisper-soft peripheral tension (never overrides Hero impulses)",
  },
  {
    lane: "pulse",
    code: "PRS",
    name: "Presence",
    color: "#6aa0ff",
    tier: "ATTN",
    kinds: "20001 · 20003",
    ferroEffect: "Heavily damped deep-blue background breath (~900ms cooldown)",
    mycEffect: "Subtle ambient drift only — prevents 70%+ Presence from dominating",
  },
];

const LANE_COLOR_MAP: Record<SignalLane, string> = {
  message: "#edf2ff",
  artifact: "#38a8ff",
  reaction: "#ff8b2b",
  status: "#ffd266",
  private: "#a86bff",
  agent: "#f5b942",
  typing: "#38e8ff",
  pulse: "#6aa0ff",
};

const FERRO_FINISHES: ReadonlyArray<{ id: ResonatorFinish; label: string }> = [
  { id: "obsidian", label: "Obsidian" },
  { id: "oled-prism", label: "OLED Prism" },
  { id: "chrome", label: "Chrome" },
  { id: "brass", label: "Brass" },
];

const MYC_FINISHES: ReadonlyArray<{ id: MyceliumFinish; label: string }> = [
  { id: "silver", label: "Silver" },
  { id: "gilded", label: "Gilded" },
  { id: "biolume", label: "Biolume" },
];

const SCOPE_SAMPLES = 44;

interface TapeEntry {
  kind: number;
  label: string;
  color: string;
}

function normalizeMode(raw: string): ResonatorMode {
  return raw === "mycelium" ? "mycelium" : "ferrofluid";
}

function normalizeFerroFinish(raw: string): ResonatorFinish {
  if (raw === "oled-prism" || raw === "chrome" || raw === "brass") return raw;
  return "obsidian";
}

function normalizeMycFinish(raw: string): MyceliumFinish {
  if (raw === "gilded" || raw === "biolume") return raw;
  return "silver";
}

function normalizeAperture(raw: string): MetalAperture {
  if (raw === "active" || raw === "private-agents") return raw;
  return "all";
}

function formatCompactCount(n: number): string {
  if (n >= 100_000) return `${Math.round(n / 1000)}k`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function buildPolylinePoints(samples: number[], width: number, height: number, baselineY: number, scale: number): string {
  const n = samples.length;
  if (n < 2) return "";
  const stepX = width / (n - 1);
  let out = "";
  for (let i = 0; i < n; i++) {
    const x = (i * stepX).toFixed(1);
    const v = Math.min(1, Math.max(0, samples[i] * scale));
    const y = (baselineY - v * (height - 6)).toFixed(1);
    out += i === 0 ? `${x},${y}` : ` ${x},${y}`;
  }
  return out;
}

export function ResonatorVignette({ observer, compact, onControls }: VizComponentProps) {
  const [mode, setMode] = React.useState<ResonatorMode>(() =>
    normalizeMode(artPref.get("resonator_mode", "ferrofluid")),
  );
  const [ferroFinish, setFerroFinish] = React.useState<ResonatorFinish>(() =>
    normalizeFerroFinish(artPref.get("resonator_finish", "obsidian")),
  );
  const [mycFinish, setMycFinish] = React.useState<MyceliumFinish>(() =>
    normalizeMycFinish(artPref.get("mycelium_finish", "silver")),
  );
  const [aperture, setAperture] = React.useState<MetalAperture>(() =>
    normalizeAperture(artPref.get("metal_aperture", "all")),
  );
  const [autoOrbit, setAutoOrbit] = React.useState<boolean>(true);
  const [showGuide, setShowGuide] = React.useState<boolean>(false);
  const [cinemaHudHidden, setCinemaHudHidden] = React.useState<boolean>(false);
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

  const statsRef = React.useRef({
    total: 0,
    agents: 0,
    priv: 0,
    heroBucket: 0,
    ambBucket: 0,
    heroWave: new Array<number>(SCOPE_SAMPLES).fill(0),
    ambWave: new Array<number>(SCOPE_SAMPLES).fill(0),
    byLane: {
      message: 0,
      artifact: 0,
      reaction: 0,
      status: 0,
      agent: 0,
      private: 0,
      typing: 0,
      pulse: 0,
    } as Record<SignalLane, number>,
    vuLevel: {
      message: 0.08,
      artifact: 0.08,
      reaction: 0.08,
      status: 0.08,
      agent: 0.08,
      private: 0.08,
      typing: 0.08,
      pulse: 0.08,
    } as Record<SignalLane, number>,
    vuPeak: {
      message: 0.08,
      artifact: 0.08,
      reaction: 0.08,
      status: 0.08,
      agent: 0.08,
      private: 0.08,
      typing: 0.08,
      pulse: 0.08,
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
    tape: [
      { kind: 0, label: "Listening to full live relay stream…", color: "#edf2ff" },
      { kind: 0, label: "Messages · Artifacts · Reactions · Status · Private · Agents", color: "#38a8ff" },
      { kind: 0, label: "Press ? for Field Guide · H for Cinema Mode", color: "#a86bff" },
    ] as TapeEntry[],
    tapeDirty: false,
  });

  // Direct DOM refs for zero-re-render 10 Hz instrument deck refresh
  const heroPolyRef = React.useRef<SVGPolylineElement>(null);
  const ambPolyRef = React.useRef<SVGPolylineElement>(null);
  const tapePipRefs = React.useRef<Array<HTMLSpanElement | null>>([null, null, null]);
  const tapeKindRefs = React.useRef<Array<HTMLSpanElement | null>>([null, null, null]);
  const tapeLabelRefs = React.useRef<Array<HTMLSpanElement | null>>([null, null, null]);

  const vuColRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const vuFillRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const vuPeakRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const vuCountRefs = React.useRef<Record<string, HTMLSpanElement | null>>({});

  const rateNumRef = React.useRef<HTMLSpanElement>(null);
  const rateUnitRef = React.useRef<HTMLSpanElement>(null);
  const countElRef = React.useRef<HTMLSpanElement>(null);
  const mixElRef = React.useRef<HTMLSpanElement>(null);
  const fpsElRef = React.useRef<HTMLSpanElement>(null);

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
        const sig = makeSyntheticPulse(idx);
        engineRef.current?.injectSignal(sig);
        // Also kick the local VU meter & oscilloscope visually without altering relay event counts
        const st = statsRef.current;
        st.heroBucket = Math.min(4, st.heroBucket + 0.9);
        st.vuLevel[sig.lane] = Math.min(1, Math.max(st.vuLevel[sig.lane], 0.86));
        st.vuPeak[sig.lane] = Math.max(st.vuPeak[sig.lane], st.vuLevel[sig.lane]);
        st.lastHitAt[sig.lane] = Date.now();
      }, i * 95);
      pulseTimersRef.current.push(id);
    }
  }, []);

  const triggerOrbit = React.useCallback(() => {
    const eng = engineRef.current;
    if (modeRef.current === "ferrofluid") {
      setAutoOrbit((prev) => {
        const next = !prev;
        orbitRef.current = next;
        (eng as ResonatorWebGpuEngine | null)?.setOptions({ autoOrbit: next });
        return next;
      });
    }
  }, []);

  // Mount active Apple Metal WebGPU engine whenever `mode` switches (fresh <canvas key={mode}>)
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
            const ms = created.getLastFrameMs();
            if (fpsElRef.current) {
              fpsElRef.current.textContent = ms > 0.01 ? `${fps} FPS · ${ms.toFixed(1)}ms` : `${fps} FPS`;
            }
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

        // Kick the VU meter bar for this lane (Hero lanes kick boldly; Ambient gently)
        const kick = sig.priority === "hero" ? 0.62 + sig.energy * 0.22 : 0.14;
        st.vuLevel[sig.lane] = Math.min(1, st.vuLevel[sig.lane] + kick);
        if (st.vuLevel[sig.lane] > st.vuPeak[sig.lane]) {
          st.vuPeak[sig.lane] = st.vuLevel[sig.lane];
        }

        if (sig.priority === "hero") {
          st.heroBucket = Math.min(5, st.heroBucket + 0.72 + sig.energy * 0.35);
          st.lastHeroAt = now;
          st.tape.unshift({
            kind: e.kind,
            label: sig.label,
            color: LANE_COLOR_MAP[sig.lane],
          });
          if (st.tape.length > 3) st.tape.length = 3;
          st.tapeDirty = true;
        } else {
          st.ambBucket = Math.min(6, st.ambBucket + 0.18);
          // Only push ambient onto the tape if the channel has been quiet for >5s
          if (now - st.lastHeroAt > 5000 && st.tape[0]?.kind !== e.kind) {
            st.tape.unshift({
              kind: e.kind,
              label: sig.label,
              color: LANE_COLOR_MAP[sig.lane],
            });
            if (st.tape.length > 3) st.tape.length = 3;
            st.tapeDirty = true;
          }
        }
      }
      if (st.timestamps.length > 600) {
        st.timestamps.splice(0, st.timestamps.length - 600);
      }
    });
    return unsubscribe;
  }, [observer]);

  // 10 Hz direct DOM-ref telemetry deck update (zero React re-renders!)
  React.useEffect(() => {
    const flush = () => {
      const st = statsRef.current;
      const now = Date.now();
      const cutoff = now - 10_000;
      let i = 0;
      while (i < st.timestamps.length && st.timestamps[i] < cutoff) i++;
      if (i > 0) st.timestamps.splice(0, i);

      // Advance dual-trace oscilloscope ring buffers
      st.heroWave.shift();
      st.heroWave.push(Math.min(1, st.heroBucket * 0.45));
      st.heroBucket *= 0.25;

      st.ambWave.shift();
      st.ambWave.push(Math.min(1, st.ambBucket * 0.22));
      st.ambBucket *= 0.3;

      if (heroPolyRef.current) {
        heroPolyRef.current.setAttribute(
          "points",
          buildPolylinePoints(st.heroWave, 152, 44, 41, 1.0),
        );
      }
      if (ambPolyRef.current) {
        ambPolyRef.current.setAttribute(
          "points",
          buildPolylinePoints(st.ambWave, 152, 44, 41, 0.72),
        );
      }

      // Decay & paint 8-band vertical VU meters + peak ticks + counters
      for (const spec of LANE_SPEC) {
        const lane = spec.lane;
        const decay = spec.tier === "HERO" ? 0.86 : 0.78;
        st.vuLevel[lane] = Math.max(0.05, st.vuLevel[lane] * decay);
        st.vuPeak[lane] = Math.max(st.vuLevel[lane], st.vuPeak[lane] - 0.022);

        const fillEl = vuFillRefs.current[lane];
        if (fillEl) {
          fillEl.style.height = `${Math.round(st.vuLevel[lane] * 100)}%`;
        }
        const peakEl = vuPeakRefs.current[lane];
        if (peakEl) {
          peakEl.style.bottom = `${Math.min(96, Math.round(st.vuPeak[lane] * 100))}%`;
        }
        const countEl = vuCountRefs.current[lane];
        if (countEl) {
          countEl.textContent = formatCompactCount(st.byLane[lane]);
        }
        const colEl = vuColRefs.current[lane];
        if (colEl) {
          colEl.classList.toggle("is-lit", now - st.lastHitAt[lane] < 1300);
        }
      }

      // Refresh rolling 3-row signal tape
      if (st.tapeDirty) {
        for (let r = 0; r < 3; r++) {
          const entry = st.tape[r];
          const pip = tapePipRefs.current[r];
          const kindEl = tapeKindRefs.current[r];
          const labelEl = tapeLabelRefs.current[r];
          if (entry && pip && kindEl && labelEl) {
            pip.style.setProperty("--lane-col", entry.color);
            kindEl.textContent = entry.kind > 0 ? `K:${entry.kind}` : "SYS";
            labelEl.textContent = entry.label;
          }
        }
        st.tapeDirty = false;
      }

      // Expressive rate readout & odometer
      const ratePerSec = st.timestamps.length / 10;
      if (rateNumRef.current) {
        rateNumRef.current.textContent =
          ratePerSec >= 10
            ? ratePerSec.toFixed(0)
            : ratePerSec > 0
              ? ratePerSec.toFixed(1)
              : "0.0";
      }
      if (rateUnitRef.current) {
        rateUnitRef.current.textContent = ratePerSec > 0 ? "EV/S" : "QUIET";
      }
      if (countElRef.current) {
        countElRef.current.textContent = `${st.total.toLocaleString()} EV`;
      }
      if (mixElRef.current) {
        mixElRef.current.textContent = `${st.agents.toLocaleString()} AGT · ${st.priv.toLocaleString()} PRV`;
      }
    };

    flush();
    const timer = window.setInterval(flush, 100);
    return () => window.clearInterval(timer);
  }, []);

  // Scoped keyboard shortcuts: M = Form, Space = Pulse, O = Orbit, ? / I = Field Guide, H = Cinema HUD, Esc = Close Guide
  React.useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (!isEventInPluginScope(ev, stageRef.current)) return;
      if (isEditableTarget(ev.target)) return;
      if (ev.key === "Escape" && showGuide) {
        ev.preventDefault();
        setShowGuide(false);
        return;
      }
      if (ev.key === "?" || ev.key === "i" || ev.key === "I") {
        ev.preventDefault();
        setShowGuide((prev) => !prev);
      } else if (ev.key === "h" || ev.key === "H") {
        ev.preventDefault();
        setCinemaHudHidden((prev) => !prev);
      } else if (ev.key === " " || ev.code === "Space") {
        ev.preventDefault();
        triggerPulse();
      } else if (ev.key === "m" || ev.key === "M") {
        ev.preventDefault();
        changeMode(modeRef.current === "ferrofluid" ? "mycelium" : "ferrofluid");
      } else if (modeRef.current === "ferrofluid" && (ev.key === "o" || ev.key === "O")) {
        ev.preventDefault();
        triggerOrbit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [changeMode, triggerPulse, triggerOrbit, showGuide]);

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
            title="220k-agent luminous silver-white Physarum mycelium labyrinth (M)"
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
          <div className="bv-seg" role="group" aria-label="Mycelium palette">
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

        {mode === "ferrofluid" && (
          <button
            type="button"
            className={`bv-btn${autoOrbit ? " is-active" : ""}`}
            onClick={triggerOrbit}
            title="Toggle gentle 3D camera orbit (O)"
          >
            {autoOrbit ? "Orbiting" : "Orbit"}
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
    triggerOrbit,
    triggerPulse,
  ]);

  const pointerUv = React.useCallback((ev: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = rectRef.current;
    const u = (ev.clientX - r.left) / Math.max(1, r.width);
    const v = (ev.clientY - r.top) / Math.max(1, r.height);
    return [Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, v))];
  }, []);

  // Drag-to-orbit on Ferrofluid only (no cursor magnetic pull or hover distortion)
  const onPointerDown = React.useCallback(
    (ev: React.PointerEvent<HTMLCanvasElement>) => {
      if (modeRef.current !== "ferrofluid") return;
      const [u, v] = pointerUv(ev);
      ptrRef.current = { down: true, moved: false, lastX: u, lastY: v };
    },
    [pointerUv],
  );

  const onPointerMove = React.useCallback(
    (ev: React.PointerEvent<HTMLCanvasElement>) => {
      if (modeRef.current !== "ferrofluid") return;
      const p = ptrRef.current;
      if (!p.down) return;
      const [u, v] = pointerUv(ev);
      const du = u - p.lastX;
      const dv = v - p.lastY;
      const eng = engineRef.current as ResonatorWebGpuEngine | null;
      if (eng) {
        if (Math.hypot(du, dv) > 0.002) p.moved = true;
        eng.orbitBy(-du * 3.8, dv * 2.6);
      }
      p.lastX = u;
      p.lastY = v;
    },
    [pointerUv],
  );

  const onPointerUp = React.useCallback(() => {
    ptrRef.current.down = false;
    ptrRef.current.moved = false;
  }, []);

  const onPointerLeave = React.useCallback(() => {
    ptrRef.current.down = false;
    ptrRef.current.moved = false;
  }, []);

  const adapterLabel = getWebGpuAdapterLabel() ?? "Metal WebGPU";
  const formTag = mode === "ferrofluid" ? "01 · FERROFLUID" : "02 · MYCELIUM";
  const apertureTag = aperture === "all" ? "ALL LIVE" : aperture === "active" ? "ACTIVE" : "PRIV + AGT";
  const heroSpecs = LANE_SPEC.filter((s) => s.tier === "HERO");
  const attnSpecs = LANE_SPEC.filter((s) => s.tier === "ATTN");

  return (
    <div
      ref={stageRef}
      className={`bv-rain-stage bv-metal-stage${compact ? " is-compact" : ""}`}
      tabIndex={0}
      aria-label="Resonator — Apple Metal WebGPU ferrofluid and living Physarum mycelium driven by all live relay events"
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
          {/* Optical Corner Calibration Reticles */}
          <div
            className={`bv-deck-frame${cinemaHudHidden ? " is-hidden" : ""}`}
            aria-hidden="true"
          >
            <span className="bv-deck-corner tl" />
            <span className="bv-deck-corner tr" />
            <span className="bv-deck-corner bl" />
            <span className="bv-deck-corner br" />
          </div>

          {/* Top-Left: Synaptic ID Bar + Dual-Trace Oscilloscope + Rolling 3-Line Signal Tape */}
          <div
            className={`bv-deck-tl${cinemaHudHidden ? " is-hidden" : ""}`}
            aria-live="off"
          >
            <div className="bv-deck-idbar">
              <span className="bv-deck-beacon" />
              <strong>RESONATOR</strong>
              <em>//</em>
              <span>{formTag}</span>
              <em>·</em>
              <span>{apertureTag}</span>
            </div>

            <div className="bv-deck-scope-wrap">
              <svg
                className="bv-deck-scope"
                viewBox="0 0 152 44"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <line className="bv-deck-scope-grid" x1="0" y1="14" x2="152" y2="14" />
                <line className="bv-deck-scope-grid" x1="0" y1="28" x2="152" y2="28" />
                <line className="bv-deck-scope-grid" x1="0" y1="41" x2="152" y2="41" />
                <polyline ref={ambPolyRef} className="bv-deck-scope-ambient" points="0,41 152,41" />
                <polyline ref={heroPolyRef} className="bv-deck-scope-hero" points="0,41 152,41" />
              </svg>

              {!compact && (
                <div className="bv-deck-tape" aria-label="Live signal tape">
                  {[0, 1, 2].map((slot) => (
                    <div key={slot} className="bv-deck-tape-row" data-slot={slot}>
                      <span
                        className="bv-deck-tape-pip"
                        style={{ ["--lane-col" as string]: statsRef.current.tape[slot]?.color ?? "#edf2ff" }}
                        ref={(el) => {
                          tapePipRefs.current[slot] = el;
                        }}
                      />
                      <span
                        className="bv-deck-tape-kind"
                        ref={(el) => {
                          tapeKindRefs.current[slot] = el;
                        }}
                      >
                        SYS
                      </span>
                      <span
                        className="bv-deck-tape-label"
                        ref={(el) => {
                          tapeLabelRefs.current[slot] = el;
                        }}
                      >
                        {statsRef.current.tape[slot]?.label ?? ""}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {cinemaHudHidden && (
            <div className="bv-deck-cinema-restore">
              <button
                type="button"
                className="bv-deck-pillbtn"
                onClick={() => setCinemaHudHidden(false)}
                title="Restore telemetry HUD (H)"
              >
                <span className="bv-deck-kbd">H</span>
                <span>HUD</span>
              </button>
            </div>
          )}

          {/* Bottom-Left: 8-Band Vertical Optical VU Spectrum Deck */}
          {!compact && (
            <div
              className={`bv-deck-bl${cinemaHudHidden ? " is-hidden" : ""}`}
              aria-label="Live event mix"
            >
              <div className="bv-vu-caption">
                <span>HERO SIGNALS · FULL DRIVE</span>
                <span>ATTENUATED</span>
              </div>
              <div className="bv-vu-rack">
                {heroSpecs.map((spec) => (
                  <div
                    key={spec.lane}
                    className="bv-vu-col"
                    style={{ ["--lane-col" as string]: spec.color }}
                    title={`${spec.name} (kinds ${spec.kinds}) — ${mode === "ferrofluid" ? spec.ferroEffect : spec.mycEffect}. Click for Field Guide.`}
                    onClick={() => setShowGuide(true)}
                    ref={(el) => {
                      vuColRefs.current[spec.lane] = el;
                    }}
                  >
                    <div className="bv-vu-meter">
                      <div
                        className="bv-vu-fill"
                        ref={(el) => {
                          vuFillRefs.current[spec.lane] = el;
                        }}
                      />
                      <div
                        className="bv-vu-peak"
                        ref={(el) => {
                          vuPeakRefs.current[spec.lane] = el;
                        }}
                      />
                    </div>
                    <span className="bv-vu-code">{spec.code}</span>
                    <span
                      className="bv-vu-count"
                      ref={(el) => {
                        vuCountRefs.current[spec.lane] = el;
                      }}
                    >
                      0
                    </span>
                  </div>
                ))}

                <div className="bv-vu-divider" aria-hidden="true" />

                {attnSpecs.map((spec) => (
                  <div
                    key={spec.lane}
                    className="bv-vu-col is-ambient"
                    style={{ ["--lane-col" as string]: spec.color }}
                    title={`${spec.name} (kinds ${spec.kinds}) — ${mode === "ferrofluid" ? spec.ferroEffect : spec.mycEffect}. Click for Field Guide.`}
                    onClick={() => setShowGuide(true)}
                    ref={(el) => {
                      vuColRefs.current[spec.lane] = el;
                    }}
                  >
                    <div className="bv-vu-meter">
                      <div
                        className="bv-vu-fill"
                        ref={(el) => {
                          vuFillRefs.current[spec.lane] = el;
                        }}
                      />
                      <div
                        className="bv-vu-peak"
                        ref={(el) => {
                          vuPeakRefs.current[spec.lane] = el;
                        }}
                      />
                    </div>
                    <span className="bv-vu-code">{spec.code}</span>
                    <span
                      className="bv-vu-count"
                      ref={(el) => {
                        vuCountRefs.current[spec.lane] = el;
                      }}
                    >
                      0
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Bottom-Right: Expressive Live Rate Display & Hardware Odometer */}
          <div
            className={`bv-deck-br${cinemaHudHidden ? " is-hidden" : ""}`}
            aria-live="off"
          >
            <div className="bv-deck-rate-hero">
              <span ref={rateNumRef} className="bv-deck-rate-num">0.0</span>
              <span ref={rateUnitRef} className="bv-deck-rate-unit">QUIET</span>
            </div>
            <div className="bv-deck-meta-line">
              <span ref={countElRef}>0 EV</span>
              {!compact && (
                <>
                  <span className="bv-deck-meta-dim">·</span>
                  <span ref={mixElRef}>0 AGT · 0 PRV</span>
                </>
              )}
            </div>
            {!compact && (
              <div className="bv-deck-meta-line bv-deck-meta-dim">
                <span ref={fpsElRef}>-- FPS</span>
                <span>·</span>
                <span>{adapterLabel}</span>
              </div>
            )}
          </div>
        </>
      )}

      {/* Top-Right: Tactical Field-Guide & Cinema Mode Keys (always reachable) */}
      <div className={`bv-deck-tr${cinemaHudHidden && !gpuError ? " is-hidden" : ""}`}>
        <button
          type="button"
          className={`bv-deck-pillbtn${showGuide ? " is-active" : ""}`}
          onClick={() => setShowGuide((v) => !v)}
          title="Open Resonator Field Guide — what is shown & how it works (?)"
          aria-expanded={showGuide}
        >
          <span className="bv-deck-kbd">?</span>
          <span>Field Guide</span>
        </button>
        {!compact && !gpuError && (
          <button
            type="button"
            className="bv-deck-pillbtn"
            onClick={() => setCinemaHudHidden(true)}
            title="Hide telemetry HUD for borderless cinema mode (H)"
          >
            <span className="bv-deck-kbd">H</span>
            <span>Cinema</span>
          </button>
        )}
      </div>

      {/* Architectural "How It Works" Field-Guide Overlay */}
      {showGuide && (
            <div
              className="bv-guide-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label="Resonator Field Guide"
              onClick={(ev) => {
                if (ev.target === ev.currentTarget) setShowGuide(false);
              }}
            >
              <div className="bv-guide-sheet">
                <div className="bv-guide-head">
                  <div>
                    <div className="bv-guide-kicker">
                      BUZZ VIZZ // APPLE METAL WEBGPU INSTRUMENT · {adapterLabel.toUpperCase()}
                    </div>
                    <h2 className="bv-guide-title">Resonator — Live Relay Field Guide</h2>
                  </div>
                  <button
                    type="button"
                    className="bv-guide-close"
                    onClick={() => setShowGuide(false)}
                  >
                    <span>Close</span>
                    <span className="bv-deck-kbd">ESC</span>
                  </button>
                </div>

                <div className="bv-guide-grid">
                  <div>
                    <div className="bv-guide-sec-label">01 // Two Live GPU Sculptures</div>

                    <div className={`bv-guide-card${mode === "ferrofluid" ? " is-current" : ""}`}>
                      <div className="bv-guide-card-head">
                        <span>Ferrofluid — 3D SDF Raymarcher</span>
                        {mode === "ferrofluid" && <span className="bv-guide-badge">ACTIVE</span>}
                      </div>
                      <p className="bv-guide-copy">
                        A real-time raymarched viscous liquid-metal sphere with 24 priority-partitioned
                        harmonic spike slots. Hero events raise tall slow-holding spires (2–3s peak hold,
                        4–5s viscous settle) with spherical surface ripples; drag anywhere to orbit the
                        3D sculpture in studio lighting.
                      </p>
                    </div>

                    <div className={`bv-guide-card${mode === "mycelium" ? " is-current" : ""}`}>
                      <div className="bv-guide-card-head">
                        <span>Mycelium — 220k-Agent Compute Labyrinth</span>
                        {mode === "mycelium" && <span className="bv-guide-badge">ACTIVE</span>}
                      </div>
                      <p className="bv-guide-copy">
                        220,000 autonomous GPU compute Physarum agents weave a self-sustaining silver-white
                        capillary web. Peak-preferred chemotaxis prevents collapse when calm, while Hero
                        events trigger vein-masked bioluminescent neural pulses and pull new organic bridges.
                      </p>
                    </div>

                    <div className="bv-guide-privacy">
                      <strong>Zero-leak privacy:</strong> Private channels and encrypted gift-wrapped
                      DMs (<code>kind 1059</code>) drive real geometry and VU meters, but their names,
                      authors, and payloads are never decoded or printed in the HUD.
                    </div>
                  </div>

                  <div>
                    <div className="bv-guide-sec-label">
                      02 // Signal Priority & Visual Mapping ({mode === "ferrofluid" ? "Ferrofluid" : "Mycelium"})
                    </div>
                    <div className="bv-guide-matrix">
                      {LANE_SPEC.map((spec) => (
                        <div
                          key={spec.lane}
                          className={`bv-guide-row${spec.tier === "ATTN" ? " is-ambient" : ""}`}
                          style={{ ["--lane-col" as string]: spec.color }}
                        >
                          <span className="bv-guide-lane">
                            <span className="bv-guide-swatch" />
                            <span>{spec.code}</span>
                          </span>
                          <span className="bv-guide-tier">
                            {spec.tier === "HERO" ? "HERO" : "DAMPED"}
                          </span>
                          <span className="bv-guide-desc">
                            {mode === "ferrofluid" ? spec.ferroEffect : spec.mycEffect}
                            <span className="bv-guide-kinds">[{spec.kinds}]</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="bv-guide-foot">
                  <div className="bv-guide-keys">
                    <span className="bv-guide-keyitem"><span className="bv-deck-kbd">M</span> Switch Form</span>
                    <span className="bv-guide-keyitem"><span className="bv-deck-kbd">Space</span> Test Pulse</span>
                    <span className="bv-guide-keyitem"><span className="bv-deck-kbd">O</span> Orbit</span>
                    <span className="bv-guide-keyitem"><span className="bv-deck-kbd">H</span> Cinema HUD</span>
                    <span className="bv-guide-keyitem"><span className="bv-deck-kbd">?</span> Field Guide</span>
                  </div>
                  <span>22 Hero Slots · 2 Attenuated Ambient Slots · 0 React Renders/Frame</span>
                </div>
              </div>
            </div>
          )}
    </div>
  );
}
