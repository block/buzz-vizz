// Rain vignette for Buzz Vizz:
// Real-time Apple Metal / WebGPU shallow-water wave simulation driven by live Nostr
// ephemeral events (NIP-01 kinds 20000–29999: typing 20002, presence 20001/20003,
// huddle bursts 24810, pairing & relay signals).
// Zero React re-renders inside requestAnimationFrame or live event ingestion.

import { React } from "./react";
import type { VizComponentProps } from "./gallery";
import { artPref } from "./art-audio";
import {
  RainWebGpuEngine,
  type RainDrop,
  type RainMood,
} from "./art-rain-webgpu";
import { isHostLightTheme, subscribeHostTheme } from "./host-theme";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import type { NostrEvent } from "./relay-bridge";
import { getWebGpuAdapterLabel } from "./webgpu-support";

export type RainScope = "ephemeral" | "all";

export type EphemeralBucket = "typing" | "presence" | "huddle" | "signal" | "other";

export function isEphemeralKind(kind: number): boolean {
  return kind >= 20000 && kind < 30000;
}

export function classifyRainEvent(kind: number): EphemeralBucket {
  if (kind === 20002) return "typing";
  if (kind === 20001 || kind === 20003) return "presence";
  if (kind === 24810) return "huddle";
  if (isEphemeralKind(kind)) return "signal";
  return "other";
}

function bucketLabel(b: EphemeralBucket, kind: number): string {
  if (b === "typing") return "Typing";
  if (b === "presence") return kind === 20003 ? "Agent presence" : "Presence";
  if (b === "huddle") return "Huddle burst";
  if (b === "signal") return "Ephemeral";
  if (kind === 9 || kind === 1111) return "Message";
  if (kind === 7) return "Reaction";
  return "Live event";
}

/** Fast deterministic FNV-1a hash in [0, 1) so each channel/author forms its own rain zone. */
function hashUnit(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) / 4294967296;
}

function eventChannelId(e: NostrEvent): string | null {
  for (const tag of e.tags) {
    if (tag[0] === "h" && tag[1]) return tag[1];
  }
  return null;
}

export function mapEventToRainDrop(
  e: NostrEvent,
  isAgent: boolean,
  jitterFn: () => number = Math.random,
): { drop: RainDrop; bucket: EphemeralBucket; channelId: string | null } {
  const bucket = classifyRainEvent(e.kind);
  const channelId = eventChannelId(e);

  // Cluster drops organically by channel (when present) or author, with gentle scatter
  const zoneKey = channelId ?? e.pubkey ?? e.id ?? "pond";
  const baseU = 0.14 + hashUnit(`u:${zoneKey}`) * 0.72;
  const baseV = 0.16 + hashUnit(`v:${zoneKey}`) * 0.68;
  const scatter = channelId ? 0.14 : 0.08;
  const u = Math.max(0.08, Math.min(0.92, baseU + (jitterFn() - 0.5) * scatter));
  const v = Math.max(0.08, Math.min(0.92, baseV + (jitterFn() - 0.5) * scatter));

  // Color + physical splash profile tuned per ephemeral kind (and human vs agent)
  if (bucket === "typing") {
    return {
      bucket,
      channelId,
      drop: {
        u,
        v,
        radius: isAgent ? 0.013 : 0.011,
        strength: isAgent ? 0.92 : 0.80,
        r: isAgent ? 1.15 : 0.16,
        g: isAgent ? 0.78 : 0.92,
        b: isAgent ? 0.24 : 1.15,
        kindCode: 0,
      },
    };
  }
  if (bucket === "presence") {
    return {
      bucket,
      channelId,
      drop: {
        u,
        v,
        radius: 0.018,
        strength: 0.58,
        r: isAgent ? 1.05 : 0.30,
        g: isAgent ? 0.72 : 0.58,
        b: isAgent ? 0.32 : 1.18,
        kindCode: 1,
      },
    };
  }
  if (bucket === "huddle") {
    return {
      bucket,
      channelId,
      drop: {
        u,
        v,
        radius: 0.016,
        strength: 1.18,
        r: 1.25,
        g: 0.34,
        b: 0.62,
        kindCode: 2,
      },
    };
  }
  if (bucket === "signal") {
    return {
      bucket,
      channelId,
      drop: {
        u,
        v,
        radius: 0.012,
        strength: 0.76,
        r: 0.78,
        g: 0.48,
        b: 1.22,
        kindCode: 3,
      },
    };
  }
  // Optional non-ephemeral live event when "+ All live" scope is enabled
  const heavy = e.kind === 9 || e.kind === 1111;
  return {
    bucket,
    channelId,
    drop: {
      u,
      v,
      radius: heavy ? 0.017 : 0.011,
      strength: heavy ? 1.08 : 0.68,
      r: isAgent ? 1.15 : 0.52,
      g: isAgent ? 0.82 : 0.95,
      b: isAgent ? 0.32 : 0.85,
      kindCode: 4,
    },
  };
}

