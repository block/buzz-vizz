// Poster (high-res PNG + lossless vector SVG) and Twitter-ready 1:1 Square Flipbook Reel
// exporter for Small Multiples.
// The Flipbook Reel flashes through every day in the active range one at a time at 960x960
// with a slow -> fast -> slow split-flap cadence and synthesized mechanical card-click audio.

import {
  EXPORT_AUDIO_BPS,
  isRecordingSupported,
  pickTwitterMimeType,
} from "./art-recorder";
import { encodeFlipbookMp4Offline } from "./art-mp4-muxer";
import { revealNativeFile, saveNativeFile } from "./firehose-client";
import {
  buildMinimalCalendarMonths,
  formatShortDate,
  formatWeekdayShortDate,
  type MultiplesDataset,
  type MultiplesDay,
  type MultiplesDetailTier,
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
/** 30fps CFR keeps hard-cut Flipbook cards crisp while keeping WKWebView H.264 encode load low. */
export const FLIPBOOK_EXPORT_FPS = 30;
/** Exact duration (ms) of one 30fps video frame. */
const FLIPBOOK_FRAME_MS = 1000 / FLIPBOOK_EXPORT_FPS;
/** Active acoustic duration (ms) of one rounded damped thump including decay tail. */
export const FLIPBOOK_AUDIO_THUMP_MS = 70;
/** Minimum 30fps video frames per card so every scene renders cleanly and survives social re-encoding. */
export const FLIPBOOK_MIN_CARD_FRAMES = 3;
/**
 * Minimum per-card duration (ms): 3 exact 30fps frames (100ms, max 10.0 cards/sec).
 * Polyphonic overlapping audio voices let quiet thump tails layer smoothly into a fast
 * riffled-deck cadence while guaranteeing every single scene renders >= 3 full video frames
 * and triggers its own distinct synchronized attack.
 */
export const FLIPBOOK_MIN_CARD_MS = Math.round(FLIPBOOK_MIN_CARD_FRAMES * FLIPBOOK_FRAME_MS);

/**
 * Brutalist typographic intro sequence timing (ms), quantized to exact 30fps frame multiples:
 *   0..900ms (27f): full archival title card visible from Frame 0 (serves as Twitter/X poster
 *                   thumbnail and gives MediaRecorder's H.264 + AAC pipelines lock-in time)
 *   900/1233/1567/1900ms (10f = 333ms each): 4 rhythmic peel-away beats + synced damped thumps:
 *     Beat 1 (900ms):  hide Row 1 (ARCHIVE · BUZZ VIZZ)
 *     Beat 2 (1233ms): hide Row 2 (SERIES · SMALL MULTIPLES)
 *     Beat 3 (1567ms): hide Row 3 (STYLE · HEATMAP/CORONAGRAPH)
 *     Beat 4 (1900ms): hide Row 4 (RANGE) + colophon + rules → full blank paper
 *   1900..2233ms (10f = 333ms): clean full-blank beat straight into Card 01
 */
export const FLIPBOOK_INTRO_LEAD_IN_MS = 900;
export const FLIPBOOK_INTRO_BEATS_MS = [900, 1233, 1567, 1900] as const;
export const FLIPBOOK_INTRO_SHUTTER_MS = 1900;
export const FLIPBOOK_INTRO_MS = 2233;

/** Half-frame visual commit lead (ms) so 30fps captureStream commits align right onto each CoreAudio thump. */
const FLIPBOOK_VIDEO_LEAD_MS = 16;
/** Calibrated WebAudio lookahead (s) matching captureStream(30) video frame-commit latency in live fallback mode. */
const FLIPBOOK_AUDIO_SYNC_LOOKAHEAD_SEC = 0.018;
/** Startup lead (s) before starting the pre-rendered CoreAudio soundtrack so sample 0 is never clipped. */
const FLIPBOOK_SOUNDTRACK_START_LEAD_SEC = 0.024;
/** Minimum onset separation (s) between overlapping polyphonic thump voices in live fallback mode. */
const FLIPBOOK_AUDIO_MIN_GAP_SEC = 0.065;
/** Throttle UI progress callbacks during recording to avoid 30Hz React re-renders and GC pauses. */
const FLIPBOOK_PROGRESS_MIN_INTERVAL_MS = 250;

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
  /** Explicit dimensions for non-square cells (e.g. stacked 1-day-per-row 24h strips). */
  width?: number;
  height?: number;
  dayNum?: number;
  showDayNum?: boolean;
};

