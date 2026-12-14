// Small Multiples Heatmap uses five-minute chat counts at every zoom level.
// Grid stacks one strip per day. Calendar and detail views arrange 288 slots in 18 × 16 cells.
// Days without five-minute data retain their original 96 quarter-hour counts.
import { React } from "./react";
import {
  formatMinuteClock,
  formatWeekdayShortDate,
  reach,
  type MinimalCalendarMonth,
  type MultiplesDataset,
  type MultiplesDay,
  type MultiplesDetailTier,
  type MultiplesScaleMode,
} from "./art-multiples-model";
import {
  MultiplesLegendSwatch,
  type DayCellCanvasContext,
  type DayCellLegendItem,
  type DayCellRenderContext,
  type DayCellRenderer,
  type DayCellSvgExportContext,
  type DayDetailRenderContext,
  type DayRowCanvasContext,
  type DayRowSvgExportContext,
} from "./art-multiples-renderers";

export type HeatmapResolutionId = "30m" | "15m" | "10m" | "5m";

export type HeatmapResolutionSpec = {
  readonly id: HeatmapResolutionId;
  readonly minutes: number;
  readonly cols: number;
  readonly rows: number;
  readonly slots: number;
  readonly label: string;
  readonly colTicks: readonly { col: number; label: string }[];
};

export const HEAT_RESOLUTIONS: Record<HeatmapResolutionId, HeatmapResolutionSpec> = {
  "30m": {
    id: "30m",
    minutes: 30,
    cols: 6,
    rows: 8,
    slots: 48,
    label: "30m",
    colTicks: [
      { col: 0, label: "+0h" },
      { col: 2, label: "+1h" },
      { col: 4, label: "+2h" },
      { col: 6, label: "+3h" },
    ],
  },
  "15m": {
    id: "15m",
    minutes: 15,
    cols: 12,
    rows: 8,
    slots: 96,
    label: "15m",
    colTicks: [
      { col: 0, label: "+0h" },
      { col: 4, label: "+1h" },
      { col: 8, label: "+2h" },
      { col: 12, label: "+3h" },
    ],
  },
  "10m": {
    id: "10m",
    minutes: 10,
    cols: 12,
    rows: 12,
    slots: 144,
    label: "10m",
    colTicks: [
      { col: 0, label: "+0m" },
      { col: 6, label: "+1h" },
      { col: 12, label: "+2h" },
    ],
  },
  "5m": {
    id: "5m",
    minutes: 5,
    cols: 18,
    rows: 16,
    slots: 288,
    label: "5m",
    colTicks: [
      { col: 0, label: "+0m" },
      { col: 6, label: "+30m" },
      { col: 12, label: "+60m" },
      { col: 18, label: "+90m" },
    ],
  },
};

export const HEAT_COLS = 12;
export const HEAT_ROWS = 8;
export const HEAT_LEVELS = 13; // 0 = zero messages, 1..12 = active intensity stops

// 288 is evenly divisible by 6, 8, 12, 16, and 18 -> exact integer coordinates at every zoom tier.
const VIEW_SIZE = 288;

// Strictly luminance-monotonic 13-stop perceptual thermal/risograph ramp (dark mode: dark -> bright).
export const HEAT_RAMP_DARK: readonly string[] = [
  "#0b0d14", // 0: zero messages
  "#161830", // 1
  "#281d48", // 2
  "#432259", // 3
  "#65275d", // 4
  "#8a2e58", // 5
  "#af3c4b", // 6
  "#cf543c", // 7
  "#e57633", // 8
  "#f19b36", // 9
  "#f7bf4b", // 10
  "#fce077", // 11
  "#fff5c0", // 12: peak
];

// Strictly luminance-monotonic 13-stop archival ink ramp (light mode: warm paper -> deep indigo).
export const HEAT_RAMP_LIGHT: readonly string[] = [
  "#f4f0e6", // 0: zero messages
  "#efe3c8", // 1
  "#edd19e", // 2
  "#ebb874", // 3
  "#e69952", // 4
  "#dc763f", // 5
  "#cb533b", // 6
  "#b13946", // 7
  "#8f2852", // 8
  "#6a2059", // 9
  "#471d55", // 10
  "#2b1947", // 11
  "#161230", // 12: peak
];

export function getHeatRamp(isLight: boolean): readonly string[] {
  return isLight ? HEAT_RAMP_LIGHT : HEAT_RAMP_DARK;
}

/** Pick the honest time-block resolution for a zoom tier given whether 5-minute data is available. */
export function resolveHeatResolution(
  detailTier: MultiplesDetailTier = 3,
  hasFineSlots = true,
): HeatmapResolutionSpec {
  if (detailTier <= 0) return HEAT_RESOLUTIONS["30m"];
  if (detailTier === 1) return HEAT_RESOLUTIONS["15m"];
  if (!hasFineSlots) return HEAT_RESOLUTIONS["15m"];
  return detailTier === 2 ? HEAT_RESOLUTIONS["10m"] : HEAT_RESOLUTIONS["5m"];
}

