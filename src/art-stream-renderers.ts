import {
  isWrappedOrEncryptedKind,
  NOSTR_COLUMNS,
  type CardLayout,
  type ComputedColumn,
  type ComputedGroup,
  type StreamPalette,
  type StreamPunch,
} from "./art-stream-types";

export const CARD_HEAD_H = 54;
export const SPROCKET_PITCH = 24;
export const FOLD_SPACING = 220;
const WATERMARK_PITCH = FOLD_SPACING * 5;
const WATERMARK_FIRST_OFFSET = 220;

const GEOMETRIC_FONT = '"Avenir Next", "Futura", "Century Gothic", "Helvetica Neue", sans-serif';
const KEYPUNCH_MONO = '"IBM Plex Mono", "SF Mono", ui-monospace, Menlo, monospace';

export type ColPulse = {
  intensity: number;
  isAgent: boolean;
};

export type RenderStreamPrintoutArgs = {
  ctx: CanvasRenderingContext2D;
  layout: CardLayout;
  palette: StreamPalette;
  punches: readonly StreamPunch[];
  scrollPx: number;
  tapeBottomY: number;
  panY?: number;
  baseNowMs: number;
  speedPxPerSec: number;
  colPulses: readonly ColPulse[];
  hoveredUid: number | null;
  selectedUid?: number | null;
  hoveredHeaderCol: number | null;
};

export function computeCardLayout(
  w: number,
  h: number,
  compact: boolean,
): CardLayout {
  const headH = CARD_HEAD_H;
  const sidePad = compact ? 10 : Math.max(14, Math.min(54, Math.round(w * 0.055)));
  const cardX = sidePad;
  const cardW = Math.max(232, w - sidePad * 2);
  const railW = compact ? 18 : 26;
  const leftMarginW = compact ? 48 : 54;
  const rightPad = compact ? 6 : 10;
  const matrixX = cardX + railW + leftMarginW;
  const matrixW = Math.max(130, cardW - railW * 2 - leftMarginW - rightPad);

  const totalWeight = NOSTR_COLUMNS.reduce((sum, c) => sum + c.weight, 0);
  const columns: ComputedColumn[] = [];
  let cursorX = matrixX;

  for (let i = 0; i < NOSTR_COLUMNS.length; i++) {
    const spec = NOSTR_COLUMNS[i];
    const cw =
      i === NOSTR_COLUMNS.length - 1
        ? matrixX + matrixW - cursorX
        : (matrixW * spec.weight) / totalWeight;
    columns.push({
      ...spec,
      colIndex: i,
      x: cursorX,
      w: cw,
    });
    cursorX += cw;
  }

  const groups: ComputedGroup[] = [];
  for (let i = 0; i < columns.length; i++) {
    const c = columns[i];
    const last = groups[groups.length - 1];
    if (last && last.id === c.group) {
      last.w += c.w;
      last.endCol = i;
    } else {
      groups.push({
        id: c.group,
        label: c.groupLabel,
        x: c.x,
        w: c.w,
        startCol: i,
        endCol: i,
      });
    }
  }

  return {
    w,
    h,
    compact,
    headH,
    cardX,
    cardW,
    railW,
    leftMarginW,
    matrixX,
    matrixW,
    columns,
    groups,
  };
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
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

/** Draw wide-tracked uppercase geometric typography reliably across all canvas engines. */
function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  y: number,
  trackingPx: number,
  align: "center" | "left" = "center",
) {
  if (trackingPx <= 0 || text.length <= 1) {
    ctx.textAlign = align;
    ctx.fillText(text, centerX, y);
    return;
  }
  const chars = Array.from(text);
  let totalW = 0;
  const widths = new Array<number>(chars.length);
  for (let i = 0; i < chars.length; i++) {
    const cw = ctx.measureText(chars[i]).width;
    widths[i] = cw;
    totalW += cw;
    if (i < chars.length - 1) totalW += trackingPx;
  }
  let x = align === "center" ? centerX - totalW * 0.5 : centerX;
  ctx.textAlign = "left";
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, y);
    x += widths[i] + trackingPx;
  }
}

/**
 * Physical continuous-feed fanfold paper silhouette:
 * straight left/right tractor-feed edges and a crisp micro-serrated burst-perforation
 * leading tear-off edge (exact same path used for cast shadow, paper fill, edge stroke, and clip).
 */
function cardSilhouettePath(
  ctx: CanvasRenderingContext2D,
  cardX: number,
  cardW: number,
  topY: number,
  bottomY: number,
  hasLeadingEdge: boolean,
) {
  ctx.beginPath();
  ctx.moveTo(cardX, topY);
  ctx.lineTo(cardX + cardW, topY);
  if (hasLeadingEdge) {
    const toothPitch = 7;
    const toothDepth = 1.8;
    const baseY = bottomY - toothDepth;
    ctx.lineTo(cardX + cardW, baseY);
    const count = Math.max(4, Math.floor(cardW / toothPitch));
    const step = cardW / count;
    for (let i = count; i > 0; i--) {
      const rightX = cardX + i * step;
      const midX = rightX - step * 0.5;
      const leftX = cardX + (i - 1) * step;
      ctx.lineTo(midX, bottomY);
      ctx.lineTo(leftX, baseY);
    }
  } else {
    ctx.lineTo(cardX + cardW, bottomY);
    ctx.lineTo(cardX, bottomY);
  }
  ctx.closePath();
}

