// Pure Canvas 2D renderer & hit-tester for Pulsar — an Unknown Pleasures (CP 1919)
// stacked ridgeline visualization at 5-minute fidelity with exact hidden-line occlusion.
import {
  DAY_SLOTS,
  getAxisSpec,
  normalizeAmplitude,
  pickMarginLabelIndices,
  type PulsarGrain,
  type PulsarRow,
  type PulsarScale,
} from "./art-pulsar-model";

export type PulsarPalette = {
  bg: string;
  ink: string;
  inkWeekend: string;
  inkPending: string;
  inkMuted: string;
  inkFaint: string;
  todayInk: string;
  accent: string;
  accentSoft: string;
  grid: string;
  focusFill: string;
  crosshair: string;
};

export const DARK_PALETTE: PulsarPalette = {
  bg: "#050506",
  ink: "rgba(244, 244, 248, 0.94)",
  inkWeekend: "rgba(244, 244, 248, 0.62)",
  inkPending: "rgba(244, 244, 248, 0.2)",
  inkMuted: "rgba(182, 184, 192, 0.72)",
  inkFaint: "rgba(182, 184, 192, 0.42)",
  todayInk: "#ffffff",
  accent: "#ffd400",
  accentSoft: "rgba(255, 212, 0, 0.34)",
  grid: "rgba(244, 244, 248, 0.075)",
  focusFill: "rgba(255, 212, 0, 0.1)",
  crosshair: "rgba(255, 212, 0, 0.48)",
};

export const LIGHT_PALETTE: PulsarPalette = {
  bg: "#f8f7f3",
  ink: "rgba(20, 20, 22, 0.92)",
  inkWeekend: "rgba(20, 20, 22, 0.54)",
  inkPending: "rgba(20, 20, 22, 0.17)",
  inkMuted: "rgba(68, 70, 76, 0.78)",
  inkFaint: "rgba(68, 70, 76, 0.44)",
  todayInk: "#09090b",
  accent: "#b57400",
  accentSoft: "rgba(181, 116, 0, 0.3)",
  grid: "rgba(20, 20, 22, 0.085)",
  focusFill: "rgba(181, 116, 0, 0.1)",
  crosshair: "rgba(181, 116, 0, 0.48)",
};

export type PulsarLayout = {
  width: number;
  height: number;
  compact: boolean;
  /** Left edge of the full baseline (including flat Joy Division outer shoulders). */
  plotLeft: number;
  /** Right edge of the full baseline (including flat Joy Division outer shoulders). */
  plotRight: number;
  /** Left edge of the active bucket span. */
  dataLeft: number;
  /** Right edge of the active bucket span. */
  dataRight: number;
  /** Y coordinate of row 0's baseline. */
  topY: number;
  /** Y coordinate of the bottommost row's baseline. */
  bottomY: number;
  /** Vertical spacing between adjacent baselines. */
  rowStep: number;
  /** Maximum peak height in CSS pixels for normalized amplitude = 1. */
  peakHeight: number;
  /** Right-aligned X coordinate for left-margin date labels. */
  labelRightX: number;
  /** Number of rows in the stack. */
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
  scale: PulsarScale;
  relief: number;
  light: boolean;
  compact: boolean;
  focusIndex: number | null;
  focusSlot: number | null;
  nowSlot: number;
  /** 0..1 expanding pulse animation progress when a live message arrives on the current row. */
  livePulse: number;
  /** Optional per-day (keyed by local midnight sec) backfill rise multiplier in `[0, 1]`. */
  dayScales?: ReadonlyMap<number, number>;
  /** Optional per-day (keyed by local midnight sec) brief arrival highlight shimmer in `[0, 1]`. */
  dayShimmers?: ReadonlyMap<number, number>;
};

export type PulsarHit = {
  dayIndex: number;
  slot: number;
};

/** Compute responsive editorial frame geometry for the stacked 2D ridgeline plot. */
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

type RidgeGeometry = {
  xs: Float64Array;
  ys: Float64Array;
  baseY: number;
  len: number;
};

