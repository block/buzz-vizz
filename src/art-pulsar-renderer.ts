// Pure Canvas 2D renderer & hit-tester for Pulsar — an Unknown Pleasures (CP 1919)
// stacked ridgeline visualization at 5-minute fidelity with exact hidden-line occlusion
// and a continuous backwards-in-time pen-plotter backfill cursor.
import {
  DAY_SLOTS,
  formatSlotTime,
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
  inkPending: string;
  inkMuted: string;
  inkFaint: string;
  todayInk: string;
  accent: string;
  accentRgb: string;
  accentSoft: string;
  grid: string;
  crosshair: string;
  penCore: string;
};

export const DARK_PALETTE: PulsarPalette = {
  bg: "#050506",
  ink: "rgba(244, 244, 248, 0.94)",
  inkPending: "rgba(244, 244, 248, 0.19)",
  inkMuted: "rgba(182, 184, 192, 0.72)",
  inkFaint: "rgba(182, 184, 192, 0.42)",
  todayInk: "#ffffff",
  accent: "#ffd400",
  accentRgb: "255, 212, 0",
  accentSoft: "rgba(255, 212, 0, 0.34)",
  grid: "rgba(244, 244, 248, 0.075)",
  crosshair: "rgba(255, 212, 0, 0.48)",
  penCore: "#ffffff",
};