export type ExportSceneStackedAxis = {
  x: number;
  y: number;
  width: number;
  ruleY: number;
  ticks: ReadonlyArray<{ label: string; x: number; align: "left" | "center" | "right" }>;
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
  detailTier: MultiplesDetailTier;
  cellSize: number;
  gridBounds?: { x: number; y: number; width: number; height: number; cols: number; rows: number };
  stackedAxis?: ExportSceneStackedAxis;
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

function quantizeCardDurationMs(ms: number): number {
  const frames = Math.max(FLIPBOOK_MIN_CARD_FRAMES, Math.round(ms / FLIPBOOK_FRAME_MS));
  return Math.round(frames * FLIPBOOK_FRAME_MS);
}

/**
 * Compute a snappy trapezoid split-flap timing schedule across `count` days:
 *   1. Crisp ramp-up (~4 cards) from opening poise straight into full cruise speed
 *   2. Sustained flat high-speed cruise (`FLIPBOOK_MIN_CARD_MS` = 100ms / 10 cards/s) for the middle run
 *   3. Smooth monotonic ramp-down (~5 cards) landing onto the final card with a clean closing hold
 * Every duration is quantized to exact 30fps frame counts so zero frames or audio beats ever drop.
 */
export function computeFlipSchedule(count: number): FlipSchedule {
  if (count <= 0) {
    return { startTimesMs: [], durationsMs: [], totalDurationMs: 0 };
  }
  if (count === 1) {
    return { startTimesMs: [0], durationsMs: [1800], totalDurationMs: 1800 };
  }

  const slowMs = 367; // 11 frames @ 30fps
  const fastMs = FLIPBOOK_MIN_CARD_MS; // 100ms (3 frames @ 30fps = 10 cards/sec sustained cruise)
  const rampIn = Math.min(4, Math.max(1, Math.floor((count - 2) / 3)));
  const rampOut = Math.min(5, Math.max(1, Math.floor((count - 1) / 3)));
  const durationsMs: number[] = [];

  for (let i = 0; i < count; i++) {
    let rawMs = fastMs;
    if (i < rampIn) {
      const t = 1 - i / rampIn; // 1.0 -> 1/rampIn
      const edge = Math.pow(t, 1.85);
      rawMs = fastMs + (slowMs - fastMs) * edge;
    } else if (i >= count - rampOut) {
      const k = i - (count - rampOut) + 1; // 1 -> rampOut
      const t = k / rampOut;
      const edge = Math.pow(t, 1.6);
      rawMs = fastMs + (slowMs - fastMs) * edge;
    }
    durationsMs.push(quantizeCardDurationMs(rawMs));
  }

  // Give the opening card a touch of poise (+5f) and the closing card a clean final hold (+31f)
  durationsMs[0] = quantizeCardDurationMs(durationsMs[0] + 167);
  durationsMs[count - 1] = quantizeCardDurationMs(durationsMs[count - 1] + 1033);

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

    if (renderer.stackedGrid) {
      // Stacked 1-day-per-row 24h strip wall (oldest -> newest top-down) matching the live Grid view.
      const defaultRowHeights: Record<ExportGridZoom, number> = { 0: 4, 1: 8, 2: 14, 3: 24 };
      const baseRowPx = renderer.stackedRowHeightPx?.[gridZoom] ?? defaultRowHeights[gridZoom];
      let rowH = Math.max(2, Math.round(baseRowPx * scale));
      // Keep massive multi-year exports safely below WebKit's 16,384px max canvas height.
      const maxStackedGridPx = 14000;
      if (n > 0 && n * rowH > maxStackedGridPx) {
        rowH = Math.max(2, Math.floor(maxStackedGridPx / n));
      }

      const axisLabelY = marginTop + Math.round(9 * scale);
      const axisRuleY = axisLabelY + Math.round(8 * scale);
      const originX = marginX;
      const originY = axisRuleY + Math.max(1, Math.round(scale));
      const gridW = innerW;
      const gridH = Math.max(1, n) * rowH;

      for (let i = 0; i < n; i++) {
        cells.push({
          day: dataset.days[i],
          x: originX,
          y: originY + i * rowH,
          size: rowH,
          width: gridW,
          height: rowH,
        });
      }

      const stackedAxis: ExportSceneStackedAxis = {
        x: originX,
        y: axisLabelY,
        width: gridW,
        ruleY: axisRuleY,
        ticks: [
          { label: "00", x: originX, align: "left" },
          { label: "06", x: originX + gridW * 0.25, align: "center" },
          { label: "12", x: originX + gridW * 0.5, align: "center" },
          { label: "18", x: originX + gridW * 0.75, align: "center" },
          { label: "24", x: originX + gridW, align: "right" },
        ],
      };

      const totalH = Math.round(originY + gridH + footerH + marginBottom);
      const footerY = totalH - marginBottom - Math.round(footerH * 0.35);

      return {
        width,
        height: totalH,
        layout: effectiveLayout,
        effectiveCols: 1,
        detailTier: 3,
        cellSize: rowH,
        gridBounds: { x: originX, y: originY, width: gridW, height: gridH, cols: 1, rows: Math.max(1, n) },
        stackedAxis,
        cells,
        monthHeaders,
        footerY,
        marginX,
        titleLeft,
        metaRight,
      };
    }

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
      detailTier: 3,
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
  const showDayNums = !renderer.hoverOnlyCalDays && chosenCols < 3;
  const cellGap = renderer.borderless
    ? 0
    : Math.max(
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
    detailTier: 3,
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
  const swatchWidthFor = (it: DayCellLegendItem) =>
    it.swatch === "heat-scale" ? Math.round(sw * 6.5) : sw;
  const swatchTextGap = Math.max(5, Math.round(fontPx * 0.52));
  const itemGap = Math.max(14, Math.round(fontPx * 1.65));

  ctx.save();
  ctx.font = `500 ${fontPx}px ${monoFont}`;
  const labels = items.map((it) => it.label.toUpperCase());
  const trailingLabels = items.map((it) => (it.trailingLabel ? it.trailingLabel.toUpperCase() : ""));
  const widths = items.map((it, idx) => {
    const swW = swatchWidthFor(it);
    if (it.swatch === "heat-scale") {
      const leadW = ctx.measureText(labels[idx]).width;
      const trailW = trailingLabels[idx] ? swatchTextGap + ctx.measureText(trailingLabels[idx]).width : 0;
      return leadW + swatchTextGap + swW + trailW;
    }
    return swW + swatchTextGap + ctx.measureText(labels[idx]).width;
  });
  const totalW = widths.reduce((a, b) => a + b, 0) + itemGap * Math.max(0, items.length - 1);
  if (maxWidth != null && totalW > maxWidth) {
    ctx.restore();
    return;
  }

  let curX = Math.round(centerX - totalW * 0.5);
  const swatchY = Math.round(baselineY - fontPx * 0.36 - sw * 0.5);
  const shadeFill = palette.markFill;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const itemW = swatchWidthFor(item);
    const sx = curX;
    const sy = swatchY;

    if (item.swatch === "heat-scale") {
      const stops = (palette.isLight ? item.stopsLight : item.stopsDark) ?? [palette.paper, palette.ink];
      ctx.fillStyle = palette.soft;
      ctx.globalAlpha = 0.82;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(labels[i], curX, baselineY);
      const barX = curX + ctx.measureText(labels[i]).width + swatchTextGap;
      const n = Math.max(1, stops.length);
      ctx.save();
      ctx.globalAlpha = 1;
      for (let k = 0; k < n; k++) {
        const x0 = Math.round(barX + (k / n) * itemW);
        const x1 = Math.round(barX + ((k + 1) / n) * itemW);
        ctx.fillStyle = stops[k] ?? stops[0];
        ctx.fillRect(x0, sy + 0.5, Math.max(1, x1 - x0), sw - 1);
      }
      ctx.restore();
      if (trailingLabels[i]) {
        ctx.fillStyle = palette.soft;
        ctx.globalAlpha = 0.82;
        ctx.fillText(trailingLabels[i], barX + itemW + swatchTextGap, baselineY);
      }
      curX += Math.round(widths[i] + itemGap);
      continue;
    }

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
    ctx.fillText(labels[i], curX + itemW + swatchTextGap, baselineY);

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
  const swatchWidthFor = (it: DayCellLegendItem) =>
    it.swatch === "heat-scale" ? Math.round(sw * 6.5) : sw;
  const swatchTextGap = Math.max(5, Math.round(fontPx * 0.52));
  const itemGap = Math.max(14, Math.round(fontPx * 1.65));
  // Monospace glyph advance approximation (~0.62em + letter-spacing) for centered SVG layout
  const charAdv = fontPx * 0.62 + 1.0;

  const labels = items.map((it) => it.label.toUpperCase());
  const trailingLabels = items.map((it) => (it.trailingLabel ? it.trailingLabel.toUpperCase() : ""));
  const widths = items.map((it, idx) => {
    const swW = swatchWidthFor(it);
    if (it.swatch === "heat-scale") {
      const leadW = labels[idx].length * charAdv;
      const trailW = trailingLabels[idx] ? swatchTextGap + trailingLabels[idx].length * charAdv : 0;
      return leadW + swatchTextGap + swW + trailW;
    }
    return swW + swatchTextGap + labels[idx].length * charAdv;
  });
  const totalW = widths.reduce((a, b) => a + b, 0) + itemGap * Math.max(0, items.length - 1);
  let curX = centerX - totalW * 0.5;
  const swatchY = baselineY - fontPx * 0.36 - sw * 0.5;
  const shadeFill = palette.markFill;

  const out: string[] = [`<g class="bv-mult-export-legend">`];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const itemW = swatchWidthFor(item);
    const sx = curX.toFixed(2);
    const sy = swatchY.toFixed(2);
    if (item.swatch === "heat-scale") {
      const stops = (palette.isLight ? item.stopsLight : item.stopsDark) ?? [palette.paper, palette.ink];
      const leadW = labels[i].length * charAdv;
      out.push(
        `<text x="${sx}" y="${baselineY.toFixed(2)}" fill="${palette.soft}" fill-opacity="0.82" font-family="${monoFont}" font-size="${fontPx}" font-weight="500" letter-spacing="1.0">${escapeXml(labels[i])}</text>`,
      );
      const barX = curX + leadW + swatchTextGap;
      const n = Math.max(1, stops.length);
      out.push(`<g shape-rendering="crispEdges">`);
      for (let k = 0; k < n; k++) {
        const x0 = barX + (k / n) * itemW;
        const x1 = barX + ((k + 1) / n) * itemW;
        out.push(
          `<rect x="${x0.toFixed(2)}" y="${sy}" width="${(x1 - x0).toFixed(2)}" height="${sw}" fill="${stops[k] ?? stops[0]}"/>`,
        );
      }
      out.push(`</g>`);
      if (trailingLabels[i]) {
        out.push(
          `<text x="${(barX + itemW + swatchTextGap).toFixed(2)}" y="${baselineY.toFixed(2)}" fill="${palette.soft}" fill-opacity="0.82" font-family="${monoFont}" font-size="${fontPx}" font-weight="500" letter-spacing="1.0">${escapeXml(trailingLabels[i])}</text>`,
        );
      }
      curX += widths[i] + itemGap;
      continue;
    }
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
      `<text x="${(curX + itemW + swatchTextGap).toFixed(2)}" y="${baselineY.toFixed(2)}" fill="${palette.soft}" fill-opacity="0.82" font-family="${monoFont}" font-size="${fontPx}" font-weight="500" letter-spacing="1.0">${escapeXml(labels[i])}</text>`,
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

  // Grid wall shared 1px hairlines (suppressed completely for borderless quilt renderers)
  const drawGridHairlines = () => {
    if (renderer.borderless || scene.layout !== "grid" || !scene.gridBounds) return;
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
  };
  if (!renderer.fullBleed) drawGridHairlines();

  // Calendar month labels, weekday initials, and empty-day corner numerals
  const monoFont = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  if (scene.stackedAxis) {
    const axis = scene.stackedAxis;
    ctx.save();
    const tickPx = Math.max(8, Math.round(9 * scale));
    ctx.font = `500 ${tickPx}px ${monoFont}`;
    ctx.fillStyle = palette.soft;
    ctx.globalAlpha = 0.56;
    ctx.textBaseline = "alphabetic";
    for (const tick of axis.ticks) {
      ctx.textAlign = tick.align;
      ctx.fillText(tick.label, tick.x, axis.y);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = palette.gridLine;
    ctx.lineWidth = Math.max(1, Math.round(scale));
    ctx.beginPath();
    const ry = Math.round(axis.ruleY) + 0.5;
    ctx.moveTo(axis.x, ry);
    ctx.lineTo(axis.x + axis.width, ry);
    ctx.stroke();
    ctx.restore();
  }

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

  // Daily cell glyphs (or stacked 1-day-per-row 24h strips)
  for (const cell of scene.cells) {
    if (cell.width != null && cell.height != null && renderer.drawCanvasRow) {
      renderer.drawCanvasRow({
        ctx,
        x: cell.x,
        y: cell.y,
        width: cell.width,
        height: cell.height,
        day: cell.day,
        dataset,
        scaleMode: "shared",
        palette,
        detailTier: scene.detailTier,
      });
    } else {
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
        detailTier: scene.detailTier,
      });
    }
    if (cell.showDayNum && cell.dayNum != null) {
      ctx.save();
      const numPx = Math.max(6.5, Math.round((scene.effectiveCols >= 2 ? 7 : 8) * scale));
      ctx.font = `${renderer.fullBleed ? "600" : "400"} ${numPx}px ${monoFont}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      if (renderer.fullBleed) {
        const label = String(cell.dayNum);
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = palette.isLight ? "rgba(248, 244, 236, 0.78)" : "rgba(9, 11, 16, 0.72)";
        ctx.fillRect(cell.x + 1.5 * scale, cell.y + 1.5 * scale, tw + 3.5 * scale, numPx + 2.5 * scale);
        ctx.fillStyle = palette.ink;
        ctx.globalAlpha = 0.85;
        ctx.fillText(label, cell.x + 3 * scale, cell.y + 2.5 * scale);
      } else {
        ctx.fillStyle = palette.ink;
        ctx.globalAlpha = 0.34;
        ctx.fillText(String(cell.dayNum), cell.x + 3 * scale, cell.y + 2.5 * scale);
      }
      ctx.restore();
    }
  }
  if (renderer.fullBleed) drawGridHairlines();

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

  // Grid hairlines (suppressed completely for borderless quilt renderers)
  let gridHairlinesSvg = "";
  if (!opts.renderer.borderless && scene.layout === "grid" && scene.gridBounds) {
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
    gridHairlinesSvg = `<path d="${lines.join("")}" fill="none" stroke="${palette.gridLine}" stroke-width="${sw}"/>`;
    if (!opts.renderer.fullBleed) parts.push(gridHairlinesSvg);
  }

  // Calendar labels & stacked 24h axis
  const monoFont = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  if (scene.stackedAxis) {
    const axis = scene.stackedAxis;
    const tickPx = Math.max(8, Math.round(9 * scale));
    const sw = Math.max(1, Math.round(scale));
    parts.push(`<g class="bv-mult-export-stack-axis">`);
    for (const tick of axis.ticks) {
      const anchor = tick.align === "right" ? "end" : tick.align === "center" ? "middle" : "start";
      parts.push(
        `<text x="${tick.x.toFixed(2)}" y="${axis.y.toFixed(2)}" text-anchor="${anchor}" fill="${palette.soft}" fill-opacity="0.56" font-family="${monoFont}" font-size="${tickPx}" font-weight="500" letter-spacing="0.8">${escapeXml(tick.label)}</text>`,
      );
    }
    parts.push(
      `<line x1="${axis.x.toFixed(2)}" y1="${axis.ruleY.toFixed(2)}" x2="${(axis.x + axis.width).toFixed(2)}" y2="${axis.ruleY.toFixed(2)}" stroke="${palette.gridLine}" stroke-width="${sw}"/>`,
    );
    parts.push(`</g>`);
  }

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

  // Daily cells (or stacked 1-day-per-row 24h strips)
  for (const cell of scene.cells) {
    if (cell.width != null && cell.height != null && opts.renderer.renderSvgExportRow) {
      parts.push(
        opts.renderer.renderSvgExportRow({
          x: cell.x,
          y: cell.y,
          width: cell.width,
          height: cell.height,
          day: cell.day,
          dataset: opts.dataset,
          scaleMode: "shared",
          defsId,
          palette,
          detailTier: scene.detailTier,
        }),
      );
    } else {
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
          detailTier: scene.detailTier,
        }),
      );
    }
    if (cell.showDayNum && cell.dayNum != null) {
      const numPx = Math.max(6.5, Math.round((scene.effectiveCols >= 2 ? 7 : 8) * scale));
      if (opts.renderer.fullBleed) {
        const label = String(cell.dayNum);
        const bw = label.length * numPx * 0.65 + 4 * scale;
        const bh = numPx + 2.5 * scale;
        const bg = palette.isLight ? "rgba(248,244,236,0.78)" : "rgba(9,11,16,0.72)";
        parts.push(
          `<rect x="${(cell.x + 1.5 * scale).toFixed(2)}" y="${(cell.y + 1.5 * scale).toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" fill="${bg}"/>`,
        );
        parts.push(
          `<text x="${(cell.x + 3 * scale).toFixed(2)}" y="${(cell.y + (numPx + 2.2 * scale)).toFixed(2)}" fill="${palette.ink}" fill-opacity="0.85" font-family="${monoFont}" font-size="${numPx}" font-weight="600">${label}</text>`,
        );
      } else {
        parts.push(
          `<text x="${(cell.x + 3 * scale).toFixed(2)}" y="${(cell.y + (numPx + 2.5 * scale)).toFixed(2)}" fill="${palette.ink}" fill-opacity="0.34" font-family="${monoFont}" font-size="${numPx}">${cell.dayNum}</text>`,
        );
      }
    }
  }
  if (opts.renderer.fullBleed && gridHairlinesSvg) parts.push(gridHairlinesSvg);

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
// 1:1 Square Flipbook / Split-Flap Reel (960x960 @ 30fps CFR + 1:1 synced audio)
// ---------------------------------------------------------------------------

export type FlipbookAudioCue = {
  timeMs: number;
  index: number;
  intensity: number;
  durationMs: number;
};

export type FlipbookSceneStep =
  | {
      readonly kind: "intro";
      readonly phase: -1 | 0 | 1 | 2 | 3;
      readonly startMs: number;
      readonly endMs: number;
      readonly elapsedMs: number;
      readonly durationMs: number;
      readonly targetFrames: number;
      readonly minFrames: number;
      readonly hasSound: boolean;
      readonly soundIndex: number;
      readonly intensity: number;
    }
  | {
      readonly kind: "card";
      readonly dayIndex: number;
      readonly startMs: number;
      readonly endMs: number;
      readonly durationMs: number;
      readonly targetFrames: number;
      readonly minFrames: number;
      readonly hasSound: boolean;
      readonly soundIndex: number;
      readonly intensity: number;
    };

/**
 * Build the strict sequential scene plan (Frame 0 poster hold + 4 intro peel beats + every day card)
 * with exact cumulative `startMs`/`endMs` timestamps aligned 1:1 with `buildFlipbookAudioCues`.
 */
export function buildFlipbookScenePlan(
  days: readonly MultiplesDay[],
  schedule: FlipSchedule,
): FlipbookSceneStep[] {
  const scenes: FlipbookSceneStep[] = [];
  const peakDayTotal = Math.max(1, ...days.map((d) => d.totalCount));

  // Scene 0: Complete archival title card held at Frame 0 (Twitter/X poster thumbnail, silent).
  const leadFrames = Math.max(1, Math.round(FLIPBOOK_INTRO_LEAD_IN_MS / FLIPBOOK_FRAME_MS));
  scenes.push({
    kind: "intro",
    phase: -1,
    startMs: 0,
    endMs: FLIPBOOK_INTRO_LEAD_IN_MS,
    elapsedMs: 0,
    durationMs: FLIPBOOK_INTRO_LEAD_IN_MS,
    targetFrames: leadFrames,
    minFrames: Math.max(12, Math.floor(leadFrames * 0.75)),
    hasSound: false,
    soundIndex: -1,
    intensity: 0,
  });

  // Scenes 1..4: 4 peel-away beats (each peels one band with one synced damped thump).
  for (let b = 0; b < FLIPBOOK_INTRO_BEATS_MS.length; b++) {
    const startMs = FLIPBOOK_INTRO_BEATS_MS[b];
    const endMs = b < FLIPBOOK_INTRO_BEATS_MS.length - 1 ? FLIPBOOK_INTRO_BEATS_MS[b + 1] : FLIPBOOK_INTRO_MS;
    const durationMs = Math.max(FLIPBOOK_MIN_CARD_MS, endMs - startMs);
    const targetFrames = Math.max(FLIPBOOK_MIN_CARD_FRAMES, Math.round(durationMs / FLIPBOOK_FRAME_MS));
    scenes.push({
      kind: "intro",
      phase: b as 0 | 1 | 2 | 3,
      startMs,
      endMs: startMs + durationMs,
      elapsedMs: startMs,
      durationMs,
      targetFrames,
      minFrames: Math.max(FLIPBOOK_MIN_CARD_FRAMES, Math.floor(targetFrames * 0.8)),
      hasSound: true,
      soundIndex: b,
      intensity: 0.45 + b * 0.12,
    });
  }

  // Scenes 5..N+4: Every single day card in chronological order, each with its own synced thump.
  let cursorMs = FLIPBOOK_INTRO_MS;
  for (let i = 0; i < days.length; i++) {
    const startMs = FLIPBOOK_INTRO_MS + (schedule.startTimesMs[i] ?? cursorMs - FLIPBOOK_INTRO_MS);
    const durationMs = Math.max(FLIPBOOK_MIN_CARD_MS, schedule.durationsMs[i] ?? FLIPBOOK_MIN_CARD_MS);
    const targetFrames = Math.max(FLIPBOOK_MIN_CARD_FRAMES, Math.round(durationMs / FLIPBOOK_FRAME_MS));
    const isLast = i === days.length - 1;
    scenes.push({
      kind: "card",
      dayIndex: i,
      startMs,
      endMs: startMs + durationMs,
      durationMs,
      targetFrames,
      minFrames: isLast
        ? Math.max(FLIPBOOK_MIN_CARD_FRAMES, Math.floor(targetFrames * 0.8))
        : Math.min(targetFrames, FLIPBOOK_MIN_CARD_FRAMES),
      hasSound: true,
      soundIndex: i + FLIPBOOK_INTRO_BEATS_MS.length,
      intensity: days[i].totalCount / peakDayTotal,
    });
    cursorMs = startMs + durationMs;
  }

  return scenes;
}

/**
 * Build the deterministic audio cue sheet (4 intro peel beats + every day card)
 * aligned with `FLIPBOOK_INTRO_BEATS_MS`, `FLIPBOOK_INTRO_MS`, and `computeFlipSchedule`.
 */
export function buildFlipbookAudioCues(
  days: readonly MultiplesDay[],
  schedule: FlipSchedule,
): FlipbookAudioCue[] {
  const cues: FlipbookAudioCue[] = [];
  const peakDayTotal = Math.max(1, ...days.map((d) => d.totalCount));

  for (let b = 0; b < FLIPBOOK_INTRO_BEATS_MS.length; b++) {
    const startMs = FLIPBOOK_INTRO_BEATS_MS[b];
    const endMs = b < FLIPBOOK_INTRO_BEATS_MS.length - 1 ? FLIPBOOK_INTRO_BEATS_MS[b + 1] : FLIPBOOK_INTRO_MS;
    cues.push({
      timeMs: startMs,
      index: b,
      intensity: 0.45 + b * 0.12,
      durationMs: Math.max(FLIPBOOK_MIN_CARD_MS, endMs - startMs),
    });
  }

  for (let i = 0; i < days.length; i++) {
    cues.push({
      timeMs: FLIPBOOK_INTRO_MS + (schedule.startTimesMs[i] ?? 0),
      index: i + FLIPBOOK_INTRO_BEATS_MS.length,
      intensity: days[i].totalCount / peakDayTotal,
      durationMs: Math.max(FLIPBOOK_MIN_CARD_MS, schedule.durationsMs[i] ?? FLIPBOOK_MIN_CARD_MS),
    });
  }

  return cues;
}

type SplitFlapAudioEngine = {
  stream: MediaStream;
  sampleRate: number;
  ready: () => Promise<void>;
  /** Start a pre-rendered full-reel soundtrack on the real-time CoreAudio thread; returns its start timestamp (s). */
  startSoundtrack: (buffer: AudioBuffer) => number;
  /** Elapsed soundtrack playback time (ms) from the AudioContext hardware clock, or null if unavailable. */
  getSoundtrackElapsedMs: (startAtSec: number) => number | null;
  /** Live fallback thump trigger used only when OfflineAudioContext pre-rendering is unavailable. */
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
 * Pre-render the ENTIRE Flipbook Reel stereo soundtrack in a single OfflineAudioContext pass
 * with sample-accurate cue placement, warm low-pass shelf, and soft-knee polyphonic bus limiting.
 * Playing this single AudioBuffer via one AudioBufferSourceNode runs 100% on the native real-time
 * CoreAudio thread — completely immune to rAF jitter, GC pauses, or main-thread stalls.
 */
async function renderFlipbookSoundtrackOffline(
  cues: readonly FlipbookAudioCue[],
  totalDurationMs: number,
  sampleRate: number,
): Promise<AudioBuffer | null> {
  if (typeof window === "undefined") return null;
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (typeof OfflineCtx !== "function") return null;

  try {
    // Pad tail by 300ms so the closing card's final hold and any quiet decay tails finish cleanly.
    const totalSec = Math.max(0.5, (totalDurationMs + 300) / 1000);
    const frameCount = Math.max(1, Math.ceil(totalSec * sampleRate));
    const offline = new OfflineCtx(2, frameCount, sampleRate);

    let outBus: AudioNode = offline.destination;
    if (typeof offline.createDynamicsCompressor === "function") {
      const comp = offline.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.002;
      comp.release.value = 0.06;
      comp.connect(offline.destination);
      outBus = comp;
    }

    const masterFilter = offline.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.frequency.value = 1050;
    masterFilter.Q.value = 0.65;
    masterFilter.connect(outBus);

    const master = offline.createGain();
    master.gain.value = 0.34;
    master.connect(masterFilter);

    const noiseBuf = createSeededNoiseBuffer(offline, sampleRate);
    for (const cue of cues) {
      const whenSec = Math.max(0.002, cue.timeMs / 1000);
      scheduleDampedThump(offline, master, noiseBuf, whenSec, {
        index: cue.index,
        intensity: cue.intensity,
        durationMs: cue.durationMs,
      });
    }

    const timeoutMs = Math.max(4000, Math.ceil(totalDurationMs * 0.5));
    const maybePromise = offline.startRendering();
    const rendered =
      maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === "function"
        ? await maybePromise
        : await new Promise<AudioBuffer>((resolve, reject) => {
            offline.oncomplete = (ev) => resolve(ev.renderedBuffer);
            setTimeout(() => reject(new Error("Offline soundtrack render timed out")), timeoutMs);
          });
    return rendered;
  } catch {
    return null;
  }
}

/**
 * Pure Web Audio engine routing a pre-rendered sample-accurate stereo soundtrack (preferred,
 * runs on the real-time CoreAudio hardware thread with zero JS jitter) or live synthesized thumps
 * (fallback) into a MediaStream for MP4 muxing.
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

    // Gentle soft-knee bus limiter for live fallback voices
    let outBus: AudioNode = dest;
    if (typeof ctx.createDynamicsCompressor === "function") {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.002;
      comp.release.value = 0.06;
      comp.connect(dest);
      outBus = comp;
    }

    // Warm master low-pass shelf + quieter output level (used by live fallback + keepalive)
    const masterFilter = ctx.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.frequency.value = 1050;
    masterFilter.Q.value = 0.65;

    const master = ctx.createGain();
    master.gain.value = 0.34;
    master.connect(masterFilter);
    masterFilter.connect(outBus);

    // Subtle silent keepalive so WKWebView/Safari AAC encoders always receive steady audio frames
    const keepOsc = ctx.createOscillator();
    const keepGain = ctx.createGain();
    keepOsc.frequency.value = 40;
    keepGain.gain.value = 0.00001;
    keepOsc.connect(keepGain);
    keepGain.connect(master);
    keepOsc.start();

    const noiseBuf = createSeededNoiseBuffer(ctx, sampleRate);
    let soundtrackSrc: AudioBufferSourceNode | null = null;
    let lastScheduledAt = -1;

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
      if (soundtrackSrc) {
        try {
          soundtrackSrc.stop();
        } catch {
          // ignore
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      // Pre-rendered soundtrack is already low-passed and soft-limited: route directly into dest.
      src.connect(dest);
      const startAt = ctx.currentTime + FLIPBOOK_SOUNDTRACK_START_LEAD_SEC;
      src.start(startAt);
      soundtrackSrc = src;
      return startAt;
    };

    const getSoundtrackElapsedMs = (startAtSec: number): number | null => {
      const t = ctx.currentTime;
      if (!Number.isFinite(t) || t <= 0) return null;
      return Math.max(0, (t - startAtSec) * 1000);
    };

    const triggerFlap = ({ index, intensity, durationMs }: { index: number; intensity: number; durationMs: number }) => {
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      const minNext = lastScheduledAt >= 0 ? lastScheduledAt + FLIPBOOK_AUDIO_MIN_GAP_SEC : 0;
      const when = Math.max(ctx.currentTime + FLIPBOOK_AUDIO_SYNC_LOOKAHEAD_SEC, minNext);
      lastScheduledAt = when;
      scheduleDampedThump(ctx, master, noiseBuf, when, { index, intensity, durationMs });
    };

    const close = () => {
      if (soundtrackSrc) {
        try {
          soundtrackSrc.stop();
        } catch {
          // ignore
        }
        soundtrackSrc = null;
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
 * Resolve the active phase of the brutalist intro peel-away sequence for `elapsedMs`:
 *   -1: full title card visible from Frame 0 (all 4 rows + colophon — Twitter poster thumbnail)
 *    0: Beat 1 — Row 1 hidden (Rows 2..4 + colophon remain)
 *    1: Beat 2 — Rows 1..2 hidden (Rows 3..4 + colophon remain)
 *    2: Beat 3 — Rows 1..3 hidden (Row 4 + colophon remain)
 *    3: Beat 4 — Row 4 + everything below hidden (full blank paper before Card 01)
 */
export function resolveFlipbookIntroPhase(elapsedMs: number): -1 | 0 | 1 | 2 | 3 {
  for (let b = FLIPBOOK_INTRO_BEATS_MS.length - 1; b >= 0; b--) {
    if (elapsedMs >= FLIPBOOK_INTRO_BEATS_MS[b]) return b as 0 | 1 | 2 | 3;
  }
  return -1;
}

/**
 * Paint one frame of the brutalist Swiss typographic intro (960x960) before Day 1 of the Flipbook.
 * Starts at Frame 0 with all 4 monochrome archival bands + bottom colophon visible (so Frame 0
 * works as a clean poster/loading screen when shared on Twitter/X), then hides rows top-down
 * one per beat until Beat 4 clears everything to pure blank paper before Card 01 begins:
 *   Frame 0 (0..900ms): All 4 rows + colophon visible
 *   Beat 1 (900ms):     Row 1 (01 / ARCHIVE · BUZZ VIZZ) hidden
 *   Beat 2 (1220ms):    Row 2 (02 / SERIES · SMALL MULTIPLES) hidden
 *   Beat 3 (1540ms):    Row 3 (03 / STYLE · HEATMAP / CORONAGRAPH) hidden
 *   Beat 4 (1860ms):    Row 4 (04 / RANGE) + colophon + rules hidden → full blank paper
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

  const phase = resolveFlipbookIntroPhase(elapsedMs);
  // Beat 4 (phase 3): Row 4 + everything below hidden → pure full blank paper before Card 01.
  if (phase >= 3) {
    ctx.restore();
    return;
  }

  const showRow1 = phase < 0;
  const showRow2 = phase < 1;
  const showRow3 = phase < 2;
  const showRow4 = phase < 3;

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

  // Band boundaries inside [pad .. size - pad]
  const r1 = Math.round(topY + (bottomY - topY) * 0.255); // ~271
  const r2 = Math.round(topY + (bottomY - topY) * 0.51); // ~488
  const r3 = Math.round(topY + (bottomY - topY) * 0.75); // ~693
  const r4 = Math.round(bottomY - Math.round(size * 0.055)); // ~853

  // Draw only the structural horizontal rules framing currently visible rows (no duplicate strokes)
  if (showRow1) drawRule(topY);
  if (showRow1 || showRow2) drawRule(r1);
  if (showRow2 || showRow3) drawRule(r2);
  if (showRow3 || showRow4) drawRule(r3);
  if (showRow4) {
    drawRule(r4);
    drawRule(bottomY);
  }

  const microPx = Math.round(size * 0.0125); // 12px

  // Row 1: 01 / ARCHIVE · BUZZ VIZZ
  if (showRow1) {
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

  // Row 2: 02 / SERIES · SMALL MULTIPLES
  if (showRow2) {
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

  // Row 3: 03 / STYLE · <RENDERER>
  if (showRow3) {
    ctx.save();
    ctx.fillStyle = palette.soft;
    ctx.globalAlpha = 0.65;
    ctx.font = `500 ${microPx}px ${mono}`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText("03  /  STYLE", pad, r2 + 12);
    ctx.textAlign = "right";
    const spec =
      renderer.id === "coronagraph"
        ? "24H POLAR"
        : renderer.id === "heatmap"
          ? "24H · 5M QUILT"
          : renderer.subtitle.toUpperCase().slice(0, 22);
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

  // Row 4: 04 / RANGE + DAY COUNT + BOTTOM COLOPHON
  if (showRow4) {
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
    detailTier: 3,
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
 * Record an automated 1:1 square (960x960 @ 30fps CFR) Flipbook MP4 (or WebM fallback).
 *
 * Primary path (macOS WKWebView / modern Safari / Chrome): deterministic offline encoding via
 * WebCodecs (`VideoEncoder` H.264 + `AudioEncoder` AAC-LC) + fast-start ISO-BMFF MP4 muxing.
 * Every scene emits its exact integer 30fps frame count (`targetFrames`) synced to sample-accurate
 * `OfflineAudioContext` cues, independent of live playback timing.
 *
 * Fallback path (runtimes without WebCodecs): live MediaRecorder paired with the pre-rendered
 * CoreAudio soundtrack and hardware-clock-locked 30fps CFR video blitting.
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
  const days = opts.dataset.days;
  if (days.length === 0) {
    throw new Error("No days available to record");
  }

  const palette = getMultiplesExportPalette(opts.isLight);
  const schedule = computeFlipSchedule(days.length);
  const scenes = buildFlipbookScenePlan(days, schedule);
  const audioCues = buildFlipbookAudioCues(days, schedule);
  const totalReelMs = Math.max(
    1,
    scenes.length > 0 ? scenes[scenes.length - 1].endMs : FLIPBOOK_INTRO_MS + schedule.totalDurationMs,
  );

  // Frame-exact cue sheet for deterministic offline encoding (0.000ms cumulative drift vs 30fps video frames)
  const frameExactCues: FlipbookAudioCue[] = [];
  let cumFrames = 0;
  for (const scene of scenes) {
    if (scene.hasSound) {
      frameExactCues.push({
        timeMs: (cumFrames * 1000) / FLIPBOOK_EXPORT_FPS,
        index: scene.soundIndex,
        intensity: scene.intensity,
        durationMs: scene.durationMs,
      });
    }
    cumFrames += scene.targetFrames;
  }
  const exactTotalMs = Math.max(1, (cumFrames * 1000) / FLIPBOOK_EXPORT_FPS);

  const makeSurface = () => {
    const c = document.createElement("canvas");
    c.width = FLIPBOOK_SIZE;
    c.height = FLIPBOOK_SIZE;
    const context = c.getContext("2d");
    return context ? { canvas: c, ctx: context } : null;
  };

  const outputSurface = makeSurface();
  if (!outputSurface) {
    throw new Error("Canvas 2D context unavailable for flipbook export");
  }
  const { canvas, ctx } = outputSurface;

  const heroSize = Math.round(FLIPBOOK_SIZE * 0.69);
  const hatchMap = new WeakMap<CanvasRenderingContext2D, CanvasPattern | null>();
  const getHatch = (targetCtx: CanvasRenderingContext2D) => {
    if (!hatchMap.has(targetCtx)) {
      hatchMap.set(targetCtx, createDiagonalHatchPattern(targetCtx, palette, heroSize, true));
    }
    return hatchMap.get(targetCtx) ?? null;
  };

  const paintScene = (targetCtx: CanvasRenderingContext2D, scene: FlipbookSceneStep) => {
    if (scene.kind === "intro") {
      drawFlipbookIntroFrame(targetCtx, {
        size: FLIPBOOK_SIZE,
        elapsedMs: scene.elapsedMs,
        dataset: opts.dataset,
        renderer: opts.renderer,
        palette,
      });
    } else {
      drawFlipbookFrame(targetCtx, {
        size: FLIPBOOK_SIZE,
        dayIndex: scene.dayIndex,
        dataset: opts.dataset,
        renderer: opts.renderer,
        palette,
        hatchPattern: getHatch(targetCtx),
      });
    }
  };

  // Primary path: deterministic offline WebCodecs H.264 + AAC MP4 encoding (exact 30.000fps CFR).
  if (typeof VideoEncoder === "function" && typeof VideoFrame === "function") {
    try {
      const offlineSoundtrack = await renderFlipbookSoundtrackOffline(frameExactCues, exactTotalMs, 48_000);
      if (opts.signal?.aborted) {
        throw new Error("Reel recording canceled");
      }
      const offlineResult = await encodeFlipbookMp4Offline({
        width: FLIPBOOK_SIZE,
        height: FLIPBOOK_SIZE,
        fps: FLIPBOOK_EXPORT_FPS,
        videoBitrate: FLIPBOOK_VIDEO_BPS,
        audioBitrate: EXPORT_AUDIO_BPS,
        canvas,
        sceneCount: scenes.length,
        getSceneFrames: (idx) => scenes[idx].targetFrames,
        paintScene: (idx) => paintScene(ctx, scenes[idx]),
        soundtrack: offlineSoundtrack,
        signal: opts.signal,
        onProgress: opts.onProgress,
      });
      if (offlineResult) {
        return {
          blob: offlineResult.blob,
          ext: "mp4",
          formatLabel: "MP4",
          hasAudio: offlineResult.hasAudio,
          filename: buildMultiplesExportFilename({
            rendererId: opts.renderer.id,
            dataset: opts.dataset,
            layout: opts.layout,
            calCols: opts.calCols,
            gridZoom: opts.gridZoom ?? 2,
            isLight: opts.isLight,
            kind: "flipbook",
            ext: "mp4",
          }),
        };
      }
    } catch (err) {
      if (opts.signal?.aborted || (err instanceof Error && err.message === "Reel recording canceled")) {
        throw new Error("Reel recording canceled");
      }
      // Fall through cleanly to live MediaRecorder if offline WebCodecs fails on an exotic runtime.
    }
  }

  if (!isRecordingSupported()) {
    throw new Error("Video recording is not supported in this runtime");
  }

  const audioEngine = createSplitFlapAudioEngine();
  let preRenderedSoundtrack: AudioBuffer | null = null;
  if (audioEngine) {
    await audioEngine.ready();
    preRenderedSoundtrack = await renderFlipbookSoundtrackOffline(audioCues, totalReelMs, audioEngine.sampleRate);
  }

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

  const sceneSurface = makeSurface();
  const nextSurface = makeSurface();
  if (!sceneSurface || !nextSurface) {
    audioEngine?.close();
    throw new Error("Canvas 2D context unavailable for flipbook export");
  }

  let activeSurface = sceneSurface;
  let stagingSurface = nextSurface;

  // Paint the complete archival title card onto Frame 0 before starting MediaRecorder so the
  // exported video opens with a crisp poster/loading screen for social sharing (Twitter/X),
  // and pre-render Card 01 onto the staging canvas so transitions are instant GPU blits.
  paintScene(activeSurface.ctx, scenes[0]);
  ctx.drawImage(activeSurface.canvas, 0, 0);
  let preRenderedDayIdx = -1;
  if (days.length > 0) {
    const firstCardScene = scenes.find((s) => s.kind === "card");
    if (firstCardScene && firstCardScene.kind === "card") {
      paintScene(stagingSurface.ctx, firstCardScene);
      preRenderedDayIdx = firstCardScene.dayIndex;
    }
  }

  const videoStream = canvas.captureStream(FLIPBOOK_EXPORT_FPS);
  const primaryVideoTrack = videoStream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined;
  const blitActiveToOutput = () => {
    ctx.drawImage(activeSurface.canvas, 0, 0);
    try {
      primaryVideoTrack?.requestFrame?.();
    } catch {
      // ignore runtimes where requestFrame is unavailable or restricted
    }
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
    let soundtrackStartSec: number | null = null;
    let sceneIdx = 0;
    let loopStartTs = -1;
    let nextBlitTs = -1;
    let sceneStartElapsedMs = 0;
    let sceneFramesBlitted = 1;
    let lastProgressTs = -FLIPBOOK_PROGRESS_MIN_INTERVAL_MS;
    let lastReportedProgress = -1;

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

      if (nextBlitTs < 0) {
        loopStartTs = now;
        nextBlitTs = now + FLIPBOOK_FRAME_MS;
        sceneStartElapsedMs = 0;
        blitActiveToOutput();
        rafId = requestAnimationFrame(step);
        return;
      }

      // Drift-free cumulative 30fps CFR blit gate (handles 60Hz & 120Hz ProMotion without
      // cumulative frame-phase drift or 3f/4f alternation).
      if (now < nextBlitTs - 4) {
        rafId = requestAnimationFrame(step);
        return;
      }
      nextBlitTs =
        now - nextBlitTs > FLIPBOOK_FRAME_MS * 2
          ? now + FLIPBOOK_FRAME_MS
          : nextBlitTs + FLIPBOOK_FRAME_MS;

      // Authoritative timeline clock: CoreAudio hardware sample clock when soundtrack is active,
      // falling back to monotonic rAF wall clock when OfflineAudioContext is unavailable.
      const audioElapsed =
        soundtrackStartSec != null && audioEngine
          ? audioEngine.getSoundtrackElapsedMs(soundtrackStartSec)
          : null;
      const elapsedMs = audioElapsed ?? Math.max(0, now - loopStartTs);

      const curScene = scenes[sceneIdx];
      const nextScene = scenes[sceneIdx + 1];
      const isLastScene = !nextScene;
      const readyToAdvance =
        soundtrackStartSec != null
          ? elapsedMs >= (isLastScene ? curScene.endMs : nextScene.startMs - FLIPBOOK_VIDEO_LEAD_MS)
          : elapsedMs - sceneStartElapsedMs >= curScene.durationMs - FLIPBOOK_VIDEO_LEAD_MS &&
            sceneFramesBlitted >= curScene.minFrames;

      if (readyToAdvance) {
        sceneIdx += 1;

        if (sceneIdx >= scenes.length) {
          opts.onProgress?.(1);
          if (recorder.state !== "inactive") {
            recorder.stop();
          }
          return;
        }

        const incoming = scenes[sceneIdx];
        if (incoming.kind === "card" && preRenderedDayIdx === incoming.dayIndex) {
          // Instant 0ms buffer swap from pre-rendered staging surface
          const prev = activeSurface;
          activeSurface = stagingSurface;
          stagingSurface = prev;
          preRenderedDayIdx = -1;
        } else {
          paintScene(activeSurface.ctx, incoming);
        }

        // Commit the new scene frame FIRST; live fallback audio only fires when offline soundtrack is absent.
        blitActiveToOutput();
        if (soundtrackStartSec == null && incoming.hasSound) {
          audioEngine?.triggerFlap({
            index: incoming.soundIndex,
            intensity: incoming.intensity,
            durationMs: incoming.durationMs,
          });
        }
        sceneStartElapsedMs = elapsedMs;
        sceneFramesBlitted = 1;
      } else {
        // Hold current scene at steady 30fps CFR
        blitActiveToOutput();
        sceneFramesBlitted += 1;

        // Pre-render the upcoming day card off-beat during hold frame 2
        if (sceneFramesBlitted === 2) {
          const upcoming = scenes[sceneIdx + 1];
          if (upcoming && upcoming.kind === "card" && preRenderedDayIdx !== upcoming.dayIndex) {
            paintScene(stagingSurface.ctx, upcoming);
            preRenderedDayIdx = upcoming.dayIndex;
          }
        }
      }

      // Throttle UI progress callbacks (~4Hz / 2% steps) so React never thrashes at 30fps during recording.
      if (opts.onProgress && now - lastProgressTs >= FLIPBOOK_PROGRESS_MIN_INTERVAL_MS) {
        const frac = Math.min(0.99, Math.max(0, elapsedMs / totalReelMs));
        const quantized = Math.floor(frac * 50) / 50;
        if (quantized > lastReportedProgress) {
          lastReportedProgress = quantized;
          lastProgressTs = now;
          opts.onProgress(quantized);
        }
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
      blitActiveToOutput();
      rafId = requestAnimationFrame(step);
    };

    recorder.onstart = beginLoop;
    // Omit timeslice so WKWebView/AVAssetWriter writes continuously without periodic main-thread Blob flushes.
    recorder.start();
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
