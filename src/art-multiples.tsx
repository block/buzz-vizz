// Small Multiples: a minimal, time-ordered view where each day renders a concise
// data visualization via a pluggable `DayCellRenderer` contract.
// Supports:
//  - `grid`: full-bleed responsive wall of touching squares (zoomable density)
//  - `calendar`: 7-column Mon–Sun calendar zoomable into a 1–4 column grid of months
//  - Poster export (high-res PNG + lossless vector SVG) and 1:1 Flipbook Reel MP4 with split-flap sound
import { React } from "./react";
import { artPref } from "./art-audio";
import { dayHistory, type DayRow, type HistoryProgress } from "./art-drafting-history";
import {
  buildMultiplesExportFilename,
  buildPosterSvgString,
  recordMultiplesFlipbookReel,
  renderPosterPngBlob,
  revealNativeFile,
  saveMultiplesExport,
} from "./art-multiples-export";
import {
  buildMinimalCalendarMonths,
  buildMultiplesDataset,
  formatShortDate,
  formatWeekdayShortDate,
  sliceDatasetToCustomRange,
  sliceDatasetToRange,
  type MultiplesDateRange,
  type MultiplesLayout,
} from "./art-multiples-model";
import { MultiplesFlipbook } from "./art-multiples-flipbook";
import { MultiplesInspector } from "./art-multiples-inspector";
import { getMultiplesRenderer, MULTIPLES_RENDERERS } from "./art-multiples-renderers";
import { isRecordingSupported } from "./art-recorder";
import type { VizComponentProps } from "./gallery";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import { getTodayStore } from "./observer";

const DOW_LABELS = ["M", "T", "W", "T", "F", "S", "S"] as const;

const LAYOUT_OPTIONS: readonly { id: MultiplesLayout; label: string; title: string }[] = [
  { id: "grid", label: "Grid", title: "Full-width responsive grid of touching day squares" },
  { id: "calendar", label: "Calendar", title: "Minimal Mon–Sun calendar grouped by month" },
  { id: "flipbook", label: "Flipbook", title: "Interactive onion-skin flipbook with eased scrubbing" },
];

