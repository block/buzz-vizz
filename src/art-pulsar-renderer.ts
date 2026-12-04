// High-DPI Canvas 2D renderer for Pulsar — authentic Joy Division "Unknown Pleasures"
// (CP 1919) hidden-line occlusion ridgelines with live pulse ripples and hover inspection.
import { SLOTS } from "./art-drafting-history";
import {
  normalizeAmplitude,
  pickMarginLabelIndices,
  type PulsarDay,
  type PulsarMetric,
  type PulsarScale,
} from "./art-pulsar-model";

export type PulsarPalette = {
  bg: string;
  ink: string;
  inkDim: string;
  inkMuted: string;
  inkFaint: string;
  accent: string;
  accentSoft: string;
  agent: string;
  agentFill: string;
  grid: string;
  focusFill: string;
  todayInk: string;
};

export const DARK_PALETTE: PulsarPalette = {
  bg: "#050506",
  ink: "rgba(242, 242, 245, 0.92)",
  inkDim: "rgba(242, 242, 245, 0.30)",
  inkMuted: "rgba(182, 184, 192, 0.58)",
  inkFaint: "rgba(242, 242, 245, 0.14)",
  accent: "#ffd400",
  accentSoft: "rgba(255, 212, 0, 0.22)",
  agent: "#ffd400",
  agentFill: "rgba(255, 212, 0, 0.10)",
  grid: "rgba(242, 242, 245, 0.08)",
  focusFill: "rgba(255, 212, 0, 0.09)",
  todayInk: "#ffffff",
};

export const LIGHT_PALETTE: PulsarPalette = {
  bg: "#f8f7f3",
  ink: "rgba(20, 20, 22, 0.88)",
  inkDim: "rgba(20, 20, 22, 0.24)",
  inkMuted: "rgba(68, 70, 76, 0.62)",
  inkFaint: "rgba(20, 20, 22, 0.12)",
  accent: "#b57400",
  accentSoft: "rgba(181, 116, 0, 0.20)",
  agent: "#b57400",
  agentFill: "rgba(181, 116, 0, 0.09)",
  grid: "rgba(20, 20, 22, 0.08)",
  focusFill: "rgba(181, 116, 0, 0.08)",
  todayInk: "#0c0c0e",
};

export type PulsarLayout = {
  width: number;
  height: number;
  compact: boolean;
  /** Full horizontal span of the drawn horizontal baseline (including calm lead-in/lead-out). */
  plotLeft: number;
  plotRight: number;
  /** Inner horizontal span corresponding strictly to 00:00 .. 24:00 (slots 0..95). */
  dataLeft: number;
  dataRight: number;
  /** Baseline Y coordinate of row 0. */
  topY: number;
  /** Baseline Y coordinate of the last row. */
  bottomY: number;
  /** Vertical spacing between adjacent day baselines. */
  rowStep: number;
  /** Maximum vertical upward displacement of a normalized amplitude 1.0 peak. */
  peakHeight: number;
  /** Left margin X anchor for date labels. */
  labelRightX: number;
};

export type PulsarRenderParams = {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  days: readonly PulsarDay[];
  ceiling: number;
  metric: PulsarMetric;
  scale: PulsarScale;
  relief: number;
  light: boolean;
  compact: boolean;
  focusIndex: number | null;
  hoverSlot: number | null;
  nowSlot: number;
  /** 0..1 expanding pulse animation progress when a live message arrives on Today. */
  livePulse: number;
};

export type PulsarHit = {
  dayIndex: number;
  slot: number;
};

