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
import {
  followNeighborhoods,
  knownNeighborhoodPeople,
  neighborhoodRegions,
} from "./art-neighborhoods";
import { ResonatorAudioEngine } from "./art-resonator-audio";
import { ResonatorFieldEngine } from "./art-resonator-field-webgpu";
import { registerActiveCaptureBridge } from "./art-recorder";
import {
  BRIDGE_KIND_LABELS,
  buildInterpreterSnapshot,
  formatPausedAgo,
  type InterpretedRegion,
  type InterpreterSnapshot,
  type RecordedBridge,
  type RecordedSignal,
} from "./art-resonator-interpreter";
import { isHostLightTheme, subscribeHostTheme } from "./host-theme";
import { observeElementVisibility } from "./visibility";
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

const RESONATOR_ASPECT = 16 / 9;

function fit16x9Frame(stageW: number, stageH: number): { width: number; height: number } {
  const sw = Math.max(1, stageW);
  const sh = Math.max(1, stageH);
  if (sw / sh > RESONATOR_ASPECT) {
    const height = Math.max(1, Math.round(sh));
    const width = Math.max(1, Math.round(height * RESONATOR_ASPECT));
    return { width, height };
  }
  const width = Math.max(1, Math.round(sw));
  const height = Math.max(1, Math.round(width / RESONATOR_ASPECT));
  return { width, height };
}

