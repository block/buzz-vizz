// High-DPI Canvas 2D renderer for Pulsar — seamlessly morphs between a sculpted
// 3D perspective stack of profile slabs (frosted alabaster / museum paper)
// and the iconic 2D Joy Division "Unknown Pleasures" (CP 1919) hidden-line plot.
import {
  getAxisSpec,
  normalizeAmplitude,
  pickMarginLabelIndices,
  type PulsarGrain,
  type PulsarMetric,
  type PulsarRow,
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
  agentFill: "rgba(255, 212, 0, 0.12)",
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
  agentFill: "rgba(181, 116, 0, 0.11)",
  grid: "rgba(20, 20, 22, 0.08)",
  focusFill: "rgba(181, 116, 0, 0.08)",
  todayInk: "#0c0c0e",
};

export const DEFAULT_3D_YAW = -0.22;
export const DEFAULT_3D_PITCH = 0.56;

export type PulsarLayout = {
  width: number;
  height: number;
  compact: boolean;
  /** Full horizontal span of the 2D horizontal baseline (including calm lead-in/lead-out). */
  plotLeft: number;
  plotRight: number;
  /** Inner horizontal span corresponding strictly to the row's time buckets (0..slotCount-1). */
  dataLeft: number;
  dataRight: number;
  /** 2D baseline Y coordinate of row 0. */
  topY: number;
  /** 2D baseline Y coordinate of the last row. */
  bottomY: number;
  /** 2D vertical spacing between adjacent baselines. */
  rowStep: number;
  /** 2D maximum vertical upward displacement of a normalized amplitude 1.0 peak. */
  peakHeight: number;
  /** Left margin X anchor for date labels. */
  labelRightX: number;
  /** 3D projection parameters cached for consistent rendering and hit-testing. */
  cx3D: number;
  cy3D: number;
  scale3D: number;
  worldPeakH: number;
  worldDepth: number;
  dayCount: number;
};

export type PulsarRenderParams = {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  days: readonly PulsarRow[];
  ceiling: number;
  grain?: PulsarGrain;
  metric: PulsarMetric;
  scale: PulsarScale;
  relief: number;
  /** 0 = sculpted 3D perspective stacks, 1 = classic flat 2D Unknown Pleasures profile lines. */
  morph: number;
  /** 3D camera yaw in radians (used when morph < 1). */
  yaw: number;
  /** 3D camera pitch in radians (used when morph < 1). */
  pitch: number;
  light: boolean;
  compact: boolean;
  focusIndex: number | null;
  hoverSlot: number | null;
  nowSlot: number;
  /** 0..1 expanding pulse animation progress when a live message arrives on the current row. */
  livePulse: number;
};

export type PulsarHit = {
  dayIndex: number;
  slot: number;
};

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Compute per-row dissolve progress `[0..1]` for row depth `u` (`0` = back, `1` = front).
 * Creates the iconic front-to-back sweep where sculpted 3D slabs resolve row-by-row into
 * crisp monochrome profile lines.
 */
export function computeRowLineProgress(u: number, morph: number): number {
  const m = clamp01(morph);
  if (m <= 0.001) return 0;
  if (m >= 0.999) return 1;
  const wave = 1.16 - m * 1.32;
  return smoothstep(wave - 0.15, wave + 0.15, u);
}

