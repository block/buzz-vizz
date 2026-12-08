// Archival 3:4 exhibition poster renderer & indexed PNG-8 raster optimizer for Pulse.
// Renders the current Pulse view (grain, window, scale, relief, order, theme, public mode)
// onto a print-ready 1800×2400 (300 DPI) monochrome broadside and encodes it as a compact,
// sharp, size-optimized PNG.
import { saveNativeFile } from "./firehose-client";
import {
  normalizeAmplitude,
  type PulsarGrain,
  type PulsarOrder,
  type PulsarRow,
  type PulsarScale,
  type PulsarSummary,
} from "./art-pulsar-model";
import {
  DARK_PALETTE,
  LIGHT_PALETTE,
  renderPulsarCanvas,
  type PulsarLayout,
} from "./art-pulsar-renderer";

/**
 * Logical poster width (fixed 900 -> 1800 px at 2× / 300 DPI) and adaptive height bounds.
 * Short stacks crop to balanced archival margins (~5:3 to 4:3) while dense stacks (60+ rows)
 * expand up to the classic 3:4 portrait ceiling (900×1200 -> 1800×2400 px).
 */
export const POSTER_LOGICAL_WIDTH = 900;
export const POSTER_MIN_LOGICAL_HEIGHT = 590;
export const POSTER_LOGICAL_HEIGHT = 1200;
export const POSTER_DPR = 2;
export const POSTER_PIXEL_WIDTH = POSTER_LOGICAL_WIDTH * POSTER_DPR;
export const POSTER_PIXEL_HEIGHT = POSTER_LOGICAL_HEIGHT * POSTER_DPR;

const POSTER_FIELD_TOP = 186; // 73.5px below top masthead rule (y = 112.5) -> ~81px above top peaks
const POSTER_BOTTOM_TO_RULE = 104.5; // 25px X-axis labels + 79.5px breathing room above bottom rule
const POSTER_FOOTER_BAND_H = 105.5; // bottom rule to bottom paper edge (76px below bee center)

/** 300 DPI expressed in pixels per meter for the PNG `pHYs` chunk. */
const PNG_PPM_300_DPI = 11811;

export type PulsePosterParams = {
  days: readonly PulsarRow[];
  summary: PulsarSummary;
  grain: PulsarGrain;
  windowLabel: string;
  scale: PulsarScale;
  relief: number;
  order: PulsarOrder;
  light: boolean;
  redact: boolean;
  nowSlot: number;
  relayUrl?: string | null;
  nowSec?: number;
};

export type PulsePosterResult = {
  blob: Blob;
  filename: string;
  width: number;
  height: number;
  bytes: number;
  optimized: boolean;
};

