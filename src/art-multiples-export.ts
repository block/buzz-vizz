// Poster (high-res PNG + lossless vector SVG) and Twitter-ready 1:1 Square Flipbook Reel
// exporter for Small Multiples.
// The Flipbook Reel flashes through every day in the active range one at a time at 960x960
// with a slow -> fast -> slow split-flap cadence and synthesized mechanical card-click audio.

import {
  EXPORT_AUDIO_BPS,
  isRecordingSupported,
  pickTwitterMimeType,
} from "./art-recorder";
import { revealNativeFile, saveNativeFile } from "./firehose-client";
import {
  buildMinimalCalendarMonths,
  formatShortDate,
  formatWeekdayShortDate,
  type MultiplesDataset,
  type MultiplesDay,
  type MultiplesLayout,
} from "./art-multiples-model";
import {
  getMultiplesExportPalette,
  type DayCellLegendItem,
  type DayCellRenderer,
  type MultiplesExportPalette,
} from "./art-multiples-renderers";

const DOW_LABELS = ["M", "T", "W", "T", "F", "S", "S"] as const;

/** Twitter/X-optimal 1:1 square resolution (divisible by 16 for H.264, sharp yet lightweight). */
export const FLIPBOOK_SIZE = 960;
export const FLIPBOOK_VIDEO_BPS = 4_500_000;
/** Minimum per-card duration (ms) so every rounded thump plays cleanly without dropping frames. */
export const FLIPBOOK_MIN_CARD_MS = 95;

/**
 * Brutalist typographic intro sequence timing (ms):
 *   0..220ms: bare ruled paper lead-in so MediaRecorder's H.264 + AAC pipelines lock before Beat 1
 *   220/540/860/1180ms: 4 hard-stamped monochrome bands + synced damped thumps
 *   2120..2210ms: 90ms bare-paper shutter cut straight into Card 01
 */
export const FLIPBOOK_INTRO_LEAD_IN_MS = 220;
export const FLIPBOOK_INTRO_BEATS_MS = [220, 540, 860, 1180] as const;
export const FLIPBOOK_INTRO_SHUTTER_MS = 2120;
export const FLIPBOOK_INTRO_MS = 2210;

/** Calibrated WebAudio lookahead (s) matching captureStream video frame-commit latency after canvas paint. */
const FLIPBOOK_AUDIO_SYNC_LOOKAHEAD_SEC = 0.018;
/** 30fps keeps hard-cut Flipbook cards crisp (>=95ms each) while halving WKWebView H.264 encode load. */
const FLIPBOOK_EXPORT_FPS = 30;
/** Gentle static-hold keepalive interval (ms) to keep WebKit's captureStream clocked without GPU readback stalls. */
const FLIPBOOK_KEEPALIVE_MS = 120;

export type ExportCalendarCols = 1 | 2 | 3 | 4;
export type ExportGridZoom = 0 | 1 | 2 | 3;

export type MultiplesExportFilenameConfig = {
  rendererId: string;
  dataset: MultiplesDataset;
  layout: MultiplesLayout;
  calCols: ExportCalendarCols;
  gridZoom: ExportGridZoom;
  isLight: boolean;
  kind: "poster" | "flipbook";
  ext: "png" | "svg" | "mp4" | "webm";
};

export type ExportSceneCell = {
  day: MultiplesDay;
  x: number;
  y: number;
  size: number;
  dayNum?: number;
  showDayNum?: boolean;
};

export type ExportSceneMonthHeader = {
  label: string;
  x: number;
  y: number;
  width: number;
  showDow: boolean;
  dowY: number;
  cellSize: number;
  cellGap: number;
  emptyDays: Array<{ x: number; y: number; size: number; dayNum: number; showDayNum: boolean }>;
};

export type ExportScene = {
  width: number;
  height: number;
  layout: MultiplesLayout;
  effectiveCols: number;
  cellSize: number;
  gridBounds?: { x: number; y: number; width: number; height: number; cols: number; rows: number };
  cells: ExportSceneCell[];
  monthHeaders: ExportSceneMonthHeader[];
  footerY: number;
  marginX: number;
  titleLeft: string;
  metaRight: string;
};

export type FlipSchedule = {
  startTimesMs: number[];
  durationsMs: number[];
  totalDurationMs: number;
};

export type ExportSaveOutcome =
  | { status: "saved"; path?: string; dir?: string; name: string }
  | { status: "canceled" };

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildMultiplesExportFilename(cfg: MultiplesExportFilenameConfig): string {
  const slug = cfg.rendererId.toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "multiples";
  const theme = cfg.isLight ? "light" : "dark";
  const first = cfg.dataset.days[0]?.dayKey;
  const last = cfg.dataset.days[cfg.dataset.days.length - 1]?.dayKey;
  const span = first && last ? (first === last ? first : `${first}-to-${last}`) : "export";
  if (cfg.kind === "flipbook") {
    return `buzz-small-multiples-${slug}-${theme}-flipbook-${FLIPBOOK_SIZE}-${span}.${cfg.ext}`;
  }
  const posterLayout = cfg.layout === "calendar" ? "calendar" : "grid";
  const density = posterLayout === "calendar" ? `${cfg.calCols}col` : `z${cfg.gridZoom}`;
  return `buzz-small-multiples-${slug}-${posterLayout}-${density}-${theme}-poster-${span}.${cfg.ext}`;
}

function buildDateSpanLabel(dataset: MultiplesDataset): string {
  if (dataset.days.length === 0) return "";
  const first = dataset.days[0].start;
  const last = dataset.days[dataset.days.length - 1].start;
  const a = formatShortDate(first);
  const b = formatShortDate(last);
  const yr = new Date(last * 1000).getFullYear();
  return a === b ? `${a}, ${yr}` : `${a} – ${b}, ${yr}`;
}

function formatFlipbookDate(startSec: number): string {
  const d = new Date(startSec * 1000);
  const base = formatWeekdayShortDate(startSec).toUpperCase().replace(", ", " · ");
  return `${base}, ${d.getFullYear()}`;
}

/**
 * Compute a slow -> fast -> slow split-flap timing schedule across `count` days.
 * Starts deliberate so the viewer reads the glyph, accelerates into a steady throttled
 * middle cruise (>= FLIPBOOK_MIN_CARD_MS so every card and its rounded thump land cleanly),
 * then decelerates smoothly onto the final card with a crisp closing hold.
 */
export function computeFlipSchedule(count: number): FlipSchedule {
  if (count <= 0) {
    return { startTimesMs: [], durationsMs: [], totalDurationMs: 0 };
  }
  if (count === 1) {
    return { startTimesMs: [0], durationsMs: [1800], totalDurationMs: 1800 };
  }

  const slowMs = 380;
  const fastMs = Math.max(FLIPBOOK_MIN_CARD_MS, Math.min(135, Math.round(3600 / Math.max(12, count))));
  const edgePower = count > 45 ? 3.2 : 2.4;
  const durationsMs: number[] = [];

  for (let i = 0; i < count; i++) {
    const u = i / (count - 1);
    // U-shaped edge weight: 1.0 at first & last cards, 0.0 at midpoint
    const edge = Math.pow(Math.abs(2 * u - 1), edgePower);
    durationsMs.push(Math.max(FLIPBOOK_MIN_CARD_MS, Math.round(fastMs + (slowMs - fastMs) * edge)));
  }

  // Give the opening card a touch of poise and the closing card a clean final hold
  durationsMs[0] += 160;
  durationsMs[count - 1] += 1050;

  const startTimesMs: number[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    startTimesMs.push(cursor);
    cursor += durationsMs[i];
  }

  return { startTimesMs, durationsMs, totalDurationMs: cursor };
}

/** Pick visually balanced columns for a Grid poster according to zoom density. */
function chooseGridColumns(count: number, gridZoom: ExportGridZoom = 2): number {
  if (count <= 1) return 1;
  if (gridZoom === 0) return Math.min(count, 14);
  if (gridZoom === 1) return Math.min(count, 10);
  if (gridZoom === 3) return Math.min(count, 5);
  if (count <= 7) return count;
  if (count <= 14) return 7;
  if (count <= 24) return 6;
  if (count <= 35) return 7;
  if (count <= 64) return 8;
  if (count <= 100) return 10;
  return 14;
}

/**
 * Compute exact poster geometry for all days, optional calendar headers,
 * and colophon footer in either Grid or Calendar mode.
 */
