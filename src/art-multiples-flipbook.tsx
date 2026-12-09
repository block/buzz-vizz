// Interactive Onion-Skin Flipbook view for Small Multiples.
// Lets you scrub manually through every day in the active range with a critically-damped
// eased scrubber (slow -> fast -> slow glide), translucent onion-skin trails across neighboring
// days, optional live slow -> fast -> slow playback, and synthesized split-flap card clicks.
import { React } from "./react";
import { artPref, isAudioMutedPref, setAudioMutedPref } from "./art-audio";
import {
  computeFlipSchedule,
  createDiagonalHatchPattern,
  createSplitFlapAudioEngine,
  type SplitFlapAudioEngine,
} from "./art-multiples-export";
import {
  formatWeekdayShortDate,
  type MultiplesDataset,
} from "./art-multiples-model";
import {
  getMultiplesExportPalette,
  type DayCellRenderer,
} from "./art-multiples-renderers";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";

export type FlipbookSpringState = {
  pos: number;
  vel: number;
};

/**
 * Analytical critically-damped 2nd-order spring step (zero overshoot, unconditionally stable).
 * Accelerates smoothly out of rest into a fast middle riffle, then decelerates cleanly onto `target`.
 */
export function stepFlipbookSpring(
  state: FlipbookSpringState,
  target: number,
  dtSec: number,
  omega = 12.5,
): FlipbookSpringState {
  const dt = Math.max(0, Math.min(0.05, dtSec));
  if (dt === 0) return state;
  const x0 = state.pos - target;
  const v0 = state.vel;
  const exp = Math.exp(-omega * dt);
  const c2 = v0 + omega * x0;
  const nextX = (x0 + c2 * dt) * exp;
  const nextV = (v0 - c2 * omega * dt) * exp;
  if (Math.abs(nextX) < 0.002 && Math.abs(nextV) < 0.01) {
    return { pos: target, vel: 0 };
  }
  return { pos: target + nextX, vel: nextV };
}

function readPrefOnion(): boolean {
  return artPref.get("multiples-flipbook-onion", "1") !== "0";
}

function formatFlipDate(startSec: number): string {
  const d = new Date(startSec * 1000);
  return `${formatWeekdayShortDate(startSec).toUpperCase()}, ${d.getFullYear()}`;
}

export type MultiplesFlipbookProps = {
  dataset: MultiplesDataset;
  renderer: DayCellRenderer;
  selectedKey: string | null;
  inspectorOpen: boolean;
  onActiveDayChange: (dayKey: string) => void;
  onToggleInspector: (dayKey: string) => void;
};

const ONION_PAST_ALPHAS = [0.28, 0.16, 0.09, 0.045] as const;