/** Compute flush Swiss-grid plot geometry and adaptive poster height (540..1200 logical px). */
export function computePosterPlotLayout(
  days: readonly PulsarRow[],
  ceiling: number,
  scale: PulsarScale,
  relief: number,
): PulsarLayout {
  const frameLeft = 72;
  const frameRight = POSTER_LOGICAL_WIDTH - 72; // 828
  const labelGutter = 64;
  const plotLeft = frameLeft + labelGutter; // 136
  const plotRight = frameRight; // 828
  const plotW = plotRight - plotLeft; // 692
  const shoulder = Math.round(Math.max(14, Math.min(28, plotW * 0.038)));
  const dataLeft = plotLeft + shoulder;
  const dataRight = plotRight - shoulder;

  // Maximum plot field available at the 3:4 portrait ceiling (900×1200).
  const maxUsableH =
    POSTER_LOGICAL_HEIGHT - POSTER_FOOTER_BAND_H - POSTER_BOTTOM_TO_RULE - POSTER_FIELD_TOP;

  const count = Math.max(1, days.length);
  // Match CP 1919 / Unknown Pleasures tight baseline pitch (~2% of plot width) so ridges
  // always stack densely with crisp hidden-line overlap instead of wide empty bands.
  const maxRowStep = Math.max(10, Math.min(14, plotW * 0.0205));
  const maxPeakCap = Math.min(182, maxUsableH * 0.25);

  let topHeadroom = Math.min(maxPeakCap * 0.55, 76);
  let rowStep = maxRowStep;
  let peakHeight = Math.min(maxPeakCap, Math.max(20, rowStep * relief));

  const passes = days.length > 0 ? 2 : 1;
  for (let p = 0; p < passes; p++) {
    const rawStep = count > 1 ? (maxUsableH - topHeadroom) / (count - 1) : maxRowStep;
    rowStep = Math.max(3.6, Math.min(maxRowStep, rawStep));
    peakHeight = Math.min(maxPeakCap, Math.max(20, rowStep * relief));

    if (days.length > 0) {
      const checkRows = Math.min(10, days.length);
      let maxProtrusion = 0;
      for (let i = 0; i < checkRows; i++) {
        const r = days[i];
        if (r.isPending || r.peakCount <= 0) continue;
        const amp = normalizeAmplitude(r.peakCount, ceiling, scale);
        const aboveRow0 = amp * peakHeight - i * rowStep;
        if (aboveRow0 > maxProtrusion) maxProtrusion = aboveRow0;
      }
      topHeadroom = Math.min(peakHeight, Math.max(8, maxProtrusion + 10));
    } else {
      topHeadroom = Math.min(peakHeight, Math.max(8, topHeadroom));
    }
  }

  const stackH = count > 1 ? (count - 1) * rowStep : 0;
  const visualH = stackH + topHeadroom;
  const hitCeiling = count > 1 && (maxUsableH - topHeadroom) / (count - 1) <= maxRowStep;
  const rawPosterH = hitCeiling
    ? POSTER_LOGICAL_HEIGHT
    : POSTER_FIELD_TOP + visualH + POSTER_BOTTOM_TO_RULE + POSTER_FOOTER_BAND_H;
  const posterHeight =
    Math.round(Math.max(POSTER_MIN_LOGICAL_HEIGHT, Math.min(POSTER_LOGICAL_HEIGHT, rawPosterH)) / 2) * 2;
  const actualUsableH = Math.max(
    60,
    posterHeight - POSTER_FOOTER_BAND_H - POSTER_BOTTOM_TO_RULE - POSTER_FIELD_TOP,
  );
  const slack = Math.max(0, actualUsableH - visualH);
  const topY = POSTER_FIELD_TOP + topHeadroom + slack * 0.48;
  const bottomY = topY + stackH;

  return {
    width: POSTER_LOGICAL_WIDTH,
    height: posterHeight,
    compact: false,
    plotLeft,
    plotRight,
    dataLeft,
    dataRight,
    topY,
    bottomY,
    rowStep,
    peakHeight,
    labelRightX: plotLeft - 12,
    dayCount: count,
  };
}

function appendRoundedRectSubpath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/** Single-pass evenodd silhouette of the Buzz bee (466×309 viewBox) for the poster colophon. */
function drawPosterBuzzBee(
  ctx: CanvasRenderingContext2D,
  x: number,
  centerY: number,
  widthPx: number,
  fill: string,
): void {
  const scale = widthPx / 466;
  const wingJoinA = Math.acos((128 - 91.7) / 91.7);

  ctx.save();
  ctx.translate(x + widthPx / 2, centerY);
  ctx.scale(scale, scale);
  ctx.translate(-233, -154.5);
  ctx.fillStyle = fill;

  ctx.beginPath();
  ctx.moveTo(128 + 34, 0);
  ctx.lineTo(338 - 34, 0);
  ctx.quadraticCurveTo(338, 0, 338, 34);
  ctx.arc(374.3, 154.5, 91.7, Math.PI + wingJoinA, Math.PI - wingJoinA, false);
  ctx.lineTo(338, 309 - 34);
  ctx.quadraticCurveTo(338, 309, 338 - 34, 309);
  ctx.lineTo(128 + 34, 309);
  ctx.quadraticCurveTo(128, 309, 128, 309 - 34);
  ctx.arc(91.7, 154.5, 91.7, wingJoinA, Math.PI * 2 - wingJoinA, false);
  ctx.lineTo(128, 34);
  ctx.quadraticCurveTo(128, 0, 128 + 34, 0);
  ctx.closePath();

  ctx.moveTo(193.3 + 27, 84.4);
  ctx.arc(193.3, 84.4, 27, 0, Math.PI * 2);
  ctx.closePath();

  ctx.moveTo(276 + 27, 84.4);
  ctx.arc(276, 84.4, 27, 0, Math.PI * 2);
  ctx.closePath();

  appendRoundedRectSubpath(ctx, 166.3, 157.2, 136.9, 38.3, 5);
  appendRoundedRectSubpath(ctx, 166.9, 235.1, 136.2, 37.6, 5);

  ctx.fill("evenodd");
  ctx.restore();
}

