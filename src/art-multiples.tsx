// Small Multiples: a time-based calendar grid where every day renders a concise
// data visualization via a pluggable `DayCellRenderer` contract.
// First renderer: Coronagraph (brought out from `CoronaGrid` in `src/art-coronagraph.tsx`).
import { React } from "./react";
import { artPref } from "./art-audio";
import { dayHistory, type DayRow, type HistoryProgress } from "./art-drafting-history";
import { NostrCard } from "./art-nostr";
import {
  buildCalendarMonths,
  buildMultiplesDataset,
  computeRangeEdges,
  formatShortDate,
  formatWeekdayShortDate,
  summarizeRange,
  type MultiplesColumns,
  type MultiplesOrder,
  type MultiplesScaleMode,
} from "./art-multiples-model";
import { MultiplesInspector } from "./art-multiples-inspector";
import { getMultiplesRenderer, MULTIPLES_RENDERERS } from "./art-multiples-renderers";
import type { VizComponentProps } from "./gallery";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import { getTodayStore } from "./observer";

const DOW_LABELS = ["M", "T", "W", "T", "F", "S", "S"] as const;

const SCALE_OPTIONS: readonly { id: MultiplesScaleMode; label: string; title: string }[] = [
  { id: "shared", label: "Shared", title: "All days on one global scale (direct volume comparison)" },
  { id: "per-day", label: "Per-day", title: "Normalize each day to its own peak (compare daily rhythm)" },
];

const ORDER_OPTIONS: readonly { id: MultiplesOrder; label: string; title: string }[] = [
  { id: "newest", label: "Newest", title: "Newest month first" },
  { id: "oldest", label: "Oldest", title: "Oldest month first" },
];

const COLUMN_OPTIONS: readonly { id: MultiplesColumns; label: string; title: string }[] = [
  { id: "auto", label: "Auto", title: "Fit columns automatically" },
  { id: 1, label: "1×", title: "1 month per row" },
  { id: 2, label: "2×", title: "2 months per row" },
  { id: 3, label: "3×", title: "3 months per row" },
];

function readPrefScale(): MultiplesScaleMode {
  return artPref.get("multiples-scale", "shared") === "per-day" ? "per-day" : "shared";
}

function readPrefOrder(): MultiplesOrder {
  return artPref.get("multiples-order", "newest") === "oldest" ? "oldest" : "newest";
}

function readPrefColumns(): MultiplesColumns {
  const raw = artPref.get("multiples-cols", "auto");
  if (raw === "1") return 1;
  if (raw === "2") return 2;
  if (raw === "3") return 3;
  return "auto";
}