/** Build 2D polyline vertices for one row across `[plotLeft .. plotRight]` with per-day rise scaling. */
function buildRidgePoints(
  row: PulsarRow,
  rowIdx: number,
  ceiling: number,
  scale: PulsarScale,
  layout: PulsarLayout,
  dayScales?: ReadonlyMap<number, number>,
): RidgeGeometry {
  const profile = row.profile;
  const slotCount = profile.length;
  const len = slotCount + 4;
  const xs = new Float64Array(len);
  const ys = new Float64Array(len);

  const baseY = layout.topY + rowIdx * layout.rowStep;
  const peakH = layout.peakHeight;
  const shoulderW = layout.dataLeft - layout.plotLeft;
  const dataSpan = layout.dataRight - layout.dataLeft;
  const invSlotCount = 1 / Math.max(1, slotCount);

  // Precompute per-day vertical scale multiplier (7 entries for week, 1 for day).
  const dayCount = row.dayStarts.length;
  const dScale = new Float64Array(dayCount);
  for (let d = 0; d < dayCount; d++) {
    if (!row.dayLoaded[d]) {
      dScale[d] = 0;
    } else if (dayScales) {
      dScale[d] = dayScales.get(row.dayStarts[d]) ?? 1;
    } else {
      dScale[d] = 1;
    }
  }

  xs[0] = layout.plotLeft;
  ys[0] = baseY;
  xs[1] = layout.plotLeft + shoulderW * 0.65;
  ys[1] = baseY;

  for (let q = 0; q < slotCount; q++) {
    const x = layout.dataLeft + (q + 0.5) * invSlotCount * dataSpan;
    const dIdx = dayCount > 1 ? Math.min(dayCount - 1, Math.floor(q / DAY_SLOTS)) : 0;
    const mult = dScale[dIdx];
    const amp = mult > 0 ? normalizeAmplitude(profile[q], ceiling, scale) * mult : 0;
    xs[q + 2] = x;
    ys[q + 2] = baseY - amp * peakH;
  }

  xs[len - 2] = layout.plotRight - shoulderW * 0.65;
  ys[len - 2] = baseY;
  xs[len - 1] = layout.plotRight;
  ys[len - 1] = baseY;

  return { xs, ys, baseY, len };
}

/** Trace a crisp jagged polyline through `(xs, ys)` so 5-minute spikes stay needle-sharp. */
function traceRidgePolyline(
  ctx: CanvasRenderingContext2D,
  xs: Float64Array,
  ys: Float64Array,
  len: number,
): void {
  ctx.beginPath();
  ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < len; i++) {
    ctx.lineTo(xs[i], ys[i]);
  }
}

/** Close a ridge polyline down to its baseline for opaque hidden-line occlusion. */
function closeRidgeToBaseline(
  ctx: CanvasRenderingContext2D,
  layout: PulsarLayout,
  baseY: number,
  skirtPx = 1.6,
): void {
  ctx.lineTo(layout.plotRight, baseY + skirtPx);
  ctx.lineTo(layout.plotLeft, baseY + skirtPx);
  ctx.closePath();
}

/** Hit-test pointer `(x, y)` against the rendered ridgelines from front to back. */
export function hitTestPulsar(
  x: number,
  y: number,
  rows: readonly PulsarRow[],
  ceiling: number,
  scale: PulsarScale,
  layout: PulsarLayout,
): PulsarHit | null {
  if (rows.length === 0) return null;
  if (x < layout.plotLeft - 56 || x > layout.plotRight + 16) return null;

  let bestFallback: { dayIndex: number; slot: number; dist: number } | null = null;

  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    const slotCount = row.slotCount;
    const slot = xToSlot(x, layout, slotCount);
    const amp = normalizeAmplitude(row.profile[slot], ceiling, scale);
    const baseY = layout.topY + i * layout.rowStep;
    const peakY = baseY - amp * layout.peakHeight;
    const tol = Math.min(6, Math.max(3, layout.rowStep * 0.45));

    if (y >= peakY - 4 && y <= baseY + tol) {
      return { dayIndex: i, slot };
    }

    const dist = Math.abs(y - baseY);
    if (!bestFallback || dist < bestFallback.dist) {
      bestFallback = { dayIndex: i, slot, dist };
    }
  }

  if (bestFallback && bestFallback.dist <= Math.max(36, layout.peakHeight * 0.7)) {
    return { dayIndex: bestFallback.dayIndex, slot: bestFallback.slot };
  }
  return null;
}

