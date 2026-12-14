// Pluggable daily cell renderers for Small Multiples.
// Every renderer turns one `MultiplesDay` into:
//  - a concise square miniature inside a live grid/calendar cell (`renderCell`)
//  - an enlarged Day Inspector view (`renderDetail`)
//  - crisp Canvas 2D rendering for high-res Poster PNG & 1:1 Flipbook Reel export (`drawCanvasCell`)
//  - lossless vector SVG rendering for Poster SVG export (`renderSvgExportCell`)
import type { ReactNode } from "react";
import { React } from "./react";
import { SLOTS } from "./art-drafting-history";
import {
  areaSplitRadius,
  circlePath,
  reach,
  ringPath,
  slotAngle,
  type MultiplesDataset,
  type MultiplesDay,
  type MultiplesDetailTier,
  type MultiplesScaleMode,
} from "./art-multiples-model";
import { heatmapCellRenderer } from "./art-multiples-heatmap";

export type MultiplesExportPalette = {
  readonly isLight: boolean;
  readonly paper: string;
  readonly ink: string;
  readonly soft: string;
  readonly gridLine: string;
  readonly markFill: string;
  readonly hatchStroke: string;
  readonly hatchOpacity: number;
};

export function getMultiplesExportPalette(isLight: boolean): MultiplesExportPalette {
  if (isLight) {
    return {
      isLight: true,
      paper: "#ffffff",
      ink: "#111111",
      soft: "#555555",
      gridLine: "rgba(17, 17, 17, 0.10)",
      markFill: "rgba(17, 17, 17, 0.30)",
      hatchStroke: "#111111",
      hatchOpacity: 0.55,
    };
  }
  return {
    isLight: false,
    paper: "#080808",
    ink: "#f5f5f5",
    soft: "#9a9a9a",
    gridLine: "rgba(245, 245, 245, 0.095)",
    markFill: "rgba(245, 245, 245, 0.44)",
    hatchStroke: "#f5f5f5",
    hatchOpacity: 0.58,
  };
}

export type DayCellRenderContext = {
  day: MultiplesDay;
  dataset: MultiplesDataset;
  scaleMode: MultiplesScaleMode;
  /** Shared prefix for SVG pattern / clipPath IDs scoped to this mounted grid. */
  defsId: string;
  /** Spatial density tier mapped from Grid zoom (0..3) or Calendar columns (4->0 .. 1->3). */
  detailTier?: MultiplesDetailTier;
};

export type DayDetailRenderContext = DayCellRenderContext & {
  prevWeekDay: MultiplesDay | null;
};

export type DayCellCanvasContext = {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  size: number;
  day: MultiplesDay;
  dataset: MultiplesDataset;
  scaleMode: MultiplesScaleMode;
  palette: MultiplesExportPalette;
  /** Optional pre-built diagonal hatch pattern sized for this export frame. */
  hatchPattern?: CanvasPattern | null;
  /** When true (large hero flipbook frame), renders subtle reference rim and cardinal clock ticks. */
  detail?: boolean;
  /** Spatial density tier mapped from Grid zoom / Calendar columns (3 for hero frames). */
  detailTier?: MultiplesDetailTier;
};

export type DayCellSvgExportContext = {
  x: number;
  y: number;
  size: number;
  day: MultiplesDay;
  dataset: MultiplesDataset;
  scaleMode: MultiplesScaleMode;
  defsId: string;
  palette: MultiplesExportPalette;
  /** Spatial density tier mapped from Grid zoom / Calendar columns. */
  detailTier?: MultiplesDetailTier;
};

export type DayRowCanvasContext = {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  width: number;
  height: number;
  day: MultiplesDay;
  dataset: MultiplesDataset;
  scaleMode: MultiplesScaleMode;
  palette: MultiplesExportPalette;
  /** Spatial density tier (default 3 = 5m blocks). */
  detailTier?: MultiplesDetailTier;
};

export type DayRowSvgExportContext = {
  x: number;
  y: number;
  width: number;
  height: number;
  day: MultiplesDay;
  dataset: MultiplesDataset;
  scaleMode: MultiplesScaleMode;
  defsId: string;
  palette: MultiplesExportPalette;
  /** Spatial density tier (default 3 = 5m blocks). */
  detailTier?: MultiplesDetailTier;
};