export function computeExportScene(opts: {
  dataset: MultiplesDataset;
  renderer: DayCellRenderer;
  layout: MultiplesLayout;
  calCols: ExportCalendarCols;
  gridZoom?: ExportGridZoom;
  width: number;
}): ExportScene {
  const { dataset, renderer, layout, calCols, gridZoom = 2, width } = opts;
  const scale = width / 1280;
  const marginX = Math.round(76 * scale);
  const marginTop = Math.round(68 * scale);
  const footerH = Math.round(64 * scale);
  const marginBottom = Math.round(44 * scale);
  const innerW = width - marginX * 2;

  const span = buildDateSpanLabel(dataset);
  const titleLeft = `${renderer.title.toUpperCase()}  ·  SMALL MULTIPLES`;
  const metaRight = [
    span.toUpperCase(),
    `${dataset.days.length} ${dataset.days.length === 1 ? "DAY" : "DAYS"}`,
    `${dataset.totalMessages.toLocaleString()} MESSAGES`,
  ]
    .filter(Boolean)
    .join("  ·  ");

  const cells: ExportSceneCell[] = [];
  const monthHeaders: ExportSceneMonthHeader[] = [];
  const effectiveLayout: "grid" | "calendar" = layout === "calendar" ? "calendar" : "grid";

  if (effectiveLayout === "grid") {
    const n = dataset.days.length;
    const cols = chooseGridColumns(n, gridZoom);
    const rows = Math.max(1, Math.ceil(n / cols));
    const cellSize = innerW / cols;
    const gridW = cols * cellSize;
    const gridH = rows * cellSize;
    const originX = marginX + (innerW - gridW) * 0.5;
    const originY = marginTop;

    for (let i = 0; i < n; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      cells.push({
        day: dataset.days[i],
        x: originX + col * cellSize,
        y: originY + row * cellSize,
        size: cellSize,
      });
    }

    const totalH = Math.round(originY + gridH + footerH + marginBottom);
    const footerY = totalH - marginBottom - Math.round(footerH * 0.35);

    return {
      width,
      height: totalH,
      layout: effectiveLayout,
      effectiveCols: cols,
      cellSize,
      gridBounds: { x: originX, y: originY, width: gridW, height: gridH, cols, rows },
      cells,
      monthHeaders,
      footerY,
      marginX,
      titleLeft,
      metaRight,
    };
  }

  // Calendar mode: single or multi-month grid ("double small multiple")
  const months = buildMinimalCalendarMonths(dataset.days);
  const monthCount = Math.max(1, months.length);
  const chosenCols = Math.min(calCols, monthCount);
  const colGap = Math.round((chosenCols >= 4 ? 18 : chosenCols === 3 ? 22 : 28) * scale);
  const rowGap = Math.round((chosenCols >= 4 ? 20 : chosenCols === 3 ? 24 : 32) * scale);
  const showDow = chosenCols < 4;
  const showDayNums = chosenCols < 3;
  const cellGap = Math.max(
    1,
    Math.round((chosenCols >= 4 ? 1.5 : chosenCols === 3 ? 2.5 : chosenCols === 2 ? 4 : 6) * scale),
  );
  const monthW = (innerW - colGap * (chosenCols - 1)) / chosenCols;
  const cellSize = (monthW - cellGap * 6) / 7;
  const lblH = Math.round((chosenCols >= 4 ? 15 : 19) * scale);
  const dowH = showDow ? Math.round((chosenCols >= 3 ? 12 : 15) * scale) : 0;

  const rowCount = Math.ceil(monthCount / chosenCols);
  const rowHeights: number[] = [];
  for (let r = 0; r < rowCount; r++) {
    let maxWeeks = 1;
    for (let c = 0; c < chosenCols; c++) {
      const m = months[r * chosenCols + c];
      if (m) maxWeeks = Math.max(maxWeeks, Math.ceil(m.cells.length / 7));
    }
    const gridH = maxWeeks * cellSize + Math.max(0, maxWeeks - 1) * cellGap;
    rowHeights.push(lblH + dowH + gridH);
  }
  const contentH = rowHeights.reduce((a, b) => a + b, 0) + Math.max(0, rowCount - 1) * rowGap;

  let curY = marginTop;
  for (let r = 0; r < rowCount; r++) {
    for (let c = 0; c < chosenCols; c++) {
      const m = months[r * chosenCols + c];
      if (!m) continue;
      const mx = marginX + c * (monthW + colGap);
      const my = curY;
      const gridTop = my + lblH + dowH;
      const emptyDays: ExportSceneMonthHeader["emptyDays"] = [];

      for (let idx = 0; idx < m.cells.length; idx++) {
        const slot = m.cells[idx];
        const col = idx % 7;
        const row = Math.floor(idx / 7);
        const cx = mx + col * (cellSize + cellGap);
        const cy = gridTop + row * (cellSize + cellGap);
        if (slot.kind === "day") {
          cells.push({
            day: slot.day,
            x: cx,
            y: cy,
            size: cellSize,
            dayNum: slot.dayNum,
            showDayNum: showDayNums,
          });
        } else if (slot.kind === "empty") {
          emptyDays.push({
            x: cx,
            y: cy,
            size: cellSize,
            dayNum: slot.dayNum,
            showDayNum: showDayNums,
          });
        }
      }

      monthHeaders.push({
        label: m.label,
        x: mx,
        y: my + lblH * 0.72,
        width: monthW,
        showDow,
        dowY: my + lblH + dowH * 0.65,
        cellSize,
        cellGap,
        emptyDays,
      });
    }
    curY += rowHeights[r] + rowGap;
  }

  const totalH = Math.round(marginTop + contentH + footerH + marginBottom);
  const footerY = totalH - marginBottom - Math.round(footerH * 0.35);

  return {
    width,
    height: totalH,
    layout,
    effectiveCols: chosenCols,
    cellSize,
    cells,
    monthHeaders,
    footerY,
    marginX,
    titleLeft,
    metaRight,
  };
}

/**
 * Build a crisp 45° (`/`) diagonal hatch CanvasPattern with one exact integer physical-pixel
 * period per tile (no alternating half-pixel offset, no bilinear upscaling on Retina displays).
 */
export function createDiagonalHatchPattern(
  ctx: CanvasRenderingContext2D,
  palette: MultiplesExportPalette,
  cellSize: number,
  detail = false,
  dpr = 1,
): CanvasPattern | null {
  if (typeof document === "undefined") return null;
  const scaleDpr = Number.isFinite(dpr) && dpr > 0 ? Math.max(1, Math.min(4, dpr)) : 1;
  const targetTileCss = detail ? cellSize * 0.018 : cellSize * 0.052;
  const tileCss = Math.max(detail ? 8 : 6, Math.round(targetTileCss));
  const tilePx = Math.max(6, Math.round(tileCss * scaleDpr));

  const tile = document.createElement("canvas");
  tile.width = tilePx;
  tile.height = tilePx;
  const tctx = tile.getContext("2d");
  if (!tctx) return null;

  const lineWidthCss = detail
    ? Math.max(1.0, Math.min(1.6, cellSize * 0.0022))
    : Math.max(0.95, Math.min(2.0, cellSize * 0.0068));
  const lineWidthPx = lineWidthCss * scaleDpr;
  const pad = Math.max(2, Math.ceil(lineWidthPx * 2));

  tctx.strokeStyle = palette.hatchStroke;
  tctx.globalAlpha = palette.hatchOpacity;
  tctx.lineWidth = lineWidthPx;
  tctx.beginPath();
  // One exact 45° period per tile: x + y = 0, tilePx, 2 * tilePx
  tctx.moveTo(-pad, pad);
  tctx.lineTo(pad, -pad);
  tctx.moveTo(-pad, tilePx + pad);
  tctx.lineTo(tilePx + pad, -pad);
  tctx.moveTo(tilePx - pad, tilePx + pad);
  tctx.lineTo(tilePx + pad, tilePx - pad);
  tctx.stroke();

  const pattern = ctx.createPattern(tile, "repeat");
  if (pattern && scaleDpr !== 1 && typeof DOMMatrix !== "undefined" && typeof pattern.setTransform === "function") {
    pattern.setTransform(new DOMMatrix().scale(1 / scaleDpr));
  }
  return pattern;
}

/**
 * Draw a minimal, centered monochrome swatch legend (`[///] AGENTS   [░░░] HUMANS`) on Canvas 2D.
 * Uses crisp vector strokes per swatch so diagonal hatching stays sharp at every export resolution.
 */
