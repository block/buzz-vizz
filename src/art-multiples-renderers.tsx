// Pluggable daily cell renderers for Small Multiples.
// Every renderer turns one `MultiplesDay` into a concise square miniature inside a grid/calendar cell
// AND defines a required signature `0 -> 1` entrance choreography that drives:
//  - live 60fps entrance animation when loading or switching renderers (plus manual Replay)
//  - automated 16:9 60fps MP4 Reel recording for X/Twitter
//  - print-grade static Poster export (high-res PNG + lossless vector SVG) at progress = 1
import type { ReactNode } from "react";
import { React } from "./react";
import { SLOTS } from "./art-drafting-history";
import {
  circlePath,
  reach,
  ringPath,
  slotAngle,
  type MultiplesDataset,
  type MultiplesDay,
  type MultiplesScaleMode,
} from "./art-multiples-model";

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
      markFill: "rgba(17, 17, 17, 0.085)",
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
    markFill: "rgba(245, 245, 245, 0.12)",
    hatchStroke: "#f5f5f5",
    hatchOpacity: 0.58,
  };
}

export type DayCellEntranceSpec = {
  /** Short label describing the choreography (used in tooltips & Export menu). */
  readonly label: string;
  /** Duration of the live in-app entrance sweep in ms. */
  readonly liveDurationMs: number;
  /** Duration of the active sweep inside a 16:9 MP4 Reel in ms (excluding intro/outro hold). */
  readonly reelDurationMs: number;
  /** Optional subtle running readout during the sweep (e.g. "09:30" for 24h clock). */
  readonly formatReadout?: (progress: number) => string;
};

export type DayCellRenderContext = {
  day: MultiplesDay;
  dataset: MultiplesDataset;
  scaleMode: MultiplesScaleMode;
  /** Shared prefix for SVG pattern / clipPath IDs scoped to this mounted grid. */
  defsId: string;
  /** True while the signature entrance animation is actively sweeping (0 < progress < 1). */
  isSweeping?: boolean;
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
  /** 0..1 entrance animation progress (1 = complete static glyph). */
  progress: number;
  palette: MultiplesExportPalette;
  /** Optional pre-built diagonal hatch pattern sized for this export frame. */
  hatchPattern?: CanvasPattern | null;
  /** Optional sweep-hand opacity multiplier (used for smooth outro fade in MP4 reels). */
  handAlpha?: number;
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
};