/** Draw tracked uppercase text cleanly across all Canvas 2D runtimes (no letterSpacing dependency). */
function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  trackingPx: number,
): void {
  let cursor = x;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    ctx.fillText(ch, cursor, y);
    const m = typeof ctx.measureText === "function" ? ctx.measureText(ch)?.width : 0;
    cursor += (m && Number.isFinite(m) && m > 0 ? m : 12) + trackingPx;
  }
}

function formatRelayHost(relayUrl?: string | null): string | null {
  if (!relayUrl) return null;
  try {
    return new URL(relayUrl).host;
  } catch {
    const cleaned = relayUrl.replace(/^wss?:\/\//i, "").split("/")[0]?.trim();
    return cleaned || null;
  }
}

function formatCalendarShortDate(sec: number): string {
  const d = new Date(sec * 1000);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatPosterDateRange(days: readonly PulsarRow[], fallback: string, nowSec: number): string {
  if (days.length === 0) return fallback.toUpperCase();
  const minStart = days.reduce((m, d) => Math.min(m, d.start), days[0].start);
  const rawMaxEnd = days.reduce((m, d) => {
    const lastDayStart = d.dayStarts[d.dayStarts.length - 1] ?? d.start;
    return Math.max(m, lastDayStart);
  }, days[0].start);
  const maxEnd = Math.max(minStart, Math.min(rawMaxEnd, nowSec));
  const d0 = new Date(minStart * 1000);
  const d1 = new Date(maxEnd * 1000);
  const fmt = (d: Date, withYear: boolean) =>
    d
      .toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        ...(withYear ? { year: "numeric" } : {}),
      })
      .toUpperCase();
  if (d0.getFullYear() === d1.getFullYear() && d0.getMonth() === d1.getMonth() && d0.getDate() === d1.getDate()) {
    return fmt(d1, true);
  }
  return `${fmt(d0, d0.getFullYear() !== d1.getFullYear())} – ${fmt(d1, true)}`;
}

const SCALE_LABELS: Record<PulsarScale, string> = {
  linear: "LINEAR SCALE",
  peak: "PEAK SCALE",
  log: "LOG SCALE",
  sqrt: "SQRT SCALE",
};

/** Build a clean, descriptive download filename for the exported poster PNG. */
export function buildPosterFilename(params: {
  grain: PulsarGrain;
  windowLabel: string;
  scale: PulsarScale;
  relief: number;
  order: PulsarOrder;
  redact: boolean;
  light: boolean;
  nowSec?: number;
}): string {
  const d = new Date((params.nowSec ?? Math.floor(Date.now() / 1000)) * 1000);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const win = params.windowLabel.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const reliefTag = `${Number(params.relief).toFixed(1)}x`;
  const sortTag = params.order === "oldest-front" ? "oldest" : "newest";
  const parts = ["buzz-pulse", params.grain, win || "all"];
  if (params.redact) parts.push("anon");
  if (params.light) parts.push("light");
  parts.push(`${yyyy}-${mm}-${dd}`, params.scale, reliefTag, sortTag);
  return `${parts.join("-")}.png`;
}