/** Compute responsive editorial frame geometry for the stacked ridgeline plot. */
export function computePulsarLayout(
  width: number,
  height: number,
  dayCount: number,
  relief: number,
  compact: boolean,
): PulsarLayout {
  const safeW = Math.max(240, width);
  const safeH = Math.max(220, height);
  const isNarrow = compact || safeW < 540;

  const leftGutter = isNarrow ? 50 : 76;
  const rightPad = isNarrow ? 18 : 44;
  const bottomPad = isNarrow ? 44 : 52;
  const topHeaderPad = isNarrow ? 56 : 64;

  const availW = Math.max(160, safeW - leftGutter - rightPad);
  // Preserve the iconic tall portrait print proportion on wide screens instead of stretching flat.
  const maxPrintW = isNarrow ? availW : Math.min(availW, Math.max(520, Math.min(820, safeH * 0.94)));
  const totalBlockW = maxPrintW + leftGutter;
  const blockLeft = Math.max(12, (safeW - totalBlockW) / 2);

  const plotLeft = blockLeft + leftGutter;
  const plotRight = plotLeft + maxPrintW;
  const shoulder = Math.max(10, Math.min(34, maxPrintW * 0.048));
  const dataLeft = plotLeft + shoulder;
  const dataRight = plotRight - shoulder;

  const usableH = Math.max(120, safeH - topHeaderPad - bottomPad);
  const count = Math.max(1, dayCount);

  // Reserve generous headroom above row 0 so the topmost peaks never clip.
  const maxPeakCap = Math.min(138, usableH * 0.24);
  const rawStep = count > 1 ? (usableH - maxPeakCap) / (count - 1) : 28;
  const rowStep = Math.max(3.4, Math.min(34, rawStep));
  const peakHeight = Math.min(maxPeakCap, Math.max(26, rowStep * relief));

  const stackH = count > 1 ? (count - 1) * rowStep : 0;
  // Center sparse stacks gently while letting dense stacks fill the full print frame.
  const slack = Math.max(0, usableH - (stackH + peakHeight));
  const topY = topHeaderPad + peakHeight + slack * 0.42;
  const bottomY = topY + stackH;

  return {
    width: safeW,
    height: safeH,
    compact: isNarrow,
    plotLeft,
    plotRight,
    dataLeft,
    dataRight,
    topY,
    bottomY,
    rowStep,
    peakHeight,
    labelRightX: plotLeft - (isNarrow ? 8 : 12),
  };
}

/** X coordinate for a slot index `q` in `[0, SLOTS - 1]`. */
export function slotToX(q: number, layout: PulsarLayout): number {
  const frac = (q + 0.5) / SLOTS;
  return layout.dataLeft + frac * (layout.dataRight - layout.dataLeft);
}

/** Map a canvas CSS X coordinate back to the nearest quarter-hour slot `0..95`. */
export function xToSlot(x: number, layout: PulsarLayout): number {
  const span = Math.max(1, layout.dataRight - layout.dataLeft);
  const frac = (x - layout.dataLeft) / span;
  return Math.max(0, Math.min(SLOTS - 1, Math.floor(frac * SLOTS)));
}

/**
 * Compute `(x, y)` control vertices for one ridge profile, anchored cleanly on the
 * horizontal baseline at `plotLeft` and `plotRight`.
 */
function buildRidgePoints(
  profile: Float32Array,
  y0: number,
  ceiling: number,
  scale: PulsarScale,
  layout: PulsarLayout,
): { xs: Float64Array; ys: Float64Array; len: number } {
  // 2 left baseline anchors + SLOTS data points + 2 right baseline anchors
  const len = SLOTS + 4;
  const xs = new Float64Array(len);
  const ys = new Float64Array(len);

  const shoulderW = layout.dataLeft - layout.plotLeft;
  xs[0] = layout.plotLeft;
  ys[0] = y0;
  xs[1] = layout.plotLeft + shoulderW * 0.65;
  ys[1] = y0;

  for (let q = 0; q < SLOTS; q++) {
    const x = slotToX(q, layout);
    const amp = normalizeAmplitude(profile[q], ceiling, scale);
    xs[q + 2] = x;
    ys[q + 2] = y0 - amp * layout.peakHeight;
  }

  xs[len - 2] = layout.plotRight - shoulderW * 0.65;
  ys[len - 2] = y0;
  xs[len - 1] = layout.plotRight;
  ys[len - 1] = y0;

  return { xs, ys, len };
}

/**
 * Trace a smooth quadratic-midpoint curve through `(xs, ys)` that never overshoots below `y0`
 * and keeps sharp pulsar peaks intact.
 */