/**
 * Map a raw kind: 9 message count onto stop `0..12`:
 * - `0` strictly means zero chat messages in that time block
 * - `1..12` maps `sqrt(clamp(count / ceiling, 0, 1))` evenly across 12 active chromatic stops
 */
export function heatLevelForCount(count: number, ceiling: number): number {
  if (count <= 0) return 0;
  const t = reach(count, Math.max(1, ceiling));
  return 1 + Math.min(HEAT_LEVELS - 2, Math.floor(t * (HEAT_LEVELS - 1 - 1e-6)));
}

export type HeatmapGridData = {
  readonly spec: HeatmapResolutionSpec;
  readonly ceiling: number;
  readonly levels: Uint8Array;
  readonly counts: readonly number[];
  readonly busiestIndex: number;
  readonly busiestCount: number;
};

export function buildHeatmapGrid(
  day: MultiplesDay,
  dataset: MultiplesDataset,
  scaleMode: MultiplesScaleMode,
  detailTier: MultiplesDetailTier = 3,
): HeatmapGridData {
  // Check 5-minute data per day so a single legacy 15m cached day never downgrades the rest of the quilt or Flipbook.
  const canUseFine = day.raw5mTotal != null && day.raw10mTotal != null;
  const spec = resolveHeatResolution(detailTier, canUseFine);

  let counts: readonly number[];
  let globalCeiling: number;
  let dayCeiling: number;

  if (spec.id === "5m" && day.raw5mTotal) {
    counts = day.raw5mTotal;
    globalCeiling = dataset.globalRaw5mScale;
    dayCeiling = day.peak5mRaw;
  } else if (spec.id === "10m" && day.raw10mTotal) {
    counts = day.raw10mTotal;
    globalCeiling = dataset.globalRaw10mScale;
    dayCeiling = day.peak10mRaw;
  } else if (spec.id === "30m") {
    counts = day.raw30mTotal;
    globalCeiling = dataset.globalRaw30mScale;
    dayCeiling = day.peak30mRaw;
  } else {
    counts = day.rawSlotTotal;
    globalCeiling = dataset.globalRawSlotScale;
    dayCeiling = day.busiestSlotRaw;
  }

  const ceiling = Math.max(1, scaleMode === "per-day" ? dayCeiling : globalCeiling);
  const levels = new Uint8Array(spec.slots);
  let busiestIndex = 0;
  let busiestCount = 0;

  for (let i = 0; i < spec.slots; i++) {
    const c = counts[i] ?? 0;
    levels[i] = heatLevelForCount(c, ceiling);
    if (c > busiestCount) {
      busiestCount = c;
      busiestIndex = i;
    }
  }

  return { spec, ceiling, levels, counts, busiestIndex, busiestCount };
}

/** Batch non-zero cells by stop level into single SVG paths (`<= 12` paths per day). */
function batchHeatLevelPaths(levels: Uint8Array, spec: HeatmapResolutionSpec): string[] {
  const cellW = VIEW_SIZE / spec.cols;
  const cellH = VIEW_SIZE / spec.rows;
  const byLevel = new Array<string>(HEAT_LEVELS).fill("");
  for (let i = 0; i < spec.slots; i++) {
    const lvl = levels[i];
    if (lvl <= 0) continue;
    const row = Math.floor(i / spec.cols);
    const col = i % spec.cols;
    byLevel[lvl] += `M${col * cellW} ${row * cellH}h${cellW}v${cellH}h${-cellW}Z`;
  }
  return byLevel;
}

const HEATMAP_LEGEND_ITEMS: readonly DayCellLegendItem[] = [
  {
    label: "Quiet",
    trailingLabel: "Peak",
    swatch: "heat-scale",
    stopsDark: HEAT_RAMP_DARK,
    stopsLight: HEAT_RAMP_LIGHT,
  },
];

// Enlarged Day Inspector layout (390 × 390 SVG with exact 288 × 288 quilt plate).
const DETAIL_SIZE = 390;
const DETAIL_PLATE_X = 56;
const DETAIL_PLATE_Y = 46;
const DETAIL_PLATE_SIZE = VIEW_SIZE; // 288
const DETAIL_ROW_LABELS = ["00", "03", "06", "09", "12", "15", "18", "21"] as const;

export const HEATMAP_STACK_ROW_HEIGHT_PX: Record<MultiplesDetailTier, number> = {
  0: 4,
  1: 8,
  2: 14,
  3: 24,
};