/** Render the archival Pulse poster onto `ctx` (adaptive height at 900 logical width, dpr=2). */
export function renderPulsePosterCanvas(
  ctx: CanvasRenderingContext2D,
  params: PulsePosterParams,
): PulsarLayout {
  const { days, summary, grain, scale, relief, light, redact, nowSlot, relayUrl } = params;
  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const palette = light ? LIGHT_PALETTE : DARK_PALETTE;
  const ruleInk = light ? "rgba(20, 20, 22, 0.16)" : "rgba(244, 244, 248, 0.16)";
  const sansFont = '-apple-system, BlinkMacSystemFont, "Inter", "Helvetica Neue", Arial, sans-serif';
  const monoFont = 'ui-monospace, "SF Mono", Menlo, monospace';
  const frameLeft = 72;
  const frameRight = POSTER_LOGICAL_WIDTH - 72;

  const posterDays: PulsarRow[] = days.map((row) =>
    row.isCurrent
      ? {
          ...row,
          isCurrent: false,
          labelShort: formatCalendarShortDate(row.start),
        }
      : row,
  );
  const posterLayout = computePosterPlotLayout(posterDays, summary.ceiling, scale, relief);
  const posterHeight = posterLayout.height;

  ctx.save();
  ctx.setTransform(POSTER_DPR, 0, 0, POSTER_DPR, 0, 0);

  // 1. Matte archival paper background.
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, POSTER_LOGICAL_WIDTH, posterHeight);

  // 2. Top masthead: iconic tracked title + honest date span + clean editorial caption.
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.font = `700 22px ${sansFont}`;
  ctx.fillStyle = palette.todayInk;
  drawTrackedText(ctx, "PULSE", frameLeft, 76, 6);

  const dateRange = formatPosterDateRange(days, summary.dateRangeLabel, nowSec);
  ctx.textAlign = "right";
  ctx.font = `500 11px ${monoFont}`;
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText(dateRange, frameRight, 75);

  const unitWord = grain === "week" ? (days.length === 1 ? "WEEK" : "WEEKS") : days.length === 1 ? "DAY" : "DAYS";
  const grainLine = `BUZZ COMMUNITY RELAY MESSAGES · ${days.length} ${unitWord} · 5-MIN INTERVALS`;
  const specLine = SCALE_LABELS[scale];

  ctx.font = `400 10px ${monoFont}`;
  ctx.fillStyle = palette.inkFaint;
  ctx.textAlign = "left";
  ctx.fillText(grainLine, frameLeft, 98);
  ctx.textAlign = "right";
  ctx.fillText(specLine, frameRight, 98);

  // Top hairline rule flush with frame edges.
  ctx.strokeStyle = ruleInk;
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(frameLeft, 112.5);
  ctx.lineTo(frameRight, 112.5);
  ctx.stroke();
  ctx.restore();

  // 3. Centerpiece CP 1919 ridgeline stack (timeless calendar dates, uniform monochrome ink, no UI chrome).
  renderPulsarCanvas({
    ctx,
    width: POSTER_LOGICAL_WIDTH,
    height: posterHeight,
    dpr: POSTER_DPR,
    days: posterDays,
    ceiling: summary.ceiling,
    grain,
    scale,
    relief,
    light,
    compact: false,
    focusIndex: null,
    focusSlot: null,
    nowSlot,
    livePulse: 0,
    skipBackground: true,
    showLiveBeacon: false,
    layoutOverride: posterLayout,
  });

  // 4. Bottom colophon: hairline rule + Buzz bee mark (+ relay host when not Public) + aggregate telemetry.
  ctx.save();
  ctx.setTransform(POSTER_DPR, 0, 0, POSTER_DPR, 0, 0);

  const footerRuleY = posterHeight - POSTER_FOOTER_BAND_H;
  ctx.strokeStyle = ruleInk;
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(frameLeft, footerRuleY);
  ctx.lineTo(frameRight, footerRuleY);
  ctx.stroke();

  const footerCenterY = footerRuleY + 29.5;
  drawPosterBuzzBee(ctx, frameLeft, footerCenterY, 18, palette.inkMuted);

  const relayHost = redact ? null : formatRelayHost(relayUrl);
  if (!redact && relayHost) {
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.font = `500 10px ${monoFont}`;
    ctx.fillStyle = palette.inkMuted;
    ctx.fillText(relayHost.toUpperCase(), frameLeft + 26, footerCenterY + 0.5);
  }

  const metricsParts: string[] = [];
  if (summary.totalMessages > 0) {
    metricsParts.push(`${summary.totalMessages.toLocaleString()} MESSAGES`);
  }
  if (summary.peakSlotValue > 0) {
    metricsParts.push(`PEAK ${Math.round(summary.peakSlotValue).toLocaleString()} PER 5 MIN`);
  }
  if (metricsParts.length > 0) {
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    ctx.font = `400 10px ${monoFont}`;
    ctx.fillStyle = palette.inkFaint;
    ctx.fillText(metricsParts.join(" · "), frameRight, footerCenterY + 0.5);
  }

  ctx.restore();
  return posterLayout;
}

