import { React } from "../react";
import type { ObserverState } from "../observer";
import { getSupportedVizzes, type VizId } from "./registry";
import type { VizDefinition } from "./types";
import { useWebGpuSupport } from "../webgpu-support";

export type GalleryHomeProps = {
  title?: string;
  observerState: ObserverState;
  compact?: boolean;
  publicMode?: boolean;
  cacheState: "idle" | "clearing" | "cleared";
  /** Optional pre-filtered list of supported visualizations. */
  vizzes?: readonly VizDefinition<VizId>[];
  onOpenViz: (id: VizId) => void;
  onStartObserving: () => void;
  onPauseObserving: () => void;
  onPairDirectStream: () => void;
  onUnpairDirectStream?: () => void;
  onClearCache: () => void;
  onOpenFullPage?: () => void;
  onCloseFullPage?: () => void;
};

function ExpandIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.5 2.5H13.5V6.5" />
      <path d="M13.5 2.5L8.75 7.25" />
      <path d="M6.5 13.5H2.5V9.5" />
      <path d="M2.5 13.5L7.25 8.75" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 4L12 12" />
      <path d="M12 4L4 12" />
    </svg>
  );
}

function formatRelayHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^wss?:\/\//, "").replace(/\/.*$/, "") || null;
  }
}

function describeObservation(state: ObserverState): {
  tone: "idle" | "live" | "busy" | "fallback";
  label: string;
  detail: string;
} {
  if (!state.active) {
    return {
      tone: "idle",
      label: "Standby",
      detail: "Select a view to start observing",
    };
  }
  const fh = state.firehose;
  if (fh.status === "live") {
    const ch = fh.channels > 0 ? ` · ${fh.channels.toLocaleString()} ch` : "";
    return {
      tone: "live",
      label: `Observing${ch}`,
      detail: "Live relay stream · channels, global & private events",
    };
  }
  if (
    fh.status === "starting" ||
    fh.status === "connecting" ||
    fh.status === "authenticating" ||
    fh.status === "pairing"
  ) {
    return {
      tone: "busy",
      label: fh.status === "pairing" ? "Approve in Buzz…" : "Connecting…",
      detail:
        fh.status === "pairing"
          ? "Waiting for read-only approval in Buzz"
          : "Connecting to your relay…",
    };
  }
  if (fh.status === "error") {
    return {
      tone: "fallback",
      label: "Buzz reader",
      detail: fh.error
        ? `Direct stream paused (${fh.error}) · observing via Buzz`
        : "Direct stream paused · observing via Buzz",
    };
  }
  return {
    tone: "fallback",
    label: "Buzz reader",
    detail: "Observing active channels via Buzz",
  };
}

export function GalleryHome({
  title = "Buzz Vizz",
  observerState,
  compact = false,
  publicMode = false,
  cacheState,
  vizzes,
  onOpenViz,
  onStartObserving,
  onPauseObserving,
  onPairDirectStream,
  onUnpairDirectStream,
  onClearCache,
  onOpenFullPage,
  onCloseFullPage,
}: GalleryHomeProps) {
  const webgpuState = useWebGpuSupport();
  const visibleVizzes = vizzes ?? getSupportedVizzes(webgpuState);
  const obs = describeObservation(observerState);
  const relayHost = publicMode ? null : formatRelayHost(observerState.relayUrl);
  const canPair =
    observerState.active &&
    (observerState.firehose.status === "unpaired" ||
      observerState.firehose.status === "offline" ||
      observerState.firehose.status === "error");

  return (
    <div className={`bv-gal${compact ? " compact" : ""}`}>
      <div className="bv-gal-inner">
        <header className="bv-gal-masthead" aria-label="Observation controls">
          <div className="bv-gal-brand">
            <h1 className="bv-gal-title">{title}</h1>
            <p className="bv-gal-lede">Read-only relay visualizations</p>
          </div>

          <div
            className={`bv-gal-bar tone-${obs.tone}`}
            role="region"
            aria-label="Relay observer status"
          >
            <span className="bv-gal-status" title={obs.detail}>
              <span className="bv-gal-dot" aria-hidden />
              <span className="bv-gal-status-label">{obs.label}</span>
            </span>

            <span className="bv-gal-bar-sep" aria-hidden />

            <div className="bv-gal-bar-actions">
              {!observerState.active ? (
                <button
                  type="button"
                  className="bv-cta-primary"
                  onClick={onStartObserving}
                >
                  Start observing
                </button>
              ) : (
                <>
                  {canPair && (
                    <button
                      type="button"
                      className="bv-cta-primary"
                      onClick={onPairDirectStream}
                    >
                      Connect direct stream
                    </button>
                  )}
                  {observerState.firehose.status === "live" && onUnpairDirectStream && (
                    <button
                      type="button"
                      className="bv-cta-secondary"
                      onClick={onUnpairDirectStream}
                      title="Disconnect direct relay stream and forget local pairing"
                    >
                      Disconnect
                    </button>
                  )}
                  <button
                    type="button"
                    className="bv-cta-secondary"
                    onClick={onPauseObserving}
                  >
                    Pause
                  </button>
                </>
              )}
              <button
                type="button"
                className="bv-cta-link"
                disabled={cacheState === "clearing"}
                onClick={onClearCache}
                title="Clear all local Buzz Vizz caches (IndexedDB days, localStorage, neighborhoods, and Firehose channel directory)"
              >
                {cacheState === "clearing"
                  ? "Clearing…"
                  : cacheState === "cleared"
                    ? "Cache cleared"
                    : "Clear cache"}
              </button>
            </div>
          </div>

          {onOpenFullPage && (
            <button
              type="button"
              className="bv-view-btn"
              onClick={onOpenFullPage}
              aria-label="Open full page view"
              title="Open full page view"
            >
              <ExpandIcon />
              <span>Full page</span>
            </button>
          )}
          {onCloseFullPage && (
            <button
              type="button"
              className="bv-view-btn bv-close-btn"
              onClick={onCloseFullPage}
              aria-label="Close full page view"
              title="Close full page view"
            >
              <CloseIcon />
              <span>Close</span>
            </button>
          )}
        </header>

        <main className="bv-gal-wall">
          <section className="bv-gal-grid" aria-label="Visualization gallery">
            {visibleVizzes.map((viz) => {
              const Thumb = viz.Thumbnail;
              return (
                <button
                  key={viz.id}
                  type="button"
                  className="bv-gal-tile"
                  title={viz.thumbnailSpec.caption}
                  onClick={() => onOpenViz(viz.id)}
                >
                  <div className="bv-gal-dial" data-motion={viz.thumbnailSpec.motion}>
                    <Thumb active={observerState.active} motion={viz.thumbnailSpec.motion} />
                  </div>
                  <div className="bv-gal-meta">
                    <div className="bv-gal-tile-title">{viz.title}</div>
                    <div className="bv-gal-tile-sub">{viz.subtitle}</div>
                  </div>
                </button>
              );
            })}
          </section>
        </main>

        <footer className="bv-gal-colophon" aria-label="Observer details">
          <span className="bv-gal-colophon-left">
            <span className="bv-gal-colophon-tag">
              {visibleVizzes.length} views · Local
            </span>
            {relayHost && (
              <>
                <span className="bv-gal-colophon-sep" aria-hidden>
                  ·
                </span>
                <span className="bv-gal-colophon-host">{relayHost}</span>
              </>
            )}
          </span>
          <span className="bv-gal-colophon-detail">{obs.detail}</span>
        </footer>
      </div>
    </div>
  );
}
