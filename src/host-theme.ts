// Host-aware light/dark theme detection for Buzz Vizz.
// Prefers Buzz's active app theme (DOM attributes/classes/color-scheme/surface luminance)
// over OS prefers-color-scheme so the plugin matches Buzz when OS and app themes differ.

function parseExplicitTheme(el: Element | null | undefined): boolean | null {
  if (!el) return null;
  const attr = (
    el.getAttribute("data-theme") ||
    el.getAttribute("data-color-scheme") ||
    el.getAttribute("data-mode") ||
    ""
  )
    .trim()
    .toLowerCase();
  if (attr === "light") return true;
  if (attr === "dark") return false;

  const cls = el.classList;
  if (cls) {
    if (cls.contains("theme-light") || cls.contains("light-theme") || cls.contains("light")) return true;
    if (cls.contains("theme-dark") || cls.contains("dark-theme") || cls.contains("dark")) return false;
  }
  return null;
}

function parseColorLuminance(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s || s === "transparent" || s === "none" || s === "inherit" || s === "initial") return null;

  const rgb = s.match(
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/,
  );
  if (rgb) {
    const r = Number(rgb[1]);
    const g = Number(rgb[2]);
    const b = Number(rgb[3]);
    const aRaw = rgb[4];
    const alpha =
      aRaw === undefined ? 1 : aRaw.endsWith("%") ? Number(aRaw.slice(0, -1)) / 100 : Number(aRaw);
    if (!Number.isFinite(alpha) || alpha < 0.1) return null;
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (hex) {
    const h = hex[1];
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 1;
    if (h.length === 3) {
      r = parseInt(h[0] + h[0], 16);
      g = parseInt(h[1] + h[1], 16);
      b = parseInt(h[2] + h[2], 16);
    } else {
      r = parseInt(h.slice(0, 2), 16);
      g = parseInt(h.slice(2, 4), 16);
      b = parseInt(h.slice(4, 6), 16);
      if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
    }
    if (a < 0.1) return null;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  return null;
}

function readComputedHostTheme(el: Element | null | undefined): boolean | null {
  if (!el || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return null;
  try {
    const cs = window.getComputedStyle(el);
    const scheme = (cs.colorScheme || "").trim().toLowerCase();
    if (scheme === "light") return true;
    if (scheme === "dark") return false;

    for (const token of ["--surface-panel", "--surface-canvas", "--surface-base"]) {
      const lum = parseColorLuminance(cs.getPropertyValue(token));
      if (lum !== null) return lum > 0.5;
    }
    const bgLum = parseColorLuminance(cs.backgroundColor);
    if (bgLum !== null) return bgLum > 0.5;
  } catch {
    // Ignore computed style errors in headless/stub environments.
  }
  return null;
}

/** Detect whether Buzz's host UI is currently rendered in light theme. */
export function isHostLightTheme(el?: Element | null): boolean {
  if (typeof document !== "undefined") {
    // 1. Check explicit theme markers on ancestors / document root / body.
    const candidates: Array<Element | null | undefined> = [];
    if (el) {
      let cur: Element | null = el.parentElement;
      for (let i = 0; i < 6 && cur; i++) {
        candidates.push(cur);
        cur = cur.parentElement;
      }
    }
    candidates.push(document.documentElement, document.body);

    for (const node of candidates) {
      const explicit = parseExplicitTheme(node);
      if (explicit !== null) return explicit;
    }

    // 2. Check Buzz host CSS color-scheme / design-system surface tokens / background color.
    for (const node of [el?.parentElement, document.documentElement, document.body]) {
      const computed = readComputedHostTheme(node);
      if (computed !== null) return computed;
    }
  }

  // 3. Fall back to OS prefers-color-scheme.
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return Boolean(window.matchMedia("(prefers-color-scheme: light)")?.matches);
  }
  return false;
}

/** Read only inline theme-relevant style properties (zero style recalc / zero layout flush). */
function readInlineThemeStyleSignature(el: Element | null | undefined): string {
  const style = (el as HTMLElement | null | undefined)?.style;
  if (!style) return "";
  return [
    style.colorScheme || "",
    style.backgroundColor || "",
    style.getPropertyValue("--surface-panel") || "",
    style.getPropertyValue("--surface-canvas") || "",
    style.getPropertyValue("--surface-base") || "",
  ].join("|");
}

type ThemeSubscriber = {
  el: Element | null | undefined;
  last: boolean;
  cb: (isLight: boolean) => void;
};

const THEME_ATTRS = ["data-theme", "data-color-scheme", "data-mode", "class"];
const ROOT_THEME_ATTRS = ["data-theme", "data-color-scheme", "data-mode", "class", "style"];

const subscribers = new Set<ThemeSubscriber>();
let sharedDocObserver: MutationObserver | null = null;
let sharedMq: MediaQueryList | null = null;
let lastRootInlineSig = "";
const parentObservers = new Map<Element, { count: number; mo: MutationObserver }>();

function notifyAllSubscribers() {
  for (const sub of [...subscribers]) {
    if (!subscribers.has(sub)) continue;
    const next = isHostLightTheme(sub.el);
    if (next !== sub.last) {
      sub.last = next;
      try {
        sub.cb(next);
      } catch {
        // isolate subscriber errors
      }
    }
  }
}

function handleDocMutations(records: MutationRecord[]) {
  let relevant = false;
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec.attributeName === "style") {
      // Ignore layout/drag inline style mutations (width, cursor, --panel-width, etc.)
      // with zero getComputedStyle() or layout flushes.
      if (rec.target === document.documentElement) {
        const nextSig = readInlineThemeStyleSignature(document.documentElement);
        if (nextSig !== lastRootInlineSig) {
          lastRootInlineSig = nextSig;
          relevant = true;
        }
      }
      continue;
    }
    relevant = true;
  }
  if (relevant) notifyAllSubscribers();
}