const DATE_RANGE_PRESETS: readonly { id: MultiplesDateRange; label: string }[] = [
  { id: "14d", label: "Last 14 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "60d", label: "Last 60 days" },
  { id: "90d", label: "Last 90 days" },
  { id: "all", label: "All history" },
];

type CustomRange = { from: string; to: string };
type CalendarCols = 1 | 2 | 3 | 4;
type GridZoomLevel = 0 | 1 | 2 | 3;

type ExportNotice =
  | { kind: "saved"; label: string; name: string; path?: string }
  | { kind: "error"; message: string };

const GRID_MIN_CELL_PX: Record<GridZoomLevel, number> = {
  0: 54,
  1: 82,
  2: 118,
  3: 172,
};

function readPrefLayout(): MultiplesLayout {
  const raw = artPref.get("multiples-layout", "grid");
  if (raw === "calendar" || raw === "flipbook") return raw;
  return "grid";
}

function readPrefDateRange(): MultiplesDateRange {
  const raw = artPref.get("multiples-range", "30d");
  if (raw === "14d" || raw === "30d" || raw === "60d" || raw === "90d" || raw === "all") return raw;
  return "30d";
}

function readPrefCalCols(): CalendarCols {
  const raw = Number(artPref.get("multiples-cal-cols", "1"));
  if (raw === 1 || raw === 2 || raw === 3 || raw === 4) return raw;
  return 1;
}

function readPrefGridZoom(): GridZoomLevel {
  const raw = Number(artPref.get("multiples-grid-zoom", "2"));
  if (raw === 0 || raw === 1 || raw === 2 || raw === 3) return raw;
  return 2;
}

function DateRangeMenu({
  preset,
  customRange,
  spanLabel,
  dayCount,
  totalAvailableDays,
  minKey,
  maxKey,
  onSelectPreset,
  onSelectCustom,
}: {
  preset: MultiplesDateRange;
  customRange: CustomRange | null;
  spanLabel: string;
  dayCount: number;
  totalAvailableDays: number;
  minKey: string;
  maxKey: string;
  onSelectPreset: (next: MultiplesDateRange) => void;
  onSelectCustom: (next: CustomRange) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const wrapRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const activePresetLabel = DATE_RANGE_PRESETS.find((p) => p.id === preset)?.label ?? "Last 30 days";
  const fromVal = customRange?.from ?? minKey;
  const toVal = customRange?.to ?? maxKey;

  return (
    <div className="bv-mult-range-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`bv-btn bv-mult-range-trigger${open ? " on" : ""}`}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Date range"
        title="Choose date range"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="bv-mult-range-prefix">
          {customRange ? spanLabel || "Custom" : activePresetLabel}
        </span>
        {customRange ? (
          dayCount > 0 && <span className="bv-mult-range-dates">{dayCount}d</span>
        ) : (
          spanLabel && <span className="bv-mult-range-dates">{spanLabel}</span>
        )}
        <svg className="bv-mult-range-caret" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
          <path
            d="M2.25 3.75L5 6.5L7.75 3.75"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <div className="bv-mult-range-menu" role="menu" aria-label="Date range options">
          {DATE_RANGE_PRESETS.map((opt) => {
            const isActive = customRange == null && preset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={isActive}
                className={`bv-mult-range-opt${isActive ? " on" : ""}`}
                onClick={() => {
                  onSelectPreset(opt.id);
                  setOpen(false);
                }}
              >
                <span className="bv-mult-range-opt-lbl">{opt.label}</span>
                <span className="bv-mult-range-opt-meta">
                  {opt.id === "all" && totalAvailableDays > 0 ? `${totalAvailableDays}d` : ""}
                  {isActive ? " ✓" : ""}
                </span>
              </button>
            );
          })}

          {minKey && maxKey && (
            <>
              <div className="bv-mult-range-sep" role="separator" />
              <div className="bv-mult-range-custom">
                <div className="bv-mult-range-custom-lbl">Custom range</div>
                <div className="bv-mult-range-inputs">
                  <label className="bv-mult-range-field">
                    <span>From</span>
                    <input
                      type="date"
                      value={fromVal}
                      min={minKey}
                      max={maxKey}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        onSelectCustom({ from: e.target.value, to: toVal });
                      }}
                    />
                  </label>
                  <label className="bv-mult-range-field">
                    <span>To</span>
                    <input
                      type="date"
                      value={toVal}
                      min={minKey}
                      max={maxKey}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        onSelectCustom({ from: fromVal, to: e.target.value });
                      }}
                    />
                  </label>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ExportMenu({
  disabled,
  busyKind,
  reelProgress,
  canRecordReel,
  onExportPng,
  onExportSvg,
  onRecordReel,
  onCancelReel,
}: {
  disabled: boolean;
  busyKind: "png" | "svg" | "reel" | null;
  reelProgress: number;
  canRecordReel: boolean;
  onExportPng: () => void;
  onExportSvg: () => void;
  onRecordReel: () => void;
  onCancelReel: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const wrapRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (busyKind === "reel") {
    const pct = Math.round(reelProgress * 100);
    return (
      <button
        type="button"
        className="bv-btn bv-mult-reel-busy"
        aria-label="Cancel flipbook export"
        title="Click to cancel flipbook export"
        onClick={onCancelReel}
      >
        <span className="bv-mult-reel-dot" aria-hidden />
        <span>Flipbook {pct}%</span>
      </button>
    );
  }

  return (
    <div className="bv-mult-range-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`bv-btn bv-mult-range-trigger${open ? " on" : ""}`}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Export"
        title="Export Poster (PNG / SVG) or 1:1 Flipbook Reel"
        disabled={disabled || busyKind != null}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="bv-mult-range-prefix">
          {busyKind === "png" || busyKind === "svg" ? "Exporting…" : "Export"}
        </span>
        <svg className="bv-mult-range-caret" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
          <path
            d="M2.25 3.75L5 6.5L7.75 3.75"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <div className="bv-mult-range-menu bv-mult-export-menu" role="menu" aria-label="Export options">
          <button
            type="button"
            role="menuitem"
            className="bv-mult-range-opt"
            onClick={() => {
              setOpen(false);
              onExportPng();
            }}
          >
            <span className="bv-mult-range-opt-lbl">Poster (PNG)</span>
            <span className="bv-mult-range-opt-meta">2400px</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="bv-mult-range-opt"
            onClick={() => {
              setOpen(false);
              onExportSvg();
            }}
          >
            <span className="bv-mult-range-opt-lbl">Poster (SVG)</span>
            <span className="bv-mult-range-opt-meta">Vector</span>
          </button>
          <div className="bv-mult-range-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="bv-mult-range-opt"
            disabled={!canRecordReel}
            title={
              canRecordReel
                ? "Export 960×960 1:1 square flipbook MP4 with slow→fast→slow split-flap pacing & sound"
                : "Video recording unsupported"
            }
            onClick={() => {
              setOpen(false);
              onRecordReel();
            }}
          >
            <span className="bv-mult-range-opt-lbl">Flipbook Reel (MP4)</span>
            <span className="bv-mult-range-opt-meta">1:1 · Split-flap</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function SmallMultiplesVignette({ observer, compact = false, onControls }: VizComponentProps) {
  const todayStore = React.useMemo(() => getTodayStore(observer), [observer]);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const reelAbortRef = React.useRef<AbortController | null>(null);
  const defsId = React.useId().replace(/:/g, "");

  const [historyDays, setHistoryDays] = React.useState<DayRow[]>(() => dayHistory.list());
  const [progress, setProgress] = React.useState<HistoryProgress>(() => ({ ...dayHistory.progress }));
  const [todayRow, setTodayRow] = React.useState<DayRow | null>(() => todayStore.getSnapshot().dayRow);

  const [rendererId, setRendererId] = React.useState<string>(() => MULTIPLES_RENDERERS[0].id);
  const [layout, setLayout] = React.useState<MultiplesLayout>(readPrefLayout);
  const [calCols, setCalCols] = React.useState<CalendarCols>(readPrefCalCols);
  const [gridZoom, setGridZoom] = React.useState<GridZoomLevel>(readPrefGridZoom);
  const [dateRange, setDateRange] = React.useState<MultiplesDateRange>(readPrefDateRange);
  const [customRange, setCustomRange] = React.useState<CustomRange | null>(null);
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null);

  // Poster / Flipbook export state
  const [exportBusy, setExportBusy] = React.useState<"png" | "svg" | "reel" | null>(null);
  const [reelProgress, setReelProgress] = React.useState(0);
  const [exportNotice, setExportNotice] = React.useState<ExportNotice | null>(null);
  const canRecordReel = React.useMemo(() => isRecordingSupported(), []);

  const renderer = React.useMemo(() => getMultiplesRenderer(rendererId), [rendererId]);

  // Cancel any in-flight reel export on unmount.
  React.useEffect(() => {
    return () => {
      reelAbortRef.current?.abort();
      reelAbortRef.current = null;
    };
  }, []);

  // Subscribe to multi-day relay history (instant from cache, streams older days progressively).
  React.useEffect(() => {
    const sync = () => {
      setHistoryDays(dayHistory.list());
      setProgress({ ...dayHistory.progress });
    };
    sync();
    return dayHistory.subscribe(sync);
  }, []);

  // Subscribe to live Today store so today's cell stays current.
  React.useEffect(() => {
    const sync = () => {
      setTodayRow(todayStore.getSnapshot().dayRow);
    };
    sync();
    const off = todayStore.subscribe(sync);
    void todayStore.ensure();
    return off;
  }, [todayStore]);

  const fullDataset = React.useMemo(
    () => buildMultiplesDataset(historyDays, todayRow, { firstSec: progress.first }),
    [historyDays, todayRow, progress.first],
  );

  const dataset = React.useMemo(
    () =>
      customRange
        ? sliceDatasetToCustomRange(fullDataset, customRange.from, customRange.to)
        : sliceDatasetToRange(fullDataset, dateRange),
    [fullDataset, dateRange, customRange],
  );

  const hasDays = dataset.days.length > 0;

  const calendarMonths = React.useMemo(
    () => (layout === "calendar" ? buildMinimalCalendarMonths(dataset.days) : []),
    [dataset.days, layout],
  );

  const indexByKey = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const d of dataset.days) map.set(d.dayKey, d.index);
    return map;
  }, [dataset.days]);

  const selectedIdx = selectedKey != null ? indexByKey.get(selectedKey) ?? null : null;
  const selectedDay = selectedIdx != null ? dataset.days[selectedIdx] ?? null : null;

  const updateLayout = React.useCallback((next: MultiplesLayout) => {
    setLayout(next);
    artPref.set("multiples-layout", next);
  }, []);

  const canZoomOut = layout === "calendar" ? calCols < 4 : gridZoom > 0;
  const canZoomIn = layout === "calendar" ? calCols > 1 : gridZoom < 3;

  const handleZoomOut = React.useCallback(() => {
    if (layout === "calendar") {
      setCalCols((c) => {
        const next = Math.min(4, c + 1) as CalendarCols;
        artPref.set("multiples-cal-cols", String(next));
        return next;
      });
    } else {
      setGridZoom((z) => {
        const next = Math.max(0, z - 1) as GridZoomLevel;
        artPref.set("multiples-grid-zoom", String(next));
        return next;
      });
    }
  }, [layout]);

  const handleZoomIn = React.useCallback(() => {
    if (layout === "calendar") {
      setCalCols((c) => {
        const next = Math.max(1, c - 1) as CalendarCols;
        artPref.set("multiples-cal-cols", String(next));
        return next;
      });
    } else {
      setGridZoom((z) => {
        const next = Math.min(3, z + 1) as GridZoomLevel;
        artPref.set("multiples-grid-zoom", String(next));
        return next;
      });
    }
  }, [layout]);

  const handleResetZoom = React.useCallback(() => {
    if (layout === "calendar") {
      setCalCols(1);
      artPref.set("multiples-cal-cols", "1");
    } else {
      setGridZoom(2);
      artPref.set("multiples-grid-zoom", "2");
    }
  }, [layout]);

  const updateDateRange = React.useCallback((next: MultiplesDateRange) => {
    setCustomRange(null);
    setDateRange(next);
    artPref.set("multiples-range", next);
  }, []);

  const selectIndex = React.useCallback(
    (idx: number) => {
      const day = dataset.days[idx];
      if (!day) return;
      setSelectedKey(day.dayKey);
    },
    [dataset.days],
  );

  const isCurrentThemeLight = React.useCallback(() => {
    return rootRef.current?.closest("[data-bv-theme]")?.getAttribute("data-bv-theme") === "light";
  }, []);

  const handleExportPng = React.useCallback(async () => {
    if (!dataset.days.length) return;
    setExportBusy("png");
    setExportNotice(null);
    const isLight = isCurrentThemeLight();
    try {
      const blob = await renderPosterPngBlob({
        dataset,
        renderer,
        layout,
        calCols,
        gridZoom,
        isLight,
      });
      const filename = buildMultiplesExportFilename({
        rendererId: renderer.id,
        dataset,
        layout,
        calCols,
        gridZoom,
        isLight,
        kind: "poster",
        ext: "png",
      });
      const saved = await saveMultiplesExport({
        blob,
        filename,
        prompt: "Save Poster PNG",
        mimeType: "image/png",
        ext: "png",
      });
      if (saved.status === "saved") {
        setExportNotice({ kind: "saved", label: "Poster PNG", name: saved.name, path: saved.path });
      }
    } catch (err) {
      setExportNotice({ kind: "error", message: err instanceof Error ? err.message : "PNG export failed" });
    } finally {
      setExportBusy(null);
    }
  }, [dataset, renderer, layout, calCols, gridZoom, isCurrentThemeLight]);

  const handleExportSvg = React.useCallback(async () => {
    if (!dataset.days.length) return;
    setExportBusy("svg");
    setExportNotice(null);
    const isLight = isCurrentThemeLight();
    try {
      const svg = buildPosterSvgString({
        dataset,
        renderer,
        layout,
        calCols,
        gridZoom,
        isLight,
      });
      const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      const filename = buildMultiplesExportFilename({
        rendererId: renderer.id,
        dataset,
        layout,
        calCols,
        gridZoom,
        isLight,
        kind: "poster",
        ext: "svg",
      });
      const saved = await saveMultiplesExport({
        blob,
        filename,
        prompt: "Save Poster SVG",
        mimeType: "image/svg+xml",
        ext: "svg",
      });
      if (saved.status === "saved") {
        setExportNotice({ kind: "saved", label: "Poster SVG", name: saved.name, path: saved.path });
      }
    } catch (err) {
      setExportNotice({ kind: "error", message: err instanceof Error ? err.message : "SVG export failed" });
    } finally {
      setExportBusy(null);
    }
  }, [dataset, renderer, layout, calCols, gridZoom, isCurrentThemeLight]);

  const handleRecordReel = React.useCallback(async () => {
    if (!dataset.days.length) return;
    reelAbortRef.current?.abort();
    const controller = new AbortController();
    reelAbortRef.current = controller;
    setExportBusy("reel");
    setReelProgress(0);
    setExportNotice(null);
    try {
      const reel = await recordMultiplesFlipbookReel({
        dataset,
        renderer,
        layout,
        calCols,
        gridZoom,
        isLight: isCurrentThemeLight(),
        signal: controller.signal,
        onProgress: setReelProgress,
      });
      const saved = await saveMultiplesExport({
        blob: reel.blob,
        filename: reel.filename,
        prompt: `Save ${reel.formatLabel} Flipbook`,
        mimeType: reel.ext === "mp4" ? "video/mp4" : "video/webm",
        ext: reel.ext,
      });
      if (saved.status === "saved") {
        setExportNotice({
          kind: "saved",
          label: `${reel.formatLabel} Flipbook`,
          name: saved.name,
          path: saved.path,
        });
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setExportNotice({ kind: "error", message: err instanceof Error ? err.message : "Flipbook export failed" });
      }
    } finally {
      if (reelAbortRef.current === controller) reelAbortRef.current = null;
      setExportBusy(null);
      setReelProgress(0);
    }
  }, [dataset, renderer, layout, calCols, gridZoom, isCurrentThemeLight]);

  const handleCancelReel = React.useCallback(() => {
    reelAbortRef.current?.abort();
    reelAbortRef.current = null;
  }, []);

  // Scoped keyboard navigation for Day Inspector and zoom.
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (!isEventInPluginScope(e, rootRef.current)) return;

      if (e.key === "Escape" && selectedKey != null) {
        e.preventDefault();
        setSelectedKey(null);
        return;
      }

      if (layout !== "flipbook" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === "-" || e.key === "_") {
          e.preventDefault();
          handleZoomOut();
          return;
        }
        if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          handleZoomIn();
          return;
        }
        if (e.key === "0") {
          e.preventDefault();
          handleResetZoom();
          return;
        }
      }

      if (layout !== "flipbook" && selectedIdx != null && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        const step = e.shiftKey ? 7 : 1;
        const delta = e.key === "ArrowLeft" ? -step : step;
        const nextIdx = Math.max(0, Math.min(dataset.days.length - 1, selectedIdx + delta));
        if (nextIdx !== selectedIdx) selectIndex(nextIdx);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    layout,
    selectedKey,
    selectedIdx,
    dataset.days.length,
    selectIndex,
    handleZoomOut,
    handleZoomIn,
    handleResetZoom,
  ]);

  const dateSpanLabel = React.useMemo(() => {
    if (dataset.days.length === 0) return "";
    const first = formatShortDate(dataset.days[0].start);
    const last = formatShortDate(dataset.days[dataset.days.length - 1].start);
    return first === last ? first : `${first} – ${last}`;
  }, [dataset.days]);

  const minKey = fullDataset.days[0]?.dayKey ?? "";
  const maxKey = fullDataset.days[fullDataset.days.length - 1]?.dayKey ?? "";

  // Register minimal toolbar controls: renderer picker, layout + zoom, date range popover, and export.
  React.useEffect(() => {
    onControls(
      <div className="bv-mult-ctls">
        <div className="bv-str-seg" role="group" aria-label="Small multiple">
          {MULTIPLES_RENDERERS.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`bv-btn${renderer.id === r.id ? " on" : ""}`}
              aria-pressed={renderer.id === r.id}
              title={r.subtitle}
              onClick={() => setRendererId(r.id)}
            >
              {r.title}
            </button>
          ))}
        </div>

        <span className="bv-sub-sep" aria-hidden />

        <div className="bv-str-seg" role="group" aria-label="Layout">
          {LAYOUT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`bv-btn${layout === opt.id ? " on" : ""}`}
              aria-pressed={layout === opt.id}
              title={opt.title}
              onClick={() => updateLayout(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {layout !== "flipbook" && (
          <div className="bv-str-seg bv-mult-zoom" role="group" aria-label="Zoom">
            <button
              type="button"
              className="bv-btn bv-mult-zoom-btn"
              aria-label="Zoom out"
              title={
                layout === "calendar"
                  ? calCols < 4
                    ? `Zoom out (${calCols + 1} months across)`
                    : "Widest calendar overview (4 months across)"
                  : "Zoom out (denser grid)"
              }
              disabled={!canZoomOut}
              onClick={handleZoomOut}
            >
              −
            </button>
            <button
              type="button"
              className="bv-btn bv-mult-zoom-btn"
              aria-label="Zoom in"
              title={
                layout === "calendar"
                  ? calCols > 1
                    ? `Zoom in (${calCols - 1} ${calCols - 1 === 1 ? "month" : "months"} across)`
                    : "Closest calendar view (1 month across)"
                  : "Zoom in (larger tiles)"
              }
              disabled={!canZoomIn}
              onClick={handleZoomIn}
            >
              +
            </button>
          </div>
        )}

        <span className="bv-sub-sep" aria-hidden />

        <DateRangeMenu
          preset={dateRange}
          customRange={customRange}
          spanLabel={dateSpanLabel}
          dayCount={dataset.days.length}
          totalAvailableDays={fullDataset.days.length}
          minKey={minKey}
          maxKey={maxKey}
          onSelectPreset={updateDateRange}
          onSelectCustom={setCustomRange}
        />

        <ExportMenu
          disabled={!hasDays}
          busyKind={exportBusy}
          reelProgress={reelProgress}
          canRecordReel={canRecordReel}
          onExportPng={handleExportPng}
          onExportSvg={handleExportSvg}
          onRecordReel={handleRecordReel}
          onCancelReel={handleCancelReel}
        />

        {renderer.renderKey && (
          <div className="bv-mult-ctls-key">{renderer.renderKey(defsId)}</div>
        )}
      </div>,
    );
    return () => onControls(null);
  }, [
    onControls,
    defsId,
    renderer,
    layout,
    calCols,
    canZoomOut,
    canZoomIn,
    handleZoomOut,
    handleZoomIn,
    dateRange,
    customRange,
    dateSpanLabel,
    dataset.days.length,
    fullDataset.days.length,
    minKey,
    maxKey,
    updateLayout,
    updateDateRange,
    hasDays,
    exportBusy,
    reelProgress,
    canRecordReel,
    handleExportPng,
    handleExportSvg,
    handleRecordReel,
    handleCancelReel,
  ]);

  const isLoading = progress.phase === "loading" || progress.probing;

  return (
    <div ref={rootRef} className={`bv-mult-root${compact ? " compact" : ""}`} tabIndex={-1}>
      {/* Shared SVG defs (hatch patterns, etc.) rendered once for the active cell renderer */}
      {renderer.renderDefs && (
        <svg className="bv-mult-defs" width={0} height={0} aria-hidden>
          <defs>{renderer.renderDefs(defsId)}</defs>
        </svg>
      )}

      {dataset.days.length === 0 ? (
        <div className="bv-mult-empty">
          <div className="bv-mult-empty-line" aria-hidden />
          <div className="bv-mult-empty-title">
            {isLoading ? "Loading relay history…" : "No day history yet"}
          </div>
        </div>
      ) : (
        <div className="bv-mult-workspace">
          {layout === "flipbook" ? (
            <MultiplesFlipbook
              dataset={dataset}
              renderer={renderer}
              selectedKey={selectedKey}
              inspectorOpen={selectedDay != null}
              onActiveDayChange={(dayKey) => {
                setSelectedKey((cur) => (cur != null ? dayKey : cur));
              }}
              onToggleInspector={(dayKey) => {
                setSelectedKey((cur) => (cur != null ? null : dayKey));
              }}
            />
          ) : (
            <div className={`bv-mult-scroll mode-${layout}`}>
              {layout === "grid" ? (
                <div
                  className={`bv-mult-wall zoom-${gridZoom}`}
                  style={{ "--mult-wall-min": `${GRID_MIN_CELL_PX[gridZoom]}px` } as React.CSSProperties}
                  data-zoom={gridZoom}
                  role="grid"
                  aria-label={`${renderer.title} small multiples grid`}
                >
                  {dataset.days.map((d) => {
                    const isSelected = selectedIdx === d.index;
                    return (
                      <button
                        key={d.dayKey}
                        type="button"
                        className={`bv-mult-cell wall${isSelected ? " selected" : ""}`}
                        aria-label={`${formatWeekdayShortDate(d.start)}, ${d.totalCount.toLocaleString()} messages`}
                        aria-pressed={isSelected}
                        data-day-key={d.dayKey}
                        onClick={() => setSelectedKey((cur) => (cur === d.dayKey ? null : d.dayKey))}
                        title={`${formatWeekdayShortDate(d.start)}${d.isToday ? " (Today)" : ""} · ${d.totalCount.toLocaleString()} messages`}
                      >
                        {renderer.renderCell({ day: d, dataset, scaleMode: "shared", defsId })}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div
                  className={`bv-mult-cal cols-${calCols}`}
                  data-cols={calCols}
                  aria-label={`${renderer.title} minimal calendar`}
                >
                  {calendarMonths.map((m) => (
                    <section key={m.key} className="bv-mult-cal-month" aria-label={m.label}>
                      <div className="bv-mult-cal-month-lbl">{m.label}</div>
                      <div className="bv-mult-cal-grid">
                        {DOW_LABELS.map((dow, k) => (
                          <span key={k} className="bv-mult-cal-dow" aria-hidden>
                            {dow}
                          </span>
                        ))}
                        {m.cells.map((cell) => {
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
                          const d = cell.day;
                          const isSelected = selectedIdx === d.index;
                          return (
                            <button
                              key={cell.key}
                              type="button"
                              className={`bv-mult-cell cal${isSelected ? " selected" : ""}`}
                              aria-label={`${formatWeekdayShortDate(d.start)}, ${d.totalCount.toLocaleString()} messages`}
                              aria-pressed={isSelected}
                              data-day-key={d.dayKey}
                              onClick={() => setSelectedKey((cur) => (cur === d.dayKey ? null : d.dayKey))}
                              title={`${formatWeekdayShortDate(d.start)}${d.isToday ? " (Today)" : ""} · ${d.totalCount.toLocaleString()} messages`}
                            >
                              {renderer.renderCell({ day: d, dataset, scaleMode: "shared", defsId })}
                              <span className="bv-mult-cal-day">{cell.dayNum}</span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>
          )}

          {selectedDay && (
            <MultiplesInspector
              day={selectedDay}
              dataset={dataset}
              renderer={renderer}
              scaleMode="shared"
              defsId={defsId}
              onSelectIndex={selectIndex}
              onClose={() => setSelectedKey(null)}
            />
          )}
        </div>
      )}

      {exportNotice && (
        <div className={`bv-mult-export-toast${exportNotice.kind === "error" ? " is-err" : ""}`} role="status">
          <span className="bv-mult-export-toast-text">
            {exportNotice.kind === "saved" ? `Saved ${exportNotice.label}` : exportNotice.message}
          </span>
          {exportNotice.kind === "saved" && exportNotice.path && (
            <button
              type="button"
              className="bv-mult-export-toast-act"
              onClick={() => void revealNativeFile(exportNotice.path!)}
            >
              Show in Finder
            </button>
          )}
          <button
            type="button"
            className="bv-mult-export-toast-close"
            aria-label="Dismiss export notice"
            onClick={() => setExportNotice(null)}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