export const LIGHT_PALETTE: PulsarPalette = {
  bg: "#f8f7f3",
  ink: "rgba(20, 20, 22, 0.92)",
  inkPending: "rgba(20, 20, 22, 0.16)",
  inkMuted: "rgba(68, 70, 76, 0.78)",
  inkFaint: "rgba(68, 70, 76, 0.44)",
  todayInk: "#09090b",
  accent: "#b57400",
  accentRgb: "181, 116, 0",
  accentSoft: "rgba(181, 116, 0, 0.3)",
  grid: "rgba(20, 20, 22, 0.085)",
  crosshair: "rgba(181, 116, 0, 0.48)",
  penCore: "#fff8dc",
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
  /**
   * Active backwards-in-time backfill plotter cursor (Unix seconds).
   * Historical buckets `< cursorSec` stay flat baselines; buckets inside
   * `[cursorSec, cursorSec + cursorTrailSec]` grow smoothly behind the luminous pen tip.
   */
  cursorSec?: number | null;
  /** Wake width in seconds behind the pen tip where spikes grow smoothly from 0 -> 1. */
  cursorTrailSec?: number;
  /** Opacity multiplier `[0, 1]` for the pen head & glowing trailing wake (fades out on completion). */
  cursorAlpha?: number;
  /** Subtle breathing phase `[0, 1]` for the pen halo while streaming. */
  cursorBreath?: number;
  /** Local midnight (Unix seconds) of Today so Today's live ridge stays revealed ahead of backfill. */
  todayStartSec?: number;
  /** Optional logical X/Y translation offset (used when embedding inside an archival poster frame). */
  offsetX?: number;
  offsetY?: number;
  /** When true, skip painting the solid background rectangle (caller already painted the poster paper). */
  skipBackground?: boolean;
  /** Draw the live accent beacon on the current row (default true; false for archival monochrome prints). */
  showLiveBeacon?: boolean;
  /** Optional precomputed plot layout (used by poster export to align flush with masthead/colophon rules). */
  layoutOverride?: PulsarLayout;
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
  _compact: boolean,
  topContext?: { days: readonly PulsarRow[]; ceiling: number; scale: PulsarScale },
): PulsarLayout {
  const safeW = Math.max(240, width);
  const safeH = Math.max(220, height);
  // Base narrow framing on actual canvas width rather than side-panel compact prop so
  // wide side panels still receive balanced portrait proportions and generous breathing room.
  const isNarrow = safeW < 540;

  const leftEdgeMin = isNarrow ? 10 : 20;
  const leftGutter = isNarrow ? 50 : 66;
  const rightPad = isNarrow ? 16 : 24;
  // Reserve generous room below the bottom ridge for the time axis labels (bottomY + 14)
  // AND clear breathing room above the bottom footer pill (.art-nostr-tag) and Buzz logo.
  const bottomPad = isNarrow ? 76 : 88;
  const topHeaderPad = isNarrow ? 44 : 52;

  const usableH = Math.max(120, safeH - topHeaderPad - bottomPad);
  const count = Math.max(1, rowCount);

  // Frame the plot width in a classic portrait CP 1919 (~3:4) aspect ratio capped as a
  // percentage of view width so wide windows never stretch the ridgelines horizontally.
  const innerW = Math.max(160, safeW - leftEdgeMin - rightPad);
  const availPlotW = Math.max(120, innerW - leftGutter);
  const PORTRAIT_ASPECT = 0.76;
  const MAX_VIEW_WIDTH_FRAC = 0.72;
  const viewMaxW = isNarrow ? availPlotW : Math.floor(safeW * MAX_VIEW_WIDTH_FRAC);
  const framePortraitW = usableH * PORTRAIT_ASPECT;
  const maxPrintW = isNarrow
    ? Math.min(availPlotW, Math.max(260, framePortraitW))
    : Math.min(availPlotW, Math.max(300, Math.min(viewMaxW, framePortraitW)));

  // Authentic CP 1919 / Unknown Pleasures tight baseline pitch (~2% of plot width):
  // lines always stay closely stacked rather than stretching apart on shorter windows.
  const CP1919_PITCH_RATIO = 0.021;
  const maxRowStep = Math.max(7.5, Math.min(13.5, maxPrintW * CP1919_PITCH_RATIO));
  const maxPeakCap = Math.min(168, usableH * 0.27);

  // Measure actual headroom needed above row 0's baseline so quiet oldest rows don't
  // leave an awkward empty void at the top, while tall peaks at the top never clip.
  let topHeadroom = Math.min(maxPeakCap * 0.55, 76);
  let rowStep = maxRowStep;
  let peakHeight = Math.min(maxPeakCap, Math.max(18, rowStep * relief));

  const passes = topContext && topContext.days.length > 0 ? 2 : 1;
  for (let p = 0; p < passes; p++) {
    const rawStep = count > 1 ? (usableH - topHeadroom) / (count - 1) : maxRowStep;
    rowStep = Math.max(3.4, Math.min(maxRowStep, rawStep));
    peakHeight = Math.min(maxPeakCap, Math.max(18, rowStep * relief));

    if (topContext && topContext.days.length > 0) {
      const checkRows = Math.min(10, topContext.days.length);
      let maxProtrusion = 0;
      for (let i = 0; i < checkRows; i++) {
        const r = topContext.days[i];
        if (r.isPending || r.peakCount <= 0) continue;
        const amp = normalizeAmplitude(r.peakCount, topContext.ceiling, topContext.scale);
        const aboveRow0 = amp * peakHeight - i * rowStep;
        if (aboveRow0 > maxProtrusion) maxProtrusion = aboveRow0;
      }
      topHeadroom = Math.min(peakHeight, Math.max(24, maxProtrusion + 10));
    } else {
      topHeadroom = Math.min(peakHeight, Math.max(24, topHeadroom));
    }
  }

  const stackH = count > 1 ? (count - 1) * rowStep : 0;
  const visualH = stackH + topHeadroom;
  const slack = Math.max(0, usableH - visualH);
  const topY = topHeaderPad + topHeadroom + slack * 0.48;
  const bottomY = topY + stackH;

  const totalBlockW = maxPrintW + leftGutter;
  const blockLeft = leftEdgeMin + Math.max(0, (innerW - totalBlockW) / 2);

  const plotLeft = blockLeft + leftGutter;
  const plotRight = plotLeft + maxPrintW;
  const shoulder = Math.max(10, Math.min(34, maxPrintW * 0.04));
  const dataLeft = plotLeft + shoulder;
  const dataRight = plotRight - shoulder;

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

/** Map an exact Unix timestamp inside `row`'s time span to its continuous X coordinate in `[dataLeft, dataRight]`. */
function timestampToRowX(row: PulsarRow, sec: number, layout: PulsarLayout): number {
  const dayCount = row.dayStarts.length;
  const rowStart = row.dayStarts[0];
  const rowEnd = row.dayEnds[dayCount - 1];
  if (sec <= rowStart) return layout.dataLeft;
  if (sec >= rowEnd) return layout.dataRight;

  for (let d = 0; d < dayCount; d++) {
    const d0 = row.dayStarts[d];
    const d1 = row.dayEnds[d];
    if (sec >= d0 && sec <= d1) {
      const dayFrac = (sec - d0) / Math.max(1, d1 - d0);
      const frac = (d + dayFrac) / dayCount;
      return layout.dataLeft + frac * (layout.dataRight - layout.dataLeft);
    }
  }
  const fallbackFrac = (sec - rowStart) / Math.max(1, rowEnd - rowStart);
  return layout.dataLeft + Math.max(0, Math.min(1, fallbackFrac)) * (layout.dataRight - layout.dataLeft);
}

type RidgeGeometry = {
  xs: Float64Array;
  ys: Float64Array;
  baseY: number;
  len: number;
};

/**
 * Build 2D polyline vertices for one row across `[plotLeft .. plotRight]`.
 * When `cursorSec` is active, buckets strictly older than `cursorSec` (and `< todayStartSec`)
 * remain flat on the baseline while buckets inside `[cursorSec, cursorSec + trailSpanSec]`
 * grow smoothly with a cubic ease-out behind the sweeping plotter cursor.
 */
function buildRidgePoints(
  row: PulsarRow,
  rowIdx: number,
  ceiling: number,
  scale: PulsarScale,
  layout: PulsarLayout,
  cursorSec: number | null,
  trailSpanSec: number,
  todayStartSec: number,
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
  const dayCount = row.dayStarts.length;

  xs[0] = layout.plotLeft;
  ys[0] = baseY;
  xs[1] = layout.plotLeft + shoulderW * 0.65;
  ys[1] = baseY;

  if (cursorSec === null) {
    for (let q = 0; q < slotCount; q++) {
      const x = layout.dataLeft + (q + 0.5) * invSlotCount * dataSpan;
      const dIdx = dayCount > 1 ? Math.min(dayCount - 1, Math.floor(q / DAY_SLOTS)) : 0;
      const amp = row.dayLoaded[dIdx] ? normalizeAmplitude(profile[q], ceiling, scale) : 0;
      xs[q + 2] = x;
      ys[q + 2] = baseY - amp * peakH;
    }
  } else {
    const invTrail = 1 / Math.max(1, trailSpanSec);
    for (let d = 0; d < dayCount; d++) {
      const dStart = row.dayStarts[d];
      const dEnd = row.dayEnds[d];
      const span5m = Math.max(60, (dEnd - dStart) / DAY_SLOTS);
      const loaded = row.dayLoaded[d];
      const qOffset = d * DAY_SLOTS;
      const qEnd = Math.min(slotCount, qOffset + DAY_SLOTS);

      for (let q = qOffset; q < qEnd; q++) {
        const x = layout.dataLeft + (q + 0.5) * invSlotCount * dataSpan;
        xs[q + 2] = x;
        if (!loaded || profile[q] <= 0) {
          ys[q + 2] = baseY;
          continue;
        }
        const bucketSec = dStart + (q - qOffset + 0.5) * span5m;
        let reveal: number;
        if (bucketSec >= todayStartSec) {
          reveal = 1;
        } else {
          const behind = bucketSec - cursorSec;
          if (behind <= 0) {
            reveal = 0;
          } else if (behind >= trailSpanSec) {
            reveal = 1;
          } else {
            const u = behind * invTrail;
            const inv = 1 - u;
            // Silky cubic ease-out: spikes spring out of the baseline right behind the pen tip.
            reveal = 1 - inv * inv * inv;
          }
        }
        const amp = reveal > 0 ? normalizeAmplitude(profile[q], ceiling, scale) * reveal : 0;
        ys[q + 2] = baseY - amp * peakH;
      }
    }
  }

  xs[len - 2] = layout.plotRight - shoulderW * 0.65;
  ys[len - 2] = baseY;
  xs[len - 1] = layout.plotRight;
  ys[len - 1] = baseY;

  return { xs, ys, baseY, len };
}

/** Linearly sample `geom.ys` at any continuous horizontal X coordinate. */
function sampleGeomYAtX(geom: RidgeGeometry, targetX: number): number {
  const { xs, ys, len } = geom;
  if (targetX <= xs[0]) return ys[0];
  if (targetX >= xs[len - 1]) return ys[len - 1];
  let lo = 0;
  let hi = len - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= targetX) lo = mid;
    else hi = mid;
  }
  const dx = xs[hi] - xs[lo];
  if (dx <= 1e-6) return ys[lo];
  const t = (targetX - xs[lo]) / dx;
  return ys[lo] + (ys[hi] - ys[lo]) * t;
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

