// Twitter/X-ready 16:9 HD video recording exporter for Buzz Vizz views.
// Composites live WebGPU, 2D canvas, or SVG visualizations onto a 1280x720 (16:9)
// broadcast canvas with an optional live Web Audio track, encoding native H.264 MP4
// when supported by the host runtime (macOS WKWebView / modern Chromium) and falling
// back cleanly to WebM.

import { revealNativeFile, saveNativeFile } from "./firehose-client";

export const EXPORT_WIDTH = 1280;
export const EXPORT_HEIGHT = 720;
export const EXPORT_FPS = 60;
export const EXPORT_VIDEO_BPS = 8_000_000;
export const EXPORT_AUDIO_BPS = 128_000;
/** Twitter/X standard video duration cap (2m 20s). */
export const TWITTER_MAX_DURATION_MS = 140_000;

export interface ActiveCaptureBridge {
  /**
   * Optional synchronous post-submit frame callback (critical for WebGPU canvases so
   * drawImage reads the freshly rendered swapchain texture before presentation).
   */
  subscribeCanvasFrame?: (cb: (canvas: HTMLCanvasElement) => void) => () => void;
  /** Optional live Web Audio MediaStream (e.g. Resonator spatial soundscape when unmuted). */
  getAudioStream?: () => MediaStream | null;
  /** Optional subtle telemetry suffix baked into the bottom-left plate (e.g. "12.4 events/s"). */
  getLiveTelemetry?: () => string | null;
  /** How to fit the source frame inside 1280x720 ("cover" fills edge-to-edge; "contain" keeps full chart). */
  fitMode?: "cover" | "contain";
  /** Optional explicit background fill color for the 16:9 letterbox/canvas backdrop. */
  getBackgroundColor?: () => string;
}

export interface RecordingStartOptions {
  vizId: string;
  title: string;
  stageEl: HTMLElement;
  isLight: boolean;
  onTick?: (elapsedMs: number) => void;
  onAutoStop?: (clip: RecordedClip) => void;
  onError?: (message: string) => void;
}