export type DayCellLegendSwatch = "hatch" | "shade" | "solid" | "outline" | "heat-scale";

export type DayCellLegendItem = {
  readonly label: string;
  /** Optional trailing label rendered to the right of a `heat-scale` swatch (e.g., "Quiet [bar] Peak"). */
  readonly trailingLabel?: string;
  readonly swatch: DayCellLegendSwatch;
  /** Ordered stops (quiet -> peak) for `heat-scale` swatches in dark & light themes. */
  readonly stopsDark?: readonly string[];
  readonly stopsLight?: readonly string[];
};

/** Minimal self-contained SVG swatch for live toolbar & inspector keys. */
export function MultiplesLegendSwatch({
  swatch,
  item,
}: {
  swatch: DayCellLegendSwatch;
  item?: DayCellLegendItem;
}) {
  if (swatch === "heat-scale") {
    const count = Math.max(2, item?.stopsDark?.length ?? 13);
    const stepW = 4;
    const totalW = count * stepW;
    return (
      <svg
        className="bv-mult-swatch is-heat-scale"
        viewBox={`0 0 ${totalW} 10`}
        width={totalW}
        height="10"
        shapeRendering="crispEdges"
        aria-hidden
      >
        {Array.from({ length: count }, (_, idx) => (
          <rect key={idx} className={`bv-heat-${idx}`} x={idx * stepW} y={1} width={stepW} height={8} />
        ))}
      </svg>
    );
  }
  return (
    <svg className={`bv-mult-swatch is-${swatch}`} viewBox="0 0 10 10" width="10" height="10" aria-hidden>
      {swatch === "hatch" && (
        <>
          <rect className="bv-mult-swatch-frame" x={0.75} y={0.75} width={8.5} height={8.5} rx={1} />
          <path
            className="bv-mult-swatch-hatch"
            d="M1 4.2L4.2 1 M1 7.6L7.6 1 M2.4 9L9 2.4 M5.8 9L9 5.8"
          />
        </>
      )}
      {swatch === "shade" && (
        <>
          <rect className="bv-mult-swatch-shade" x={0.75} y={0.75} width={8.5} height={8.5} rx={1} />
          <rect className="bv-mult-swatch-outline" x={0.75} y={0.75} width={8.5} height={8.5} rx={1} />
        </>
      )}
      {swatch === "solid" && <rect className="bv-mult-swatch-solid" x={0.75} y={0.75} width={8.5} height={8.5} rx={1} />}
      {swatch === "outline" && (
        <rect className="bv-mult-swatch-outline" x={0.75} y={0.75} width={8.5} height={8.5} rx={1} />
      )}
    </svg>
  );
}

