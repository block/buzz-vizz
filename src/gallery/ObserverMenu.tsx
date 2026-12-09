import { React } from "../react";
import type { ObserverState } from "../observer";

export type ObserverMenuProps = {
  observerState: ObserverState;
  publicMode?: boolean;
  cacheState: "idle" | "clearing" | "cleared";
  onStartObserving: () => void;
  onPauseObserving: () => void;
  onPairDirectStream: () => void;
  onUnpairDirectStream?: () => void;
  onTogglePublicMode?: () => void;
  onClearCache: () => void;
};

export function ObserverMenu({
  observerState,
  publicMode = false,
  cacheState,
  onStartObserving,
  onPauseObserving,
  onPairDirectStream,
  onUnpairDirectStream,
  onTogglePublicMode,
  onClearCache,
}: ObserverMenuProps) {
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
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const firehose = observerState.firehose;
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

  const pillTone = !observerState.active
    ? "idle"
    : firehose.status === "live"
      ? "live"
      : isBusy
        ? "busy"
        : "fallback";

  const pillLabel = !observerState.active
    ? "Paused"
    : firehose.status === "live"
      ? `Observing${firehose.channels > 0 ? ` · ${firehose.channels.toLocaleString()} ch` : ""}`
      : firehose.status === "pairing"
        ? "Approve in Buzz…"
        : isBusy
          ? "Connecting…"
          : "Buzz reader";

  const clearLabel =
    cacheState === "clearing"
      ? "Clearing caches…"
      : cacheState === "cleared"
        ? "Caches cleared"
        : "Clear all caches";

  return (
    <div className="bv-obs-wrap" ref={wrapRef}>
      {!observerState.active ? (
        <button
          type="button"
          className="bv-fh-pill cta"
          onClick={() => {
            setOpen(false);
            onStartObserving();
          }}
          title="Resume observing the relay"
        >
          <span className="bv-fh-dot" aria-hidden />
          Resume observing
        </button>
      ) : (
        <>
          <button
            type="button"
            className={`bv-fh-pill ${pillTone}`}
            aria-expanded={open}
            aria-haspopup="menu"
            title="Relay observation and cache controls"
            onClick={() => setOpen((v) => !v)}
          >
            <span className="bv-fh-dot" aria-hidden />
            <span>{pillLabel}</span>
            {publicMode && <span className="bv-fh-pub">Anon</span>}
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
          {open && (
            <div className="bv-obs-menu" role="menu" aria-label="Relay observation controls">
              <div className="bv-obs-meta">
                {firehose.status === "live"
                  ? `Direct relay stream${firehose.channels > 0 ? ` · ${firehose.channels.toLocaleString()} ch` : ""}`
                  : isBusy
                    ? "Connecting to full relay stream"
                    : "Buzz session reader (joined channels)"}
              </div>
              {onTogglePublicMode && (
                <>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={publicMode}
                    className={`bv-obs-item bv-obs-toggle${publicMode ? " on" : ""}`}
                    onClick={onTogglePublicMode}
                  >
                    <span className="bv-obs-toggle-text">
                      <span className="bv-obs-toggle-title">Anonymous mode</span>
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
                </>
              )}
              {canPair && (
                <button
                  type="button"
                  role="menuitem"
                  className="bv-obs-item"
                  onClick={() => {
                    setOpen(false);
                    onPairDirectStream();
                  }}
                >
                  Connect full relay stream
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="bv-obs-item"
                disabled={cacheState === "clearing"}
                onClick={() => {
                  setOpen(false);
                  onClearCache();
                }}
              >
                {clearLabel}
              </button>
              <button
                type="button"
                role="menuitem"
                className="bv-obs-item"
                onClick={() => {
                  setOpen(false);
                  onPauseObserving();
                }}
              >
                Pause observing
              </button>
              {firehose.status === "live" && onUnpairDirectStream && (
                <button
                  type="button"
                  role="menuitem"
                  className="bv-obs-item danger"
                  onClick={() => {
                    setOpen(false);
                    onUnpairDirectStream();
                  }}
                >
                  Disconnect direct stream
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
