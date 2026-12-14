// Slide-in Day Inspector for Small Multiples.
// Hidden until a calendar cell (or Notable day) is clicked; lets the user inspect one day
// in full detail and step day-by-day or week-by-week without leaving the calendar.
import { React } from "./react";
import { FINE_SLOTS, SLOTS } from "./art-drafting-history";
import {
  formatFullDay,
  formatMinuteClock,
  formatShortDate,
  formatSlotClock,
  type MultiplesDataset,
  type MultiplesDay,
  type MultiplesScaleMode,
} from "./art-multiples-model";
import { MultiplesLegendSwatch, type DayCellRenderer } from "./art-multiples-renderers";

export type MultiplesInspectorProps = {
  day: MultiplesDay;
  dataset: MultiplesDataset;
  renderer: DayCellRenderer;
  scaleMode: MultiplesScaleMode;
  defsId: string;
  onSelectIndex: (index: number) => void;
  onClose: () => void;
};

function fmtSignedPct(delta: number, baseline: number): string {
  if (baseline <= 0) return "—";
  const pct = Math.round(((delta - baseline) / baseline) * 100);
  if (pct === 0) return "0%";
  return `${pct > 0 ? "+" : ""}${pct}%`;
}

export function MultiplesInspector({
  day,
  dataset,
  renderer,
  scaleMode,
  defsId,
  onSelectIndex,
  onClose,
}: MultiplesInspectorProps) {
  const prevWeekDay = day.prevWeekIdx != null ? dataset.days[day.prevWeekIdx] ?? null : null;
  const hasPrev = day.index > 0;
  const hasNext = day.index < dataset.days.length - 1;

  const agentShare = day.totalCount > 0 ? Math.round((day.agentCount / day.totalCount) * 100) : 0;
  const humanShare = day.totalCount > 0 ? 100 - agentShare : 0;
  const agentLegend = renderer.legendItems?.find((it) => it.label.toLowerCase() === "agents");
  const humanLegend = renderer.legendItems?.find((it) => it.label.toLowerCase() === "humans");

  return (
    <aside className="bv-mult-inspector" aria-label={`Day details for ${formatFullDay(day.start)}`}>
      <header className="bv-mult-insp-head">
        <div className="bv-mult-insp-title-wrap">
          <div className="bv-mult-insp-date">
            <span>{formatFullDay(day.start)}</span>
            {day.isToday && <span className="bv-mult-live-pill">Today</span>}
          </div>
          <div className="bv-mult-insp-sub">
            {renderer.title} · {scaleMode === "shared" ? "shared scale" : "per-day scale"}
          </div>
        </div>
        <div className="bv-mult-insp-actions">
          <button
            type="button"
            className="bv-mult-icon-btn"
            disabled={!hasPrev}
            onClick={() => hasPrev && onSelectIndex(day.index - 1)}
            title="Previous day (←)"
            aria-label="Previous day"
          >
            ←
          </button>
          <button
            type="button"
            className="bv-mult-icon-btn"
            disabled={!hasNext}
            onClick={() => hasNext && onSelectIndex(day.index + 1)}
            title="Next day (→)"
            aria-label="Next day"
          >
            →
          </button>
          <button
            type="button"
            className="bv-mult-icon-btn"
            onClick={onClose}
            title="Close inspector (Esc)"
            aria-label="Close day inspector"
          >
            ×
          </button>
        </div>
      </header>

      {renderer.renderDetail && (
        <div className="bv-mult-insp-graphic">
          {renderer.renderDetail({ day, dataset, scaleMode, prevWeekDay, defsId })}
          {renderer.supportsPrevWeekOverlay && prevWeekDay && (
            <div className="bv-mult-insp-dashed-note">
              Dashed outline: {formatShortDate(prevWeekDay.start)} ({prevWeekDay.totalCount.toLocaleString()} msgs)
            </div>
          )}
        </div>
      )}

      {renderer.hideAuthorSplit ? (
        <dl className="bv-mult-insp-facts">
          <div className="bv-mult-fact">
            <dt>Chat messages (kind: 9)</dt>
            <dd>{day.totalCount.toLocaleString()}</dd>
          </div>
          {dataset.hasFineSlots && day.raw5mTotal ? (
            <>
              <div className="bv-mult-fact">
                <dt>Active 5m blocks</dt>
                <dd>
                  {day.active5mCount} / {FINE_SLOTS} ({Math.round((day.active5mCount / FINE_SLOTS) * 100)}%)
                </dd>
              </div>
              <div className="bv-mult-fact">
                <dt>Avg / active 5m</dt>
                <dd>
                  {day.active5mCount > 0
                    ? `${Math.round(day.totalCount / day.active5mCount).toLocaleString()} msgs`
                    : "—"}
                </dd>
              </div>
              <div className="bv-mult-fact">
                <dt>Busiest 5m</dt>
                <dd>
                  {day.peak5mRaw > 0
                    ? `${formatMinuteClock(day.busiest5mSlot * 5)} · ${day.peak5mRaw.toLocaleString()} msgs`
                    : "—"}
                </dd>
              </div>
            </>
          ) : (
            <>
              <div className="bv-mult-fact">
                <dt>Active 15m blocks</dt>
                <dd>
                  {day.activeSlotCount} / {SLOTS} ({Math.round((day.activeSlotCount / SLOTS) * 100)}%)
                </dd>
              </div>
              <div className="bv-mult-fact">
                <dt>Avg / active 15m</dt>
                <dd>
                  {day.activeSlotCount > 0
                    ? `${Math.round(day.totalCount / day.activeSlotCount).toLocaleString()} msgs`
                    : "—"}
                </dd>
              </div>
              <div className="bv-mult-fact">
                <dt>Busiest 15m</dt>
                <dd>
                  {day.busiestSlotRaw > 0
                    ? `${formatSlotClock(day.busiestSlot)} · ${day.busiestSlotRaw.toLocaleString()} msgs`
                    : "—"}
                </dd>
              </div>
            </>
          )}
          <div className="bv-mult-fact">
            <dt>Vs week earlier</dt>
            <dd>
              {prevWeekDay
                ? `${fmtSignedPct(day.totalCount, prevWeekDay.totalCount)} (${prevWeekDay.totalCount.toLocaleString()})`
                : "No prior week"}
            </dd>
          </div>
        </dl>
      ) : (
        <>
          <div className="bv-mult-insp-metrics">
            <div className="bv-mult-metric-row bv-mult-metric-head">
              <span>Series</span>
              <span>Messages</span>
              <span>Share</span>
              <span>Authors</span>
            </div>
            <div className="bv-mult-metric-row bv-mult-metric-total">
              <span>Total</span>
              <span>{day.totalCount.toLocaleString()}</span>
              <span>100%</span>
              <span>{(day.distinctAgents + day.distinctHumans).toLocaleString()}</span>
            </div>
            <div className="bv-mult-metric-row">
              <span className="bv-mult-metric-lbl">
                <MultiplesLegendSwatch swatch={agentLegend?.swatch ?? "hatch"} item={agentLegend} />
                <span>Agents</span>
              </span>
              <span>{day.agentCount.toLocaleString()}</span>
              <span>{agentShare}%</span>
              <span>{day.distinctAgents.toLocaleString()}</span>
            </div>
            <div className="bv-mult-metric-row">
              <span className="bv-mult-metric-lbl">
                <MultiplesLegendSwatch swatch={humanLegend?.swatch ?? "shade"} item={humanLegend} />
                <span>Humans</span>
              </span>
              <span>{day.humanCount.toLocaleString()}</span>
              <span>{humanShare}%</span>
              <span>{day.distinctHumans.toLocaleString()}</span>
            </div>
          </div>

          <dl className="bv-mult-insp-facts">
            <div className="bv-mult-fact">
              <dt>Busiest 15m</dt>
              <dd>
                {day.busiestSlotRaw > 0
                  ? `${formatSlotClock(day.busiestSlot)} · ${day.busiestSlotRaw.toLocaleString()} msgs`
                  : "—"}
              </dd>
            </div>
            <div className="bv-mult-fact">
              <dt>Vs week earlier</dt>
              <dd>
                {prevWeekDay
                  ? `${fmtSignedPct(day.totalCount, prevWeekDay.totalCount)} (${prevWeekDay.totalCount.toLocaleString()})`
                  : "No prior week"}
              </dd>
            </div>
          </dl>
        </>
      )}

      {day.notables.length > 0 && (
        <div className="bv-mult-insp-notes">
          <div className="bv-mult-insp-notes-head">◆ Notable</div>
          <ul>
            {day.notables.map((n) => (
              <li key={n.tag}>{n.text}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="bv-mult-insp-kbd">←/→ step day · Shift+←/→ step week · Esc close</div>
    </aside>
  );
}