export const heatmapCellRenderer: DayCellRenderer = {
  id: "heatmap",
  title: "Heatmap",
  subtitle: "24h 5-minute kind: 9 chat heatmap quilt (18×16 blocks/day)",
  legendSummary: "Chat messages (kind: 9) per 5-minute block · 18×16 grid/day",
  legendItems: HEATMAP_LEGEND_ITEMS,
  fullBleed: true,
  borderless: true,
  canvasQuilt: true,
  stackedGrid: true,
  stackedRowHeightPx: HEATMAP_STACK_ROW_HEIGHT_PX,
  hoverOnlyCalDays: true,
  hideAuthorSplit: true,

  renderKey(_defsId, opts) {
    const item = HEATMAP_LEGEND_ITEMS[0];
    const spec = resolveHeatResolution(opts?.detailTier ?? 3, opts?.dataset?.hasFineSlots ?? true);
    return (
      <span
        className="bv-mult-key"
        aria-label={`Legend: ${spec.label} chat message blocks from quiet to peak`}
      >
        <span className="bv-mult-key-res" title={`${spec.cols} × ${spec.rows} grid (${spec.label} blocks)`}>
          {spec.label}
        </span>
        <span className="bv-mult-key-item">
          <span>{item.label}</span>
          <MultiplesLegendSwatch swatch="heat-scale" item={item} />
          <span>{item.trailingLabel}</span>
        </span>
      </span>
    );
  },

  renderCell({ day, dataset, scaleMode, detailTier = 3 }: DayCellRenderContext) {
    const { spec, levels } = buildHeatmapGrid(day, dataset, scaleMode, detailTier);
    const byLevel = batchHeatLevelPaths(levels, spec);

    return (
      <svg
        className="bv-mult-cell-svg"
        viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        data-heat-res={spec.id}
        aria-hidden
      >
        <rect className="bv-heat-0" x={0} y={0} width={VIEW_SIZE} height={VIEW_SIZE} />
        {byLevel.map((d, lvl) =>
          lvl > 0 && d ? <path key={lvl} className={`bv-heat-${lvl}`} d={d} /> : null,
        )}
      </svg>
    );
  },

  renderDetail({ day, dataset, scaleMode }: DayDetailRenderContext) {
    // Inspector always renders at the finest available resolution (5m when present, else 15m).
    const { spec, levels, counts, busiestIndex, busiestCount } = buildHeatmapGrid(day, dataset, scaleMode, 3);
    const cellW = DETAIL_PLATE_SIZE / spec.cols;
    const cellH = DETAIL_PLATE_SIZE / spec.rows;
    const peakRow = Math.floor(busiestIndex / spec.cols);
    const peakCol = busiestIndex % spec.cols;

    return (
      <svg
        className="bv-mult-detail-svg"
        viewBox={`0 0 ${DETAIL_SIZE} ${DETAIL_SIZE}`}
        data-heat-res={spec.id}
        role="img"
        aria-label={`24-hour ${spec.label} chat message heatmap for ${day.dayKey}: ${day.totalCount.toLocaleString()} messages`}
      >
        {/* Top row-span column markers */}
        {spec.colTicks.map(({ col, label }) => {
          const tx = DETAIL_PLATE_X + col * cellW;
          return (
            <g key={col}>
              <line
                className="bv-heat-detail-tick"
                x1={tx}
                y1={DETAIL_PLATE_Y - 8}
                x2={tx}
                y2={DETAIL_PLATE_Y - 2}
              />
              <text
                className="bv-mult-detail-hour"
                x={tx}
                y={DETAIL_PLATE_Y - 13}
                textAnchor={col === 0 ? "start" : col === spec.cols ? "end" : "middle"}
              >
                {label}
              </text>
            </g>
          );
        })}

        {/* Left 3-hour landmarks (00..21) aligned exactly to row boundaries in both 18×16 (5m) and 12×8 (15m) */}
        {DETAIL_ROW_LABELS.map((label, bandIdx) => (
          <text
            key={label}
            className="bv-mult-detail-hour"
            x={DETAIL_PLATE_X - 10}
            y={DETAIL_PLATE_Y + bandIdx * (DETAIL_PLATE_SIZE / 8) + 10}
            textAnchor="end"
          >
            {label}
          </text>
        ))}

        {/* Borderless quilt plate of touching blocks */}
        <g transform={`translate(${DETAIL_PLATE_X} ${DETAIL_PLATE_Y})`} shapeRendering="crispEdges">
          <rect className="bv-heat-0" x={0} y={0} width={DETAIL_PLATE_SIZE} height={DETAIL_PLATE_SIZE} />
          {Array.from({ length: spec.slots }, (_, idx) => {
            const row = Math.floor(idx / spec.cols);
            const col = idx % spec.cols;
            const lvl = levels[idx];
            const count = counts[idx] ?? 0;
            const startLabel = formatMinuteClock(idx * spec.minutes);
            const endLabel = formatMinuteClock((idx + 1) * spec.minutes);
            return (
              <rect
                key={idx}
                className={`bv-heat-${lvl}`}
                x={col * cellW}
                y={row * cellH}
                width={cellW}
                height={cellH}
              >
                <title>
                  {`${startLabel} – ${endLabel} · ${count.toLocaleString()} chat ${count === 1 ? "msg" : "msgs"}`}
                </title>
              </rect>
            );
          })}
        </g>

        {/* Subtle peak block outline in Inspector only */}
        {busiestCount > 0 && (
          <rect
            className="bv-heat-detail-peak"
            x={DETAIL_PLATE_X + peakCol * cellW + 1}
            y={DETAIL_PLATE_Y + peakRow * cellH + 1}
            width={Math.max(2, cellW - 2)}
            height={Math.max(2, cellH - 2)}
          />
        )}

        <text
          className="bv-mult-detail-hour"
          x={DETAIL_PLATE_X + DETAIL_PLATE_SIZE * 0.5}
          y={DETAIL_PLATE_Y + DETAIL_PLATE_SIZE + 24}
          textAnchor="middle"
        >
          {`${spec.cols} × ${spec.rows} · ${spec.label} chat blocks · left → right, top → bottom`}
        </text>
      </svg>
    );
  },

  drawCanvasCell({
    ctx,
    x,
    y,
    size,
    day,
    dataset,
    scaleMode,
    palette,
    detail = false,
    detailTier,
  }: DayCellCanvasContext) {
    const ramp = getHeatRamp(palette.isLight);
    const tier: MultiplesDetailTier = detail ? 3 : (detailTier ?? 3);
    const { spec, levels } = buildHeatmapGrid(day, dataset, scaleMode, tier);

    const inset = detail ? Math.round(size * 0.075) : 0;
    const ox = x + inset;
    const oy = y + inset;
    const plateSize = size - inset * 2;

    // Snap grid boundaries to exact device pixels so micro-cells never split or leave hairlines
    // at any DPR (1x / 2x / 3x) or canvas transform scale.
    const tScale =
      typeof ctx.getTransform === "function" ? Math.max(1, Math.abs(ctx.getTransform().a) || 1) : 1;
    const snap = (v: number) => Math.round(v * tScale) / tScale;

    const colEdges = new Float64Array(spec.cols + 1);
    for (let c = 0; c <= spec.cols; c++) {
      colEdges[c] = snap(ox + (c / spec.cols) * plateSize);
    }
    const rowEdges = new Float64Array(spec.rows + 1);
    for (let r = 0; r <= spec.rows; r++) {
      rowEdges[r] = snap(oy + (r / spec.rows) * plateSize);
    }

    ctx.save();
    ctx.fillStyle = ramp[0];
    ctx.fillRect(
      colEdges[0],
      rowEdges[0],
      colEdges[spec.cols] - colEdges[0],
      rowEdges[spec.rows] - rowEdges[0],
    );

    for (let i = 0; i < spec.slots; i++) {
      const lvl = levels[i];
      if (lvl <= 0) continue;
      const row = Math.floor(i / spec.cols);
      const col = i % spec.cols;
      ctx.fillStyle = ramp[lvl];
      ctx.fillRect(
        colEdges[col],
        rowEdges[row],
        colEdges[col + 1] - colEdges[col],
        rowEdges[row + 1] - rowEdges[row],
      );
    }

    // Subtle outside-plate 24h row markers on large Flipbook hero cards only
    if (detail) {
      const monoFont = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
      const lblPx = Math.round(Math.max(10, size * 0.017));
      ctx.font = `400 ${lblPx}px ${monoFont}`;
      ctx.fillStyle = palette.soft;
      ctx.globalAlpha = 0.45;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      const quarterRow = spec.rows / 4;
      const rowMarks: readonly [number, string][] = [
        [0, "00"],
        [quarterRow, "06"],
        [quarterRow * 2, "12"],
        [quarterRow * 3, "18"],
      ];
      for (const [r, label] of rowMarks) {
        const ri = Math.round(r);
        const my = rowEdges[ri] + (rowEdges[Math.min(spec.rows, ri + 1)] - rowEdges[ri]) * 0.5;
        ctx.fillText(label, colEdges[0] - Math.round(size * 0.016), my);
      }
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(
        `${spec.label.toUpperCase()} CHAT BLOCKS (KIND 9)`,
        (colEdges[0] + colEdges[spec.cols]) * 0.5,
        rowEdges[0] - Math.round(size * 0.016),
      );
    }

    ctx.restore();
  },

  renderSvgExportCell({
    x,
    y,
    size,
    day,
    dataset,
    scaleMode,
    palette,
    detailTier = 3,
  }: DayCellSvgExportContext) {
    const ramp = getHeatRamp(palette.isLight);
    const { spec, levels } = buildHeatmapGrid(day, dataset, scaleMode, detailTier);

    const colEdges = new Array<number>(spec.cols + 1);
    for (let c = 0; c <= spec.cols; c++) {
      colEdges[c] = x + (c / spec.cols) * size;
    }
    const rowEdges = new Array<number>(spec.rows + 1);
    for (let r = 0; r <= spec.rows; r++) {
      rowEdges[r] = y + (r / spec.rows) * size;
    }

    const byLevel = new Array<string>(HEAT_LEVELS).fill("");
    for (let i = 0; i < spec.slots; i++) {
      const lvl = levels[i];
      if (lvl <= 0) continue;
      const row = Math.floor(i / spec.cols);
      const col = i % spec.cols;
      const x0 = colEdges[col];
      const y0 = rowEdges[row];
      const w = colEdges[col + 1] - x0;
      const h = rowEdges[row + 1] - y0;
      byLevel[lvl] += `M${x0.toFixed(2)} ${y0.toFixed(2)}h${w.toFixed(2)}v${h.toFixed(2)}h${(-w).toFixed(2)}Z`;
    }

    const out: string[] = [
      `<g shape-rendering="crispEdges">`,
      `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${size.toFixed(2)}" height="${size.toFixed(2)}" fill="${ramp[0]}"/>`,
    ];
    for (let lvl = 1; lvl < HEAT_LEVELS; lvl++) {
      if (byLevel[lvl]) {
        out.push(`<path fill="${ramp[lvl]}" d="${byLevel[lvl]}"/>`);
      }
    }
    out.push(`</g>`);
    return out.join("");
  },

  drawCanvasRow({
    ctx,
    x,
    y,
    width,
    height,
    day,
    dataset,
    scaleMode,
    palette,
    detailTier = 3,
  }: DayRowCanvasContext) {
    const ramp = getHeatRamp(palette.isLight);
    const { spec, levels } = buildHeatmapGrid(day, dataset, scaleMode, detailTier);
    const slots = spec.slots;

    const tScale =
      typeof ctx.getTransform === "function" ? Math.max(1, Math.abs(ctx.getTransform().a) || 1) : 1;
    const snap = (v: number) => Math.round(v * tScale) / tScale;

    const y0 = snap(y);
    const y1 = snap(y + height);
    const rowH = y1 - y0;
    if (rowH <= 0) return;

    const colEdges = new Float64Array(slots + 1);
    for (let c = 0; c <= slots; c++) {
      colEdges[c] = snap(x + (c / slots) * width);
    }

    ctx.save();
    ctx.fillStyle = ramp[0];
    ctx.fillRect(colEdges[0], y0, colEdges[slots] - colEdges[0], rowH);

    for (let i = 0; i < slots; i++) {
      const lvl = levels[i];
      if (lvl <= 0) continue;
      const rx = colEdges[i];
      const rw = colEdges[i + 1] - rx;
      if (rw > 0) {
        ctx.fillStyle = ramp[lvl];
        ctx.fillRect(rx, y0, rw, rowH);
      }
    }
    ctx.restore();
  },

  renderSvgExportRow({
    x,
    y,
    width,
    height,
    day,
    dataset,
    scaleMode,
    palette,
    detailTier = 3,
  }: DayRowSvgExportContext) {
    const ramp = getHeatRamp(palette.isLight);
    const { spec, levels } = buildHeatmapGrid(day, dataset, scaleMode, detailTier);
    const slots = spec.slots;

    const colEdges = new Array<number>(slots + 1);
    for (let c = 0; c <= slots; c++) {
      colEdges[c] = x + (c / slots) * width;
    }

    const byLevel = new Array<string>(HEAT_LEVELS).fill("");
    let i = 0;
    while (i < slots) {
      const lvl = levels[i];
      if (lvl <= 0) {
        i++;
        continue;
      }
      let end = i + 1;
      while (end < slots && levels[end] === lvl) end++;
      const x0 = colEdges[i];
      const w = colEdges[end] - x0;
      byLevel[lvl] += `M${x0.toFixed(2)} ${y.toFixed(2)}h${w.toFixed(2)}v${height.toFixed(2)}h${(-w).toFixed(2)}Z`;
      i = end;
    }

    const out: string[] = [
      `<g shape-rendering="crispEdges">`,
      `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${width.toFixed(2)}" height="${height.toFixed(2)}" fill="${ramp[0]}"/>`,
    ];
    for (let lvl = 1; lvl < HEAT_LEVELS; lvl++) {
      if (byLevel[lvl]) {
        out.push(`<path fill="${ramp[lvl]}" d="${byLevel[lvl]}"/>`);
      }
    }
    out.push(`</g>`);
    return out.join("");
  },
};