export interface RecordedClip {
  blob: Blob;
  url: string;
  filename: string;
  mimeType: string;
  ext: "mp4" | "webm";
  formatLabel: "MP4" | "WebM";
  startedAt: number;
  endedAt: number;
  durationMs: number;
  sizeBytes: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

export type ClipSaveOutcome =
  | { status: "saved"; path?: string; dir?: string; name: string }
  | { status: "canceled" };

export interface MimeSelection {
  mimeType: string;
  ext: "mp4" | "webm";
  formatLabel: "MP4" | "WebM";
}

const activeBridges = new Map<string, ActiveCaptureBridge>();

/** Register a visualization's live capture hooks while mounted. */
export function registerActiveCaptureBridge(
  vizId: string,
  bridge: ActiveCaptureBridge,
): () => void {
  activeBridges.set(vizId, bridge);
  return () => {
    if (activeBridges.get(vizId) === bridge) {
      activeBridges.delete(vizId);
    }
  };
}

export function getActiveCaptureBridge(vizId: string): ActiveCaptureBridge | undefined {
  return activeBridges.get(vizId);
}

const AUDIO_VIDEO_MIME_CANDIDATES: readonly MimeSelection[] = [
  { mimeType: "video/mp4;codecs=avc1.640028,mp4a.40.2", ext: "mp4", formatLabel: "MP4" },
  { mimeType: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4", formatLabel: "MP4" },
  { mimeType: "video/mp4;codecs=avc1,mp4a.40.2", ext: "mp4", formatLabel: "MP4" },
  { mimeType: "video/mp4", ext: "mp4", formatLabel: "MP4" },
  { mimeType: "video/webm;codecs=vp9,opus", ext: "webm", formatLabel: "WebM" },
  { mimeType: "video/webm;codecs=vp8,opus", ext: "webm", formatLabel: "WebM" },
  { mimeType: "video/webm", ext: "webm", formatLabel: "WebM" },
];

const VIDEO_ONLY_MIME_CANDIDATES: readonly MimeSelection[] = [
  { mimeType: "video/mp4;codecs=avc1.640028", ext: "mp4", formatLabel: "MP4" },
  { mimeType: "video/mp4;codecs=avc1.42E01E", ext: "mp4", formatLabel: "MP4" },
  { mimeType: "video/mp4;codecs=avc1", ext: "mp4", formatLabel: "MP4" },
  { mimeType: "video/mp4", ext: "mp4", formatLabel: "MP4" },
  { mimeType: "video/webm;codecs=vp9", ext: "webm", formatLabel: "WebM" },
  { mimeType: "video/webm;codecs=vp8", ext: "webm", formatLabel: "WebM" },
  { mimeType: "video/webm", ext: "webm", formatLabel: "WebM" },
];

/**
 * Pick the highest-compatibility MIME type for Twitter/X sharing.
 * Strongly prefers H.264 MP4 (native on macOS WKWebView/Safari & modern Chrome)
 * and falls back cleanly to VP9/VP8 WebM.
 */
export function pickTwitterMimeType(hasAudio: boolean): MimeSelection | null {
  if (typeof MediaRecorder === "undefined") return null;
  const list = hasAudio ? AUDIO_VIDEO_MIME_CANDIDATES : VIDEO_ONLY_MIME_CANDIDATES;
  if (typeof MediaRecorder.isTypeSupported !== "function") {
    return { mimeType: "", ext: "mp4", formatLabel: "MP4" };
  }
  for (const cand of list) {
    try {
      if (MediaRecorder.isTypeSupported(cand.mimeType)) {
        return cand;
      }
    } catch {
      // ignore invalid codec probes
    }
  }
  return { mimeType: "", ext: "webm", formatLabel: "WebM" };
}

export function isRecordingSupported(): boolean {
  if (typeof MediaRecorder === "undefined") return false;
  if (typeof HTMLCanvasElement === "undefined") return false;
  return typeof HTMLCanvasElement.prototype.captureStream === "function";
}

export function formatRecordDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatStampDate(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

function formatStampTime(d: Date): string {
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function buildExportFilename(
  vizId: string,
  ext: "mp4" | "webm",
  startedAt = new Date(),
  endedAt?: Date,
): string {
  const slug = vizId.toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "vizz";
  const startDate = formatStampDate(startedAt);
  const startTime = formatStampTime(startedAt);
  if (!endedAt) {
    return `buzz-${slug}-${startDate}-${startTime}.${ext}`;
  }
  const endDate = formatStampDate(endedAt);
  const endTime = formatStampTime(endedAt);
  if (endDate === startDate && endTime === startTime) {
    return `buzz-${slug}-${startDate}-${startTime}.${ext}`;
  }
  const endPart = endDate === startDate ? endTime : `${endDate}-${endTime}`;
  return `buzz-${slug}-${startDate}-${startTime}-to-${endPart}.${ext}`;
}

export function triggerClipDownload(clip: RecordedClip): boolean {
  if (typeof document === "undefined") return false;
  try {
    const a = document.createElement("a");
    a.href = clip.url;
    a.download = clip.filename;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch {
    return false;
  }
}

export async function saveRecordedClip(
  clip: RecordedClip,
  onStage?: (stage: "preparing" | "writing", progress?: number) => void,
): Promise<ClipSaveOutcome> {
  const nativeRes = await saveNativeFile({
    blob: clip.blob,
    filename: clip.filename,
    prompt: `Save ${clip.formatLabel} recording`,
    startedAt: clip.startedAt,
    endedAt: clip.endedAt,
    onStage,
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
  const picker = (
    typeof window !== "undefined"
      ? (window as unknown as {
          showSaveFilePicker?: (opts: {
            suggestedName?: string;
            types?: Array<{ description: string; accept: Record<string, string[]> }>;
          }) => Promise<{
            name?: string;
            createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
          }>;
        }).showSaveFilePicker
      : undefined
  );
  if (typeof picker === "function") {
    try {
      const handle = await picker({
        suggestedName: clip.filename,
        types: [
          {
            description: `${clip.formatLabel} Video`,
            accept: { [clip.ext === "mp4" ? "video/mp4" : "video/webm"]: [`.${clip.ext}`] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(clip.blob);
      await writable.close();
      return { status: "saved", name: handle.name || clip.filename };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return { status: "canceled" };
      }
      throw err;
    }
  }

  if (triggerClipDownload(clip)) {
    return { status: "saved", name: clip.filename };
  }
  throw new Error("Could not save recording in this environment.");
}

export function revealSavedClip(filePath: string): Promise<boolean> {
  return revealNativeFile(filePath);
}

export function revokeClipUrl(clip: RecordedClip | null | undefined): void {
  if (!clip?.url) return;
  try {
    URL.revokeObjectURL(clip.url);
  } catch {
    // ignore revoke errors
  }
}

function findPrimaryCanvas(stageEl: HTMLElement): HTMLCanvasElement | null {
  const canvases = stageEl.querySelectorAll("canvas");
  let best: HTMLCanvasElement | null = null;
  let bestArea = 0;
  canvases.forEach((c) => {
    const area = (c.width || c.clientWidth || 0) * (c.height || c.clientHeight || 0);
    if (area >= bestArea) {
      bestArea = area;
      best = c;
    }
  });
  return best;
}

function findPrimarySvg(stageEl: HTMLElement): SVGSVGElement | null {
  const svgs = stageEl.querySelectorAll("svg");
  let best: SVGSVGElement | null = null;
  let bestArea = 0;
  svgs.forEach((s) => {
    if (s.classList.contains("corona-defs")) return;
    const rect = s.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (area > bestArea) {
      bestArea = area;
      best = s;
    }
  });
  return best;
}

function resolveStageBackground(stageEl: HTMLElement, isLight: boolean): string {
  try {
    const bg = window.getComputedStyle(stageEl).backgroundColor;
    if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
  } catch {
    // ignore computed style errors
  }
  return isLight ? "#f6f5f0" : "#0b0d12";
}

function drawSourceFitted(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  fitMode: "cover" | "contain",
): void {
  if (srcW <= 0 || srcH <= 0) return;
  const exportAspect = EXPORT_WIDTH / EXPORT_HEIGHT;
  const isNear16x9 = Math.abs(srcW / srcH - exportAspect) < 0.03;
  // Zero-clip containment: 16:9 sources fill 1280x720 edge-to-edge (pad=0);
  // non-16:9 sources fit cleanly with subtle breathing room and zero cropping.
  const pad = fitMode === "contain" && !isNear16x9 ? 28 : 0;
  const availW = EXPORT_WIDTH - pad * 2;
  const availH = EXPORT_HEIGHT - pad * 2;
  const scale =
    fitMode === "cover"
      ? Math.max(availW / srcW, availH / srcH)
      : Math.min(availW / srcW, availH / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const dx = (EXPORT_WIDTH - drawW) * 0.5;
  const dy = (EXPORT_HEIGHT - drawH) * 0.5;
  ctx.drawImage(source, dx, dy, drawW, drawH);
}

/**
 * Draw a whisper-quiet architectural Buzz mark & view title in the bottom-left corner
 * of the 1280x720 export frame so shared Twitter clips look clean and intentional.
 */
function drawEditorialPlate(
  ctx: CanvasRenderingContext2D,
  title: string,
  telemetry: string | null,
  isLight: boolean,
): void {
  ctx.save();
  const x = 32;
  const y = EXPORT_HEIGHT - 28;
  const fg = isLight ? "rgba(18, 28, 46, 0.78)" : "rgba(234, 241, 255, 0.82)";
  const muted = isLight ? "rgba(38, 52, 74, 0.54)" : "rgba(186, 206, 238, 0.56)";
  const shadow = isLight ? "rgba(246, 245, 240, 0.65)" : "rgba(0, 0, 0, 0.72)";

  ctx.shadowColor = shadow;
  ctx.shadowBlur = 10;
  ctx.textBaseline = "alphabetic";

  // Small crisp Buzz title lockup
  ctx.font = '600 13px "SF Mono", ui-monospace, Menlo, monospace';
  ctx.fillStyle = fg;
  const label = `BUZZ · ${title.toUpperCase()}`;
  ctx.fillText(label, x, y);

  if (telemetry) {
    const labelW = ctx.measureText(label).width;
    ctx.font = '400 12px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.fillStyle = muted;
    ctx.fillText(`  ·  ${telemetry}`, x + labelW, y);
  }
  ctx.restore();
}

/**
 * Resolve CSS custom properties inside a cloned SVG string so standalone SVG -> Image
 * rasterization preserves exact light/dark theme colors (used for Coronagraph).
 */
function serializeThemedSvg(svgEl: SVGSVGElement, stageEl: HTMLElement): string {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  const rect = svgEl.getBoundingClientRect();
  const w = Math.max(320, Math.round(rect.width || EXPORT_WIDTH));
  const h = Math.max(200, Math.round(rect.height || EXPORT_HEIGHT));
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(w));
  clone.setAttribute("height", String(h));

  const cs = window.getComputedStyle(stageEl);
  let xml = new XMLSerializer().serializeToString(clone);
  xml = xml.replace(/var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\)/g, (_m, name: string, fallback?: string) => {
    const resolved = cs.getPropertyValue(name).trim();
    if (resolved) return resolved;
    return fallback ? fallback.trim() : "#888888";
  });
  return xml;
}

export class ViewVideoRecorder {
  private compositor: HTMLCanvasElement;
  private ctx2d: CanvasRenderingContext2D;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stream: MediaStream | null = null;
  private startedAt = 0;
  private rafId = 0;
  private tickTimer = 0;
  private unsubBridgeFrame: (() => void) | null = null;
  private lastSvgImage: HTMLImageElement | null = null;
  private svgRasterizing = false;
  private lastSvgTick = 0;
  private stopPromise: Promise<RecordedClip> | null = null;
  private resolveStop: ((clip: RecordedClip) => void) | null = null;
  private rejectStop: ((err: Error) => void) | null = null;
  private activeOptions: RecordingStartOptions | null = null;
  private mime: MimeSelection = { mimeType: "", ext: "mp4", formatLabel: "MP4" };
  private hasAudio = false;
  private stopped = false;

  constructor() {
    this.compositor = document.createElement("canvas");
    this.compositor.width = EXPORT_WIDTH;
    this.compositor.height = EXPORT_HEIGHT;
    const ctx = this.compositor.getContext("2d");
    if (!ctx) throw new Error("Could not initialize 2D compositor canvas for recording.");
    this.ctx2d = ctx;
  }

  start(options: RecordingStartOptions): void {
    if (!isRecordingSupported()) {
      throw new Error("Video recording is not supported in this browser environment.");
    }
    this.activeOptions = options;
    this.stopped = false;
    this.chunks = [];

    const bridge = getActiveCaptureBridge(options.vizId);
    const fitMode = bridge?.fitMode ?? "contain";
    const audioStream = bridge?.getAudioStream?.() ?? null;
    const audioTracks = audioStream ? audioStream.getAudioTracks().filter((t) => t.readyState === "live") : [];
    this.hasAudio = audioTracks.length > 0;

    const mime = pickTwitterMimeType(this.hasAudio);
    if (!mime) {
      throw new Error("No supported MP4 or WebM video encoder found.");
    }
    this.mime = mime;

    // Paint initial frame immediately so stream starts with valid video pixels (never a flash of transparency)
    this.compositeFrame(options, bridge, fitMode);

    const videoStream = this.compositor.captureStream(EXPORT_FPS);
    const combinedTracks: MediaStreamTrack[] = [...videoStream.getVideoTracks(), ...audioTracks];
    this.stream = new MediaStream(combinedTracks);

    const recOptions: MediaRecorderOptions = {
      videoBitsPerSecond: EXPORT_VIDEO_BPS,
    };
    if (mime.mimeType) recOptions.mimeType = mime.mimeType;
    if (this.hasAudio) recOptions.audioBitsPerSecond = EXPORT_AUDIO_BPS;

    const recorder = new MediaRecorder(this.stream, recOptions);
    this.recorder = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    recorder.onerror = () => {
      const err = new Error("Video recording encountered an encoding error.");
      this.cleanupCapture();
      if (this.rejectStop) {
        this.rejectStop(err);
      } else {
        options.onError?.(err.message);
      }
    };

    recorder.onstop = () => {
      const endedAt = Math.max(this.startedAt, Date.now());
      const durationMs = Math.max(250, endedAt - this.startedAt);
      const outMime = recorder.mimeType || this.mime.mimeType || (this.mime.ext === "mp4" ? "video/mp4" : "video/webm");
      const outExt: "mp4" | "webm" = outMime.toLowerCase().includes("mp4") ? "mp4" : this.mime.ext;
      const outLabel: "MP4" | "WebM" = outExt === "mp4" ? "MP4" : "WebM";
      const blob = new Blob(this.chunks, { type: outMime });
      const url = URL.createObjectURL(blob);
      const clip: RecordedClip = {
        blob,
        url,
        filename: buildExportFilename(options.vizId, outExt, new Date(this.startedAt), new Date(endedAt)),
        mimeType: outMime,
        ext: outExt,
        formatLabel: outLabel,
        startedAt: this.startedAt,
        endedAt,
        durationMs,
        sizeBytes: blob.size,
        width: EXPORT_WIDTH,
        height: EXPORT_HEIGHT,
        hasAudio: this.hasAudio,
      };
      this.cleanupCapture();
      if (this.resolveStop) {
        this.resolveStop(clip);
      } else {
        options.onAutoStop?.(clip);
      }
    };

    this.startedAt = Date.now();
    recorder.start(250);

    // Synchronous post-submit WebGPU frame hook when provided; otherwise standard RAF polling
    if (bridge?.subscribeCanvasFrame) {
      this.unsubBridgeFrame = bridge.subscribeCanvasFrame((sourceCanvas) => {
        if (this.stopped) return;
        this.compositeExplicitCanvas(sourceCanvas, options, bridge, fitMode);
      });
    } else {
      const loop = () => {
        if (this.stopped) return;
        this.compositeFrame(options, bridge, fitMode);
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
    }

    // 4 Hz UI timer + Twitter 2:20 auto-stop safety rail
    this.tickTimer = window.setInterval(() => {
      if (this.stopped) return;
      const elapsed = Date.now() - this.startedAt;
      options.onTick?.(elapsed);
      if (elapsed >= TWITTER_MAX_DURATION_MS) {
        void this.stop().catch(() => {});
      }
    }, 250);
  }

  stop(): Promise<RecordedClip> {
    if (this.stopPromise) return this.stopPromise;
    this.stopped = true;
    const rec = this.recorder;
    if (!rec || rec.state === "inactive") {
      this.cleanupCapture();
      return Promise.reject(new Error("No active recording to stop."));
    }
    this.stopPromise = new Promise<RecordedClip>((resolve, reject) => {
      this.resolveStop = resolve;
      this.rejectStop = reject;
      try {
        rec.stop();
      } catch (err) {
        this.cleanupCapture();
        reject(err instanceof Error ? err : new Error("Could not stop video recorder."));
      }
    });
    return this.stopPromise;
  }

  abort(): void {
    this.stopped = true;
    this.resolveStop = null;
    this.rejectStop = null;
    try {
      if (this.recorder && this.recorder.state !== "inactive") {
        this.recorder.onstop = null;
        this.recorder.onerror = null;
        this.recorder.stop();
      }
    } catch {
      // ignore abort errors
    }
    this.cleanupCapture();
  }

  private compositeExplicitCanvas(
    sourceCanvas: HTMLCanvasElement,
    options: RecordingStartOptions,
    bridge: ActiveCaptureBridge | undefined,
    fitMode: "cover" | "contain",
  ): void {
    const ctx = this.ctx2d;
    const bg = bridge?.getBackgroundColor?.() ?? resolveStageBackground(options.stageEl, options.isLight);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);

    try {
      const sw = sourceCanvas.width || sourceCanvas.clientWidth;
      const sh = sourceCanvas.height || sourceCanvas.clientHeight;
      drawSourceFitted(ctx, sourceCanvas, sw, sh, fitMode);
    } catch {
      // ignore transient cross-frame draw errors
    }

    drawEditorialPlate(ctx, options.title, bridge?.getLiveTelemetry?.() ?? null, options.isLight);
  }

  private compositeFrame(
    options: RecordingStartOptions,
    bridge: ActiveCaptureBridge | undefined,
    fitMode: "cover" | "contain",
  ): void {
    const ctx = this.ctx2d;
    const bg = bridge?.getBackgroundColor?.() ?? resolveStageBackground(options.stageEl, options.isLight);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);

    const canvas = findPrimaryCanvas(options.stageEl);
    if (canvas && (canvas.width > 0 || canvas.clientWidth > 0)) {
      try {
        drawSourceFitted(
          ctx,
          canvas,
          canvas.width || canvas.clientWidth,
          canvas.height || canvas.clientHeight,
          fitMode,
        );
      } catch {
        // ignore transient draw errors
      }
    } else {
      // SVG-based views (e.g. Coronagraph): draw cached rasterized frame & refresh ~12 fps
      if (this.lastSvgImage && this.lastSvgImage.complete && this.lastSvgImage.naturalWidth > 0) {
        drawSourceFitted(
          ctx,
          this.lastSvgImage,
          this.lastSvgImage.naturalWidth,
          this.lastSvgImage.naturalHeight,
          "contain",
        );
      }
      const now = performance.now();
      if (!this.svgRasterizing && now - this.lastSvgTick >= 80) {
        const svg = findPrimarySvg(options.stageEl);
        if (svg) {
          this.svgRasterizing = true;
          this.lastSvgTick = now;
          try {
            const xml = serializeThemedSvg(svg, options.stageEl);
            const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const img = new Image();
            img.onload = () => {
              this.lastSvgImage = img;
              this.svgRasterizing = false;
              URL.revokeObjectURL(url);
            };
            img.onerror = () => {
              this.svgRasterizing = false;
              URL.revokeObjectURL(url);
            };
            img.src = url;
          } catch {
            this.svgRasterizing = false;
          }
        }
      }
    }

    drawEditorialPlate(ctx, options.title, bridge?.getLiveTelemetry?.() ?? null, options.isLight);
  }

  private cleanupCapture(): void {
    this.stopped = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.tickTimer) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = 0;
    }
    if (this.unsubBridgeFrame) {
      try {
        this.unsubBridgeFrame();
      } catch {
        // ignore
      }
      this.unsubBridgeFrame = null;
    }
    if (this.stream) {
      // Stop ONLY the canvas video tracks we created; keep shared Web Audio tracks alive for live playback!
      this.stream.getVideoTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      this.stream = null;
    }
    this.recorder = null;
    this.activeOptions = null;
  }
}