function traceRidgeCurve(
  ctx: CanvasRenderingContext2D,
  xs: Float64Array,
  ys: Float64Array,
  len: number,
): void {
  ctx.beginPath();
  ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < len - 1; i++) {
    const midX = (xs[i] + xs[i + 1]) * 0.5;
    const midY = (ys[i] + ys[i + 1]) * 0.5;
    ctx.quadraticCurveTo(xs[i], ys[i], midX, midY);
  }
  ctx.lineTo(xs[len - 1], ys[len - 1]);
}

/**
 * Hit-test pointer `(x, y)` against the rendered ridgelines from front to back so pointing at
 * a tall mountain peak intuitively selects the day that owns that peak.
 */
export function hitTestPulsar(
  x: number,
  y: number,
  days: readonly PulsarDay[],
  ceiling: number,
  scale: PulsarScale,
  layout: PulsarLayout,
): PulsarHit | null {
  if (days.length === 0) return null;
  if (x < layout.plotLeft - 72 || x > layout.plotRight + 24) return null;
  if (y < layout.topY - layout.peakHeight - 16 || y > layout.bottomY + Math.max(20, layout.rowStep)) {
    return null;
  }

  const slot = xToSlot(x, layout);

  // Front-to-back occlusion hit-test: the frontmost ridge covering (x, y) wins.
  for (let i = days.length - 1; i >= 0; i--) {
    const d = days[i];
    const y0 = layout.topY + i * layout.rowStep;
    const pAmp = normalizeAmplitude(d.primaryProfile[slot], ceiling, scale);
    const sAmp = d.secondaryProfile ? normalizeAmplitude(d.secondaryProfile[slot], ceiling, scale) : 0;
    const topPeakY = y0 - Math.max(pAmp, sAmp) * layout.peakHeight;
    if (y >= topPeakY - 3 && y <= y0 + Math.min(5, layout.rowStep * 0.45)) {
      return { dayIndex: i, slot };
    }
  }

  // Fallback: nearest baseline row.
  const rawIdx = Math.round((y - layout.topY) / Math.max(1, layout.rowStep));
  const clamped = Math.max(0, Math.min(days.length - 1, rawIdx));
  return { dayIndex: clamped, slot };
}