// ---------------------------------------------------------------------------
// Pixel-exact Retina <canvas> Quilt Renderers (Grid Wall & Calendar Month)
// Eliminates CSS Grid + per-cell SVG subpixel splitting ("false borders") across
// every panel width, zoom tier, and devicePixelRatio in both WKWebView & Chromium.
// ---------------------------------------------------------------------------

// Stacked 1-day-per-row Grid: 128 days per canvas band stays well below WebKit's height cap
// even at Zoom 3 (128 * 24px = 3072px CSS) and keeps exact integer heights at DPR 1/1.25/1.5/2/3.
const STACK_ROWS_PER_BAND = 128;

/**
 * Paint one day as a single horizontal 24-hour strip (`00:00 → 24:00`) of consecutive time blocks
 * inside exact integer device-pixel bounds `[x0, x1) × [y0, y1)`.
 */
export function drawHeatmapDayRowDeviceRect(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  day: MultiplesDay,
  dataset: MultiplesDataset,
  scaleMode: MultiplesScaleMode,
  detailTier: MultiplesDetailTier,
  ramp: readonly string[],
  colEdgesCache?: Map<number, Int32Array>,
): void {
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return;

  const { spec, levels } = buildHeatmapGrid(day, dataset, scaleMode, detailTier);
  const slots = spec.slots;

  if (w < slots) {
    const scratch = getScratchMicroSurface(slots, 1);
    if (scratch) {
      scratch.ctx.fillStyle = ramp[0];
      scratch.ctx.fillRect(0, 0, slots, 1);
      for (let i = 0; i < slots; i++) {
        const lvl = levels[i];
        if (lvl <= 0) continue;
        scratch.ctx.fillStyle = ramp[lvl];
        scratch.ctx.fillRect(i, 0, 1, 1);
      }
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
      ctx.drawImage(scratch.canvas, 0, 0, slots, 1, x0, y0, w, h);
      ctx.restore();
      return;
    }
  }

  let colEdges = colEdgesCache?.get(slots);
  if (!colEdges) {
    colEdges = new Int32Array(slots + 1);
    for (let c = 0; c <= slots; c++) {
      colEdges[c] = Math.round(x0 + (c / slots) * w);
    }
    colEdgesCache?.set(slots, colEdges);
  }

  ctx.fillStyle = ramp[0];
  ctx.fillRect(x0, y0, w, h);

  for (let i = 0; i < slots; i++) {
    const lvl = levels[i];
    if (lvl <= 0) continue;
    const rx = colEdges[i];
    const rw = colEdges[i + 1] - rx;
    if (rw > 0) {
      ctx.fillStyle = ramp[lvl];
      ctx.fillRect(rx, y0, rw, h);
    }
  }
}

