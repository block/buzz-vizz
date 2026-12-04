// Rain vignette for Buzz Vizz:
// Real-time Apple Metal / WebGPU cold night car-window rain simulation driven by
// live Nostr ephemeral events (NIP-01 kinds 20000–29999: typing 20002, presence
// 20001/20003, huddle bursts 24810, pairing & relay signals).
// Finely scaled glass droplets coalesce gracefully under noisy relay traffic and
// slide down the cold foggy glass, carving clear refracted tracks through condensation.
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

/** Fast deterministic FNV-1a hash in [0, 1) so each channel/author forms its own rain lane. */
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

function normalizeSavedMood(raw: string): RainMood {
  if (raw === "tokyo" || raw === "neon") return "tokyo";
  if (raw === "cold" || raw === "zen") return "cold";
  return "city";
}

export function mapEventToRainDrop(
  e: NostrEvent,
  isAgent: boolean,
  jitterFn: () => number = Math.random,
): { drop: RainDrop; bucket: EphemeralBucket; channelId: string | null } {
  const bucket = classifyRainEvent(e.kind);
  const channelId = eventChannelId(e);

  // Horizontal window lane by channel (when present) or author, distributed naturally vertically
  // so noisy channels bead, coalesce, and form organic vertical rivulets down the glass.
  const laneKey = channelId ?? e.pubkey ?? e.id ?? "glass";
  const baseU = 0.08 + hashUnit(`u:${laneKey}`) * 0.84;
  const uScatter = channelId ? 0.16 : 0.10;
  const u = Math.max(0.03, Math.min(0.97, baseU + (jitterFn() - 0.5) * uScatter));
  // Bias slightly toward upper & mid pane so heavier drops have room to glide down
  const v = Math.max(0.03, Math.min(0.92, 0.04 + Math.pow(jitterFn(), 0.88) * 0.86));

  // Fine physical glass-droplet scale (2px–7px): handles high-rate noisy relays gracefully!
  if (bucket === "typing") {
    return {
      bucket,
      channelId,
      drop: {
        u,
        v,
        radius: isAgent ? 0.0046 : 0.0040,
        strength: isAgent ? 1.0 : 0.90,
        r: isAgent ? 1.15 : 0.22,
        g: isAgent ? 0.82 : 0.90,
        b: isAgent ? 0.28 : 1.15,
        kindCode: 0,
      },
    };
  }
  if (bucket === "presence") {
    // Presence heartbeats are the noisiest ephemeral stream: tiny delicate condensation beads
    // that cling to the glass and slowly coalesce into sliding drops under traffic.
    return {
      bucket,
      channelId,
      drop: {
        u,
        v,
        radius: 0.0028,
        strength: 0.55,
        r: isAgent ? 1.08 : 0.35,
        g: isAgent ? 0.78 : 0.65,
        b: isAgent ? 0.34 : 1.15,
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
        radius: 0.0060,
        strength: 1.18,
        r: 1.22,
        g: 0.36,
        b: 0.56,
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
        radius: 0.0034,
        strength: 0.72,
        r: 0.74,
        g: 0.52,
        b: 1.18,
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
      radius: heavy ? 0.0058 : 0.0036,
      strength: heavy ? 1.12 : 0.75,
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

  const [mood, setMood] = React.useState<RainMood>(() =>
    normalizeSavedMood(artPref.get("rain-mood", "city")),
  );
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
    lastWhisper: "Listening for ephemeral events (20000–29999) · drag to wipe fog",
    dirty: true,
  });

  const dragRef = React.useRef({ active: false, lastU: 0, lastV: 0 });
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

  const sweepWiper = React.useCallback(() => {
    engineRef.current?.triggerWiper();
  }, []);

  // Local test rain gust on the glass (does NOT increment honest relay event counters)
  const triggerTestShower = React.useCallback(() => {
    for (const id of showerTimersRef.current) clearTimeout(id);
    showerTimersRef.current = [];
    const palette: Array<[number, number, number, number]> = [
      [0.22, 0.90, 1.15, 0], // typing human
      [1.15, 0.82, 0.28, 0], // typing agent
      [0.35, 0.65, 1.15, 1], // presence
      [1.22, 0.36, 0.56, 2], // huddle
      [0.74, 0.52, 1.18, 3], // signal
    ];
    for (let i = 0; i < 36; i++) {
      const delay = i * 42 + Math.floor(Math.random() * 35);
      const id = window.setTimeout(() => {
        const eng = engineRef.current;
        if (!eng) return;
        const p = palette[i % palette.length];
        const heavy = i % 5 === 0;
        eng.enqueueDrop({
          u: 0.06 + Math.random() * 0.88,
          v: 0.04 + Math.random() * (heavy ? 0.42 : 0.84),
          radius: heavy ? 0.0054 + Math.random() * 0.0018 : 0.0024 + Math.random() * 0.0022,
          strength: heavy ? 1.15 : 0.72,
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

        // Seed a light mist of ambient starter beads on the cold glass (never increments relay counts)
        let seed = 918273;
        const rnd = () => {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          return seed / 4294967296;
        };
        for (let i = 0; i < 28; i++) {
          const heavy = i < 4;
          created.enqueueDrop({
            u: 0.06 + rnd() * 0.88,
            v: heavy ? 0.08 + rnd() * 0.25 : 0.05 + rnd() * 0.86,
            radius: heavy ? 0.0056 + rnd() * 0.0010 : 0.0024 + rnd() * 0.0020,
            strength: heavy ? 1.0 : 0.55,
            r: 0.45,
            g: 0.72,
            b: 1.05,
            kindCode: 1,
          });
        }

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
  }, []);

  // Subscribe directly to live relay events -> GPU drop queue (zero React setState!)
  React.useEffect(() => {
    if (!observer) return;
    const unsubscribe = observer.subscribeLive((batch) => {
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
        const who = profile.name || e.pubkey.slice(0, 8);
        const role = profile.isAgent ? " · agent" : "";
        const ch = channelId ? observer.getChannelName(channelId) : null;
        const place = ch ? ` · #${ch}` : "";
        st.lastWhisper = `kind ${e.kind} · ${bucketLabel(bucket, e.kind)} · ${who}${role}${place}`;
        st.dirty = true;
      }
      if (st.timestamps.length > 480) {
        st.timestamps.splice(0, st.timestamps.length - 480);
      }
    });
    return unsubscribe;
  }, [observer]);

  // Low-frequency DOM-ref telemetry refresh (every 350ms, zero React re-renders)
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
          st.total === 1 ? "1 drop" : `${st.total.toLocaleString()} drops`;
      }
      if (rateElRef.current) {
        rateElRef.current.textContent =
          ratePerSec >= 10
            ? `${Math.round(ratePerSec)}/s`
            : ratePerSec > 0
              ? `${ratePerSec.toFixed(1)}/s`
              : "quiet";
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

  // Keyboard shortcuts: W = wiper sweep, Space = test shower
  React.useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (!isEventInPluginScope(ev, stageRef.current)) return;
      if (isEditableTarget(ev.target)) return;
      if (ev.key === " " || ev.code === "Space") {
        ev.preventDefault();
        triggerTestShower();
      } else if (ev.key === "w" || ev.key === "W") {
        ev.preventDefault();
        sweepWiper();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [triggerTestShower, sweepWiper]);

  // Publish compact controls into Buzz Vizz's top header bar
  React.useEffect(() => {
    if (!onControls) return;
    onControls(
      <div className="bv-rain-controls">
        <div className="bv-seg" role="group" aria-label="Window mood">
          {(
            [
              ["city", "City Night"],
              ["tokyo", "Tokyo Rain"],
              ["cold", "Cold Fog"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`bv-seg-btn${mood === id ? " is-active" : ""}`}
              onClick={() => changeMood(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="bv-seg" role="group" aria-label="Event scope">
          <button
            type="button"
            className={`bv-seg-btn${scope === "ephemeral" ? " is-active" : ""}`}
            title="Show only NIP-01 ephemeral events (kinds 20000–29999)"
            onClick={() => changeScope("ephemeral")}
          >
            Ephemeral
          </button>
          <button
            type="button"
            className={`bv-seg-btn${scope === "all" ? " is-active" : ""}`}
            title="Also drop stored live relay events (messages, reactions)"
            onClick={() => changeScope("all")}
          >
            + All live
          </button>
        </div>
        <button
          type="button"
          className="bv-btn"
          onClick={sweepWiper}
          title="Sweep the windshield wiper across the cold foggy glass (W)"
        >
          Wiper
        </button>
        <button
          type="button"
          className="bv-btn"
          onClick={triggerTestShower}
          title="Drop a local rain gust on the glass without affecting relay counts (Space)"
        >
          Shower
        </button>
      </div>,
    );
    return () => onControls(null);
  }, [onControls, mood, scope, changeMood, changeScope, triggerTestShower, sweepWiper]);

  // Pointer interaction: click drops a rain bead; drag wipes a clear streak through the cold fog
  const pointerToUv = React.useCallback((ev: React.PointerEvent<HTMLCanvasElement>): [number, number] | null => {
    const eng = engineRef.current;
    if (!eng) return null;
    const rect = rectRef.current;
    return eng.cssToWindowUv(ev.clientX - rect.left, ev.clientY - rect.top);
  }, []);

  const onPointerDown = React.useCallback(
    (ev: React.PointerEvent<HTMLCanvasElement>) => {
      const uv = pointerToUv(ev);
      if (!uv) return;
      dragRef.current = { active: true, lastU: uv[0], lastV: uv[1] };
      // Place a plump drop right where clicked so it beads or glides down the window
      engineRef.current?.enqueueDrop({
        u: uv[0],
        v: uv[1],
        radius: 0.0062,
        strength: 1.05,
        r: 0.45,
        g: 0.85,
        b: 1.15,
        kindCode: 0,
      });
    },
    [pointerToUv],
  );

  const onPointerMove = React.useCallback(
    (ev: React.PointerEvent<HTMLCanvasElement>) => {
      if (!dragRef.current.active) return;
      const uv = pointerToUv(ev);
      if (!uv) return;
      const prevU = dragRef.current.lastU;
      const prevV = dragRef.current.lastV;
      if (Math.hypot(uv[0] - prevU, uv[1] - prevV) < 0.004) return;
      engineRef.current?.wipeSegment(prevU, prevV, uv[0], uv[1], 0.026);
      dragRef.current.lastU = uv[0];
      dragRef.current.lastV = uv[1];
    },
    [pointerToUv],
  );

  const onPointerUp = React.useCallback(() => {
    dragRef.current.active = false;
  }, []);

  const adapterLabel = getWebGpuAdapterLabel() ?? "Metal WebGPU";

  return (
    <div
      ref={stageRef}
      className={`bv-rain-stage${compact ? " is-compact" : ""}`}
      tabIndex={0}
      aria-label="Rain visualization — cold night car window driven by live Nostr ephemeral events"
    >
      <canvas
        ref={canvasRef}
        className="bv-rain-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
      />

      {gpuError ? (
        <div className="bv-rain-error">{gpuError}</div>
      ) : (
        <>
          <div className="bv-rain-hud bv-rain-hud-tl" aria-live="off">
            <div ref={whisperElRef} className="bv-rain-whisper">
              Listening for ephemeral events (20000–29999) · drag to wipe fog
            </div>
            {!compact && (
              <div className="bv-rain-legend">
                <span><i className="bv-rain-dot is-typing" />Typing</span>
                <span><i className="bv-rain-dot is-agent" />Agent</span>
                <span><i className="bv-rain-dot is-presence" />Presence</span>
                <span><i className="bv-rain-dot is-huddle" />Huddle</span>
              </div>
            )}
          </div>

          <div className="bv-rain-hud bv-rain-hud-br" aria-live="off">
            <span ref={countElRef}>0 drops</span>
            <span className="bv-rain-sep">·</span>
            <span ref={rateElRef}>quiet</span>
            {!compact && (
              <>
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