export function SmallMultiplesVignette({ observer, compact = false, onControls }: VizComponentProps) {
  const todayStore = React.useMemo(() => getTodayStore(observer), [observer]);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const defsId = React.useId().replace(/:/g, "");

  const [historyDays, setHistoryDays] = React.useState<DayRow[]>(() => dayHistory.list());
  const [progress, setProgress] = React.useState<HistoryProgress>(() => ({ ...dayHistory.progress }));
  const [todayRow, setTodayRow] = React.useState<DayRow | null>(() => todayStore.getSnapshot().dayRow);

  const [rendererId, setRendererId] = React.useState<string>(() => MULTIPLES_RENDERERS[0].id);
  const [scaleMode, setScaleMode] = React.useState<MultiplesScaleMode>(readPrefScale);
  const [order, setOrder] = React.useState<MultiplesOrder>(readPrefOrder);
  const [columns, setColumns] = React.useState<MultiplesColumns>(readPrefColumns);
  const [showNotables, setShowNotables] = React.useState<boolean>(() => !compact);

  // Selected day for the slide-in Day Inspector (by stable YYYY-MM-DD key so live updates keep selection).
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null);

  // Hotel-stay range selection (start day -> end day), by stable dayKey.
  const [rangeMode, setRangeMode] = React.useState(false);
  const [anchorKey, setAnchorKey] = React.useState<string | null>(null);
  const [hoverIdx, setHoverIdx] = React.useState<number | null>(null);
  const [lockedRangeKeys, setLockedRangeKeys] = React.useState<[string, string] | null>(null);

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

  // Subscribe to live Today store so today's calendar cell stays current.
  React.useEffect(() => {
    const sync = () => {
      setTodayRow(todayStore.getSnapshot().dayRow);
    };
    sync();
    const off = todayStore.subscribe(sync);
    void todayStore.ensure();
    return off;
  }, [todayStore]);

  const dataset = React.useMemo(
    () => buildMultiplesDataset(historyDays, todayRow, { firstSec: progress.first }),
    [historyDays, todayRow, progress.first],
  );

  const months = React.useMemo(() => buildCalendarMonths(dataset.days, order), [dataset.days, order]);

  const indexByKey = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const d of dataset.days) map.set(d.dayKey, d.index);
    return map;
  }, [dataset.days]);

  const selectedIdx = selectedKey != null ? indexByKey.get(selectedKey) ?? null : null;
  const selectedDay = selectedIdx != null ? dataset.days[selectedIdx] ?? null : null;

  const anchorIdx = anchorKey != null ? indexByKey.get(anchorKey) ?? null : null;
  const lockedRange = React.useMemo<[number, number] | null>(() => {
    if (!lockedRangeKeys) return null;
    const a = indexByKey.get(lockedRangeKeys[0]);
    const b = indexByKey.get(lockedRangeKeys[1]);
    if (a == null || b == null) return null;
    return a <= b ? [a, b] : [b, a];
  }, [lockedRangeKeys, indexByKey]);

  // Active preview or locked range bounds.
  const activeRange = React.useMemo<[number, number] | null>(() => {
    if (anchorIdx != null) {
      const end = hoverIdx ?? anchorIdx;
      return [Math.min(anchorIdx, end), Math.max(anchorIdx, end)];
    }
    return lockedRange;
  }, [anchorIdx, hoverIdx, lockedRange]);

  const rangeSummary = React.useMemo(
    () => (activeRange ? summarizeRange(dataset.days, activeRange[0], activeRange[1]) : null),
    [dataset.days, activeRange],
  );

  const notableEntries = React.useMemo(
    () => [...dataset.notesByIndex.entries()].sort((a, b) => (order === "newest" ? b[0] - a[0] : a[0] - b[0])),
    [dataset.notesByIndex, order],
  );

  const updateScale = React.useCallback((next: MultiplesScaleMode) => {
    setScaleMode(next);
    artPref.set("multiples-scale", next);
  }, []);

  const updateOrder = React.useCallback((next: MultiplesOrder) => {
    setOrder(next);
    artPref.set("multiples-order", next);
  }, []);

  const updateColumns = React.useCallback((next: MultiplesColumns) => {
    setColumns(next);
    artPref.set("multiples-cols", String(next));
  }, []);

  const clearRange = React.useCallback(() => {
    setAnchorKey(null);
    setLockedRangeKeys(null);
    setRangeMode(false);
  }, []);

  const selectIndex = React.useCallback(
    (idx: number) => {
      const day = dataset.days[idx];
      if (!day) return;
      setSelectedKey(day.dayKey);
    },
    [dataset.days],
  );

  const handleCellClick = React.useCallback(
    (idx: number, e: React.MouseEvent<HTMLButtonElement>) => {
      const day = dataset.days[idx];
      if (!day) return;

      // Hotel-stay range selection when Range mode is active OR user Shift+clicks.
      if (rangeMode || anchorIdx != null || e.shiftKey) {
        if (anchorIdx == null) {
          setAnchorKey(day.dayKey);
          setRangeMode(true);
        } else {
          const lo = Math.min(anchorIdx, idx);
          const hi = Math.max(anchorIdx, idx);
          setLockedRangeKeys([dataset.days[lo].dayKey, dataset.days[hi].dayKey]);
          setAnchorKey(null);
          setRangeMode(false);
        }
        return;
      }

      // Standard click opens (or toggles closed) the Day Inspector.
      setSelectedKey((cur) => (cur === day.dayKey ? null : day.dayKey));
    },
    [dataset.days, rangeMode, anchorIdx],
  );

  const handleCellDoubleClick = React.useCallback(
    (idx: number) => {
      const day = dataset.days[idx];
      if (!day) return;
      setAnchorKey(null);
      setRangeMode(false);
      setSelectedKey(day.dayKey);
    },
    [dataset.days],
  );

  // Scoped keyboard navigation (never captures typing in Buzz's composer).
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (!isEventInPluginScope(e, rootRef.current)) return;

      if (e.key === "Escape") {
        if (anchorKey != null) {
          e.preventDefault();
          setAnchorKey(null);
          return;
        }
        if (rangeMode) {
          e.preventDefault();
          setRangeMode(false);
          return;
        }
        if (selectedKey != null) {
          e.preventDefault();
          setSelectedKey(null);
        }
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
  }, [anchorKey, rangeMode, selectedKey, selectedIdx, dataset.days.length, selectIndex]);

  // Register controls in Buzz Vizz's top sub-bar.
  React.useEffect(() => {
    onControls(
      <div className="bv-mult-ctls">
        <div className="bv-str-seg" role="group" aria-label="Cell visualization">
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

        <div className="bv-str-seg" role="group" aria-label="Scale mode">
          {SCALE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`bv-btn${scaleMode === opt.id ? " on" : ""}`}
              aria-pressed={scaleMode === opt.id}
              title={opt.title}
              onClick={() => updateScale(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="bv-str-seg" role="group" aria-label="Month order">
          {ORDER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`bv-btn${order === opt.id ? " on" : ""}`}
              aria-pressed={order === opt.id}
              title={opt.title}
              onClick={() => updateOrder(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {!compact && (
          <div className="bv-str-seg" role="group" aria-label="Calendar columns">
            {COLUMN_OPTIONS.map((opt) => (
              <button
                key={String(opt.id)}
                type="button"
                className={`bv-btn${columns === opt.id ? " on" : ""}`}
                aria-pressed={columns === opt.id}
                title={opt.title}
                onClick={() => updateColumns(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        <span className="bv-sub-sep" aria-hidden />

        <button
          type="button"
          className={`bv-btn${rangeMode || anchorIdx != null || lockedRange != null ? " on" : ""}`}
          aria-pressed={rangeMode || anchorIdx != null}
          title="Pick a start and end day to compare a date span (or Shift+click any day)"
          onClick={() => {
            if (rangeMode || anchorIdx != null) {
              setRangeMode(false);
              setAnchorKey(null);
            } else {
              setRangeMode(true);
            }
          }}
        >
          {lockedRange && !rangeMode && anchorIdx == null
            ? `Range (${lockedRange[1] - lockedRange[0] + 1}d)`
            : "Range"}
        </button>

        {lockedRange && (
          <button
            type="button"
            className="bv-btn"
            title="Clear date range selection"
            onClick={clearRange}
          >
            Every day
          </button>
        )}

        {notableEntries.length > 0 && (
          <button
            type="button"
            className={`bv-btn${showNotables ? " on" : ""}`}
            aria-pressed={showNotables}
            title="Toggle automatically detected notable days rail"
            onClick={() => setShowNotables((v) => !v)}
          >
            ◆ {notableEntries.length}
          </button>
        )}
      </div>,
    );
    return () => onControls(null);
  }, [
    onControls,
    renderer.id,
    scaleMode,
    order,
    columns,
    compact,
    rangeMode,
    anchorIdx,
    lockedRange,
    notableEntries.length,
    showNotables,
    updateScale,
    updateOrder,
    updateColumns,
    clearRange,
  ]);

  const monthsColClass = columns === "auto" ? "cols-auto" : `cols-${columns}`;
  const isLoading = progress.phase === "loading" || progress.probing;
  const showsAll = activeRange == null;

  return (
    <div
      ref={rootRef}
      className={`bv-mult-root${rangeMode || anchorIdx != null ? " picking" : ""}${compact ? " compact" : ""}`}
      tabIndex={-1}
    >
      {/* Shared SVG defs (hatch patterns, etc.) rendered once for the active cell renderer */}
      {renderer.renderDefs && (
        <svg className="bv-mult-defs" width={0} height={0} aria-hidden>
          <defs>{renderer.renderDefs(defsId)}</defs>
        </svg>
      )}

      {/* Compact top summary + legend strip */}
      <div className="bv-mult-strip">
        <div className="bv-mult-strip-left">
          {renderer.renderKey ? (
            renderer.renderKey(defsId)
          ) : (
            <span className="bv-mult-key-note">{renderer.legendSummary}</span>
          )}
        </div>
        <div className="bv-mult-strip-right">
          {isLoading && (
            <span className="bv-mult-loading" role="status">
              <span className="bv-mult-loading-dot" aria-hidden />
              Loading history
              {progress.daysDone > 0 ? ` · ${progress.daysDone}d` : "…"}
            </span>
          )}
          {dataset.days.length > 0 && (
            <span className="bv-mult-totals">
              {dataset.days.length} {dataset.days.length === 1 ? "day" : "days"} ·{" "}
              {dataset.totalMessages.toLocaleString()} msgs
            </span>
          )}
        </div>
      </div>

      {/* Range picking or active range summary banner */}
      {(rangeMode || anchorIdx != null || rangeSummary != null) && (
        <div className="bv-mult-range-bar" role="status">
          {anchorIdx != null && rangeSummary ? (
            <>
              <span className="bv-mult-range-dates">
                {formatShortDate(dataset.days[rangeSummary.lo].start)} –{" "}
                {formatShortDate(dataset.days[rangeSummary.hi].start)}
              </span>
              <span className="bv-mult-range-stat">
                {rangeSummary.dayCount} {rangeSummary.dayCount === 1 ? "day" : "days"} ·{" "}
                {rangeSummary.total.toLocaleString()} msgs
              </span>
              <span className="bv-mult-range-hint">Click an end day, or press Esc to cancel.</span>
            </>
          ) : rangeMode ? (
            <span className="bv-mult-range-hint">
              Click a start day, then an end day to compare a range. Press Esc to exit range mode.
            </span>
          ) : rangeSummary ? (
            <>
              <span className="bv-mult-range-dates">
                {formatShortDate(dataset.days[rangeSummary.lo].start)} –{" "}
                {formatShortDate(dataset.days[rangeSummary.hi].start)}
              </span>
              <span className="bv-mult-range-stat">
                {rangeSummary.dayCount} {rangeSummary.dayCount === 1 ? "day" : "days"} ·{" "}
                {rangeSummary.total.toLocaleString()} msgs · {rangeSummary.avgPerDay.toLocaleString()}/day ·{" "}
                {rangeSummary.agentSharePct}% agents
              </span>
              <button type="button" className="bv-mult-link-btn" onClick={clearRange}>
                Every day
              </button>
            </>
          ) : null}
        </div>
      )}

      {/* Main calendar + optional notable rail + optional slide-in Day Inspector */}
      {dataset.days.length === 0 ? (
        <div className="bv-mult-empty">
          <div className="bv-mult-empty-line" aria-hidden />
          <div className="bv-mult-empty-title">
            {isLoading ? "Gathering relay calendar history…" : "No kind 9 day history yet"}
          </div>
          <div className="bv-mult-empty-sub">
            {isLoading
              ? "Counting daily quarter-hour activity across the relay."
              : "Switch to an active community relay to populate the calendar."}
          </div>
        </div>
      ) : (
        <div className="bv-mult-workspace">
          <div className="bv-mult-scroll">
            <div className="bv-mult-body">
              <div
                className={`bv-mult-months ${monthsColClass}${showsAll ? "" : " ranged"}`}
                onPointerLeave={() => setHoverIdx(null)}
              >
                {months.map((m) => {
                  const agentPct = m.total > 0 ? Math.round((m.agent / m.total) * 100) : 0;
                  return (
                    <section key={m.key} className="bv-mult-month" aria-label={m.label}>
                      <header className="bv-mult-month-head">
                        <span className="bv-mult-month-name">{m.label}</span>
                        <span className="bv-mult-month-sum">
                          {m.total.toLocaleString()} · {agentPct}% agents
                        </span>
                      </header>
                      <div className="bv-mult-month-days">
                        {DOW_LABELS.map((dow, k) => (
                          <span key={k} className="bv-mult-dow" aria-hidden>
                            {dow}
                          </span>
                        ))}
                        {Array.from({ length: m.lead }, (_, k) => (
                          <span key={`lead-${k}`} className="bv-mult-blank" aria-hidden />
                        ))}
                        {m.days.map((dayIdx, cellPos) => {
                          const dayNumber = cellPos + 1;
                          if (dayIdx == null) {
                            return (
                              <span key={`empty-${dayNumber}`} className="bv-mult-cell none" aria-hidden>
                                <span className="bv-mult-day-num">{dayNumber}</span>
                              </span>
                            );
                          }

                          const d = dataset.days[dayIdx];
                          const isSelected = selectedIdx === dayIdx;
                          const inRange = activeRange != null && dayIdx >= activeRange[0] && dayIdx <= activeRange[1];
                          const edgeClass =
                            !showsAll && activeRange != null
                              ? computeRangeEdges(m.days, m.lead, cellPos, activeRange[0], activeRange[1])
                              : "";
                          const cellClass = [
                            "bv-mult-cell",
                            showsAll || inRange ? "in" : "out",
                            edgeClass,
                            !showsAll && activeRange && dayIdx === activeRange[0] ? "first" : "",
                            !showsAll && activeRange && dayIdx === activeRange[1] ? "last" : "",
                            isSelected ? "selected" : "",
                            d.isToday ? "today" : "",
                            d.notables.length > 0 ? "noted" : "",
                          ]
                            .filter(Boolean)
                            .join(" ");

                          const tooltipLines = [
                            `${formatWeekdayShortDate(d.start)}${d.isToday ? " (Today)" : ""} · ${d.totalCount.toLocaleString()} messages`,
                            ...d.notables.map((n) => `◆ ${n.text}`),
                          ];

                          return (
                            <button
                              key={d.dayKey}
                              type="button"
                              className={cellClass}
                              aria-pressed={isSelected}
                              data-day-key={d.dayKey}
                              onClick={(e) => handleCellClick(dayIdx, e)}
                              onDoubleClick={() => handleCellDoubleClick(dayIdx)}
                              onPointerEnter={() => setHoverIdx(dayIdx)}
                              title={tooltipLines.join("\n")}
                            >
                              {renderer.renderCell({ day: d, dataset, scaleMode, defsId })}
                              <span className="bv-mult-day-num">
                                {dayNumber}
                                {d.isToday && <span className="bv-mult-today-dot" aria-label="Today" />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>

              {showNotables && notableEntries.length > 0 && (
                <aside className="bv-mult-notes" aria-label="Notable days">
                  <header className="bv-mult-notes-head">
                    <span className="bv-mult-month-name">Notable days</span>
                    <span className="bv-mult-month-sum">◆ found automatically</span>
                  </header>
                  <div className="bv-mult-notes-list">
                    {notableEntries.map(([idx, list]) => {
                      const d = dataset.days[idx];
                      if (!d) return null;
                      const outOfRange = activeRange != null && (idx < activeRange[0] || idx > activeRange[1]);
                      return (
                        <button
                          key={d.dayKey}
                          type="button"
                          className={[
                            "bv-mult-note-btn",
                            outOfRange ? "out" : "",
                            selectedIdx === idx ? "selected" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onClick={() => selectIndex(idx)}
                          title={list.map((x) => x.text).join("\n")}
                        >
                          <span className="bv-mult-note-day">{formatShortDate(d.start)}</span>
                          <span className="bv-mult-note-copy">
                            {list.map((x) => (
                              <span key={x.tag}>{x.text}</span>
                            ))}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </aside>
              )}
            </div>
          </div>

          {selectedDay && (
            <MultiplesInspector
              day={selectedDay}
              dataset={dataset}
              renderer={renderer}
              scaleMode={scaleMode}
              defsId={defsId}
              onSelectIndex={selectIndex}
              onClose={() => setSelectedKey(null)}
            />
          )}
        </div>
      )}

      <NostrCard
        title="kind 9 · chat messages"
        tag="kind 9 · chat messages · counted in 15-minute buckets"
        kinds={[{ kind: 9, name: "Chat messages", note: "an auth tag marks an agent" }]}
      >
        Only times and authors are counted, never message text.
      </NostrCard>
    </div>
  );
}