// Reusable tiny offscreen canvas for area-averaged downsampling when a day tile is narrower
// than the micro-grid in device pixels (e.g., 1x non-Retina monitor in narrow 4-col Calendar).
let scratchMicroCanvas: HTMLCanvasElement | null = null;
let scratchMicroCtx: CanvasRenderingContext2D | null = null;

function getScratchMicroSurface(cols: number, rows: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  if (typeof document === "undefined") return null;
  if (!scratchMicroCanvas) {
    scratchMicroCanvas = document.createElement("canvas");
    scratchMicroCtx = scratchMicroCanvas.getContext("2d");
  }
  if (!scratchMicroCanvas || !scratchMicroCtx) return null;
  if (scratchMicroCanvas.width !== cols || scratchMicroCanvas.height !== rows) {
    scratchMicroCanvas.width = cols;
    scratchMicroCanvas.height = rows;
  }
  return { canvas: scratchMicroCanvas, ctx: scratchMicroCtx };
}

/** Paint one day's borderless heatmap quilt inside exact integer device-pixel bounds `[x0, x1) × [y0, y1)`. */
export function drawHeatmapDayDeviceRect(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  day: MultiplesDay,
  dataset: MultiplesDataset,
  scaleMode: MultiplesScaleMode,
  detailTier: MultiplesDetailTier,
  ramp: readonly string[],
): void {
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return;

  const { spec, levels } = buildHeatmapGrid(day, dataset, scaleMode, detailTier);

  // When a day tile is smaller than `spec.cols × spec.rows` device pixels, draw 1:1 into
  // the tiny scratch surface and scale smoothly so no 5-minute spike drops out to 0px.
  if (w < spec.cols || h < spec.rows) {
    const scratch = getScratchMicroSurface(spec.cols, spec.rows);
    if (scratch) {
      scratch.ctx.fillStyle = ramp[0];
      scratch.ctx.fillRect(0, 0, spec.cols, spec.rows);
      for (let i = 0; i < spec.slots; i++) {
        const lvl = levels[i];
        if (lvl <= 0) continue;
        scratch.ctx.fillStyle = ramp[lvl];
        scratch.ctx.fillRect(i % spec.cols, Math.floor(i / spec.cols), 1, 1);
      }
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
      ctx.drawImage(scratch.canvas, 0, 0, spec.cols, spec.rows, x0, y0, w, h);
      ctx.restore();
      return;
    }
  }

  const microColEdges = new Int32Array(spec.cols + 1);
  for (let c = 0; c <= spec.cols; c++) {
    microColEdges[c] = Math.round(x0 + (c / spec.cols) * w);
  }
  const microRowEdges = new Int32Array(spec.rows + 1);
  for (let r = 0; r <= spec.rows; r++) {
    microRowEdges[r] = Math.round(y0 + (r / spec.rows) * h);
  }

  ctx.fillStyle = ramp[0];
  ctx.fillRect(x0, y0, w, h);

  for (let i = 0; i < spec.slots; i++) {
    const lvl = levels[i];
    if (lvl <= 0) continue;
    const row = Math.floor(i / spec.cols);
    const col = i % spec.cols;
    const rx = microColEdges[col];
    const ry = microRowEdges[row];
    const rw = microColEdges[col + 1] - rx;
    const rh = microRowEdges[row + 1] - ry;
    if (rw > 0 && rh > 0) {
      ctx.fillStyle = ramp[lvl];
      ctx.fillRect(rx, ry, rw, rh);
    }
  }
}