function drawCanvasLegend(
  ctx: CanvasRenderingContext2D,
  items: readonly DayCellLegendItem[],
  opts: {
    centerX: number;
    baselineY: number;
    fontPx: number;
    palette: MultiplesExportPalette;
    maxWidth?: number;
  },
): void {
  if (items.length === 0) return;
  const { centerX, baselineY, fontPx, palette, maxWidth } = opts;
  const monoFont = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  const sw = Math.max(8, Math.round(fontPx * 0.85));
  const swatchTextGap = Math.max(5, Math.round(fontPx * 0.52));
  const itemGap = Math.max(14, Math.round(fontPx * 1.65));

  ctx.save();
  ctx.font = `500 ${fontPx}px ${monoFont}`;
  const labels = items.map((it) => it.label.toUpperCase());
  const widths = labels.map((lbl) => sw + swatchTextGap + ctx.measureText(lbl).width);
  const totalW = widths.reduce((a, b) => a + b, 0) + itemGap * Math.max(0, items.length - 1);
  if (maxWidth != null && totalW > maxWidth) {
    ctx.restore();
    return;
  }

  let curX = Math.round(centerX - totalW * 0.5);
  const swatchY = Math.round(baselineY - fontPx * 0.36 - sw * 0.5);
  const shadeFill = palette.isLight ? "rgba(17, 17, 17, 0.16)" : "rgba(245, 245, 245, 0.22)";

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const sx = curX;
    const sy = swatchY;

    ctx.save();
    if (item.swatch === "hatch") {
      // Crisp 45° diagonal lines clipped to the monochrome swatch interior
      ctx.save();
      ctx.beginPath();
      ctx.rect(sx + 0.5, sy + 0.5, sw - 1, sw - 1);
      ctx.clip();
      ctx.strokeStyle = palette.hatchStroke;
      ctx.globalAlpha = 0.84;
      ctx.lineWidth = Math.max(1, sw * 0.1);
      const step = Math.max(2.6, sw * 0.29);
      ctx.beginPath();
      for (let d = -sw; d <= sw * 2; d += step) {
        ctx.moveTo(sx + d, sy + sw);
        ctx.lineTo(sx + d + sw, sy);
      }
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = palette.ink;
      ctx.globalAlpha = 0.4;
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sw - 1);
    } else if (item.swatch === "shade") {
      ctx.fillStyle = shadeFill;
      ctx.globalAlpha = 1;
      ctx.fillRect(sx + 0.5, sy + 0.5, sw - 1, sw - 1);
      ctx.strokeStyle = palette.ink;
      ctx.globalAlpha = 0.82;
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sw - 1);
    } else if (item.swatch === "solid") {
      ctx.fillStyle = palette.ink;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(sx + 0.5, sy + 0.5, sw - 1, sw - 1);
    } else {
      ctx.strokeStyle = palette.ink;
      ctx.globalAlpha = 0.82;
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sw - 1);
    }
    ctx.restore();

    ctx.fillStyle = palette.soft;
    ctx.globalAlpha = 0.82;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(labels[i], curX + sw + swatchTextGap, baselineY);

    curX += Math.round(widths[i] + itemGap);
  }

  ctx.restore();
}

/** Build matching standalone vector SVG markup for the minimal centered swatch legend. */
function buildSvgLegendMarkup(
  items: readonly DayCellLegendItem[],
  opts: {
    centerX: number;
    baselineY: number;
    fontPx: number;
    palette: MultiplesExportPalette;
    defsId: string;
  },
): string {
  if (items.length === 0) return "";
  const { centerX, baselineY, fontPx, palette, defsId } = opts;
  const monoFont = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  const sw = Math.max(8, Math.round(fontPx * 0.85));
  const swatchTextGap = Math.max(5, Math.round(fontPx * 0.52));
  const itemGap = Math.max(14, Math.round(fontPx * 1.65));
  // Monospace glyph advance approximation (~0.62em + letter-spacing) for centered SVG layout
  const charAdv = fontPx * 0.62 + 1.0;

  const labels = items.map((it) => it.label.toUpperCase());
  const widths = labels.map((lbl) => sw + swatchTextGap + lbl.length * charAdv);
  const totalW = widths.reduce((a, b) => a + b, 0) + itemGap * Math.max(0, items.length - 1);
  let curX = centerX - totalW * 0.5;
  const swatchY = baselineY - fontPx * 0.36 - sw * 0.5;
  const shadeFill = palette.isLight ? "rgba(17, 17, 17, 0.16)" : "rgba(245, 245, 245, 0.22)";

  const out: string[] = [`<g class="bv-mult-export-legend">`];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const sx = curX.toFixed(2);
    const sy = swatchY.toFixed(2);
    if (item.swatch === "hatch") {
      const clipId = `${defsId}-leg-h-${i}`;
      const step = Math.max(2.6, sw * 0.29);
      const lines: string[] = [];
      for (let d = -sw; d <= sw * 2; d += step) {
        lines.push(`M${(curX + d).toFixed(2)} ${(swatchY + sw).toFixed(2)}L${(curX + d + sw).toFixed(2)} ${sy}`);
      }
      out.push(`<clipPath id="${clipId}"><rect x="${sx}" y="${sy}" width="${sw}" height="${sw}"/></clipPath>`);
      out.push(
        `<path d="${lines.join("")}" fill="none" stroke="${palette.hatchStroke}" stroke-opacity="0.84" stroke-width="${Math.max(1, sw * 0.1).toFixed(2)}" clip-path="url(#${clipId})"/>`,
      );
      out.push(
        `<rect x="${sx}" y="${sy}" width="${sw}" height="${sw}" fill="none" stroke="${palette.ink}" stroke-opacity="0.4" stroke-width="1"/>`,
      );
    } else if (item.swatch === "shade") {
      out.push(
        `<rect x="${sx}" y="${sy}" width="${sw}" height="${sw}" fill="${shadeFill}" stroke="${palette.ink}" stroke-opacity="0.82" stroke-width="1"/>`,
      );
    } else if (item.swatch === "solid") {
      out.push(`<rect x="${sx}" y="${sy}" width="${sw}" height="${sw}" fill="${palette.ink}" fill-opacity="0.85"/>`);
    } else {
      out.push(
        `<rect x="${sx}" y="${sy}" width="${sw}" height="${sw}" fill="none" stroke="${palette.ink}" stroke-opacity="0.82" stroke-width="1"/>`,
      );
    }
    out.push(
      `<text x="${(curX + sw + swatchTextGap).toFixed(2)}" y="${baselineY.toFixed(2)}" fill="${palette.soft}" fill-opacity="0.82" font-family="${monoFont}" font-size="${fontPx}" font-weight="500" letter-spacing="1.0">${escapeXml(labels[i])}</text>`,
    );
    curX += widths[i] + itemGap;
  }
  out.push(`</g>`);
  return out.join("");
}

