// High-DPI Canvas gestural rendering engine for Buzz Vizz Trace:
// Three bare, full-bleed 24-hour drafting plates sharing Coronagraph/Plotter ink rules:
//   1. Marey Score   (24h across × channels stacked as bare hairlines)
//   2. 24-Hour Dial  (angle = 24h clock × radius = channels — direct twin to Coronagraph)
//   3. Cascade Field (24h across × causal depth downward — lightning roots from a 24h horizon)
import {
  describeContentShape,
  formatClock,
  formatDuration,
  formatHourMin,
  type CausalPathway,
  type ChannelRegion,
  type ConnectomeEvent,
  type ConnectomeGraph,
  type MindFocus,
  type RedactionMap,
  type Synapse,
  type TraceTypeKey,
} from "./art-connectome-model";

export type TracePlateMode = "score" | "dial" | "cascade";

export type PlateTheme = {
  light: boolean;
  paper: string;
  ink: string;
  inkRgb: string;
  agent: string;
  agentRgb: string;
  cite: string;
  citeRgb: string;
  now: string;
  nowRgb: string;
};

export function getPlateTheme(light: boolean): PlateTheme {
  if (light) {
    return {
      light: true,
      paper: "#ffffff",
      ink: "#141414",
      inkRgb: "20, 20, 20",
      agent: "#b57400",
      agentRgb: "181, 116, 0",
      cite: "#0969da",
      citeRgb: "9, 105, 218",
      now: "#d2462f",
      nowRgb: "210, 70, 47",
    };
  }
  return {
    light: false,
    paper: "#000000",
    ink: "#f2f2f2",
    inkRgb: "242, 242, 242",
    agent: "#ffd400",
    agentRgb: "255, 212, 0",
    cite: "#8299b0",
    citeRgb: "130, 153, 176",
    now: "#ff5a3c",
    nowRgb: "255, 90, 60",
  };
}

export type PlateViewport = {
  /** Visible time window for Score & Cascade (defaults to [nowMs - 24h, nowMs]). */
  viewStartMs: number;
  viewEndMs: number;
  /** Vertical scroll offset in CSS pixels for Score when many channels exist. */
  scoreScrollY: number;
  /** Dial pan/zoom state (1 = full dial). */
  dialZoom: number;
  dialPanX: number;
  dialPanY: number;
};

export type PlottedMark = {
  event: ConnectomeEvent;
  x: number;
  y: number;
  /** Angle in radians (Dial only). */
  angle: number;
  /** Radius in CSS px (Dial only). */
  radius: number;
  /** Channel stave/ring index, or -1 if outside lane cap. */
  laneIndex: number;
  /** Whether this mark participates in a strict causal chain. */
  hasCausal: boolean;
};

export type StaveLane = {
  channel: ChannelRegion;
  index: number;
  y: number;
  height: number;
};

export type RingLane = {
  channel: ChannelRegion;
  index: number;
  radius: number;
  spacing: number;
};

export type DepthRule = {
  depth: number;
  y: number;
  label: string;
};

export type TimeTick = {
  tsMs: number;
  x: number;
  label: string;
  major: boolean;
  edge?: "left" | "right";
};

export type PlateLayout = {
  mode: TracePlateMode;
  width: number;
  height: number;
  nowMs: number;
  dayStartMs: number;
  dayEndMs: number;
  isToday: boolean;
  dayLabel: string;
  windowStartMs: number;
  windowEndMs: number;
  /** Drawing plot box (Score & Cascade). */
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  /** Score specifics */
  staves: StaveLane[];
  staveByChannel: Map<string, StaveLane>;
  scoreTotalHeight: number;
  scoreMaxScroll: number;
  /** Dial specifics */
  dialCx: number;
  dialCy: number;
  dialInnerR: number;
  dialOuterR: number;
  rings: RingLane[];
  ringByChannel: Map<string, RingLane>;
  /** Cascade specifics */
  depthRules: DepthRule[];
  horizonY: number;
  /** Shared time axis ticks (Score & Cascade). */
  timeTicks: TimeTick[];
  /** Plotted marks and fast lookup. */
  marks: PlottedMark[];
  markByEventId: Map<string, PlottedMark>;
  /** Spatial grid index (cell size = 24px). */
  cellSize: number;
  grid: Map<number, number[]>;
};

export type LiveRipple = {
  eventId: string;
  isAgent: boolean;
  startedAtMs: number;
};

export type ZoomBrush = {
  startX: number;
  currentX: number;
};

export type TypeFilterHighlight = {
  key: TraceTypeKey;
  label: string;
  traceCount: number;
  eventIds: ReadonlySet<string>;
  synapseIds: ReadonlySet<string>;
};

export type OverlayState = {
  activePathway: CausalPathway | null;
  isPinned: boolean;
  focusedEventId: string | null;
  hoveredEventId: string | null;
  readerHoverEventId?: string | null;
  mindFocus: MindFocus | null;
  typeFilter?: TypeFilterHighlight | null;
  redaction?: RedactionMap | null;
  pointerX: number | null;
  pointerY: number | null;
  zoomBrush: ZoomBrush | null;
  ripples: readonly LiveRipple[];
  animNowMs: number;
};

const FONT_MONO = 'ui-monospace, "SF Mono", Menlo, monospace';
const FONT_SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const CELL_SIZE = 24;

function cellKey(cx: number, cy: number): number {
  return ((cx + 4096) << 14) | ((cy + 4096) & 0x3fff);
}

/** Local time-of-day angle matching Coronagraph: 00:00 at top (-PI/2), clockwise through 06, 12, 18. */
export function clockAngle(tsMs: number): number {
  const d = new Date(tsMs);
  const secOfDay = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000;
  return (secOfDay / 86400) * Math.PI * 2 - Math.PI / 2;
}

function buildTimeTicks(
  startMs: number,
  endMs: number,
  left: number,
  right: number,
  dayStartMs: number,
  dayEndMs: number,
): TimeTick[] {
  const spanMs = Math.max(1000, endMs - startMs);
  const width = Math.max(1, right - left);

  // Full calendar-day view (00:00 -> 24:00): crisp symmetrical local-clock divisions matching the Dial
  const isFullCalendarDay =
    Math.abs(startMs - dayStartMs) < 1000 &&
    Math.abs(endMs - dayEndMs) < 1000 &&
    new Date(dayStartMs).getHours() === 0 &&
    new Date(dayStartMs).getMinutes() === 0;

  if (isFullCalendarDay) {
    const stepHours = width < 440 ? 6 : width < 640 ? 4 : 3;
    const ticks: TimeTick[] = [];
    for (let h = 0; h <= 24; h += stepHours) {
      let t: number;
      if (h === 0) {
        t = dayStartMs;
      } else if (h === 24) {
        t = dayEndMs;
      } else {
        const d = new Date(dayStartMs);
        d.setHours(h, 0, 0, 0);
        t = d.getTime();
      }
      const x = left + ((t - startMs) / spanMs) * width;
      ticks.push({
        tsMs: t,
        x,
        label: h === 24 ? "24:00" : `${String(h).padStart(2, "0")}:00`,
        major: h % 6 === 0,
        edge: h === 0 ? "left" : h === 24 ? "right" : undefined,
      });
    }
    return ticks;
  }

  const targetCount = Math.max(4, Math.min(12, Math.floor(width / 92)));
  const rawStep = spanMs / targetCount;

  const steps = [
    30_000,
    60_000,
    2 * 60_000,
    5 * 60_000,
    10 * 60_000,
    15 * 60_000,
    30 * 60_000,
    60 * 60_000,
    2 * 3600_000,
    3 * 3600_000,
    4 * 3600_000,
    6 * 3600_000,
  ];
  let stepMs = steps[steps.length - 1];
  for (const s of steps) {
    if (s >= rawStep) {
      stepMs = s;
      break;
    }
  }

  // Align to local clock boundaries
  const tzOffsetMs = new Date(startMs).getTimezoneOffset() * 60_000;
  const firstLocal = Math.ceil((startMs - tzOffsetMs) / stepMs) * stepMs + tzOffsetMs;
  const ticks: TimeTick[] = [];
  for (let t = firstLocal; t <= endMs; t += stepMs) {
    const x = left + ((t - startMs) / spanMs) * width;
    if (x < left + 16 || x > right - 18) continue;
    const d = new Date(t);
    const isEndMidnight = Math.abs(t - dayEndMs) < 1000;
    const isMidnight = d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
    const label =
      stepMs < 60_000
        ? formatClock(t)
        : isEndMidnight
          ? "24:00"
          : isMidnight
            ? "00:00"
            : formatHourMin(t);
    ticks.push({
      tsMs: t,
      x,
      label,
      major: isMidnight || d.getHours() % 6 === 0,
    });
  }
  return ticks;
}

/** Smooth non-linear depth curve for Cascade Field: generous room for depths 0..5, graceful compression for deep chains. */
function depthYPosition(depth: number, maxDepth: number, horizonY: number, bottomY: number): number {
  if (depth <= 0) return horizonY;
  const avail = Math.max(60, bottomY - horizonY);
  const cap = Math.max(6, Math.min(20, maxDepth));
  const norm = Math.pow(Math.min(depth, cap) / cap, 0.72);
  const extra = depth > cap ? Math.min(0.06, (depth - cap) * 0.008) : 0;
  return horizonY + avail * Math.min(0.98, norm * 0.94 + extra);
}