export function RainVignette({ observer, compact = false, onControls }: VizComponentProps) {
  const stageRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const engineRef = React.useRef<RainWebGpuEngine | null>(null);
  const rectRef = React.useRef<{ left: number; top: number; width: number; height: number }>({
    left: 0,
    top: 0,
    width: 1,
    height: 1,
  });

  // Direct DOM refs for zero-React-re-render telemetry updates
  const countElRef = React.useRef<HTMLSpanElement>(null);
  const rateElRef = React.useRef<HTMLSpanElement>(null);
  const whisperElRef = React.useRef<HTMLDivElement>(null);
  const fpsElRef = React.useRef<HTMLSpanElement>(null);

  const [mood, setMood] = React.useState<RainMood>(() => {
    const saved = artPref.get("rain-mood", "midnight");
    return saved === "neon" || saved === "zen" ? saved : "midnight";
  });
  const [scope, setScope] = React.useState<RainScope>(() =>
    artPref.get("rain-scope", "ephemeral") === "all" ? "all" : "ephemeral",
  );
  const [isLight, setIsLight] = React.useState(() => isHostLightTheme(null));
  const [gpuError, setGpuError] = React.useState<string | null>(null);

  const scopeRef = React.useRef<RainScope>(scope);
  scopeRef.current = scope;

  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Plain mutable telemetry state (never triggers React renders)
  const statsRef = React.useRef({
    total: 0,
    typing: 0,
    presence: 0,
    huddle: 0,
    signal: 0,
    timestamps: [] as number[],
    lastWhisper: "Listening for ephemeral events (kinds 20000–29999) · click pond to ripple",
    dirty: true,
  });

  const dragRef = React.useRef({ active: false, lastDropMs: 0 });
  const showerTimersRef = React.useRef<number[]>([]);

  // Follow Buzz host light/dark theme
  React.useEffect(() => {
    setIsLight(isHostLightTheme(stageRef.current));
    return subscribeHostTheme(() => setIsLight(isHostLightTheme(stageRef.current)));
  }, []);

  // Push render mood/theme updates directly to WebGPU engine
  React.useEffect(() => {
    engineRef.current?.setOptions({ mood, isLight, reducedMotion });
  }, [mood, isLight, reducedMotion]);

  const changeMood = React.useCallback((next: RainMood) => {
    setMood(next);
    artPref.set("rain-mood", next);
  }, []);

  const changeScope = React.useCallback((next: RainScope) => {
    setScope(next);
    artPref.set("rain-scope", next);
  }, []);

  const clearPond = React.useCallback(() => {
    engineRef.current?.clearPond();
  }, []);

  // Local test shower burst (clearly does NOT increment honest relay event counters)
  const triggerTestShower = React.useCallback(() => {
    for (const id of showerTimersRef.current) clearTimeout(id);
    showerTimersRef.current = [];
    const palette: Array<[number, number, number, number]> = [
      [0.16, 0.92, 1.15, 0], // typing human cyan
      [1.15, 0.78, 0.24, 0], // typing agent gold
      [0.30, 0.58, 1.18, 1], // presence sapphire
      [1.25, 0.34, 0.62, 2], // huddle coral
      [0.78, 0.48, 1.22, 3], // ephemeral violet
    ];
    for (let i = 0; i < 14; i++) {
      const delay = i * 95 + Math.floor(Math.random() * 65);
      const id = window.setTimeout(() => {
        const eng = engineRef.current;
        if (!eng) return;
        const p = palette[i % palette.length];
        eng.enqueueDrop({
          u: 0.14 + Math.random() * 0.72,
          v: 0.16 + Math.random() * 0.68,
          radius: 0.010 + Math.random() * 0.009,
          strength: 0.72 + Math.random() * 0.48,
          r: p[0],
          g: p[1],
          b: p[2],
          kindCode: p[3],
        });
      }, delay);
      showerTimersRef.current.push(id);
    }
  }, []);

  // Initialize Metal/WebGPU engine + zero-allocation 120 FPS rAF loop
  React.useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    let cancelled = false;
    let rafId = 0;
    let engine: RainWebGpuEngine | null = null;
    let ro: ResizeObserver | null = null;
    let fpsFrames = 0;
    let fpsClock = performance.now();

    void RainWebGpuEngine.create(canvas, {
      mood,
      isLight: isHostLightTheme(stage),
      reducedMotion,
    })
      .then((created) => {
        if (cancelled) {
          created?.destroy();
          return;
        }
        if (!created) {
          setGpuError("Hardware WebGPU / Metal device unavailable on this display.");
          return;
        }
        engine = created;
        engineRef.current = created;
        setGpuError(null);

        const syncSize = () => {
          const rect = stage.getBoundingClientRect();
          rectRef.current = {
            left: rect.left,
            top: rect.top,
            width: Math.max(1, rect.width),
            height: Math.max(1, rect.height),
          };
          created.resize(rectRef.current.width, rectRef.current.height, window.devicePixelRatio || 1);
        };
        syncSize();

        if (typeof ResizeObserver !== "undefined") {
          ro = new ResizeObserver(syncSize);
          ro.observe(stage);
        } else {
          window.addEventListener("resize", syncSize);
        }

        // One welcoming surface ripple on mount so the water's optics are immediately visible
        created.enqueueDrop({
          u: 0.5,
          v: 0.5,
          radius: 0.016,
          strength: 0.75,
          r: 0.22,
          g: 0.85,
          b: 1.15,
          kindCode: 0,
        });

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
      for (const id of showerTimersRef.current) clearTimeout(id);
      showerTimersRef.current = [];
      ro?.disconnect();
      engineRef.current = null;
      engine?.destroy();
    };
    // Mount WebGPU once; mood/theme updates flow via setOptions
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe directly to live relay events -> enqueue straight to GPU with ZERO React renders
  React.useEffect(() => {
    const stopLive = observer.subscribeLive((batch) => {
      const eng = engineRef.current;
      const st = statsRef.current;
      const now = Date.now();
      const allowAll = scopeRef.current === "all";

      for (const e of batch) {
        const ephemeral = isEphemeralKind(e.kind);
        if (!ephemeral && !allowAll) continue;

        const profile = observer.getProfileSummary(e.pubkey);
        const { drop, bucket, channelId } = mapEventToRainDrop(e, profile.isAgent);
        eng?.enqueueDrop(drop);

        st.total++;
        if (bucket === "typing") st.typing++;
        else if (bucket === "presence") st.presence++;
        else if (bucket === "huddle") st.huddle++;
        else if (bucket === "signal") st.signal++;

        st.timestamps.push(now);
        const ch = channelId ? observer.getChannelName(channelId) : null;
        const who = profile.name || e.pubkey.slice(0, 8);
        const role = profile.isAgent ? " · agent" : "";
        const place = ch ? ` · #${ch}` : "";
        st.lastWhisper = `kind ${e.kind} · ${bucketLabel(bucket, e.kind)} · ${who}${role}${place}`;
        st.dirty = true;
      }
    });

    // Periodic DOM-ref flush (every 350 ms) so telemetry stays fresh with zero React reconciliation
    const hudTimer = window.setInterval(() => {
      const st = statsRef.current;
      const cutoff = Date.now() - 60_000;
      while (st.timestamps.length > 0 && st.timestamps[0] < cutoff) {
        st.timestamps.shift();
      }
      if (countElRef.current) {
        countElRef.current.textContent = `${st.total} drops`;
      }
      if (rateElRef.current) {
        rateElRef.current.textContent = `${st.timestamps.length}/min`;
      }
      if (st.dirty && whisperElRef.current) {
        whisperElRef.current.textContent = st.lastWhisper;
        st.dirty = false;
      }
    }, 350);

    return () => {
      stopLive();
      clearInterval(hudTimer);
    };
  }, [observer]);

  // Contextual Buzz Vizz top subbar controls
  React.useEffect(() => {
    onControls(
      <>
        <div className="bv-trace-seg" role="group" aria-label="Event scope">
          {(
            [
              ["ephemeral", "Ephemeral"],
              ["all", "+ All live"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`bv-trace-seg-btn${scope === id ? " on" : ""}`}
              aria-pressed={scope === id}
              onClick={() => changeScope(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="bv-trace-seg" role="group" aria-label="Pond atmosphere">
          {(
            [
              ["midnight", "Midnight"],
              ["neon", "Neon"],
              ["zen", "Zen"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`bv-trace-seg-btn${mood === id ? " on" : ""}`}
              aria-pressed={mood === id}
              onClick={() => changeMood(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="bv-trace-action"
          onClick={triggerTestShower}
          title="Drop a local preview shower onto the pond (S)"
        >
          Shower
        </button>

        <button
          type="button"
          className="bv-trace-action"
          onClick={clearPond}
          title="Calm the water surface (C)"
        >
          Calm
        </button>
      </>,
    );
  }, [onControls, scope, mood, changeScope, changeMood, triggerTestShower, clearPond]);

  React.useEffect(() => {
    return () => onControls(null);
  }, [onControls]);

  // Scoped keyboard shortcuts (S = test shower, C = calm pond)
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isEventInPluginScope(e, stageRef.current)) return;
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === "s") triggerTestShower();
      else if (k === "c") clearPond();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [triggerTestShower, clearPond]);

  const dropAtPointer = (clientX: number, clientY: number, dragWake: boolean) => {
    const eng = engineRef.current;
    if (!eng) return;
    const r = rectRef.current;
    const [u, v] = eng.cssToPondUv(clientX - r.left, clientY - r.top);
    eng.enqueueDrop({
      u,
      v,
      radius: dragWake ? 0.009 : 0.015,
      strength: dragWake ? 0.52 : 1.05,
      r: 0.42,
      g: 0.92,
      b: 1.25,
      kindCode: 4,
    });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    dragRef.current.active = true;
    dragRef.current.lastDropMs = performance.now();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
    dropAtPointer(e.clientX, e.clientY, false);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const now = performance.now();
    if (now - dragRef.current.lastDropMs < 24) return;
    dragRef.current.lastDropMs = now;
    dropAtPointer(e.clientX, e.clientY, true);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const adapterLabel = getWebGpuAdapterLabel() ?? "Metal WebGPU";
  const isZenLight = mood === "zen" && isLight;

  return (
    <div className={`bv-rain${isZenLight ? " light" : " dark"}`} ref={stageRef}>
      <canvas
        ref={canvasRef}
        className="bv-rain-canvas"
        aria-label="Real-time WebGPU raindrop ripples driven by live Nostr ephemeral events"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />

      {gpuError && (
        <div className="bv-rain-error" role="alert">
          <strong>WebGPU unavailable</strong>
          <span>{gpuError}</span>
        </div>
      )}

      {!compact && (
        <div className="bv-rain-hud" aria-live="polite">
          <div className="bv-rain-whisper" ref={whisperElRef}>
            {statsRef.current.lastWhisper}
          </div>
          <div className="bv-rain-meta">
            <span className="bv-rain-legend">
              <i className="dot typing" /> 20002 Typing
            </span>
            <span className="bv-rain-legend">
              <i className="dot agent" /> Agent
            </span>
            <span className="bv-rain-legend">
              <i className="dot presence" /> 20001 Presence
            </span>
            <span className="bv-rain-legend">
              <i className="dot huddle" /> 24810 Huddle
            </span>
            <span className="bv-rain-sep" />
            <span ref={countElRef}>0 drops</span>
            <span ref={rateElRef}>0/min</span>
            <span ref={fpsElRef} className="bv-rain-fps">
              -- FPS
            </span>
            <span className="bv-rain-gpu">{adapterLabel}</span>
          </div>
        </div>
      )}
    </div>
  );
}