/** Draw one complete static Poster frame onto Canvas 2D. */
export function drawExportSceneToCanvas(
  ctx: CanvasRenderingContext2D,
  scene: ExportScene,
  opts: {
    dataset: MultiplesDataset;
    renderer: DayCellRenderer;
    palette: MultiplesExportPalette;
    hatchPattern?: CanvasPattern | null;
  },
): void {
  const { dataset, renderer, palette } = opts;
  const scale = scene.width / 1280;
  const hatch = opts.hatchPattern ?? createDiagonalHatchPattern(ctx, palette, scene.cellSize);

  ctx.save();
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, scene.width, scene.height);

  // Grid wall shared 1px hairlines
  if (scene.layout === "grid" && scene.gridBounds) {
    const { x, y, width, height, cols, rows } = scene.gridBounds;
    ctx.save();
    ctx.strokeStyle = palette.gridLine;
    ctx.lineWidth = Math.max(1, Math.round(scale));
    ctx.beginPath();
    for (let c = 0; c <= cols; c++) {
      const lx = Math.round(x + c * scene.cellSize) + 0.5;
      ctx.moveTo(lx, y);
      ctx.lineTo(lx, y + height);
    }
    for (let r = 0; r <= rows; r++) {
      const ly = Math.round(y + r * scene.cellSize) + 0.5;
      ctx.moveTo(x, ly);
      ctx.lineTo(x + width, ly);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Calendar month labels, weekday initials, and empty-day corner numerals
  const monoFont = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  if (scene.layout === "calendar") {
    for (const mh of scene.monthHeaders) {
      ctx.save();
      ctx.fillStyle = palette.soft;
      ctx.globalAlpha = 0.72;
      const lblPx = Math.max(8, Math.round((scene.effectiveCols >= 4 ? 9 : 10.5) * scale));
      ctx.font = `500 ${lblPx}px ${monoFont}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(mh.label, mh.x + 1, mh.y);

      if (mh.showDow) {
        ctx.globalAlpha = 0.42;
        const dowPx = Math.max(7, Math.round((scene.effectiveCols >= 3 ? 7.5 : 8.5) * scale));
        ctx.font = `400 ${dowPx}px ${monoFont}`;
        ctx.textAlign = "center";
        for (let k = 0; k < 7; k++) {
          const dx = mh.x + k * (mh.cellSize + mh.cellGap) + mh.cellSize * 0.5;
          ctx.fillText(DOW_LABELS[k], dx, mh.dowY);
        }
      }

      for (const empty of mh.emptyDays) {
        if (!empty.showDayNum) continue;
        ctx.globalAlpha = 0.16;
        const numPx = Math.max(6.5, Math.round((scene.effectiveCols >= 2 ? 7 : 8) * scale));
        ctx.font = `400 ${numPx}px ${monoFont}`;
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText(String(empty.dayNum), empty.x + 3 * scale, empty.y + 2.5 * scale);
      }
      ctx.restore();
    }
  }

  // Daily cell glyphs
  for (const cell of scene.cells) {
    renderer.drawCanvasCell({
      ctx,
      x: cell.x,
      y: cell.y,
      size: cell.size,
      day: cell.day,
      dataset,
      scaleMode: "shared",
      palette,
      hatchPattern: hatch,
    });
    if (cell.showDayNum && cell.dayNum != null) {
      ctx.save();
      ctx.fillStyle = palette.ink;
      ctx.globalAlpha = 0.34;
      const numPx = Math.max(6.5, Math.round((scene.effectiveCols >= 2 ? 7 : 8) * scale));
      ctx.font = `400 ${numPx}px ${monoFont}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(String(cell.dayNum), cell.x + 3 * scale, cell.y + 2.5 * scale);
      ctx.restore();
    }
  }

  // Archival colophon footer
  ctx.save();
  const ruleY = scene.footerY - Math.round(16 * scale);
  ctx.strokeStyle = palette.gridLine;
  ctx.lineWidth = Math.max(1, Math.round(scale));
  ctx.beginPath();
  ctx.moveTo(scene.marginX, ruleY);
  ctx.lineTo(scene.width - scene.marginX, ruleY);
  ctx.stroke();

  const colPx = Math.max(9.5, Math.round(10.5 * scale));
  ctx.font = `500 ${colPx}px ${monoFont}`;
  ctx.fillStyle = palette.soft;
  ctx.globalAlpha = 0.78;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillText(scene.titleLeft, scene.marginX, scene.footerY);

  ctx.textAlign = "right";
  ctx.fillText(scene.metaRight, scene.width - scene.marginX, scene.footerY);

  if (renderer.legendItems?.length) {
    const leftEnd = scene.marginX + ctx.measureText(scene.titleLeft).width;
    const rightStart = scene.width - scene.marginX - ctx.measureText(scene.metaRight).width;
    const gap = rightStart - leftEnd;
    if (gap > 80 * scale) {
      const center = scene.width * 0.5;
      const availCentered = Math.min(center - leftEnd, rightStart - center) * 2 - 32 * scale;
      const useCenter = availCentered > 120 * scale ? center : (leftEnd + rightStart) * 0.5;
      drawCanvasLegend(ctx, renderer.legendItems, {
        centerX: useCenter,
        baselineY: scene.footerY,
        fontPx: colPx,
        palette,
        maxWidth: Math.max(0, gap - 32 * scale),
      });
    }
  }
  ctx.restore();

  ctx.restore();
}

/** Generate a lossless, standalone vector Poster SVG string. */
export function buildPosterSvgString(opts: {
  dataset: MultiplesDataset;
  renderer: DayCellRenderer;
  layout: MultiplesLayout;
  calCols: ExportCalendarCols;
  gridZoom?: ExportGridZoom;
  isLight: boolean;
  width?: number;
}): string {
  const palette = getMultiplesExportPalette(opts.isLight);
  const width = opts.width ?? 1600;
  const scene = computeExportScene({
    dataset: opts.dataset,
    renderer: opts.renderer,
    layout: opts.layout,
    calCols: opts.calCols,
    gridZoom: opts.gridZoom,
    width,
  });
  const scale = scene.width / 1280;
  const defsId = "bvm-exp";
  const defsMarkup = opts.renderer.renderSvgExportDefs?.(defsId, palette) ?? "";
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${scene.width}" height="${scene.height}" viewBox="0 0 ${scene.width} ${scene.height}">`,
  );
  if (defsMarkup) parts.push(`<defs>${defsMarkup}</defs>`);
  parts.push(`<rect width="${scene.width}" height="${scene.height}" fill="${palette.paper}"/>`);

  // Grid hairlines
  if (scene.layout === "grid" && scene.gridBounds) {
    const { x, y, width: gw, height: gh, cols, rows } = scene.gridBounds;
    const sw = Math.max(1, Math.round(scale));
    const lines: string[] = [];
    for (let c = 0; c <= cols; c++) {
      const lx = (x + c * scene.cellSize).toFixed(2);
      lines.push(`M${lx} ${y.toFixed(2)}V${(y + gh).toFixed(2)}`);
    }
    for (let r = 0; r <= rows; r++) {
      const ly = (y + r * scene.cellSize).toFixed(2);
      lines.push(`M${x.toFixed(2)} ${ly}H${(x + gw).toFixed(2)}`);
    }
    parts.push(`<path d="${lines.join("")}" fill="none" stroke="${palette.gridLine}" stroke-width="${sw}"/>`);
  }

  // Calendar labels
  const monoFont = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  if (scene.layout === "calendar") {
    for (const mh of scene.monthHeaders) {
      const lblPx = Math.max(8, Math.round((scene.effectiveCols >= 4 ? 9 : 10.5) * scale));
      parts.push(
        `<text x="${(mh.x + 1).toFixed(2)}" y="${mh.y.toFixed(2)}" fill="${palette.soft}" fill-opacity="0.72" font-family="${monoFont}" font-size="${lblPx}" font-weight="500" letter-spacing="1.4">${escapeXml(mh.label)}</text>`,
      );
      if (mh.showDow) {
        const dowPx = Math.max(7, Math.round((scene.effectiveCols >= 3 ? 7.5 : 8.5) * scale));
        for (let k = 0; k < 7; k++) {
          const dx = (mh.x + k * (mh.cellSize + mh.cellGap) + mh.cellSize * 0.5).toFixed(2);
          parts.push(
            `<text x="${dx}" y="${mh.dowY.toFixed(2)}" text-anchor="middle" fill="${palette.soft}" fill-opacity="0.42" font-family="${monoFont}" font-size="${dowPx}">${DOW_LABELS[k]}</text>`,
          );
        }
      }
      for (const empty of mh.emptyDays) {
        if (!empty.showDayNum) continue;
        const numPx = Math.max(6.5, Math.round((scene.effectiveCols >= 2 ? 7 : 8) * scale));
        parts.push(
          `<text x="${(empty.x + 3 * scale).toFixed(2)}" y="${(empty.y + (numPx + 2.5 * scale)).toFixed(2)}" fill="${palette.ink}" fill-opacity="0.16" font-family="${monoFont}" font-size="${numPx}">${empty.dayNum}</text>`,
        );
      }
    }
  }

  // Daily cells
  for (const cell of scene.cells) {
    parts.push(
      opts.renderer.renderSvgExportCell({
        x: cell.x,
        y: cell.y,
        size: cell.size,
        day: cell.day,
        dataset: opts.dataset,
        scaleMode: "shared",
        defsId,
        palette,
      }),
    );
    if (cell.showDayNum && cell.dayNum != null) {
      const numPx = Math.max(6.5, Math.round((scene.effectiveCols >= 2 ? 7 : 8) * scale));
      parts.push(
        `<text x="${(cell.x + 3 * scale).toFixed(2)}" y="${(cell.y + (numPx + 2.5 * scale)).toFixed(2)}" fill="${palette.ink}" fill-opacity="0.34" font-family="${monoFont}" font-size="${numPx}">${cell.dayNum}</text>`,
      );
    }
  }

  // Colophon footer
  const ruleY = (scene.footerY - Math.round(16 * scale)).toFixed(2);
  const colPx = Math.max(9.5, Math.round(10.5 * scale));
  parts.push(
    `<line x1="${scene.marginX}" y1="${ruleY}" x2="${scene.width - scene.marginX}" y2="${ruleY}" stroke="${palette.gridLine}" stroke-width="${Math.max(1, Math.round(scale))}"/>`,
  );
  parts.push(
    `<text x="${scene.marginX}" y="${scene.footerY}" fill="${palette.soft}" fill-opacity="0.78" font-family="${monoFont}" font-size="${colPx}" font-weight="500" letter-spacing="1.2">${escapeXml(scene.titleLeft)}</text>`,
  );
  if (opts.renderer.legendItems?.length) {
    parts.push(
      buildSvgLegendMarkup(opts.renderer.legendItems, {
        centerX: scene.width * 0.5,
        baselineY: scene.footerY,
        fontPx: colPx,
        palette,
        defsId,
      }),
    );
  }
  parts.push(
    `<text x="${scene.width - scene.marginX}" y="${scene.footerY}" text-anchor="end" fill="${palette.soft}" fill-opacity="0.78" font-family="${monoFont}" font-size="${colPx}" font-weight="500" letter-spacing="1.0">${escapeXml(scene.metaRight)}</text>`,
  );

  parts.push("</svg>");
  return parts.join("\n");
}

