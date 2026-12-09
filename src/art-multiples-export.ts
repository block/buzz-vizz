// Poster (high-res PNG + lossless vector SVG) and automated 16:9 MP4 Reel exporter
// for Small Multiples. Works with any registered `DayCellRenderer` via its
// `entrance`, `drawCanvasCell`, and `renderSvgExportCell` hooks.

import {
  EXPORT_FPS,
  EXPORT_HEIGHT,
  EXPORT_VIDEO_BPS,
  EXPORT_WIDTH,
  isRecordingSupported,
  pickTwitterMimeType,
} from "./art-recorder";
import { revealNativeFile, saveNativeFile } from "./firehose-client";
import {
  buildMinimalCalendarMonths,
  formatShortDate,
  type MultiplesDataset,
  type MultiplesDay,
  type MultiplesLayout,
} from "./art-multiples-model";
import {
  getMultiplesExportPalette,
  type DayCellRenderer,
  type MultiplesExportPalette,
} from "./art-multiples-renderers";

const DOW_LABELS = ["M", "T", "W", "T", "F", "S", "S"] as const;

export type ExportCalendarCols = 1 | 2 | 3 | 4;
export type ExportGridZoom = 0 | 1 | 2 | 3;

export type MultiplesExportFilenameConfig = {
  rendererId: string;
  dataset: MultiplesDataset;
  layout: MultiplesLayout;
  calCols: ExportCalendarCols;
  gridZoom: ExportGridZoom;
  isLight: boolean;
  kind: "poster" | "reel";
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
  const density = cfg.layout === "calendar" ? `${cfg.calCols}col` : `z${cfg.gridZoom}`;
  const theme = cfg.isLight ? "light" : "dark";
  const first = cfg.dataset.days[0]?.dayKey;
  const last = cfg.dataset.days[cfg.dataset.days.length - 1]?.dayKey;
  const span = first && last ? (first === last ? first : `${first}-to-${last}`) : "export";
  return `buzz-small-multiples-${slug}-${cfg.layout}-${density}-${theme}-${cfg.kind}-${span}.${cfg.ext}`;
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

/** Pick visually balanced columns for a Grid poster (auto height) or 16:9 Reel (fixed height). */
function chooseGridColumns(
  count: number,
  innerW: number,
  innerH: number | null,
  gridZoom: ExportGridZoom = 2,
): number {
  if (count <= 1) return 1;
  if (innerH != null) {
    let bestCols = 1;
    let bestSize = 0;
    for (let cols = 1; cols <= count; cols++) {
      const rows = Math.ceil(count / cols);
      const size = Math.min(innerW / cols, innerH / rows);
      if (size > bestSize) {
        bestSize = size;
        bestCols = cols;
      }
    }
    return bestCols;
  }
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
 * Compute exact poster / reel geometry for all days, optional calendar headers,
 * and colophon footer in either Grid or Calendar mode.
 */
export function computeExportScene(opts: {
  dataset: MultiplesDataset;
  renderer: DayCellRenderer;
  layout: MultiplesLayout;
  calCols: ExportCalendarCols;
  gridZoom?: ExportGridZoom;
  mode: "poster" | "reel";
  width: number;
  height?: number;
}): ExportScene {
  const { dataset, renderer, layout, calCols, gridZoom = 2, mode, width } = opts;
  const scale = width / 1280;
  const marginX = Math.round((mode === "reel" ? 44 : 76) * scale);
  const marginTop = Math.round((mode === "reel" ? 34 : 68) * scale);
  const footerH = Math.round((mode === "reel" ? 44 : 64) * scale);
  const marginBottom = Math.round((mode === "reel" ? 20 : 44) * scale);
  const innerW = width - marginX * 2;
  const fixedH = mode === "reel" ? opts.height ?? EXPORT_HEIGHT : null;
  const availH = fixedH != null ? fixedH - marginTop - footerH - marginBottom : null;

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

  if (layout === "grid") {
    const n = dataset.days.length;
    const cols = chooseGridColumns(n, innerW, availH, gridZoom);
    const rows = Math.max(1, Math.ceil(n / cols));
    const cellSize = availH != null ? Math.min(innerW / cols, availH / rows) : innerW / cols;
    const gridW = cols * cellSize;
    const gridH = rows * cellSize;
    const originX = marginX + (innerW - gridW) * 0.5;
    const originY = availH != null ? marginTop + (availH - gridH) * 0.5 : marginTop;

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

    const totalH = fixedH ?? Math.round(originY + gridH + footerH + marginBottom);
    const footerY = totalH - marginBottom - Math.round(footerH * 0.35);

    return {
      width,
      height: totalH,
      layout,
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

  const measureCalendarForCols = (cols: number) => {
    const colGap = Math.round((cols >= 4 ? 18 : cols === 3 ? 22 : 28) * scale);
    const rowGap = Math.round((cols >= 4 ? 20 : cols === 3 ? 24 : 32) * scale);
    const showDow = cols < 4;
    const showDayNums = cols < 3;
    const cellGap = Math.max(1, Math.round((cols >= 4 ? 1.5 : cols === 3 ? 2.5 : cols === 2 ? 4 : 6) * scale));
    const monthW = (innerW - colGap * (cols - 1)) / cols;
    const cellSize = (monthW - cellGap * 6) / 7;
    const lblH = Math.round((cols >= 4 ? 15 : 19) * scale);
    const dowH = showDow ? Math.round((cols >= 3 ? 12 : 15) * scale) : 0;

    const rowCount = Math.ceil(monthCount / cols);
    const rowHeights: number[] = [];
    for (let r = 0; r < rowCount; r++) {
      let maxWeeks = 1;
      for (let c = 0; c < cols; c++) {
        const m = months[r * cols + c];
        if (m) maxWeeks = Math.max(maxWeeks, Math.ceil(m.cells.length / 7));
      }
      const gridH = maxWeeks * cellSize + Math.max(0, maxWeeks - 1) * cellGap;
      rowHeights.push(lblH + dowH + gridH);
    }
    const contentH = rowHeights.reduce((a, b) => a + b, 0) + Math.max(0, rowCount - 1) * rowGap;
    return { cols, colGap, rowGap, showDow, showDayNums, cellGap, monthW, cellSize, lblH, dowH, rowHeights, contentH };
  };

  let chosenCols = Math.min(calCols, monthCount);
  let metrics = measureCalendarForCols(chosenCols);

  // For fixed 16:9 Reels, pick the column count (1..4) that maximizes rendered cell size inside availH.
  if (availH != null) {
    let bestScore = -1;
    for (let c = 1; c <= Math.min(4, monthCount); c++) {
      const m = measureCalendarForCols(c);
      const fitScale = m.contentH > availH ? availH / m.contentH : 1;
      const effCell = m.cellSize * fitScale;
      // Small preference bonus for matching the user's current calendar zoom if very close
      const bonus = c === chosenCols ? 1.04 : 1;
      if (effCell * bonus > bestScore) {
        bestScore = effCell * bonus;
        chosenCols = c;
        metrics = m;
      }
    }
  }

  const fitScale = availH != null && metrics.contentH > availH ? availH / metrics.contentH : 1;
  const effW = innerW * fitScale;
  const effH = metrics.contentH * fitScale;
  const originX = marginX + (innerW - effW) * 0.5;
  const originY = availH != null ? marginTop + (availH - effH) * 0.5 : marginTop;

  const colGap = metrics.colGap * fitScale;
  const rowGap = metrics.rowGap * fitScale;
  const monthW = metrics.monthW * fitScale;
  const cellSize = metrics.cellSize * fitScale;
  const cellGap = metrics.cellGap * fitScale;
  const lblH = metrics.lblH * fitScale;
  const dowH = metrics.dowH * fitScale;

  let curY = originY;
  const rowCount = Math.ceil(monthCount / chosenCols);
  for (let r = 0; r < rowCount; r++) {
    for (let c = 0; c < chosenCols; c++) {
      const m = months[r * chosenCols + c];
      if (!m) continue;
      const mx = originX + c * (monthW + colGap);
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
            showDayNum: metrics.showDayNums,
          });
        } else if (slot.kind === "empty") {
          emptyDays.push({
            x: cx,
            y: cy,
            size: cellSize,
            dayNum: slot.dayNum,
            showDayNum: metrics.showDayNums,
          });
        }
      }

      monthHeaders.push({
        label: m.label,
        x: mx,
        y: my + lblH * 0.72,
        width: monthW,
        showDow: metrics.showDow,
        dowY: my + lblH + dowH * 0.65,
        cellSize,
        cellGap,
        emptyDays,
      });
    }
    curY += metrics.rowHeights[r] * fitScale + rowGap;
  }

  const totalH = fixedH ?? Math.round(originY + effH + footerH + marginBottom);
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

/** Build a fine 45° diagonal hatch CanvasPattern scaled cleanly to the exported cell size. */
function createDiagonalHatchPattern(
  ctx: CanvasRenderingContext2D,
  palette: MultiplesExportPalette,
  cellSize: number,
): CanvasPattern | null {
  if (typeof document === "undefined") return null;
  // Match live SVG cell hatch ratio (7 / 214.55 ≈ 3.26% of cell size)
  const pitch = Math.max(4, Math.round(cellSize * 0.036 * 2) / 2);
  const tileSize = Math.max(8, Math.round(pitch * Math.SQRT2));
  const tile = document.createElement("canvas");
  tile.width = tileSize;
  tile.height = tileSize;
  const tctx = tile.getContext("2d");
  if (!tctx) return null;

  tctx.strokeStyle = palette.hatchStroke;
  tctx.globalAlpha = palette.hatchOpacity;
  tctx.lineWidth = Math.max(0.75, Math.min(2.2, cellSize * 0.0062));
  tctx.beginPath();
  // Seamless 45° diagonal tile
  tctx.moveTo(-tileSize * 0.25, tileSize * 0.75);
  tctx.lineTo(tileSize * 0.75, -tileSize * 0.25);
  tctx.moveTo(0, tileSize);
  tctx.lineTo(tileSize, 0);
  tctx.moveTo(tileSize * 0.25, tileSize * 1.25);
  tctx.lineTo(tileSize * 1.25, tileSize * 0.25);
  tctx.stroke();

  return ctx.createPattern(tile, "repeat");
}

/** Draw one complete export frame (Poster PNG at progress=1, or 16:9 MP4 Reel at any progress 0..1). */
export function drawExportSceneToCanvas(
  ctx: CanvasRenderingContext2D,
  scene: ExportScene,
  opts: {
    dataset: MultiplesDataset;
    renderer: DayCellRenderer;
    palette: MultiplesExportPalette;
    progress: number;
    handAlpha?: number;
    introAlpha?: number;
    clockReadout?: string | null;
    hatchPattern?: CanvasPattern | null;
  },
): void {
  const { dataset, renderer, palette, progress, handAlpha = 1, introAlpha = 1, clockReadout } = opts;
  const scale = scene.width / 1280;
  const hatch = opts.hatchPattern ?? createDiagonalHatchPattern(ctx, palette, scene.cellSize);

  // Paper backdrop
  ctx.save();
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, scene.width, scene.height);

  ctx.globalAlpha = Math.max(0, Math.min(1, introAlpha));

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
  if (scene.layout === "calendar") {
    const monoFont = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
    for (const mh of scene.monthHeaders) {
      ctx.save();
      ctx.fillStyle = palette.soft;
      ctx.globalAlpha = 0.72 * introAlpha;
      const lblPx = Math.max(8, Math.round((scene.effectiveCols >= 4 ? 9 : 10.5) * scale));
      ctx.font = `500 ${lblPx}px ${monoFont}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(mh.label, mh.x + 1, mh.y);

      if (mh.showDow) {
        ctx.globalAlpha = 0.42 * introAlpha;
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
        ctx.globalAlpha = 0.16 * introAlpha;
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
  const monoFont = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  for (const cell of scene.cells) {
    renderer.drawCanvasCell({
      ctx,
      x: cell.x,
      y: cell.y,
      size: cell.size,
      day: cell.day,
      dataset,
      scaleMode: "shared",
      progress,
      palette,
      hatchPattern: hatch,
      handAlpha,
    });
    if (cell.showDayNum && cell.dayNum != null) {
      ctx.save();
      ctx.fillStyle = palette.ink;
      ctx.globalAlpha = 0.34 * introAlpha;
      const numPx = Math.max(6.5, Math.round((scene.effectiveCols >= 2 ? 7 : 8) * scale));
      ctx.font = `400 ${numPx}px ${monoFont}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(String(cell.dayNum), cell.x + 3 * scale, cell.y + 2.5 * scale);
      ctx.restore();
    }
  }

  // Archival colophon footer + optional live sweep clock readout
  ctx.save();
  const ruleY = scene.footerY - Math.round(16 * scale);
  ctx.strokeStyle = palette.gridLine;
  ctx.lineWidth = Math.max(1, Math.round(scale));
  ctx.beginPath();
  ctx.moveTo(scene.marginX, ruleY);
  ctx.lineTo(scene.width - scene.marginX, ruleY);
  ctx.stroke();

  if (clockReadout != null && progress > 0 && progress < 1) {
    ctx.strokeStyle = palette.ink;
    ctx.globalAlpha = 0.55 * introAlpha;
    ctx.beginPath();
    ctx.moveTo(scene.marginX, ruleY);
    ctx.lineTo(scene.marginX + (scene.width - scene.marginX * 2) * progress, ruleY);
    ctx.stroke();
  }

  const colPx = Math.max(9.5, Math.round(10.5 * scale));
  ctx.font = `500 ${colPx}px ${monoFont}`;
  ctx.fillStyle = palette.soft;
  ctx.globalAlpha = 0.78 * introAlpha;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillText(scene.titleLeft, scene.marginX, scene.footerY);

  ctx.textAlign = "right";
  const rightText = clockReadout ? `${scene.metaRight}   ·   ${clockReadout}` : scene.metaRight;
  ctx.fillText(rightText, scene.width - scene.marginX, scene.footerY);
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
    mode: "poster",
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
    mode: "poster",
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
    progress: 1,
    handAlpha: 0,
  });

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to encode PNG poster"));
    }, "image/png");
  });
}

