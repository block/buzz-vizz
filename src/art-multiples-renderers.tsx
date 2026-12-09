// Pluggable daily cell renderers for Small Multiples.
// Every renderer turns one `MultiplesDay` into a concise square miniature inside a calendar cell
// (plus optional shared SVG <defs>, inline key, and enlarged Day Inspector view).
import type { ReactNode } from "react";
import { React } from "./react";
import {
  circlePath,
  reach,
  ringPath,
  slotAngle,
  type MultiplesDataset,
  type MultiplesDay,
  type MultiplesScaleMode,
} from "./art-multiples-model";

export type DayCellRenderContext = {
  day: MultiplesDay;
  dataset: MultiplesDataset;
  scaleMode: MultiplesScaleMode;
  /** Shared prefix for SVG pattern / clipPath IDs scoped to this mounted grid. */
  defsId: string;
};

export type DayDetailRenderContext = DayCellRenderContext & {
  prevWeekDay: MultiplesDay | null;
};

export type DayCellRenderer = {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly legendSummary: string;
  /** Shared SVG `<defs>` rendered once for the entire calendar (patterns, gradients, markers). */
  renderDefs?: (defsId: string) => ReactNode;
  /** Compact inline visual key describing the cell's encoding. */
  renderKey?: (defsId: string) => ReactNode;
  /** Render the concise daily visualization inside a single calendar cell. */
  renderCell: (ctx: DayCellRenderContext) => ReactNode;
  /** Render an enlarged inspection graphic for the Day Inspector drawer. */
  renderDetail?: (ctx: DayDetailRenderContext) => ReactNode;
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

export const coronagraphCellRenderer: DayCellRenderer = {
  id: "coronagraph",
  title: "Coronagraph",
  subtitle: "24h polar ring · midnight at 12 o'clock",
  legendSummary: "Hatched = agents · Shaded = people · ◆ notable day",

  renderDefs(defsId: string) {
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

  renderCell({ day, dataset, scaleMode, defsId }: DayCellRenderContext) {
    const ceiling = scaleMode === "per-day" ? day.peakSlotCount : dataset.globalScale;
    const wall = (c: number) => CELL_BORE + reach(c, ceiling) * CELL_WALL;
    const outer = ringPath(0, 0, (q) => wall(day.smoothedTotal[q]));
    const inner = ringPath(0, 0, (q) => wall(day.smoothedAgent[q]));
    const clipId = `${defsId}-cor-c-${day.index}`;

    return (
      <svg
        className="bv-mult-cell-svg"
        viewBox={`${-CELL_VIEW} ${-CELL_VIEW} ${2 * CELL_VIEW} ${2 * CELL_VIEW}`}
        aria-hidden
      >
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
        <path className="s-2 corona-ns" d={circlePath(0, 0, CELL_BORE)} />
        <path className="s-1 corona-ns" d={outer} />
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
};

/**
 * Pluggable cell renderer registry.
 * To add another calendar cell visualization (e.g., hourly sparkbars, agent/human balance strip,
 * 5m ridgeline), define a `DayCellRenderer` and append it here.
 */
export const MULTIPLES_RENDERERS: readonly DayCellRenderer[] = [coronagraphCellRenderer];

export function getMultiplesRenderer(id: string): DayCellRenderer {
  return MULTIPLES_RENDERERS.find((r) => r.id === id) ?? MULTIPLES_RENDERERS[0];
}
