// True element visibility observer for Buzz's keepMounted PanelDock and background tabs.
// Combines document.hidden with IntersectionObserver (detects display:none / hidden / offscreen
// in real browsers) and ResizeObserver (detects 0x0 collapsed bounds without polling in rAF).

export function observeElementVisibility(
  el: Element | null,
  onChange: (visible: boolean) => void,
): () => void {
  let docVisible = typeof document === "undefined" ? true : !document.hidden;
  let ioVisible = true;
  let sizeVisible = true;
  let last = docVisible;

  const emit = () => {
    const next = docVisible && ioVisible && sizeVisible;
    if (next !== last) {
      last = next;
      onChange(next);
    }
  };

  const onVis = () => {
    docVisible = !document.hidden;
    emit();
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVis);
  }

  let io: IntersectionObserver | null = null;
  if (el && typeof IntersectionObserver !== "undefined") {
    try {
      io = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          if (!entry) return;
          const r = entry.boundingClientRect;
          ioVisible = entry.isIntersecting && r.width > 0 && r.height > 0;
          emit();
        },
        { threshold: 0 },
      );
      io.observe(el);
    } catch {
      io = null;
    }
  }

  let ro: ResizeObserver | null = null;
  if (el && typeof ResizeObserver !== "undefined") {
    try {
      ro = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        const { width, height } = entry.contentRect;
        if (width === 0 && height === 0) {
          // Only mark hidden on 0x0 when IntersectionObserver is present (real browser layout engine);
          // jsdom lacks layout and fires 0x0 even for visible elements.
          if (io !== null) {
            sizeVisible = false;
            emit();
          }
        } else {
          sizeVisible = true;
          emit();
        }
      });
      ro.observe(el);
    } catch {
      ro = null;
    }
  }

  return () => {
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVis);
    }
    io?.disconnect();
    ro?.disconnect();
  };
}