/** Smooth clock easing: gentle ramp in/out while preserving a crisp, watch-like steady sweep. */
export function easeSweepClock(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  const smooth = c * c * (3 - 2 * c);
  return c * 0.78 + smooth * 0.22;
}

/**
 * Record an automated 16:9 60fps MP4 (or WebM fallback) Reel driven by the active
 * renderer's signature `0 -> 1` entrance choreography.
 */
export async function recordMultiplesReel(opts: {
  dataset: MultiplesDataset;
  renderer: DayCellRenderer;
  layout: MultiplesLayout;
  calCols: ExportCalendarCols;
  gridZoom?: ExportGridZoom;
  isLight: boolean;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}): Promise<{ blob: Blob; ext: "mp4" | "webm"; formatLabel: "MP4" | "WebM"; filename: string }> {
  if (!isRecordingSupported()) {
    throw new Error("Video recording is not supported in this runtime");
  }
  const mime = pickTwitterMimeType(false);
  if (!mime) throw new Error("No supported video encoder found");

  const palette = getMultiplesExportPalette(opts.isLight);
  const gridZoom = opts.gridZoom ?? 2;
  const scene = computeExportScene({
    dataset: opts.dataset,
    renderer: opts.renderer,
    layout: opts.layout,
    calCols: opts.calCols,
    gridZoom,
    mode: "reel",
    width: EXPORT_WIDTH,
    height: EXPORT_HEIGHT,
  });

  const canvas = document.createElement("canvas");
  canvas.width = EXPORT_WIDTH;
  canvas.height = EXPORT_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable for reel export");

  const hatch = createDiagonalHatchPattern(ctx, palette, scene.cellSize);

  const INTRO_MS = 550;
  const SWEEP_MS = Math.max(1500, opts.renderer.entrance.reelDurationMs);
  const HAND_FADE_MS = 320;
  const HOLD_MS = 1400;
  const TOTAL_MS = INTRO_MS + SWEEP_MS + HAND_FADE_MS + HOLD_MS;

  const stream = canvas.captureStream(EXPORT_FPS);
  const recOpts: MediaRecorderOptions = { videoBitsPerSecond: EXPORT_VIDEO_BPS };
  if (mime.mimeType) recOpts.mimeType = mime.mimeType;
  const recorder = new MediaRecorder(stream, recOpts);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  // Paint initial poised frame before starting MediaRecorder
  drawExportSceneToCanvas(ctx, scene, {
    dataset: opts.dataset,
    renderer: opts.renderer,
    palette,
    progress: 0,
    handAlpha: 0,
    introAlpha: 0.4,
    clockReadout: opts.renderer.entrance.formatReadout?.(0) ?? null,
    hatchPattern: hatch,
  });

  return new Promise((resolve, reject) => {
    let rafId = 0;
    let settled = false;
    const cleanupStream = () => {
      if (rafId) cancelAnimationFrame(rafId);
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanupStream();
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
      cleanupStream();
      reject(new Error("Video encoder error"));
    };

    recorder.onstop = () => {
      if (settled) return;
      settled = true;
      opts.signal?.removeEventListener("abort", onAbort);
      cleanupStream();
      const blob = new Blob(chunks, { type: mime.mimeType || (mime.ext === "mp4" ? "video/mp4" : "video/webm") });
      resolve({
        blob,
        ext: mime.ext,
        formatLabel: mime.formatLabel,
        filename: buildMultiplesExportFilename({
          rendererId: opts.renderer.id,
          dataset: opts.dataset,
          layout: opts.layout,
          calCols: opts.calCols,
          gridZoom,
          isLight: opts.isLight,
          kind: "reel",
          ext: mime.ext,
        }),
      });
    };

    recorder.start(250);
    const startTs = performance.now();

    const step = (now: number) => {
      if (settled) return;
      const elapsed = now - startTs;
      const frac = Math.min(1, elapsed / TOTAL_MS);
      opts.onProgress?.(frac);

      let progress = 0;
      let handAlpha = 1;
      let introAlpha = 1;
      let clockReadout: string | null = null;

      if (elapsed < INTRO_MS) {
        introAlpha = 0.35 + 0.65 * (elapsed / INTRO_MS);
        progress = 0;
        handAlpha = 0;
        clockReadout = opts.renderer.entrance.formatReadout?.(0) ?? null;
      } else if (elapsed < INTRO_MS + SWEEP_MS) {
        const raw = (elapsed - INTRO_MS) / SWEEP_MS;
        progress = easeSweepClock(raw);
        handAlpha = 1;
        clockReadout = opts.renderer.entrance.formatReadout?.(progress) ?? null;
      } else if (elapsed < INTRO_MS + SWEEP_MS + HAND_FADE_MS) {
        progress = 1;
        handAlpha = 1 - (elapsed - INTRO_MS - SWEEP_MS) / HAND_FADE_MS;
        clockReadout = opts.renderer.entrance.formatReadout?.(1) ?? null;
      } else {
        progress = 1;
        handAlpha = 0;
        clockReadout = null;
      }

      drawExportSceneToCanvas(ctx, scene, {
        dataset: opts.dataset,
        renderer: opts.renderer,
        palette,
        progress,
        handAlpha,
        introAlpha,
        clockReadout,
        hatchPattern: hatch,
      });

      if (elapsed >= TOTAL_MS) {
        if (recorder.state !== "inactive") {
          recorder.stop();
        }
        return;
      }
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
  });
}

/** Save an exported Poster (PNG/SVG) or Reel (MP4/WebM) using Buzz's native Save dialog with browser fallback. */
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