/** Render a high-resolution (2400px wide) print-ready Poster PNG Blob. */
export async function renderPosterPngBlob(opts: {
  dataset: MultiplesDataset;
  renderer: DayCellRenderer;
  layout: MultiplesLayout;
  calCols: ExportCalendarCols;
  gridZoom?: ExportGridZoom;
  isLight: boolean;
  width?: number;
}): Promise<Blob> {
  const palette = getMultiplesExportPalette(opts.isLight);
  const scene = computeExportScene({
    dataset: opts.dataset,
    renderer: opts.renderer,
    layout: opts.layout,
    calCols: opts.calCols,
    gridZoom: opts.gridZoom,
    width: opts.width ?? 2400,
  });

  const canvas = document.createElement("canvas");
  canvas.width = scene.width;
  canvas.height = scene.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable for PNG export");

  drawExportSceneToCanvas(ctx, scene, {
    dataset: opts.dataset,
    renderer: opts.renderer,
    palette,
  });

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to encode PNG poster"));
    }, "image/png");
  });
}

// ---------------------------------------------------------------------------
// 1:1 Square Flipbook / Split-Flap Reel (960x960 @ 60fps + synthesized audio)
// ---------------------------------------------------------------------------

export type FlipbookAudioCue = {
  timeMs: number;
  index: number;
  intensity: number;
  durationMs: number;
};

/**
 * Build the complete deterministic cue sheet (4 intro stamp beats + every day card)
 * so the entire Flipbook soundtrack can be pre-rendered sample-accurately in one offline pass
 * with zero dropped beats or skipped cards during H.264 recording.
 */
export function buildFlipbookAudioCues(
  days: readonly MultiplesDay[],
  schedule: FlipSchedule,
): FlipbookAudioCue[] {
  const cues: FlipbookAudioCue[] = [];
  const peakDayTotal = Math.max(1, ...days.map((d) => d.totalCount));

  for (let b = 0; b < FLIPBOOK_INTRO_BEATS_MS.length; b++) {
    cues.push({
      timeMs: FLIPBOOK_INTRO_BEATS_MS[b],
      index: b,
      intensity: 0.45 + b * 0.12,
      durationMs: 320,
    });
  }

  for (let i = 0; i < days.length; i++) {
    cues.push({
      timeMs: FLIPBOOK_INTRO_MS + (schedule.startTimesMs[i] ?? 0),
      index: i + FLIPBOOK_INTRO_BEATS_MS.length,
      intensity: days[i].totalCount / peakDayTotal,
      durationMs: schedule.durationsMs[i] ?? FLIPBOOK_MIN_CARD_MS,
    });
  }

  return cues;
}

type SplitFlapAudioEngine = {
  stream: MediaStream;
  sampleRate: number;
  ready: () => Promise<void>;
  /** Start playing a pre-rendered soundtrack buffer; returns the AudioContext start time (s). */
  startSoundtrack: (buffer: AudioBuffer) => number;
  /** Read current reel elapsed time (ms) directly from the AudioContext sample clock, or null if paused. */
  getSoundtrackElapsedMs: (startAtSec: number) => number | null;
  /** Live fallback trigger when OfflineAudioContext is unavailable. */
  triggerFlap: (opts: { index: number; intensity: number; durationMs: number }) => void;
  close: () => void;
};

/** Build a deterministic 65ms noise buffer for the soft muffled seal / cushion contact layer. */
function createSeededNoiseBuffer(ctx: BaseAudioContext, sampleRate: number): AudioBuffer {
  const noiseLen = Math.max(512, Math.round(sampleRate * 0.065));
  const noiseBuf = ctx.createBuffer(1, noiseLen, sampleRate);
  const data = noiseBuf.getChannelData(0);
  let seed = 0x51a7f1a9;
  for (let i = 0; i < noiseLen; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return noiseBuf;
}

/** Synthesize one quiet, warm, rounded heavy damped thump (car-door seal feel) at `whenSec`. */
function scheduleDampedThump(
  ctx: BaseAudioContext,
  master: AudioNode,
  noiseBuf: AudioBuffer,
  whenSec: number,
  opts: { index: number; intensity: number; durationMs: number },
): void {
  const { index, intensity, durationMs } = opts;
  const jitter = (((index * 7919) % 100) / 100 - 0.5) * 0.08;
  const fastFactor = Math.max(0, Math.min(1, (180 - durationMs) / 90));
  const bodyDecay = 0.062 - fastFactor * 0.01; // 52..62ms rounded heavy decay
  const sealDecay = 0.036 - fastFactor * 0.006; // 30..36ms muted cushion contact
  const clampedIntensity = Math.max(0.15, Math.min(1, intensity));

  // Layer 1: Deep rounded damped thump (pure sine pitch drop — heavy car-door body)
  const osc = ctx.createOscillator();
  osc.type = "sine";
  const fStart = (116 + clampedIntensity * 18) * (1 + jitter);
  const fEnd = 42 * (1 + jitter * 0.4);
  osc.frequency.setValueAtTime(fStart, whenSec);
  osc.frequency.exponentialRampToValueAtTime(fEnd, whenSec + bodyDecay * 0.85);

  const bodyGain = ctx.createGain();
  const bodyPeak = (0.38 + clampedIntensity * 0.1) * (1 - fastFactor * 0.1);
  bodyGain.gain.setValueAtTime(0.0001, whenSec);
  bodyGain.gain.linearRampToValueAtTime(bodyPeak, whenSec + 0.0038);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, whenSec + bodyDecay);

  osc.connect(bodyGain);
  bodyGain.connect(master);
  osc.start(whenSec);
  osc.stop(whenSec + bodyDecay + 0.008);

  // Layer 2: Soft muffled seal / felt contact (low-passed warm air puff, zero harsh click)
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = noiseBuf;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime((620 + clampedIntensity * 140) * (1 + jitter), whenSec);
  lp.Q.setValueAtTime(0.85, whenSec);

  const sealGain = ctx.createGain();
  const sealPeak = (0.14 + clampedIntensity * 0.05) * (1 - fastFactor * 0.12);
  sealGain.gain.setValueAtTime(0.0001, whenSec);
  sealGain.gain.linearRampToValueAtTime(sealPeak, whenSec + 0.0032);
  sealGain.gain.exponentialRampToValueAtTime(0.0001, whenSec + sealDecay);

  noiseSrc.connect(lp);
  lp.connect(sealGain);
  sealGain.connect(master);
  noiseSrc.start(whenSec);
  noiseSrc.stop(whenSec + sealDecay + 0.008);
}

/**
 * Pre-render the entire Flipbook soundtrack into one continuous, sample-accurate stereo PCM
 * AudioBuffer via OfflineAudioContext. Eliminates live node allocation, GC jitter, and dropped
 * audio transients when MediaRecorder encodes H.264 + AAC in real time.
 */
async function renderSoundtrackOffline(
  cues: readonly FlipbookAudioCue[],
  totalReelMs: number,
  sampleRate: number,
): Promise<AudioBuffer | null> {
  if (typeof window === "undefined") return null;
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (typeof OfflineCtx !== "function") return null;

  try {
    const totalSec = (totalReelMs + 350) / 1000;
    const frameCount = Math.max(1, Math.ceil(totalSec * sampleRate));
    const offline = new OfflineCtx(2, frameCount, sampleRate);

    const masterFilter = offline.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.frequency.value = 1050;
    masterFilter.Q.value = 0.65;

    const master = offline.createGain();
    master.gain.value = 0.34;
    master.connect(masterFilter);
    masterFilter.connect(offline.destination);

    const noiseBuf = createSeededNoiseBuffer(offline, sampleRate);
    for (const cue of cues) {
      // Shift each cue forward by FLIPBOOK_AUDIO_SYNC_LOOKAHEAD_SEC so audio hits right as
      // the painted canvas frame commits through captureStream into the MP4 muxer.
      const whenSec = Math.max(0.002, cue.timeMs / 1000 + FLIPBOOK_AUDIO_SYNC_LOOKAHEAD_SEC);
      scheduleDampedThump(offline, master, noiseBuf, whenSec, cue);
    }

    const maybePromise = offline.startRendering();
    if (maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === "function") {
      return await maybePromise;
    }
    return await new Promise<AudioBuffer>((resolve, reject) => {
      offline.oncomplete = (ev) => resolve(ev.renderedBuffer);
      setTimeout(() => reject(new Error("Offline audio render timed out")), 4000);
    });
  } catch {
    return null;
  }
}

/**
 * Pure Web Audio engine routing either a pre-rendered sample-accurate stereo AudioBuffer
 * (preferred) or live damped thumps (fallback) into a MediaStream for MP4 muxing.
 */
