// Buzz Vizz: demand-driven relay observation platform & visualization gallery.
import type { ReactNode } from "react";
import { React } from "./react";
import { artPref } from "./art-audio";
import { BuzzLogo } from "./art-logo";
import { GalleryHome, getSupportedVizzes, getVizById, isVizSupported, type VizId } from "./gallery";
import { isHostLightTheme, subscribeHostTheme } from "./host-theme";
import { useWebGpuSupport } from "./webgpu-support";
import {
  clearAllCaches,
  mountObserverSurface,
  pauseObserving,
  relayObserver,
  startObserving,
  useObserverState,
} from "./observer";

export type BuzzVizzViewSnapshot = {
  activeVizId: VizId | null;
  channelId?: string;
  channelName?: string;
  focusEventId?: string;
};

export type BuzzVizzPageProps = {
  compact?: boolean;
  initialVizId?: VizId | null;
  channelId?: string;
  channelName?: string;
  focusEventId?: string;
  onOpenFullPage?: (snapshot: BuzzVizzViewSnapshot) => void;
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

export function BuzzVizzPage({
  compact = false,
  initialVizId = null,
  channelId,
  channelName,
  focusEventId,
  onOpenFullPage,
  onCloseFullPage,
}: BuzzVizzPageProps) {
  const [activeVizId, setActiveVizId] = React.useState<VizId | null>(() =>
    initialVizId ?? (focusEventId ? "trace" : null),
  );
  const [controls, setControls] = React.useState<ReactNode>(null);
  const [bannerDismissed, setBannerDismissed] = React.useState(false);
  const [observerMenuOpen, setObserverMenuOpen] = React.useState(false);
  const [cacheState, setCacheState] = React.useState<"idle" | "clearing" | "cleared">("idle");
  const [cacheEpoch, setCacheEpoch] = React.useState(0);
  const [isLightTheme, setIsLightTheme] = React.useState<boolean>(() => isHostLightTheme());
  const [publicMode, setPublicMode] = React.useState<boolean>(() => {
    const saved = artPref.get("public-mode", "");
    if (saved === "1") return true;
    if (saved === "0") return false;
    return artPref.get("trace-redact", "0") === "1";
  });

  const onTogglePublicMode = React.useCallback(() => {
    setPublicMode((cur) => {
      const next = !cur;
      artPref.set("public-mode", next ? "1" : "0");
      artPref.set("trace-redact", next ? "1" : "0");
      return next;
    });
  }, []);

  const root = React.useRef<HTMLDivElement>(null);
  const observerMenuRef = React.useRef<HTMLDivElement>(null);
  const cacheTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const observerState = useObserverState();
  const firehose = observerState.firehose;
  const webgpuState = useWebGpuSupport();
  const availableVizzes = React.useMemo(() => getSupportedVizzes(webgpuState), [webgpuState]);

  // Track mounted surface so closing Buzz Vizz auto-suspends observation after idle grace.
  React.useEffect(() => mountObserverSurface(), []);

  // Ensure observation is active when mounting directly into a visualization (e.g. expanded from side panel).
  React.useEffect(() => {
    if (initialVizId) startObserving();
  }, [initialVizId]);

  // Clean up cache-cleared toast timer on unmount.
  React.useEffect(() => {
    return () => {
      if (cacheTimerRef.current !== null) clearTimeout(cacheTimerRef.current);
    };
  }, []);

  // Deep-link via "Trace in Buzz Vizz" activates observation and jumps straight to Trace.
  const prevFocusRef = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    if (focusEventId && focusEventId !== prevFocusRef.current) {
      prevFocusRef.current = focusEventId;
      startObserving();
      setActiveVizId((cur) => {
        if (cur !== "trace") setControls(null);
        return "trace";
      });
    }
  }, [focusEventId]);

  // Close the Observer popover menu on outside click or Escape.
  React.useEffect(() => {
    if (!observerMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (observerMenuRef.current && !observerMenuRef.current.contains(e.target as Node)) {
        setObserverMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setObserverMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [observerMenuOpen]);

  // Sync with Buzz host light/dark theme (falling back to OS prefers-color-scheme) and cross-dissolve switches.
  React.useEffect(() => {
    const el = root.current;
    setIsLightTheme(isHostLightTheme(el));
    let timer = 0;
    const stop = subscribeHostTheme((nextLight) => {
      setIsLightTheme(nextLight);
      root.current?.classList.add("theme-fading");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => root.current?.classList.remove("theme-fading"), 1300);
    }, el);
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, []);

  const rawActiveViz = getVizById(activeVizId);
  const activeViz = rawActiveViz && isVizSupported(rawActiveViz, webgpuState) ? rawActiveViz : undefined;

  const openViz = (id: VizId) => {
    startObserving();
    if (id !== activeVizId) {
      setControls(null);
      setActiveVizId(id);
    }
  };

  const goHome = () => {
    setObserverMenuOpen(false);
    setControls(null);
    setActiveVizId(null);
  };

  const onStartObserving = () => {
    setBannerDismissed(false);
    startObserving();
  };

  const onPauseObserving = () => {
    setObserverMenuOpen(false);
    pauseObserving();
  };

  const onPairDirectStream = () => {
    setObserverMenuOpen(false);
    setBannerDismissed(false);
    void relayObserver.pairDirectStream();
  };

  const onUnpairDirectStream = () => {
    setObserverMenuOpen(false);
    void relayObserver.unpairDirectStream();
  };

  const onClearCache = () => {
    setObserverMenuOpen(false);
    if (cacheTimerRef.current !== null) {
      clearTimeout(cacheTimerRef.current);
      cacheTimerRef.current = null;
    }
    setCacheState("clearing");
    void clearAllCaches().finally(() => {
      setCacheEpoch((n) => n + 1);
      setCacheState("cleared");
      cacheTimerRef.current = setTimeout(() => {
        cacheTimerRef.current = null;
        setCacheState("idle");
      }, 2400);
    });
  };

  const handleOpenFullPage = onOpenFullPage
    ? () => {
        setObserverMenuOpen(false);
        onOpenFullPage({
          activeVizId,
          channelId,
          channelName,
          focusEventId,
        });
      }
    : undefined;

  const handleCloseFullPage = onCloseFullPage
    ? () => {
        setObserverMenuOpen(false);
        onCloseFullPage();
      }
    : undefined;

  const isBusy =
    observerState.active &&
    (firehose.status === "starting" ||
      firehose.status === "connecting" ||
      firehose.status === "authenticating" ||
      firehose.status === "pairing");

  const canPair =
    observerState.active &&
    (firehose.status === "unpaired" ||
      firehose.status === "offline" ||
      firehose.status === "error");

  const showBanner =
    Boolean(activeViz) &&
    observerState.active &&
    !bannerDismissed &&
    (firehose.status === "unpaired" ||
      firehose.status === "pairing" ||
      firehose.status === "error" ||
      firehose.status === "unavailable");

  const pillTone = !observerState.active
    ? "idle"
    : firehose.status === "live"
      ? "live"
      : isBusy
        ? "busy"
        : "fallback";

  const pillLabel = !observerState.active
    ? "Standby"
    : firehose.status === "live"
      ? `Observing${firehose.channels > 0 ? ` · ${firehose.channels.toLocaleString()} ch` : ""}`
      : firehose.status === "pairing"
        ? "Approve in Buzz…"
        : isBusy
          ? "Connecting…"
          : "Buzz reader";

  const onShellPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      target.closest("input, textarea, select, button, a, [contenteditable=''], [contenteditable='true'], [tabindex]")
    ) {
      return;
    }
    root.current?.focus({ preventScroll: true });
  };

  return (
    <div
      className={`buzz-vizz bv-shell${compact ? " bv-compact" : ""}`}
      data-bv-theme={isLightTheme ? "light" : "dark"}
      tabIndex={-1}
      onPointerDown={onShellPointerDown}
      ref={root}
    >
      {activeViz && (
        <header className="bv-chrome">
          <div className="bv-bar">
            <div className="bv-nav-group">
              <button
                type="button"
                className="bv-home-btn"
                onClick={goHome}
                title="Back to visualization gallery"
              >
                <span aria-hidden>←</span>
                <span>Gallery</span>
              </button>
              <span className="bv-bar-sep" aria-hidden />
              <nav className="bv-nav" aria-label="Switch visualization">
                {availableVizzes.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`bv-tab${item.id === activeViz.id ? " on" : ""}`}
                    aria-current={item.id === activeViz.id ? "page" : undefined}
                    onClick={() => openViz(item.id)}
                  >
                    {item.title}
                  </button>
                ))}
              </nav>
            </div>
            <div className="bv-bar-right">
              {cacheState === "cleared" && (
                <span className="bv-cache-toast" role="status">
                  Cache cleared
                </span>
              )}
              <div className="bv-obs-wrap" ref={observerMenuRef}>
                {!observerState.active ? (
                  <button
                    type="button"
                    className="bv-fh-pill cta"
                    onClick={onStartObserving}
                    title="Start observing the relay"
                  >
                    <span className="bv-fh-dot" aria-hidden />
                    Start observing
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className={`bv-fh-pill ${pillTone}`}
                      aria-expanded={observerMenuOpen}
                      aria-haspopup="menu"
                      title="Relay observation and cache controls"
                      onClick={() => setObserverMenuOpen((v) => !v)}
                    >
                      <span className="bv-fh-dot" aria-hidden />
                      <span>{pillLabel}</span>
                      {publicMode && <span className="bv-fh-pub">Public</span>}
                      <span className="bv-fh-caret" aria-hidden>
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                          <path
                            d="M2.25 3.75L5 6.5L7.75 3.75"
                            stroke="currentColor"
                            strokeWidth="1.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </span>
                    </button>
                    {observerMenuOpen && (
                      <div className="bv-obs-menu" role="menu" aria-label="Relay observation controls">
                        <div className="bv-obs-meta">
                          {firehose.status === "live"
                            ? `Direct relay stream${firehose.channels > 0 ? ` · ${firehose.channels.toLocaleString()} ch` : ""}`
                            : isBusy
                              ? "Connecting to direct stream"
                              : "Buzz HTTP session reader"}
                        </div>
                        <button
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={publicMode}
                          className={`bv-obs-item bv-obs-toggle${publicMode ? " on" : ""}`}
                          onClick={onTogglePublicMode}
                        >
                          <span className="bv-obs-toggle-text">
                            <span className="bv-obs-toggle-title">Public data</span>
                            <span className="bv-obs-toggle-sub">
                              {publicMode
                                ? "Hiding names & message content"
                                : "Showing channel & actor names"}
                            </span>
                          </span>
                          <span className={`bv-obs-switch${publicMode ? " on" : ""}`} aria-hidden="true">
                            <span className="bv-obs-switch-thumb" />
                          </span>
                        </button>
                        <div className="bv-obs-sep" role="separator" />
                        {canPair && (
                          <button
                            type="button"
                            role="menuitem"
                            className="bv-obs-item"
                            onClick={onPairDirectStream}
                          >
                            Connect direct stream
                          </button>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          className="bv-obs-item"
                          onClick={onClearCache}
                        >
                          Clear all caches
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="bv-obs-item"
                          onClick={onPauseObserving}
                        >
                          Pause observing
                        </button>
                        {firehose.status === "live" && (
                          <button
                            type="button"
                            role="menuitem"
                            className="bv-obs-item danger"
                            onClick={onUnpairDirectStream}
                          >
                            Disconnect direct stream
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
              {handleOpenFullPage && (
                <button
                  type="button"
                  className="bv-view-btn"
                  onClick={handleOpenFullPage}
                  aria-label="Open full page view"
                  title="Open full page view"
                >
                  <ExpandIcon />
                  <span>Full page</span>
                </button>
              )}
              {handleCloseFullPage && (
                <button
                  type="button"
                  className="bv-view-btn bv-close-btn"
                  onClick={handleCloseFullPage}
                  aria-label="Close full page view"
                  title="Close full page view"
                >
                  <CloseIcon />
                  <span>Close</span>
                </button>
              )}
            </div>
          </div>
          {controls && (
            <div className="bv-subbar" role="toolbar" aria-label={`${activeViz.title} controls`}>
              {controls}
            </div>
          )}
        </header>
      )}

      {showBanner && (
        <div className={`bv-banner ${firehose.status}`} role="status">
          <div className="bv-banner-copy">
            {firehose.status === "unpaired" && (
              <>
                <strong>Using Buzz HTTP reader</strong> — Pair once to observe the relay directly across all entitled
                channels at full WebSocket speed.
              </>
            )}
            {firehose.status === "pairing" && (
              <>
                <strong>Waiting for Buzz approval…</strong> — Approve the read-only pairing prompt in Buzz to begin
                direct relay observation.
              </>
            )}
            {firehose.status === "error" && (
              <>
                <strong>Direct stream paused</strong> — {firehose.error || "Could not reach the relay WebSocket."}{" "}
                Falling back to Buzz&apos;s HTTP reader.
              </>
            )}
            {firehose.status === "unavailable" && (
              <>
                <strong>Direct stream permission needed</strong> — Open{" "}
                <strong>Settings → Plugins → Buzz Vizz → Update</strong> to enable the local relay observer process.
              </>
            )}
          </div>
          <div className="bv-banner-actions">
            {(firehose.status === "unpaired" || firehose.status === "error") && (
              <button type="button" className="bv-banner-btn" onClick={onPairDirectStream}>
                Connect direct stream
              </button>
            )}
            <button
              type="button"
              className="bv-banner-dismiss"
              aria-label="Dismiss notice"
              onClick={() => setBannerDismissed(true)}
            >
              ×
            </button>
          </div>
        </div>
      )}

      <div className="bv-stage">
        {!activeViz ? (
          <GalleryHome
            observerState={observerState}
            compact={compact}
            cacheState={cacheState}
            vizzes={availableVizzes}
            onOpenViz={openViz}
            onStartObserving={onStartObserving}
            onPauseObserving={onPauseObserving}
            onPairDirectStream={onPairDirectStream}
            onUnpairDirectStream={onUnpairDirectStream}
            onClearCache={onClearCache}
            onOpenFullPage={handleOpenFullPage}
            onCloseFullPage={handleCloseFullPage}
          />
        ) : (
          <div className="art-present" key={`${activeViz.id}:${cacheEpoch}`}>
            <activeViz.Component
              observer={relayObserver}
              compact={compact}
              publicMode={publicMode}
              channelId={channelId}
              channelName={channelName}
              focusEventId={focusEventId}
              onControls={setControls}
            />
            {activeViz.showLogo && <BuzzLogo />}
          </div>
        )}
      </div>
    </div>
  );
}