/**
 * Compute all coordinates and a 2D spatial hit-index for the active plate.
 * Completely stationary: depends only on data, viewport, and dimensions.
 */
export function computePlateLayout(
  mode: TracePlateMode,
  graph: ConnectomeGraph,
  width: number,
  height: number,
  viewport: PlateViewport,
  nowMs: number,
  opts?: {
    compact?: boolean;
    dayStartMs?: number;
    dayEndMs?: number;
    isToday?: boolean;
    dayLabel?: string;
  },
): PlateLayout {
  const compact = Boolean(opts?.compact);
  const viewStartMs = viewport.viewStartMs;
  const viewEndMs = Math.max(viewStartMs + 30_000, viewport.viewEndMs);
  const spanMs = viewEndMs - viewStartMs;
  const dayStartMs = opts?.dayStartMs ?? viewStartMs;
  const dayEndMs = opts?.dayEndMs ?? viewEndMs;
  const isToday = opts?.isToday ?? (nowMs >= dayStartMs && nowMs <= dayEndMs + 1000);
  const dayLabel = opts?.dayLabel ?? "24h";

  const plotLeft = mode === "score" ? (compact ? 98 : 154) : mode === "cascade" ? (compact ? 68 : 80) : 24;
  const plotRight = Math.max(plotLeft + 80, width - (compact ? 18 : 34));
  const plotTop = mode === "dial" ? 20 : compact ? 42 : 52;
  const plotBottom = Math.max(plotTop + 80, height - (compact ? 56 : 64));
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  const timeToX = (tsMs: number) => plotLeft + ((tsMs - viewStartMs) / spanMs) * plotW;

  const staves: StaveLane[] = [];
  const staveByChannel = new Map<string, StaveLane>();
  let scoreTotalHeight = plotH;
  let scoreMaxScroll = 0;

  let dialCx = width / 2;
  let dialCy = height / 2 - 8;
  let dialInnerR = 46;
  let dialOuterR = 160;
  const rings: RingLane[] = [];
  const ringByChannel = new Map<string, RingLane>();

  const depthRules: DepthRule[] = [];
  const horizonY = plotTop + 18;

  const timeTicks =
    mode === "dial" ? [] : buildTimeTicks(viewStartMs, viewEndMs, plotLeft, plotRight, dayStartMs, dayEndMs);

  if (mode === "score") {
    const chs = graph.channels;
    const count = Math.max(1, chs.length);
    const idealH = plotH / count;
    const staveH = Math.max(20, Math.min(48, idealH));
    scoreTotalHeight = count * staveH;
    scoreMaxScroll = Math.max(0, scoreTotalHeight - plotH);
    const scroll = Math.max(0, Math.min(scoreMaxScroll, viewport.scoreScrollY));
    const startY = scoreMaxScroll === 0 ? plotTop + Math.max(0, (plotH - scoreTotalHeight) * 0.25) : plotTop;

    for (let i = 0; i < chs.length; i++) {
      const y = startY + (i + 0.5) * staveH - scroll;
      const lane: StaveLane = { channel: chs[i], index: i, y, height: staveH };
      staves.push(lane);
      staveByChannel.set(chs[i].id, lane);
    }
  } else if (mode === "dial") {
    const baseRadius = Math.max(80, Math.min(width - 48, height - 92) * 0.44);
    const zoom = Math.max(1, Math.min(6, viewport.dialZoom));
    dialCx = width / 2 + viewport.dialPanX;
    dialCy = (height - 26) / 2 + viewport.dialPanY;
    dialOuterR = baseRadius * zoom;
    dialInnerR = Math.max(36, dialOuterR * 0.24);

    // Order rings so busiest channels sit toward the spacious outer circumference,
    // while keeping stationary channel list (up to 40 rings).
    const ringChannels = graph.channels.slice(0, 40);
    // Sort quietly by eventCount ascending ONLY via stable index bucket? No — preserve stationary order
    // reversed so the earliest/busiest anchored channels get the spacious outer rings!
    const ringOrder = [...ringChannels].reverse();
    const n = Math.max(1, ringOrder.length);
    const band = Math.max(24, dialOuterR - dialInnerR - 14);
    const spacing = band / Math.max(1, n);

    for (let i = 0; i < ringOrder.length; i++) {
      const r = dialInnerR + 10 + (i + 0.5) * spacing;
      const lane: RingLane = { channel: ringOrder[i], index: i, radius: r, spacing };
      rings.push(lane);
      ringByChannel.set(ringOrder[i].id, lane);
    }
  } else if (mode === "cascade") {
    const maxD = Math.max(5, graph.maxDepth);
    const steps = maxD <= 8 ? Array.from({ length: maxD + 1 }, (_, i) => i) : [0, 1, 2, 3, 5, 8, Math.min(16, maxD)];
    for (const d of steps) {
      depthRules.push({
        depth: d,
        y: depthYPosition(d, maxD, horizonY, plotBottom),
        label: d === 0 ? "origin" : String(d),
      });
    }
  }

  // Plot marks & build 2D spatial index
  const marks: PlottedMark[] = [];
  const markByEventId = new Map<string, PlottedMark>();
  const grid = new Map<number, number[]>();

  const maxDepth = Math.max(5, graph.maxDepth);

  for (const ev of graph.events) {
    const hasCausal = ev.depth > 0 || ev.descendantCount > 0;
    let x = 0;
    let y = 0;
    let angle = 0;
    let radius = 0;
    let laneIndex = -1;

    if (mode === "score") {
      const stave = staveByChannel.get(ev.channelId);
      if (!stave) continue;
      if (ev.tsMs < viewStartMs - spanMs * 0.08 || ev.tsMs > viewEndMs + spanMs * 0.08) continue;
      if (stave.y < plotTop - 40 || stave.y > plotBottom + 40) continue;
      x = timeToX(ev.tsMs);
      y = stave.y;
      laneIndex = stave.index;
    } else if (mode === "dial") {
      const ring = ringByChannel.get(ev.channelId);
      if (!ring) continue;
      if (ev.tsMs < dayStartMs - 60_000 || ev.tsMs > dayEndMs + 60_000) continue;
      angle = clockAngle(ev.tsMs);
      radius = ring.radius;
      x = dialCx + Math.cos(angle) * radius;
      y = dialCy + Math.sin(angle) * radius;
      laneIndex = ring.index;
    } else {
      if (ev.tsMs < viewStartMs - spanMs * 0.08 || ev.tsMs > viewEndMs + spanMs * 0.08) continue;
      x = timeToX(ev.tsMs);
      const baseY = depthYPosition(ev.depth, maxDepth, horizonY, plotBottom);
      // Subtle deterministic micro-offset within depth band so sibling fan-outs never collapse on 1px
      const bandGap =
        ev.depth > 0
          ? Math.max(
              8,
              depthYPosition(ev.depth, maxDepth, horizonY, plotBottom) -
                depthYPosition(ev.depth - 1, maxDepth, horizonY, plotBottom),
            )
          : 0;
      const jitter = ev.depth > 0 ? ev.branchOffset * Math.min(12, bandGap * 0.28) : 0;
      y = Math.min(plotBottom - 4, baseY + jitter);
      laneIndex = ev.depth;
    }

    const mark: PlottedMark = { event: ev, x, y, angle, radius, laneIndex, hasCausal };
    const idx = marks.length;
    marks.push(mark);
    markByEventId.set(ev.id, mark);

    const gx = Math.floor(x / CELL_SIZE);
    const gy = Math.floor(y / CELL_SIZE);
    const key = cellKey(gx, gy);
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(idx);
  }

  return {
    mode,
    width,
    height,
    nowMs,
    dayStartMs,
    dayEndMs,
    isToday,
    dayLabel,
    windowStartMs: viewStartMs,
    windowEndMs: viewEndMs,
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    staves,
    staveByChannel,
    scoreTotalHeight,
    scoreMaxScroll,
    dialCx,
    dialCy,
    dialInnerR,
    dialOuterR,
    rings,
    ringByChannel,
    depthRules,
    horizonY,
    timeTicks,
    marks,
    markByEventId,
    cellSize: CELL_SIZE,
    grid,
  };
}

/** O(1) spatial lookup of the nearest plotted message within `maxDist` CSS px. */
export function findNearestMark(
  layout: PlateLayout,
  x: number,
  y: number,
  maxDist = 16,
  filterEventIds?: ReadonlySet<string> | null,
): PlottedMark | null {
  const gx = Math.floor(x / layout.cellSize);
  const gy = Math.floor(y / layout.cellSize);
  const maxD2 = maxDist * maxDist;

  let best: PlottedMark | null = null;
  let bestScore = Infinity;

  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const bucket = layout.grid.get(cellKey(gx + dx, gy + dy));
      if (!bucket) continue;
      for (const idx of bucket) {
        const m = layout.marks[idx];
        if (filterEventIds && !filterEventIds.has(m.event.id)) continue;
        const ddx = m.x - x;
        const ddy = m.y - y;
        const d2 = ddx * ddx + ddy * ddy;
        if (d2 > maxD2) continue;
        // Slight preference for marks belonging to a causal trace when ticks sit right on top of each other
        const score = m.hasCausal ? d2 * 0.72 : d2;
        if (score < bestScore) {
          bestScore = score;
          best = m;
        }
      }
    }
  }
  return best;
}