/** Render the pure 2D Unknown Pleasures stacked ridgeline frame. */
export function renderPulsarCanvas(params: PulsarRenderParams): PulsarLayout {
  const {
    ctx,
    width,
    height,
    dpr,
    days,
    ceiling,
    scale,
    relief,
    light,
    compact,
    focusIndex,
    focusSlot,
    nowSlot,
    livePulse,
    dayScales,
    dayShimmers,
  } = params;

  const grain: PulsarGrain = params.grain ?? (days[0] && days[0].slotCount > 288 ? "week" : "day");
  const axisSpec = getAxisSpec(grain);
  const slotCount = days[0]?.slotCount ?? axisSpec.slotCount;

  const palette = light ? LIGHT_PALETTE : DARK_PALETTE;
  const layout = computePulsarLayout(width, height, days.length, relief, compact);

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // 1. Matte background.
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  if (days.length === 0) {
    ctx.restore();
    return layout;
  }

  // 2. Whisper-quiet vertical boundary guides (midnight boundaries in Week mode; 06/12/18 in Day mode).
  ctx.save();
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

  const labelIndices = pickMarginLabelIndices(days, layout.rowStep, layout.compact ? 20 : 22);

  let focusedRow: {
    geom: RidgeGeometry;
    rowIdx: number;
    day: PulsarRow;
  } | null = null;

  const monoFont = 'ui-monospace, "SF Mono", Menlo, monospace';
  const labelFontSize = layout.compact ? 9 : 10;

  // 3. Painter's algorithm: draw back-to-front (row 0 -> row N-1).
  // Non-focused lines are never dimmed — only the active hovered/clicked row is highlighted.
  for (let i = 0; i < days.length; i++) {
    const day = days[i];
    const isFocused = focusIndex === i;
    const geom = buildRidgePoints(day, i, ceiling, scale, layout, dayScales);

    if (isFocused) {
      focusedRow = { geom, rowIdx: i, day };
    }

    // Check if any day within this row is currently surging in from backfill.
    let rowShimmer = 0;
    if (dayShimmers && !day.isPending) {
      for (let d = 0; d < day.dayStarts.length; d++) {
        const sh = dayShimmers.get(day.dayStarts[d]) ?? 0;
        if (sh > rowShimmer) rowShimmer = sh;
      }
    }

    // 3a. Opaque hidden-line occlusion fill.
    ctx.save();
    traceRidgePolyline(ctx, geom.xs, geom.ys, geom.len);
    closeRidgeToBaseline(ctx, layout, geom.baseY, 1.6);
    ctx.fillStyle = palette.bg;
    ctx.fill();
    ctx.restore();

    // 3b. Subtle highlight wash under the focused ridge only.
    if (isFocused) {
      ctx.save();
      traceRidgePolyline(ctx, geom.xs, geom.ys, geom.len);
      closeRidgeToBaseline(ctx, layout, geom.baseY, 0);
      ctx.fillStyle = palette.focusFill;
      ctx.fill();
      ctx.restore();
    }

    // 3c. Crisp jagged ridge hairline stroke.
    ctx.save();
    traceRidgePolyline(ctx, geom.xs, geom.ys, geom.len);
    ctx.lineJoin = "miter";
    ctx.miterLimit = 2.4;
    ctx.lineCap = "butt";

    if (isFocused) {
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 1.9;
    } else if (day.isPending) {
      ctx.strokeStyle = palette.inkPending;
      ctx.lineWidth = 0.85;
    } else if (day.isCurrent) {
      ctx.strokeStyle = palette.todayInk;
      ctx.lineWidth = 1.35;
    } else {
      ctx.strokeStyle = day.isWeekend ? palette.inkWeekend : palette.ink;
      ctx.lineWidth = day.isWeekend ? 0.9 : 1.08;
    }
    ctx.stroke();

    // 3c-ii. Brief warm surge sheen as newly-backfilled days rise out of their flat baseline.
    if (!isFocused && rowShimmer > 0.02) {
      ctx.strokeStyle = palette.accent;
      ctx.globalAlpha = Math.min(0.75, rowShimmer * 0.72);
      ctx.lineWidth = 1.08 + rowShimmer * 0.7;
      ctx.stroke();
    }
    ctx.restore();

    // 3d. Weekend micro-tick in day mode.
    if (day.isWeekend && !isFocused && !day.isPending) {
      ctx.save();
      ctx.fillStyle = palette.inkMuted;
      ctx.beginPath();
      ctx.arc(layout.plotLeft - 5, geom.baseY, 1.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 3e. Quiet left-margin date label.
    if (labelIndices.has(i) || isFocused) {
      ctx.save();
      ctx.font = `${isFocused || day.isCurrent ? "600 " : "400 "}${labelFontSize}px ${monoFont}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = isFocused
        ? palette.accent
        : day.isPending
          ? palette.inkFaint
          : day.isCurrent
            ? palette.todayInk
            : palette.inkMuted;
      ctx.fillText(day.labelShort, layout.labelRightX, geom.baseY);
      ctx.restore();
    }
  }

  // 4. X-ray contour pass & crosshair for the highlighted ridge so it stays legible behind front peaks.
  if (focusedRow) {
    const { geom, day } = focusedRow;

    ctx.save();
    traceRidgePolyline(ctx, geom.xs, geom.ys, geom.len);
    ctx.strokeStyle = palette.accent;
    ctx.globalAlpha = 0.62;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([2, 3]);
    ctx.stroke();
    ctx.restore();

    const slot = focusSlot !== null ? Math.max(0, Math.min(day.slotCount - 1, focusSlot)) : day.peakSlot;
    const x = slotToX(slot, layout, day.slotCount);
    const amp = normalizeAmplitude(day.profile[slot], ceiling, scale);
    const y = geom.baseY - amp * layout.peakHeight;

    ctx.save();
    ctx.strokeStyle = palette.crosshair;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(x, layout.topY - Math.min(22, layout.peakHeight * 0.35));
    ctx.lineTo(x, layout.bottomY + 10);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = palette.bg;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // 5. Live pulse beacon on the current week/day row.
  const currentIdx = days.findIndex((d) => d.isCurrent);
  if (currentIdx >= 0) {
    const currentRow = days[currentIdx];
    const clampedSlot = Math.max(0, Math.min(currentRow.slotCount - 1, nowSlot));
    const bx = slotToX(clampedSlot, layout, currentRow.slotCount);
    const bAmp = normalizeAmplitude(currentRow.profile[clampedSlot], ceiling, scale);
    const by = layout.topY + currentIdx * layout.rowStep - bAmp * layout.peakHeight;

    if (livePulse > 0.01) {
      ctx.save();
      const ringR = 3.5 + (1 - livePulse) * 18;
      ctx.strokeStyle = palette.accent;
      ctx.globalAlpha = Math.max(0, livePulse * 0.85);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(bx, by, ringR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(bx, by, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 6. Quiet bottom time axis.
  ctx.save();
  ctx.font = `400 ${labelFontSize}px ${monoFont}`;
  ctx.fillStyle = palette.inkMuted;
  ctx.textBaseline = "top";
  const axisY = layout.bottomY + 14;
  for (const tick of axisSpec.ticks) {
    const tx = slotToX(tick.slot, layout, slotCount);
    ctx.textAlign = tick.align;
    ctx.fillText(tick.label, tx, axisY);
  }
  ctx.restore();

  ctx.restore();
  return layout;
}
