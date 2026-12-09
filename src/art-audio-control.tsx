// Unified bottom-right stage mute / unmute control and scoped `M` keyboard shortcut
// shared across every Buzz Vizz visualization that produces audio.
import type { RefObject } from "react";
import { React } from "./react";
import type { AudioControlEngine } from "./art-audio";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";

export type StageMuteControlProps = {
  audio: AudioControlEngine | null;
  /** Element used to scope the M keyboard shortcut to this plugin instance. */
  scopeRef: RefObject<HTMLElement | null>;
  /** Optional explicit tone override when a stage manages its own light/dark class. */
  tone?: "dark" | "light";
  /** Allow toggling with M when the visualization is active (defaults to true). */
  hotkeyEnabled?: boolean;
};

export function StageMuteControl({
  audio,
  scopeRef,
  tone,
  hotkeyEnabled = true,
}: StageMuteControlProps) {
  const [soundOn, setSoundOn] = React.useState<boolean>(() => Boolean(audio?.audible));

  React.useEffect(() => {
    if (!audio) {
      setSoundOn(false);
      return;
    }
    const sync = () => setSoundOn(audio.audible);
    const unsub = audio.subscribe(sync);
    sync();
    return unsub;
  }, [audio]);

  React.useEffect(() => {
    if (!audio?.supported || !hotkeyEnabled) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key !== "m" && ev.key !== "M") return;
      if (!isEventInPluginScope(ev, scopeRef.current)) return;
      if (isEditableTarget(ev.target)) return;
      ev.preventDefault();
      audio.toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [audio, scopeRef, hotkeyEnabled]);

  if (!audio?.supported) return null;

  return (
    <div className={`bv-stage-mute${tone ? ` is-${tone}` : ""}`}>
      <button
        type="button"
        className={`bv-stage-mute-btn${soundOn ? " is-on" : ""}`}
        onClick={() => audio.toggle()}
        aria-pressed={!soundOn}
        aria-label={soundOn ? "Mute sound" : "Unmute sound"}
        title={soundOn ? "Mute sound (M)" : "Unmute sound (M)"}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3.5 7.75H6.8L10.75 4.25V15.75L6.8 12.25H3.5V7.75Z" />
          {soundOn ? (
            <>
              <path d="M13.5 7.3C14.55 8.15 15.15 9.05 15.15 10C15.15 10.95 14.55 11.85 13.5 12.7" />
              <path d="M15.7 5.2C17.25 6.45 18.1 8.1 18.1 10C18.1 11.9 17.25 13.55 15.7 14.8" />
            </>
          ) : (
            <>
              <path d="M13.75 7.75L18 12.25" />
              <path d="M18 7.75L13.75 12.25" />
            </>
          )}
        </svg>
      </button>
    </div>
  );
}