/** Draw text with a clean paper halo underneath (Coronagraph s-halo style) — zero box chrome! */
function drawHaloText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fill: string,
  paper: string,
  align: CanvasTextAlign = "left",
  baseline: CanvasTextBaseline = "middle",
) {
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.lineJoin = "round";
  ctx.lineWidth = 4;
  ctx.strokeStyle = paper;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

function truncateLabel(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1)}…`;
}

/** Draw a Score causal arch (same channel) or cross-channel vertical Bézier ligature. */
function strokeScoreSynapse(
  ctx: CanvasRenderingContext2D,
  from: PlottedMark,
  to: PlottedMark,
  s: Synapse,
  staveH: number,
  highlighted: boolean,
) {
  ctx.beginPath();
  if (!s.crossChannel) {
    const dx = to.x - from.x;
    const dir = s.isAgent ? 1 : -1; // humans arch above stave, agents arch below
    const deltaSec = Math.max(0.5, s.deltaMs / 1000);
    const minH = highlighted ? 9 : 5.5;
    const maxH = Math.max(10, staveH * (highlighted ? 0.78 : 0.56));
    const archH = Math.min(maxH, minH + Math.log2(1 + deltaSec) * (highlighted ? 2.8 : 1.7));

    if (Math.abs(dx) < 3.5) {
      // Rapid machine-speed reply (< few seconds on a 24h axis): draw a crisp calligraphic teardrop loop
      const spread = highlighted ? 5.5 : 3.2;
      ctx.moveTo(from.x, from.y);
      ctx.bezierCurveTo(
        from.x - spread,
        from.y + dir * archH * 1.15,
        to.x + spread,
        to.y + dir * archH * 1.15,
        to.x,
        to.y,
      );
    } else {
      const mx = (from.x + to.x) * 0.5;
      ctx.moveTo(from.x, from.y);
      ctx.quadraticCurveTo(mx, from.y + dir * archH * 1.65, to.x, to.y);
    }
  } else {
    // Sweeping vertical S-curve / Bézier ligature between staves
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const pull = Math.max(18, Math.min(90, Math.abs(dy) * 0.34));
    ctx.moveTo(from.x, from.y);
    if (Math.abs(dx) < 24) {
      const bow = (dx >= 0 ? 1 : -1) * Math.max(18, Math.min(54, Math.abs(dy) * 0.22));
      ctx.bezierCurveTo(from.x + bow, from.y + dy * 0.28, to.x + bow, to.y - dy * 0.28, to.x, to.y);
    } else {
      ctx.bezierCurveTo(from.x + dx * 0.2, from.y + Math.sign(dy) * pull, to.x - dx * 0.2, to.y - Math.sign(dy) * pull, to.x, to.y);
    }
  }
  ctx.stroke();
}

/** Draw a Dial orbital arc (same ring) or radial spiral chord (cross-channel). */
function strokeDialSynapse(
  ctx: CanvasRenderingContext2D,
  layout: PlateLayout,
  from: PlottedMark,
  to: PlottedMark,
  s: Synapse,
  highlighted: boolean,
) {
  ctx.beginPath();
  if (!s.crossChannel) {
    let dTheta = to.angle - from.angle;
    while (dTheta < 0) dTheta += Math.PI * 2;
    while (dTheta > Math.PI * 2) dTheta -= Math.PI * 2;
    const ring = layout.ringByChannel.get(s.toChannelId);
    const spacing = ring?.spacing ?? 8;
    const bowDir = s.isAgent ? -1 : 1;
    const bowR = Math.min(spacing * (highlighted ? 0.92 : 0.6), Math.max(highlighted ? 7 : 4, dTheta * from.radius * 0.28));

    if (dTheta < 0.025 || dTheta > Math.PI * 1.95) {
      // Very rapid reply on the 24h dial: crisp radial eyelet
      const aMid = from.angle + Math.min(0.015, dTheta * 0.5);
      const rOut = Math.max(layout.dialInnerR * 0.85, from.radius + bowDir * Math.max(highlighted ? 10 : 5, bowR));
      const c1a = from.angle - 0.02;
      const c2a = to.angle + 0.02;
      ctx.moveTo(from.x, from.y);
      ctx.bezierCurveTo(
        layout.dialCx + Math.cos(c1a) * rOut,
        layout.dialCy + Math.sin(c1a) * rOut,
        layout.dialCx + Math.cos(c2a) * rOut,
        layout.dialCy + Math.sin(c2a) * rOut,
        to.x,
        to.y,
      );
      void aMid;
    } else {
      // Sweeping orbital arc along the channel ring, subtly bowed radially
      const steps = Math.max(6, Math.min(36, Math.ceil(dTheta * 18)));
      ctx.moveTo(from.x, from.y);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const a = from.angle + dTheta * t;
        const r = from.radius + bowDir * bowR * Math.sin(t * Math.PI);
        ctx.lineTo(layout.dialCx + Math.cos(a) * r, layout.dialCy + Math.sin(a) * r);
      }
    }
  } else {
    // Cross-channel radial trajectory: curves smoothly between rings & clock angles
    let dTheta = to.angle - from.angle;
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;
    const midAngle = from.angle + dTheta * 0.5;
    const midR = (from.radius + to.radius) * 0.5;
    // Slight inward pull toward the bore like a classical radial chord diagram
    const pullR = Math.max(layout.dialInnerR * 0.65, midR * (Math.abs(dTheta) > 0.7 ? 0.76 : 0.94));
    const cx = layout.dialCx + Math.cos(midAngle) * pullR;
    const cy = layout.dialCy + Math.sin(midAngle) * pullR;
    ctx.moveTo(from.x, from.y);
    ctx.quadraticCurveTo(cx, cy, to.x, to.y);
  }
  ctx.stroke();
}

/** Draw a Cascade Field lightning-root descending curve from parent -> child. */
function strokeCascadeSynapse(ctx: CanvasRenderingContext2D, from: PlottedMark, to: PlottedMark) {
  const dy = to.y - from.y;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  if (Math.abs(dy) < 2) {
    const mx = (from.x + to.x) * 0.5;
    ctx.quadraticCurveTo(mx, from.y + 10, to.x, to.y);
  } else {
    ctx.bezierCurveTo(from.x, from.y + dy * 0.54, to.x, to.y - dy * 0.36, to.x, to.y);
  }
  ctx.stroke();
}

/**
 * Render the stationary resting 24-hour plate onto `baseCanvas`.
 * Only runs when data, viewport, theme, or canvas size changes — never on mousemove!
 */
export function renderBasePlate(
  ctx: CanvasRenderingContext2D,
  layout: PlateLayout,
  graph: ConnectomeGraph,
  theme: PlateTheme,
  opts?: { redaction?: RedactionMap | null; typeFilter?: TypeFilterHighlight | null },
) {
  const { width, height, mode } = layout;
  const redaction = opts?.redaction ?? null;
  const typeFilter = opts?.typeFilter && opts.typeFilter.key !== "all" ? opts.typeFilter : null;
  ctx.save();
  ctx.fillStyle = theme.paper;
  ctx.fillRect(0, 0, width, height);

  if (mode === "score") {
    renderBaseScore(ctx, layout, graph, theme, redaction, typeFilter);
  } else if (mode === "dial") {
    renderBaseDial(ctx, layout, graph, theme, typeFilter);
  } else {
    renderBaseCascade(ctx, layout, graph, theme, typeFilter);
  }
  ctx.restore();
}

function renderBaseScore(
  ctx: CanvasRenderingContext2D,
  layout: PlateLayout,
  graph: ConnectomeGraph,
  theme: PlateTheme,
  redaction: RedactionMap | null,
  typeFilter: TypeFilterHighlight | null,
) {
  const { plotLeft, plotRight, plotTop, plotBottom, staves, timeTicks, nowMs, isToday, windowStartMs, windowEndMs } =
    layout;
  const showNow = isToday && nowMs >= windowStartMs && nowMs <= windowEndMs + 1000;
  const nowX = showNow
    ? Math.floor(
        plotLeft + ((Math.min(nowMs, windowEndMs) - windowStartMs) / (windowEndMs - windowStartMs)) * (plotRight - plotLeft),
      ) + 0.5
    : null;

  // Whisper-subtle architectural drafting veil for the unelapsed future hours of Today
  if (nowX !== null && nowX < plotRight) {
    ctx.fillStyle = `rgba(${theme.inkRgb}, ${theme.light ? 0.024 : 0.03})`;
    ctx.fillRect(nowX, plotTop - 8, plotRight - nowX, plotBottom - (plotTop - 8));
  }

  // Vertical hour guide hairlines + top clock scale
  ctx.font = `10px ${FONT_MONO}`;
  for (const tick of timeTicks) {
    const x = Math.floor(tick.x) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, plotTop - 8);
    ctx.lineTo(x, plotBottom);
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${theme.inkRgb}, ${tick.edge ? 0.11 : tick.major ? 0.08 : 0.04})`;
    ctx.stroke();

    // Avoid label collision with vermilion `now` marker
    if (nowX !== null && Math.abs(tick.x - nowX) < 30) continue;

    ctx.fillStyle = `rgba(${theme.inkRgb}, ${tick.major ? 0.58 : 0.36})`;
    ctx.textAlign = tick.edge === "left" ? "left" : tick.edge === "right" ? "right" : "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(tick.label, x, plotTop - 12);
  }

  // Subtle top baseline rule
  ctx.beginPath();
  ctx.moveTo(plotLeft, Math.floor(plotTop - 8) + 0.5);
  ctx.lineTo(plotRight, Math.floor(plotTop - 8) + 0.5);
  ctx.lineWidth = 1;
  ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.12)`;
  ctx.stroke();

  // Vermilion `now` hairline if viewing Today and inside viewport
  if (nowX !== null) {
    ctx.beginPath();
    ctx.moveTo(nowX, plotTop - 8);
    ctx.lineTo(nowX, plotBottom);
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${theme.nowRgb}, 0.58)`;
    ctx.stroke();

    const nowAlign: CanvasTextAlign = nowX - plotLeft < 24 ? "left" : nowX > plotRight - 24 ? "right" : "center";
    drawHaloText(ctx, "now", nowX, plotTop - 12, `rgba(${theme.nowRgb}, 0.9)`, theme.paper, nowAlign, "bottom");
  }

  // Bare horizontal channel staves & left-margin labels
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, plotTop - 4, layout.width, plotBottom - plotTop + 8);
  ctx.clip();

  const filterEvents = typeFilter ? typeFilter.eventIds : null;
  const filterSynapses = typeFilter ? typeFilter.synapseIds : null;
  let activeChannels: Set<string> | null = null;
  if (filterEvents) {
    activeChannels = new Set<string>();
    for (const evId of filterEvents) {
      const ev = graph.eventById.get(evId);
      if (ev) activeChannels.add(ev.channelId);
    }
  }

  const maxChars = plotLeft < 120 ? 12 : 20;
  for (const stave of staves) {
    if (stave.y < plotTop - 20 || stave.y > plotBottom + 20) continue;
    const isActiveCh = !activeChannels || activeChannels.has(stave.channel.id);
    const y = Math.floor(stave.y) + 0.5;
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotRight, y);
    ctx.lineWidth = 1;
    ctx.strokeStyle = stave.channel.isCurrent && isActiveCh
      ? `rgba(${theme.citeRgb}, 0.28)`
      : `rgba(${theme.inkRgb}, ${isActiveCh ? 0.095 : 0.045})`;
    ctx.stroke();

    ctx.font = `${stave.channel.isCurrent ? "600 " : ""}10.5px ${FONT_MONO}`;
    ctx.fillStyle = stave.channel.isCurrent && isActiveCh
      ? `rgba(${theme.citeRgb}, 0.92)`
      : `rgba(${theme.inkRgb}, ${isActiveCh ? 0.54 : 0.22})`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const chLabel = redaction ? redaction.channelName(stave.channel.id) : stave.channel.name;
    ctx.fillText(`#${truncateLabel(chLabel, maxChars)}`, plotLeft - 10, y);
  }

  // Resting causal arches & cross-channel ligatures (exact same whisper-quiet ink as `All`)
  ctx.save();
  ctx.beginPath();
  ctx.rect(plotLeft, plotTop - 4, plotRight - plotLeft, plotBottom - plotTop + 8);
  ctx.clip();

  for (const s of graph.synapses) {
    if (s.kind === "fleet" || s.kind === "bridge") continue;
    if (filterSynapses && !filterSynapses.has(s.id)) continue;
    const from = layout.markByEventId.get(s.fromEventId);
    const to = layout.markByEventId.get(s.toEventId);
    if (!from || !to) continue;
    const stave = layout.staveByChannel.get(s.toChannelId);
    const staveH = stave?.height ?? 24;

    ctx.lineWidth = s.kind === "citation" ? 1 : 0.85;
    if (s.kind === "citation" && s.crossChannel) {
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(${theme.citeRgb}, 0.36)`;
    } else if (s.isAgent) {
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(${theme.agentRgb}, 0.18)`;
    } else {
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.16)`;
    }
    strokeScoreSynapse(ctx, from, to, s, staveH, false);
  }
  ctx.setLineDash([]);

  // Every 24h message as a razor-sharp seismographic tick directly on its stave
  // Up = human, Down = agent
  for (const m of layout.marks) {
    const matched = !filterEvents || filterEvents.has(m.event.id);
    const x = Math.floor(m.x) + 0.5;
    const y = Math.floor(m.y) + 0.5;
    const stave = layout.staveByChannel.get(m.event.channelId);
    const maxTick = Math.min(8, (stave?.height ?? 24) * 0.34);
    const len = matched
      ? m.hasCausal ? maxTick : Math.max(3.5, maxTick * 0.66)
      : Math.max(2.5, maxTick * 0.45);

    ctx.beginPath();
    if (m.event.isAgent) {
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + len);
      ctx.strokeStyle = `rgba(${theme.agentRgb}, ${matched ? (m.hasCausal ? 0.72 : 0.44) : 0.09})`;
    } else {
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - len);
      ctx.strokeStyle = `rgba(${theme.inkRgb}, ${matched ? (m.hasCausal ? 0.76 : 0.46) : 0.09})`;
    }
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  ctx.restore();
  ctx.restore();
}

function renderBaseDial(
  ctx: CanvasRenderingContext2D,
  layout: PlateLayout,
  graph: ConnectomeGraph,
  theme: PlateTheme,
  typeFilter: TypeFilterHighlight | null,
) {
  const { dialCx: cx, dialCy: cy, dialInnerR: rIn, dialOuterR: rOut, rings, nowMs, isToday } = layout;
  const filterEvents = typeFilter ? typeFilter.eventIds : null;
  const filterSynapses = typeFilter ? typeFilter.synapseIds : null;
  let activeChannels: Set<string> | null = null;
  if (filterEvents) {
    activeChannels = new Set<string>();
    for (const evId of filterEvents) {
      const ev = graph.eventById.get(evId);
      if (ev) activeChannels.add(ev.channelId);
    }
  }

  // On Today, softly shade the unelapsed future wedge from `now` clockwise to 24:00 (top)
  if (isToday) {
    const nowA = clockAngle(nowMs);
    const midnightEnd = Math.PI * 1.5;
    if (nowA < midnightEnd - 0.005) {
      ctx.beginPath();
      ctx.arc(cx, cy, rOut, nowA, midnightEnd, false);
      ctx.arc(cx, cy, rIn, midnightEnd, nowA, true);
      ctx.closePath();
      ctx.fillStyle = `rgba(${theme.inkRgb}, ${theme.light ? 0.025 : 0.034})`;
      ctx.fill();
    }
  }

  // Radial 3-hour clock spokes + Coronagraph-style numerals outside the rim
  ctx.font = `10px ${FONT_MONO}`;
  for (let h = 0; h < 24; h += 3) {
    const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
    const major = h % 6 === 0;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (rIn - 2), cy + Math.sin(a) * (rIn - 2));
    ctx.lineTo(cx + Math.cos(a) * (rOut + (major ? 10 : 5)), cy + Math.sin(a) * (rOut + (major ? 10 : 5)));
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${theme.inkRgb}, ${major ? 0.12 : 0.055})`;
    ctx.stroke();

    const lr = rOut + 22;
    const lx = cx + Math.cos(a) * lr;
    const ly = cy + Math.sin(a) * lr;
    ctx.fillStyle = `rgba(${theme.inkRgb}, ${major ? 0.62 : 0.36})`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(h).padStart(2, "0"), lx, ly);
  }

  // Subtle outer 24h cadence corona (96 quarter-hour density hairlines around the rim, Coronagraph kinship)
  const bins = new Uint16Array(96);
  let maxBin = 1;
  for (const m of layout.marks) {
    const d = new Date(m.event.tsMs);
    const q = Math.min(95, d.getHours() * 4 + Math.floor(d.getMinutes() / 15));
    bins[q]++;
    if (bins[q] > maxBin) maxBin = bins[q];
  }
  ctx.lineWidth = 1;
  for (let q = 0; q < 96; q++) {
    if (bins[q] === 0) continue;
    const a = ((q + 0.5) / 96) * Math.PI * 2 - Math.PI / 2;
    const len = 2 + Math.sqrt(bins[q] / maxBin) * 10;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (rOut + 2), cy + Math.sin(a) * (rOut + 2));
    ctx.lineTo(cx + Math.cos(a) * (rOut + 2 + len), cy + Math.sin(a) * (rOut + 2 + len));
    ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.24)`;
    ctx.stroke();
  }

  // Inner bore & outer rim circles
  ctx.beginPath();
  ctx.arc(cx, cy, rIn, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.2)`;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, rOut + 1, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.14)`;
  ctx.stroke();

  // Concentric hairline rings for active channels
  for (const ring of rings) {
    const ringActive = !activeChannels || activeChannels.has(ring.channel.id);
    ctx.beginPath();
    ctx.arc(cx, cy, ring.radius, 0, Math.PI * 2);
    ctx.lineWidth = ring.channel.isCurrent && ringActive ? 1 : 0.75;
    ctx.strokeStyle =
      ring.channel.isCurrent && ringActive
        ? `rgba(${theme.citeRgb}, 0.28)`
        : `rgba(${theme.inkRgb}, ${ringActive ? 0.08 : 0.035})`;
    ctx.stroke();
  }

  // Resting orbital arcs & radial cross-channel chords (filtered directly at base-plate gossamer alphas)
  for (const s of graph.synapses) {
    if (s.kind === "fleet" || s.kind === "bridge") continue;
    if (filterSynapses && !filterSynapses.has(s.id)) continue;
    const from = layout.markByEventId.get(s.fromEventId);
    const to = layout.markByEventId.get(s.toEventId);
    if (!from || !to) continue;

    ctx.lineWidth = s.crossChannel && s.kind === "citation" ? 1 : 0.8;
    if (s.kind === "citation" && s.crossChannel) {
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(${theme.citeRgb}, 0.32)`;
    } else if (s.isAgent) {
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(${theme.agentRgb}, 0.16)`;
    } else {
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.14)`;
    }
    strokeDialSynapse(ctx, layout, from, to, s, false);
  }
  ctx.setLineDash([]);

  // Every 24h message as a fine radial grain/tick on its ring (outward = human, inward = agent)
  for (const m of layout.marks) {
    const matched = !filterEvents || filterEvents.has(m.event.id);
    const ring = layout.ringByChannel.get(m.event.channelId);
    const maxTick = Math.min(5.5, Math.max(2.2, (ring?.spacing ?? 6) * 0.42));
    const len = matched ? (m.hasCausal ? maxTick : maxTick * 0.65) : maxTick * 0.45;
    const cos = Math.cos(m.angle);
    const sin = Math.sin(m.angle);

    ctx.beginPath();
    if (m.event.isAgent) {
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(m.x - cos * len, m.y - sin * len);
      ctx.strokeStyle = `rgba(${theme.agentRgb}, ${matched ? (m.hasCausal ? 0.78 : 0.48) : 0.08})`;
    } else {
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(m.x + cos * len, m.y + sin * len);
      ctx.strokeStyle = `rgba(${theme.inkRgb}, ${matched ? (m.hasCausal ? 0.8 : 0.48) : 0.08})`;
    }
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Vermilion `now` radial hand (only when viewing Today)
  if (isToday) {
    const nowA = clockAngle(nowMs);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(nowA) * rIn, cy + Math.sin(nowA) * rIn);
    ctx.lineTo(cx + Math.cos(nowA) * (rOut + 12), cy + Math.sin(nowA) * (rOut + 12));
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${theme.nowRgb}, 0.68)`;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx + Math.cos(nowA) * (rOut + 12), cy + Math.sin(nowA) * (rOut + 12), 2.2, 0, Math.PI * 2);
    ctx.fillStyle = theme.now;
    ctx.fill();
  }
}

function renderBaseCascade(
  ctx: CanvasRenderingContext2D,
  layout: PlateLayout,
  graph: ConnectomeGraph,
  theme: PlateTheme,
  typeFilter: TypeFilterHighlight | null,
) {
  const {
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    depthRules,
    horizonY,
    timeTicks,
    nowMs,
    isToday,
    windowStartMs,
    windowEndMs,
  } = layout;
  const filterEvents = typeFilter ? typeFilter.eventIds : null;
  const filterSynapses = typeFilter ? typeFilter.synapseIds : null;
  const showNow = isToday && nowMs >= windowStartMs && nowMs <= windowEndMs + 1000;
  const nowX = showNow
    ? Math.floor(
        plotLeft + ((Math.min(nowMs, windowEndMs) - windowStartMs) / (windowEndMs - windowStartMs)) * (plotRight - plotLeft),
      ) + 0.5
    : null;

  // Whisper-subtle architectural drafting veil for the unelapsed future hours of Today
  if (nowX !== null && nowX < plotRight) {
    ctx.fillStyle = `rgba(${theme.inkRgb}, ${theme.light ? 0.024 : 0.03})`;
    ctx.fillRect(nowX, horizonY - 12, plotRight - nowX, plotBottom - (horizonY - 12));
  }

  // Vertical time hairlines & top clock scale
  ctx.font = `10px ${FONT_MONO}`;
  for (const tick of timeTicks) {
    const x = Math.floor(tick.x) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, horizonY - 12);
    ctx.lineTo(x, plotBottom);
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${theme.inkRgb}, ${tick.edge ? 0.1 : tick.major ? 0.07 : 0.035})`;
    ctx.stroke();

    if (nowX !== null && Math.abs(tick.x - nowX) < 30) continue;

    ctx.fillStyle = `rgba(${theme.inkRgb}, ${tick.major ? 0.58 : 0.36})`;
    ctx.textAlign = tick.edge === "left" ? "left" : tick.edge === "right" ? "right" : "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(tick.label, x, horizonY - 16);
  }

  // Horizontal depth hairlines (0 = origin horizon, 1, 2, 3...)
  for (const rule of depthRules) {
    const y = Math.floor(rule.y) + 0.5;
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotRight, y);
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${theme.inkRgb}, ${rule.depth === 0 ? 0.22 : 0.055})`;
    ctx.stroke();

    ctx.font = `9.5px ${FONT_MONO}`;
    ctx.fillStyle = `rgba(${theme.inkRgb}, ${rule.depth === 0 ? 0.58 : 0.36})`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(rule.label, plotLeft - 10, y);
  }

  // Vertical Y-axis title explaining depth (arrow points downward toward deeper reply hops)
  if (plotBottom - horizonY > 90) {
    ctx.save();
    ctx.translate(15, horizonY + (plotBottom - horizonY) * 0.52);
    ctx.rotate(-Math.PI / 2);
    ctx.font = `9px ${FONT_MONO}`;
    ctx.fillStyle = `rgba(${theme.inkRgb}, 0.36)`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("← REPLY DEPTH", 0, 0);
    ctx.restore();
  }

  // Vermilion `now` hairline (only when viewing Today)
  if (nowX !== null) {
    ctx.beginPath();
    ctx.moveTo(nowX, horizonY - 12);
    ctx.lineTo(nowX, plotBottom);
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${theme.nowRgb}, 0.55)`;
    ctx.stroke();

    ctx.font = `10px ${FONT_MONO}`;
    const nowAlign: CanvasTextAlign = nowX - plotLeft < 24 ? "left" : nowX > plotRight - 24 ? "right" : "center";
    drawHaloText(ctx, "now", nowX, horizonY - 16, `rgba(${theme.nowRgb}, 0.9)`, theme.paper, nowAlign, "bottom");
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(plotLeft - 4, plotTop - 6, plotRight - plotLeft + 8, plotBottom - plotTop + 14);
  ctx.clip();

  // Hanging lightning-root curves (strict causal & citation edges, filtered directly at base-plate alphas)
  for (const s of graph.synapses) {
    if (s.kind === "fleet" || s.kind === "bridge") continue;
    if (filterSynapses && !filterSynapses.has(s.id)) continue;
    const from = layout.markByEventId.get(s.fromEventId);
    const to = layout.markByEventId.get(s.toEventId);
    if (!from || !to) continue;

    ctx.lineWidth = s.kind === "citation" && s.crossChannel ? 1.1 : 0.85;
    if (s.kind === "citation" && s.crossChannel) {
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(${theme.citeRgb}, 0.44)`;
    } else if (s.isAgent) {
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(${theme.agentRgb}, 0.24)`;
    } else {
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.2)`;
    }
    strokeCascadeSynapse(ctx, from, to);
  }
  ctx.setLineDash([]);

  // Plot every 24h message: fine dust along the top horizon for depth=0, crisp beads along roots for depth>0
  for (const m of layout.marks) {
    const matched = !filterEvents || filterEvents.has(m.event.id);
    if (m.event.depth === 0) {
      const x = Math.floor(m.x) + 0.5;
      const y = Math.floor(m.y) + 0.5;
      const len = matched ? (m.event.descendantCount > 0 ? 6 : 3.5) : 2.5;
      ctx.beginPath();
      if (m.event.isAgent) {
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + len);
        ctx.strokeStyle = `rgba(${theme.agentRgb}, ${matched ? (m.event.descendantCount > 0 ? 0.8 : 0.36) : 0.08})`;
      } else {
        ctx.moveTo(x, y);
        ctx.lineTo(x, y - len);
        ctx.strokeStyle = `rgba(${theme.inkRgb}, ${matched ? (m.event.descendantCount > 0 ? 0.84 : 0.36) : 0.08})`;
      }
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      const r = matched ? (m.event.descendantCount > 0 ? 2 : 1.45) : 1.05;
      ctx.beginPath();
      ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
      ctx.fillStyle = m.event.isAgent
        ? `rgba(${theme.agentRgb}, ${matched ? 0.78 : 0.08})`
        : `rgba(${theme.inkRgb}, ${matched ? 0.78 : 0.08})`;
      ctx.fill();
    }
  }

  ctx.restore();
}

/**
 * Render the 60fps interactive foreground on top of the cached `baseCanvas`.
 * When a trace or Mind/Fleet is active, gently softens the 24h sheet (~54% on hover, ~44% when pinned)
 * so surrounding context stays clearly legible while lifting the active trace forward with crisp ink & halos.
 */
export function renderInteractiveOverlay(
  ctx: CanvasRenderingContext2D,
  baseCanvas: HTMLCanvasElement,
  layout: PlateLayout,
  graph: ConnectomeGraph,
  theme: PlateTheme,
  state: OverlayState,
) {
  const { width, height, mode } = layout;
  const activeTypeFilter =
    state.typeFilter && state.typeFilter.key !== "all" ? state.typeFilter : null;
  const redaction = state.redaction ?? null;
  const hasIsolation = Boolean(state.activePathway || state.mindFocus);

  ctx.save();
  ctx.fillStyle = theme.paper;
  ctx.fillRect(0, 0, width, height);

  // Composite cached base plate (full ink at rest and under Trace Type filters; subtle dimming on hover/selection)
  ctx.save();
  if (hasIsolation) {
    const strongFocus = Boolean(state.isPinned || (state.mindFocus && !state.activePathway));
    ctx.globalAlpha = strongFocus
      ? theme.light ? 0.42 : 0.40
      : theme.light ? 0.56 : 0.54;
  } else {
    ctx.globalAlpha = 1;
  }
  ctx.drawImage(baseCanvas, 0, 0, width, height);
  ctx.restore();

  // Dial resting center-bore readout (Coronagraph style)
  if (mode === "dial" && !state.activePathway) {
    renderDialCenterReadout(ctx, layout, graph, theme, state.mindFocus, activeTypeFilter, redaction);
  }

  // Mind / My Fleet isolation layer (when no specific trace is overriding it)
  if (state.mindFocus && !state.activePathway) {
    renderMindHighlight(ctx, layout, graph, theme, state.mindFocus, redaction);
  }

  // Active Hovered or Pinned Trace isolation gesture
  if (state.activePathway) {
    renderTraceHighlight(
      ctx,
      layout,
      graph,
      theme,
      state.activePathway,
      state.focusedEventId,
      state.isPinned,
      state.readerHoverEventId ?? null,
      redaction,
    );
  }

  // Subtle hover time crosshair when sweeping empty paper (Score & Cascade)
  if (
    !state.activePathway &&
    !state.zoomBrush &&
    mode !== "dial" &&
    state.pointerX !== null &&
    state.pointerY !== null &&
    state.pointerX >= layout.plotLeft &&
    state.pointerX <= layout.plotRight &&
    state.pointerY >= layout.plotTop - 8 &&
    state.pointerY <= layout.plotBottom
  ) {
    const px = Math.floor(state.pointerX) + 0.5;
    const frac = (state.pointerX - layout.plotLeft) / Math.max(1, layout.plotRight - layout.plotLeft);
    const ts = layout.windowStartMs + frac * (layout.windowEndMs - layout.windowStartMs);
    ctx.beginPath();
    ctx.moveTo(px, layout.plotTop - 8);
    ctx.lineTo(px, layout.plotBottom);
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);
    ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.2)`;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = `10px ${FONT_MONO}`;
    drawHaloText(ctx, formatClock(ts), px, layout.plotTop - 13, `rgba(${theme.inkRgb}, 0.72)`, theme.paper, "center", "bottom");
  }

  // Drag-to-zoom brush band (Score & Cascade)
  if (state.zoomBrush && mode !== "dial") {
    const x0 = Math.max(layout.plotLeft, Math.min(state.zoomBrush.startX, state.zoomBrush.currentX));
    const x1 = Math.min(layout.plotRight, Math.max(state.zoomBrush.startX, state.zoomBrush.currentX));
    if (x1 - x0 > 4) {
      ctx.fillStyle = `rgba(${theme.inkRgb}, 0.08)`;
      ctx.fillRect(x0, layout.plotTop - 6, x1 - x0, layout.plotBottom - layout.plotTop + 6);
      ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.45)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.floor(x0) + 0.5, layout.plotTop - 6);
      ctx.lineTo(Math.floor(x0) + 0.5, layout.plotBottom);
      ctx.moveTo(Math.floor(x1) + 0.5, layout.plotTop - 6);
      ctx.lineTo(Math.floor(x1) + 0.5, layout.plotBottom);
      ctx.stroke();

      const t0 =
        layout.windowStartMs +
        ((x0 - layout.plotLeft) / Math.max(1, layout.plotRight - layout.plotLeft)) * (layout.windowEndMs - layout.windowStartMs);
      const t1 =
        layout.windowStartMs +
        ((x1 - layout.plotLeft) / Math.max(1, layout.plotRight - layout.plotLeft)) * (layout.windowEndMs - layout.windowStartMs);
      ctx.font = `10px ${FONT_MONO}`;
      drawHaloText(
        ctx,
        `${formatHourMin(t0)} – ${formatHourMin(t1)}`,
        (x0 + x1) * 0.5,
        layout.plotTop + 10,
        theme.ink,
        theme.paper,
        "center",
        "middle",
      );
    }
  }

  // Subtle live ink-drop ripples on real incoming firehose messages
  for (const rip of state.ripples) {
    const age = state.animNowMs - rip.startedAtMs;
    if (age < 0 || age > 1300) continue;
    const m = layout.markByEventId.get(rip.eventId);
    if (!m) continue;
    const t = age / 1300;
    const radius = 3 + t * 18;
    const alpha = (1 - t) * (1 - t) * 0.85;
    ctx.beginPath();
    ctx.arc(m.x, m.y, radius, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = rip.isAgent
      ? `rgba(${theme.agentRgb}, ${alpha.toFixed(3)})`
      : `rgba(${theme.nowRgb}, ${alpha.toFixed(3)})`;
    ctx.stroke();
  }

  ctx.restore();
}