export type DayCellRenderer = {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly legendSummary: string;
  /** Structured minimal legend items rendered consistently in live UI, Poster PNG/SVG, and Flipbook Reel. */
  readonly legendItems?: readonly DayCellLegendItem[];
  /** When true, grid/calendar cells render edge-to-edge without inner padding so adjacent days form a quilt. */
  readonly fullBleed?: boolean;
  /** When true, removes all borders and gaps between day squares in Grid, Calendar, and Poster exports. */
  readonly borderless?: boolean;
  /** When true, Grid & Calendar render the quilt onto pixel-snapped Retina `<canvas>` bands (zero subpixel seams). */
  readonly canvasQuilt?: boolean;
  /** When true, Grid view & Grid Poster exports stack 1 day per full-width 24h row top-down. */
  readonly stackedGrid?: boolean;
  /** Optional per-zoom logical row height (px at 1280px reference width) for stacked Grid layouts. */
  readonly stackedRowHeightPx?: Readonly<Record<MultiplesDetailTier, number>>;
  /** When true, Calendar day numbers are hidden at rest and appear only on hover / focus / selection. */
  readonly hoverOnlyCalDays?: boolean;
  /** When true, Day Inspector focuses on pure chat-message totals & slot metrics rather than Agents vs Humans. */
  readonly hideAuthorSplit?: boolean;
  /** When true, Day Inspector displays the "Dashed outline: previous week" note beneath the graphic. */
  readonly supportsPrevWeekOverlay?: boolean;
  /** Shared SVG `<defs>` rendered once for the entire grid/calendar (patterns, gradients, markers). */
  renderDefs?: (defsId: string) => ReactNode;
  /** Compact inline visual key describing the cell's encoding. */
  renderKey?: (defsId: string, opts?: { detailTier?: MultiplesDetailTier; dataset?: MultiplesDataset }) => ReactNode;
  /** Render the concise daily visualization inside a single grid/calendar cell. */
  renderCell: (ctx: DayCellRenderContext) => ReactNode;
  /** Render an enlarged inspection graphic for the Day Inspector drawer. */
  renderDetail?: (ctx: DayDetailRenderContext) => ReactNode;
  /** Render one cell onto Canvas 2D for Poster PNG and 1:1 Flipbook Reel export. */
  drawCanvasCell: (ctx: DayCellCanvasContext) => void;
  /** Render one stacked 24-hour day row onto Canvas 2D for stacked Grid Poster PNG export. */
  drawCanvasRow?: (ctx: DayRowCanvasContext) => void;
  /** Pure SVG `<defs>` markup for lossless vector Poster SVG export. */
  renderSvgExportDefs?: (defsId: string, palette: MultiplesExportPalette) => string;
  /** Pure SVG markup string for one cell positioned at `(x, y, size)` for Poster SVG export. */
  renderSvgExportCell: (ctx: DayCellSvgExportContext) => string;
  /** Pure SVG markup string for one stacked 24-hour day row at `(x, y, width, height)` for Grid Poster SVG export. */
  renderSvgExportRow?: (ctx: DayRowSvgExportContext) => string;
};

// Geometry constants ported directly from CoronaGrid (`src/art-coronagraph.tsx`):
// a small bore so each miniature is mostly diurnal flare rather than an empty center.
const CELL_BORE = 18;
const CELL_WALL = 100;
const CELL_RADIUS = CELL_BORE + CELL_WALL;
const CELL_VIEW = CELL_RADIUS / 1.1;

// Enlarged Day Inspector disc geometry.
const DETAIL_BORE = 36;
const DETAIL_WALL = 104;
const DETAIL_MAX_R = DETAIL_BORE + DETAIL_WALL;
const DETAIL_CX = 175;
const DETAIL_CY = 175;
const DETAIL_SIZE = 350;

const DETAIL_HOURS = [
  { hour: 0, label: "midnight" },
  { hour: 6, label: "6 am" },
  { hour: 12, label: "noon" },
  { hour: 18, label: "6 pm" },
] as const;

/**
 * Closed polar SVG path normalized into `[0, 1]` `objectBoundingBox` coordinates.
 * Used so the hatched fill `<rect>` can live in a 1:1 CSS-pixel outer `<svg>` with an exact
 * integer-pixel unrotated pattern tile while clipping cleanly to the scaled vector geometry.
 */
function normalizedRingPath(
  centerU: number,
  centerV: number,
  spanUnits: number,
  radiusAt: (q: number) => number,
): string {
  let d = "";
  for (let q = 0; q < SLOTS; q++) {
    const a = slotAngle(q + 0.5);
    const r = radiusAt(q) / spanUnits;
    const u = centerU + Math.cos(a) * r;
    const v = centerV + Math.sin(a) * r;
    d += `${q ? "L" : "M"}${u.toFixed(4)},${v.toFixed(4)}`;
  }
  return d + "Z";
}

/** Share of messages in slot `q` authored by humans (`[0, 1]`). */
function humanShareAt(day: MultiplesDay, q: number): number {
  const tot = day.smoothedTotal[q];
  if (tot <= 0) return 0;
  return Math.max(0, Math.min(1, (tot - day.smoothedAgent[q]) / tot));
}