function ensureSharedListeners() {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function" && !sharedMq) {
    sharedMq = window.matchMedia("(prefers-color-scheme: light)");
    sharedMq?.addEventListener?.("change", notifyAllSubscribers);
  }
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined" && !sharedDocObserver) {
    lastRootInlineSig = readInlineThemeStyleSignature(document.documentElement);
    sharedDocObserver = new MutationObserver(handleDocMutations);
    if (document.documentElement) {
      sharedDocObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ROOT_THEME_ATTRS,
      });
    }
    if (document.body) {
      // Never watch "style" on body (panel drags mutate cursor / user-select every drag).
      sharedDocObserver.observe(document.body, {
        attributes: true,
        attributeFilter: THEME_ATTRS,
      });
    }
  }
}

function teardownSharedListenersIfEmpty() {
  if (subscribers.size > 0) return;
  sharedMq?.removeEventListener?.("change", notifyAllSubscribers);
  sharedMq = null;
  sharedDocObserver?.disconnect();
  sharedDocObserver = null;
}

function attachParentObserver(parent: Element | null | undefined): (() => void) | null {
  if (
    !parent ||
    typeof MutationObserver === "undefined" ||
    typeof document === "undefined" ||
    parent === document.body ||
    parent === document.documentElement
  ) {
    return null;
  }
  const existing = parentObservers.get(parent);
  if (existing) {
    existing.count++;
  } else {
    // Never watch "style" on el.parentElement: side-panel divider drags mutate width/flex-basis
    // inline styles on every pointermove pixel.
    const mo = new MutationObserver(() => notifyAllSubscribers());
    mo.observe(parent, { attributes: true, attributeFilter: THEME_ATTRS });
    parentObservers.set(parent, { count: 1, mo });
  }
  return () => {
    const entry = parentObservers.get(parent);
    if (!entry) return;
    entry.count--;
    if (entry.count <= 0) {
      entry.mo.disconnect();
      parentObservers.delete(parent);
    }
  };
}

/** Subscribe to both Buzz host theme mutations and OS prefers-color-scheme changes. */
export function subscribeHostTheme(cb: (isLight: boolean) => void, el?: Element | null): () => void {
  const sub: ThemeSubscriber = {
    el,
    last: isHostLightTheme(el),
    cb,
  };
  subscribers.add(sub);
  ensureSharedListeners();
  const detachParent = attachParentObserver(el?.parentElement);

  return () => {
    subscribers.delete(sub);
    detachParent?.();
    teardownSharedListenersIfEmpty();
  };
}