function renderDialCenterReadout(
  ctx: CanvasRenderingContext2D,
  layout: PlateLayout,
  graph: ConnectomeGraph,
  theme: PlateTheme,
  mindFocus: MindFocus | null,
  typeFilter: TypeFilterHighlight | null,
  redaction: RedactionMap | null,
) {
  const { dialCx: cx, dialCy: cy, dialInnerR: rIn } = layout;
  if (rIn < 34) return;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `10px ${FONT_MONO}`;
  ctx.fillStyle = `rgba(${theme.inkRgb}, 0.45)`;

  let topLabel = layout.dayLabel;
  let mainValue = graph.totalEvents.toLocaleString();
  let subLabel = `${graph.cascadeCount} chains`;

  if (mindFocus) {
    topLabel = redaction
      ? mindFocus.isFleet
        ? "Redacted Fleet"
        : redaction.actorName(mindFocus.rootPubkey)
      : mindFocus.label;
    mainValue = mindFocus.eventIds.size.toLocaleString();
    subLabel = `${mindFocus.channelIds.size} ch`;
  } else if (typeFilter) {
    topLabel = typeFilter.label;
    mainValue = typeFilter.traceCount.toLocaleString();
    subLabel = `${typeFilter.eventIds.size} ev`;
  }

  ctx.fillText(topLabel, cx, cy - 12);

  ctx.font = `600 15px ${FONT_MONO}`;
  ctx.fillStyle = `rgba(${theme.inkRgb}, 0.88)`;
  ctx.fillText(mainValue, cx, cy + 3);

  ctx.font = `9.5px ${FONT_MONO}`;
  ctx.fillStyle = `rgba(${theme.inkRgb}, 0.42)`;
  ctx.fillText(subLabel, cx, cy + 18);
  ctx.restore();
}