/** Trace only the sub-segment of `(xs, ys)` clipped smoothly to `[xMin, xMax]`. */
function traceRidgeSubsegment(
  ctx: CanvasRenderingContext2D,
  geom: RidgeGeometry,
  xMin: number,
  xMax: number,
): boolean {
  if (xMax <= xMin) return false;
  const { xs, ys, len } = geom;
  const yStart = sampleGeomYAtX(geom, xMin);
  const yEnd = sampleGeomYAtX(geom, xMax);

  ctx.beginPath();
  ctx.moveTo(xMin, yStart);
  for (let i = 0; i < len; i++) {
    const x = xs[i];
    if (x > xMin && x < xMax) {
      ctx.lineTo(x, ys[i]);
    } else if (x >= xMax) {
      break;
    }
  }
  ctx.lineTo(xMax, yEnd);
  return true;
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

type RidgeLayer = {
  focusedRow: { geom: RidgeGeometry; day: PulsarRow } | null;
  penHead: { x: number; y: number; baseY: number } | null;
};

/** One backing surface per mounted Pulse view. Export always renders directly. */
export type PulsarFrameCache = {
  canvas?: HTMLCanvasElement;
  inputs?: readonly unknown[];
  layer?: RidgeLayer;
};

function paintRidges(
  ctx: CanvasRenderingContext2D,
  params: PulsarRenderParams,
  layout: PulsarLayout,
  grain: PulsarGrain,
  cursorSec: number | null,
  cursorAlpha: number,
  firstRow = 0,
  endRow = params.days.length,
): RidgeLayer {
  const { days, width, height, ceiling, scale, focusIndex, light } = params;
  const palette = light ? LIGHT_PALETTE : DARK_PALETTE;
  const axisSpec = getAxisSpec(grain);
  const slotCount = days[0].slotCount;
  const trailSpanSec = params.cursorTrailSec ?? (grain === "week" ? 9 * 3600 : 2.2 * 3600);
  const todayStartSec = params.todayStartSec ?? Number.POSITIVE_INFINITY;
  let focusedRow: RidgeLayer["focusedRow"] = null;
  let penHead: RidgeLayer["penHead"] = null;

  const monoFont = 'ui-monospace, "SF Mono", Menlo, monospace';
  const labelFontSize = layout.compact ? 9 : 10;

  if (firstRow === 0) {
    // 1. Matte background.
    if (!params.skipBackground) {
      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, width, height);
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
  }

  const labelIndices = pickMarginLabelIndices(days, layout.rowStep, layout.compact ? 20 : 22);

  // 3. Painter's algorithm: draw back-to-front (row 0 -> row N-1).
  // Non-focused lines are never dimmed — only the active hovered/clicked row is highlighted.
  for (let i = firstRow; i < endRow; i++) {
    const day = days[i];
    const isFocused = focusIndex === i;
    const baseY = layout.topY + i * layout.rowStep;
    const rowStart = day.dayStarts[0];
    const rowEnd = day.dayEnds[day.dayEnds.length - 1];

    // Fast path for rows completely ahead of the sweeping cursor (pure flat pending baseline).
    const isUntouchedByCursor = cursorSec !== null && rowEnd <= cursorSec && rowEnd <= todayStartSec;

    if (isUntouchedByCursor && !isFocused) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(layout.plotLeft, baseY);
      ctx.lineTo(layout.plotRight, baseY);
      ctx.strokeStyle = palette.inkPending;
      ctx.lineWidth = 0.85;
      ctx.stroke();
      ctx.restore();

      if (labelIndices.has(i)) {
        ctx.save();
        ctx.font = `400 ${labelFontSize}px ${monoFont}`;
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillStyle = palette.inkFaint;
        ctx.fillText(day.labelShort, layout.labelRightX, baseY);
        ctx.restore();
      }
      continue;
    }

    const geom = buildRidgePoints(day, i, ceiling, scale, layout, cursorSec, trailSpanSec, todayStartSec);

    if (isFocused) {
      focusedRow = { geom, day };
    }

    const cursorInsideRow = cursorSec !== null && cursorSec >= rowStart && cursorSec < rowEnd && cursorSec < todayStartSec;

    // 3a. Opaque hidden-line occlusion fill (strictly the exact view background color, including on hover).
    ctx.save();
    traceRidgePolyline(ctx, geom.xs, geom.ys, geom.len);
    closeRidgeToBaseline(ctx, layout, geom.baseY, 1.6);
    ctx.fillStyle = palette.bg;
    ctx.fill();
    ctx.restore();

    // 3b. Crisp jagged ridge hairline stroke.
    const activeStrokeColor = isFocused
      ? palette.accent
      : day.isPending && cursorSec === null
        ? palette.inkPending
        : day.isCurrent
          ? palette.todayInk
          : palette.ink;
    const activeStrokeWidth = isFocused
      ? 1.9
      : day.isPending && cursorSec === null
        ? 0.85
        : day.isCurrent
          ? 1.35
          : 1.08;

    ctx.save();
    ctx.lineJoin = "miter";
    ctx.miterLimit = 2.4;
    ctx.lineCap = "butt";

    if (cursorInsideRow && cursorSec !== null) {
      const cx = timestampToRowX(day, cursorSec, layout);
      const cy = sampleGeomYAtX(geom, cx);
      penHead = { x: cx, y: cy, baseY };

      // Left undrawn portion ahead of the pen: faint flat baseline.
      ctx.beginPath();
      ctx.moveTo(layout.plotLeft, baseY);
      ctx.lineTo(cx, baseY);
      ctx.strokeStyle = isFocused ? palette.accent : palette.inkPending;
      ctx.lineWidth = isFocused ? 1.5 : 0.85;
      ctx.stroke();

      // Right drawn portion behind the pen: crisp full-contrast jagged ridge.
      if (traceRidgeSubsegment(ctx, geom, cx, layout.plotRight)) {
        ctx.strokeStyle = activeStrokeColor;
        ctx.lineWidth = activeStrokeWidth;
        ctx.stroke();
      }
    } else {
      traceRidgePolyline(ctx, geom.xs, geom.ys, geom.len);
      ctx.strokeStyle = isUntouchedByCursor && !isFocused ? palette.inkPending : activeStrokeColor;
      ctx.lineWidth = isUntouchedByCursor && !isFocused ? 0.85 : activeStrokeWidth;
      ctx.stroke();
    }
    ctx.restore();

    // 3c-ii. Luminous trailing wake right behind the sweeping pen tip (works seamlessly across row wraps).
    if (!isFocused && cursorSec !== null && cursorAlpha > 0.01) {
      const wakeLeftSec = Math.max(rowStart, cursorSec);
      const wakeRightSec = Math.min(rowEnd, todayStartSec, cursorSec + trailSpanSec);
      if (wakeRightSec > wakeLeftSec) {
        const wx0 = timestampToRowX(day, wakeLeftSec, layout);
        const wx1 = timestampToRowX(day, wakeRightSec, layout);
        if (wx1 - wx0 >= 1) {
          const leftStrength = Math.max(0, 1 - (wakeLeftSec - cursorSec) / Math.max(1, trailSpanSec));
          const rightStrength = Math.max(0, 1 - (wakeRightSec - cursorSec) / Math.max(1, trailSpanSec));
          const a0 = Math.min(0.95, leftStrength * 0.92 * cursorAlpha);
          const a1 = Math.min(0.95, rightStrength * 0.92 * cursorAlpha);
          ctx.save();
          ctx.lineJoin = "miter";
          ctx.miterLimit = 2.4;
          ctx.lineCap = "butt";
          if (traceRidgeSubsegment(ctx, geom, wx0, wx1)) {
            const grad = ctx.createLinearGradient(wx0, 0, wx1, 0);
            grad.addColorStop(0, `rgba(${palette.accentRgb}, ${a0.toFixed(3)})`);
            grad.addColorStop(1, `rgba(${palette.accentRgb}, ${a1.toFixed(3)})`);
            ctx.strokeStyle = grad;
            ctx.lineWidth = 1.65;
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    // 3d. Quiet left-margin date label (hide static neighbors that would collide with the focused label).
    const occludedByFocus =
      focusIndex !== null &&
      !isFocused &&
      Math.abs(i - focusIndex) * layout.rowStep < labelFontSize + 6;
    if (!occludedByFocus && (labelIndices.has(i) || isFocused || cursorInsideRow)) {
      ctx.save();
      ctx.font = `${isFocused || day.isCurrent || cursorInsideRow ? "600 " : "400 "}${labelFontSize}px ${monoFont}`;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillStyle = isFocused
        ? palette.accent
        : cursorInsideRow && cursorAlpha > 0.1
          ? `rgba(${palette.accentRgb}, ${(0.88 * cursorAlpha).toFixed(3)})`
          : day.isPending && cursorSec === null
            ? palette.inkFaint
            : day.isCurrent
              ? palette.todayInk
              : palette.inkMuted;
      ctx.fillText(day.labelShort, layout.labelRightX, geom.baseY);
      ctx.restore();
    }
  }

  // The X-ray contour stays fixed as the crosshair moves along a ridge.
  if (focusedRow) {
    const { geom } = focusedRow;
    ctx.save();
    traceRidgePolyline(ctx, geom.xs, geom.ys, geom.len);
    ctx.strokeStyle = palette.accent;
    ctx.globalAlpha = 0.62;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([2, 3]);
    ctx.stroke();
    ctx.restore();
  }
  return { focusedRow, penHead };
}

/** Render the pure 2D Unknown Pleasures stacked ridgeline frame. */
export function renderPulsarCanvas(params: PulsarRenderParams, cache?: PulsarFrameCache): PulsarLayout {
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
  } = params;

  const grain: PulsarGrain = params.grain ?? (days[0] && days[0].slotCount > 288 ? "week" : "day");
  const axisSpec = getAxisSpec(grain);
  const slotCount = days[0]?.slotCount ?? axisSpec.slotCount;

  const cursorSec = typeof params.cursorSec === "number" && Number.isFinite(params.cursorSec) ? params.cursorSec : null;
  const cursorAlpha = Math.max(0, Math.min(1, params.cursorAlpha ?? (cursorSec !== null ? 1 : 0)));
  const cursorBreath = Math.max(0, Math.min(1, params.cursorBreath ?? 0));

  const palette = light ? LIGHT_PALETTE : DARK_PALETTE;
  const layout =
    params.layoutOverride ??
    computePulsarLayout(width, height, days.length, relief, compact, {
      days,
      ceiling,
      scale,
    });
  const offsetX = params.offsetX ?? 0;
  const offsetY = params.offsetY ?? 0;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, offsetX * dpr, offsetY * dpr);

  if (!days.length) {
    if (!params.skipBackground) {
      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();
    return layout;
  }

  // In newest-front order, cache everything behind the current ridge. A live
  // message then repaints only that ridge. A focused contour must be painted
  // above all ridges, so cache the whole stack while inspecting a row.
  let layer: RidgeLayer | undefined;
  if (cache && cursorSec === null && !params.skipBackground && !offsetX && !offsetY && !params.layoutOverride) {
    const liveFront = days.length > 1 && days[days.length - 1].isCurrent && focusIndex === null;
    const endRow = liveFront ? days.length - 1 : days.length;
    const inputs: unknown[] = [
      width, height, dpr, grain, scale, relief, compact, ceiling, light, focusIndex,
      layout.topY, layout.rowStep,
      liveFront, days.length,
    ];
    // The model shares immutable profiles across revisions, but recomputes ranks.
    if (liveFront) {
      for (let i = 0; i < endRow; i++) inputs.push(days[i].profile);
    } else {
      inputs.push(days);
    }
    const canvas = (cache.canvas ??= document.createElement("canvas"));
    if (cache.layer && inputs.every((v, i) => v === cache.inputs?.[i])) {
      layer = cache.layer;
    } else {
      const pw = Math.max(1, Math.round(width * dpr));
      const ph = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== pw) canvas.width = pw;
      if (canvas.height !== ph) canvas.height = ph;
      const base = canvas.getContext("2d");
      if (base) {
        base.save();
        base.setTransform(dpr, 0, 0, dpr, 0, 0);
        layer = paintRidges(base, params, layout, grain, cursorSec, cursorAlpha, 0, endRow);
        base.restore();
        cache.inputs = inputs;
        cache.layer = layer;
      }
    }
    if (layer) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(canvas, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (liveFront) layer = paintRidges(ctx, params, layout, grain, cursorSec, cursorAlpha, endRow);
    }
  }
  const { focusedRow, penHead } = layer ?? paintRidges(ctx, params, layout, grain, cursorSec, cursorAlpha);

  const monoFont = 'ui-monospace, "SF Mono", Menlo, monospace';
  const labelFontSize = layout.compact ? 9 : 10;

  // 4. Crosshair for the highlighted ridge.
  let focusedAxisReadout: { x: number; label: string } | null = null;
  if (focusedRow) {
    const { geom, day } = focusedRow;
    const slot = focusSlot !== null ? Math.max(0, Math.min(day.slotCount - 1, focusSlot)) : day.peakSlot;
    const x = slotToX(slot, layout, day.slotCount);
    const amp = normalizeAmplitude(day.profile[slot], ceiling, scale);
    const y = geom.baseY - amp * layout.peakHeight;
    focusedAxisReadout = {
      x,
      label: grain === "week" ? formatSlotTime(slot, "week").toUpperCase() : formatSlotTime(slot, "day"),
    };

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

  // 5. Luminous backwards plotter pen head & subtle vertical scan hair (drawn above ridges).
  if (penHead && cursorAlpha > 0.01) {
    const { x: px, y: py, baseY } = penHead;
    const topHair = Math.max(layout.topY - 24, baseY - Math.min(layout.peakHeight * 0.78, 68));
    const botHair = Math.min(layout.bottomY + 12, baseY + 14);

    ctx.save();
    // 5a. Delicate vertical scan hairline.
    const hairGrad = ctx.createLinearGradient(0, topHair, 0, botHair);
    hairGrad.addColorStop(0, `rgba(${palette.accentRgb}, 0)`);
    hairGrad.addColorStop(0.55, `rgba(${palette.accentRgb}, ${(0.42 * cursorAlpha).toFixed(3)})`);
    hairGrad.addColorStop(1, `rgba(${palette.accentRgb}, 0)`);
    ctx.strokeStyle = hairGrad;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, topHair);
    ctx.lineTo(px, botHair);
    ctx.stroke();

    // 5b. Soft glowing halo around the stylus tip.
    const haloR = 10 + cursorBreath * 4;
    const haloGrad = ctx.createRadialGradient(px, py, 0.5, px, py, haloR);
    haloGrad.addColorStop(0, `rgba(${palette.accentRgb}, ${(0.52 * cursorAlpha).toFixed(3)})`);
    haloGrad.addColorStop(0.5, `rgba(${palette.accentRgb}, ${(0.18 * cursorAlpha).toFixed(3)})`);
    haloGrad.addColorStop(1, `rgba(${palette.accentRgb}, 0)`);
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(px, py, haloR, 0, Math.PI * 2);
    ctx.fill();

    // 5c. Crisp glowing stylus dot + hot white core.
    ctx.globalAlpha = cursorAlpha;
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(px, py, 2.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = palette.bg;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = palette.penCore;
    ctx.beginPath();
    ctx.arc(px, py, 1.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 6. Live pulse beacon on the current week/day row.
  const currentIdx = params.showLiveBeacon === false ? -1 : days.findIndex((d) => d.isCurrent);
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

  // 7. Quiet bottom time axis + active X-axis hover/pin readout (mirrors the Y-axis date highlight).
  ctx.save();
  ctx.textBaseline = "top";
  const axisY = layout.bottomY + 14;
  const measureLabelW = (text: string): number => {
    const measured = typeof ctx.measureText === "function" ? ctx.measureText(text)?.width : 0;
    return measured && Number.isFinite(measured) && measured > 0 ? measured : text.length * labelFontSize * 0.62;
  };

  let focusSpan: { left: number; right: number; labelX: number } | null = null;
  if (focusedAxisReadout) {
    ctx.font = `600 ${labelFontSize}px ${monoFont}`;
    const halfW = measureLabelW(focusedAxisReadout.label) / 2;
    const minX = layout.dataLeft + halfW;
    const maxX = Math.max(minX, layout.dataRight - halfW);
    const labelX = Math.max(minX, Math.min(maxX, focusedAxisReadout.x));
    focusSpan = {
      left: labelX - halfW - 8,
      right: labelX + halfW + 8,
      labelX,
    };
  }

  ctx.font = `400 ${labelFontSize}px ${monoFont}`;
  ctx.fillStyle = palette.inkMuted;
  for (const tick of axisSpec.ticks) {
    const tx = slotToX(tick.slot, layout, slotCount);
    if (focusSpan) {
      const tw = measureLabelW(tick.label);
      const tLeft = tick.align === "left" ? tx : tick.align === "right" ? tx - tw : tx - tw / 2;
      const tRight = tLeft + tw;
      if (tRight >= focusSpan.left && tLeft <= focusSpan.right) continue;
    }
    ctx.textAlign = tick.align;
    ctx.fillText(tick.label, tx, axisY);
  }

  if (focusedAxisReadout && focusSpan) {
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(focusedAxisReadout.x, layout.bottomY + 9);
    ctx.lineTo(focusedAxisReadout.x, layout.bottomY + 12.5);
    ctx.stroke();

    ctx.font = `600 ${labelFontSize}px ${monoFont}`;
    ctx.fillStyle = palette.accent;
    ctx.textAlign = "center";
    ctx.fillText(focusedAxisReadout.label, focusSpan.labelX, axisY);
  }
  ctx.restore();

  ctx.restore();
  return layout;
}