export type DayCellRenderer = {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly legendSummary: string;
  /** Every small multiple MUST declare its signature entrance animation. */
  readonly entrance: DayCellEntranceSpec;
  /**
   * Shared SVG `<defs>` rendered once for the entire grid/calendar.
   * Receives `sweepProgress` (`0..1`) so renderers can drive a single shared `<clipPath>`
   * across every cell at 60fps without re-rendering individual cells.
   */
  renderDefs?: (defsId: string, sweepProgress: number) => ReactNode;
  /** Compact inline visual key describing the cell's encoding. */
  renderKey?: (defsId: string) => ReactNode;
  /** Render the concise daily visualization inside a single grid/calendar cell. */
  renderCell: (ctx: DayCellRenderContext) => ReactNode;
  /** Render an enlarged inspection graphic for the Day Inspector drawer. */
  renderDetail?: (ctx: DayDetailRenderContext) => ReactNode;
  /** Render one cell onto Canvas 2D at `progress` (0..1) for Poster PNG & 16:9 MP4 Reel export. */
  drawCanvasCell: (ctx: DayCellCanvasContext) => void;
  /** Pure SVG `<defs>` markup for lossless vector Poster SVG export. */
  renderSvgExportDefs?: (defsId: string, palette: MultiplesExportPalette) => string;
  /** Pure SVG markup string for one cell positioned at `(x, y, size)` for Poster SVG export. */
  renderSvgExportCell: (ctx: DayCellSvgExportContext) => string;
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

/** Format 0..1 progress as a 24-hour clock string ("00:00" .. "24:00"). */
export function formatClock24h(progress: number): string {
  const clamped = Math.max(0, Math.min(1, progress));
  const totalMins = Math.round(clamped * 24 * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Clockwise SVG pie wedge path starting at 12 o'clock (-90°) for a 0..1 sweep. */
export function sweepWedgePath(cx: number, cy: number, radius: number, progress: number): string {
  if (progress <= 0.0005) return "";
  if (progress >= 0.9995) return circlePath(cx, cy, radius);
  const angle = -Math.PI / 2 + progress * Math.PI * 2;
  const x0 = cx;
  const y0 = cy - radius;
  const x1 = cx + Math.cos(angle) * radius;
  const y1 = cy + Math.sin(angle) * radius;
  const largeArc = progress > 0.5 ? 1 : 0;
  return `M${cx.toFixed(2)} ${cy.toFixed(2)} L${x0.toFixed(2)} ${y0.toFixed(2)} A${radius.toFixed(2)} ${radius.toFixed(2)} 0 ${largeArc} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`;
}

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

/** Smoothly sample a circular 96-slot array at any fractional progress 0..1. */
function sampleCircularSlot(slots: readonly number[], progress: number): number {
  const pos = (((progress % 1) + 1) % 1) * SLOTS;
  const i0 = Math.floor(pos) % SLOTS;
  const i1 = (i0 + 1) % SLOTS;
  const t = pos - Math.floor(pos);
  return slots[i0] * (1 - t) + slots[i1] * t;
}

export const coronagraphCellRenderer: DayCellRenderer = {
  id: "coronagraph",
  title: "Coronagraph",
  subtitle: "24h polar ring · midnight at 12 o'clock",
  legendSummary: "Hatched = agents · Shaded = people · ◆ notable day",

  entrance: {
    label: "24h clock sweep",
    liveDurationMs: 2600,
    reelDurationMs: 7200,
    formatReadout: formatClock24h,
  },

  renderDefs(defsId: string, sweepProgress: number) {
    const wedgeD = sweepWedgePath(0, 0, CELL_RADIUS * 1.12, sweepProgress);
    return (
      <>
        <pattern
          id={`${defsId}-cor-cell-hatch`}
          width={7}
          height={7}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-45)"
        >
          <line className="s-hatch s-hatch-strong" x1={0} y1={0} x2={0} y2={7} style={{ strokeWidth: 1.25 }} />
        </pattern>
        <pattern
          id={`${defsId}-cor-detail-hatch`}
          width={5.5}
          height={5.5}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-45)"
        >
          <line className="s-hatch s-hatch-strong" x1={0} y1={0} x2={0} y2={5.5} style={{ strokeWidth: 0.9 }} />
        </pattern>
        <clipPath id={`${defsId}-cor-sweep`} clipPathUnits="userSpaceOnUse">
          {wedgeD ? <path d={wedgeD} /> : <rect x={0} y={0} width={0} height={0} />}
        </clipPath>
      </>
    );
  },

  renderKey(defsId: string) {
    return (
      <span className="bv-mult-key" aria-label="Coronagraph cell key: hatched agents, shaded people, 24-hour clock">
        <span className="bv-mult-key-item">
          <svg className="bv-mult-key-swatch" viewBox="0 0 14 14" aria-hidden>
            <rect
              x={1}
              y={1}
              width={12}
              height={12}
              rx={2}
              style={{ fill: `url(#${defsId}-cor-detail-hatch)` }}
              className="s-2"
            />
          </svg>
          <span>Agents</span>
        </span>
        <span className="bv-mult-key-item">
          <svg className="bv-mult-key-swatch" viewBox="0 0 14 14" aria-hidden>
            <rect x={1} y={1} width={12} height={12} rx={2} className="s-mark" />
            <rect x={1} y={1} width={12} height={12} rx={2} className="s-2" />
          </svg>
          <span>People</span>
        </span>
        <span className="bv-mult-key-sep" aria-hidden>
          ·
        </span>
        <span className="bv-mult-key-note">24h ring (00:00 top, clockwise)</span>
      </span>
    );
  },

  renderCell({ day, dataset, scaleMode, defsId, isSweeping = false }: DayCellRenderContext) {
    const ceiling = scaleMode === "per-day" ? day.peakSlotCount : dataset.globalScale;
    const wall = (c: number) => CELL_BORE + reach(c, ceiling) * CELL_WALL;
    const outer = ringPath(0, 0, (q) => wall(day.smoothedTotal[q]));
    const inner = ringPath(0, 0, (q) => wall(day.smoothedAgent[q]));
    const clipId = `${defsId}-cor-c-${day.index}`;

    const dataLayers = (
      <>
        <clipPath id={clipId}>
          <path clipRule="evenodd" d={inner + circlePath(0, 0, CELL_BORE)} />
        </clipPath>
        <path className="s-mark" fillRule="evenodd" d={outer + inner} />
        <rect
          x={-CELL_RADIUS}
          y={-CELL_RADIUS}
          width={2 * CELL_RADIUS}
          height={2 * CELL_RADIUS}
          style={{ fill: `url(#${defsId}-cor-cell-hatch)` }}
          clipPath={`url(#${clipId})`}
        />
        <path className="s-1 corona-ns" d={outer} />
      </>
    );

    return (
      <svg
        className="bv-mult-cell-svg"
        viewBox={`${-CELL_VIEW} ${-CELL_VIEW} ${2 * CELL_VIEW} ${2 * CELL_VIEW}`}
        aria-hidden
      >
        <path className="s-2 corona-ns" d={circlePath(0, 0, CELL_BORE)} />
        {isSweeping ? <g clipPath={`url(#${defsId}-cor-sweep)`}>{dataLayers}</g> : dataLayers}
        {isSweeping && (
          <line
            className="bv-mult-sweep-hand corona-ns"
            x1={0}
            y1={-CELL_BORE}
            x2={0}
            y2={-(CELL_RADIUS * 0.94)}
            style={{ transformOrigin: "0px 0px" }}
          />
        )}
      </svg>
    );
  },

  renderDetail({ day, dataset, scaleMode, prevWeekDay, defsId }: DayDetailRenderContext) {
    const ceiling = scaleMode === "per-day" ? day.peakSlotCount : dataset.globalScale;
    const wall = (c: number) => DETAIL_BORE + reach(c, ceiling) * DETAIL_WALL;
    const outer = ringPath(DETAIL_CX, DETAIL_CY, (q) => wall(day.smoothedTotal[q]));
    const inner = ringPath(DETAIL_CX, DETAIL_CY, (q) => wall(day.smoothedAgent[q]));
    const prevOuter = prevWeekDay
      ? ringPath(DETAIL_CX, DETAIL_CY, (q) => wall(prevWeekDay.smoothedTotal[q]))
      : null;
    const clipId = `${defsId}-cor-detail-clip-${day.index}`;

    // Busiest 15-minute slot pointer ray.
    const peakAngle = slotAngle(day.busiestSlot + 0.5);
    const peakRadius = wall(day.smoothedTotal[day.busiestSlot]);
    const px = DETAIL_CX + Math.cos(peakAngle) * peakRadius;
    const py = DETAIL_CY + Math.sin(peakAngle) * peakRadius;

    return (
      <svg
        className="bv-mult-detail-svg"
        viewBox={`0 0 ${DETAIL_SIZE} ${DETAIL_SIZE}`}
        role="img"
        aria-label={`24-hour coronagraph disc for ${day.dayKey}: ${day.totalCount.toLocaleString()} messages`}
      >
        {/* Reference rim + quarter-day clock spokes */}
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

        {/* Same weekday 7 days earlier (dashed hidden line, Plotter convention) */}
        {prevOuter && <path className="s-hidden" d={prevOuter} />}

        {/* Humans (outer shaded wall) + Agents (inner 45° hatched wall) */}
        <clipPath id={clipId}>
          <path clipRule="evenodd" d={inner + circlePath(DETAIL_CX, DETAIL_CY, DETAIL_BORE)} />
        </clipPath>
        <path className="s-mark" fillRule="evenodd" d={outer + inner} />
        <rect
          x={DETAIL_CX - DETAIL_MAX_R}
          y={DETAIL_CY - DETAIL_MAX_R}
          width={DETAIL_MAX_R * 2}
          height={DETAIL_MAX_R * 2}
          style={{ fill: `url(#${defsId}-cor-detail-hatch)` }}
          clipPath={`url(#${clipId})`}
        />
        <path className="s-2" d={circlePath(DETAIL_CX, DETAIL_CY, DETAIL_BORE)} />
        <path className="s-2" d={inner} />
        <path className="s-1" d={outer} />

        {/* Peak quarter-hour dot */}
        {day.busiestSlotRaw > 0 && <circle className="bv-mult-detail-peak" cx={px} cy={py} r={3.2} />}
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
    progress,
    palette,
    hatchPattern,
    handAlpha = 1,
  }: DayCellCanvasContext) {
    const cx = x + size * 0.5;
    const cy = y + size * 0.5;
    const insetSize = size * 0.92;
    const unit = insetSize / (2 * CELL_VIEW);
    const boreR = CELL_BORE * unit;
    const maxR = CELL_RADIUS * unit;
    const ceiling = scaleMode === "per-day" ? day.peakSlotCount : dataset.globalScale;
    const wallR = (c: number) => (CELL_BORE + reach(c, ceiling) * CELL_WALL) * unit;
    const strokeScale = Math.max(0.65, Math.min(2.1, size / 120));

    // Anchor inner bore ring (always visible as crisp architectural clock hub)
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, boreR, 0, Math.PI * 2);
    ctx.strokeStyle = palette.ink;
    ctx.globalAlpha = 0.68;
    ctx.lineWidth = 0.72 * strokeScale;
    ctx.stroke();
    ctx.restore();

    const p = Math.max(0, Math.min(1, progress));
    if (p > 0.001) {
      ctx.save();
      if (p < 0.999) {
        const endAngle = -Math.PI / 2 + p * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, maxR * 1.15, -Math.PI / 2, endAngle, false);
        ctx.closePath();
        ctx.clip();
      }

      // Outer shaded wall (people: annulus between outer and inner)
      ctx.beginPath();
      tracePolarRing(ctx, cx, cy, (q) => wallR(day.smoothedTotal[q]));
      tracePolarRing(ctx, cx, cy, (q) => wallR(day.smoothedAgent[q]));
      ctx.fillStyle = palette.markFill;
      ctx.fill("evenodd");

      // Inner hatched wall (agents: annulus between inner and bore)
      if (hatchPattern) {
        ctx.save();
        ctx.beginPath();
        tracePolarRing(ctx, cx, cy, (q) => wallR(day.smoothedAgent[q]));
        ctx.moveTo(cx + boreR, cy);
        ctx.arc(cx, cy, boreR, 0, Math.PI * 2, true);
        ctx.clip("evenodd");
        ctx.fillStyle = hatchPattern;
        ctx.fillRect(cx - maxR, cy - maxR, maxR * 2, maxR * 2);
        ctx.restore();
      }

      // Crisp outer silhouette stroke
      ctx.beginPath();
      tracePolarRing(ctx, cx, cy, (q) => wallR(day.smoothedTotal[q]));
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = 1.05 * strokeScale;
      ctx.lineJoin = "round";
      ctx.stroke();

      ctx.restore();
    }

    // Active sweep hand + live contour tracing bead during entrance / reel animation
    if (p > 0.001 && p < 0.999 && handAlpha > 0.01) {
      const a = -Math.PI / 2 + p * Math.PI * 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const activeR = wallR(sampleCircularSlot(day.smoothedTotal, p));

      ctx.save();
      // Subtle full-radius sweep guide
      ctx.beginPath();
      ctx.moveTo(cx + cosA * boreR, cy + sinA * boreR);
      ctx.lineTo(cx + cosA * (maxR * 0.92), cy + sinA * (maxR * 0.92));
      ctx.strokeStyle = palette.ink;
      ctx.globalAlpha = 0.22 * handAlpha;
      ctx.lineWidth = 0.7 * strokeScale;
      ctx.stroke();

      // Active radial segment to current contour
      ctx.beginPath();
      ctx.moveTo(cx + cosA * boreR, cy + sinA * boreR);
      ctx.lineTo(cx + cosA * activeR, cy + sinA * activeR);
      ctx.globalAlpha = 0.65 * handAlpha;
      ctx.lineWidth = 0.95 * strokeScale;
      ctx.stroke();

      // Precision tracing dot riding the silhouette contour
      ctx.beginPath();
      ctx.arc(cx + cosA * activeR, cy + sinA * activeR, Math.max(1.2, 1.75 * strokeScale), 0, Math.PI * 2);
      ctx.fillStyle = palette.ink;
      ctx.globalAlpha = 0.92 * handAlpha;
      ctx.fill();
      ctx.restore();
    }
  },

  renderSvgExportDefs(defsId: string, palette: MultiplesExportPalette) {
    return (
      `<pattern id="${defsId}-cor-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">` +
      `<line x1="0" y1="0" x2="0" y2="7" stroke="${palette.hatchStroke}" stroke-opacity="${palette.hatchOpacity}" stroke-width="1.25" />` +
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
    const wall = (c: number) => CELL_BORE + reach(c, ceiling) * CELL_WALL;
    const outer = ringPath(0, 0, (q) => wall(day.smoothedTotal[q]));
    const inner = ringPath(0, 0, (q) => wall(day.smoothedAgent[q]));
    const bore = circlePath(0, 0, CELL_BORE);
    const clipId = `${defsId}-exp-c-${day.index}`;
    const strokeOuter = (1.15 / scale).toFixed(2);
    const strokeBore = (0.75 / scale).toFixed(2);

    return (
      `<g transform="translate(${cx.toFixed(2)} ${cy.toFixed(2)}) scale(${scale.toFixed(5)})">` +
      `<clipPath id="${clipId}"><path clip-rule="evenodd" d="${inner}${bore}"/></clipPath>` +
      `<path fill="${palette.markFill}" fill-rule="evenodd" d="${outer}${inner}"/>` +
      `<rect x="${-CELL_RADIUS}" y="${-CELL_RADIUS}" width="${2 * CELL_RADIUS}" height="${2 * CELL_RADIUS}" fill="url(#${defsId}-cor-hatch)" clip-path="url(#${clipId})"/>` +
      `<path fill="none" stroke="${palette.ink}" stroke-opacity="0.72" stroke-width="${strokeBore}" d="${bore}"/>` +
      `<path fill="none" stroke="${palette.ink}" stroke-width="${strokeOuter}" stroke-linejoin="round" d="${outer}"/>` +
      `</g>`
    );
  },
};

/**
 * Pluggable cell renderer registry.
 * Every renderer MUST define an `entrance` choreography alongside its cell, canvas, and SVG export hooks.
 */
export const MULTIPLES_RENDERERS: readonly DayCellRenderer[] = [coronagraphCellRenderer];

export function getMultiplesRenderer(id: string): DayCellRenderer {
  return MULTIPLES_RENDERERS.find((r) => r.id === id) ?? MULTIPLES_RENDERERS[0];
}