export function ResonatorVignette({ observer, compact, publicMode = false, onControls }: VizComponentProps) {
  const [showAbout, setShowAbout] = React.useState<boolean>(false);
  const [soundOn, setSoundOn] = React.useState<boolean>(false);
  const [isLight, setIsLight] = React.useState<boolean>(() => isHostLightTheme());
  const [gpuError, setGpuError] = React.useState<string | null>(null);
  const [retryEpoch, setRetryEpoch] = React.useState<number>(0);
  const [interpreter, setInterpreter] = React.useState<InterpreterSnapshot | null>(null);
  const [selectedRegionId, setSelectedRegionId] = React.useState<number | null>(null);
  const [stageSize, setStageSize] = React.useState<{ width: number; height: number }>({
    width: 960,
    height: 540,
  });

  const stageRef = React.useRef<HTMLDivElement>(null);
  const frameRef = React.useRef<HTMLDivElement>(null);
  const isLightRef = React.useRef<boolean>(isLight);
  isLightRef.current = isLight;
  const publicModeRef = React.useRef<boolean>(publicMode);
  publicModeRef.current = publicMode;
  const pausedRef = React.useRef<boolean>(false);
  const stageSizeRef = React.useRef<{ width: number; height: number }>({ width: 960, height: 540 });
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const engineRef = React.useRef<ResonatorFieldEngine | null>(null);
  const requestRenderRef = React.useRef<(() => void) | null>(null);
  const visibleRef = React.useRef<boolean>(true);
  const frameCbRef = React.useRef<((canvas: HTMLCanvasElement) => void) | null>(null);
  const audioRef = React.useRef<ResonatorAudioEngine | null>(null);
  if (!audioRef.current) audioRef.current = new ResonatorAudioEngine();
  const trackerRef = React.useRef<RelationalTracker | null>(null);
  if (!trackerRef.current) trackerRef.current = new RelationalTracker();

  // Rolling redacted history for click-to-pause Field Interpreter (hero & ambient separated so
  // high-frequency presence never evicts substantive messages/agents/artifacts/DMs)
  const recordedHeroRef = React.useRef<RecordedSignal[]>([]);
  const recordedAmbientRef = React.useRef<RecordedSignal[]>([]);
  const recordedBridgesRef = React.useRef<RecordedBridge[]>([]);
  const lastAmbientRecRef = React.useRef<number>(0);
  const nextEventSeqRef = React.useRef<number>(1);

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
    tsHead: 0,
    lastPresenceResolveAt: 0,
    lastTypingResolveAt: 0,
    latestLabel: "Listening to the live stream…",
    latestDetailLabel: undefined as string | undefined,
    latestLane: "message" as SignalLane,
    latestDirty: false,
    latestPaintedAt: 0,
  });

  // Direct DOM refs for zero-re-render HUD
  const wavePolyRef = React.useRef<SVGPolylineElement>(null);
  const latestPipRef = React.useRef<HTMLSpanElement>(null);
  const latestTextRef = React.useRef<HTMLSpanElement>(null);
  const vuColRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const vuFillRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const rateNumRef = React.useRef<HTMLSpanElement>(null);
  const rateUnitRef = React.useRef<HTMLSpanElement>(null);
  const flushHudRef = React.useRef<((nowMs?: number) => void) | null>(null);

  // Mount single Apple Metal WebGPU Resonator engine
  React.useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    let cancelled = false;
    let rafId = 0;
    let resizeRafId = 0;
    let engine: ResonatorFieldEngine | null = null;
    let ro: ResizeObserver | null = null;
    let stopVisibility: (() => void) | null = null;

    const syncFrameSize = (): { width: number; height: number } => {
      const rect = stage.getBoundingClientRect();
      const sw = rect.width || 960;
      const sh = rect.height || 540;
      const frame = fit16x9Frame(sw, sh);
      if (frameRef.current) {
        frameRef.current.style.width = `${frame.width}px`;
        frameRef.current.style.height = `${frame.height}px`;
      }
      stageSizeRef.current = frame;
      if (pausedRef.current) {
        setStageSize((prev) =>
          prev.width === frame.width && prev.height === frame.height ? prev : frame,
        );
      }
      return frame;
    };

    const updateSize = (eng: ResonatorFieldEngine) => {
      const frame = syncFrameSize();
      eng.resize(frame.width, frame.height, window.devicePixelRatio || 1);
    };

    syncFrameSize();

    ResonatorFieldEngine.create(canvas, {
      onLost: (reason) => {
        if (cancelled) return;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (resizeRafId) {
          cancelAnimationFrame(resizeRafId);
          resizeRafId = 0;
        }
        engineRef.current = null;
        audioRef.current?.setPaused(true);
        setInterpreter(null);
        pausedRef.current = false;
        setGpuError(reason);
      },
    })
      .then((created) => {
        if (cancelled) {
          created.destroy();
          return;
        }
        engine = created;
        engineRef.current = created;
        created.setFrameCallback?.(frameCbRef.current);
        created.setLightMode(isLightRef.current, true);
        setGpuError(null);
        audioRef.current?.setPaused(pausedRef.current);
        updateSize(created);

        let visible = typeof document === "undefined" ? true : !document.hidden;
        visibleRef.current = visible;
        const tick = (now: number) => {
          rafId = 0;
          if (cancelled || !visible) return;
          created.renderFrame(now);
          // Vsync-aligned 8 Hz HUD update so DOM/SVG telemetry commits in the same frame as WebGPU.
          flushHudRef.current?.(now);
          // When paused and theme cross-dissolve is settled, stop 60 FPS GPU submissions until
          // resize, theme change, or resume explicitly requests another frame.
          if (!created.isSettledWhilePaused()) {
            rafId = requestAnimationFrame(tick);
          }
        };
        const scheduleRender = () => {
          if (cancelled || !visible || rafId) return;
          rafId = requestAnimationFrame(tick);
        };
        requestRenderRef.current = scheduleRender;

        if (typeof ResizeObserver !== "undefined") {
          ro = new ResizeObserver(() => {
            if (cancelled || resizeRafId) return;
            resizeRafId = requestAnimationFrame(() => {
              resizeRafId = 0;
              if (cancelled) return;
              updateSize(created);
              scheduleRender();
            });
          });
          ro.observe(stage);
        }

        const offVis = observeElementVisibility(stage, (nextVisible) => {
          visible = nextVisible;
          visibleRef.current = nextVisible;
          if (!visible) {
            if (rafId) {
              cancelAnimationFrame(rafId);
              rafId = 0;
            }
          } else {
            scheduleRender();
          }
        });
        stopVisibility = offVis;
        scheduleRender();
      })
      .catch((err) => {
        if (!cancelled) {
          audioRef.current?.setPaused(true);
          setGpuError(err instanceof Error ? err.message : "Could not initialize WebGPU.");
        }
      });

    return () => {
      cancelled = true;
      requestRenderRef.current = null;
      stopVisibility?.();
      if (rafId) cancelAnimationFrame(rafId);
      if (resizeRafId) cancelAnimationFrame(resizeRafId);
      ro?.disconnect();
      engineRef.current = null;
      engine?.destroy();
    };
  }, [retryEpoch]);

  // Sync live with Buzz host light/dark theme (and smoothly cross-dissolve GPU shader)
  React.useEffect(() => {
    const sync = () => {
      const next = isHostLightTheme(stageRef.current);
      setIsLight(next);
      engineRef.current?.setLightMode(next);
      requestRenderRef.current?.();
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

  // Register Resonator's synchronous WebGPU frame & spatial audio capture hooks for video export
  React.useEffect(() => {
    return registerActiveCaptureBridge("resonator", {
      fitMode: "contain",
      getBackgroundColor: () => (isLightRef.current ? "#f6f5f2" : "#000000"),
      getAudioStream: () => audioRef.current?.getMediaStream() ?? null,
      getLiveTelemetry: () => {
        const rate = (statsRef.current.timestamps.length - statsRef.current.tsHead) / 10;
        if (rate <= 0) return null;
        return `${rate >= 10 ? rate.toFixed(0) : rate.toFixed(1)} Nostr events/s`;
      },
      subscribeCanvasFrame: (cb) => {
        frameCbRef.current = cb;
        engineRef.current?.setFrameCallback?.(cb);
        return () => {
          if (frameCbRef.current === cb) {
            frameCbRef.current = null;
            engineRef.current?.setFrameCallback?.(null);
          }
        };
      },
    });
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
      let heroInjected = 0;
      let ambientInjected = 0;
      let resolvedNonAmbient = 0;

      for (const e of batch) {
        // Fast-path high-frequency ambient presence (20001/20003) & typing (20002) heartbeats
        // that are already rate-limited downstream: count them for exact event/s & VU telemetry
        // without paying RelationalTracker.resolve() + channel centroid + object allocation overhead.
        if ((e.kind === 20001 || e.kind === 20003) && now - st.lastPresenceResolveAt < 140) {
          if (!pausedRef.current) {
            st.lastHitAt.pulse = now;
            st.timestamps.push(now);
            st.vuLevel.pulse = Math.min(1, st.vuLevel.pulse + 0.1);
          }
          continue;
        }
        if (e.kind === 20001 || e.kind === 20003) {
          st.lastPresenceResolveAt = now;
        } else if (e.kind === 20002 && now - st.lastTypingResolveAt < 140) {
          if (!pausedRef.current) {
            st.lastHitAt.typing = now;
            st.timestamps.push(now);
            st.vuLevel.typing = Math.min(1, st.vuLevel.typing + 0.1);
          }
          continue;
        } else if (e.kind === 20002) {
          st.lastTypingResolveAt = now;
        } else if (resolvedNonAmbient >= 12) {
          // Cap full per-event relational resolution during massive bursts so a 200-event batch
          // cannot stall the main thread, while keeping the events/s rate counter 100% exact.
          if (!pausedRef.current) {
            st.timestamps.push(now);
          }
          continue;
        } else {
          resolvedNonAmbient += 1;
        }

        const sig = tracker ? tracker.resolve(e, observer, Math.random, now) : null;
        if (!sig) continue;

        // Record event & bridge history for the Field Interpreter (private channels & DMs stay strictly redacted)
        const rec: RecordedSignal = {
          id: nextEventSeqRef.current++,
          ts: now,
          lane: sig.lane,
          priority: sig.priority,
          label: sig.label,
          detailLabel: sig.detailLabel,
          channelName: sig.channelName,
          x: sig.seedX,
          y: sig.seedY,
          group: sig.neighborhoodGroup ?? -1,
          isAgent: sig.isAgent,
          isPrivate: sig.isPrivate,
          bridgeKind: sig.bridges?.[0]?.kind,
        };
        if (sig.priority === "hero") {
          recordedHeroRef.current.push(rec);
        } else if (now - lastAmbientRecRef.current >= 140) {
          lastAmbientRecRef.current = now;
          recordedAmbientRef.current.push(rec);
        }
        if (sig.bridges && sig.bridges.length > 0) {
          for (const br of sig.bridges) {
            recordedBridgesRef.current.push({
              ts: now,
              fromX: br.fromX,
              fromY: br.fromY,
              toX: br.toX,
              toY: br.toY,
              fromGroup: br.fromGroup ?? -1,
              toGroup: br.toGroup ?? -1,
              kind: br.kind,
              lane: sig.lane,
            });
          }
        }

        if (!pausedRef.current) {
          // Cap GPU/audio injections per 60 ms batch (8 hero = PULSE_SLOTS; 6 ambient) so burst
          // floods never overwrite slots or spike Web Audio while telemetry stays 100% exact.
          if (sig.priority === "hero") {
            if (heroInjected < 8) {
              heroInjected += 1;
              eng?.injectSignal(sig);
              audio?.triggerSignal(sig);
            }
          } else if (ambientInjected < 6) {
            ambientInjected += 1;
            eng?.injectSignal(sig);
            audio?.triggerSignal(sig);
          }

          st.lastHitAt[sig.lane] = now;
          st.timestamps.push(now);

          const kick = sig.priority === "hero" ? 0.58 + sig.energy * 0.22 : 0.1;
          st.vuLevel[sig.lane] = Math.min(1, st.vuLevel[sig.lane] + kick);

          if (sig.priority === "hero") {
            st.heroBucket = Math.min(4.5, st.heroBucket + 0.68 + sig.energy * 0.3);
            st.lastHeroAt = now;
            st.latestLabel = sig.label;
            st.latestDetailLabel = sig.detailLabel;
            st.latestLane = sig.lane;
            st.latestDirty = true;
          } else if (now - st.lastHeroAt > 6000) {
            st.latestLabel = sig.label;
            st.latestDetailLabel = sig.detailLabel;
            st.latestLane = sig.lane;
            st.latestDirty = true;
          }
        }
      }
      // Trim Interpreter rolling buffers (keep last 2 minutes / bounded size)
      const histCutoff = now - 120_000;
      const heroes = recordedHeroRef.current;
      let hDrop = 0;
      while (hDrop < heroes.length && heroes[hDrop].ts < histCutoff) hDrop++;
      if (hDrop > 0) heroes.splice(0, hDrop);
      if (heroes.length > 360) heroes.splice(0, heroes.length - 360);

      const amb = recordedAmbientRef.current;
      let aDrop = 0;
      while (aDrop < amb.length && amb[aDrop].ts < histCutoff) aDrop++;
      if (aDrop > 0) amb.splice(0, aDrop);
      if (amb.length > 180) amb.splice(0, amb.length - 180);

      const brs = recordedBridgesRef.current;
      let bDrop = 0;
      while (bDrop < brs.length && brs[bDrop].ts < now - 90_000) bDrop++;
      if (bDrop > 0) brs.splice(0, bDrop);
      if (brs.length > 96) brs.splice(0, brs.length - 96);

      // O(1)-amortized pruning of timestamps older than the 10s rate window (no O(N) splice per batch)
      const trimCutoff = now - 10_000;
      const ts = st.timestamps;
      let head = st.tsHead;
      while (head < ts.length && ts[head] < trimCutoff) head++;
      if (ts.length - head > 50_000) head = ts.length - 50_000;
      if (head >= 4096 && head * 2 >= ts.length) {
        st.timestamps = ts.slice(head);
        st.tsHead = 0;
      } else {
        st.tsHead = head;
      }
    });
    return unsubscribe;
  }, [observer]);

  // Lightweight vsync-aligned 8 Hz direct DOM-ref HUD refresh (driven by rAF; zero React re-renders)
  React.useEffect(() => {
    let lastWavePoints = "";
    let lastRateNum = "\0";
    let lastRateUnit = "\0";
    let lastFlushRafMs = -Infinity;
    let lastRatePaintMs = 0;
    const lastVuTransform: Record<string, string> = {};
    const lastVuLit: Record<string, boolean> = {};

    const flush = (rafNowMs?: number) => {
      if (pausedRef.current) return;
      if (rafNowMs !== undefined && rafNowMs - lastFlushRafMs < 125) return;
      if (rafNowMs !== undefined) lastFlushRafMs = rafNowMs;
      const st = statsRef.current;
      const now = Date.now();
      const cutoff = now - 10_000;
      const ts = st.timestamps;
      let head = st.tsHead;
      while (head < ts.length && ts[head] < cutoff) head++;
      if (head >= 4096 && head * 2 >= ts.length) {
        st.timestamps = ts.slice(head);
        st.tsHead = 0;
      } else {
        st.tsHead = head;
      }

      st.wave.shift();
      st.wave.push(Math.min(1, st.heroBucket * 0.45));
      st.heroBucket *= 0.28;

      const ratePerSec = (st.timestamps.length - st.tsHead) / 10;
      audioRef.current?.setActivity(ratePerSec);

      if (!visibleRef.current) return;

      if (wavePolyRef.current) {
        const nextPoints = buildPolylinePoints(st.wave, 112, 22, 20, 1.0);
        if (nextPoints !== lastWavePoints) {
          lastWavePoints = nextPoints;
          wavePolyRef.current.setAttribute("points", nextPoints);
        }
      }

      for (const spec of VISIBLE_LANES) {
        const lane = spec.lane;
        st.vuLevel[lane] = Math.max(0.08, st.vuLevel[lane] * 0.85);
        const fillEl = vuFillRefs.current[lane];
        if (fillEl) {
          const nextTransform = `scaleY(${st.vuLevel[lane].toFixed(3)})`;
          if (nextTransform !== lastVuTransform[lane]) {
            lastVuTransform[lane] = nextTransform;
            fillEl.style.transform = nextTransform;
          }
        }
        const colEl = vuColRefs.current[lane];
        if (colEl) {
          const isLit = now - st.lastHitAt[lane] < 1400;
          if (isLit !== lastVuLit[lane]) {
            lastVuLit[lane] = isLit;
            colEl.classList.toggle("is-lit", isLit);
          }
        }
      }

      if (st.latestDirty && now - st.latestPaintedAt >= 300) {
        if (latestPipRef.current) {
          const palette = isLightRef.current ? LANE_COLOR_MAP_LIGHT : LANE_COLOR_MAP;
          latestPipRef.current.style.setProperty("--lane-col", palette[st.latestLane]);
        }
        if (latestTextRef.current) {
          latestTextRef.current.textContent =
            !publicModeRef.current && st.latestDetailLabel ? st.latestDetailLabel : st.latestLabel;
        }
        st.latestDirty = false;
        st.latestPaintedAt = now;
      }

      if (now - lastRatePaintMs >= 250) {
        lastRatePaintMs = now;
        if (rateNumRef.current) {
          const nextNum =
            ratePerSec >= 10
              ? ratePerSec.toFixed(0)
              : ratePerSec > 0
                ? ratePerSec.toFixed(1)
                : "";
          if (nextNum !== lastRateNum) {
            lastRateNum = nextNum;
            rateNumRef.current.textContent = nextNum;
          }
        }
        if (rateUnitRef.current) {
          const nextUnit = ratePerSec > 0 ? "Nostr events per second" : "quiet";
          if (nextUnit !== lastRateUnit) {
            lastRateUnit = nextUnit;
            rateUnitRef.current.textContent = nextUnit;
          }
        }
      }
    };

    flushHudRef.current = flush;
    flush();
    return () => {
      if (flushHudRef.current === flush) flushHudRef.current = null;
    };
  }, []);

  // Immediately flip live ticker between redacted & open-channel detail when Anonymous mode toggles
  React.useEffect(() => {
    const st = statsRef.current;
    st.latestDirty = true;
    st.latestPaintedAt = 0;
    if (latestTextRef.current) {
      latestTextRef.current.textContent =
        !publicMode && st.latestDetailLabel ? st.latestDetailLabel : st.latestLabel;
    }
  }, [publicMode]);

  const openInterpreter = React.useCallback((clickUv: readonly [number, number] | null = null) => {
    const stage = stageRef.current;
    if (stage) {
      const rect = stage.getBoundingClientRect();
      const frame = fit16x9Frame(
        rect.width || stageSizeRef.current.width || 960,
        rect.height || stageSizeRef.current.height || 540,
      );
      if (frameRef.current) {
        frameRef.current.style.width = `${frame.width}px`;
        frameRef.current.style.height = `${frame.height}px`;
      }
      stageSizeRef.current = frame;
      setStageSize(frame);
    }
    const snap = buildInterpreterSnapshot({
      regions: neighborhoodRegions(),
      events: [...recordedHeroRef.current, ...recordedAmbientRef.current],
      bridges: recordedBridgesRef.current,
      pausedAt: Date.now(),
      windowMs: 90_000,
      clickUv,
    });
    pausedRef.current = true;
    engineRef.current?.setPaused(true);
    audioRef.current?.setPaused(true);
    setInterpreter(snap);
    setSelectedRegionId(snap.initialSelectedId);
  }, []);

  const closeInterpreter = React.useCallback(() => {
    pausedRef.current = false;
    engineRef.current?.setPaused(false);
    requestRenderRef.current?.();
    audioRef.current?.setPaused(false);
    setInterpreter(null);
    setSelectedRegionId(null);
  }, []);

  const stepSelectedRegion = React.useCallback(
    (delta: number) => {
      if (!interpreter || interpreter.regions.length === 0) return;
      const list = interpreter.regions;
      const idx = list.findIndex((r) => r.id === selectedRegionId);
      const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
      setSelectedRegionId(list[nextIdx].id);
    },
    [interpreter, selectedRegionId],
  );

  const onCanvasClick = React.useCallback(
    (ev: React.MouseEvent<HTMLCanvasElement>) => {
      if (showAbout || gpuError) return;
      if (pausedRef.current) {
        closeInterpreter();
        return;
      }
      const target = canvasRef.current ?? stageRef.current;
      let clickUv: [number, number] | null = null;
      if (target) {
        const rect = target.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          clickUv = [
            Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)),
            Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height)),
          ];
        }
      }
      openInterpreter(clickUv);
    },
    [showAbout, gpuError, openInterpreter, closeInterpreter],
  );

  // Scoped keyboard shortcuts: Space = Pause/Interpret, Esc = Close About or Resume,
  // ArrowLeft/Right = Step neighborhoods, ? / I = Toggle About, M = Toggle Sound
  React.useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (!isEventInPluginScope(ev, stageRef.current)) return;
      if (isEditableTarget(ev.target)) return;
      if (ev.key === "Escape") {
        if (showAbout) {
          ev.preventDefault();
          setShowAbout(false);
          return;
        }
        if (interpreter) {
          ev.preventDefault();
          closeInterpreter();
          return;
        }
      }
      if (ev.key === " " && !showAbout && !gpuError) {
        ev.preventDefault();
        if (interpreter) closeInterpreter();
        else openInterpreter(null);
        return;
      }
      if (interpreter && !showAbout) {
        if (ev.key === "ArrowRight") {
          ev.preventDefault();
          stepSelectedRegion(1);
          return;
        }
        if (ev.key === "ArrowLeft") {
          ev.preventDefault();
          stepSelectedRegion(-1);
          return;
        }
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
  }, [showAbout, gpuError, interpreter, openInterpreter, closeInterpreter, stepSelectedRegion]);

  // No top-bar clutter: Resonator always shows the full relay stream, always redacted for public view
  React.useEffect(() => {
    onControls?.(null);
    return () => onControls?.(null);
  }, [onControls]);

  const palette = isLight ? LANE_COLOR_MAP_LIGHT : LANE_COLOR_MAP;
  const selectedRegion: InterpretedRegion | null = React.useMemo(() => {
    if (!interpreter || interpreter.regions.length === 0) return null;
    return (
      interpreter.regions.find((r) => r.id === selectedRegionId) ??
      interpreter.regions[0] ??
      null
    );
  }, [interpreter, selectedRegionId]);

  const regionById = React.useMemo(() => {
    const map = new Map<number, InterpretedRegion>();
    if (interpreter) {
      for (const r of interpreter.regions) map.set(r.id, r);
    }
    return map;
  }, [interpreter]);

  const isInterpreting = interpreter !== null;

  return (
    <div
      ref={stageRef}
      className={`bv-rain-stage bv-metal-stage${compact ? " is-compact" : ""}${isLight ? " is-light" : ""}${isInterpreting ? " is-interpreting" : ""}`}
      tabIndex={0}
      aria-label="Resonator — living abstract field of luminous threads shaped by live Buzz activity"
    >
      <div ref={frameRef} className="bv-res-frame">
        <canvas
          ref={canvasRef}
          className="bv-rain-canvas"
          onClick={onCanvasClick}
        />
      </div>

      {gpuError ? (
        <div className="bv-rain-error" role="status">
          <span className="bv-rain-error-kicker">RESONATOR</span>
          <strong className="bv-rain-error-title">Hardware WebGPU unavailable</strong>
          <p className="bv-rain-error-body">{gpuError}</p>
          <button
            type="button"
            className="bv-rain-error-btn"
            onClick={() => {
              setGpuError(null);
              setRetryEpoch((n) => n + 1);
            }}
          >
            Try again
          </button>
        </div>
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
                {interpreter && <span className="bv-res-paused-flag">PAUSED</span>}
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
              <div className="bv-res-latest">
                <span
                  ref={latestPipRef}
                  className="bv-res-latest-pip"
                  style={{
                    ["--lane-col" as string]: isInterpreting
                      ? isLight
                        ? "#b57206"
                        : "#f5be4f"
                      : isLight
                        ? "#1b3358"
                        : "#f0f4ff",
                  }}
                />
                <span
                  ref={latestTextRef}
                  className="bv-res-latest-text"
                  style={isInterpreting ? { display: "none" } : undefined}
                >
                  Listening to the live stream…
                </span>
                {interpreter && (
                  <span className="bv-res-latest-text">
                    {interpreter.usingRealNeighborhoods
                      ? `${interpreter.regions.filter((r) => !r.loose).length} neighborhoods`
                      : "Mapping neighborhoods"}
                    {" · "}
                    {interpreter.totalEvents} events ({interpreter.windowSec}s)
                    {interpreter.bridges.length > 0 && ` · ${interpreter.bridges.length} links`}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Bottom-Left: Live Event Telemetry (6-Band Equalizer + Events/sec Counter) */}
          <div className="bv-res-bl" aria-label="Live activity telemetry">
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

      {/* Click-to-Pause Field Interpreter Overlay (HUD-native) */}
      {interpreter && !gpuError && (
        <div
          className="bv-res-interp"
          role="region"
          aria-label="Resonator Field Interpreter"
          onClick={closeInterpreter}
        >
          <div
            className="bv-res-interp-plate"
            style={{ width: stageSize.width, height: stageSize.height }}
          >
            {/* Architectural Field Plate SVG: delicate optical hairlines, bridges & selected event coordinates */}
            <svg
              className="bv-res-interp-svg"
              viewBox={`0 0 ${stageSize.width} ${stageSize.height}`}
              aria-hidden="true"
            >
            {/* 1. Channel-affinity hairlines from selected neighborhood to related neighbors */}
            {selectedRegion &&
              selectedRegion.related.map((relId) => {
                const peer = regionById.get(relId);
                if (!peer) return null;
                return (
                  <line
                    key={`rel-${selectedRegion.id}-${peer.id}`}
                    className="bv-res-interp-affinity"
                    x1={selectedRegion.cx * stageSize.width}
                    y1={selectedRegion.cy * stageSize.height}
                    x2={peer.cx * stageSize.width}
                    y2={peer.cy * stageSize.height}
                  />
                );
              })}

            {/* 2. Recent verified causal bridges between neighborhoods */}
            {interpreter.bridges.map((br, idx) => {
              const x0 = br.fromX * stageSize.width;
              const y0 = br.fromY * stageSize.height;
              const x1 = br.toX * stageSize.width;
              const y1 = br.toY * stageSize.height;
              const dx = x1 - x0;
              const dy = y1 - y0;
              const dist = Math.hypot(dx, dy);
              if (dist < 6) return null;
              const bow = Math.min(38, dist * 0.16);
              const mx = (x0 + x1) * 0.5 - (dy / dist) * bow;
              const my = (y0 + y1) * 0.5 + (dx / dist) * bow;
              const touchesSelected =
                !selectedRegion ||
                br.fromGroup === selectedRegion.id ||
                br.toGroup === selectedRegion.id;
              const col = palette[br.lane] ?? palette.message;
              return (
                <g
                  key={`br-${idx}-${br.ts}`}
                  className={`bv-res-interp-bridge${touchesSelected ? " is-hot" : ""}`}
                  style={{ ["--lane-col" as string]: col }}
                >
                  <path d={`M ${x0.toFixed(1)} ${y0.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`} />
                  {touchesSelected && <circle cx={x1.toFixed(1)} cy={y1.toFixed(1)} r={1.8} />}
                </g>
              );
            })}

            {/* 3. Working neighborhood optical hairlines + plotted recent event coordinates */}
            {interpreter.regions.map((reg) => {
              const cx = reg.cx * stageSize.width;
              const cy = reg.cy * stageSize.height;
              const rx = reg.rx * stageSize.width;
              const ry = reg.ry * stageSize.height;
              const isSelected = selectedRegion?.id === reg.id;
              const isRelated = Boolean(
                selectedRegion &&
                  !isSelected &&
                  (selectedRegion.related.includes(reg.id) ||
                    selectedRegion.linkedPeers.some((p) => p.regionId === reg.id)),
              );
              const isActive = reg.totalEvents > 0;
              const tint = reg.dominantLane ? palette[reg.dominantLane] : palette.message;
              const tick = 5;

              return (
                <g
                  key={`reg-${reg.id}`}
                  className={`bv-res-interp-region${isSelected ? " is-selected" : ""}${isActive ? " is-active" : ""}${isRelated ? " is-related" : ""}`}
                  style={{ ["--reg-col" as string]: tint }}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setSelectedRegionId(reg.id);
                  }}
                >
                  <ellipse
                    className="bv-res-interp-fill"
                    cx={cx}
                    cy={cy}
                    rx={rx}
                    ry={ry}
                  />
                  <ellipse
                    className="bv-res-interp-ring"
                    cx={cx}
                    cy={cy}
                    rx={rx}
                    ry={ry}
                  />
                  {isSelected && (
                    <g className="bv-res-interp-ticks">
                      <line x1={cx} y1={cy - ry - tick} x2={cx} y2={cy - ry + 1} />
                      <line x1={cx} y1={cy + ry - 1} x2={cx} y2={cy + ry + tick} />
                      <line x1={cx - rx - tick} y1={cy} x2={cx - rx + 1} y2={cy} />
                      <line x1={cx + rx - 1} y1={cy} x2={cx + rx + tick} y2={cy} />
                    </g>
                  )}
                  {reg.plotEvents.map((evItem, idx) => (
                    <circle
                      key={`ev-${evItem.id}`}
                      className={`bv-res-interp-dot${evItem.priority === "hero" ? " is-hero" : ""}${isSelected ? " is-selected-ev" : ""}${idx < 3 && isSelected ? " is-fresh" : ""}`}
                      cx={evItem.x * stageSize.width}
                      cy={evItem.y * stageSize.height}
                      r={isSelected ? (evItem.priority === "hero" ? 2.6 : 1.6) : 1.2}
                      style={{ ["--lane-col" as string]: palette[evItem.lane] }}
                    />
                  ))}
                </g>
              );
            })}
          </svg>

          {/* Bare HUD Neighborhood Indices (typographic, zero pill capsules) */}
          <div className="bv-res-interp-tags">
            {interpreter.regions.map((reg) => {
              const isSelected = selectedRegion?.id === reg.id;
              const isActive = reg.totalEvents > 0;
              const tint = reg.dominantLane ? palette[reg.dominantLane] : palette.message;
              return (
                <button
                  key={`tag-${reg.id}`}
                  type="button"
                  className={`bv-res-interp-tag${isSelected ? " is-selected" : ""}${isActive ? " is-active" : ""}`}
                  style={{
                    left: `${(reg.cx * 100).toFixed(2)}%`,
                    top: `${(reg.cy * 100).toFixed(2)}%`,
                    ["--reg-col" as string]: tint,
                  }}
                  aria-pressed={isSelected}
                  aria-label={`${reg.title}: ${reg.totalEvents} recent events`}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setSelectedRegionId(reg.id);
                  }}
                >
                  {isActive && <span className="bv-res-interp-tag-pip" aria-hidden="true" />}
                  <span className="bv-res-interp-tag-idx">{reg.label}</span>
                  {isActive && (
                    <span className="bv-res-interp-tag-num">{reg.totalEvents}</span>
                  )}
                </button>
              );
            })}
          </div>
          </div>

          {/* Bottom-Left HUD Neighborhood Readout (styled identically to the live EQ HUD) */}
          <aside
            className="bv-res-interp-hud"
            aria-label="Neighborhood details"
            onClick={(ev) => ev.stopPropagation()}
          >
            {selectedRegion ? (
              <>
                <div className="bv-res-interp-hud-head">
                  <div className="bv-res-interp-hud-id">
                    <div className="bv-res-interp-hud-kicker">
                      {selectedRegion.synthetic
                        ? `CLUSTER ${selectedRegion.label}`
                        : selectedRegion.loose
                          ? "PERIPHERY"
                          : `NEIGHBORHOOD ${selectedRegion.label}`}
                    </div>
                    <div className="bv-res-interp-hud-sub">
                      {selectedRegion.synthetic ? (
                        <span>Spatial cluster · {interpreter.windowSec}s</span>
                      ) : selectedRegion.loose ? (
                        <span>Unmapped participants · {interpreter.windowSec}s</span>
                      ) : (
                        <span>
                          ~{selectedRegion.people} people · {selectedRegion.channels} channels
                        </span>
                      )}
                      {!publicMode && selectedRegion.topChannels.length > 0 && (
                        <span className="bv-res-interp-hud-chans">
                          {" · "}
                          {selectedRegion.topChannels.map((ch) => `#${ch}`).join(", ")}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="bv-res-interp-hud-right">
                    <div className="bv-res-interp-hud-count">
                      <span className="bv-res-interp-hud-num">{selectedRegion.totalEvents}</span>
                      <span className="bv-res-interp-hud-unit">
                        {selectedRegion.totalEvents === 1 ? "event" : "events"}
                      </span>
                    </div>
                    {interpreter.regions.length > 1 && (
                      <div className="bv-res-interp-step">
                        <button
                          type="button"
                          className="bv-res-interp-step-btn"
                          aria-label="Previous neighborhood"
                          onClick={() => stepSelectedRegion(-1)}
                        >
                          ‹
                        </button>
                        <button
                          type="button"
                          className="bv-res-interp-step-btn"
                          aria-label="Next neighborhood"
                          onClick={() => stepSelectedRegion(1)}
                        >
                          ›
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Hairline Signal Mix Spectrum */}
                {selectedRegion.totalEvents > 0 && (
                  <div className="bv-res-interp-mix">
                    <div className="bv-res-interp-mix-bar" aria-hidden="true">
                      {VISIBLE_LANES.map((spec) => {
                        const cnt = selectedRegion.laneCounts[spec.lane];
                        if (cnt <= 0) return null;
                        return (
                          <span
                            key={spec.lane}
                            style={{
                              flexGrow: cnt,
                              background: isLight ? spec.lightColor : spec.color,
                            }}
                          />
                        );
                      })}
                      {selectedRegion.ambientCount > 0 && (
                        <span
                          style={{
                            flexGrow: selectedRegion.ambientCount,
                            background: palette.pulse,
                            opacity: 0.4,
                          }}
                        />
                      )}
                    </div>
                    <div className="bv-res-interp-mix-items">
                      {VISIBLE_LANES.map((spec) => {
                        const cnt = selectedRegion.laneCounts[spec.lane];
                        if (cnt <= 0) return null;
                        return (
                          <span
                            key={spec.lane}
                            className="bv-res-interp-mix-item"
                            style={{ ["--lane-col" as string]: isLight ? spec.lightColor : spec.color }}
                          >
                            <span className="bv-res-interp-mix-pip" aria-hidden="true" />
                            <span>{spec.short}</span>
                            <strong>{cnt}</strong>
                          </span>
                        );
                      })}
                      {selectedRegion.ambientCount > 0 && (
                        <span
                          className="bv-res-interp-mix-item is-muted"
                          style={{ ["--lane-col" as string]: palette.pulse }}
                        >
                          <span className="bv-res-interp-mix-pip" aria-hidden="true" />
                          <span>Pulse</span>
                          <strong>{selectedRegion.ambientCount}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Bare Inline Causal Links / Related Neighborhoods */}
                {(selectedRegion.linkedPeers.length > 0 || selectedRegion.related.length > 0) && (
                  <div className="bv-res-interp-links">
                    <span className="bv-res-interp-links-label">
                      {selectedRegion.linkedPeers.length > 0 ? "LINKS" : "NEAR"}
                    </span>
                    <div className="bv-res-interp-peers">
                      {selectedRegion.linkedPeers.length > 0
                        ? selectedRegion.linkedPeers.map((peer) => (
                            <button
                              key={`link-${peer.regionId}`}
                              type="button"
                              className="bv-res-interp-peer"
                              onClick={() => setSelectedRegionId(peer.regionId)}
                            >
                              <span className="bv-res-interp-peer-idx">{peer.label}</span>
                              <span className="bv-res-interp-peer-kind">
                                {BRIDGE_KIND_LABELS[peer.kinds[0]]}
                                {peer.count > 1 ? ` ×${peer.count}` : ""}
                              </span>
                            </button>
                          ))
                        : selectedRegion.related.map((relId) => {
                            const peer = regionById.get(relId);
                            if (!peer) return null;
                            return (
                              <button
                                key={`aff-${relId}`}
                                type="button"
                                className="bv-res-interp-peer"
                                onClick={() => setSelectedRegionId(relId)}
                              >
                                <span className="bv-res-interp-peer-idx">{peer.label}</span>
                              </button>
                            );
                          })}
                    </div>
                  </div>
                )}

                {/* Recent Redacted Events (exact bv-res-latest pip + text grammar) */}
                {selectedRegion.recentEvents.length > 0 ? (
                  <div className="bv-res-interp-feed">
                    {selectedRegion.recentEvents.map((evItem) => (
                      <div
                        key={evItem.id}
                        className="bv-res-interp-ev"
                        style={{ ["--lane-col" as string]: palette[evItem.lane] }}
                      >
                        <span className="bv-res-interp-ev-pip" aria-hidden="true" />
                        <span className="bv-res-interp-ev-label">
                          {!publicMode && evItem.detailLabel ? evItem.detailLabel : evItem.label}
                        </span>
                        {evItem.bridgeKind && (
                          <span className="bv-res-interp-ev-kind">
                            · {BRIDGE_KIND_LABELS[evItem.bridgeKind]}
                          </span>
                        )}
                        <span className="bv-res-interp-ev-ago">
                          {formatPausedAgo(interpreter.pausedAt - evItem.ts)}
                        </span>
                      </div>
                    ))}
                    {selectedRegion.heroCount > 0 && selectedRegion.ambientCount > 0 && (
                      <div className="bv-res-interp-feed-foot">
                        +{selectedRegion.ambientCount} presence &amp; typing pulses
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="bv-res-interp-empty">
                    Quiet over the last {interpreter.windowSec}s — click another index on the field.
                  </p>
                )}
              </>
            ) : (
              <div className="bv-res-interp-empty-wrap">
                <div className="bv-res-interp-hud-kicker">INTERPRETER</div>
                <p className="bv-res-interp-empty">
                  Listening for live signals. Resume for a moment, then click anywhere to inspect.
                </p>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* Top-Right: Bare architectural action — About (live) or Resume (paused) */}
      <div className="bv-res-tr">
        {isInterpreting ? (
          <button
            type="button"
            className="bv-res-about-btn bv-res-resume-btn"
            onClick={closeInterpreter}
          >
            Resume
          </button>
        ) : (
          <button
            type="button"
            className={`bv-res-about-btn${showAbout ? " is-active" : ""}`}
            onClick={() => setShowAbout((v) => !v)}
            aria-expanded={showAbout}
          >
            About
          </button>
        )}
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
                    <span className="bv-about-note-label">Interpreter</span>
                    <p>
                      Click anywhere on the field (or press Space) to pause and inspect the
                      community&rsquo;s working neighborhoods, causal links, and the recent events
                      each region received.
                    </p>
                  </div>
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