function formatClock(tsMs: number): string {
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

/**
 * Viewport-space backdrop fill behind the continuous fanfold paper strip.
 */
function createBedFill(
  ctx: CanvasRenderingContext2D,
  h: number,
  pal: StreamPalette,
): CanvasGradient | string {
  if (pal.light) {
    return pal.bed;
  }
  const grad = ctx.createLinearGradient(0, 0, 0, Math.max(1, h));
  grad.addColorStop(0, "#111112");
  grad.addColorStop(0.5, pal.bed);
  grad.addColorStop(1, "#09090a");
  return grad;
}

function drawOpticalBed(
  ctx: CanvasRenderingContext2D,
  layout: CardLayout,
  bedFill: CanvasGradient | string,
) {
  ctx.fillStyle = bedFill;
  ctx.fillRect(0, 0, layout.w, layout.h);
}

function drawCardBodyAndShadows(
  ctx: CanvasRenderingContext2D,
  layout: CardLayout,
  pal: StreamPalette,
  cardBottomY: number,
  hasLeadingEdge: boolean,
) {
  const { w, h, headH, cardX, cardW } = layout;

  // Clip below the punch-head bar so the card's elevation shadow starts cleanly at the slot mouth
  // and wraps seamlessly around the left/right edges, bottom-left corner, and 45° IBM chamfer.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, headH, w, h - headH);
  ctx.clip();

  // Lightweight layered perimeter drop shadow (zero shadowBlur so Retina WKWebView avoids
  // full-canvas software Gaussian blurs at 60fps while preserving archival card elevation).
  const shadowColor = pal.light ? "24, 24, 22" : "0, 0, 0";
  const layers: readonly [number, number, number][] = pal.light
    ? [
        [10, 4, 0.045],
        [5, 2, 0.07],
        [2, 1, 0.095],
      ]
    : [
        [12, 5, 0.24],
        [6, 3, 0.34],
        [2, 1.5, 0.44],
      ];
  for (let i = 0; i < layers.length; i++) {
    const [lw, oy, alpha] = layers[i];
    ctx.save();
    ctx.translate(0, oy);
    cardSilhouettePath(ctx, cardX, cardW, headH - 24, cardBottomY, hasLeadingEdge);
    ctx.strokeStyle = `rgba(${shadowColor}, ${alpha})`;
    ctx.lineWidth = lw;
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();
  }

  // Primary card stock fill
  cardSilhouettePath(ctx, cardX, cardW, headH - 24, cardBottomY, hasLeadingEdge);
  ctx.fillStyle = pal.card;
  ctx.fill();

  // Subtle archival paper edge highlight
  cardSilhouettePath(ctx, cardX, cardW, headH, cardBottomY, hasLeadingEdge);
  ctx.strokeStyle = pal.cardEdge;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.restore();
}

function appendRoundedRectSubpath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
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

function drawArcText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  radius: number,
  centerAngle: number,
  stepRad: number,
  bottom: boolean,
) {
  const chars = Array.from(text);
  const span = stepRad * Math.max(0, chars.length - 1);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === " ") continue;
    const angle = bottom
      ? centerAngle + span * 0.5 - i * stepRad
      : centerAngle - span * 0.5 + i * stepRad;
    ctx.save();
    ctx.translate(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    ctx.rotate(bottom ? angle - Math.PI * 0.5 : angle + Math.PI * 0.5);
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  }
}

/**
 * Single-pass evenodd silhouette of the Buzz bee (matching BuzzLogo viewBox 466×309)
 * so the watermark renders as a clean flat monochrome ink print with zero double-alpha seams.
 */