function useContainerWidth(ref: React.RefObject<HTMLDivElement | null>, fallbackPx: number): number {
  const [width, setWidth] = React.useState<number>(fallbackPx);

  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [ref]);

  return width > 0 ? width : fallbackPx;
}

function useHostLightTheme(ref: React.RefObject<HTMLDivElement | null>): boolean {
  const [isLight, setIsLight] = React.useState<boolean>(false);

  React.useEffect(() => {
    const host = ref.current?.closest("[data-bv-theme]");
    if (!host) return;
    const sync = () => setIsLight(host.getAttribute("data-bv-theme") === "light");
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(host, { attributes: true, attributeFilter: ["data-bv-theme"] });
    return () => mo.disconnect();
  }, [ref]);

  return isLight;
}

function useCurrentDpr(): number {
  const readDpr = () =>
    typeof window !== "undefined" ? Math.max(1, Math.min(3, window.devicePixelRatio || 1)) : 1;
  const [dpr, setDpr] = React.useState<number>(readDpr);

  React.useEffect(() => {
    const sync = () => setDpr(readDpr());
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  return dpr;
}

type WallBandProps = {
  days: readonly MultiplesDay[];
  dataset: MultiplesDataset;
  startRow: number;
  bandRows: number;
  widthCss: number;
  rowHeightPx: number;
  dpr: number;
  isLight: boolean;
  detailTier: MultiplesDetailTier;
};

function HeatmapWallBand({
  days,
  dataset,
  startRow,
  bandRows,
  widthCss,
  rowHeightPx,
  dpr,
  isLight,
  detailTier,
}: WallBandProps) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const cssHeight = bandRows * rowHeightPx;

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const pxW = Math.max(1, Math.round(widthCss * dpr));
    const pxH = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }

    const ramp = getHeatRamp(isLight);
    const dayRowEdges = new Int32Array(bandRows + 1);
    for (let dr = 0; dr <= bandRows; dr++) {
      dayRowEdges[dr] = Math.round((dr / bandRows) * pxH);
    }
    const colEdgesCache = new Map<number, Int32Array>();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pxW, pxH);

    for (let dr = 0; dr < bandRows; dr++) {
      const idx = startRow + dr;
      if (idx >= days.length) break;
      drawHeatmapDayRowDeviceRect(
        ctx,
        0,
        dayRowEdges[dr],
        pxW,
        dayRowEdges[dr + 1],
        days[idx],
        dataset,
        "shared",
        detailTier,
        ramp,
        colEdgesCache,
      );
    }

    ctx.restore();
  }, [days, dataset, startRow, bandRows, widthCss, cssHeight, dpr, isLight, detailTier]);

  return (
    <canvas
      ref={canvasRef}
      className="bv-mult-quilt-canvas"
      style={{ width: "100%", height: `${cssHeight}px` }}
      aria-hidden
    />
  );
}

