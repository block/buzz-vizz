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

/** Subscribe to both Buzz host theme mutations and OS prefers-color-scheme changes. */
export function subscribeHostTheme(cb: (isLight: boolean) => void, el?: Element | null): () => void {
  let last = isHostLightTheme(el);
  const check = () => {
    const next = isHostLightTheme(el);
    if (next !== last) {
      last = next;
      cb(next);
    }
  };

  const mq =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: light)")
      : null;
  mq?.addEventListener?.("change", check);

  let mo: MutationObserver | null = null;
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
    mo = new MutationObserver(check);
    const opts: MutationObserverInit = {
      attributes: true,
      attributeFilter: ["data-theme", "data-color-scheme", "data-mode", "class", "style"],
    };
    if (document.documentElement) mo.observe(document.documentElement, opts);
    if (document.body) mo.observe(document.body, opts);
    if (el?.parentElement && el.parentElement !== document.body && el.parentElement !== document.documentElement) {
      mo.observe(el.parentElement, opts);
    }
  }

  return () => {
    mq?.removeEventListener?.("change", check);
    mo?.disconnect();
  };
}