function drawBuzzBeeWatermark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  widthPx: number,
  fill: string,
) {
  const scale = widthPx / 466;
  const wingJoinA = Math.acos((128 - 91.7) / 91.7);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.translate(-233, -154.5);
  ctx.fillStyle = fill;

  ctx.beginPath();
  // Outer continuous Buzz bee silhouette (rounded center body fused cleanly with both wings)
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

  // Knocked-out eyes & twin bee stripes via evenodd fill rule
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

/** Fast deterministic [0, 1] hash for per-stamp placement, tilt, and organic ink texture. */
function stampHash(idx: number, salt: number): number {
  let h = (Math.imul(idx + 1, 374761393) + Math.imul(salt + 1, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

/** Core concentric seal + curved IBM legend + Buzz bee geometry shared by bleed & core passes. */
function drawSealGeometry(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  primaryInk: string,
  secondaryInk: string,
  strokeScale = 1,
) {
  const sw = Math.max(0.85, Math.pow(r / 155, 0.4)) * strokeScale;

  // Delicate architectural concentric seal hairlines
  ctx.strokeStyle = primaryInk;
  ctx.lineWidth = 0.82 * sw;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 0.48 * sw;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.945, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 0.68 * sw;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
  ctx.stroke();

  // Fine inner concentric ripples & hairline cardinal radial ticks
  ctx.strokeStyle = secondaryInk;
  ctx.lineWidth = 0.42 * sw;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.655, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 0.34 * sw;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.59, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 0.5 * sw;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5;
    ctx.moveTo(cx + Math.cos(a) * r * 0.655, cy + Math.sin(a) * r * 0.655);
    ctx.lineTo(cx + Math.cos(a) * r * 0.72, cy + Math.sin(a) * r * 0.72);
  }
  ctx.stroke();

  // 3 o'clock and 9 o'clock diamond pips separating the curved seal legends
  const bandR = r * 0.832;
  const pip = Math.max(2, r * 0.026);
  ctx.fillStyle = primaryInk;
  for (const side of [-1, 1]) {
    const px = cx + side * bandR;
    ctx.beginPath();
    ctx.moveTo(px, cy - pip);
    ctx.lineTo(px + pip, cy);
    ctx.lineTo(px, cy + pip);
    ctx.lineTo(px - pip, cy);
    ctx.closePath();
    ctx.fill();
  }

  // Curved wide-tracked IBM geometric legends
  const fontPx = Math.max(6.8, r * 0.106);
  ctx.font = `600 ${fontPx.toFixed(1)}px ${GEOMETRIC_FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  drawArcText(ctx, "BUZZ  VIZZ", cx, cy, bandR, -Math.PI * 0.5, 0.165, false);
  drawArcText(ctx, "RELAY  STREAM", cx, cy, bandR, Math.PI * 0.5, 0.132, true);

  // Centered Buzz bee colophon mark
  drawBuzzBeeWatermark(ctx, cx, cy, r * 0.84, primaryInk);
}

type StampSpriteEntry = {
  canvas: HTMLCanvasElement;
  radius: number;
  pad: number;
};

const stampSpriteCache = new Map<string, StampSpriteEntry>();

/**
 * Pre-render a tactile vintage rubber-stamp impression with capillary ink bleed into
 * horizontal paper fibers and subtle uneven hand-stamp pressure. Cached per quantized size,
 * theme, and 4 organic impression variants so scrolling stays 60fps and flicker-free.
 */
function getWatermarkStampSprite(
  radius: number,
  light: boolean,
  variant: number,
): StampSpriteEntry | null {
  if (typeof document === "undefined") return null;
  const qR = Math.max(48, Math.round(radius / 8) * 8);
  const key = `${light ? "L" : "D"}:${qR}:${variant}`;
  const cached = stampSpriteCache.get(key);
  if (cached) return cached;

  const pad = 16;
  const half = qR + pad;
  const oversample = 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(half * 2 * oversample);
  canvas.height = Math.ceil(half * 2 * oversample);
  const sctx = canvas.getContext("2d");
  if (!sctx) return null;

  // Deep archival iron-gall slate ink on light ivory stock; pale archival silver-chalk ink on dark stock
  const stampRgb = light ? "40, 48, 58" : "218, 215, 206";

  sctx.save();
  sctx.scale(oversample, oversample);

  // Layer A: Tight calendered-cardstock dye-ink capillary bleed halo (keeps hairlines crisp)
  sctx.save();
  sctx.shadowColor = `rgba(${stampRgb}, 0.34)`;
  sctx.shadowBlur = 2.0;
  drawSealGeometry(
    sctx,
    half,
    half,
    qR,
    `rgba(${stampRgb}, 0.22)`,
    `rgba(${stampRgb}, 0.13)`,
    1.2,
  );
  sctx.shadowBlur = 1.0;
  drawSealGeometry(
    sctx,
    half - 0.9,
    half - 0.15,
    qR,
    `rgba(${stampRgb}, 0.11)`,
    `rgba(${stampRgb}, 0.06)`,
    1.05,
  );
  drawSealGeometry(
    sctx,
    half + 0.9,
    half + 0.15,
    qR,
    `rgba(${stampRgb}, 0.11)`,
    `rgba(${stampRgb}, 0.06)`,
    1.05,
  );
  sctx.restore();

  // Layer B: Core rubber-stamp impression with slight soft wet-ink edge feather
  sctx.save();
  sctx.shadowColor = `rgba(${stampRgb}, 0.36)`;
  sctx.shadowBlur = 0.55;
  drawSealGeometry(
    sctx,
    half,
    half,
    qR,
    `rgba(${stampRgb}, 0.9)`,
    `rgba(${stampRgb}, 0.56)`,
    1.0,
  );
  sctx.restore();

  // Layer C: Subtle micro-wicks hugging ink perimeters where dye ink met dense cardstock fibers
  const seedBase = variant * 1009 + qR * 17;
  const ringRadii = [qR, qR * 0.945, qR * 0.832, qR * 0.72, qR * 0.42];
  sctx.save();
  sctx.lineCap = "round";
  for (let i = 0; i < 72; i++) {
    const ringR = ringRadii[i % ringRadii.length];
    const ang = stampHash(seedBase + i, 11) * Math.PI * 2;
    const radJitter = (stampHash(seedBase + i, 12) - 0.5) * (ringR === qR * 0.42 ? qR * 0.24 : 3.0);
    const fx = half + Math.cos(ang) * (ringR + radJitter);
    const fy = half + Math.sin(ang) * (ringR + radJitter);
    const len = 1.2 + stampHash(seedBase + i, 13) * 2.6;
    const tilt = (stampHash(seedBase + i, 14) - 0.5) * 0.28;
    const alpha = 0.12 + stampHash(seedBase + i, 15) * 0.2;
    sctx.strokeStyle = `rgba(${stampRgb}, ${alpha.toFixed(3)})`;
    sctx.lineWidth = 0.45 + stampHash(seedBase + i, 16) * 0.35;
    sctx.beginPath();
    sctx.moveTo(fx - Math.cos(tilt) * len * 0.5, fy - Math.sin(tilt) * len * 0.5);
    sctx.lineTo(fx + Math.cos(tilt) * len * 0.5, fy + Math.sin(tilt) * len * 0.5);
    sctx.stroke();
  }
  sctx.restore();

  // Layer D: Uneven hand-stamp pad pickup + calendered cardstock micro-tooth via destination-out
  sctx.save();
  sctx.globalCompositeOperation = "destination-out";

  // Subtle tilt-pressure falloff (one side of the rubber stamp pressed firmer than the opposite)
  const tiltAngle = stampHash(variant, 21) * Math.PI * 2;
  const gdx = Math.cos(tiltAngle) * qR;
  const gdy = Math.sin(tiltAngle) * qR;
  const pressGrad = sctx.createLinearGradient(half - gdx, half - gdy, half + gdx, half + gdy);
  pressGrad.addColorStop(0, "rgba(0, 0, 0, 0)");
  pressGrad.addColorStop(0.55, "rgba(0, 0, 0, 0.06)");
  pressGrad.addColorStop(1, "rgba(0, 0, 0, 0.28)");
  sctx.fillStyle = pressGrad;
  sctx.fillRect(0, 0, half * 2, half * 2);

  // Fine uninked ink-pad mottle & calendered paper micro-pores (most visible across solid bee fill)
  for (let i = 0; i < 360; i++) {
    const a = stampHash(seedBase + i, 31) * Math.PI * 2;
    const dist = Math.sqrt(stampHash(seedBase + i, 32)) * (qR + 4);
    const px = half + Math.cos(a) * dist;
    const py = half + Math.sin(a) * dist;
    const pw = 0.65 + stampHash(seedBase + i, 33) * 1.8;
    const ph = 0.55 + stampHash(seedBase + i, 34) * 1.05;
    const pa = 0.16 + stampHash(seedBase + i, 35) * 0.34;
    sctx.fillStyle = `rgba(0, 0, 0, ${pa.toFixed(3)})`;
    sctx.fillRect(px - pw * 0.5, py - ph * 0.5, pw, ph);
  }
  sctx.restore();

  sctx.restore();

  if (stampSpriteCache.size >= 16) {
    stampSpriteCache.clear();
  }
  const entry: StampSpriteEntry = { canvas, radius: qR, pad };
  stampSpriteCache.set(key, entry);
  return entry;
}

/**
 * Vintage archival seal watermark printed onto the continuous fanfold paper stock,
 * scrolling with the paper underneath live printed event marks.
 */
function drawArchivalSealWatermark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  angle: number,
  pressure: number,
  variant: number,
  pal: StreamPalette,
) {
  const baseAlpha = (pal.light ? 0.22 : 0.18) * pressure;
  const sprite = getWatermarkStampSprite(r, pal.light, variant);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  if (sprite) {
    const scaleRatio = r / sprite.radius;
    const drawHalf = (sprite.radius + sprite.pad) * scaleRatio;
    ctx.globalAlpha = baseAlpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(sprite.canvas, -drawHalf, -drawHalf, drawHalf * 2, drawHalf * 2);
  } else {
    // Direct vector fallback for headless/test environments without offscreen 2D contexts
    const stampRgb = pal.light ? "40, 48, 58" : "218, 215, 206";
    drawSealGeometry(
      ctx,
      0,
      0,
      r,
      `rgba(${stampRgb}, ${(baseAlpha * 0.9).toFixed(3)})`,
      `rgba(${stampRgb}, ${(baseAlpha * 0.58).toFixed(3)})`,
    );
  }

  ctx.restore();
}

function drawCardArchitecture(
  ctx: CanvasRenderingContext2D,
  layout: CardLayout,
  pal: StreamPalette,
  bedFill: CanvasGradient | string,
  scrollPx: number,
  panY: number,
  cardBottomY: number,
  hasLeadingEdge: boolean,
  baseNowMs: number,
  speedPxPerSec: number,
  activeColIndex: number | null,
) {
  const { headH, cardX, cardW, railW, matrixX, matrixW, columns, groups, compact } = layout;
  const scrollPos = scrollPx + panY;

  // 0. Hand-stamped archival Buzz Vizz seal watermark on the calmer right half of the card:
  //    scaled down 10% around its center origin (with a slight rightward nudge), spaced every
  //    5 fanfold sheets for generous archival breathing room, with locked-to-paper X/Y drift,
  //    subtle hand-stamp tilt, and calendered-cardstock dye-ink bleed.
  const rightEdge = matrixX + matrixW;
  const appGroup = groups.find((g) => g.id === "app");
  const liveGroup = groups.find((g) => g.id === "live");
  const oneAppColW = appGroup ? appGroup.w / 3 : matrixW * 0.045;
  const calmZoneW = liveGroup ? rightEdge - liveGroup.x : matrixW * 0.72;
  const baseRightInset = oneAppColW * 1.05;
  const maxFitRadius = Math.max(48, (calmZoneW - baseRightInset) * 0.48);
  const anchorRadius = Math.min(Math.max(64, Math.min(215, matrixW * 0.168)), maxFitRadius);
  const wmRadius = anchorRadius * 0.9;
  const baseCenterX = rightEdge - baseRightInset - anchorRadius + anchorRadius * 0.05;
  const maxCenterX = rightEdge - oneAppColW * 0.42 - wmRadius;
  const minCenterX =
    (liveGroup ? liveGroup.x + liveGroup.w * 0.24 : matrixX + matrixW * 0.34) + wmRadius;

  const minPaperY = scrollPos - (cardBottomY - headH) - wmRadius - 36;
  const maxPaperY = scrollPos + wmRadius + 36;
  const firstStampIdx = Math.max(0, Math.floor((minPaperY - WATERMARK_FIRST_OFFSET) / WATERMARK_PITCH));
  const lastStampIdx = Math.ceil((maxPaperY - WATERMARK_FIRST_OFFSET) / WATERMARK_PITCH);

  for (let stampIdx = firstStampIdx; stampIdx <= lastStampIdx; stampIdx++) {
    const hx = stampHash(stampIdx, 1) * 2 - 1;
    const hy = stampHash(stampIdx, 2) * 2 - 1;
    const hr = stampHash(stampIdx, 3) * 2 - 1;
    const hp = stampHash(stampIdx, 4);

    const paperY = WATERMARK_FIRST_OFFSET + stampIdx * WATERMARK_PITCH;
    const cy = headH + (scrollPos - paperY) + hy * 22;
    if (cy + wmRadius + 20 < headH || cy - wmRadius - 20 > cardBottomY) continue;

    let stampX = baseCenterX + hx * oneAppColW * 0.68;
    if (minCenterX < maxCenterX) {
      stampX = Math.max(minCenterX, Math.min(maxCenterX, stampX));
    }
    const stampAngle = hr * 0.115; // subtle ±6.6° hand-stamp imperfection
    const pressure = 0.88 + hp * 0.22;
    const variant = ((stampIdx % 4) + 4) % 4;

    drawArchivalSealWatermark(ctx, stampX, cy, wmRadius, stampAngle, pressure, variant, pal);
  }

  // 1. Clean 1-to-1 Nostr event-kind column tracks (no printed 0-9 grids or scrolling horizontal rules)
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];

    if (activeColIndex === i) {
      ctx.fillStyle = `rgba(${pal.inkRgb}, ${pal.light ? 0.055 : 0.065})`;
      ctx.fillRect(col.x, headH, col.w, cardBottomY - headH);
    }

    const isGroupBoundary = groups.some((g) => g.startCol === i);
    const cx = Math.round(col.x) + 0.5;
    ctx.strokeStyle = isGroupBoundary ? pal.hairlineStrong : pal.hairline;
    ctx.lineWidth = isGroupBoundary ? 0.95 : 0.65;
    ctx.beginPath();
    ctx.moveTo(cx, headH);
    ctx.lineTo(cx, cardBottomY);
    ctx.stroke();
  }

  // Right outer boundary of punch matrix
  const rightMatX = Math.round(matrixX + matrixW) + 0.5;
  ctx.strokeStyle = pal.hairlineStrong;
  ctx.lineWidth = 0.95;
  ctx.beginPath();
  ctx.moveTo(rightMatX, headH);
  ctx.lineTo(rightMatX, cardBottomY);
  ctx.stroke();

  // 2. Fanfold creases & left-margin printed timestamps (smooth float Y locked to paper)
  const rowOffset = ((scrollPos % SPROCKET_PITCH) + SPROCKET_PITCH) % SPROCKET_PITCH;
  const foldOffset = ((scrollPos % FOLD_SPACING) + FOLD_SPACING) % FOLD_SPACING;

  ctx.save();
  ctx.font = compact
    ? `500 7.5px ${KEYPUNCH_MONO}`
    : `500 8px ${KEYPUNCH_MONO}`;
  ctx.textBaseline = "middle";

  for (let y = headH + foldOffset; y < cardBottomY - 6; y += FOLD_SPACING) {
    const distFromHead = y - headH - panY;
    if (scrollPx < 24 && distFromHead < 24) {
      continue;
    }
    const foldNum = Math.max(1, Math.round((scrollPx - distFromHead) / FOLD_SPACING) + 1);
    const ageSec = Math.max(0, distFromHead / Math.max(1, speedPxPerSec));
    const stampMs = baseNowMs - ageSec * 1000;

    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = pal.foldDark;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cardX + 4, y);
    ctx.lineTo(cardX + cardW - 4, y);
    ctx.stroke();
    ctx.restore();

    // Side V-notches exposing the dark slate platen underneath
    ctx.fillStyle = bedFill;
    ctx.beginPath();
    ctx.moveTo(cardX, y - 3.5);
    ctx.lineTo(cardX + 4.5, y);
    ctx.lineTo(cardX, y + 3.5);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(cardX + cardW, y - 3.5);
    ctx.lineTo(cardX + cardW - 4.5, y);
    ctx.lineTo(cardX + cardW, y + 3.5);
    ctx.closePath();
    ctx.fill();

    const stampX = cardX + railW + 5;
    ctx.fillStyle = pal.muted;
    ctx.textAlign = "left";
    ctx.fillText(formatClock(stampMs), stampX, y - 7);
    if (!compact) {
      ctx.fillStyle = `rgba(${pal.inkRgb}, 0.32)`;
      ctx.fillText(`BV·${String(foldNum).padStart(4, "0")}`, stampX, y + 8);
    }
  }
  ctx.restore();

  // 3. Symmetric tractor-feed sprocket holes punching through to the printer platen underneath
  const holeR = compact ? 3.1 : 3.9;
  const leftHoleX = Math.round(cardX + railW * 0.5);
  const rightHoleX = Math.round(cardX + cardW - railW * 0.5);
  const sprocketFill = pal.sprocket || bedFill;
  const sprocketRim = pal.light ? "rgba(63, 66, 61, 0.24)" : "rgba(216, 213, 204, 0.16)";
  const sprocketCutoffY = hasLeadingEdge ? cardBottomY - 8 : cardBottomY - 6;

  for (let y = headH + rowOffset; y < sprocketCutoffY; y += SPROCKET_PITCH) {
    drawSprocketHole(ctx, leftHoleX, y, holeR, sprocketFill, sprocketRim);
    drawSprocketHole(ctx, rightHoleX, y, holeR, sprocketFill, sprocketRim);
  }
}

function drawSprocketHole(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  bedFill: CanvasGradient | string,
  rimStroke: string | null,
) {
  ctx.fillStyle = bedFill;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  if (rimStroke) {
    ctx.strokeStyle = rimStroke;
    ctx.lineWidth = 0.75;
    ctx.stroke();
  }
}

function drawPunchHead(
  ctx: CanvasRenderingContext2D,
  layout: CardLayout,
  pal: StreamPalette,
  colPulses: readonly ColPulse[],
  activeColIndex: number | null,
  hoveredHeaderCol: number | null,
) {
  const { headH, cardX, cardW, railW, matrixX, matrixW, columns, groups, compact } = layout;

  // Cast shadow beneath the print-head platen bar onto the emerging continuous fanfold sheet
  const drop = ctx.createLinearGradient(0, headH, 0, headH + 14);
  drop.addColorStop(0, pal.light ? "rgba(18, 20, 22, 0.24)" : "rgba(0, 0, 0, 0.78)");
  drop.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = drop;
  ctx.fillRect(cardX, headH, cardW, 14);

  // Archival telemetry printer platen header band
  const headGrad = ctx.createLinearGradient(0, 0, 0, headH);
  headGrad.addColorStop(0, pal.headTop);
  headGrad.addColorStop(1, pal.headBottom);
  ctx.fillStyle = headGrad;
  ctx.fillRect(cardX, 0, cardW, headH);

  // Crisp outer header borders
  ctx.strokeStyle = pal.cardEdge;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cardX + 0.5, 0);
  ctx.lineTo(cardX + 0.5, headH);
  ctx.moveTo(cardX + cardW - 0.5, 0);
  ctx.lineTo(cardX + cardW - 0.5, headH);
  ctx.stroke();

  // Subtle tractor-feed drive index guides aligned over the left & right sprocket columns
  const leftDriveX = Math.round(cardX + railW * 0.5);
  const rightDriveX = Math.round(cardX + cardW - railW * 0.5);
  ctx.strokeStyle = pal.hairlineStrong;
  ctx.lineWidth = 0.85;
  for (const dx of [leftDriveX, rightDriveX]) {
    ctx.beginPath();
    ctx.arc(dx, 27, compact ? 2.8 : 3.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(dx, 14);
    ctx.lineTo(dx, 21);
    ctx.moveTo(dx, 33);
    ctx.lineTo(dx, headH - 4);
    ctx.stroke();
  }

  // Horizontal field rule separating wide-tracked super-groups from Nostr kind codes
  ctx.strokeStyle = pal.hairlineStrong;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(matrixX, 20.5);
  ctx.lineTo(matrixX + matrixW, 20.5);
  ctx.stroke();

  // Precision twin-ruled platen feed lip where the printed fanfold paper emerges
  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.moveTo(cardX, headH - 3.5);
  ctx.lineTo(cardX + cardW, headH - 3.5);
  ctx.stroke();

  ctx.strokeStyle = pal.headBorder;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(cardX, headH - 0.5);
  ctx.lineTo(cardX + cardW, headH - 0.5);
  ctx.stroke();

  ctx.save();
  ctx.textBaseline = "middle";

  // Left margin header ("TIME") in wide-tracked geometric style (matches local 24h HH:MM:SS stamps)
  ctx.font = `500 7.5px ${GEOMETRIC_FONT}`;
  ctx.fillStyle = pal.muted;
  drawTrackedText(ctx, "TIME", cardX + railW + 5, 33, 1.4, "left");

  // Top super-group labels in wide-tracked archival geometric uppercase
  ctx.font = `600 8px ${GEOMETRIC_FONT}`;
  for (let g = 0; g < groups.length; g++) {
    const grp = groups[g];
    const gx = Math.round(grp.x) + 0.5;
    ctx.strokeStyle = pal.hairlineStrong;
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.moveTo(gx, 4);
    ctx.lineTo(gx, headH - 1);
    ctx.stroke();

    ctx.fillStyle = pal.ink;
    const grpLabel =
      grp.w < 54
        ? grp.id === "private"
          ? "PRIV"
          : grp.id === "channels"
            ? "CHAN"
            : grp.label
        : grp.label;
    const tracking = grp.w > 110 ? 3.2 : grp.w > 70 ? 2.0 : grp.w > 48 ? 1.1 : 0.4;
    drawTrackedText(ctx, grpLabel, grp.x + grp.w * 0.5, 11.5, tracking, "center");
  }

  // 1-to-1 Nostr kind column cells + hover highlight + print-head stylus hammer indicator
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    const isHovHeader = hoveredHeaderCol === i;
    const isActiveCol = activeColIndex === i;

    if (!groups.some((g) => g.startCol === i)) {
      const cx = Math.round(col.x) + 0.5;
      ctx.strokeStyle = pal.hairline;
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.moveTo(cx, 21);
      ctx.lineTo(cx, headH - 1);
      ctx.stroke();
    }

    if (isHovHeader || isActiveCol) {
      ctx.fillStyle = `rgba(${pal.inkRgb}, ${isHovHeader ? 0.11 : 0.055})`;
      ctx.fillRect(col.x + 1, 21, Math.max(0, col.w - 1), headH - 22);
    }

    const centerX = col.x + col.w * 0.5;
    const labelText = col.w < 36 ? col.shortCode : col.code;
    ctx.font = isHovHeader
      ? `700 8.5px ${KEYPUNCH_MONO}`
      : `500 8px ${KEYPUNCH_MONO}`;
    ctx.textAlign = "center";
    ctx.fillStyle = isHovHeader || isActiveCol ? pal.ink : `rgba(${pal.inkRgb}, 0.8)`;
    ctx.fillText(labelText, centerX, 32);

    // Per-column print-stylus hammer indicator: rests above the platen slot and strikes downward on live ink output
    const nibW = Math.max(4, Math.min(col.w * 0.48, 14));
    const pulse = colPulses[i];
    const intensity = pulse ? pulse.intensity : 0;

    ctx.fillStyle = isHovHeader
      ? `rgba(${pal.inkRgb}, 0.85)`
      : isActiveCol
        ? `rgba(${pal.inkRgb}, 0.45)`
        : `rgba(${pal.inkRgb}, 0.16)`;
    ctx.fillRect(centerX - nibW * 0.5, headH - 8, nibW, 2);

    if (intensity > 0.03) {
      const strikeDrop = intensity * 2.4;
      ctx.fillStyle = pal.hole || `rgba(${pal.inkRgb}, ${Math.min(1, 0.45 + intensity * 0.55)})`;
      ctx.globalAlpha = Math.min(1, 0.35 + intensity * 0.65);
      ctx.fillRect(centerX - nibW * 0.5, headH - 7.5 + strikeDrop, nibW, 3.2);
      ctx.globalAlpha = 1;
    }
  }

  // Right outer divider of punch matrix on head bar
  const rightMatX = Math.round(matrixX + matrixW) + 0.5;
  ctx.strokeStyle = pal.hairlineStrong;
  ctx.lineWidth = 0.95;
  ctx.beginPath();
  ctx.moveTo(rightMatX, 4);
  ctx.lineTo(rightMatX, headH - 1);
  ctx.stroke();

  ctx.restore();
}

/**
 * Clean flat uniform printed ink marks on the continuous fanfold stream printout.
 * Horizontal X/W stays snapped for razor-sharp stationary vertical edges, while vertical Y
 * stays pure floating-point so vertical motion anti-aliases smoothly on 1x and 2x displays.
 *   - Human : rounded capsule / circular mark
 *   - Agent : sharp-cornered rectangular / square mark
 */
function drawMessageMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  isAgent: boolean,
  markFill: CanvasGradient | string,
) {
  const sx = Math.round(x);
  const sw = Math.max(4, Math.round(w));
  ctx.fillStyle = markFill;
  if (isAgent) {
    ctx.fillRect(sx, y, sw, h);
  } else {
    roundedRectPath(ctx, sx, y, sw, h, sw * 0.5);
    ctx.fill();
  }
}

function drawCircleMark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  markFill: CanvasGradient | string,
) {
  ctx.fillStyle = markFill;
  ctx.beginPath();
  ctx.arc(Math.round(cx), cy, r, 0, Math.PI * 2);
  ctx.fill();
}

function drawRectMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  markFill: CanvasGradient | string,
) {
  ctx.fillStyle = markFill;
  ctx.fillRect(Math.round(x), y, Math.max(2, Math.round(w)), h);
}

export type TraceableLinks = {
  edges: Array<[StreamPunch, StreamPunch]>;
  tracedUids: Set<number>;
  edgeKeys: Set<string>;
};

/**
 * Collect strictly traceable event-to-event edges reachable from `focal` via explicit Nostr
 * protocol references (`e`, `q`, `buzz:request` tags):
 *   1) Upstream ancestors: follow outgoing `refEventIds` from `focal` (parent / root / request).
 *   2) Downstream descendants: follow incoming references pointing to `focal` (replies / reactions /
 *      deletions / pins / thread-tagged events) without leaking sideways into unrelated siblings.
 */
export function collectTraceableLinks(
  punches: readonly StreamPunch[],
  focal: StreamPunch,
): TraceableLinks {
  const byId = new Map<string, StreamPunch>();
  const incoming = new Map<string, StreamPunch[]>();

  for (let i = 0; i < punches.length; i++) {
    const p = punches[i];
    if (p.event.id) byId.set(p.event.id, p);
    const refs = p.refEventIds;
    if (!refs || refs.length === 0) continue;
    for (let j = 0; j < refs.length; j++) {
      const targetId = refs[j];
      let list = incoming.get(targetId);
      if (!list) {
        list = [];
        incoming.set(targetId, list);
      }
      list.push(p);
    }
  }

  const edges: Array<[StreamPunch, StreamPunch]> = [];
  const tracedUids = new Set<number>();
  const edgeKeys = new Set<string>();

  const addEdge = (from: StreamPunch, to: StreamPunch) => {
    const key = `${from.uid}->${to.uid}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push([from, to]);
  };

  // 1. Upstream ancestry (outgoing e / q / buzz:request references)
  const upVisited = new Set<number>([focal.uid]);
  const upQueue: StreamPunch[] = [focal];
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!;
    const refs = cur.refEventIds;
    if (!refs) continue;
    for (let j = 0; j < refs.length; j++) {
      const target = byId.get(refs[j]);
      if (!target || target.uid === cur.uid) continue;
      addEdge(cur, target);
      if (!upVisited.has(target.uid)) {
        upVisited.add(target.uid);
        tracedUids.add(target.uid);
        upQueue.push(target);
      }
    }
  }

  // 2. Downstream descendants (incoming e / q / buzz:request references)
  const downVisited = new Set<number>([focal.uid]);
  const downQueue: StreamPunch[] = [focal];
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!;
    const children = cur.event.id ? incoming.get(cur.event.id) : undefined;
    if (!children) continue;
    for (let j = 0; j < children.length; j++) {
      const child = children[j];
      if (child.uid === cur.uid) continue;
      addEdge(child, cur);
      if (!downVisited.has(child.uid)) {
        downVisited.add(child.uid);
        tracedUids.add(child.uid);
        downQueue.push(child);
      }
    }
  }

  return { edges, tracedUids, edgeKeys };
}