/** Compute responsive editorial frame & 3D stage geometry for the stacked ridgeline plot. */
export function computePulsarLayout(
  width: number,
  height: number,
  rowCount: number,
  relief: number,
  compact: boolean,
): PulsarLayout {
  const safeW = Math.max(240, width);
  const safeH = Math.max(220, height);
  const isNarrow = compact || safeW < 540;

  const leftGutter = isNarrow ? 54 : 80;
  const rightPad = isNarrow ? 18 : 44;
  const bottomPad = isNarrow ? 44 : 52;
  const topHeaderPad = isNarrow ? 56 : 64;

  const availW = Math.max(160, safeW - leftGutter - rightPad);
  // Preserve a balanced editorial print proportion on wide monitors.
  const maxPrintW = isNarrow ? availW : Math.min(availW, Math.max(560, Math.min(880, safeH * 1.05)));
  const totalBlockW = maxPrintW + leftGutter;
  const blockLeft = Math.max(12, (safeW - totalBlockW) / 2);

  const plotLeft = blockLeft + leftGutter;
  const plotRight = plotLeft + maxPrintW;
  const shoulder = Math.max(10, Math.min(34, maxPrintW * 0.042));
  const dataLeft = plotLeft + shoulder;
  const dataRight = plotRight - shoulder;

  const usableH = Math.max(120, safeH - topHeaderPad - bottomPad);
  const count = Math.max(1, rowCount);

  // Reserve generous headroom above row 0 so the topmost peaks never clip.
  const maxPeakCap = Math.min(176, usableH * 0.29);
  const rawStep = count > 1 ? (usableH - maxPeakCap) / (count - 1) : 28;
  const rowStep = Math.max(3.4, Math.min(34, rawStep));
  const peakHeight = Math.min(maxPeakCap, Math.max(30, rowStep * relief));

  const stackH = count > 1 ? (count - 1) * rowStep : 0;
  const slack = Math.max(0, usableH - (stackH + peakHeight));
  const topY = topHeaderPad + peakHeight + slack * 0.42;
  const bottomY = topY + stackH;

  // 3D hero stage centered generously in the viewport.
  const cx3D = safeW * 0.5;
  const cy3D = topHeaderPad + usableH * 0.59;
  const scale3D = Math.min(safeW * 0.41, usableH * 0.58);
  const worldPeakH = 0.56 * Math.max(0.55, Math.min(1.65, relief / 4.6));
  const worldDepth = Math.min(1.75, 0.72 + Math.min(count, 40) * 0.025);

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
    cx3D,
    cy3D,
    scale3D,
    worldPeakH,
    worldDepth,
    dayCount: count,
  };
}

/** 2D orthographic X coordinate for a slot index `q` in `[0, slotCount - 1]`. */
export function slotToX(q: number, layout: PulsarLayout, slotCount = 288): number {
  const frac = (q + 0.5) / Math.max(1, slotCount);
  return layout.dataLeft + frac * (layout.dataRight - layout.dataLeft);
}

/** Map a 2D canvas CSS X coordinate back to the nearest bucket index `0..slotCount-1`. */
export function xToSlot(x: number, layout: PulsarLayout, slotCount = 288): number {
  const span = Math.max(1, layout.dataRight - layout.dataLeft);
  const frac = (x - layout.dataLeft) / span;
  return Math.max(0, Math.min(slotCount - 1, Math.floor(frac * slotCount)));
}

/**
 * Project a point `(x2D, rowIdx, amp)` continuously between 3D perspective (`morph = 0`)
 * and exact 2D orthographic (`morph = 1`).
 */