/** Draw a single mark using the exact refined engraving geometry of the active plate. */
function drawRefinedMark(
  ctx: CanvasRenderingContext2D,
  layout: PlateLayout,
  m: PlottedMark,
  theme: PlateTheme,
  alpha = 0.88,
) {
  if (layout.mode === "score") {
    const x = Math.floor(m.x) + 0.5;
    const y = Math.floor(m.y) + 0.5;
    const stave = layout.staveByChannel.get(m.event.channelId);
    const maxTick = Math.min(8, (stave?.height ?? 24) * 0.34);
    const len = m.hasCausal ? maxTick : Math.max(3.5, maxTick * 0.66);

    ctx.beginPath();
    if (m.event.isAgent) {
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + len);
      ctx.strokeStyle = `rgba(${theme.agentRgb}, ${alpha})`;
    } else {
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - len);
      ctx.strokeStyle = `rgba(${theme.inkRgb}, ${alpha})`;
    }
    ctx.lineWidth = 1;
    ctx.stroke();
  } else if (layout.mode === "dial") {
    const ring = layout.ringByChannel.get(m.event.channelId);
    const maxTick = Math.min(5.5, Math.max(2.2, (ring?.spacing ?? 6) * 0.42));
    const len = m.hasCausal ? maxTick : maxTick * 0.68;
    const cos = Math.cos(m.angle);
    const sin = Math.sin(m.angle);

    ctx.beginPath();
    if (m.event.isAgent) {
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(m.x - cos * len, m.y - sin * len);
      ctx.strokeStyle = `rgba(${theme.agentRgb}, ${alpha})`;
    } else {
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(m.x + cos * len, m.y + sin * len);
      ctx.strokeStyle = `rgba(${theme.inkRgb}, ${alpha})`;
    }
    ctx.lineWidth = 1;
    ctx.stroke();
  } else {
    if (m.event.depth === 0) {
      const x = Math.floor(m.x) + 0.5;
      const y = Math.floor(m.y) + 0.5;
      const len = m.event.descendantCount > 0 ? 6 : 3.5;
      ctx.beginPath();
      if (m.event.isAgent) {
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + len);
        ctx.strokeStyle = `rgba(${theme.agentRgb}, ${alpha})`;
      } else {
        ctx.moveTo(x, y);
        ctx.lineTo(x, y - len);
        ctx.strokeStyle = `rgba(${theme.inkRgb}, ${alpha})`;
      }
      ctx.lineWidth = 1;
      ctx.stroke();
    } else {
      const r = m.event.descendantCount > 0 ? 1.85 : 1.35;
      ctx.beginPath();
      ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
      ctx.fillStyle = m.event.isAgent
        ? `rgba(${theme.agentRgb}, ${alpha})`
        : `rgba(${theme.inkRgb}, ${alpha})`;
      ctx.fill();
    }
  }
}