// The canvas paints the data. Only the previously selected and newly selected
// buttons need to reformat their labels when selection changes.
function HeatmapDayButton({ day, dayNum, detailTier, selected, onToggleDay }: {
  day: MultiplesDay;
  dayNum?: number;
  detailTier: MultiplesDetailTier;
  selected: boolean;
  onToggleDay: (key: string) => void;
}) {
  const date = formatWeekdayShortDate(day.start);
  const count = day.totalCount.toLocaleString();
  const spec = resolveHeatResolution(detailTier, day.raw5mTotal != null && day.raw10mTotal != null);
  return (
    <button
      type="button"
      className={`bv-mult-cell ${dayNum == null ? "wall" : "cal"}${selected ? " selected" : ""}`}
      aria-label={`${date}, ${count} messages`}
      aria-pressed={selected}
      data-day-key={day.dayKey}
      data-heat-res={spec.id}
      onClick={() => onToggleDay(day.dayKey)}
      title={`${date}${day.isToday ? " (Today)" : ""} · ${count} messages`}
    >
      {dayNum != null && <span className="bv-mult-cal-day">{dayNum}</span>}
    </button>
  );
}

export type HeatmapCanvasWallProps = {
  dataset: MultiplesDataset;
  rendererTitle: string;
  gridZoom: MultiplesDetailTier;
  minCellPx: number;
  detailTier: MultiplesDetailTier;
  selectedIdx: number | null;
  onToggleDay: (dayKey: string) => void;
};