export function MultiplesFlipbook({
  dataset,
  renderer,
  selectedKey,
  inspectorOpen,
  onActiveDayChange,
  onToggleInspector,
}: MultiplesFlipbookProps) {
  const days = dataset.days;
  const count = days.length;
  const maxIdx = Math.max(0, count - 1);

  const rootRef = React.useRef<HTMLDivElement>(null);
  const stageRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const trackRef = React.useRef<HTMLDivElement>(null);
  const fillRef = React.useRef<HTMLDivElement>(null);
  const thumbRef = React.useRef<HTMLDivElement>(null);
  const targetMarkerRef = React.useRef<HTMLDivElement>(null);

  // Determine initial index (start at selected day if present, otherwise most recent day)
  const initialIndex = React.useMemo(() => {
    if (count === 0) return 0;
    if (selectedKey) {
      const idx = days.findIndex((d) => d.dayKey === selectedKey);
      if (idx >= 0) return idx;
    }
    return count - 1;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [activeIdx, setActiveIdx] = React.useState<number>(initialIndex);
  const [onionSkin, setOnionSkin] = React.useState<boolean>(readPrefOnion);
  const [playing, setPlaying] = React.useState<boolean>(false);
  const [muted, setMuted] = React.useState<boolean>(isAudioMutedPref);
  const [isLight, setIsLight] = React.useState<boolean>(false);
  const [stagePx, setStagePx] = React.useState<number>(480);

  // Continuous animation & spring refs (driven in rAF without React re-render overhead)
  const springRef = React.useRef<FlipbookSpringState>({ pos: initialIndex, vel: 0 });
  const targetRef = React.useRef<number>(initialIndex);
  const lastCardIdxRef = React.useRef<number>(initialIndex);
  const lastFlipTsRef = React.useRef<number>(0);
  const draggingRef = React.useRef<boolean>(false);
  const playingRef = React.useRef<boolean>(false);
  const playStartTsRef = React.useRef<number>(0);
  const rafIdRef = React.useRef<number>(0);
  const wheelSnapTimerRef = React.useRef<number>(0);
  const lastFrameTsRef = React.useRef<number>(0);
  const audioRef = React.useRef<SplitFlapAudioEngine | null>(null);
  const mutedRef = React.useRef<boolean>(muted);
  const onionRef = React.useRef<boolean>(onionSkin);
  const isLightRef = React.useRef<boolean>(isLight);
  const hatchCacheRef = React.useRef<{ key: string; pattern: CanvasPattern | null }>({
    key: "",
    pattern: null,
  });

  mutedRef.current = muted;
  onionRef.current = onionSkin;
  isLightRef.current = isLight;
  playingRef.current = playing;

  const schedule = React.useMemo(() => computeFlipSchedule(count), [count]);
  const peakDayTotal = React.useMemo(
    () => Math.max(1, ...days.map((d) => d.totalCount)),
    [days],
  );

  const ensureAudio = React.useCallback((): SplitFlapAudioEngine | null => {
    if (mutedRef.current) return null;
    if (!audioRef.current) {
      audioRef.current = createSplitFlapAudioEngine("speakers");
    }
    return audioRef.current;
  }, []);

  React.useEffect(() => {
    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      if (wheelSnapTimerRef.current) window.clearTimeout(wheelSnapTimerRef.current);
      audioRef.current?.close();
      audioRef.current = null;
    };
  }, []);

  // Observe Buzz Vizz dark/light theme attribute so the canvas palette stays in sync
  React.useEffect(() => {
    const host = rootRef.current?.closest("[data-bv-theme]");
    if (!host) return;
    const syncTheme = () => {
      setIsLight(host.getAttribute("data-bv-theme") === "light");
    };
    syncTheme();
    const mo = new MutationObserver(syncTheme);
    mo.observe(host, { attributes: true, attributeFilter: ["data-bv-theme"] });
    return () => mo.disconnect();
  }, []);

  // Measure available square stage box responsively
  React.useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const side = Math.floor(Math.min(rect.width, rect.height));
      if (side >= 160) setStagePx(Math.min(680, side));
    };
    measure();
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // Keep scrubber DOM markers tightly synced to continuous spring pos + target pos
  const syncScrubberDom = React.useCallback(
    (pos: number, target: number) => {
      const denom = Math.max(1, maxIdx);
      const frac = maxIdx === 0 ? 1 : Math.max(0, Math.min(1, pos / denom));
      const targetFrac = maxIdx === 0 ? 1 : Math.max(0, Math.min(1, target / denom));
      if (fillRef.current) {
        fillRef.current.style.width = `${(frac * 100).toFixed(3)}%`;
      }
      if (thumbRef.current) {
        thumbRef.current.style.left = `${(frac * 100).toFixed(3)}%`;
      }
      if (targetMarkerRef.current) {
        const showTarget = !playingRef.current && Math.abs(target - pos) > 0.25;
        targetMarkerRef.current.style.opacity = showTarget ? "1" : "0";
        targetMarkerRef.current.style.left = `${(targetFrac * 100).toFixed(3)}%`;
      }
    },
    [maxIdx],
  );

  // Paint one retina-crisp onion-skin frame onto the hero canvas
  const drawFrame = React.useCallback(
    (displayPos: number, velocity: number) => {
      const canvas = canvasRef.current;
      if (!canvas || count === 0) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      const cssSize = stagePx;
      const pxSize = Math.round(cssSize * dpr);
      if (canvas.width !== pxSize || canvas.height !== pxSize) {
        canvas.width = pxSize;
        canvas.height = pxSize;
      }

      const palette = getMultiplesExportPalette(isLightRef.current);
      const heroSize = Math.round(cssSize * 0.94);
      const heroX = Math.round((cssSize - heroSize) * 0.5);
      const heroY = Math.round((cssSize - heroSize) * 0.5);

      const hatchKey = `${palette.isLight ? "L" : "D"}:${heroSize}`;
      let hatch = hatchCacheRef.current.pattern;
      if (hatchCacheRef.current.key !== hatchKey) {
        hatch = createDiagonalHatchPattern(ctx, palette, heroSize, true);
        hatchCacheRef.current = { key: hatchKey, pattern: hatch };
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = palette.paper;
      ctx.fillRect(0, 0, cssSize, cssSize);

      const active = Math.max(0, Math.min(maxIdx, Math.round(displayPos)));

      // Onion-skin trails: past days (-4..-1) + whisper-faint look-ahead (+1)
      if (onionRef.current && count > 1) {
        const velBoost = Math.min(1.45, 1 + Math.abs(velocity) * 0.035);
        for (let k: number = ONION_PAST_ALPHAS.length; k >= 1; k--) {
          const gi = active - k;
          if (gi < 0) continue;
          const dist = Math.max(0.4, Math.abs(displayPos - gi));
          const fade = Math.min(1.25, k / dist);
          const alpha = Math.min(0.42, ONION_PAST_ALPHAS[k - 1] * fade * velBoost);
          if (renderer.drawCanvasGhost) {
            renderer.drawCanvasGhost({
              ctx,
              x: heroX,
              y: heroY,
              size: heroSize,
              day: days[gi],
              dataset,
              scaleMode: "shared",
              palette,
              opacity: alpha,
              adjacent: k === 1,
            });
          } else {
            ctx.save();
            ctx.globalAlpha = alpha;
            renderer.drawCanvasCell({
              ctx,
              x: heroX,
              y: heroY,
              size: heroSize,
              day: days[gi],
              dataset,
              scaleMode: "shared",
              palette,
              hatchPattern: null,
            });
            ctx.restore();
          }
        }

        const nextIdx = active + 1;
        if (nextIdx < count && renderer.drawCanvasGhost) {
          renderer.drawCanvasGhost({
            ctx,
            x: heroX,
            y: heroY,
            size: heroSize,
            day: days[nextIdx],
            dataset,
            scaleMode: "shared",
            palette,
            opacity: 0.14,
            forward: true,
          });
        }
      }

      // Active hero card with full detail (cardinal clock ticks + diagonal hatch + shaded humans)
      renderer.drawCanvasCell({
        ctx,
        x: heroX,
        y: heroY,
        size: heroSize,
        day: days[active],
        dataset,
        scaleMode: "shared",
        palette,
        hatchPattern: hatch,
        detail: true,
      });

      ctx.restore();
    },
    [count, maxIdx, stagePx, renderer, days, dataset],
  );

  // Trigger split-flap click & notify parent whenever displayPos crosses a new integer day
  const handleCardCrossed = React.useCallback(
    (nextIdx: number, now: number, emitSound: boolean) => {
      if (nextIdx === lastCardIdxRef.current) return;
      const dtMs = lastFlipTsRef.current > 0 ? now - lastFlipTsRef.current : 180;
      lastCardIdxRef.current = nextIdx;
      lastFlipTsRef.current = now;
      setActiveIdx(nextIdx);
      const day = days[nextIdx];
      if (day) {
        onActiveDayChange(day.dayKey);
        if (emitSound && !mutedRef.current && dtMs >= 22) {
          ensureAudio()?.triggerFlap({
            index: nextIdx,
            intensity: day.totalCount / peakDayTotal,
            durationMs: Math.max(30, Math.min(360, dtMs)),
          });
        }
      }
    },
    [days, onActiveDayChange, peakDayTotal, ensureAudio],
  );

  // Core animation loop: drives either slow->fast->slow Playback or the critically-damped eased scrubber
  const kickLoop = React.useCallback(() => {
    if (rafIdRef.current) return;
    lastFrameTsRef.current = performance.now();

    const tick = (now: number) => {
      rafIdRef.current = 0;
      const dtSec = Math.max(0.001, (now - lastFrameTsRef.current) / 1000);
      lastFrameTsRef.current = now;

      if (playingRef.current) {
        const elapsed = now - playStartTsRef.current;
        if (elapsed >= schedule.totalDurationMs) {
          springRef.current = { pos: maxIdx, vel: 0 };
          targetRef.current = maxIdx;
          handleCardCrossed(maxIdx, now, true);
          syncScrubberDom(maxIdx, maxIdx);
          drawFrame(maxIdx, 0);
          playingRef.current = false;
          setPlaying(false);
          return;
        }

        let idx = maxIdx;
        for (let i = 0; i < schedule.startTimesMs.length; i++) {
          if (elapsed < schedule.startTimesMs[i] + schedule.durationsMs[i]) {
            idx = i;
            break;
          }
        }
        const dur = Math.max(1, schedule.durationsMs[idx] || 100);
        const sub = Math.max(0, Math.min(1, (elapsed - schedule.startTimesMs[idx]) / dur));
        const continuous = Math.min(maxIdx, idx + sub * 0.999);
        const approxVel = 1000 / dur;
        springRef.current = { pos: continuous, vel: approxVel };
        targetRef.current = continuous;
        handleCardCrossed(idx, now, true);
        syncScrubberDom(continuous, continuous);
        drawFrame(continuous, approxVel);
        rafIdRef.current = requestAnimationFrame(tick);
        return;
      }

      // Eased critically-damped manual scrub spring
      const next = stepFlipbookSpring(springRef.current, targetRef.current, dtSec, 12.5);
      springRef.current = next;
      const clampedPos = Math.max(0, Math.min(maxIdx, next.pos));
      const roundedIdx = Math.max(0, Math.min(maxIdx, Math.round(clampedPos)));
      handleCardCrossed(roundedIdx, now, true);
      syncScrubberDom(clampedPos, targetRef.current);
      drawFrame(clampedPos, next.vel);

      const settled =
        !draggingRef.current &&
        Math.abs(next.pos - targetRef.current) < 0.002 &&
        Math.abs(next.vel) < 0.01;
      if (!settled) {
        rafIdRef.current = requestAnimationFrame(tick);
      }
    };

    rafIdRef.current = requestAnimationFrame(tick);
  }, [schedule, maxIdx, handleCardCrossed, syncScrubberDom, drawFrame]);

  // Clamp indices when date range or dataset changes
  React.useEffect(() => {
    const clampedTarget = Math.max(0, Math.min(maxIdx, targetRef.current));
    const clampedPos = Math.max(0, Math.min(maxIdx, springRef.current.pos));
    targetRef.current = clampedTarget;
    springRef.current = { pos: clampedPos, vel: 0 };
    const idx = Math.round(clampedPos);
    lastCardIdxRef.current = idx;
    setActiveIdx(idx);
    syncScrubberDom(clampedPos, clampedTarget);
    drawFrame(clampedPos, 0);
  }, [count, maxIdx, drawFrame, syncScrubberDom]);

  // Re-sync if parent changes `selectedKey` (e.g. stepping inside the Day Inspector)
  React.useEffect(() => {
    if (!selectedKey || count === 0) return;
    const idx = days.findIndex((d) => d.dayKey === selectedKey);
    if (idx < 0 || idx === Math.round(targetRef.current)) return;
    playingRef.current = false;
    setPlaying(false);
    targetRef.current = idx;
    kickLoop();
  }, [selectedKey, count, days, kickLoop]);

  // Redraw immediately when onionSkin, theme, renderer, or stage size changes
  React.useEffect(() => {
    drawFrame(springRef.current.pos, springRef.current.vel);
    syncScrubberDom(springRef.current.pos, targetRef.current);
  }, [onionSkin, isLight, renderer, stagePx, drawFrame, syncScrubberDom]);

  const setScrubTarget = React.useCallback(
    (nextTarget: number, snap = false) => {
      if (count <= 1) return;
      playingRef.current = false;
      setPlaying(false);
      const clamped = Math.max(0, Math.min(maxIdx, snap ? Math.round(nextTarget) : nextTarget));
      targetRef.current = clamped;
      syncScrubberDom(springRef.current.pos, clamped);
      kickLoop();
    },
    [count, maxIdx, syncScrubberDom, kickLoop],
  );

  const stepBy = React.useCallback(
    (delta: number) => {
      const base = Math.round(targetRef.current);
      setScrubTarget(base + delta, true);
    },
    [setScrubTarget],
  );

  const togglePlay = React.useCallback(() => {
    if (count <= 1) return;
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
      const snap = Math.max(0, Math.min(maxIdx, Math.round(springRef.current.pos)));
      targetRef.current = snap;
      kickLoop();
      return;
    }
    // Start slow -> fast -> slow split-flap run; rewind to Day 0 if already at the end
    const curIdx = Math.round(springRef.current.pos);
    const startIdx = curIdx >= maxIdx ? 0 : curIdx;
    const offsetMs = schedule.startTimesMs[startIdx] ?? 0;
    playStartTsRef.current = performance.now() - offsetMs;
    if (startIdx === 0) {
      springRef.current = { pos: 0, vel: 0 };
      targetRef.current = 0;
      lastCardIdxRef.current = -1;
    }
    ensureAudio();
    playingRef.current = true;
    setPlaying(true);
    kickLoop();
  }, [count, maxIdx, schedule, ensureAudio, kickLoop]);

  const toggleOnion = React.useCallback(() => {
    setOnionSkin((prev) => {
      const next = !prev;
      artPref.set("multiples-flipbook-onion", next ? "1" : "0");
      return next;
    });
  }, []);

  const toggleSound = React.useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      setAudioMutedPref(next);
      if (next) {
        audioRef.current?.close();
        audioRef.current = null;
      } else {
        ensureAudio();
      }
      return next;
    });
  }, [ensureAudio]);

  // Scrubber pointer drag + click-to-riffle
  const posFromClientX = React.useCallback(
    (clientX: number): number => {
      const el = trackRef.current;
      if (!el || maxIdx === 0) return 0;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return frac * maxIdx;
    },
    [maxIdx],
  );

  const onTrackPointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || count <= 1) return;
      e.preventDefault();
      draggingRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore in synthetic tests
      }
      ensureAudio();
      setScrubTarget(posFromClientX(e.clientX), false);
    },
    [count, ensureAudio, posFromClientX, setScrubTarget],
  );

  const onTrackPointerMove = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      setScrubTarget(posFromClientX(e.clientX), false);
    },
    [posFromClientX, setScrubTarget],
  );

  const onTrackPointerUp = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      // Settle cleanly onto the nearest integer day
      setScrubTarget(Math.round(targetRef.current), true);
    },
    [setScrubTarget],
  );

  // Subtle wheel / two-finger trackpad jog-scrubbing over the flipbook stage
  const onStageWheel = React.useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (count <= 1) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 1) return;
      e.preventDefault();
      ensureAudio();
      const step = Math.max(-4, Math.min(4, delta / 55));
      setScrubTarget(targetRef.current + step, false);
      if (wheelSnapTimerRef.current) window.clearTimeout(wheelSnapTimerRef.current);
      wheelSnapTimerRef.current = window.setTimeout(() => {
        wheelSnapTimerRef.current = 0;
        if (!draggingRef.current && !playingRef.current) {
          setScrubTarget(Math.round(targetRef.current), true);
        }
      }, 150);
    },
    [count, ensureAudio, setScrubTarget],
  );

  // Scoped keyboard navigation for Flipbook (←/→, Shift+←/→, Space, Home/End)
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (!isEventInPluginScope(e, rootRef.current)) return;

      if (e.key === " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const delta = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 7 : 1);
        stepBy(delta);
        return;
      }
      if (e.key === "Home") {
        e.preventDefault();
        setScrubTarget(0, true);
        return;
      }
      if (e.key === "End") {
        e.preventDefault();
        setScrubTarget(maxIdx, true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePlay, stepBy, setScrubTarget, maxIdx]);

  const activeDay = days[Math.max(0, Math.min(maxIdx, activeIdx))];
  if (!activeDay) return null;

  const countWidth = String(count).length;
  const counterText = `${String(activeIdx + 1).padStart(countWidth, "0")} / ${count}`;
  const showTicks = count > 1 && count <= 110;

  return (
    <div ref={rootRef} className="bv-mult-flip" onWheel={onStageWheel}>
      <div className="bv-mult-flip-stage" ref={stageRef}>
        <button
          type="button"
          className="bv-mult-flip-card-btn"
          style={{ width: `${stagePx}px`, height: `${stagePx}px` }}
          onClick={() => onToggleInspector(activeDay.dayKey)}
          title="Click to inspect day details"
          aria-label={`${formatFlipDate(activeDay.start)}, ${activeDay.totalCount.toLocaleString()} messages. Click to inspect day details.`}
        >
          <canvas
            ref={canvasRef}
            className="bv-mult-flip-canvas"
            style={{ width: `${stagePx}px`, height: `${stagePx}px` }}
          />
        </button>
      </div>

      <div className="bv-mult-flip-dock">
        <div className="bv-mult-flip-meta">
          <div className="bv-mult-flip-date-group">
            <span className="bv-mult-flip-date">{formatFlipDate(activeDay.start)}</span>
            {activeDay.isToday && <span className="bv-mult-live-pill">Today</span>}
            <span className="bv-mult-flip-msgs">{activeDay.totalCount.toLocaleString()} messages</span>
          </div>
          <span className="bv-mult-flip-counter" aria-live="polite">
            {counterText}
          </span>
        </div>

        <div
          ref={trackRef}
          className="bv-mult-flip-track"
          role="slider"
          tabIndex={0}
          aria-label="Flipbook day scrubber"
          aria-valuemin={1}
          aria-valuemax={count}
          aria-valuenow={activeIdx + 1}
          aria-valuetext={`${formatFlipDate(activeDay.start)} (${counterText})`}
          onPointerDown={onTrackPointerDown}
          onPointerMove={onTrackPointerMove}
          onPointerUp={onTrackPointerUp}
          onPointerCancel={onTrackPointerUp}
        >
          <div className="bv-mult-flip-rail" aria-hidden />
          <div ref={fillRef} className="bv-mult-flip-fill" aria-hidden />
          {showTicks && (
            <div className="bv-mult-flip-ticks" aria-hidden>
              {days.map((d, i) => (
                <span
                  key={d.dayKey}
                  className={`bv-mult-flip-tick${i === activeIdx ? " on" : ""}`}
                  style={{ left: `${(i / Math.max(1, maxIdx)) * 100}%` }}
                />
              ))}
            </div>
          )}
          <div ref={targetMarkerRef} className="bv-mult-flip-target" aria-hidden />
          <div ref={thumbRef} className="bv-mult-flip-thumb" aria-hidden />
        </div>

        <div className="bv-mult-flip-bar">
          <div className="bv-mult-flip-actions">
            <button
              type="button"
              className={`bv-mult-flip-btn${playing ? " on" : ""}`}
              aria-pressed={playing}
              onClick={togglePlay}
              disabled={count <= 1}
              title={playing ? "Pause flipbook (Space)" : "Play slow→fast→slow flipbook (Space)"}
            >
              {playing ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              className={`bv-mult-flip-btn${onionSkin ? " on" : ""}`}
              aria-pressed={onionSkin}
              onClick={toggleOnion}
              title="Toggle onion-skin trails of neighboring days"
            >
              Onion skin
            </button>
            <button
              type="button"
              className={`bv-mult-flip-btn${!muted ? " on" : ""}`}
              aria-pressed={!muted}
              onClick={toggleSound}
              title={muted ? "Unmute split-flap click sound" : "Mute split-flap click sound"}
            >
              {muted ? "Muted" : "Sound"}
            </button>
          </div>

          <div className="bv-mult-flip-actions">
            <span className="bv-mult-flip-hint">Drag · Scroll · ←/→ · Space</span>
            <button
              type="button"
              className={`bv-mult-flip-btn${inspectorOpen ? " on" : ""}`}
              aria-pressed={inspectorOpen}
              onClick={() => onToggleInspector(activeDay.dayKey)}
              title="Inspect active day details"
            >
              Details
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