// Cell hatch rect spans `[-10%, 110%]` (`120%` of the outer SVG) so peak flares (`CELL_RADIUS = 1.1 * CELL_VIEW`,
// which overflow the `[0%, 100%]` cell box by 5% on each side) stay cleanly inside `[0, 1]` objectBoundingBox space.
const CELL_HATCH_SPAN = 2.4 * CELL_VIEW;

/** Trace a 96-slot closed polar ring onto a Canvas2D path. */
function tracePolarRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radiusAt: (q: number) => number,
): void {
  for (let q = 0; q < SLOTS; q++) {
    const a = slotAngle(q);
    const r = radiusAt(q);
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (q === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

export const coronagraphCellRenderer: DayCellRenderer = {
  id: "coronagraph",
  title: "Coronagraph",
  subtitle: "24h polar ring · midnight at 12 o'clock",
  legendSummary: "Hatched = agents · Shaded = humans · ◆ notable day",
  legendItems: [
    { label: "Agents", swatch: "hatch" },
    { label: "Humans", swatch: "shade" },
  ],
  supportsPrevWeekOverlay: true,

  renderDefs(defsId: string) {
    // Unrotated integer CSS-pixel 45° (`/`) hatch tiles rendered in 1:1 CSS-pixel outer SVGs:
    // avoids irrational `rotate(-45)` periods (`w * sqrt(2)`), WebKit bitmap rotation blur,
    // subpixel splitting on 1x monitors, and moiré/RGB rainbowing on Retina displays.
    return (
      <>
        <pattern
          id={`${defsId}-cor-cell-hatch`}
          width={6}
          height={6}
          patternUnits="userSpaceOnUse"
        >
          <path
            className="s-hatch s-hatch-strong"
            fill="none"
            d="M-1.5 1.5L1.5 -1.5M-1.5 7.5L7.5 -1.5M4.5 7.5L7.5 4.5"
          />
        </pattern>
        <pattern
          id={`${defsId}-cor-detail-hatch`}
          width={8}
          height={8}
          patternUnits="userSpaceOnUse"
        >
          <path
            className="s-hatch s-hatch-strong"
            fill="none"
            d="M-2 2L2 -2M-2 10L10 -2M6 10L10 6"
          />
        </pattern>
      </>
    );
  },

  renderKey() {
    return (
      <span className="bv-mult-key" aria-label="Legend: hatched agents, shaded humans">
        <span className="bv-mult-key-item">
          <MultiplesLegendSwatch swatch="hatch" />
          <span>Agents</span>
        </span>
        <span className="bv-mult-key-item">
          <MultiplesLegendSwatch swatch="shade" />
          <span>Humans</span>
        </span>
      </span>
    );
  },

  renderCell({ day, dataset, scaleMode, defsId }: DayCellRenderContext) {
    const ceiling = scaleMode === "per-day" ? day.peakSlotCount : dataset.globalScale;
    const outerR = (q: number) => CELL_BORE + reach(day.smoothedTotal[q], ceiling) * CELL_WALL;
    const splitR = (q: number) => areaSplitRadius(CELL_BORE, outerR(q), humanShareAt(day, q));
    const outer = ringPath(0, 0, outerR);
    const split = ringPath(0, 0, splitR);
    const bore = circlePath(0, 0, CELL_BORE);
    const agentClip =
      normalizedRingPath(0.5, 0.5, CELL_HATCH_SPAN, outerR) +
      normalizedRingPath(0.5, 0.5, CELL_HATCH_SPAN, splitR);
    const clipId = `${defsId}-cor-c-${day.index}`;

    return (
      <svg className="bv-mult-cell-svg" aria-hidden>
        <clipPath id={clipId} clipPathUnits="objectBoundingBox">
          <path clipRule="evenodd" d={agentClip} />
        </clipPath>
        <rect
          x="-10%"
          y="-10%"
          width="120%"
          height="120%"
          style={{ fill: `url(#${defsId}-cor-cell-hatch)` }}
          clipPath={`url(#${clipId})`}
        />
        <svg
          viewBox={`${-CELL_VIEW} ${-CELL_VIEW} ${2 * CELL_VIEW} ${2 * CELL_VIEW}`}
          width="100%"
          height="100%"
          overflow="visible"
        >
          {/* Humans inner shaded core [bore, split] */}
          <path className="s-mark" fillRule="evenodd" d={split + bore} />
          <path className="s-2 corona-ns" d={bore} />
          <path className="s-2 corona-ns" d={split} />
          <path className="s-1 corona-ns" d={outer} />
        </svg>
      </svg>
    );
  },

  renderDetail({ day, dataset, scaleMode, prevWeekDay, defsId }: DayDetailRenderContext) {
    const ceiling = scaleMode === "per-day" ? day.peakSlotCount : dataset.globalScale;
    const wall = (c: number) => DETAIL_BORE + reach(c, ceiling) * DETAIL_WALL;
    const outerR = (q: number) => wall(day.smoothedTotal[q]);
    const splitR = (q: number) => areaSplitRadius(DETAIL_BORE, outerR(q), humanShareAt(day, q));
    const outer = ringPath(DETAIL_CX, DETAIL_CY, outerR);
    const split = ringPath(DETAIL_CX, DETAIL_CY, splitR);
    const bore = circlePath(DETAIL_CX, DETAIL_CY, DETAIL_BORE);
    const agentClip =
      normalizedRingPath(DETAIL_CX / DETAIL_SIZE, DETAIL_CY / DETAIL_SIZE, DETAIL_SIZE, outerR) +
      normalizedRingPath(DETAIL_CX / DETAIL_SIZE, DETAIL_CY / DETAIL_SIZE, DETAIL_SIZE, splitR);
    const prevOuter = prevWeekDay
      ? ringPath(DETAIL_CX, DETAIL_CY, (q) => wall(prevWeekDay.smoothedTotal[q]))
      : null;
    const clipId = `${defsId}-cor-detail-clip-${day.index}`;

    // Busiest 15-minute slot pointer ray.
    const peakAngle = slotAngle(day.busiestSlot + 0.5);
    const peakRadius = outerR(day.busiestSlot);
    const px = DETAIL_CX + Math.cos(peakAngle) * peakRadius;
    const py = DETAIL_CY + Math.sin(peakAngle) * peakRadius;

    return (
      <svg
        className="bv-mult-detail-svg"
        role="img"
        aria-label={`24-hour coronagraph disc for ${day.dayKey}: ${day.totalCount.toLocaleString()} messages`}
      >
        <clipPath id={clipId} clipPathUnits="objectBoundingBox">
          <path clipRule="evenodd" d={agentClip} />
        </clipPath>

        {/* Background guides + shaded humans inner core */}
        <svg viewBox={`0 0 ${DETAIL_SIZE} ${DETAIL_SIZE}`} width="100%" height="100%" overflow="visible">
          <circle className="bv-mult-detail-rim" cx={DETAIL_CX} cy={DETAIL_CY} r={DETAIL_MAX_R} />
          <circle className="bv-mult-detail-mid" cx={DETAIL_CX} cy={DETAIL_CY} r={DETAIL_BORE + DETAIL_WALL * 0.5} />
          {DETAIL_HOURS.map(({ hour, label }) => {
            const a = (hour / 24) * Math.PI * 2 - Math.PI / 2;
            const x0 = DETAIL_CX + Math.cos(a) * (DETAIL_BORE - 4);
            const y0 = DETAIL_CY + Math.sin(a) * (DETAIL_BORE - 4);
            const x1 = DETAIL_CX + Math.cos(a) * (DETAIL_MAX_R + 7);
            const y1 = DETAIL_CY + Math.sin(a) * (DETAIL_MAX_R + 7);
            const lx = DETAIL_CX + Math.cos(a) * (DETAIL_MAX_R + 21);
            const ly = DETAIL_CY + Math.sin(a) * (DETAIL_MAX_R + 21);
            return (
              <g key={hour}>
                <line className="bv-mult-detail-spoke" x1={x0} y1={y0} x2={x1} y2={y1} />
                <text className="bv-mult-detail-hour" x={lx} y={ly + 3} textAnchor="middle">
                  {label}
                </text>
              </g>
            );
          })}
          {prevOuter && <path className="s-hidden" d={prevOuter} />}
          <path className="s-mark" fillRule="evenodd" d={split + bore} />
        </svg>

        {/* Agents outer corona filled in 1:1 CSS-pixel space with integer 8×8 unrotated diagonal hatch */}
        <rect
          x={0}
          y={0}
          width="100%"
          height="100%"
          style={{ fill: `url(#${defsId}-cor-detail-hatch)` }}
          clipPath={`url(#${clipId})`}
        />

        {/* Foreground outlines + peak marker above hatch */}
        <svg viewBox={`0 0 ${DETAIL_SIZE} ${DETAIL_SIZE}`} width="100%" height="100%" overflow="visible">
          <path className="s-2" d={bore} />
          <path className="s-2" d={split} />
          <path className="s-1" d={outer} />
          {day.busiestSlotRaw > 0 && <circle className="bv-mult-detail-peak" cx={px} cy={py} r={3.2} />}
        </svg>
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
    hatchPattern,
    detail = false,
  }: DayCellCanvasContext) {
    const cx = x + size * 0.5;
    const cy = y + size * 0.5;
    const insetSize = size * (detail ? 0.84 : 0.92);
    const unit = insetSize / (2 * CELL_VIEW);
    const boreR = CELL_BORE * unit;
    const maxR = CELL_RADIUS * unit;
    const ceiling = scaleMode === "per-day" ? day.peakSlotCount : dataset.globalScale;
    const outerR = (q: number) => (CELL_BORE + reach(day.smoothedTotal[q], ceiling) * CELL_WALL) * unit;
    const splitR = (q: number) => areaSplitRadius(boreR, outerR(q), humanShareAt(day, q));
    const strokeScale = detail
      ? Math.max(1.2, Math.min(2.2, size / 310))
      : Math.max(0.65, Math.min(2.1, size / 120));

    // Optional architectural reference rim + cardinal 24h ticks for hero flipbook cards
    if (detail) {
      const monoFont = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
      ctx.save();
      ctx.strokeStyle = palette.ink;
      ctx.globalAlpha = 0.11;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.globalAlpha = 0.06;
      ctx.beginPath();
      ctx.arc(cx, cy, boreR + (maxR - boreR) * 0.5, 0, Math.PI * 2);
      ctx.stroke();

      const cardinals = [
        { hour: 0, label: "00" },
        { hour: 6, label: "06" },
        { hour: 12, label: "12" },
        { hour: 18, label: "18" },
      ];
      ctx.font = `400 ${Math.round(Math.max(10, size * 0.017))}px ${monoFont}`;
      ctx.fillStyle = palette.soft;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const c of cardinals) {
        const a = (c.hour / 24) * Math.PI * 2 - Math.PI / 2;
        const cosA = Math.cos(a);
        const sinA = Math.sin(a);
        ctx.globalAlpha = 0.14;
        ctx.beginPath();
        ctx.moveTo(cx + cosA * (maxR - 4), cy + sinA * (maxR - 4));
        ctx.lineTo(cx + cosA * (maxR + 7), cy + sinA * (maxR + 7));
        ctx.stroke();
        ctx.globalAlpha = 0.42;
        ctx.fillText(c.label, cx + cosA * (maxR + 21), cy + sinA * (maxR + 21));
      }
      ctx.restore();
    }

    // Inner shaded core (humans: exact area-proportional annulus between bore and split)
    ctx.save();
    ctx.beginPath();
    tracePolarRing(ctx, cx, cy, splitR);
    ctx.moveTo(cx + boreR, cy);
    ctx.arc(cx, cy, boreR, 0, Math.PI * 2, true);
    ctx.fillStyle = palette.markFill;
    ctx.fill("evenodd");

    // Outer hatched corona (agents: annulus between outer and split)
    if (hatchPattern) {
      ctx.save();
      ctx.beginPath();
      tracePolarRing(ctx, cx, cy, outerR);
      tracePolarRing(ctx, cx, cy, splitR);
      ctx.clip("evenodd");
      ctx.fillStyle = hatchPattern;
      ctx.fillRect(cx - maxR, cy - maxR, maxR * 2, maxR * 2);
      ctx.restore();
    }

    // Inner bore circle
    ctx.beginPath();
    ctx.arc(cx, cy, boreR, 0, Math.PI * 2);
    ctx.strokeStyle = palette.ink;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 0.75 * strokeScale;
    ctx.stroke();

    // Human/agent boundary hairline so the shaded core separates cleanly from the hatched corona
    ctx.beginPath();
    tracePolarRing(ctx, cx, cy, splitR);
    ctx.strokeStyle = palette.ink;
    ctx.globalAlpha = detail ? 0.5 : 0.45;
    ctx.lineWidth = (detail ? 0.85 : 0.7) * strokeScale;
    ctx.stroke();

    // Crisp outer silhouette stroke
    ctx.beginPath();
    tracePolarRing(ctx, cx, cy, outerR);
    ctx.strokeStyle = palette.ink;
    ctx.globalAlpha = 1;
    ctx.lineWidth = (detail ? 1.35 : 1.05) * strokeScale;
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();
  },

  renderSvgExportDefs(defsId: string, palette: MultiplesExportPalette) {
    return (
      `<pattern id="${defsId}-cor-hatch" width="12" height="12" patternUnits="userSpaceOnUse">` +
      `<path d="M-2 2L2 -2M-2 14L14 -2M10 14L14 10" fill="none" stroke="${palette.hatchStroke}" stroke-opacity="${palette.hatchOpacity}" stroke-width="1.6" />` +
      `</pattern>`
    );
  },

  renderSvgExportCell({ x, y, size, day, dataset, scaleMode, defsId, palette }: DayCellSvgExportContext) {
    const inset = size * 0.04;
    const innerSize = size - inset * 2;
    const scale = innerSize / (2 * CELL_VIEW);
    const cx = x + size * 0.5;
    const cy = y + size * 0.5;
    const ceiling = scaleMode === "per-day" ? day.peakSlotCount : dataset.globalScale;
    const outerR = (q: number) => CELL_BORE + reach(day.smoothedTotal[q], ceiling) * CELL_WALL;
    const splitR = (q: number) => areaSplitRadius(CELL_BORE, outerR(q), humanShareAt(day, q));
    const outer = ringPath(0, 0, outerR);
    const split = ringPath(0, 0, splitR);
    const bore = circlePath(0, 0, CELL_BORE);
    const clipId = `${defsId}-exp-c-${day.index}`;
    const strokeOuter = (1.15 / scale).toFixed(2);
    const strokeBore = (0.75 / scale).toFixed(2);

    return (
      `<g transform="translate(${cx.toFixed(2)} ${cy.toFixed(2)}) scale(${scale.toFixed(5)})">` +
      `<clipPath id="${clipId}"><path clip-rule="evenodd" d="${outer}${split}"/></clipPath>` +
      `<path fill="${palette.markFill}" fill-rule="evenodd" d="${split}${bore}"/>` +
      `<rect x="${-CELL_RADIUS}" y="${-CELL_RADIUS}" width="${2 * CELL_RADIUS}" height="${2 * CELL_RADIUS}" fill="url(#${defsId}-cor-hatch)" clip-path="url(#${clipId})"/>` +
      `<path fill="none" stroke="${palette.ink}" stroke-opacity="0.72" stroke-width="${strokeBore}" d="${bore}"/>` +
      `<path fill="none" stroke="${palette.ink}" stroke-opacity="0.48" stroke-width="${strokeBore}" d="${split}"/>` +
      `<path fill="none" stroke="${palette.ink}" stroke-width="${strokeOuter}" stroke-linejoin="round" d="${outer}"/>` +
      `</g>`
    );
  },
};

/**
 * Pluggable cell renderer registry.
 * To add another cell visualization, define a `DayCellRenderer` and append it here.
 */
export const MULTIPLES_RENDERERS: readonly DayCellRenderer[] = [
  coronagraphCellRenderer,
  heatmapCellRenderer,
];

export { heatmapCellRenderer };

export function getMultiplesRenderer(id: string): DayCellRenderer {
  return MULTIPLES_RENDERERS.find((r) => r.id === id) ?? MULTIPLES_RENDERERS[0];
}