/** Main frame renderer for the Continuous 1-to-1 Nostr Event-Kind Stream Printout. */
export function renderStreamPrintout({
  ctx,
  layout,
  palette: pal,
  punches,
  scrollPx,
  tapeBottomY,
  panY = 0,
  baseNowMs,
  speedPxPerSec,
  colPulses,
  hoveredUid,
  selectedUid = null,
  hoveredHeaderCol,
}: RenderStreamPrintoutArgs) {
  const { h, headH, cardX, cardW, columns } = layout;
  const effTapeBottomY = tapeBottomY + panY;
  const hasLeadingEdge = effTapeBottomY < h + 16;
  const cardBottomY = Math.min(h + 24, Math.max(headH + 18, effTapeBottomY));
  const bedFill = createBedFill(ctx, h, pal);

  let hovered: StreamPunch | null = null;
  let selected: StreamPunch | null = null;
  const byId = new Map<string, StreamPunch>();
  for (let i = 0; i < punches.length; i++) {
    const p = punches[i];
    if (p.uid === hoveredUid) hovered = p;
    if (selectedUid != null && p.uid === selectedUid) selected = p;
    if (p.event.id) {
      byId.set(p.event.id, p);
    }
  }

  const focal = selected ?? hovered;
  const activeColIndex = hoveredHeaderCol ?? (focal ? focal.colIndex : null);
  const traced = focal ? collectTraceableLinks(punches, focal) : null;

  // 1. Dark matte slate background platen
  drawOpticalBed(ctx, layout, bedFill);

  // 2. Continuous fanfold paper strip body + seamless cast shadows
  drawCardBodyAndShadows(ctx, layout, pal, cardBottomY, hasLeadingEdge);

  // 3. Clip paper interior to the physical fanfold silhouette
  ctx.save();
  cardSilhouettePath(ctx, cardX, cardW, headH, cardBottomY, hasLeadingEdge);
  ctx.clip();

  // 4. Printout architecture: 17 Nostr kind columns across 5 platen areas, watermark seal, fanfold creases, sprockets
  drawCardArchitecture(
    ctx,
    layout,
    pal,
    bedFill,
    scrollPx,
    panY,
    cardBottomY,
    hasLeadingEdge,
    baseNowMs,
    speedPxPerSec,
    activeColIndex,
  );

  // 5. Focused/hovered horizontal scanline in vintage graphite ink
  if (focal) {
    const fy = focal.y + panY;
    if (fy >= headH && fy <= cardBottomY) {
      ctx.save();
      ctx.strokeStyle = `rgba(${pal.inkRgb}, ${selected ? 0.45 : 0.34})`;
      ctx.lineWidth = selected ? 0.95 : 0.8;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(cardX + layout.railW, fy);
      ctx.lineTo(cardX + cardW - layout.railW, fy);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 6. Subtle dashed graphite ink reply arcs connecting message replies to their parent messages
  for (let i = 0; i < punches.length; i++) {
    const p = punches[i];
    if ((p.event.kind !== 9 && p.event.kind !== 1111) || !p.replyToId) {
      continue;
    }
    const parent = byId.get(p.replyToId);
    if (!parent || parent === p) continue;
    if (traced && traced.edgeKeys.has(`${p.uid}->${parent.uid}`)) continue;
    const py = p.y + panY;
    const parentY = parent.y + panY;
    if (Math.max(py, parentY) < headH || Math.min(py, parentY) > cardBottomY) continue;
    ctx.save();
    ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.24)`;
    ctx.lineWidth = 0.8;
    ctx.setLineDash([2, 2.5]);
    ctx.beginPath();
    ctx.moveTo(p.x, py);
    const ctrlX = (p.x + parent.x) * 0.5 + (p.x < parent.x ? -10 : 10);
    const ctrlY = (py + parentY) * 0.5;
    ctx.quadraticCurveTo(ctrlX, ctrlY, parent.x, parentY);
    ctx.stroke();
    ctx.restore();
  }

  // 7. Focused solid curves strictly for traceable event-ID references (e / q / buzz:request tags)
  if (traced && traced.edges.length > 0) {
    ctx.save();
    ctx.strokeStyle = `rgba(${pal.inkRgb}, ${selected ? 0.58 : 0.46})`;
    ctx.lineWidth = selected ? 1.1 : 0.95;
    for (let i = 0; i < traced.edges.length; i++) {
      const [from, to] = traced.edges[i];
      const fy = from.y + panY;
      const ty = to.y + panY;
      if (Math.max(fy, ty) < headH || Math.min(fy, ty) > cardBottomY) continue;
      ctx.beginPath();
      ctx.moveTo(from.x, fy);
      const midY = (fy + ty) * 0.5;
      if (Math.abs(from.x - to.x) < 12) {
        const bow = from.x < to.x ? -12 : 12;
        ctx.quadraticCurveTo((from.x + to.x) * 0.5 + bow, midY, to.x, ty);
      } else {
        ctx.bezierCurveTo(from.x, midY, to.x, midY, to.x, ty);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // 8. Pass A: Non-message plotted ink marks (Presence, Typing, Profiles, Channels, App, Deletions)
  //    Struck in carbon ribbon ink (light) or silver-ivory thermal ink (dark) onto the fanfold paper.
  //    Pure shape distinction: Human = round/circular, Agent = sharp square/rectangular.
  const markFill = pal.hole || pal.ink;
  for (let i = 0; i < punches.length; i++) {
    const p = punches[i];
    if (p.event.kind === 9 || p.event.kind === 1111 || p.event.kind === 7) continue;
    const py = p.y + panY;
    if (py < headH - 18 || py > cardBottomY + 12) continue;

    const isSel = selected && p.uid === selected.uid;
    const isHov = (hovered && p.uid === hovered.uid) || isSel;
    const isTraced = Boolean(traced && traced.tracedUids.has(p.uid));

    if (p.event.kind === 20001 || p.event.kind === 20003) {
      if (p.isAgent || p.event.kind === 20003) {
        const s = isHov ? 5.0 : 4.0;
        drawRectMark(ctx, p.x - s * 0.5, py - s * 0.5, s, s, markFill);
      } else {
        const r = isHov ? 2.8 : 2.0;
        drawCircleMark(ctx, p.x, py, r, markFill);
      }
    } else if (p.event.kind === 20002 || p.event.kind === 24810) {
      // Typing marks & huddle bursts: crisp twin printer ticks (agents) or twin linked plotter dots (humans)
      if (p.isAgent) {
        const slotW = isHov ? 3.4 : 3.0;
        const slotH = isHov ? 7.2 : 6.4;
        const gap = 2.6;
        drawRectMark(ctx, p.x - slotW - gap * 0.5, py - slotH * 0.5, slotW, slotH, markFill);
        drawRectMark(ctx, p.x + gap * 0.5, py - slotH * 0.5, slotW, slotH, markFill);
      } else {
        const r = isHov ? 2.5 : 2.2;
        ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.35)`;
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(Math.round(p.x - 3.4), py);
        ctx.lineTo(Math.round(p.x + 3.4), py);
        ctx.stroke();
        drawCircleMark(ctx, p.x - 3.4, py, r, markFill);
        drawCircleMark(ctx, p.x + 3.4, py, r, markFill);
      }
    } else if (isWrappedOrEncryptedKind(p.event.kind)) {
      // Gift-wrapped & encrypted envelopes: solid ink core inside a crisp sealed outline
      if (p.isAgent) {
        const s = isHov ? 4.8 : 4.0;
        drawRectMark(ctx, p.x - s * 0.5, py - s * 0.5, s, s, markFill);
        const outer = s + 3.6;
        ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.52)`;
        ctx.lineWidth = 0.85;
        ctx.strokeRect(
          Math.round(p.x - outer * 0.5) + 0.5,
          Math.round(py - outer * 0.5) + 0.5,
          Math.round(outer),
          Math.round(outer),
        );
      } else {
        const r = isHov ? 2.8 : 2.3;
        drawCircleMark(ctx, p.x, py, r, markFill);
        ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.52)`;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(Math.round(p.x), py, r + 2.2, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      if (p.isAgent) {
        const s = isHov ? 6.5 : 5.2;
        drawRectMark(ctx, p.x - s * 0.5, py - s * 0.5, s, s, markFill);
      } else {
        const r = isHov ? 3.6 : 2.9;
        drawCircleMark(ctx, p.x, py, r, markFill);
      }
    }

    if (isHov || isTraced) {
      ctx.strokeStyle = `rgba(${pal.inkRgb}, ${isSel ? 0.96 : isHov ? 0.78 : 0.48})`;
      ctx.lineWidth = isSel ? 1.35 : isHov ? 1 : 0.85;
      if (p.isAgent) {
        ctx.strokeRect(Math.round(p.x - 6), py - 6, 12, 12);
      } else {
        ctx.beginPath();
        ctx.arc(Math.round(p.x), py, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  // 9. Pass B: Reactions (K·7), Thread Replies (K·1111), and Messages (K·9)
  for (let i = punches.length - 1; i >= 0; i--) {
    const p = punches[i];
    if (p.event.kind !== 9 && p.event.kind !== 1111 && p.event.kind !== 7) continue;
    const py = p.y + panY;
    if (py < headH - 18 || py > cardBottomY + 16) continue;

    const isSel = selected && p.uid === selected.uid;
    const isHov = (hovered && p.uid === hovered.uid) || isSel;
    const isTraced = Boolean(traced && traced.tracedUids.has(p.uid));
    const col = columns[p.colIndex];

    if (p.event.kind === 7) {
      if (p.isAgent) {
        const r = isHov ? 4.8 : 3.8;
        ctx.save();
        ctx.translate(Math.round(p.x), py);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = markFill;
        ctx.fillRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.44);
        ctx.restore();
      } else {
        const r = isHov ? 3.7 : 2.9;
        drawCircleMark(ctx, p.x, py, r, markFill);
        // Plotted concentric ink ring around human reactions
        ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.44)`;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(Math.round(p.x), py, r + 2.1, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (isHov || isTraced) {
        ctx.strokeStyle = `rgba(${pal.inkRgb}, ${isSel ? 0.96 : isHov ? 0.78 : 0.48})`;
        ctx.lineWidth = isSel ? 1.35 : isHov ? 1 : 0.85;
        ctx.beginPath();
        ctx.arc(Math.round(p.x), py, 7, 0, Math.PI * 2);
        ctx.stroke();
      }
      continue;
    }

    // Kind 9 Message / Kind 1111 Thread Reply — crisp printed ink bar (rounded human / sharp agent)
    const slotW = Math.max(5, Math.min(col.w * 0.17, 7.5));
    const sx = p.x - slotW * 0.5;
    const sy = py - p.slotH * 0.5;
    drawMessageMark(ctx, sx, sy, slotW, p.slotH, p.isAgent, markFill);

    // Human-delegated agent owner bridge (tiny round human dot linked by plotted hairline)
    if (p.isAgent && p.hasOwner) {
      const ox = p.x + slotW * 0.5 + 4.5;
      ctx.strokeStyle = `rgba(${pal.inkRgb}, 0.45)`;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(p.x + slotW * 0.5, py);
      ctx.lineTo(ox - 1.5, py);
      ctx.stroke();
      drawCircleMark(ctx, ox, py, 1.6, markFill);
    }

    // Hover / selected / traced optical target frame in graphite ink
    if (isHov || isTraced) {
      ctx.strokeStyle = `rgba(${pal.inkRgb}, ${isSel ? 0.96 : isHov ? 0.82 : 0.48})`;
      ctx.lineWidth = isSel ? 1.4 : isHov ? 1.1 : 0.9;
      roundedRectPath(
        ctx,
        Math.round(sx) - 3.5,
        sy - 3.5,
        Math.round(slotW) + 7,
        p.slotH + 7,
        p.isAgent ? 0.5 : (Math.round(slotW) + 7) * 0.5,
      );
      ctx.stroke();
    }
  }

  ctx.restore(); // end physical card silhouette clip

  // 10. Top printed platen header bar (drawn last)
  drawPunchHead(ctx, layout, pal, colPulses, activeColIndex, hoveredHeaderCol);
}