export function projectPulsarPoint(
  x2D: number,
  rowIdx: number,
  amp: number,
  layout: PulsarLayout,
  morph: number,
  yaw: number,
  pitch: number,
): { x: number; y: number; persp: number } {
  const y2D = layout.topY + rowIdx * layout.rowStep - amp * layout.peakHeight;
  const camT = smoothstep(0.0, 0.78, clamp01(morph));
  if (camT >= 0.9999) {
    return { x: x2D, y: y2D, persp: 1 };
  }

  const plotSpan = Math.max(1, layout.plotRight - layout.plotLeft);
  const s = ((x2D - layout.plotLeft) / plotSpan) * 2 - 1;
  const u = layout.dayCount > 1 ? rowIdx / (layout.dayCount - 1) : 1;

  const wx = s;
  const wz = (u - 0.5) * layout.worldDepth;
  const wy = amp * layout.worldPeakH;

  const effYaw = yaw * (1 - camT * 0.85);
  const cosY = Math.cos(effYaw);
  const sinY = Math.sin(effYaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  const rx = wx * cosY + wz * sinY;
  const rz1 = -wx * sinY + wz * cosY;
  const ry = wy * cosP - rz1 * sinP;
  const rz = wy * sinP + rz1 * cosP;

  const camDist = 3.25;
  const fov = 3.05;
  const persp = fov / Math.max(0.75, camDist - rz);

  const x3D = layout.cx3D + rx * persp * layout.scale3D;
  const y3D = layout.cy3D - ry * persp * layout.scale3D;

  return {
    x: lerp(x3D, x2D, camT),
    y: lerp(y3D, y2D, camT),
    persp: lerp(persp, 1, camT),
  };
}

type RidgeGeometry = {
  xs: Float64Array;
  ys: Float64Array;
  baseLeftX: number;
  baseLeftY: number;
  baseRightX: number;
  baseRightY: number;
  minY: number;
  maxY: number;
  persp: number;
  len: number;
};

/** Build projected control vertices for one row across `[plotLeft .. plotRight]` with hoisted trig. */
function buildRidgePoints(
  profile: Float32Array,
  rowIdx: number,
  ceiling: number,
  scale: PulsarScale,
  layout: PulsarLayout,
  morph: number,
  yaw: number,
  pitch: number,
): RidgeGeometry {
  const slotCount = profile.length;
  const len = slotCount + 4;
  const xs = new Float64Array(len);
  const ys = new Float64Array(len);

  const camT = smoothstep(0.0, 0.78, clamp01(morph));
  const isPure2D = camT >= 0.9999;
  const baseY2D = layout.topY + rowIdx * layout.rowStep;
  const peakH = layout.peakHeight;
  const shoulderW = layout.dataLeft - layout.plotLeft;
  const dataSpan = layout.dataRight - layout.dataLeft;
  const invSlotCount = 1 / Math.max(1, slotCount);

  if (isPure2D) {
    xs[0] = layout.plotLeft;
    ys[0] = baseY2D;
    xs[1] = layout.plotLeft + shoulderW * 0.65;
    ys[1] = baseY2D;

    let minY = baseY2D;
    for (let q = 0; q < slotCount; q++) {
      const x2D = layout.dataLeft + (q + 0.5) * invSlotCount * dataSpan;
      const amp = normalizeAmplitude(profile[q], ceiling, scale);
      const y2D = baseY2D - amp * peakH;
      xs[q + 2] = x2D;
      ys[q + 2] = y2D;
      if (y2D < minY) minY = y2D;
    }

    xs[len - 2] = layout.plotRight - shoulderW * 0.65;
    ys[len - 2] = baseY2D;
    xs[len - 1] = layout.plotRight;
    ys[len - 1] = baseY2D;

    return {
      xs,
      ys,
      baseLeftX: xs[0],
      baseLeftY: baseY2D,
      baseRightX: xs[len - 1],
      baseRightY: baseY2D,
      minY,
      maxY: baseY2D,
      persp: 1,
      len,
    };
  }

  // Hoist camera & row constants once per row so 2,016-point 3D projection stays 60fps.
  const invPlotSpan = 1 / Math.max(1, layout.plotRight - layout.plotLeft);
  const u = layout.dayCount > 1 ? rowIdx / (layout.dayCount - 1) : 1;
  const wz = (u - 0.5) * layout.worldDepth;
  const effYaw = yaw * (1 - camT * 0.85);
  const cosY = Math.cos(effYaw);
  const sinY = Math.sin(effYaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const wzSinY = wz * sinY;
  const wzCosY = wz * cosY;
  const camDist = 3.25;
  const fov = 3.05;
  const oneMinusT = 1 - camT;
  const cx3D = layout.cx3D;
  const cy3D = layout.cy3D;
  const scale3D = layout.scale3D;
  const worldPeakH = layout.worldPeakH;

  let minY = Infinity;
  let maxY = -Infinity;
  let perspLeft = 1;
  let perspRight = 1;

  const writePt = (idx: number, x2D: number, amp: number): number => {
    const y2D = baseY2D - amp * peakH;
    const wx = (x2D - layout.plotLeft) * invPlotSpan * 2 - 1;
    const wy = amp * worldPeakH;
    const rx = wx * cosY + wzSinY;
    const rz1 = -wx * sinY + wzCosY;
    const ry = wy * cosP - rz1 * sinP;
    const rz = wy * sinP + rz1 * cosP;
    const p = fov / Math.max(0.75, camDist - rz);
    const px = (cx3D + rx * p * scale3D) * oneMinusT + x2D * camT;
    const py = (cy3D - ry * p * scale3D) * oneMinusT + y2D * camT;
    xs[idx] = px;
    ys[idx] = py;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
    return p * oneMinusT + camT;
  };

  perspLeft = writePt(0, layout.plotLeft, 0);
  writePt(1, layout.plotLeft + shoulderW * 0.65, 0);

  for (let q = 0; q < slotCount; q++) {
    const x2D = layout.dataLeft + (q + 0.5) * invSlotCount * dataSpan;
    const amp = normalizeAmplitude(profile[q], ceiling, scale);
    writePt(q + 2, x2D, amp);
  }

  writePt(len - 2, layout.plotRight - shoulderW * 0.65, 0);
  perspRight = writePt(len - 1, layout.plotRight, 0);

  return {
    xs,
    ys,
    baseLeftX: xs[0],
    baseLeftY: ys[0],
    baseRightX: xs[len - 1],
    baseRightY: ys[len - 1],
    minY,
    maxY,
    persp: (perspLeft + perspRight) * 0.5,
    len,
  };
}

/** Trace a crisp jagged polyline through `(xs, ys)` so 5-minute spikes stay needle-sharp. */
function traceRidgeCurve(
  ctx: CanvasRenderingContext2D,
  xs: Float64Array,
  ys: Float64Array,
  len: number,
  dx = 0,
  dy = 0,
): void {
  ctx.beginPath();
  ctx.moveTo(xs[0] + dx, ys[0] + dy);
  for (let i = 1; i < len; i++) {
    ctx.lineTo(xs[i] + dx, ys[i] + dy);
  }
}

/** Close a ridge curve down to its projected baseline endpoints for filling/occlusion. */
function closeRidgeToBaseline(
  ctx: CanvasRenderingContext2D,
  geom: RidgeGeometry,
  skirtPx = 1.5,
): void {
  ctx.lineTo(geom.baseRightX, geom.baseRightY + skirtPx);
  ctx.lineTo(geom.baseLeftX, geom.baseLeftY + skirtPx);
  ctx.closePath();
}

/**
 * Hit-test pointer `(x, y)` against the rendered ridgelines from front to back across
 * both 3D Stack, mid-morph, and flat 2D Lines views.
 */
export function hitTestPulsar(
  x: number,
  y: number,
  rows: readonly PulsarRow[],
  ceiling: number,
  scale: PulsarScale,
  layout: PulsarLayout,
  morph = 1,
  yaw = DEFAULT_3D_YAW,
  pitch = DEFAULT_3D_PITCH,
): PulsarHit | null {
  if (rows.length === 0) return null;

  let bestFallback: { dayIndex: number; slot: number; dist: number } | null = null;

  for (let i = rows.length - 1; i >= 0; i--) {
    const d = rows[i];
    const slotCount = d.slotCount;
    const pL = projectPulsarPoint(layout.dataLeft, i, 0, layout, morph, yaw, pitch);
    const pR = projectPulsarPoint(layout.dataRight, i, 0, layout, morph, yaw, pitch);
    const pPlotL = projectPulsarPoint(layout.plotLeft, i, 0, layout, morph, yaw, pitch);
    const pPlotR = projectPulsarPoint(layout.plotRight, i, 0, layout, morph, yaw, pitch);

    const minX = Math.min(pPlotL.x, pPlotR.x) - 56;
    const maxX = Math.max(pPlotL.x, pPlotR.x) + 16;
    if (x < minX || x > maxX) continue;

    const spanX = pR.x - pL.x;
    const frac = Math.abs(spanX) > 1e-3 ? clamp01((x - pL.x) / spanX) : 0.5;
    const slot = Math.max(0, Math.min(slotCount - 1, Math.floor(frac * slotCount)));
    const x2D = slotToX(slot, layout, slotCount);

    const pAmp = normalizeAmplitude(d.primaryProfile[slot], ceiling, scale);
    const sAmp = d.secondaryProfile ? normalizeAmplitude(d.secondaryProfile[slot], ceiling, scale) : 0;
    const basePt = projectPulsarPoint(x2D, i, 0, layout, morph, yaw, pitch);
    const peakPt = projectPulsarPoint(x2D, i, Math.max(pAmp, sAmp), layout, morph, yaw, pitch);

    const topY = Math.min(basePt.y, peakPt.y);
    const botY = Math.max(basePt.y, peakPt.y);
    const tol = Math.min(6, Math.max(3, layout.rowStep * 0.45));

    if (y >= topY - 4 && y <= botY + tol) {
      return { dayIndex: i, slot };
    }

    const dist = Math.abs(y - basePt.y);
    if (!bestFallback || dist < bestFallback.dist) {
      bestFallback = { dayIndex: i, slot, dist };
    }
  }

  if (bestFallback && bestFallback.dist <= Math.max(36, layout.peakHeight * 0.7)) {
    return { dayIndex: bestFallback.dayIndex, slot: bestFallback.slot };
  }
  return null;
}

/** Render the complete Pulsar frame (3D Stack, sweeping morph, or 2D Unknown Pleasures lines). */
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
    morph,
    yaw,
    pitch,
    light,
    compact,
    focusIndex,
    hoverSlot,
    nowSlot,
    livePulse,
  } = params;

  const grain: PulsarGrain = params.grain ?? (days[0]?.slotCount === 168 ? "week" : "day");
  const axisSpec = getAxisSpec(grain);
  const slotCount = days[0]?.slotCount ?? axisSpec.slotCount;

  const m = clamp01(morph);
  const camT = smoothstep(0.0, 0.78, m);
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

  // 1. Subtle 3D plinth / ground plane under the sculpted slabs (fades out as morph -> 1).
  const plinthAlpha = 1 - smoothstep(0.25, 0.85, m);
  if (plinthAlpha > 0.01) {
    const backL = projectPulsarPoint(layout.plotLeft, 0, 0, layout, m, yaw, pitch);
    const backR = projectPulsarPoint(layout.plotRight, 0, 0, layout, m, yaw, pitch);
    const frontR = projectPulsarPoint(layout.plotRight, days.length - 1, 0, layout, m, yaw, pitch);
    const frontL = projectPulsarPoint(layout.plotLeft, days.length - 1, 0, layout, m, yaw, pitch);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(backL.x, backL.y + 2);
    ctx.lineTo(backR.x, backR.y + 2);
    ctx.lineTo(frontR.x, frontR.y + 3);
    ctx.lineTo(frontL.x, frontL.y + 3);
    ctx.closePath();
    ctx.fillStyle = light
      ? `rgba(28, 26, 22, ${(0.07 * plinthAlpha).toFixed(3)})`
      : `rgba(235, 238, 245, ${(0.075 * plinthAlpha).toFixed(3)})`;
    ctx.fill();
    ctx.strokeStyle = light
      ? `rgba(28, 26, 22, ${(0.14 * plinthAlpha).toFixed(3)})`
      : `rgba(235, 238, 245, ${(0.14 * plinthAlpha).toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  // 2. Whisper-quiet vertical boundary guides (midnight boundaries in Week mode; 06/12/18 in Day mode).
  if (camT > 0.35) {
    const guideAlpha = smoothstep(0.35, 0.92, camT);
    ctx.save();
    ctx.globalAlpha = guideAlpha;
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);
    for (const q of axisSpec.guideSlots) {
      const gx = Math.round(slotToX(q, layout, slotCount)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, layout.topY - Math.min(28, layout.peakHeight * 0.45));
      ctx.lineTo(gx, layout.bottomY + 12);
      ctx.stroke();
    }
    ctx.restore();
  }

  const labelIndices = pickMarginLabelIndices(days, layout.rowStep, layout.compact ? 20 : 22);
  const hasFocus = focusIndex !== null && focusIndex >= 0 && focusIndex < days.length;

  let focusedGeom: {
    geom: RidgeGeometry;
    secGeom: RidgeGeometry | null;
    rowIdx: number;
    day: PulsarRow;
  } | null = null;

  const monoFont = 'ui-monospace, "SF Mono", Menlo, monospace';
  const labelFontSize = layout.compact ? 9 : 10;

  // 3. Painter's algorithm: draw back-to-front (row 0 -> row N-1).
  for (let i = 0; i < days.length; i++) {
    const day = days[i];
    const u = days.length > 1 ? i / (days.length - 1) : 1;
    const lineT = computeRowLineProgress(u, m);
    const slabAlpha = 1 - lineT;
    const isFocused = focusIndex === i;

    const geom = buildRidgePoints(day.primaryProfile, i, ceiling, scale, layout, m, yaw, pitch);
    const secGeom =
      metric === "split" && day.secondaryProfile
        ? buildRidgePoints(day.secondaryProfile, i, ceiling, scale, layout, m, yaw, pitch)
        : null;

    if (isFocused) {
      focusedGeom = { geom, secGeom, rowIdx: i, day };
    }

    const envXs = geom.xs;
    let envYs = geom.ys;
    if (secGeom) {
      envYs = new Float64Array(geom.len);
      for (let k = 0; k < geom.len; k++) {
        envYs[k] = Math.min(geom.ys[k], secGeom.ys[k]);
      }
    }

    // 3a. Opaque/frosted hidden-line occlusion base mask.
    const maskAlpha = light ? lerp(0.86, 1.0, lineT) : lerp(0.56, 1.0, lineT);
    ctx.save();
    traceRidgeCurve(ctx, envXs, envYs, geom.len);
    closeRidgeToBaseline(ctx, geom, 1.6);
    ctx.globalAlpha = maskAlpha;
    ctx.fillStyle = palette.bg;
    ctx.fill();
    ctx.restore();

    // 3b. Sculpted 3D frosted slab face + extruded top bevel (when slabAlpha > 0.01).
    if (slabAlpha > 0.01) {
      const depthShade = 0.56 + 0.44 * u;
      const dimFactor = hasFocus && !isFocused ? 0.42 : 1.0;

      const thickPx = Math.max(1.2, Math.min(4.5, layout.scale3D * 0.009 * geom.persp)) * slabAlpha;
      const bevelDx = -Math.sin(yaw) * thickPx * 0.55;
      const bevelDy = -thickPx * 0.85;

      ctx.save();
      traceRidgeCurve(ctx, geom.xs, geom.ys, geom.len, bevelDx, bevelDy);
      ctx.lineTo(geom.xs[geom.len - 1], geom.ys[geom.len - 1]);
      for (let k = geom.len - 2; k >= 0; k--) {
        ctx.lineTo(geom.xs[k], geom.ys[k]);
      }
      ctx.closePath();
      ctx.fillStyle = light
        ? `rgba(255, 255, 255, ${(0.88 * slabAlpha * dimFactor).toFixed(3)})`
        : `rgba(248, 250, 255, ${(0.42 * depthShade * slabAlpha * dimFactor).toFixed(3)})`;
      ctx.fill();
      ctx.restore();

      const gradTop = Math.min(geom.minY, geom.baseLeftY - 12);
      const gradBot = Math.max(geom.maxY, geom.baseLeftY + 2);
      const grad = ctx.createLinearGradient(0, gradTop, 0, gradBot);
      if (light) {
        const aTop = (0.94 * slabAlpha * dimFactor).toFixed(3);
        const aMid = (0.86 * slabAlpha * dimFactor).toFixed(3);
        const aBot = (0.78 * slabAlpha * dimFactor).toFixed(3);
        grad.addColorStop(0, `rgba(255, 255, 253, ${aTop})`);
        grad.addColorStop(0.55, `rgba(232, 229, 221, ${aMid})`);
        grad.addColorStop(1, `rgba(202, 198, 189, ${aBot})`);
      } else {
        const aTop = (0.88 * depthShade * slabAlpha * dimFactor).toFixed(3);
        const aMid = (0.64 * depthShade * slabAlpha * dimFactor).toFixed(3);
        const aBot = (0.36 * depthShade * slabAlpha * dimFactor).toFixed(3);
        grad.addColorStop(0, `rgba(242, 244, 250, ${aTop})`);
        grad.addColorStop(0.52, `rgba(184, 188, 198, ${aMid})`);
        grad.addColorStop(1, `rgba(112, 116, 126, ${aBot})`);
      }

      ctx.save();
      traceRidgeCurve(ctx, geom.xs, geom.ys, geom.len);
      closeRidgeToBaseline(ctx, geom, 1.2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(geom.baseLeftX, geom.baseLeftY + 0.6);
      ctx.lineTo(geom.baseRightX, geom.baseRightY + 0.6);
      ctx.strokeStyle = light
        ? `rgba(24, 22, 18, ${(0.18 * slabAlpha * dimFactor).toFixed(3)})`
        : `rgba(0, 0, 0, ${(0.55 * slabAlpha).toFixed(3)})`;
      ctx.lineWidth = Math.max(1, 1.4 * geom.persp);
      ctx.stroke();
      ctx.restore();
    }

    // 3c. Focused ridge subtle highlight fill.
    if (isFocused) {
      ctx.save();
      traceRidgeCurve(ctx, geom.xs, geom.ys, geom.len);
      closeRidgeToBaseline(ctx, geom, 0);
      ctx.fillStyle = palette.focusFill;
      ctx.fill();
      ctx.restore();
    }

    // 3d. Primary profile hairline stroke.
    const sweepBoost = lineT > 0.05 && lineT < 0.95 ? Math.sin(lineT * Math.PI) * 0.35 : 0;

    ctx.save();
    traceRidgeCurve(ctx, geom.xs, geom.ys, geom.len);
    ctx.lineJoin = "miter";
    ctx.miterLimit = 2.4;
    ctx.lineCap = "butt";

    if (isFocused) {
      ctx.strokeStyle = metric === "agents" ? palette.agent : palette.accent;
      ctx.lineWidth = lerp(2.0, 1.75, lineT);
    } else if (hasFocus) {
      ctx.strokeStyle = palette.inkDim;
      ctx.lineWidth = 0.9;
    } else if (day.isCurrent) {
      ctx.strokeStyle = metric === "agents" ? palette.agent : palette.todayInk;
      ctx.lineWidth = lerp(1.55, 1.35, lineT);
    } else {
      const strokeAlpha = clamp01(
        lerp(light ? 0.34 : 0.56, day.isWeekend ? 0.58 : 0.94, lineT) + sweepBoost,
      );
      ctx.strokeStyle = light
        ? `rgba(20, 20, 22, ${strokeAlpha.toFixed(3)})`
        : `rgba(244, 244, 248, ${strokeAlpha.toFixed(3)})`;
      ctx.lineWidth = lerp(0.95, day.isWeekend ? 0.9 : 1.08, lineT) + sweepBoost * 0.3;
    }
    ctx.stroke();
    ctx.restore();

    // 3e. Secondary agent ridge in Split mode.
    if (secGeom) {
      ctx.save();
      if (!hasFocus || isFocused) {
        traceRidgeCurve(ctx, secGeom.xs, secGeom.ys, secGeom.len);
        closeRidgeToBaseline(ctx, secGeom, 0);
        ctx.fillStyle = palette.agentFill;
        ctx.globalAlpha = lerp(0.85, 1.0, lineT);
        ctx.fill();
      }
      traceRidgeCurve(ctx, secGeom.xs, secGeom.ys, secGeom.len);
      ctx.lineJoin = "miter";
      ctx.miterLimit = 2.4;
      ctx.strokeStyle = isFocused
        ? palette.agent
        : hasFocus
          ? palette.accentSoft
          : palette.agent;
      ctx.globalAlpha = isFocused ? 1 : hasFocus ? 0.35 : day.isWeekend ? 0.62 : 0.9;
      ctx.lineWidth = isFocused ? 1.75 : day.isCurrent ? 1.35 : 1.05;
      ctx.stroke();
      ctx.restore();
    }

    // 3f. Quiet left-margin date labels & weekend micro-ticks (day grain only).
    const labelAlpha = isFocused ? 1 : lerp(0.55, 1.0, camT);
    if (day.isWeekend && !isFocused && camT > 0.35) {
      ctx.save();
      ctx.globalAlpha = smoothstep(0.35, 0.85, camT);
      ctx.fillStyle = hasFocus ? palette.inkFaint : palette.inkMuted;
      ctx.beginPath();
      ctx.arc(geom.baseLeftX - 5, geom.baseLeftY, 1.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (labelIndices.has(i) || isFocused) {
      ctx.save();
      ctx.globalAlpha = labelAlpha;
      ctx.font = `${isFocused || day.isCurrent ? "600 " : "400 "}${labelFontSize}px ${monoFont}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = isFocused
        ? palette.accent
        : day.isCurrent
          ? palette.todayInk
          : hasFocus
            ? palette.inkFaint
            : palette.inkMuted;
      ctx.fillText(day.labelShort.toUpperCase(), geom.baseLeftX - (layout.compact ? 8 : 12), geom.baseLeftY);
      ctx.restore();
    }

    // 3g. Live pulse beacon on the current week/day ridge at the current local slot.
    if (day.isCurrent && nowSlot >= 0 && nowSlot < day.slotCount) {
      const bx2D = slotToX(nowSlot, layout, day.slotCount);
      const pVal = normalizeAmplitude(day.primaryProfile[nowSlot], ceiling, scale);
      const sVal = day.secondaryProfile ? normalizeAmplitude(day.secondaryProfile[nowSlot], ceiling, scale) : 0;
      const bPt = projectPulsarPoint(bx2D, i, Math.max(pVal, sVal), layout, m, yaw, pitch);

      if (livePulse > 0.01) {
        const radius = 3 + (1 - livePulse) * 14;
        ctx.save();
        ctx.strokeStyle = palette.accent;
        ctx.globalAlpha = livePulse * 0.78;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(bPt.x, bPt.y, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.fillStyle = palette.accent;
      ctx.beginPath();
      ctx.arc(bPt.x, bPt.y, 2.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 4. Focused row X-ray ghost contour + time crosshair.
  if (focusedGeom) {
    ctx.save();
    ctx.setLineDash([2.5, 3]);
    ctx.strokeStyle = palette.accent;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.15;
    traceRidgeCurve(ctx, focusedGeom.geom.xs, focusedGeom.geom.ys, focusedGeom.geom.len);
    ctx.stroke();
    ctx.restore();

    const fSlots = focusedGeom.day.slotCount;
    const activeSlot = Math.max(0, Math.min(fSlots - 1, hoverSlot !== null ? hoverSlot : focusedGeom.day.peakSlot));
    const cx2D = slotToX(activeSlot, layout, fSlots);
    const primaryAmp = normalizeAmplitude(focusedGeom.day.primaryProfile[activeSlot], ceiling, scale);
    const secAmp = focusedGeom.day.secondaryProfile
      ? normalizeAmplitude(focusedGeom.day.secondaryProfile[activeSlot], ceiling, scale)
      : 0;
    const peakPt = projectPulsarPoint(
      cx2D,
      focusedGeom.rowIdx,
      Math.max(primaryAmp, secAmp),
      layout,
      m,
      yaw,
      pitch,
    );
    const basePt = projectPulsarPoint(cx2D, focusedGeom.rowIdx, 0, layout, m, yaw, pitch);

    ctx.save();
    ctx.strokeStyle = palette.accent;
    ctx.globalAlpha = 0.36;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    if (camT > 0.85) {
      ctx.moveTo(Math.round(peakPt.x) + 0.5, layout.topY - layout.peakHeight * 0.35);
      ctx.lineTo(Math.round(peakPt.x) + 0.5, layout.bottomY + 12);
    } else {
      ctx.moveTo(peakPt.x, peakPt.y - 16);
      ctx.lineTo(basePt.x, basePt.y + 8);
    }
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.fillStyle = palette.bg;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(peakPt.x, peakPt.y, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 5. Quiet horizontal front axis (SUN..SAT in Week mode; 00:00..24:00 in Day mode).
  const frontIdx = days.length - 1;
  ctx.save();
  ctx.font = `400 ${labelFontSize}px ${monoFont}`;
  ctx.fillStyle = palette.inkMuted;
  ctx.strokeStyle = palette.inkFaint;
  ctx.lineWidth = 1;
  ctx.textBaseline = "top";
  for (const tick of axisSpec.ticks) {
    const tx2D =
      grain === "day" && tick.slot === 0
        ? layout.dataLeft
        : grain === "day" && tick.slot === slotCount - 1
          ? layout.dataRight
          : slotToX(tick.slot, layout, slotCount);
    const pt = projectPulsarPoint(tx2D, frontIdx, 0, layout, m, yaw, pitch);
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y + 6);
    ctx.lineTo(pt.x, pt.y + 11);
    ctx.stroke();
    ctx.textAlign = tick.align;
    ctx.fillText(tick.label, pt.x, pt.y + 15);
  }
  ctx.restore();

  ctx.restore();
  return layout;
}