export function HeatmapCanvasWall({
  dataset,
  rendererTitle,
  gridZoom,
  detailTier,
  selectedIdx,
  onToggleDay,
}: HeatmapCanvasWallProps) {
  const wallRef = React.useRef<HTMLDivElement>(null);
  const widthCss = useContainerWidth(wallRef, 576);
  const isLight = useHostLightTheme(wallRef);
  const dpr = useCurrentDpr();

  const rowHeightPx = HEATMAP_STACK_ROW_HEIGHT_PX[gridZoom];
  const totalRows = dataset.days.length;
  const totalHeightPx = totalRows * rowHeightPx;
  const spec = resolveHeatResolution(detailTier, dataset.hasFineSlots);
  const Cell = React.useMemo(() => React.memo(HeatmapDayButton), []);

  const bands: Array<{ startRow: number; bandRows: number }> = [];
  for (let startRow = 0; startRow < totalRows; startRow += STACK_ROWS_PER_BAND) {
    bands.push({
      startRow,
      bandRows: Math.min(STACK_ROWS_PER_BAND, totalRows - startRow),
    });
  }

  return (
    <div
      ref={wallRef}
      className={`bv-mult-wall bv-mult-wall-canvas is-stacked zoom-${gridZoom}`}
      data-zoom={gridZoom}
      data-heat-res={spec.id}
      data-stack-rows={totalRows}
      role="grid"
      aria-label={`${rendererTitle} daily stacked rows`}
    >
      <div className="bv-mult-stack-axis" aria-hidden>
        <span className="bv-mult-stack-tick at-start">00</span>
        <span className="bv-mult-stack-tick" style={{ left: "25%" }}>06</span>
        <span className="bv-mult-stack-tick" style={{ left: "50%" }}>12</span>
        <span className="bv-mult-stack-tick" style={{ left: "75%" }}>18</span>
        <span className="bv-mult-stack-tick at-end">24</span>
      </div>
      <div className="bv-mult-stack-body" style={{ height: `${totalHeightPx}px` }}>
        <div className="bv-mult-quilt-bands" aria-hidden>
          {bands.map((b) => (
            <HeatmapWallBand
              key={b.startRow}
              days={dataset.days}
              dataset={dataset}
              startRow={b.startRow}
              bandRows={b.bandRows}
              widthCss={widthCss}
              rowHeightPx={rowHeightPx}
              dpr={dpr}
              isLight={isLight}
              detailTier={detailTier}
            />
          ))}
        </div>
        <div
          className="bv-mult-wall-hit is-stacked"
          style={{
            gridTemplateColumns: "minmax(0, 1fr)",
            gridAutoRows: `${rowHeightPx}px`,
          }}
        >
          {dataset.days.map((day) => (
            <Cell
              key={day.dayKey}
              day={day}
              detailTier={detailTier}
              selected={selectedIdx === day.index}
              onToggleDay={onToggleDay}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export type HeatmapCanvasCalendarMonthProps = {
  month: MinimalCalendarMonth;
  dowLabels: readonly string[];
  dataset: MultiplesDataset;
  detailTier: MultiplesDetailTier;
  selectedIdx: number | null;
  onToggleDay: (dayKey: string) => void;
};

export function HeatmapCanvasCalendarMonth({
  month,
  dowLabels,
  dataset,
  detailTier,
  selectedIdx,
  onToggleDay,
}: HeatmapCanvasCalendarMonthProps) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const widthCss = useContainerWidth(wrapRef, 7 * 64);
  const isLight = useHostLightTheme(wrapRef);
  const dpr = useCurrentDpr();

  const cols = 7;
  const rows = Math.max(1, Math.ceil(month.cells.length / cols));
  const rowHeightPx = Math.max(1, Math.round(widthCss / cols));
  const totalHeightPx = rows * rowHeightPx;
  const spec = resolveHeatResolution(detailTier, dataset.hasFineSlots);
  const Cell = React.useMemo(() => React.memo(HeatmapDayButton), []);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const pxW = Math.max(1, Math.round(widthCss * dpr));
    const pxH = Math.max(1, Math.round(totalHeightPx * dpr));
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }

    const ramp = getHeatRamp(isLight);
    const dayColEdges = new Int32Array(cols + 1);
    for (let dc = 0; dc <= cols; dc++) {
      dayColEdges[dc] = Math.round((dc / cols) * pxW);
    }
    const dayRowEdges = new Int32Array(rows + 1);
    for (let dr = 0; dr <= rows; dr++) {
      dayRowEdges[dr] = Math.round((dr / rows) * pxH);
    }

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pxW, pxH);

    for (let i = 0; i < month.cells.length; i++) {
      const cell = month.cells[i];
      if (cell.kind !== "day") continue;
      const dr = Math.floor(i / cols);
      const dc = i % cols;
      drawHeatmapDayDeviceRect(
        ctx,
        dayColEdges[dc],
        dayRowEdges[dr],
        dayColEdges[dc + 1],
        dayRowEdges[dr + 1],
        cell.day,
        dataset,
        "shared",
        detailTier,
        ramp,
      );
    }

    ctx.restore();
  }, [month.cells, dataset, rows, widthCss, totalHeightPx, dpr, isLight, detailTier]);

  return (
    <section className="bv-mult-cal-month" aria-label={month.label}>
      <div className="bv-mult-cal-month-lbl">{month.label}</div>
      <div className="bv-mult-cal-dows" aria-hidden>
        {dowLabels.map((dow, k) => (
          <span key={k} className="bv-mult-cal-dow">
            {dow}
          </span>
        ))}
      </div>
      <div
        ref={wrapRef}
        className="bv-mult-cal-canvas-wrap"
        style={{ height: `${totalHeightPx}px` }}
        data-heat-res={spec.id}
      >
        <canvas
          ref={canvasRef}
          className="bv-mult-quilt-canvas"
          style={{ width: "100%", height: `${totalHeightPx}px` }}
          aria-hidden
        />
        <div
          className="bv-mult-cal-hit"
          style={{
            gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
            gridAutoRows: `${rowHeightPx}px`,
          }}
        >
          {month.cells.map((cell) => {
            if (cell.kind === "lead") {
              return <span key={cell.key} className="bv-mult-cell cal none" aria-hidden />;
            }
            if (cell.kind === "empty") {
              return (
                <span key={cell.key} className="bv-mult-cell cal none" aria-hidden>
                  <span className="bv-mult-cal-day">{cell.dayNum}</span>
                </span>
              );
            }
            return (
              <Cell
                key={cell.key}
                day={cell.day}
                dayNum={cell.dayNum}
                detailTier={detailTier}
                selected={selectedIdx === cell.day.index}
                onToggleDay={onToggleDay}
              />
            );
          })}
        </div>
      </div>
    </section>
  );
}