/** Render the complete Unknown Pleasures / Pulsar frame onto a 2D canvas. */
export function renderPulsarCanvas(params: PulsarRenderParams): PulsarLayout {
  const {
    ctx,
    width,
    height,
    dpr,
    days,
    ceiling,
    metric,
    scale,
    relief,
    light,
    compact,
    focusIndex,
    hoverSlot,
    nowSlot,
    livePulse,
  } = params;

  const palette = light ? LIGHT_PALETTE : DARK_PALETTE;
  const layout = computePulsarLayout(width, height, days.length, relief, compact);

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Crisp opaque matte background.
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  if (days.length === 0) {
    ctx.restore();
    return layout;
  }

  // Whisper-quiet vertical time guides behind the entire stack (06:00, 12:00, 18:00).
  ctx.save();
  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 4]);
  for (const q of [24, 48, 72] as const) {
    const gx = Math.round(slotToX(q, layout)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(gx, layout.topY - Math.min(28, layout.peakHeight * 0.45));
    ctx.lineTo(gx, layout.bottomY + 12);
    ctx.stroke();
  }
  ctx.restore();

  const labelIndices = pickMarginLabelIndices(days, layout.rowStep, layout.compact ? 20 : 22);
  const hasFocus = focusIndex !== null && focusIndex >= 0 && focusIndex < days.length;

  let focusedGeom: {
    xs: Float64Array;
    ys: Float64Array;
    len: number;
    secXs?: Float64Array;
    secYs?: Float64Array;
    y0: number;
    day: PulsarDay;
  } | null = null;

  const monoFont = 'ui-monospace, "SF Mono", Menlo, monospace';
  const labelFontSize = layout.compact ? 9 : 10;

  // Painter's algorithm: draw back-to-front (oldest -> newest by default) with opaque occlusion fills.
  for (let i = 0; i < days.length; i++) {
    const day = days[i];
    const y0 = layout.topY + i * layout.rowStep;
    const isFocused = focusIndex === i;
    const geom = buildRidgePoints(day.primaryProfile, y0, ceiling, scale, layout);

    let secGeom: { xs: Float64Array; ys: Float64Array; len: number } | null = null;
    if (metric === "split" && day.secondaryProfile) {
      secGeom = buildRidgePoints(day.secondaryProfile, y0, ceiling, scale, layout);
    }

    if (isFocused) {
      focusedGeom = {
        xs: geom.xs,
        ys: geom.ys,
        len: geom.len,
        secXs: secGeom?.xs,
        secYs: secGeom?.ys,
        y0,
        day,
      };
    }

    // 1. Opaque hidden-line occlusion mask under the ridge curve (and under secondary peak in split mode).
    if (secGeom) {
      // Build combined upper envelope for occlusion so neither human nor agent peaks bleed behind.
      const envYs = new Float64Array(geom.len);
      for (let k = 0; k < geom.len; k++) {
        envYs[k] = Math.min(geom.ys[k], secGeom.ys[k]);
      }
      traceRidgeCurve(ctx, geom.xs, envYs, geom.len);
      ctx.lineTo(layout.plotRight, y0 + 1.5);
      ctx.lineTo(layout.plotLeft, y0 + 1.5);
      ctx.closePath();
      ctx.fillStyle = palette.bg;
      ctx.fill();
    } else {
      traceRidgeCurve(ctx, geom.xs, geom.ys, geom.len);
      ctx.lineTo(layout.plotRight, y0 + 1.5);
      ctx.lineTo(layout.plotLeft, y0 + 1.5);
      ctx.closePath();
      ctx.fillStyle = palette.bg;
      ctx.fill();
    }

    // Subtle highlight tint under the focused ridge silhouette.
    if (isFocused) {
      traceRidgeCurve(ctx, geom.xs, geom.ys, geom.len);
      ctx.lineTo(layout.plotRight, y0);
      ctx.lineTo(layout.plotLeft, y0);
      ctx.closePath();
      ctx.fillStyle = palette.focusFill;
      ctx.fill();
    }

    // 2. Primary ridge ink stroke.
    traceRidgeCurve(ctx, geom.xs, geom.ys, geom.len);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (isFocused) {
      ctx.strokeStyle = metric === "agents" ? palette.agent : palette.todayInk;
      ctx.lineWidth = 1.9;
    } else if (hasFocus) {
      ctx.strokeStyle = palette.inkDim;
      ctx.lineWidth = 1.0;
    } else if (day.isToday) {
      ctx.strokeStyle = metric === "agents" ? palette.agent : palette.todayInk;
      ctx.lineWidth = 1.5;
    } else if (metric === "agents") {
      ctx.strokeStyle = day.isWeekend ? palette.inkMuted : palette.ink;
      ctx.lineWidth = day.isWeekend ? 0.95 : 1.15;
    } else {
      ctx.strokeStyle = day.isWeekend ? palette.inkMuted : palette.ink;
      ctx.lineWidth = day.isWeekend ? 0.95 : 1.15;
    }
    ctx.stroke();

    // 3. Secondary agent ridge stroke in Split mode (bee-gold ink layered cleanly on the same day).
    if (secGeom) {
      if (!hasFocus || isFocused) {
        traceRidgeCurve(ctx, secGeom.xs, secGeom.ys, secGeom.len);
        ctx.lineTo(layout.plotRight, y0);
        ctx.lineTo(layout.plotLeft, y0);
        ctx.closePath();
        ctx.fillStyle = palette.agentFill;
        ctx.fill();
      }
      traceRidgeCurve(ctx, secGeom.xs, secGeom.ys, secGeom.len);
      ctx.strokeStyle = isFocused
        ? palette.agent
        : hasFocus
          ? palette.accentSoft
          : day.isToday
            ? palette.agent
            : palette.agent;
      ctx.globalAlpha = isFocused ? 1 : hasFocus ? 0.35 : day.isWeekend ? 0.62 : 0.88;
      ctx.lineWidth = isFocused ? 1.8 : day.isToday ? 1.45 : 1.15;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // 4. Quiet left-margin date labels & weekend micro-ticks.
    if (day.isWeekend && !isFocused) {
      ctx.fillStyle = hasFocus ? palette.inkFaint : palette.inkMuted;
      ctx.beginPath();
      ctx.arc(layout.plotLeft - 5, y0, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }

    if (labelIndices.has(i) || isFocused) {
      ctx.font = `${isFocused || day.isToday ? "600 " : "400 "}${labelFontSize}px ${monoFont}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = isFocused
        ? palette.accent
        : day.isToday
          ? palette.todayInk
          : hasFocus
            ? palette.inkFaint
            : palette.inkMuted;
      ctx.fillText(day.labelShort.toUpperCase(), layout.labelRightX, y0);
    }

    // 5. Live pulse beacon on Today's ridge at the current time of day.
    if (day.isToday && nowSlot >= 0 && nowSlot < SLOTS) {
      const bx = slotToX(nowSlot, layout);
      const pVal = normalizeAmplitude(day.primaryProfile[nowSlot], ceiling, scale);
      const sVal = day.secondaryProfile ? normalizeAmplitude(day.secondaryProfile[nowSlot], ceiling, scale) : 0;
      const by = y0 - Math.max(pVal, sVal) * layout.peakHeight;

      if (livePulse > 0.01) {
        const radius = 3 + (1 - livePulse) * 14;
        ctx.save();
        ctx.strokeStyle = palette.accent;
        ctx.globalAlpha = livePulse * 0.75;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(bx, by, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(bx, by, 2.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 6. Focused day X-ray ghost contour + vertical time crosshair so occluded peaks stay legible on hover/pin.
  if (focusedGeom) {
    ctx.save();
    ctx.setLineDash([2.5, 3]);
    ctx.strokeStyle = palette.accent;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1.1;
    traceRidgeCurve(ctx, focusedGeom.xs, focusedGeom.ys, focusedGeom.len);
    ctx.stroke();
    ctx.restore();

    const activeSlot = hoverSlot !== null ? hoverSlot : focusedGeom.day.peakSlot;
    const cx = slotToX(activeSlot, layout);
    const primaryAmp = normalizeAmplitude(focusedGeom.day.primaryProfile[activeSlot], ceiling, scale);
    const secAmp = focusedGeom.day.secondaryProfile
      ? normalizeAmplitude(focusedGeom.day.secondaryProfile[activeSlot], ceiling, scale)
      : 0;
    const cy = focusedGeom.y0 - Math.max(primaryAmp, secAmp) * layout.peakHeight;

    // Delicate vertical hairline at hovered quarter-hour.
    ctx.save();
    ctx.strokeStyle = palette.accent;
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(cx) + 0.5, layout.topY - layout.peakHeight * 0.35);
    ctx.lineTo(Math.round(cx) + 0.5, layout.bottomY + 12);
    ctx.stroke();
    ctx.restore();

    // Crisp marker dot on the focused ridge at the active slot.
    ctx.save();
    ctx.fillStyle = palette.bg;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(cx, cy, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 7. Quiet 24-hour bottom axis (00:00, 06:00, 12:00, 18:00, 24:00).
  const axisY = layout.bottomY + 16;
  const ticks: readonly [number, string][] = [
    [0, "00:00"],
    [24, "06:00"],
    [48, "12:00"],
    [72, "18:00"],
    [95, "24:00"],
  ];
  ctx.save();
  ctx.font = `400 ${labelFontSize}px ${monoFont}`;
  ctx.fillStyle = palette.inkMuted;
  ctx.strokeStyle = palette.inkFaint;
  ctx.lineWidth = 1;
  ctx.textBaseline = "top";
  for (const [slot, label] of ticks) {
    const tx = slot === 0 ? layout.dataLeft : slot === 95 ? layout.dataRight : slotToX(slot, layout);
    ctx.beginPath();
    ctx.moveTo(Math.round(tx) + 0.5, layout.bottomY + 6);
    ctx.lineTo(Math.round(tx) + 0.5, layout.bottomY + 11);
    ctx.stroke();
    ctx.textAlign = slot === 0 ? "left" : slot === 95 ? "right" : "center";
    ctx.fillText(label, tx, axisY);
  }
  ctx.restore();

  ctx.restore();
  return layout;
}