// ---------------------------------------------------------------------------
// Optimized Indexed PNG-8 Encoder (zero external dependencies)
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return out;
}

async function zlibDeflate(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== "function") return null;
  try {
    const cs = new CompressionStream("deflate");
    let out: Uint8Array;
    if (typeof Response === "function" && typeof Blob === "function") {
      const copy = new Uint8Array(input.byteLength);
      copy.set(input);
      const blob = new Blob([copy]);
      if (typeof blob.stream === "function") {
        const ab = await new Response(blob.stream().pipeThrough(cs)).arrayBuffer();
        out = new Uint8Array(ab);
        return out.length >= 6 && (out[0] & 0x0f) === 8 ? out : null;
      }
    }
    const writer = cs.writable.getWriter();
    const reader = cs.readable.getReader();
    const CHUNK = 65536;
    const writePromise = (async () => {
      for (let off = 0; off < input.byteLength; off += CHUNK) {
        const end = Math.min(input.byteLength, off + CHUNK);
        const slice = new Uint8Array(end - off);
        slice.set(input.subarray(off, end));
        await writer.write(slice);
      }
      await writer.close();
    })();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    await writePromise;
    out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    // Validate RFC 1950 zlib CMF header (deflate method = 8).
    if (out.length < 6 || (out[0] & 0x0f) !== 8) return null;
    return out;
  } catch {
    return null;
  }
}

/**
 * Encode an opaque RGBA pixel buffer into an optimized 8-bit indexed PNG (color type 3)
 * with 300 DPI `pHYs` metadata and adaptive per-scanline filtering (None / Sub / Up).
 * Monochrome anti-aliased posters typically have <= 256 distinct colors, yielding a
 * 100% lossless file at ~20–35% the size of a standard 32-bit RGBA canvas PNG.
 */
