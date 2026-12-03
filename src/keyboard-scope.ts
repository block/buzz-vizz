// Shared keyboard shortcut scoping helpers so Buzz Vizz never captures keystrokes
// meant for Buzz's composer or main window when open in the side panel or background.

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  ) {
    return true;
  }
  if (typeof target.closest === "function") {
    if (target.closest('[contenteditable=""], [contenteditable="true"], [role="textbox"]')) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true only when the keyboard event originated inside or while focus is within
 * the given plugin container (or its enclosing `.buzz-vizz` shell).
 */
export function isEventInPluginScope(e: KeyboardEvent, container: HTMLElement | null): boolean {
  if (!container) return false;
  const scope = container.closest?.(".buzz-vizz") ?? container;
  const target = e.target;
  if (target instanceof Node && scope.contains(target)) return true;
  const active = typeof document !== "undefined" ? document.activeElement : null;
  if (active instanceof Node && scope.contains(active)) return true;
  return false;
}
