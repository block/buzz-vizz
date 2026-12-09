// Small Multiples: a minimal, time-ordered calendar grid where each day renders a concise
// data visualization via a pluggable `DayCellRenderer` contract.
// First renderer: Coronagraph (brought out from `CoronaGrid` in `src/art-coronagraph.tsx`).
import { React } from "./react";
import { artPref } from "./art-audio";
import { dayHistory, type DayRow, type HistoryProgress } from "./art-drafting-history";
import {
  buildContinuousTimeSlots,
  buildMultiplesDataset,
  formatShortDate,
  formatWeekdayShortDate,
  sliceDatasetToRange,
  type MultiplesDateRange,
} from "./art-multiples-model";
import { MultiplesInspector } from "./art-multiples-inspector";
import { getMultiplesRenderer, MULTIPLES_RENDERERS } from "./art-multiples-renderers";
import type { VizComponentProps } from "./gallery";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import { getTodayStore } from "./observer";

const DATE_RANGE_OPTIONS: readonly { id: MultiplesDateRange; label: string; title: string }[] = [
  { id: "14d", label: "14d", title: "Last 14 days" },
  { id: "30d", label: "30d", title: "Last 30 days" },
  { id: "60d", label: "60d", title: "Last 60 days" },
  { id: "90d", label: "90d", title: "Last 90 days" },
  { id: "all", label: "All", title: "All available relay history" },
];

function readPrefDateRange(): MultiplesDateRange {
  const raw = artPref.get("multiples-range", "30d");
  if (raw === "14d" || raw === "30d" || raw === "60d" || raw === "90d" || raw === "all") return raw;
  return "30d";
}

export function SmallMultiplesVignette({ observer, compact = false, onControls }: VizComponentProps) {
  const todayStore = React.useMemo(() => getTodayStore(observer), [observer]);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const defsId = React.useId().replace(/:/g, "");

  const [historyDays, setHistoryDays] = React.useState<DayRow[]>(() => dayHistory.list());
  const [progress, setProgress] = React.useState<HistoryProgress>(() => ({ ...dayHistory.progress }));
  const [todayRow, setTodayRow] = React.useState<DayRow | null>(() => todayStore.getSnapshot().dayRow);

  const [rendererId, setRendererId] = React.useState<string>(() => MULTIPLES_RENDERERS[0].id);
  const [dateRange, setDateRange] = React.useState<MultiplesDateRange>(readPrefDateRange);
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null);

  const renderer = React.useMemo(() => getMultiplesRenderer(rendererId), [rendererId]);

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
    () => sliceDatasetToRange(fullDataset, dateRange),
    [fullDataset, dateRange],
  );

  const slots = React.useMemo(() => buildContinuousTimeSlots(dataset.days), [dataset.days]);

  const indexByKey = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const d of dataset.days) map.set(d.dayKey, d.index);
    return map;
  }, [dataset.days]);

  const selectedIdx = selectedKey != null ? indexByKey.get(selectedKey) ?? null : null;
  const selectedDay = selectedIdx != null ? dataset.days[selectedIdx] ?? null : null;

  const updateDateRange = React.useCallback((next: MultiplesDateRange) => {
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

  // Scoped keyboard navigation for the Day Inspector (never captures typing in Buzz's composer).
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (!isEventInPluginScope(e, rootRef.current)) return;

      if (e.key === "Escape" && selectedKey != null) {
        e.preventDefault();
        setSelectedKey(null);
        return;
      }

      if (selectedIdx != null && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        const step = e.shiftKey ? 7 : 1;
        const delta = e.key === "ArrowLeft" ? -step : step;
        const nextIdx = Math.max(0, Math.min(dataset.days.length - 1, selectedIdx + delta));
        if (nextIdx !== selectedIdx) selectIndex(nextIdx);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedKey, selectedIdx, dataset.days.length, selectIndex]);

  const dateSpanLabel = React.useMemo(() => {
    if (dataset.days.length === 0) return "";
    const first = formatShortDate(dataset.days[0].start);
    const last = formatShortDate(dataset.days[dataset.days.length - 1].start);
    return first === last ? first : `${first} – ${last}`;
  }, [dataset.days]);

  // Register minimal toolbar controls: small multiple picker + date range only.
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

        <div className="bv-str-seg" role="group" aria-label="Date range">
          {DATE_RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`bv-btn${dateRange === opt.id ? " on" : ""}`}
              aria-pressed={dateRange === opt.id}
              title={opt.title}
              onClick={() => updateDateRange(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {dateSpanLabel && <span className="bv-mult-span-lbl">{dateSpanLabel}</span>}
      </div>,
    );
    return () => onControls(null);
  }, [onControls, renderer.id, dateRange, dateSpanLabel, updateDateRange]);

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
          <div className="bv-mult-scroll">
            <div className="bv-mult-grid" role="grid" aria-label={`${renderer.title} small multiples`}>
              {slots.map((slot) => {
                if (slot.kind !== "day") {
                  return <span key={slot.key} className="bv-mult-cell none" aria-hidden />;
                }

                const d = slot.day;
                const isSelected = selectedIdx === d.index;
                return (
                  <button
                    key={slot.key}
                    type="button"
                    className={`bv-mult-cell${isSelected ? " selected" : ""}`}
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
          </div>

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
    </div>
  );
}