export async function encodeOptimizedIndexedPng(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Uint8Array | null> {
  const pixelCount = width * height;
  if (pixelCount <= 0 || rgba.length < pixelCount * 4) return null;

  // 1. Collect unique opaque 24-bit RGB frequencies.
  const freq = new Map<number, number>();
  for (let i = 0; i < pixelCount; i++) {
    const off = i * 4;
    const key = (rgba[off] << 16) | (rgba[off + 1] << 8) | rgba[off + 2];
    freq.set(key, (freq.get(key) ?? 0) + 1);
  }

  // Sort colors by descending frequency so index 0 is the dominant paper background.
  const sorted = Array.from(freq.entries()).sort((a, b) => b[1] - a[1]);

  const palette: number[] = [];
  const colorToIndex = new Map<number, number>();

  if (sorted.length <= 256) {
    for (let i = 0; i < sorted.length; i++) {
      palette.push(sorted[i][0]);
      colorToIndex.set(sorted[i][0], i);
    }
  } else {
    // Keep top 192 exact colors (preserves bg, crisp ink, and primary anti-aliased grays),
    // then fill remaining 64 slots from quantized 5-bit RGB buckets so subpixel fringes map cleanly.
    const exactLimit = 192;
    for (let i = 0; i < exactLimit; i++) {
      palette.push(sorted[i][0]);
      colorToIndex.set(sorted[i][0], i);
    }
    const buckets = new Map<number, { rSum: number; gSum: number; bSum: number; weight: number }>();
    for (let i = exactLimit; i < sorted.length; i++) {
      const [rgb, weight] = sorted[i];
      const r = (rgb >>> 16) & 0xff;
      const g = (rgb >>> 8) & 0xff;
      const b = rgb & 0xff;
      const bKey = ((r >>> 3) << 10) | ((g >>> 3) << 5) | (b >>> 3);
      const acc = buckets.get(bKey);
      if (acc) {
        acc.rSum += r * weight;
        acc.gSum += g * weight;
        acc.bSum += b * weight;
        acc.weight += weight;
      } else {
        buckets.set(bKey, { rSum: r * weight, gSum: g * weight, bSum: b * weight, weight });
      }
    }
    const bucketCentroids = Array.from(buckets.values())
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 256 - palette.length);
    for (const c of bucketCentroids) {
      const rgb =
        (Math.round(c.rSum / c.weight) << 16) |
        (Math.round(c.gSum / c.weight) << 8) |
        Math.round(c.bSum / c.weight);
      if (!colorToIndex.has(rgb)) {
        colorToIndex.set(rgb, palette.length);
        palette.push(rgb);
      }
    }

    // Map remaining unique colors to their nearest palette entry (runs once per unique color).
    const palR = new Int32Array(palette.length);
    const palG = new Int32Array(palette.length);
    const palB = new Int32Array(palette.length);
    for (let i = 0; i < palette.length; i++) {
      palR[i] = (palette[i] >>> 16) & 0xff;
      palG[i] = (palette[i] >>> 8) & 0xff;
      palB[i] = palette[i] & 0xff;
    }
    for (let i = exactLimit; i < sorted.length; i++) {
      const rgb = sorted[i][0];
      if (colorToIndex.has(rgb)) continue;
      const r = (rgb >>> 16) & 0xff;
      const g = (rgb >>> 8) & 0xff;
      const b = rgb & 0xff;
      let bestIdx = 0;
      let bestDist = Number.MAX_SAFE_INTEGER;
      for (let p = 0; p < palette.length; p++) {
        const dr = r - palR[p];
        const dg = g - palG[p];
        const db = b - palB[p];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestDist) {
          bestDist = d;
          bestIdx = p;
        }
      }
      colorToIndex.set(rgb, bestIdx);
    }
  }

  // 2. Map pixels to 1-byte indices and apply per-row adaptive filtering (None / Sub / Up).
  const stride = width + 1;
  const filtered = new Uint8Array(height * stride);
  const prevRow = new Uint8Array(width);
  const currRow = new Uint8Array(width);
  const subBuf = new Uint8Array(width);
  const upBuf = new Uint8Array(width);

  for (let y = 0; y < height; y++) {
    const rowBase = y * width;
    let costNone = 0;
    let costSub = 0;
    let costUp = 0;

    for (let x = 0; x < width; x++) {
      const off = (rowBase + x) * 4;
      const key = (rgba[off] << 16) | (rgba[off + 1] << 8) | rgba[off + 2];
      const v = colorToIndex.get(key) ?? 0;
      currRow[x] = v;

      const s = (v - (x > 0 ? currRow[x - 1] : 0)) & 0xff;
      const u = (v - prevRow[x]) & 0xff;
      subBuf[x] = s;
      upBuf[x] = u;

      costNone += v < 128 ? v : 256 - v;
      costSub += s < 128 ? s : 256 - s;
      costUp += u < 128 ? u : 256 - u;
    }

    const outOff = y * stride;
    if (costUp <= costSub && costUp <= costNone) {
      filtered[outOff] = 2;
      filtered.set(upBuf, outOff + 1);
    } else if (costSub <= costNone) {
      filtered[outOff] = 1;
      filtered.set(subBuf, outOff + 1);
    } else {
      filtered[outOff] = 0;
      filtered.set(currRow, outOff + 1);
    }
    prevRow.set(currRow);
  }

  // 3. Compress filtered scanlines into RFC 1950 zlib stream for IDAT.
  const idatPayload = await zlibDeflate(filtered);
  if (!idatPayload) return null;

  // 4. Assemble PNG signature + IHDR + pHYs (300 DPI) + PLTE + IDAT + IEND.
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 3; // indexed color (PLTE)
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // standard filtering
  ihdr[12] = 0; // non-interlaced

  const phys = new Uint8Array(9);
  const physView = new DataView(phys.buffer);
  physView.setUint32(0, PNG_PPM_300_DPI, false);
  physView.setUint32(4, PNG_PPM_300_DPI, false);
  phys[8] = 1; // meters

  const plte = new Uint8Array(palette.length * 3);
  for (let i = 0; i < palette.length; i++) {
    const rgb = palette[i];
    plte[i * 3] = (rgb >>> 16) & 0xff;
    plte[i * 3 + 1] = (rgb >>> 8) & 0xff;
    plte[i * 3 + 2] = rgb & 0xff;
  }

  const chunks = [
    sig,
    makePngChunk("IHDR", ihdr),
    makePngChunk("pHYs", phys),
    makePngChunk("PLTE", plte),
    makePngChunk("IDAT", idatPayload),
    makePngChunk("IEND", new Uint8Array(0)),
  ];

  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const png = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    png.set(c, pos);
    pos += c.length;
  }
  return png;
}

function canvasToNativePngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === "function") {
      try {
        canvas.toBlob((blob) => resolve(blob), "image/png");
        return;
      } catch {
        // Fall through to toDataURL fallback.
      }
    }
    if (typeof canvas.toDataURL === "function") {
      try {
        const dataUrl = canvas.toDataURL("image/png");
        const comma = dataUrl.indexOf(",");
        if (comma > 0) {
          const bin = atob(dataUrl.slice(comma + 1));
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          resolve(new Blob([bytes], { type: "image/png" }));
          return;
        }
      } catch {
        // Ignore and return null.
      }
    }
    resolve(null);
  });
}

/**
 * Render the current Pulse view into an offscreen 1800px-wide adaptive-height poster canvas and return
 * the smallest valid PNG blob (preferring our indexed 300-DPI PNG-8 encoder over 32-bit RGBA).
 */
export async function exportPulsePoster(params: PulsePosterParams): Promise<PulsePosterResult> {
  const preLayout = computePosterPlotLayout(params.days, params.summary.ceiling, params.scale, params.relief);
  const pixelWidth = POSTER_PIXEL_WIDTH;
  const pixelHeight = Math.round(preLayout.height * POSTER_DPR);

  const canvas = document.createElement("canvas");
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize 2D canvas for poster export.");
  }

  renderPulsePosterCanvas(ctx, params);

  let indexedBlob: Blob | null = null;
  if (typeof ctx.getImageData === "function") {
    try {
      const img = ctx.getImageData(0, 0, pixelWidth, pixelHeight);
      const indexedBytes = await encodeOptimizedIndexedPng(img.data, pixelWidth, pixelHeight);
      if (indexedBytes && indexedBytes.byteLength > 0) {
        const exactBuf = indexedBytes.buffer.slice(
          indexedBytes.byteOffset,
          indexedBytes.byteOffset + indexedBytes.byteLength,
        ) as ArrayBuffer;
        indexedBlob = new Blob([exactBuf], { type: "image/png" });
      }
    } catch {
      indexedBlob = null;
    }
  }

  const nativeBlob = await canvasToNativePngBlob(canvas);

  let blob: Blob | null = null;
  let optimized = false;
  if (indexedBlob && nativeBlob) {
    if (indexedBlob.size <= nativeBlob.size) {
      blob = indexedBlob;
      optimized = true;
    } else {
      blob = nativeBlob;
      optimized = false;
    }
  } else if (indexedBlob) {
    blob = indexedBlob;
    optimized = true;
  } else if (nativeBlob) {
    blob = nativeBlob;
    optimized = false;
  }

  if (!blob) {
    throw new Error("Could not encode PNG poster.");
  }

  const filename = buildPosterFilename({
    grain: params.grain,
    windowLabel: params.windowLabel,
    scale: params.scale,
    relief: params.relief,
    order: params.order,
    redact: params.redact,
    light: params.light,
    nowSec: params.nowSec,
  });

  return {
    blob,
    filename,
    width: pixelWidth,
    height: pixelHeight,
    bytes: blob.size,
    optimized,
  };
}

/** Trigger a local file save for a generated raster poster blob (native Finder dialog on desktop). */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const now = Date.now();
  void saveNativeFile({
    blob,
    filename,
    prompt: "Save Pulse poster",
    startedAt: now,
    endedAt: now,
  })
    .then((res) => {
      if (res.status !== "unsupported") return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.rel = "noopener";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revoke errors.
        }
      }, 15_000);
    })
    .catch(() => {
      // ignore native save failure
    });
}

/** Format byte size compactly for button confirmation feedback (e.g. "96 KB"). */
export function formatExportBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