function createSplitFlapAudioEngine(): SplitFlapAudioEngine | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (typeof AudioCtx !== "function") return null;

  try {
    const ctx = new AudioCtx();
    if (typeof ctx.createMediaStreamDestination !== "function") {
      void ctx.close().catch(() => {});
      return null;
    }

    const dest = ctx.createMediaStreamDestination();
    const sampleRate = ctx.sampleRate || 48000;

    // Warm master low-pass shelf + quieter output level (used by live fallback + keepalive)
    const masterFilter = ctx.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.frequency.value = 1050;
    masterFilter.Q.value = 0.65;

    const master = ctx.createGain();
    master.gain.value = 0.34;
    master.connect(masterFilter);
    masterFilter.connect(dest);

    // Subtle silent keepalive so WKWebView/Safari AAC encoders always receive steady audio frames
    const keepOsc = ctx.createOscillator();
    const keepGain = ctx.createGain();
    keepOsc.frequency.value = 40;
    keepGain.gain.value = 0.00001;
    keepOsc.connect(keepGain);
    keepGain.connect(master);
    keepOsc.start();

    const noiseBuf = createSeededNoiseBuffer(ctx, sampleRate);
    let lastScheduledAt = 0;
    let soundtrackSrc: AudioBufferSourceNode | null = null;

    const ready = async () => {
      if (ctx.state === "suspended") {
        await Promise.race([
          ctx.resume().catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 100)),
        ]);
      }
      // Wait for at least one audio render quantum so ctx.currentTime is actively advancing
      // before MediaRecorder attaches to dest.stream.
      if (ctx.currentTime <= 0) {
        const deadline = performance.now() + 120;
        while (ctx.currentTime <= 0 && performance.now() < deadline) {
          await new Promise<void>((resolve) => setTimeout(resolve, 10));
        }
      }
    };

    const startSoundtrack = (buffer: AudioBuffer): number => {
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      // Pre-rendered buffer already went through master gain + lowpass; connect straight to dest.
      const startAt = ctx.currentTime + 0.024;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(dest);
      src.start(startAt);
      soundtrackSrc = src;
      return startAt;
    };

    const getSoundtrackElapsedMs = (startAtSec: number): number | null => {
      if (ctx.state !== "running") return null;
      return Math.max(0, (ctx.currentTime - startAtSec) * 1000);
    };

    const triggerFlap = ({ index, intensity, durationMs }: { index: number; intensity: number; durationMs: number }) => {
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      // Lookahead calibrated to canvas.captureStream frame-commit latency + monotonic guard
      const when = Math.max(ctx.currentTime + FLIPBOOK_AUDIO_SYNC_LOOKAHEAD_SEC, lastScheduledAt + 0.068);
      lastScheduledAt = when;
      scheduleDampedThump(ctx, master, noiseBuf, when, { index, intensity, durationMs });
    };

    const close = () => {
      try {
        soundtrackSrc?.stop();
      } catch {
        // ignore
      }
      try {
        keepOsc.stop();
      } catch {
        // ignore
      }
      void ctx.close().catch(() => {});
    };

    return {
      stream: dest.stream,
      sampleRate,
      ready,
      startSoundtrack,
      getSoundtrackElapsedMs,
      triggerFlap,
      close,
    };
  } catch {
    return null;
  }
}

/** Fit a single line of text within `maxWidth` by stepping font size down cleanly if needed. */
function fitCanvasFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: string,
  family: string,
  targetPx: number,
  maxWidth: number,
): number {
  let px = targetPx;
  ctx.font = `${weight} ${px}px ${family}`;
  const measured = ctx.measureText(text).width;
  if (measured > maxWidth && measured > 0) {
    px = Math.max(14, Math.floor((px * maxWidth) / measured));
  }
  return px;
}

/**
 * Resolve the active phase of the brutalist intro sequence for `elapsedMs`:
 *   -1: bare ruled paper lead-in (before Beat 1)
 *    0..3: Beat 1..4 stamped in
 *    4: bare ruled paper shutter cut right before Card 01
 */
export function resolveFlipbookIntroPhase(elapsedMs: number): -1 | 0 | 1 | 2 | 3 | 4 {
  if (elapsedMs >= FLIPBOOK_INTRO_SHUTTER_MS) return 4;
  for (let b = FLIPBOOK_INTRO_BEATS_MS.length - 1; b >= 0; b--) {
    if (elapsedMs >= FLIPBOOK_INTRO_BEATS_MS[b]) return b as 0 | 1 | 2 | 3;
  }
  return -1;
}

/**
 * Paint one frame of the brutalist Swiss typographic intro (960x960) before Day 1 of the Flipbook.
 * Starts on bare ruled paper (0..220ms lead-in), then stamps four monochrome bands divided by 1px rules:
 *   Beat 1 (220ms):  BUZZ VIZZ
 *   Beat 2 (540ms):  SMALL MULTIPLES
 *   Beat 3 (860ms):  STYLE · <RENDERER> (e.g. CORONAGRAPH)
 *   Beat 4 (1180ms): RANGE · <DATE SPAN> + <N DAYS> + bottom colophon
 *   Shutter (2120-2210ms): bare ruled paper cut straight into Card 01.
 */
export function drawFlipbookIntroFrame(
  ctx: CanvasRenderingContext2D,
  opts: {
    size: number;
    elapsedMs: number;
    dataset: MultiplesDataset;
    renderer: DayCellRenderer;
    palette: MultiplesExportPalette;
  },
): void {
  const { size, elapsedMs, dataset, renderer, palette } = opts;
  const pad = Math.round(size * 0.056); // ~54px at 960
  const contentW = size - pad * 2;
  const grotesk = '"Helvetica Neue", -apple-system, BlinkMacSystemFont, "Inter", "Arial", sans-serif';
  const mono = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

  ctx.save();
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, size, size);

  const topY = pad;
  const bottomY = size - pad;
  const drawRule = (y: number, alpha = 1) => {
    const ry = Math.round(y) + 0.5;
    ctx.save();
    ctx.strokeStyle = palette.ink;
    ctx.globalAlpha = 0.22 * alpha;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, ry);
    ctx.lineTo(size - pad, ry);
    ctx.stroke();
    ctx.restore();
  };

  // Outer structural frame rules (always present, including during the 90ms shutter beat)
  drawRule(topY);
  drawRule(bottomY);

  // Brief bare-paper mechanical shutter cut right before Card 01
  if (elapsedMs >= FLIPBOOK_INTRO_SHUTTER_MS) {
    ctx.restore();
    return;
  }

  // Band boundaries inside [pad .. size - pad]
  const r1 = Math.round(topY + (bottomY - topY) * 0.255); // ~271
  const r2 = Math.round(topY + (bottomY - topY) * 0.51); // ~488
  const r3 = Math.round(topY + (bottomY - topY) * 0.75); // ~693
  const r4 = Math.round(bottomY - Math.round(size * 0.055)); // ~853

  const microPx = Math.round(size * 0.0125); // 12px

  // Beat 1: BUZZ VIZZ
  if (elapsedMs >= FLIPBOOK_INTRO_BEATS_MS[0]) {
    drawRule(r1);
    ctx.save();
    ctx.fillStyle = palette.soft;
    ctx.globalAlpha = 0.65;
    ctx.font = `500 ${microPx}px ${mono}`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText("01", pad, topY + 12);
    ctx.textAlign = "right";
    ctx.fillText("ARCHIVE", size - pad, topY + 12);

    const text = "BUZZ VIZZ";
    const px = fitCanvasFontSize(ctx, text, "700", grotesk, Math.round(size * 0.128), contentW);
    ctx.fillStyle = palette.ink;
    ctx.globalAlpha = 1;
    ctx.font = `700 ${px}px ${grotesk}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(text, pad - 4, r1 - 22);
    ctx.restore();
  }

  // Beat 2: SMALL MULTIPLES
  if (elapsedMs >= FLIPBOOK_INTRO_BEATS_MS[1]) {
    drawRule(r2);
    ctx.save();
    ctx.fillStyle = palette.soft;
    ctx.globalAlpha = 0.65;
    ctx.font = `500 ${microPx}px ${mono}`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText("02", pad, r1 + 12);
    ctx.textAlign = "right";
    ctx.fillText("SERIES", size - pad, r1 + 12);

    const text = "SMALL MULTIPLES";
    const px = fitCanvasFontSize(ctx, text, "700", grotesk, Math.round(size * 0.094), contentW);
    ctx.fillStyle = palette.ink;
    ctx.globalAlpha = 1;
    ctx.font = `700 ${px}px ${grotesk}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(text, pad - 3, r2 - 24);
    ctx.restore();
  }

  // Beat 3: STYLE (e.g. CORONAGRAPH)
  if (elapsedMs >= FLIPBOOK_INTRO_BEATS_MS[2]) {
    drawRule(r3);
    ctx.save();
    ctx.fillStyle = palette.soft;
    ctx.globalAlpha = 0.65;
    ctx.font = `500 ${microPx}px ${mono}`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText("03  /  STYLE", pad, r2 + 12);
    ctx.textAlign = "right";
    const spec = renderer.id === "coronagraph" ? "24H POLAR" : renderer.subtitle.toUpperCase().slice(0, 22);
    ctx.fillText(spec, size - pad, r2 + 12);

    const styleTitle = renderer.title.toUpperCase();
    const px = fitCanvasFontSize(ctx, styleTitle, "700", grotesk, Math.round(size * 0.094), contentW);
    ctx.fillStyle = palette.ink;
    ctx.globalAlpha = 1;
    ctx.font = `700 ${px}px ${grotesk}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(styleTitle, pad - 3, r3 - 24);
    ctx.restore();
  }

  // Beat 4: DATE RANGE + DAY COUNT + COLOPHON
  if (elapsedMs >= FLIPBOOK_INTRO_BEATS_MS[3]) {
    drawRule(r4);
    ctx.save();
    ctx.fillStyle = palette.soft;
    ctx.globalAlpha = 0.65;
    ctx.font = `500 ${microPx}px ${mono}`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText("04  /  RANGE", pad, r3 + 12);
    ctx.textAlign = "right";
    ctx.fillText(`${dataset.days.length} ${dataset.days.length === 1 ? "DAY" : "DAYS"}`, size - pad, r3 + 12);

    const spanRaw = buildDateSpanLabel(dataset).toUpperCase().replace(" – ", " — ");
    const spanPx = fitCanvasFontSize(ctx, spanRaw, "600", mono, Math.round(size * 0.044), contentW);
    ctx.fillStyle = palette.ink;
    ctx.globalAlpha = 0.96;
    ctx.font = `600 ${spanPx}px ${mono}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(spanRaw, pad, r4 - 26);

    // Bottom brutalist colophon strip
    const footY = Math.round((r4 + bottomY) * 0.5) + Math.round(microPx * 0.35);
    ctx.fillStyle = palette.soft;
    ctx.globalAlpha = 0.72;
    ctx.font = `500 ${microPx}px ${mono}`;
    ctx.textAlign = "left";
    ctx.fillText("SHARED SCALE  ·  DAILY", pad, footY);
    if (renderer.legendItems?.length) {
      drawCanvasLegend(ctx, renderer.legendItems, {
        centerX: size * 0.5,
        baselineY: footY,
        fontPx: microPx,
        palette,
        maxWidth: contentW * 0.44,
      });
    }
    ctx.textAlign = "right";
    ctx.fillText(`${dataset.totalMessages.toLocaleString()} MESSAGES`, size - pad, footY);
    ctx.restore();
  }

  ctx.restore();
}