function renderMindHighlight(
  ctx: CanvasRenderingContext2D,
  layout: PlateLayout,
  graph: ConnectomeGraph,
  theme: PlateTheme,
  mind: MindFocus,
  redaction: RedactionMap | null,
) {
  ctx.save();
  // Highlight involved staves/rings
  if (layout.mode === "score") {
    const maxChars = layout.plotLeft < 120 ? 12 : 20;
    for (const stave of layout.staves) {
      if (!mind.channelIds.has(stave.channel.id)) continue;
      if (stave.y < layout.plotTop - 16 || stave.y > layout.plotBottom + 16) continue;
      const y = Math.floor(stave.y) + 0.5;
      ctx.beginPath();
      ctx.moveTo(layout.plotLeft, y);
      ctx.lineTo(layout.plotRight, y);
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.2)`;
      ctx.stroke();

      const chLabel = redaction ? redaction.channelName(stave.channel.id) : stave.channel.name;
      ctx.font = `10.5px ${FONT_MONO}`;
      drawHaloText(ctx, `#${truncateLabel(chLabel, maxChars)}`, layout.plotLeft - 10, y, theme.ink, theme.paper, "right");
    }
  } else if (layout.mode === "dial") {
    for (const ring of layout.rings) {
      if (!mind.channelIds.has(ring.channel.id)) continue;
      ctx.beginPath();
      ctx.arc(layout.dialCx, layout.dialCy, ring.radius, 0, Math.PI * 2);
      ctx.lineWidth = 0.85;
      ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.2)`;
      ctx.stroke();
    }
  }

  ctx.save();
  if (layout.mode === "score") {
    ctx.beginPath();
    ctx.rect(layout.plotLeft, layout.plotTop - 4, layout.plotRight - layout.plotLeft, layout.plotBottom - layout.plotTop + 8);
    ctx.clip();
  } else if (layout.mode === "cascade") {
    ctx.beginPath();
    ctx.rect(layout.plotLeft - 4, layout.plotTop - 6, layout.plotRight - layout.plotLeft + 8, layout.plotBottom - layout.plotTop + 14);
    ctx.clip();
  }

  // Highlight synapses belonging to this Mind / Fleet (O(|mind.synapseIds|))
  for (const sid of mind.synapseIds) {
    const s = graph.synapseById.get(sid);
    if (!s || s.kind === "bridge") continue;
    const from = layout.markByEventId.get(s.fromEventId);
    const to = layout.markByEventId.get(s.toEventId);
    if (!from || !to) continue;

    const strokeCurve = () => {
      if (layout.mode === "score") {
        strokeScoreSynapse(ctx, from, to, s, layout.staveByChannel.get(s.toChannelId)?.height ?? 24, false);
      } else if (layout.mode === "dial") {
        strokeDialSynapse(ctx, layout, from, to, s, false);
      } else {
        strokeCascadeSynapse(ctx, from, to);
      }
    };

    ctx.lineWidth = s.kind === "citation" && s.crossChannel ? 1.15 : 0.9;
    ctx.setLineDash(s.kind === "fleet" ? [2.5, 4] : []);
    ctx.strokeStyle =
      s.kind === "citation" && s.crossChannel
        ? `rgba(${theme.citeRgb}, 0.82)`
        : s.isAgent
          ? `rgba(${theme.agentRgb}, 0.56)`
          : `rgba(${theme.inkRgb}, 0.5)`;
    strokeCurve();
  }
  ctx.setLineDash([]);

  // Highlight marks belonging to this Mind / Fleet with refined plate geometry
  for (const evId of mind.eventIds) {
    const m = layout.markByEventId.get(evId);
    if (!m) continue;
    drawRefinedMark(ctx, layout, m, theme, 0.9);
  }
  ctx.restore();
  ctx.restore();
}

function renderTraceHighlight(
  ctx: CanvasRenderingContext2D,
  layout: PlateLayout,
  graph: ConnectomeGraph,
  theme: PlateTheme,
  pathway: CausalPathway,
  focusedEventId: string | null,
  isPinned: boolean,
  readerHoverEventId: string | null,
  redaction: RedactionMap | null,
) {
  ctx.save();
  const focusId = focusedEventId ?? pathway.focusEventId;
  const displayChannel = (channelId: string, fallback: string) =>
    redaction ? redaction.channelName(channelId) : fallback;
  const displayActor = (pubkey: string, isAgent: boolean, fallback: string) =>
    redaction ? redaction.actorName(pubkey, isAgent) : fallback;
  const displayEventId = (eventId: string) =>
    redaction ? redaction.eventId(eventId) : eventId.slice(0, 6);

  // 1) Re-draw involved channel staves / rings at full crispness
  if (layout.mode === "score") {
    const maxChars = layout.plotLeft < 120 ? 12 : 20;
    for (const stave of layout.staves) {
      if (!pathway.channelIds.has(stave.channel.id)) continue;
      if (stave.y < layout.plotTop - 16 || stave.y > layout.plotBottom + 16) continue;
      const y = Math.floor(stave.y) + 0.5;
      ctx.beginPath();
      ctx.moveTo(layout.plotLeft, y);
      ctx.lineTo(layout.plotRight, y);
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.34)`;
      ctx.stroke();

      ctx.font = `600 10.5px ${FONT_MONO}`;
      drawHaloText(
        ctx,
        `#${truncateLabel(displayChannel(stave.channel.id, stave.channel.name), maxChars)}`,
        layout.plotLeft - 10,
        y,
        theme.ink,
        theme.paper,
        "right",
      );
    }
  } else if (layout.mode === "dial") {
    // Highlight involved rings + place collision-free #channel labels along outer left/right flanks
    const involvedRings = layout.rings.filter((r) => pathway.channelIds.has(r.channel.id));
    for (const ring of involvedRings) {
      ctx.beginPath();
      ctx.arc(layout.dialCx, layout.dialCy, ring.radius, 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.34)`;
      ctx.stroke();
    }

    // Place clean flank labels for involved channels (top-right stack, leader hairline to ring)
    const maxLabels = Math.min(involvedRings.length, 6);
    for (let i = 0; i < maxLabels; i++) {
      const ring = involvedRings[i];
      const ly = Math.max(26, layout.dialCy - layout.dialOuterR + 14 + i * 16);
      const lx = Math.min(layout.width - 14, layout.dialCx + layout.dialOuterR + 36);
      const canFitRight = lx + 70 < layout.width;
      const labelX = canFitRight ? lx : layout.width - 14;
      const anchorA = -Math.PI / 4 + i * 0.14;
      const rx = layout.dialCx + Math.cos(anchorA) * ring.radius;
      const ry = layout.dialCy + Math.sin(anchorA) * ring.radius;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(canFitRight ? labelX - 4 : labelX - 90, ly);
      ctx.lineWidth = 0.75;
      ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.25)`;
      ctx.stroke();

      ctx.font = `10px ${FONT_MONO}`;
      drawHaloText(
        ctx,
        `#${truncateLabel(displayChannel(ring.channel.id, ring.channel.name), 18)}`,
        labelX,
        ly,
        `rgba(${theme.inkRgb}, 0.85)`,
        theme.paper,
        canFitRight ? "left" : "right",
      );
    }

    // Center-bore live telemetry for the active trace
    const step = pathway.steps.find((st) => st.event.id === focusId) ?? pathway.steps[pathway.steps.length - 1];
    if (step && layout.dialInnerR >= 34) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `600 13px ${FONT_MONO}`;
      ctx.fillStyle = theme.ink;
      ctx.fillText(formatHourMin(step.event.tsMs), layout.dialCx, layout.dialCy - 12);
      ctx.font = `10px ${FONT_MONO}`;
      ctx.fillStyle = `rgba(${theme.inkRgb}, 0.72)`;
      ctx.fillText(
        `${pathway.steps.length} ${pathway.steps.length === 1 ? "ev" : "steps"}`,
        layout.dialCx,
        layout.dialCy + 3,
      );
      ctx.font = `9.5px ${FONT_MONO}`;
      ctx.fillStyle = `rgba(${theme.inkRgb}, 0.48)`;
      const chName = displayChannel(step.event.channelId, step.channelName);
      ctx.fillText(
        pathway.spanMs > 0 ? `+${formatDuration(pathway.spanMs)}` : `#${truncateLabel(chName, 11)}`,
        layout.dialCx,
        layout.dialCy + 17,
      );
    }
  } else if (layout.mode === "cascade") {
    // Re-draw horizon hairline cleanly
    const hy = Math.floor(layout.horizonY) + 0.5;
    ctx.beginPath();
    ctx.moveTo(layout.plotLeft, hy);
    ctx.lineTo(layout.plotRight, hy);
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.26)`;
    ctx.stroke();
  }

  // 2) Draw all traced synapses at 100% crisp ink with a clean paper-halo backing so they separate cleanly
  // over the subtly dimmed 24h plate (O(|pathway.synapses|))
  for (const s of pathway.synapses) {
    if (s.kind === "bridge") continue;
    const from = layout.markByEventId.get(s.fromEventId);
    const to = layout.markByEventId.get(s.toEventId);
    if (!from || !to) continue;

    const strokeCurve = () => {
      if (layout.mode === "score") {
        strokeScoreSynapse(ctx, from, to, s, layout.staveByChannel.get(s.toChannelId)?.height ?? 24, true);
      } else if (layout.mode === "dial") {
        strokeDialSynapse(ctx, layout, from, to, s, true);
      } else {
        strokeCascadeSynapse(ctx, from, to);
      }
    };

    const baseW = s.crossChannel && s.kind === "citation" ? 2.1 : 1.65;

    // Paper halo under-stroke lifts the traced curve cleanly above visible background marks
    ctx.save();
    ctx.setLineDash([]);
    ctx.lineWidth = baseW + 2.6;
    ctx.globalAlpha = 0.72;
    ctx.strokeStyle = theme.paper;
    strokeCurve();
    ctx.restore();

    ctx.lineWidth = baseW;
    if (s.kind === "citation" && s.crossChannel) {
      ctx.setLineDash([]);
      ctx.strokeStyle = theme.cite;
    } else if (s.isAgent) {
      ctx.setLineDash([]);
      ctx.strokeStyle = theme.agent;
    } else {
      ctx.setLineDash([]);
      ctx.strokeStyle = theme.ink;
    }
    strokeCurve();

    // On Cascade Field, annotate cross-channel turns right at the branch bend
    if (layout.mode === "cascade" && s.crossChannel) {
      const rawCh = graph.channelById.get(s.toChannelId)?.name ?? s.toChannelId.slice(0, 8);
      const toCh = displayChannel(s.toChannelId, rawCh);
      ctx.font = `9.5px ${FONT_MONO}`;
      drawHaloText(
        ctx,
        `→ #${truncateLabel(toCh, 18)}`,
        Math.min(layout.plotRight - 8, to.x + 8),
        to.y - 2,
        s.kind === "citation" ? theme.cite : `rgba(${theme.inkRgb}, 0.9)`,
        theme.paper,
        "left",
      );
    }
  }
  ctx.setLineDash([]);

  // 3) Draw every step node in the traced pathway
  let focusedMark: PlottedMark | null = null;
  let focusedStep = pathway.steps[0];
  let hoveredMark: PlottedMark | null = null;
  let hoveredStep = pathway.steps[0];

  for (const step of pathway.steps) {
    const m = layout.markByEventId.get(step.event.id);
    if (!m) continue;
    const isFocus = step.event.id === focusId;
    const isReaderHover = Boolean(readerHoverEventId && step.event.id === readerHoverEventId);
    if (isFocus) {
      focusedMark = m;
      focusedStep = step;
    }
    if (isReaderHover) {
      hoveredMark = m;
      hoveredStep = step;
    }

    const r = isFocus ? 5.2 : isReaderHover ? 4.4 : isPinned ? 3.6 : 3.2;
    // Crisp paper ring halo around each traced bead so it separates cleanly from neighboring marks
    ctx.beginPath();
    ctx.arc(m.x, m.y, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = theme.paper;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
    ctx.fillStyle = step.event.audience === "agents" ? theme.paper : step.event.isAgent ? theme.agent : theme.ink;
    ctx.fill();
    ctx.lineWidth = isFocus ? 1.9 : 1.35;
    ctx.strokeStyle = step.event.isAgent ? theme.agent : theme.ink;
    ctx.stroke();

    if (isFocus) {
      // Unmistakable double reticle on the selected step
      ctx.beginPath();
      ctx.arc(m.x, m.y, 9.5, 0, Math.PI * 2);
      ctx.lineWidth = isPinned ? 1.6 : 1.25;
      ctx.strokeStyle = isPinned ? theme.now : `rgba(${theme.inkRgb}, 0.72)`;
      ctx.stroke();
      if (isPinned) {
        ctx.beginPath();
        ctx.arc(m.x, m.y, 13.5, 0, Math.PI * 2);
        ctx.lineWidth = 0.85;
        ctx.strokeStyle = theme.light ? "rgba(210, 70, 47, 0.36)" : "rgba(255, 90, 60, 0.38)";
        ctx.stroke();
      }
    } else if (isReaderHover) {
      ctx.beginPath();
      ctx.arc(m.x, m.y, 9.5, 0, Math.PI * 2);
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = step.event.isAgent ? theme.agent : theme.ink;
      ctx.stroke();
    }

    // Numbered step indices matching the Trace Reader 1-to-1
    const showNumeral = isPinned
      ? pathway.steps.length <= 24 || step.index === 1 || isFocus || isReaderHover || step.crossChannelFromPrev
      : pathway.steps.length <= 8 || step.index === 1 || isFocus || step.crossChannelFromPrev;
    if (showNumeral) {
      ctx.font = `700 9.5px ${FONT_MONO}`;
      const numY = m.y - (isFocus ? 17 : isReaderHover ? 14 : 11);
      drawHaloText(
        ctx,
        String(step.index),
        m.x,
        numY,
        isFocus && isPinned ? theme.now : isFocus || isReaderHover ? theme.ink : `rgba(${theme.inkRgb}, 0.88)`,
        theme.paper,
        "center",
      );
    }
  }

  // 4) Crisp hairline-backed on-sheet callout beside the focused (or reader-hovered) mark
  // Hover callout card only when inspecting on-canvas (when the detail sheet is open,
  // the focus ring on the node + highlighted row in the sidebar carry selection cleanly without covering the drawing).
  const calloutMark = !isPinned ? focusedMark : null;
  const calloutStep = !isPinned ? focusedStep : null;
  if (calloutMark && calloutStep) {
    const deltaStr = calloutStep.deltaMs !== null ? ` · +${formatDuration(calloutStep.deltaMs)}` : "";
    const roleTag = calloutStep.event.isAgent ? "agent" : "human";
    const actorLabel = displayActor(calloutStep.event.pubkey, calloutStep.event.isAgent, calloutStep.actorName);
    const channelLabel = displayChannel(calloutStep.event.channelId, calloutStep.channelName);
    const evShort = displayEventId(calloutStep.event.id);
    const shape = describeContentShape(calloutStep.event);

    const metaLine = `${formatClock(calloutStep.event.tsMs)} · #${truncateLabel(channelLabel, 18)} · ${truncateLabel(actorLabel, 16)} (${roleTag})${deltaStr}`;
    const shapeLine = `kind:${calloutStep.event.event.kind} · ${evShort} · ${shape.summary}`;

    const chStat = graph.channelById.get(calloutStep.event.channelId);
    const chStatLabel = chStat ? displayChannel(chStat.id, chStat.name) : "";
    const chainLine =
      pathway.steps.length > 1
        ? `Step ${calloutStep.index}/${pathway.steps.length} · ${calloutStep.relationLabel}${pathway.spanMs > 0 ? ` · span ${formatDuration(pathway.spanMs)}` : ""}${pathway.channelIds.size > 1 ? ` · ${pathway.channelIds.size} ch` : ""} · click to inspect linkage`
        : `Standalone${chStat ? ` · #${truncateLabel(chStatLabel, 14)} (${chStat.eventCount} ev)` : ""} · click to inspect`;

    ctx.font = `600 10.5px ${FONT_MONO}`;
    const w1 = ctx.measureText(metaLine).width;
    ctx.font = `10.5px ${FONT_MONO}`;
    const w2 = ctx.measureText(shapeLine).width;
    ctx.font = `9.5px ${FONT_MONO}`;
    const w3 = ctx.measureText(chainLine).width;

    const padX = 9;
    const padY = 6;
    const boxW = Math.min(layout.width - 28, Math.max(w1, w2, w3) + padX * 2);
    const boxH = 44 + padY * 2;

    const flipLeft = calloutMark.x + 16 + boxW > layout.width - 14;
    let bx = flipLeft ? calloutMark.x - 16 - boxW : calloutMark.x + 16;
    bx = Math.max(12, Math.min(layout.width - boxW - 12, bx));
    let by = calloutMark.y - boxH * 0.5;
    by = Math.max(layout.plotTop + 4, Math.min(layout.plotBottom - boxH - 8, by));

    ctx.save();
    ctx.fillStyle = theme.light ? "rgba(255, 255, 255, 0.92)" : "rgba(8, 8, 8, 0.90)";
    ctx.strokeStyle = `rgba(${theme.inkRgb}, 0.22)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(Math.floor(bx) + 0.5, Math.floor(by) + 0.5, Math.round(boxW), Math.round(boxH));
    ctx.fill();
    ctx.stroke();

    const tx = bx + padX;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";

    ctx.font = `600 10.5px ${FONT_MONO}`;
    ctx.fillStyle = calloutStep.event.isAgent ? theme.agent : theme.ink;
    ctx.fillText(metaLine, tx, by + padY + 7, boxW - padX * 2);

    ctx.font = `10.5px ${FONT_MONO}`;
    ctx.fillStyle = `rgba(${theme.inkRgb}, 0.88)`;
    ctx.fillText(shapeLine, tx, by + padY + 23, boxW - padX * 2);

    ctx.font = `9.5px ${FONT_MONO}`;
    ctx.fillStyle = `rgba(${theme.inkRgb}, 0.58)`;
    ctx.fillText(chainLine, tx, by + padY + 38, boxW - padX * 2);
    ctx.restore();
  }

  ctx.restore();
}
