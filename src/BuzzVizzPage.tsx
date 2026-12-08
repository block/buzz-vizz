// Buzz Vizz: demand-driven relay observation platform & visualization gallery.
import type { ReactNode } from "react";
import { React } from "./react";
import { artPref } from "./art-audio";
import { BuzzLogo } from "./art-logo";
import {
  formatFileSize,
  formatRecordDuration,
  isRecordingSupported,
  revealSavedClip,
  revokeClipUrl,
  saveRecordedClip,
  ViewVideoRecorder,
  type RecordedClip,
} from "./art-recorder";
import { GalleryHome, getSupportedVizzes, getVizById, isVizSupported, ObserverMenu, type VizId } from "./gallery";
import { isHostLightTheme, subscribeHostTheme } from "./host-theme";
import { observeElementVisibility } from "./visibility";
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
  title?: string;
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
  title = "Buzz Vizz",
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
  const [cacheState, setCacheState] = React.useState<"idle" | "clearing" | "cleared">("idle");
  const [cacheEpoch, setCacheEpoch] = React.useState(0);
  const [isLightTheme, setIsLightTheme] = React.useState<boolean>(() => isHostLightTheme());
  const [publicMode, setPublicMode] = React.useState<boolean>(() => {
    const saved = artPref.get("public-mode", "");
    if (saved === "1") return true;
    if (saved === "0") return false;
    return artPref.get("trace-redact", "0") === "1" || artPref.get("pulse-redact", "0") === "1";
  });

  const onTogglePublicMode = React.useCallback(() => {
    setPublicMode((cur) => {
      const next = !cur;
      const v = next ? "1" : "0";
      artPref.set("public-mode", v);
      artPref.set("trace-redact", v);
      artPref.set("pulse-redact", v);
      return next;
    });
  }, []);

  const root = React.useRef<HTMLDivElement>(null);
  const stageRef = React.useRef<HTMLDivElement>(null);
  const userPausedRef = React.useRef(false);
  const cacheTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const recorderRef = React.useRef<ViewVideoRecorder | null>(null);
  const recordedClipRef = React.useRef<RecordedClip | null>(null);

  const [recordState, setRecordState] = React.useState<"idle" | "recording" | "saving">("idle");
  const [recordMs, setRecordMs] = React.useState(0);
  const [recordedClip, setRecordedClip] = React.useState<RecordedClip | null>(null);
  const [recordError, setRecordError] = React.useState<string | null>(null);
  const [clipSaveState, setClipSaveState] = React.useState<"idle" | "saving" | "saved">("idle");
  const [clipSaveStage, setClipSaveStage] = React.useState<"preparing" | "writing" | null>(null);
  const [clipSaveProgress, setClipSaveProgress] = React.useState<number>(0);
  const [revealingFinder, setRevealingFinder] = React.useState<boolean>(false);
  const [savedClipInfo, setSavedClipInfo] = React.useState<{ path?: string; dir?: string; name: string } | null>(null);
  const [clipSaveError, setClipSaveError] = React.useState<string | null>(null);
  const canRecord = isRecordingSupported();

  const observerState = useObserverState();
  const firehose = observerState.firehose;
  const webgpuState = useWebGpuSupport();
  const availableVizzes = React.useMemo(() => getSupportedVizzes(webgpuState), [webgpuState]);

  // Visibility-aware surface tracking & auto-observation:
  // - Starts observing automatically as soon as Buzz Vizz is visible (zero manual "Start observing" click).
  // - Keeps pre-mounted hidden keepMounted side panels idle until opened.
  // - Releases the surface when hidden or unmounted so idle auto-suspend cleans up after 60s.
  React.useEffect(() => {
    const el = root.current;
    let releaseSurface: (() => void) | null = null;
    const setVisible = (visible: boolean) => {
      if (visible) {
        if (!releaseSurface) {
          releaseSurface = mountObserverSurface();
        }
        if (!userPausedRef.current) {
          startObserving();
        }
      } else if (releaseSurface) {
        const rel = releaseSurface;
        releaseSurface = null;
        rel();
      }
    };
    const hasLayoutEngine = typeof IntersectionObserver !== "undefined";
    const rect = el?.getBoundingClientRect();
    const initiallyHidden =
      typeof document !== "undefined" &&
      (document.hidden || (hasLayoutEngine && rect != null && rect.width === 0 && rect.height === 0));
    if (!initiallyHidden) {
      setVisible(true);
    }
    const stopVis = observeElementVisibility(el, setVisible);
    return () => {
      stopVis();
      if (releaseSurface) {
        releaseSurface();
        releaseSurface = null;
      }
    };
  }, []);

  // Ensure observation is active when mounting directly into a visualization (e.g. expanded from side panel).
  React.useEffect(() => {
    if (initialVizId) {
      userPausedRef.current = false;
      startObserving();
    }
  }, [initialVizId]);

  // Clean up cache-cleared toast timer, active recorder, and blob URLs on unmount.
  React.useEffect(() => {
    return () => {
      if (cacheTimerRef.current !== null) clearTimeout(cacheTimerRef.current);
      recorderRef.current?.abort();
      recorderRef.current = null;
      revokeClipUrl(recordedClipRef.current);
      recordedClipRef.current = null;
    };
  }, []);

  // Deep-link via "Trace in Buzz Vizz" activates observation and jumps straight to Trace.
  const prevFocusRef = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    if (focusEventId && focusEventId !== prevFocusRef.current) {
      prevFocusRef.current = focusEventId;
      userPausedRef.current = false;
      startObserving();
      setActiveVizId((cur) => {
        if (cur !== "trace") setControls(null);
        return "trace";
      });
    }
  }, [focusEventId]);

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

  const dismissRecordedClip = React.useCallback(() => {
    revokeClipUrl(recordedClipRef.current);
    recordedClipRef.current = null;
    setRecordedClip(null);
    setRecordError(null);
    setClipSaveState("idle");
    setClipSaveStage(null);
    setClipSaveProgress(0);
    setRevealingFinder(false);
    setSavedClipInfo(null);
    setClipSaveError(null);
  }, []);

  const handleClipReady = React.useCallback((clip: RecordedClip) => {
    recorderRef.current = null;
    revokeClipUrl(recordedClipRef.current);
    recordedClipRef.current = clip;
    setRecordState("idle");
    setRecordMs(0);
    setRecordError(null);
    setClipSaveState("idle");
    setClipSaveStage(null);
    setClipSaveProgress(0);
    setRevealingFinder(false);
    setSavedClipInfo(null);
    setClipSaveError(null);
    setRecordedClip(clip);
  }, []);

  const onSaveRecordedClip = React.useCallback((clip: RecordedClip) => {
    setClipSaveState("saving");
    setClipSaveStage("preparing");
    setClipSaveProgress(0);
    setClipSaveError(null);
    void saveRecordedClip(clip, (stage, progress) => {
      if (recordedClipRef.current !== clip) return;
      setClipSaveStage(stage);
      if (typeof progress === "number" && Number.isFinite(progress)) {
        setClipSaveProgress(Math.max(0, Math.min(1, progress)));
      }
    })
      .then((outcome) => {
        if (recordedClipRef.current !== clip) return;
        setClipSaveStage(null);
        setClipSaveProgress(0);
        if (outcome.status === "saved") {
          setClipSaveState("saved");
          setSavedClipInfo({ path: outcome.path, dir: outcome.dir, name: outcome.name });
        } else {
          setClipSaveState(savedClipInfo ? "saved" : "idle");
        }
      })
      .catch((err) => {
        if (recordedClipRef.current !== clip) return;
        setClipSaveStage(null);
        setClipSaveProgress(0);
        setClipSaveState(savedClipInfo ? "saved" : "idle");
        setClipSaveError(err instanceof Error ? err.message : "Could not save recording.");
      });
  }, [savedClipInfo]);

  const onRevealSavedClip = React.useCallback((filePath: string) => {
    setClipSaveError(null);
    setRevealingFinder(true);
    void revealSavedClip(filePath)
      .catch((err) => {
        setClipSaveError(err instanceof Error ? err.message : "Could not open Finder.");
      })
      .finally(() => {
        setRevealingFinder(false);
      });
  }, []);

  const stopActiveRecording = React.useCallback(() => {
    const rec = recorderRef.current;
    if (!rec) return;
    setRecordState("saving");
    void rec
      .stop()
      .then((clip) => handleClipReady(clip))
      .catch((err) => {
        recorderRef.current = null;
        setRecordState("idle");
        setRecordMs(0);
        setRecordError(err instanceof Error ? err.message : "Could not save recording.");
      });
  }, [handleClipReady]);

  const onToggleRecord = React.useCallback(() => {
    if (recordState === "recording") {
      stopActiveRecording();
      return;
    }
    if (recordState === "saving" || !activeViz || !stageRef.current) return;
    dismissRecordedClip();
    try {
      const rec = new ViewVideoRecorder();
      recorderRef.current = rec;
      setRecordMs(0);
      setRecordState("recording");
      rec.start({
        vizId: activeViz.id,
        title: activeViz.title,
        stageEl: stageRef.current,
        isLight: isLightTheme,
        onTick: (ms) => setRecordMs(ms),
        onAutoStop: (clip) => handleClipReady(clip),
        onError: (msg) => {
          recorderRef.current = null;
          setRecordState("idle");
          setRecordMs(0);
          setRecordError(msg);
        },
      });
    } catch (err) {
      recorderRef.current = null;
      setRecordState("idle");
      setRecordError(err instanceof Error ? err.message : "Could not start video recording.");
    }
  }, [recordState, activeViz, isLightTheme, stopActiveRecording, dismissRecordedClip, handleClipReady]);

  const openViz = (id: VizId) => {
    userPausedRef.current = false;
    startObserving();
    if (id !== activeVizId) {
      if (recorderRef.current) stopActiveRecording();
      setControls(null);
      setActiveVizId(id);
    }
  };

  const goHome = () => {
    if (recorderRef.current) stopActiveRecording();
    setControls(null);
    setActiveVizId(null);
  };

  const onStartObserving = () => {
    userPausedRef.current = false;
    setBannerDismissed(false);
    startObserving();
  };

  const onPauseObserving = () => {
    userPausedRef.current = true;
    pauseObserving();
  };

  const onPairDirectStream = () => {
    userPausedRef.current = false;
    setBannerDismissed(false);
    void relayObserver.pairDirectStream();
  };

  const onUnpairDirectStream = () => {
    void relayObserver.unpairDirectStream();
  };

  const onClearCache = () => {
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
        onCloseFullPage();
      }
    : undefined;

  const showBanner =
    Boolean(activeViz) &&
    observerState.active &&
    !bannerDismissed &&
    (firehose.status === "unpaired" ||
      firehose.status === "pairing" ||
      firehose.status === "error" ||
      firehose.status === "unavailable");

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
              {canRecord && (
                <div className="bv-rec-wrap">
                  <button
                    type="button"
                    className={`bv-rec-btn${recordState === "recording" ? " is-recording" : ""}${recordState === "saving" ? " is-saving" : ""}`}
                    onClick={onToggleRecord}
                    disabled={recordState === "saving"}
                    aria-pressed={recordState === "recording"}
                    aria-label={
                      recordState === "recording"
                        ? "Stop recording"
                        : recordState === "saving"
                          ? "Saving recording"
                          : "Record video for sharing"
                    }
                    title={
                      recordState === "recording"
                        ? "Stop recording and export 16:9 HD clip"
                        : "Record a 16:9 HD clip ready for X / Twitter"
                    }
                  >
                    {recordState === "saving" ? (
                      <span className="bv-rec-spinner" aria-hidden="true" />
                    ) : (
                      <span className="bv-rec-dot" aria-hidden="true" />
                    )}
                    {recordState === "recording" ? (
                      <>
                        <span className="bv-rec-time">{formatRecordDuration(recordMs)}</span>
                        <span>Stop</span>
                      </>
                    ) : recordState === "saving" ? (
                      <span>Preparing…</span>
                    ) : (
                      <span>Record</span>
                    )}
                  </button>
                  {(recordedClip || recordError) && recordState === "idle" && (
                    <div className="bv-rec-pop" role="status" aria-live="polite">
                      {recordedClip ? (
                        <>
                          <div className="bv-rec-pop-head">
                            <span className="bv-rec-pop-title">
                              {recordedClip.formatLabel} · 16:9 HD · {formatRecordDuration(recordedClip.durationMs)} ·{" "}
                              {formatFileSize(recordedClip.sizeBytes)}
                              {recordedClip.hasAudio ? " · audio" : ""}
                            </span>
                            <button
                              type="button"
                              className="bv-rec-pop-close"
                              aria-label="Dismiss recording notice"
                              onClick={dismissRecordedClip}
                            >
                              ×
                            </button>
                          </div>
                          <div className="bv-rec-pop-sub">
                            {savedClipInfo ? (
                              <span title={savedClipInfo.path || savedClipInfo.name}>
                                Saved{savedClipInfo.dir ? ` to ${savedClipInfo.dir.split(/[\\/]/).filter(Boolean).pop() || savedClipInfo.dir}` : ""}
                                {" · "}
                                {savedClipInfo.name}
                              </span>
                            ) : (
                              <>
                                Ready to share on X / Twitter
                                {!publicMode && " · Tip: turn on Anonymous mode to hide names"}
                              </>
                            )}
                          </div>
                          {clipSaveState === "saving" && (
                            <div className="bv-rec-pop-loading" role="status" aria-live="polite">
                              <div className="bv-rec-pop-loading-row">
                                <span className="bv-rec-spinner" aria-hidden="true" />
                                <span>
                                  {clipSaveStage === "writing"
                                    ? `Saving ${recordedClip.formatLabel}… ${Math.round(clipSaveProgress * 100)}%`
                                    : "Preparing file & opening Finder…"}
                                </span>
                              </div>
                              <div
                                className={`bv-rec-progress${clipSaveStage === "writing" ? "" : " is-indeterminate"}`}
                                aria-hidden="true"
                              >
                                <span
                                  className="bv-rec-progress-bar"
                                  style={
                                    clipSaveStage === "writing"
                                      ? { width: `${Math.max(4, Math.round(clipSaveProgress * 100))}%` }
                                      : undefined
                                  }
                                />
                              </div>
                            </div>
                          )}
                          {clipSaveError && <div className="bv-rec-pop-err">{clipSaveError}</div>}
                          <div className="bv-rec-pop-actions">
                            {savedClipInfo?.path ? (
                              <>
                                <button
                                  type="button"
                                  className="bv-rec-pop-save"
                                  disabled={revealingFinder || clipSaveState === "saving"}
                                  onClick={() => onRevealSavedClip(savedClipInfo.path!)}
                                >
                                  {revealingFinder ? (
                                    <>
                                      <span className="bv-rec-spinner" aria-hidden="true" />
                                      <span>Opening Finder…</span>
                                    </>
                                  ) : (
                                    <>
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
                                        <path d="M2.25 4.25A1.25 1.25 0 0 1 3.5 3h3.1l1.3 1.5h4.6a1.25 1.25 0 0 1 1.25 1.25v6A1.25 1.25 0 0 1 12.5 13h-9a1.25 1.25 0 0 1-1.25-1.25v-7.5Z" />
                                      </svg>
                                      <span>Show in Finder</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  className="bv-rec-pop-secondary"
                                  disabled={clipSaveState === "saving"}
                                  onClick={() => onSaveRecordedClip(recordedClip)}
                                >
                                  {clipSaveState === "saving" ? (
                                    <>
                                      <span className="bv-rec-spinner" aria-hidden="true" />
                                      <span>
                                        {clipSaveStage === "writing"
                                          ? `Saving ${Math.round(clipSaveProgress * 100)}%`
                                          : "Opening…"}
                                      </span>
                                    </>
                                  ) : (
                                    <span>Save copy…</span>
                                  )}
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="bv-rec-pop-save"
                                  disabled={clipSaveState === "saving"}
                                  onClick={() => onSaveRecordedClip(recordedClip)}
                                >
                                  {clipSaveState === "saving" ? (
                                    <>
                                      <span className="bv-rec-spinner" aria-hidden="true" />
                                      <span>
                                        {clipSaveStage === "writing"
                                          ? `Saving ${Math.round(clipSaveProgress * 100)}%`
                                          : "Opening Finder…"}
                                      </span>
                                    </>
                                  ) : (
                                    <span>Save {recordedClip.formatLabel}</span>
                                  )}
                                </button>
                                <span className="bv-rec-pop-file" title={recordedClip.filename}>
                                  {recordedClip.filename}
                                </span>
                              </>
                            )}
                          </div>
                        </>
                      ) : (
                        <div className="bv-rec-pop-head">
                          <span className="bv-rec-pop-err">{recordError}</span>
                          <button
                            type="button"
                            className="bv-rec-pop-close"
                            aria-label="Dismiss recording notice"
                            onClick={dismissRecordedClip}
                          >
                            ×
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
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
                <strong>Observing your joined channels</strong> — Connect once (read-only) to observe all public
                channels and load history faster.
              </>
            )}
            {firehose.status === "pairing" && (
              <>
                <strong>Waiting for Buzz approval…</strong> — Approve the read-only pairing prompt in Buzz to start the
                full relay stream.
              </>
            )}
            {firehose.status === "error" && (
              <>
                <strong>Full relay stream paused</strong> — {firehose.error || "Could not reach the relay WebSocket."}{" "}
                Still observing your joined channels via Buzz.
              </>
            )}
            {firehose.status === "unavailable" && (
              <>
                <strong>Direct stream permission needed</strong> — Open{" "}
                <strong>Settings → Plugins → {title} → Update</strong> to enable the local relay observer process.
              </>
            )}
          </div>
          <div className="bv-banner-actions">
            {(firehose.status === "unpaired" || firehose.status === "error") && (
              <button type="button" className="bv-banner-btn" onClick={onPairDirectStream}>
                Connect full relay stream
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
            title={title}
            observerState={observerState}
            compact={compact}
            publicMode={publicMode}
            cacheState={cacheState}
            bannerDismissed={bannerDismissed}
            vizzes={availableVizzes}
            onOpenViz={openViz}
            onStartObserving={onStartObserving}
            onPauseObserving={onPauseObserving}
            onPairDirectStream={onPairDirectStream}
            onUnpairDirectStream={onUnpairDirectStream}
            onTogglePublicMode={onTogglePublicMode}
            onDismissBanner={() => setBannerDismissed(true)}
            onClearCache={onClearCache}
            onOpenFullPage={handleOpenFullPage}
            onCloseFullPage={handleCloseFullPage}
          />
        ) : (
          <div className="art-present" ref={stageRef} key={`${activeViz.id}:${cacheEpoch}`}>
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