/** Paint one crisp 960x960 1:1 Flipbook card frame onto Canvas 2D. */
export function drawFlipbookFrame(
  ctx: CanvasRenderingContext2D,
  opts: {
    size: number;
    dayIndex: number;
    dataset: MultiplesDataset;
    renderer: DayCellRenderer;
    palette: MultiplesExportPalette;
    hatchPattern: CanvasPattern | null;
    /** Optional elapsed ms since active card clicked in (reserved for future cadence hooks). */
    sinceFlipMs?: number;
  },
): void {
  const { size, dayIndex, dataset, renderer, palette, hatchPattern } = opts;
  const day = dataset.days[dayIndex];
  if (!day) return;

  const pad = Math.round(size * 0.056); // ~54px at 960
  const monoFont = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

  ctx.save();
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, size, size);

  // Top header row: renderer label (left) + minimal swatch legend (center) + tabular card index (right)
  const topY = Math.round(pad * 1.12);
  const headPx = Math.round(size * 0.0135);
  ctx.font = `500 ${headPx}px ${monoFont}`;
  ctx.fillStyle = palette.soft;
  ctx.globalAlpha = 0.72;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillText(renderer.title.toUpperCase(), pad, topY);

  if (renderer.legendItems?.length) {
    drawCanvasLegend(ctx, renderer.legendItems, {
      centerX: size * 0.5,
      baselineY: topY,
      fontPx: headPx,
      palette,
      maxWidth: (size - pad * 2) * 0.5,
    });
  }

  const countWidth = String(dataset.days.length).length;
  const counterText = `${String(dayIndex + 1).padStart(countWidth, "0")} / ${dataset.days.length}`;
  ctx.textAlign = "right";
  ctx.fillText(counterText, size - pad, topY);

  // Crisp pixel-aligned top hairline
  const topRuleY = Math.round(topY + size * 0.017) + 0.5;
  ctx.strokeStyle = palette.gridLine;
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, topRuleY);
  ctx.lineTo(size - pad, topRuleY);
  ctx.stroke();

  // Centered hero square Small Multiple
  const heroSize = Math.round(size * 0.69);
  const heroX = Math.round((size - heroSize) * 0.5);
  const heroY = Math.round((size - heroSize) * 0.5) - Math.round(size * 0.008);

  renderer.drawCanvasCell({
    ctx,
    x: heroX,
    y: heroY,
    size: heroSize,
    day,
    dataset,
    scaleMode: "shared",
    palette,
    hatchPattern,
    detail: true,
  });

  // Bottom metadata row: crisp weekday + date (left) and message count (right)
  const barY = Math.round(size - pad * 0.85) + 0.5;
  const metaY = Math.round(barY - size * 0.028);

  ctx.fillStyle = palette.ink;
  ctx.globalAlpha = 0.92;
  ctx.font = `500 ${Math.round(size * 0.017)}px ${monoFont}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(formatFlipbookDate(day.start), pad, metaY);

  ctx.fillStyle = palette.soft;
  ctx.globalAlpha = 0.8;
  ctx.font = `500 ${Math.round(size * 0.0145)}px ${monoFont}`;
  ctx.textAlign = "right";
  ctx.fillText(`${day.totalCount.toLocaleString()} MESSAGES`, size - pad, metaY);

  // Bottom split-flap progress rule + per-day index ticks
  const trackW = size - pad * 2;
  const totalDays = dataset.days.length;
  const frac = totalDays <= 1 ? 1 : dayIndex / (totalDays - 1);

  ctx.save();
  ctx.strokeStyle = palette.gridLine;
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, barY);
  ctx.lineTo(pad + trackW, barY);
  ctx.stroke();

  // Active sweep fill along bottom hairline
  ctx.strokeStyle = palette.ink;
  ctx.globalAlpha = 0.78;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pad, barY);
  ctx.lineTo(pad + trackW * frac, barY);
  ctx.stroke();

  // Crisp subtle day ticks (when count <= 95 so they stay legible)
  if (totalDays > 1 && totalDays <= 95) {
    ctx.beginPath();
    for (let i = 0; i < totalDays; i++) {
      const tx = pad + (i / (totalDays - 1)) * trackW;
      const tickH = i === dayIndex ? 6 : 2.5;
      ctx.moveTo(tx, barY - tickH);
      ctx.lineTo(tx, barY + tickH);
    }
    ctx.strokeStyle = palette.ink;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Active day marker tick
  const curX = pad + frac * trackW;
  ctx.strokeStyle = palette.ink;
  ctx.globalAlpha = 0.95;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(curX, barY - 6);
  ctx.lineTo(curX, barY + 6);
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

/**
 * Record an automated 1:1 square (960x960 @ 60fps) Flipbook MP4 (or WebM fallback)
 * flashing through every day with slow -> fast -> slow split-flap pacing and
 * synthesized mechanical card-click sound baked into the audio track.
 */
export async function recordMultiplesFlipbookReel(opts: {
  dataset: MultiplesDataset;
  renderer: DayCellRenderer;
  layout: MultiplesLayout;
  calCols: ExportCalendarCols;
  gridZoom?: ExportGridZoom;
  isLight: boolean;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}): Promise<{ blob: Blob; ext: "mp4" | "webm"; formatLabel: "MP4" | "WebM"; filename: string; hasAudio: boolean }> {
  if (!isRecordingSupported()) {
    throw new Error("Video recording is not supported in this runtime");
  }
  const days = opts.dataset.days;
  if (days.length === 0) {
    throw new Error("No days available to record");
  }

  const palette = getMultiplesExportPalette(opts.isLight);
  const schedule = computeFlipSchedule(days.length);
  const totalReelMs = FLIPBOOK_INTRO_MS + schedule.totalDurationMs;
  const peakDayTotal = Math.max(1, ...days.map((d) => d.totalCount));

  const audioEngine = createSplitFlapAudioEngine();
  if (audioEngine) {
    await audioEngine.ready();
  }
  const preRenderedSoundtrack =
    audioEngine != null
      ? await renderSoundtrackOffline(buildFlipbookAudioCues(days, schedule), totalReelMs, audioEngine.sampleRate)
      : null;

  if (opts.signal?.aborted) {
    audioEngine?.close();
    throw new Error("Reel recording canceled");
  }

  const hasAudio = audioEngine != null && audioEngine.stream.getAudioTracks().length > 0;
  const mime = pickTwitterMimeType(hasAudio) ?? pickTwitterMimeType(false);
  if (!mime) {
    audioEngine?.close();
    throw new Error("No supported video encoder found");
  }

  const canvas = document.createElement("canvas");
  canvas.width = FLIPBOOK_SIZE;
  canvas.height = FLIPBOOK_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    audioEngine?.close();
    throw new Error("Canvas 2D context unavailable for flipbook export");
  }

  const heroSize = Math.round(FLIPBOOK_SIZE * 0.69);
  const hatch = createDiagonalHatchPattern(ctx, palette, heroSize, true);

  // Paint bare ruled paper lead-in before starting MediaRecorder so H.264 + AAC pipelines
  // lock into sync before Beat 1 ("BUZZ VIZZ") visually stamps in with its first thump.
  drawFlipbookIntroFrame(ctx, {
    size: FLIPBOOK_SIZE,
    elapsedMs: 0,
    dataset: opts.dataset,
    renderer: opts.renderer,
    palette,
  });

  const videoStream = canvas.captureStream(FLIPBOOK_EXPORT_FPS);
  const primaryVideoTrack = videoStream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined;
  const nudgeVideoFrame = () => {
    try {
      primaryVideoTrack?.requestFrame?.();
    } catch {
      // ignore runtimes where requestFrame is unavailable or restricted
    }
  };
  let lastKeepaliveMs = -FLIPBOOK_KEEPALIVE_MS;
  const touchCanvasKeepalive = (elapsedMs: number, force = false) => {
    if (!force && elapsedMs - lastKeepaliveMs < FLIPBOOK_KEEPALIVE_MS) return;
    lastKeepaliveMs = elapsedMs;
    // 1x1 corner paper touch keeps WebKit's captureStream clocked during static holds
    // without saturating the H.264 encoder with 60fps full-frame GPU readbacks.
    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, 1, 1);
  };

  const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
  if (hasAudio && audioEngine) {
    tracks.push(...audioEngine.stream.getAudioTracks());
  }
  const combinedStream = new MediaStream(tracks);

  const recOpts: MediaRecorderOptions = { videoBitsPerSecond: FLIPBOOK_VIDEO_BPS };
  if (hasAudio) recOpts.audioBitsPerSecond = EXPORT_AUDIO_BPS;
  if (mime.mimeType) recOpts.mimeType = mime.mimeType;

  const recorder = new MediaRecorder(combinedStream, recOpts);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  return new Promise((resolve, reject) => {
    let rafId = 0;
    let startFallbackTimer = 0;
    let settled = false;
    let loopStarted = false;
    let startTs = -1;
    let soundtrackStartSec: number | null = null;
    let lastIntroBeat = -1;
    let lastTriggeredIdx = -1;
    let lastVisualKey = "intro:-1";

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (startFallbackTimer) {
        clearTimeout(startFallbackTimer);
        startFallbackTimer = 0;
      }
      for (const track of videoStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      audioEngine?.close();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {
        // ignore
      }
      reject(new Error("Reel recording canceled"));
    };

    if (opts.signal?.aborted) {
      onAbort();
      return;
    }
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    recorder.onerror = () => {
      if (settled) return;
      settled = true;
      opts.signal?.removeEventListener("abort", onAbort);
      cleanup();
      reject(new Error("Video encoder error"));
    };

    recorder.onstop = () => {
      if (settled) return;
      settled = true;
      opts.signal?.removeEventListener("abort", onAbort);
      cleanup();
      const blob = new Blob(chunks, {
        type: mime.mimeType || (mime.ext === "mp4" ? "video/mp4" : "video/webm"),
      });
      resolve({
        blob,
        ext: mime.ext,
        formatLabel: mime.formatLabel,
        hasAudio,
        filename: buildMultiplesExportFilename({
          rendererId: opts.renderer.id,
          dataset: opts.dataset,
          layout: opts.layout,
          calCols: opts.calCols,
          gridZoom: opts.gridZoom ?? 2,
          isLight: opts.isLight,
          kind: "flipbook",
          ext: mime.ext,
        }),
      });
    };

    const step = (now: number) => {
      if (settled) return;
      // Anchor wall-clock fallback to the first rAF callback after MediaRecorder starts.
      if (startTs < 0) startTs = now;
      // When a pre-rendered soundtrack is playing, lock the video timeline directly to the
      // AudioContext hardware sample clock so audio and video cannot drift or drop beats.
      const audioElapsed =
        soundtrackStartSec != null && audioEngine ? audioEngine.getSoundtrackElapsedMs(soundtrackStartSec) : null;
      const elapsed = audioElapsed ?? Math.max(0, now - startTs - (soundtrackStartSec != null ? 24 : 0));
      const frac = Math.min(1, elapsed / Math.max(1, totalReelMs));
      opts.onProgress?.(frac);

      if (elapsed < FLIPBOOK_INTRO_MS) {
        const phase = resolveFlipbookIntroPhase(elapsed);
        const visualKey = `intro:${phase}`;
        if (visualKey !== lastVisualKey) {
          // Paint the newly stamped intro band FIRST, then trigger live fallback audio if needed
          drawFlipbookIntroFrame(ctx, {
            size: FLIPBOOK_SIZE,
            elapsedMs: elapsed,
            dataset: opts.dataset,
            renderer: opts.renderer,
            palette,
          });
          nudgeVideoFrame();
          lastVisualKey = visualKey;
          lastKeepaliveMs = elapsed;
        } else {
          touchCanvasKeepalive(elapsed);
        }

        if (soundtrackStartSec == null && phase >= 0 && phase <= 3 && phase > lastIntroBeat) {
          audioEngine?.triggerFlap({
            index: phase,
            intensity: 0.45 + phase * 0.12,
            durationMs: 320,
          });
          lastIntroBeat = phase;
        }
        rafId = requestAnimationFrame(step);
        return;
      }

      const flipElapsed = elapsed - FLIPBOOK_INTRO_MS;

      // Find active day index for current flipbook elapsed time
      let idx = days.length - 1;
      for (let i = 0; i < schedule.startTimesMs.length; i++) {
        if (flipElapsed < schedule.startTimesMs[i] + schedule.durationsMs[i]) {
          idx = i;
          break;
        }
      }

      const visualKey = `card:${idx}`;
      if (visualKey !== lastVisualKey) {
        const sinceFlipMs = flipElapsed - schedule.startTimesMs[idx];
        // Paint the incoming card FIRST, nudge captureStream, then trigger live fallback audio if needed
        drawFlipbookFrame(ctx, {
          size: FLIPBOOK_SIZE,
          dayIndex: idx,
          dataset: opts.dataset,
          renderer: opts.renderer,
          palette,
          hatchPattern: hatch,
          sinceFlipMs,
        });
        nudgeVideoFrame();
        lastVisualKey = visualKey;
        lastKeepaliveMs = elapsed;
      } else {
        touchCanvasKeepalive(elapsed);
      }

      if (soundtrackStartSec == null && idx > lastTriggeredIdx) {
        const day = days[idx];
        audioEngine?.triggerFlap({
          index: idx + FLIPBOOK_INTRO_BEATS_MS.length,
          intensity: day.totalCount / peakDayTotal,
          durationMs: schedule.durationsMs[idx],
        });
        lastTriggeredIdx = idx;
      }

      if (elapsed >= totalReelMs) {
        if (recorder.state !== "inactive") {
          recorder.stop();
        }
        return;
      }
      rafId = requestAnimationFrame(step);
    };

    const beginLoop = () => {
      if (settled || loopStarted) return;
      loopStarted = true;
      if (startFallbackTimer) {
        clearTimeout(startFallbackTimer);
        startFallbackTimer = 0;
      }
      if (preRenderedSoundtrack && audioEngine) {
        soundtrackStartSec = audioEngine.startSoundtrack(preRenderedSoundtrack);
      }
      touchCanvasKeepalive(0, true);
      nudgeVideoFrame();
      rafId = requestAnimationFrame(step);
    };

    recorder.onstart = beginLoop;
    recorder.start(250);
    // Safety fallback in case a host runtime doesn't dispatch onstart promptly
    startFallbackTimer = window.setTimeout(beginLoop, 150);
  });
}

/** Save an exported Poster (PNG/SVG) or Flipbook Reel (MP4/WebM) using Buzz's native Save dialog with fallback. */
export async function saveMultiplesExport(opts: {
  blob: Blob;
  filename: string;
  prompt: string;
  mimeType: string;
  ext: string;
}): Promise<ExportSaveOutcome> {
  const nativeRes = await saveNativeFile({
    blob: opts.blob,
    filename: opts.filename,
    prompt: opts.prompt,
  });
  if (nativeRes.status === "saved") {
    return {
      status: "saved",
      path: nativeRes.path,
      dir: nativeRes.dir,
      name: nativeRes.name,
    };
  }
  if (nativeRes.status === "canceled") {
    return { status: "canceled" };
  }

  // Fallback for standard browsers outside Buzz desktop
  const url = URL.createObjectURL(opts.blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = opts.filename;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { status: "saved", name: opts.filename };
}

export { revealNativeFile };
