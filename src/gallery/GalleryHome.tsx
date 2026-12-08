import { React } from "../react";
import type { ObserverState } from "../observer";
import { getSupportedVizzes, type VizId } from "./registry";
import type { VizDefinition } from "./types";
import { useWebGpuSupport } from "../webgpu-support";
import { ObserverMenu } from "./ObserverMenu";

export type GalleryHomeProps = {
  title?: string;
  observerState: ObserverState;
  compact?: boolean;
  publicMode?: boolean;
  cacheState: "idle" | "clearing" | "cleared";
  bannerDismissed?: boolean;
  /** Optional pre-filtered list of supported visualizations. */
  vizzes?: readonly VizDefinition<VizId>[];
  onOpenViz: (id: VizId) => void;
  onStartObserving: () => void;
  onPauseObserving: () => void;
  onPairDirectStream: () => void;
  onUnpairDirectStream?: () => void;
  onTogglePublicMode?: () => void;
  onDismissBanner?: () => void;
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
  bannerDismissed = false,
  vizzes,
  onOpenViz,
  onStartObserving,
  onPauseObserving,
  onPairDirectStream,
  onUnpairDirectStream,
  onTogglePublicMode,
  onDismissBanner,
  onClearCache,
  onOpenFullPage,
  onCloseFullPage,
}: GalleryHomeProps) {
  const webgpuState = useWebGpuSupport();
  const visibleVizzes = vizzes ?? getSupportedVizzes(webgpuState);
  const obs = describeObservation(observerState);
  const relayHost = publicMode ? null : formatRelayHost(observerState.relayUrl);
  const fhStatus = observerState.firehose.status;
  const showConnectNotice =
    observerState.active &&
    !bannerDismissed &&
    (fhStatus === "unpaired" ||
      fhStatus === "pairing" ||
      fhStatus === "error" ||
      fhStatus === "unavailable");

  const openVizRef = React.useRef(onOpenViz);
  openVizRef.current = onOpenViz;
  const tiles = React.useMemo(
    () =>
      visibleVizzes.map((viz) => {
        const Thumb = viz.Thumbnail;
        return (
          <button
            key={viz.id}
            type="button"
            className="bv-gal-tile"
            title={viz.thumbnailSpec.caption}
            onClick={() => openVizRef.current(viz.id)}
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
      }),
    [visibleVizzes, observerState.active],
  );

  return (
    <div className={`bv-gal${compact ? " compact" : ""}`}>
      <div className="bv-gal-inner">
        <header className="bv-gal-masthead" aria-label="Observation controls">
          <div className="bv-gal-brand">
            <h1 className="bv-gal-title">{title}</h1>
            <p className="bv-gal-lede">Read-only relay visualizations</p>
          </div>

          <div className="bv-gal-controls" role="region" aria-label="Relay observer status">
            <ObserverMenu
              observerState={observerState}
              publicMode={publicMode}
              cacheState={cacheState}
              onStartObserving={onStartObserving}
              onPauseObserving={onPauseObserving}
              onPairDirectStream={onPairDirectStream}
              onUnpairDirectStream={onUnpairDirectStream}
              onTogglePublicMode={onTogglePublicMode}
              onClearCache={onClearCache}
            />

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
          </div>
        </header>

        {showConnectNotice && (
          <div className={`bv-gal-notice ${fhStatus}`} role="status">
            <div className="bv-gal-notice-copy">
              {fhStatus === "unpaired" && (
                <>
                  <strong>Observing your joined channels</strong> — Connect once (read-only) to observe all public
                  channels and load history faster.
                </>
              )}
              {fhStatus === "pairing" && (
                <>
                  <strong>Waiting for Buzz approval…</strong> — Approve the read-only pairing prompt in Buzz to start
                  the full relay stream.
                </>
              )}
              {fhStatus === "error" && (
                <>
                  <strong>Full relay stream paused</strong> —{" "}
                  {observerState.firehose.error || "Could not reach the relay WebSocket."} Still observing your joined
                  channels via Buzz.
                </>
              )}
              {fhStatus === "unavailable" && (
                <>
                  <strong>Direct stream permission needed</strong> — Open{" "}
                  <strong>Settings → Plugins → {title} → Update</strong> to enable the local relay observer process.
                </>
              )}
            </div>
            <div className="bv-gal-notice-actions">
              {(fhStatus === "unpaired" || fhStatus === "error") && (
                <button type="button" className="bv-banner-btn" onClick={onPairDirectStream}>
                  Connect full relay stream
                </button>
              )}
              {onDismissBanner && (
                <button
                  type="button"
                  className="bv-banner-dismiss"
                  aria-label="Dismiss notice"
                  onClick={onDismissBanner}
                >
                  ×
                </button>
              )}
            </div>
          </div>
        )}

        <main className="bv-gal-wall">
          <section className="bv-gal-grid" aria-label="Visualization gallery">
            {tiles}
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
