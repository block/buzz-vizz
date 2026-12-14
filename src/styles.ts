// Scoped stylesheet for Buzz Vizz, mounted via ctx.effect and removed on plugin unload.
const CSS = `
/* Scoped theme tokens and controls for Buzz Vizz (never modifies Buzz global styles). */
.buzz-vizz {
  --bg: #101012;
  --bg-raised: #18191b;
  --bg-hover: #222326;
  --bg-active: #2a2c30;
  --border: #2e3034;
  --text: #dcdde0;
  --muted: #85888f;
  --accent: #8299b0;
  --ok: #3fb950;
  --warn: #d29922;
  --bad: #f85149;
  --agent: #bc8cff;
  --human: #9aaab8;
  --mono: ui-monospace, "SF Mono", Menlo, monospace;
  --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  height: 100%;
  width: 100%;
  min-height: 0;
  background: var(--bg);
  color: var(--text);
  font: 13px/1.4 var(--sans);
  -webkit-font-smoothing: antialiased;
  box-sizing: border-box;
  outline: none;
  container-type: inline-size;
  container-name: bv-shell;
}
.buzz-vizz *, .buzz-vizz *::before, .buzz-vizz *::after { box-sizing: border-box; }
.buzz-vizz[data-bv-theme="light"] {
  --bg: #ffffff;
  --bg-raised: #f6f8fa;
  --bg-hover: #eef1f4;
  --bg-active: #dde6f0;
  --border: #d8dee4;
  --text: #1f2328;
  --muted: #656d76;
  --accent: #0969da;
  --ok: #1a7f37;
  --warn: #9a6700;
  --bad: #cf222e;
  --agent: #8250df;
  --human: #0550ae;
}
.buzz-vizz button {
  font: inherit;
  color: inherit;
  background: var(--bg-raised);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 3px 10px;
  cursor: pointer;
}
.buzz-vizz button:hover { background: var(--bg-hover); }
.buzz-vizz button:disabled { opacity: 0.5; cursor: default; }
.buzz-vizz .muted { color: var(--muted); }
.buzz-vizz .small { font-size: 11px; }
.buzz-vizz code, .buzz-vizz pre, .buzz-vizz .mono { font-family: var(--mono); font-size: 12px; }

/* Art view. Only theme variables from styles.css. */
.art { height: 100%; display: flex; flex-direction: row; min-height: 0; }
.art-stage { position: relative; flex: 1; min-height: 0; overflow: hidden; background: var(--bg); }
.art-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.art-readout { position: absolute; left: 16px; top: 12px; display: flex; gap: 14px; align-items: baseline; font-family: var(--mono); font-size: 14.3px; color: var(--muted); pointer-events: none; padding: 4px 10px; border-radius: 12px; background: var(--bg); }
.art-readout strong { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
.art-dot::before { content: ""; display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 5px; background: currentColor; vertical-align: 0; }
.art-dot-human::before { background: var(--human); }
.art-dot-agent::before { background: var(--agent); }

/* Present: the vignette alone, full screen. Hints hide until the pointer moves; legends and readouts stay. */
.art-present { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; position: relative; }
.art-present > * { flex: 1 1 auto; min-height: 0; }
.art-present.on { background: var(--bg); cursor: none; }

/* Nostr card: what this vignette listens to. Kept visible in Present. */
.art-nostr { position: absolute; left: 16px; bottom: 14px; max-width: min(360px, calc(100% - 32px)); font-size: 11px; color: var(--muted); padding: 6px 10px; border-radius: 10px; background: color-mix(in srgb, var(--bg) 78%, transparent); z-index: 2; }
.art-nostr summary { cursor: pointer; font-family: var(--mono); color: var(--text); list-style: none; }
.art-nostr summary::-webkit-details-marker { display: none; }
.art-nostr-n { color: var(--agent-text, var(--agent)); font-weight: 600; }
.art-nostr ul { margin: 4px 0 0; padding: 0; list-style: none; display: grid; gap: 1px; }
.art-nostr code { font-family: var(--mono); color: var(--text); }
.art-nostr-body { margin-top: 4px; line-height: 1.4; }

/* The minimal one-line tag everywhere (the owner's call); the full card is kept in the markup but hidden. */
.art-nostr { display: none; }
.art-nostr-tag { display: block; position: absolute; left: 16px; bottom: 14px; padding: 4px 10px; border-radius: 12px; background: var(--bg); z-index: 2; font-family: var(--mono); font-size: 14.3px; color: var(--human); pointer-events: none; white-space: nowrap; }

/* Typing's own palette. Dark: Buzz (black, white people, bee-yellow agents). Light: pure white ground, crisp ink, high-contrast golden amber for dots (3.26:1) and deep gold for text (5.44:1). */
.art-typing { --bg: #000000; --human: #f2f2f2; --agent: #ffd400; --agent-text: #ffd400; --muted: #6e6e6e; background: var(--bg); }
.buzz-vizz[data-bv-theme="light"] .art-typing { --bg: #ffffff; --human: #141414; --agent: #c48000; --agent-text: #965d00; --muted: #666666; --text: #141414; }

/* The bee: white on dark, ink on light. */
.art-logo-fill { fill: #ffffff; }
.buzz-vizz[data-bv-theme="light"] .art-logo-fill { fill: #1c1c1c; }

/* Light/dark cross-dissolve: canvases ease their own palettes; the DOM eases here (Art.tsx toggles the class). */
.art.theme-fading, .art.theme-fading * { transition: background-color 1.2s ease-in-out, color 1.2s ease-in-out, fill 1.2s ease-in-out, border-color 1.2s ease-in-out; }

/* Presence telemetry, bottom left: a pip per kind fires as one arrives, its rate on the right, the latest events above. */
.art-pt > div { display: flex; align-items: baseline; gap: 0; }
.art-pt-pip { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 8px; background: var(--agent); opacity: 0.12; align-self: center; }
.art-pt-pip.on { animation: art-pt-fire 600ms ease-out; }
@keyframes art-pt-fire { from { opacity: 1; transform: scale(1.35); } to { opacity: 0.12; transform: scale(1); } }
.art-pt-rate { margin-left: auto; padding-left: 18px; color: var(--muted); font-variant-numeric: tabular-nums; }
/* The stream runs up to the top of the stage, its oldest lines fading out up there. */
.art-nostr-tag.art-pt { top: 64px; display: flex; flex-direction: column; justify-content: flex-end; }
.art-pt-stream { display: flex !important; flex-direction: column; justify-content: flex-end; flex: 1; min-height: 0; overflow: hidden; margin-bottom: 6px; font-size: 11.5px; color: var(--muted); line-height: 1.45; -webkit-mask-image: linear-gradient(to bottom, transparent, rgba(0,0,0,0.25) 35%, #000 85%); mask-image: linear-gradient(to bottom, transparent, rgba(0,0,0,0.25) 35%, #000 85%); }
.art-pt-stream > div { flex: none; }
.art-pt-stream > div { white-space: nowrap; }
.art-pt-k { color: var(--text); display: inline-block; min-width: 5ch; }
.art-pt-agent { color: var(--agent-text, var(--agent)); }
.art-pt-what { color: var(--human); }
.art-readout-gap { margin-left: 10px; }
@media (prefers-reduced-motion: reduce) { .art-pt-pip.on { animation-duration: 1ms; } }

/* Presence hover: a neighborhood's counts beside the pointer. */
.art-hood { position: absolute; z-index: 4; pointer-events: none; font-family: var(--mono); font-size: 11.5px; line-height: 1.5; color: var(--muted); background: var(--bg); border: 1px solid color-mix(in srgb, var(--human) 22%, var(--bg)); border-radius: 8px; padding: 6px 10px; white-space: nowrap; animation: art-hood-in 180ms ease-out; }
@keyframes art-hood-in { from { opacity: 0; } }
.art-hood strong { color: var(--text); font-weight: 600; }
.art-hood-t { color: var(--human); margin-bottom: 2px; }
.art-hood strong.art-hood-agent { color: var(--agent-text, var(--agent)); }
.art-nostr-tag.art-pt { background: transparent; }
/* Presence sequence titles: one card at a time, quiet type, staggered lines that drift up into place.
   The opening card runs 5 s; a cluster's card mounts as it lights and its label lands on the snap. */
/* A light serif (New York on macOS), set apart from the app's UI type, like a film's titles. */
.art-title { position: absolute; left: 0; top: 0; width: max-content; white-space: nowrap; z-index: 3; pointer-events: none; text-align: center; font-family: var(--mono); color: var(--text); will-change: transform; }
.art-title > div { opacity: 0; animation-fill-mode: both; animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1); }
.art-title-open > div { font-size: 20px; font-weight: 400; line-height: 1.2; letter-spacing: -0.01em; animation-name: art-title-card; animation-duration: var(--dur, 5s); }
.art-title-open .art-title-l2 { animation-delay: 0.45s; animation-duration: calc(var(--dur, 5s) - 0.45s); font-size: 32px; font-style: italic; color: var(--muted); line-height: 1.3; margin-top: 8px; }
.art-title-open .art-title-l3 { animation-delay: 0.7s; animation-duration: 4.3s; color: var(--muted); font-size: 26px; line-height: 1.3; margin-top: 6px; }
.art-title-hood > div { animation-name: art-title-hood; }
.art-title-hood .art-title-k { font-size: 26px; font-weight: 500; letter-spacing: 0.32em; text-transform: uppercase; color: var(--human); margin-bottom: 14px; animation-name: art-title-track; animation-delay: 0.5s; animation-duration: 2.4s; }
.art-title-hood .art-title-n { font-size: 80px; font-weight: 200; line-height: 1.1; color: var(--muted); animation-delay: 0.6s; animation-duration: 2.3s; }
.art-title-n strong { font-weight: 400; color: var(--text); font-variant-numeric: tabular-nums; }
.art-title-hood .art-title-a { animation-delay: 0.7s; animation-duration: 2.2s; }
.art-title-a strong { color: var(--agent-text, var(--agent)); }
.art-title-hood .art-title-c { font-size: 26px; font-weight: 300; color: var(--muted); margin-top: 10px; animation-delay: 0.8s; animation-duration: 2.1s; }
@keyframes art-title-card {
  0% { opacity: 0; transform: translateY(10px); }
  14% { opacity: 1; transform: none; }
  84% { opacity: 1; transform: none; }
  96%, 100% { opacity: 0; transform: translateY(-4px); }
}
@keyframes art-title-hood {
  0% { opacity: 0; transform: translateY(12px); }
  7% { opacity: 1; transform: none; }
  88% { opacity: 1; transform: none; }
  97%, 100% { opacity: 0; transform: translateY(-4px); }
}
/* The label snaps in on the cluster's pull: quick in, its tracking closing up as the dots do. */
@keyframes art-title-track {
  0% { opacity: 0; letter-spacing: 0.7em; }
  6% { opacity: 1; letter-spacing: 0.32em; }
  88% { opacity: 1; letter-spacing: 0.3em; }
  97%, 100% { opacity: 0; letter-spacing: 0.3em; }
}
@media (prefers-reduced-motion: reduce) { .art-title > div { animation: none !important; opacity: 1; } }

/* Presence and live stages on the Typing palette (.art-typing sets --bg, --human, --agent, --muted). */
.art-live { display: flex; flex-direction: column; --text: var(--human); --border: color-mix(in srgb, var(--bg) 82%, var(--human)); --flap-a: color-mix(in srgb, var(--bg) 91%, var(--human)); --flap-b: color-mix(in srgb, var(--bg) 94%, var(--human)); }
.buzz-vizz[data-bv-theme="light"] .art-live { --border: color-mix(in srgb, var(--bg) 84%, var(--human)); --flap-a: color-mix(in srgb, var(--bg) 40%, #fff); --flap-b: color-mix(in srgb, var(--bg) 62%, #fff); }
.art-live-body { position: relative; flex: 1; min-height: 0; }
.art-live-await { position: absolute; left: 50%; top: 42%; transform: translate(-50%, -50%); display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 8px 18px; border-radius: 12px; background: var(--bg); font-family: var(--mono); font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); white-space: nowrap; pointer-events: none; animation: art-live-breathe 3.2s ease-in-out infinite; }
.art-live-await small { font-size: 11px; letter-spacing: 0.04em; text-transform: none; opacity: 0.8; }
@keyframes art-live-breathe { 50% { opacity: 0.7; } }
@media (prefers-reduced-motion: reduce) { .art-live-await { animation: none; } }

/* Drafting: fine-line plates on paper. Light is ink on cream; dark is black and white (agents in gray), red only for now and the peak. */
.drafting {
  --bg: #000; --text: #f2f2f2; --muted: #8a8a8a;
  --paper: #0a0a0a; --ink: #f2f2f2; --soft: rgba(242, 242, 242, 0.55); --faint: rgba(242, 242, 242, 0.22);
  --d-agent: #9a9a9a; --d-red: #ff5a3c;
  position: relative; flex: 1; min-height: 0; overflow: auto; background: var(--bg); color: var(--ink);
  padding: 24px 24px 40px;
  font-family: "Cal Sans", "Inter", var(--sans);
}
.buzz-vizz[data-bv-theme="light"] .drafting {
  --bg: #f1eee6; --text: #1d1d1b; --muted: #6f6b62;
  --paper: #fbfaf6; --ink: #1d1d1b; --soft: rgba(29, 29, 27, 0.55); --faint: rgba(29, 29, 27, 0.25);
  --d-agent: #2f5bd3; --d-red: #d2462f;
}
.drafting-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(440px, 1fr)); gap: 24px; max-width: 1400px; margin: 0 auto; }
.drafting-plate { margin: 0; }
.drafting-plate svg { display: block; width: 100%; height: auto; background: var(--paper); border: 1px solid var(--faint); }
.drafting-plate text { fill: var(--ink); font-family: inherit; }
.drafting-plate .d-mono { font-family: var(--mono); }
.drafting-plate .d-soft { fill: var(--soft); }
.drafting-plate .d-title { font-size: 12px; font-weight: 600; }
.drafting-plate .d-frame { fill: none; stroke: var(--soft); stroke-width: 0.5; }
.drafting-plate .d-ink { stroke: var(--ink); }
.drafting-plate .d-ring { fill: none; stroke: var(--ink); stroke-width: 1; }
.drafting-plate .d-guide { fill: none; stroke: var(--faint); stroke-width: 0.5; stroke-dasharray: 2 3; }
.drafting-plate .d-human { fill: none; stroke: var(--ink); stroke-width: 0.9; stroke-opacity: 0.6; stroke-linecap: round; }
.drafting-plate .d-agent { fill: none; stroke: var(--d-agent); stroke-width: 0.4; stroke-opacity: 0.55; stroke-linecap: round; }
.drafting-plate .d-past { stroke-opacity: 0.16; }
.drafting-plate .d-hand { stroke: var(--d-red); stroke-width: 1; }
.drafting-plate .d-hand-dot { fill: var(--d-red); }
.drafting-plate .d-paper { fill: var(--paper); }
.drafting-plate .d-ridge { fill: none; stroke: var(--ink); stroke-width: 0.8; stroke-linejoin: round; }
.drafting-plate .d-peak { fill: none; stroke: var(--d-red); stroke-width: 0.9; }
.drafting-plate .d-leader { stroke: var(--d-red); stroke-width: 0.5; stroke-dasharray: 2 2; }
.drafting-plate .d-peak-day { fill: var(--d-red); }
.drafting-status { max-width: 1400px; margin: 16px auto 0; font-family: var(--mono); font-size: 11px; color: var(--soft); }
.drafting-plate .d-bar-h { fill: none; stroke: var(--ink); stroke-opacity: 0.7; }
.drafting-plate .d-bar-a { fill: none; stroke: var(--d-agent); stroke-opacity: 0.8; }
.drafting-plate .d-past-g { opacity: 0.2; }
.drafting-wide { grid-column: 1 / -1; }
.drafting-plate .d-cell-h { fill: var(--ink); }
.drafting-plate .d-cell-a { fill: var(--d-agent); }
.drafting-plate .d-volume { fill: var(--ink); opacity: 0.12; }
/* Long section (Plotter's stroke palette: one ink, 1-unit strokes, opacity for hierarchy, dashes for meaning). */
.s-plate .s-1 { fill: none; stroke: var(--ink); stroke-width: 1; stroke-linejoin: round; }
.s-plate .s-2 { fill: none; stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.32; stroke-linejoin: round; }
.s-plate .s-hidden { fill: none; stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.32; stroke-dasharray: 3 5; }
.s-plate .s-dash { stroke-dasharray: 4 6; }
.s-plate .s-hatch { fill: none; stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.18; }
.s-plate .s-center { fill: none; stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.14; stroke-dasharray: 8 3 1 3; }
.s-plate .s-guide { fill: none; stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.14; }
.s-plate .s-grid { stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.06; }
.s-plate .s-mark { fill: var(--ink); fill-opacity: 0.3; stroke: none; }
.s-plate text.s-name { font-size: 11px; font-weight: 400; fill: var(--ink); fill-opacity: 0.72; stroke: none; }
.s-plate text.s-value { font-size: 10px; font-weight: 400; fill: var(--ink); fill-opacity: 0.5; stroke: none; }
.s-plate text.s-head { font-size: 15px; font-weight: 400; fill: var(--ink); stroke: none; }
.s-plate .s-edge { stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.32; }
.s-plate .s-hatch-strong { fill: none; stroke-opacity: 0.52; }
.s-plate text.s-num { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 12px; fill: var(--ink); fill-opacity: 0.85; stroke: none; }
.s-plate text.s-dim { fill-opacity: 0.5; }
.s-plate text.s-mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
.s-plate .s-pick { cursor: crosshair; }
.s-plate .corona-orbit { cursor: grab; }
.s-plate .corona-scrub { cursor: grab; }
.corona-key { display: flex; justify-content: flex-end; align-items: center; gap: 18px; height: 100%; font-size: 11px; line-height: 1; color: var(--ink); white-space: nowrap; }
.corona-key-lead { font-size: 10px; opacity: 0.5; }
.corona-key-item { display: inline-flex; align-items: center; gap: 6px; opacity: 0.72; }
.corona-key-bar { display: inline-block; width: 1px; height: 11px; background: var(--ink); }
.corona-key-bar.humans { opacity: 0.32; }
.corona-key svg path { fill: none; stroke: var(--ink); stroke-width: 1; }
.s-plate .corona-scrub.dragging { cursor: grabbing; }
.s-plate .corona-pop { stroke: none; opacity: 0.55; }
.s-plate .corona-pop.humans { fill: var(--ink); opacity: 0.12; }
.s-plate .corona-pop-track { fill: none; }
.s-plate .corona-pop-bar { stroke: var(--ink); stroke-width: 0.6; }
.s-plate .corona-pop-bar.humans { fill: var(--ink); fill-opacity: 0.12; }
.s-plate .corona-pop-was { stroke: var(--ink); stroke-width: 1; }
.s-plate .corona-pop-end { font-size: 10px; }
.s-plate .corona-pop-end.humans { opacity: 0.6; }
.corona-key-pop { display: inline-block; width: 10px; height: 9px; margin-right: -3px; }
.corona-key-pop.agents { background: repeating-linear-gradient(135deg, var(--ink) 0 1px, transparent 1px 3px); opacity: 0.55; }
.corona-key-pop.humans { background: var(--ink); opacity: 0.12; }
.s-plate .corona-fin { stroke: var(--ink); stroke-width: 0.6; stroke-opacity: 0.6; }
.s-plate .corona-fin.humans { fill: var(--ink); fill-opacity: 0.1; }
.s-plate .corona-pop-n { font-size: 11px; }
.s-plate .corona-disc-cap { font-family: var(--mono); font-size: 8.5px; letter-spacing: 0.24em; text-transform: uppercase; fill: var(--ink); opacity: 0.6; }
.s-plate .corona-disc-day { font-family: var(--mono); font-size: 17px; fill: var(--ink); }
.s-plate .corona-track { stroke: var(--ink); stroke-opacity: 0.3; stroke-width: 0.8; }
.s-plate .corona-now { stroke: var(--ink); stroke-width: 1; }
.s-plate .corona-handle { fill: var(--paper); stroke: var(--ink); stroke-width: 1; }
.s-plate .corona-grip { fill: none; stroke: var(--ink); stroke-width: 0.8; stroke-opacity: 0.6; }
.s-plate .corona-orbit:active { cursor: grabbing; }
.s-plate .corona-ring { fill: var(--paper); fill-opacity: 0.08; stroke: var(--ink); stroke-width: 1; stroke-linejoin: round; }
.s-plate .corona-slice { fill: var(--paper); fill-opacity: 0.75; stroke: none; }
/* Text over leader lines: a paper-colored outline under the glyphs clears the lines behind. */
.s-plate tspan.s-name { font-size: 11px; fill-opacity: 0.72; }
.s-plate tspan.s-value { font-size: 10px; fill-opacity: 0.5; }
.s-plate tspan.s-mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }
.s-plate text.s-halo { stroke: var(--paper); stroke-width: 4; stroke-linejoin: round; paint-order: stroke; }
.s-step { display: flex; justify-content: center; }
/* Coronagraph, standalone: fully desaturated, pure black (dark) or pure white (light). */
.corona-stage {
  --ink: #fff; --paper: #000; --soft: rgba(255, 255, 255, 0.55); --faint: rgba(255, 255, 255, 0.22);
  flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center;
  background: var(--paper); color: var(--ink); padding: 8px 24px 72px; font-family: "Cal Sans", "Inter", var(--sans);
}
.buzz-vizz[data-bv-theme="light"] .corona-stage { --ink: #000; --paper: #fff; --soft: rgba(0, 0, 0, 0.55); --faint: rgba(0, 0, 0, 0.22); }
/* Coronagraph: no text selection (it is dragged and clicked, not read like a page), and in dark
   mode a brighter people fill and agents hatch: on black the light defaults all but vanish. */
.corona-plate, .corona-stage { -webkit-user-select: none; user-select: none; }
.buzz-vizz[data-bv-theme="dark"] .corona-plate .s-mark { fill-opacity: 0.44; }
.buzz-vizz[data-bv-theme="dark"] .corona-plate .s-hatch-strong { stroke-opacity: 0.56; }
.corona-stage .corona { margin: 0; width: 100%; height: 100%; display: flex; }
.corona-stage .corona > svg { flex: 1; width: 100%; height: 100%; border: none; background: var(--paper); outline: none; }
.s-plate { position: relative; }
.corona-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; color: var(--ink); }
.corona-title { display: flex; flex-direction: column; gap: 6px; }
.corona-title-name { font-size: 22px; line-height: 1.1; letter-spacing: -0.01em; }
.corona-title-sub { font-size: 11px; opacity: 0.55; }
.corona-toggle .corona-dates { align-items: flex-end; text-align: right; }
.corona-grid-head { padding: 28px 20px 0; }
/* On the Drafting plate the disk sits high, so the dates go top right, over the reading. */
.corona-dates { all: unset; cursor: pointer; display: inline-flex; flex-direction: column; align-items: flex-start; gap: 4px; color: var(--ink); background: transparent; }
.corona-dates-v { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 20px; letter-spacing: -0.01em; line-height: 1.1; }
.corona-dates-sub { display: inline-flex; align-items: baseline; gap: 10px; font-size: 11px; }
.corona-dates-n { opacity: 0.5; }
.corona-dates-c { text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--faint); opacity: 0.72; }
.corona-dates:hover .corona-dates-c, .corona-dates:focus-visible .corona-dates-c { opacity: 1; text-decoration-color: currentColor; }
.s-plate .corona-shape { cursor: pointer; outline: none; }
.s-plate .corona-plane { fill: var(--ink); fill-opacity: 0.012; stroke: var(--ink); stroke-opacity: 0.14; stroke-width: 0.6; }
.s-plate .corona-plane:not(.near) + text { opacity: 0.55; }
.s-plate .corona-dateline { fill: none; stroke: var(--ink); stroke-width: 0.8; stroke-opacity: 0.3; }
.s-plate .corona-spike { fill: none; stroke: var(--ink); stroke-opacity: 0.5; stroke-width: 0.6; }
.s-plate .corona-spike.past { stroke-opacity: var(--spike-past, 0.08); }
.s-plate .corona-ctl { cursor: pointer; outline: none; }
.s-plate .corona-ctl path { fill: none; stroke: var(--ink); stroke-width: 1.1; stroke-linejoin: round; stroke-linecap: round; stroke-opacity: 0.35; transition: stroke-opacity 0.15s; }
.s-plate .corona-ctl:hover path, .s-plate .corona-ctl:focus-visible path, .s-plate .corona-ctl.on path { stroke-opacity: 1; }
.s-plate .corona-shape :is(circle, ellipse, path) { fill: none; stroke: var(--ink); stroke-width: 0.9; stroke-linejoin: round; stroke-opacity: 0.22; transition: stroke-opacity 0.15s; }
.s-plate .corona-shape:hover :is(circle, ellipse, path), .s-plate .corona-shape:focus-visible :is(circle, ellipse, path) { stroke-opacity: 0.5; }
.s-plate .corona-shape.on :is(circle, ellipse, path) { stroke-opacity: 1; }
.corona-has-grid { overflow: auto; }
.corona-stage .corona.corona-has-grid { display: block; }
.corona-grid { width: 100%; margin: 0 auto; padding: 28px 20px 28px; color: var(--ink); }
/* Months on the left, three across (two, then one, as the window narrows); notable days in a rail. */
.corona-body { display: flex; align-items: flex-start; gap: 36px; }
.corona-months { flex: 1; min-width: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 48px 44px; }
@media (max-width: 1000px) { .corona-months { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) { .corona-body { flex-direction: column; } .corona-months { grid-template-columns: minmax(0, 1fr); } .corona-notes { width: 100%; position: static; } }
.corona-month header { display: flex; flex-direction: column; gap: 3px; padding: 0 2px 8px; border-bottom: 0.5px solid var(--faint); margin-bottom: 6px; }
.corona-month-name { font-size: 18px; }
.corona-month-sum { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 10px; opacity: 0.5; white-space: nowrap; }
.corona-month-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); }
.corona-month-dow { font-size: 10px; opacity: 0.4; text-align: center; padding-bottom: 2px; }
.corona-cell { all: unset; cursor: pointer; position: relative; display: block; aspect-ratio: 1; transition: opacity 0.15s; }
.corona-cell > svg { position: absolute; z-index: 1; inset: 4%; width: 92%; height: 92%; overflow: visible; border: none !important; background: none !important; }
.corona-cell > span { position: absolute; z-index: 2; top: 3px; left: 4px; font-family: var(--mono); font-size: 9px; opacity: 0.45; line-height: 1; }
.corona-cell.none > span { opacity: 0.2; }
/* Selection is a quiet band of tone across the chosen days, a shade deeper at its two ends;
   days outside it only step back a little, so the calendar stays whole. */
/* Nothing behind any day: the drawings carry the selection. In range, full ink; outside it, a soft gray line. */
.corona-cell > svg { transition: opacity 0.15s; }
.corona-months.ranged .corona-cell.out > svg { opacity: 0.38; }
.corona-months.ranged .corona-cell.out > span { opacity: 0.35; }
.corona-months .corona-cell:not(.none):hover > svg { opacity: 1; }
.corona-months .corona-cell:not(.none):hover > span { opacity: 1; }
.corona-cell.in > span { opacity: 0.7; }
.corona-cell.on > span { opacity: 1; font-weight: 600; }
.corona-cell::before { content: ""; position: absolute; inset: 0; pointer-events: none; border: 0 solid var(--faint); }
.corona-cell.e-t::before { border-top-width: 1px; }
.corona-cell.e-r::before { border-right-width: 1px; }
.corona-cell.e-b::before { border-bottom-width: 1px; }
.corona-cell.e-l::before { border-left-width: 1px; }
.corona-cell.noted > span::after { content: " ◆"; }
.corona-range { display: flex; align-items: baseline; gap: 16px; padding: 0 2px 22px; font-size: 11px; }
.corona-range-dates { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 12px; opacity: 1; }
.corona-range-n { font-size: 10px; opacity: 0.5; margin-left: 10px; }
.corona-range-hint { flex: 1; color: var(--soft); font-size: 10px; }
.corona-range-hint .corona-range-dates { color: var(--ink); }
.corona-notes { width: 230px; flex: none; position: sticky; top: 12px; font-size: 11.5px; }
.corona-notes header { display: flex; flex-direction: column; gap: 3px; padding: 0 2px 8px; border-bottom: 0.5px solid var(--faint); margin-bottom: 8px; }
.corona-notes-list { display: flex; flex-direction: column; gap: 2px; }
.corona-notes button { all: unset; cursor: pointer; display: flex; gap: 12px; padding: 5px 4px; opacity: 0.9; min-width: 0; line-height: 1.35; }
.corona-notes button.out { opacity: 0.5; }
.corona-notes button:hover { background: color-mix(in srgb, var(--ink) 6%, transparent); opacity: 1; }
.corona-notes-day { font-family: var(--mono); font-variant-numeric: tabular-nums; width: 54px; flex: none; opacity: 0.6; }
.corona-notes-t { display: flex; flex-direction: column; min-width: 0; }
.corona-ns { vector-effect: non-scaling-stroke; }
.drafting-plate:not(.corona) .corona-grid { padding-top: 28px; background: var(--paper); border: 1px solid var(--faint); max-width: none; }
.drafting-plate svg.corona-defs { position: absolute; width: 0; height: 0; border: none; }
/* The Nostr tag in the Coronagraph's own ink, like the rest of the drawing. */
.corona-stage .art-nostr-tag, .corona-stage .art-nostr-tag .art-nostr-n { color: var(--ink); background: transparent; }
.corona-dates.corona-dates-line { flex-direction: row; align-items: center; gap: 12px; height: 100%; font-size: 11px; line-height: 1; white-space: nowrap; }
.corona-dates-line .corona-dates-v { font-size: 12px; }
.corona-range-line-wrap { display: inline-flex; align-items: center; gap: 14px; height: 100%; }
.s-plate .corona-title-svg { font-size: 22px; font-weight: 400; letter-spacing: -0.01em; fill: var(--ink); stroke: none; }
.s-plate .corona-dates-svg { cursor: pointer; outline: none; }
.s-plate .corona-dates-svg-text { font-size: 11px; fill: var(--ink); stroke: none; }
.s-plate .corona-dates-svg-v { font-family: var(--mono); font-variant-numeric: tabular-nums; font-size: 12px; letter-spacing: -0.01em; fill: var(--ink); }
.s-plate .corona-dates-svg-n { font-size: 11px; fill: var(--ink); fill-opacity: 0.5; }
.s-plate .corona-dates-svg-c { font-size: 11px; fill: var(--ink); fill-opacity: 0.72; text-decoration: underline; text-underline-offset: 3px; transition: fill-opacity 0.15s; }
.s-plate .corona-dates-svg:hover .corona-dates-svg-c, .s-plate .corona-dates-svg:focus-visible .corona-dates-svg-c { fill-opacity: 1; }
.s-plate .corona-key-svg-mark { fill: none; stroke: var(--ink); stroke-width: 1; stroke-opacity: 0.72; }
.s-plate .corona-key-svg-text { font-size: 11px; fill: var(--ink); fill-opacity: 0.72; stroke: none; }
.s-plate .corona-loading-svg { font-family: var(--mono); font-size: 10.5px; fill: var(--ink); fill-opacity: 0.55; stroke: none; }
.corona-toggle { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.corona-loading { display: inline-flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: 10.5px; color: var(--soft); white-space: nowrap; }
.corona-loading-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ink); opacity: 0.65; animation: corona-pulse 1.4s ease-in-out infinite; }
@keyframes corona-pulse { 50% { opacity: 0.18; } }
@media (prefers-reduced-motion: reduce) { .corona-loading-dot { animation: none; } }
/* A notable day's label that was waiting for room fades in as the playhead or the pointer reaches it. */
.s-plate .corona-callout { animation: corona-in 0.25s ease-out; }
@keyframes corona-in { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .s-plate .corona-callout { animation: none; } }
`;

const SHELL_CSS = `
/* Buzz Vizz native top navigation and side-panel layout (inherits Buzz design tokens) */
.buzz-vizz.bv-shell {
  --bv-font-display: "Avenir Next", "Futura", "Century Gothic", "Helvetica Neue", var(--font-sans, var(--sans));
  --bv-font-tech: "IBM Plex Mono", "SF Mono", var(--font-mono, ui-monospace, Menlo, monospace);
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  height: 100%;
  min-height: 100%;
  width: 100%;
  min-width: 0;
  contain: layout paint;
  background: var(--surface-panel, var(--bg));
  color: var(--text-standard, var(--text));
  font-family: var(--bv-font-display);
}
.buzz-vizz .bv-chrome {
  flex: none;
  display: flex;
  flex-direction: column;
  background: var(--surface-panel, var(--bg));
}
.buzz-vizz .bv-bar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  min-height: 46px;
  padding: 0 18px;
  border-bottom: 1px solid var(--border-standard, var(--border));
  background: var(--surface-panel, var(--bg));
}
.buzz-vizz .bv-bar-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  flex: none;
}
.buzz-vizz .bv-bar-sep {
  width: 1px;
  height: 16px;
  background: var(--border-standard, var(--border));
  flex: none;
  opacity: 0.75;
  margin: 0 2px;
}
.buzz-vizz .bv-nav {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  flex: 0 1 auto;
}
.buzz-vizz .bv-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 46px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--text-subtle, var(--muted));
  padding: 0 11px;
  font-family: var(--bv-font-display);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.12s ease;
}
.buzz-vizz .bv-tab:hover {
  background: transparent;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-tab.on {
  background: transparent;
  color: var(--text-standard, var(--text));
  font-weight: 600;
}
.buzz-vizz .bv-tab.on::after {
  content: "";
  position: absolute;
  left: 11px;
  right: 11px;
  bottom: -1px;
  height: 1.5px;
  background: var(--text-standard, var(--text));
}
.buzz-vizz .bv-subbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-height: 38px;
  padding: 5px 18px;
  border-bottom: 1px solid var(--border-standard, var(--border));
  background: color-mix(in srgb, var(--surface-inset, var(--bg)) 48%, var(--surface-panel, var(--bg)));
}
.buzz-vizz .bv-subbar .bv-sub-sep,
.buzz-vizz .bv-subbar .bv-bar-sep {
  width: 1px;
  height: 14px;
  background: var(--border-standard, var(--border));
  opacity: 0.7;
  flex: none;
  margin: 0 2px;
}
.buzz-vizz .bv-subbar .bv-btn {
  height: 26px;
  padding: 0 10px;
  font-family: var(--bv-font-tech);
  font-size: 11px;
  letter-spacing: 0.06em;
  border-radius: 5px;
}
.buzz-vizz .bv-subbar .bv-trace-seg,
.buzz-vizz .bv-subbar .bv-str-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  height: 28px;
  box-sizing: border-box;
  border-radius: 6px;
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-panel, var(--bg));
}
.buzz-vizz .bv-subbar .bv-trace-seg-btn,
.buzz-vizz .bv-subbar .bv-str-seg .bv-btn {
  height: 22px;
  padding: 0 9px;
  border-radius: 4px;
  font-family: var(--bv-font-tech);
  font-size: 11px;
  letter-spacing: 0.05em;
}
.buzz-vizz .bv-subbar .bv-str-seg .bv-btn.on {
  background: var(--surface-elevated, var(--bg-active));
  color: var(--text-standard, var(--text));
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
}
.buzz-vizz .bv-subbar .bv-date-trigger {
  height: 26px;
  font-family: var(--bv-font-tech);
  font-size: 11px;
  letter-spacing: 0.04em;
  border-radius: 5px;
}
.buzz-vizz .bv-tab:focus-visible,
.buzz-vizz .bv-btn:focus-visible,
.buzz-vizz .bv-trace-seg-btn:focus-visible,
.buzz-vizz .bv-date-trigger:focus-visible,
.buzz-vizz .bv-cal-nav:focus-visible,
.buzz-vizz .bv-cal-day:focus-visible,
.buzz-vizz .bv-cal-quick:focus-visible,
.buzz-vizz .bv-fh-pill:focus-visible {
  outline: 2px solid var(--border-focus, var(--accent));
  outline-offset: 2px;
}
.buzz-vizz .bv-actions {
  flex: 1 1 auto;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  padding: 0 13px;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  border: 0;
  color: var(--text-subtle, var(--muted));
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-btn:hover:not(:disabled) {
  background: var(--affordance-row-hover, var(--bg-hover));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-btn.on {
  background: var(--affordance-selected, var(--bg-active));
  color: var(--text-standard, var(--text));
  font-weight: 600;
}
.buzz-vizz .bv-btn:disabled {
  color: var(--text-unavailable, var(--muted));
  opacity: 0.42;
  cursor: default;
}
.buzz-vizz .bv-stage {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  position: relative;
}
.buzz-vizz.bv-compact {
  flex: 1 1 auto;
  height: 100%;
  min-height: 100%;
}
.buzz-vizz.bv-compact .bv-bar {
  min-height: 40px;
  padding: 4px 10px;
  gap: 6px 8px;
}
.buzz-vizz.bv-compact .bv-nav-group {
  flex: 1 1 auto;
  max-width: 100%;
  gap: 4px;
}
.buzz-vizz.bv-compact .bv-nav {
  flex: 1 1 auto;
  flex-wrap: wrap;
  gap: 0 2px;
}
.buzz-vizz.bv-compact .bv-tab {
  height: 32px;
  padding: 0 7px;
  font-size: 10px;
  letter-spacing: 0.08em;
}
.buzz-vizz.bv-compact .bv-tab.on::after {
  left: 7px;
  right: 7px;
}
.buzz-vizz.bv-compact .bv-subbar {
  padding: 5px 10px;
  gap: 6px;
}
.buzz-vizz.bv-compact .bv-type-bar {
  height: auto;
  min-height: 36px;
  padding: 6px 10px;
  gap: 6px 8px;
  flex-wrap: wrap;
  overflow-x: visible;
}
.buzz-vizz.bv-compact .bv-type-bar-items {
  flex-wrap: wrap;
  gap: 4px;
}
.buzz-vizz.bv-compact .bv-plate-colophon {
  padding: 6px 10px 8px;
  gap: 4px 10px;
  font-size: 10px;
}
.buzz-vizz.bv-compact .bv-plate-col-hint {
  display: none;
}
@container bv-shell (max-width: 560px) {
  .buzz-vizz .bv-bar {
    min-height: 40px;
    padding: 4px 10px;
    gap: 6px 8px;
  }
  .buzz-vizz .bv-nav-group {
    flex: 1 1 auto;
    max-width: 100%;
    gap: 4px;
  }
  .buzz-vizz .bv-nav {
    flex: 1 1 auto;
    flex-wrap: wrap;
    gap: 0 2px;
  }
  .buzz-vizz .bv-tab {
    height: 32px;
    padding: 0 7px;
    font-size: 10px;
    letter-spacing: 0.08em;
  }
  .buzz-vizz .bv-tab.on::after {
    left: 7px;
    right: 7px;
  }
  .buzz-vizz .bv-subbar {
    padding: 5px 10px;
    gap: 6px;
  }
  .buzz-vizz .bv-type-bar {
    height: auto;
    min-height: 36px;
    padding: 6px 10px;
    gap: 6px 8px;
    flex-wrap: wrap;
    overflow-x: visible;
  }
  .buzz-vizz .bv-type-bar-items {
    flex-wrap: wrap;
    gap: 4px;
  }
  .buzz-vizz .bv-plate-colophon {
    padding: 6px 10px 8px;
    gap: 4px 10px;
    font-size: 10px;
  }
  .buzz-vizz .bv-plate-col-hint {
    display: none;
  }
}
.buzz-vizz.bv-compact .bv-subbar {
  padding: 5px 14px;
}
.buzz-vizz.bv-compact .bv-stage {
  min-height: 420px;
}
.buzz-vizz.bv-compact .art-readout {
  left: 10px;
  top: 8px;
  font-size: 12px;
  gap: 10px;
}
.buzz-vizz.bv-compact .corona-stage {
  padding: 6px 10px 36px;
}
.buzz-vizz.bv-compact .art-nostr-tag {
  left: 10px;
  bottom: 10px;
  font-size: 12px;
}
.buzz-vizz .bv-obs-wrap {
  margin-left: auto;
  position: relative;
  display: inline-flex;
  align-items: center;
}
.buzz-vizz .bv-fh-pill {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 28px;
  font-family: var(--font-sans, var(--sans));
  font-size: 11.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  padding: 0 11px;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid var(--border-standard, var(--border));
  background: transparent;
  color: var(--text-subtle, var(--muted));
  white-space: nowrap;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-obs-wrap .bv-fh-pill {
  margin-left: 0;
}
.buzz-vizz .bv-fh-caret {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0.65;
  margin-left: 1px;
  transition: transform 0.14s ease;
}
.buzz-vizz .bv-fh-pill[aria-expanded="true"] .bv-fh-caret {
  transform: rotate(180deg);
}
.buzz-vizz .bv-obs-menu {
  --bv-pop-radius: var(--radius-row, 1rem);
  --bv-pop-inset: 6px;
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  min-width: 244px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--bv-pop-inset);
  background: var(--surface-popover, var(--surface-elevated, var(--bg-raised)));
  border: 1px solid var(--border-standard, var(--border));
  border-radius: var(--bv-pop-radius);
  z-index: 30;
  font-family: var(--font-sans, var(--sans));
  font-size: var(--text-body-sm, 12.5px);
  box-shadow: var(--shadow-panel, var(--elevation-popover, 0 12px 32px rgba(0, 0, 0, 0.28)));
}
.buzz-vizz .bv-obs-meta {
  padding: 6px 10px 8px;
  margin-bottom: 3px;
  color: var(--text-metadata, var(--muted));
  font-size: var(--text-caption, 11px);
  border-bottom: 1px solid var(--border-standard, var(--border));
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-obs-item {
  appearance: none;
  background: transparent;
  border: 0;
  border-radius: max(0px, calc(var(--bv-pop-radius) - var(--bv-pop-inset) - 1px));
  min-height: 32px;
  padding: 6px 10px;
  text-align: left;
  font-family: var(--font-sans, var(--sans));
  font-size: var(--text-body-sm, 12.5px);
  color: var(--text-standard, var(--text));
  cursor: pointer;
}
.buzz-vizz .bv-obs-item:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
}
.buzz-vizz .bv-obs-item.danger {
  color: var(--text-danger, var(--bad));
}
.buzz-vizz .bv-obs-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 10px;
}
.buzz-vizz .bv-obs-toggle-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.buzz-vizz .bv-obs-toggle-title {
  font-size: var(--text-body-sm, 12.5px);
  font-weight: 500;
  color: var(--text-standard, var(--text));
  line-height: 1.25;
}
.buzz-vizz .bv-obs-toggle-sub {
  font-size: 10.5px;
  color: var(--text-metadata, var(--muted));
  line-height: 1.25;
  white-space: nowrap;
}
.buzz-vizz .bv-obs-switch {
  position: relative;
  width: 28px;
  height: 16px;
  border-radius: 999px;
  background: var(--border-standard, rgba(128, 128, 128, 0.32));
  flex: none;
  transition: background-color 150ms ease;
}
.buzz-vizz .bv-obs-switch.on {
  background: var(--accent, #2f81f7);
}
.buzz-vizz .bv-obs-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.28);
  transition: transform 150ms cubic-bezier(0.22, 1, 0.36, 1);
}
.buzz-vizz .bv-obs-switch.on .bv-obs-switch-thumb {
  transform: translateX(12px);
}
.buzz-vizz .bv-obs-sep {
  height: 1px;
  margin: 4px 6px;
  background: var(--border-standard, var(--border));
}
.buzz-vizz .bv-fh-pub {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  padding: 2px 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent, #2f81f7) 18%, transparent);
  color: var(--accent, #58a6ff);
  line-height: 1.1;
}
@keyframes bvRecPulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.42; transform: scale(0.84); }
}
.buzz-vizz .bv-rec-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.buzz-vizz .bv-rec-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 11px;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid var(--border-standard, var(--border));
  background: transparent;
  color: var(--text-subtle, var(--muted));
  font-family: var(--font-sans, var(--sans));
  font-size: 11.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-rec-btn:hover:not(:disabled) {
  background: var(--affordance-row-hover, var(--bg-hover));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-rec-btn.is-recording {
  border-color: rgba(235, 77, 75, 0.58);
  background: rgba(235, 77, 75, 0.14);
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-rec-btn:disabled {
  opacity: 0.65;
  cursor: default;
}
.buzz-vizz .bv-rec-dot {
  width: 6.5px;
  height: 6.5px;
  border-radius: 50%;
  background: #e24c4b;
  opacity: 0.72;
  flex: none;
}
.buzz-vizz .bv-rec-btn:hover .bv-rec-dot {
  opacity: 1;
}
.buzz-vizz .bv-rec-btn.is-recording .bv-rec-dot {
  opacity: 1;
  box-shadow: 0 0 8px rgba(235, 77, 75, 0.68);
  animation: bvRecPulse 1.15s ease-in-out infinite;
}
.buzz-vizz .bv-rec-time {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 11px;
  letter-spacing: 0.02em;
}
.buzz-vizz .bv-rec-pop {
  --bv-pop-radius: var(--radius-row, 1rem);
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  min-width: 214px;
  max-width: 280px;
  padding: 10px 12px;
  overflow: hidden;
  background: var(--surface-popover, var(--surface-elevated, var(--bg-raised)));
  border: 1px solid var(--border-standard, var(--border));
  border-radius: var(--bv-pop-radius);
  box-shadow: var(--shadow-panel, var(--elevation-popover, 0 12px 32px rgba(0, 0, 0, 0.28)));
  z-index: 32;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-family: var(--font-sans, var(--sans));
}
.buzz-vizz .bv-rec-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.buzz-vizz .bv-rec-pop-title {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--text-standard, var(--text));
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.buzz-vizz .bv-rec-pop-err {
  font-size: 11.5px;
  color: var(--text-danger, var(--bad));
  line-height: 1.35;
}
.buzz-vizz .bv-rec-pop-close {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--text-metadata, var(--muted));
  font-size: 15px;
  line-height: 1;
  padding: 2px 4px;
  cursor: pointer;
}
.buzz-vizz .bv-rec-pop-close:hover {
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-rec-spinner {
  display: inline-block;
  width: 12px;
  height: 12px;
  flex: none;
  border-radius: 50%;
  border: 1.75px solid currentColor;
  border-top-color: transparent;
  opacity: 0.9;
  animation: bvRecSpin 0.72s linear infinite;
}
@keyframes bvRecSpin {
  to {
    transform: rotate(360deg);
  }
}
.buzz-vizz .bv-rec-progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  overflow: hidden;
  background: color-mix(in srgb, var(--text-standard, #eef2f8) 10%, transparent);
}
.buzz-vizz .bv-rec-progress-bar {
  display: block;
  height: 100%;
  background: var(--affordance-prominent, var(--text-standard, #eef2f8));
  transition: width 120ms ease-out;
}
.buzz-vizz .bv-rec-progress.is-indeterminate .bv-rec-progress-bar {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 40%;
  animation: bvRecIndeterminate 1.15s cubic-bezier(0.4, 0, 0.2, 1) infinite;
}
@keyframes bvRecIndeterminate {
  0% {
    transform: translateX(-110%);
  }
  100% {
    transform: translateX(265%);
  }
}
.buzz-vizz .bv-rec-pop-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.buzz-vizz .bv-rec-pop-save {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  padding: 0 13px;
  border: 1px solid transparent;
  border-radius: var(--radius-capsule, 999px);
  background: var(--affordance-prominent, var(--text-standard, #eef2f8));
  color: var(--text-on-prominent, #0b0d12);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, opacity 140ms ease, transform 120ms ease;
}
.buzz-vizz .bv-rec-pop-save:hover:not(:disabled) {
  background: var(--affordance-prominent-hover, color-mix(in srgb, var(--affordance-prominent, var(--text-standard, #eef2f8)) 88%, #000));
}
.buzz-vizz .bv-rec-pop-save:active:not(:disabled) {
  transform: scale(0.98);
}
.buzz-vizz .bv-rec-pop-save:disabled {
  opacity: 0.72;
  cursor: default;
}
.buzz-vizz .bv-rec-pop-secondary {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--border-standard, var(--border));
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--text-standard, var(--text));
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, border-color 140ms ease, opacity 140ms ease;
}
.buzz-vizz .bv-rec-pop-secondary:hover:not(:disabled) {
  background: var(--affordance-row-hover, var(--bg-hover, rgba(255, 255, 255, 0.08)));
}
.buzz-vizz .bv-rec-pop-secondary:disabled {
  opacity: 0.6;
  cursor: default;
}
.buzz-vizz .bv-rec-pop-file {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 10px;
  color: var(--text-metadata, var(--muted));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.buzz-vizz .bv-fh-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-metadata, var(--muted));
  flex: none;
}
.buzz-vizz .bv-fh-pill.live {
  color: var(--text-standard, var(--text));
  border-color: var(--border-standard, var(--border));
  background: transparent;
}
.buzz-vizz .bv-fh-pill.live:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  border-color: var(--border-prominent, var(--border));
}
.buzz-vizz .bv-fh-pill.live .bv-fh-dot {
  background: var(--icon-success, var(--ok));
}
.buzz-vizz .bv-fh-pill.busy .bv-fh-dot {
  background: var(--warn);
  animation: corona-pulse 1.2s ease-in-out infinite;
}
.buzz-vizz .bv-fh-pill.cta {
  color: var(--text-on-prominent, #ffffff);
  border-color: transparent;
  background: var(--affordance-prominent, var(--accent));
  font-weight: 600;
}
.buzz-vizz .bv-fh-pill.cta:hover {
  background: var(--affordance-prominent-hover, color-mix(in srgb, var(--accent) 88%, #000));
}
.buzz-vizz .bv-fh-pill.cta .bv-fh-dot {
  background: currentColor;
  opacity: 0.85;
}
.buzz-vizz .bv-banner {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--border-standard, var(--border));
  background: var(--surface-elevated, var(--bg-raised));
  color: var(--text-standard, var(--text));
  font-size: var(--text-body-sm, 12px);
  line-height: 1.4;
}
.buzz-vizz .bv-banner.error {
  background: color-mix(in srgb, var(--warn) 10%, var(--surface-elevated, var(--bg-raised)));
}
.buzz-vizz .bv-banner-copy {
  min-width: 0;
}
.buzz-vizz .bv-banner-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.buzz-vizz .bv-banner-btn {
  height: 26px;
  background: var(--affordance-prominent, var(--accent));
  color: var(--text-on-prominent, #ffffff);
  border-color: transparent;
  border-radius: var(--radius-capsule, 999px);
  font-weight: 600;
  padding: 0 12px;
  font-size: 12px;
}
.buzz-vizz .bv-banner-btn:hover {
  background: var(--affordance-prominent-hover, color-mix(in srgb, var(--accent) 88%, #000));
}
.buzz-vizz .bv-banner-dismiss {
  border: none;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--text-subtle, var(--muted));
  font-size: 15px;
  line-height: 1;
  padding: 2px 7px;
}
.buzz-vizz .bv-banner-dismiss:hover {
  color: var(--text-standard, var(--text));
  background: var(--affordance-row-hover, var(--bg-hover));
}

/* ─── Buzz Vizz Trace (Whole-Relay Neural Connectome) ─── */
.buzz-vizz .bv-trace-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding: 3px;
  border: 1px solid var(--border-standard, var(--border));
  border-radius: var(--radius-capsule, 999px);
  background: var(--surface-inset, var(--bg-raised));
}
.buzz-vizz .bv-trace-seg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  border: 0;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--text-subtle, var(--muted));
  padding: 0 12px;
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-trace-seg-btn:hover:not(:disabled) {
  background: var(--affordance-row-hover, var(--bg-hover));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-trace-seg-btn:disabled {
  opacity: 0.3;
  cursor: default;
}
.buzz-vizz .bv-trace-seg-btn.on {
  background: var(--surface-elevated, var(--bg-active));
  color: var(--text-standard, var(--text));
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
}
.buzz-vizz .bv-day-group {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
.buzz-vizz .bv-day-today-btn {
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-inset, var(--bg-raised));
  color: var(--text-standard, var(--text));
  padding: 0 13px;
}
.buzz-vizz .bv-day-today-btn:hover:not(:disabled) {
  background: var(--affordance-row-hover, var(--bg-hover));
  border-color: var(--border-prominent, var(--border));
}
.buzz-vizz .bv-day-today-btn:disabled {
  background: transparent;
  border-color: var(--border-standard, var(--border));
  color: var(--text-metadata, var(--muted));
  opacity: 0.55;
}
.buzz-vizz .bv-day-step {
  width: 26px;
  padding: 0;
  font-size: 14px;
  line-height: 1;
}
.buzz-vizz .bv-date-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 24px;
  width: 118px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--text-standard, var(--text));
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease;
}
.buzz-vizz .bv-date-trigger:hover,
.buzz-vizz .bv-date-trigger.on {
  background: var(--affordance-row-hover, var(--bg-hover));
}
.buzz-vizz .bv-date-trigger-text {
  overflow: hidden;
  text-overflow: ellipsis;
}
.buzz-vizz .bv-date-caret {
  font-size: 9px;
  color: var(--text-subtle, var(--muted));
  flex: none;
}
.buzz-vizz .bv-cal-pop {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  width: 268px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: var(--surface-popover, var(--surface-elevated, var(--bg-raised)));
  border: 1px solid var(--border-standard, var(--border));
  border-radius: var(--radius-row, 1rem);
  box-shadow: var(--shadow-panel, var(--elevation-popover, 0 12px 32px rgba(0, 0, 0, 0.3)));
  z-index: 40;
  font-family: var(--font-sans, var(--sans));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.buzz-vizz .bv-cal-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cal-nav {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--text-subtle, var(--muted));
  font-size: 15px;
  line-height: 1;
}
.buzz-vizz .bv-cal-nav:hover:not(:disabled) {
  background: var(--affordance-row-hover, var(--bg-hover));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cal-nav:disabled {
  opacity: 0.28;
  cursor: default;
}
.buzz-vizz .bv-cal-dow {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  text-align: center;
  font-size: 10.5px;
  font-weight: 500;
  color: var(--text-metadata, var(--muted));
}
.buzz-vizz .bv-cal-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
}
.buzz-vizz .bv-cal-day {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--text-standard, var(--text));
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  transition: background-color 0.1s ease, color 0.1s ease;
}
.buzz-vizz .bv-cal-day.out {
  color: var(--text-metadata, var(--muted));
  opacity: 0.6;
}
.buzz-vizz .bv-cal-day.today:not(.on) {
  border-color: var(--border-prominent, var(--border));
  font-weight: 600;
}
.buzz-vizz .bv-cal-day:hover:not(:disabled):not(.on) {
  background: var(--affordance-row-hover, var(--bg-hover));
}
.buzz-vizz .bv-cal-day.on {
  background: var(--surface-inverse, var(--text));
  color: var(--text-inverse, var(--bg));
  font-weight: 600;
  opacity: 1;
}
.buzz-vizz .bv-cal-day:disabled {
  opacity: 0.24;
  cursor: default;
}
.buzz-vizz .bv-cal-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--border-standard, var(--border));
}
.buzz-vizz .bv-cal-quick {
  flex: 1;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-capsule, 999px);
  background: var(--affordance-subtle, var(--bg-hover));
  color: var(--text-standard, var(--text));
  font-family: var(--font-sans, var(--sans));
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}
.buzz-vizz .bv-cal-quick:hover:not(:disabled) {
  background: var(--affordance-subtle-hover, var(--bg-active));
}
.buzz-vizz .bv-cal-quick:disabled {
  opacity: 0.38;
  cursor: default;
}

/* ─── Buzz Vizz Trace (24-Hour Bare Gestural Plates: Score · Dial · Cascade) ─── */
.buzz-vizz .bv-plate-root {
  --pl-paper: #000000;
  --pl-ink: #f2f2f2;
  --pl-soft: rgba(242, 242, 242, 0.56);
  --pl-faint: rgba(242, 242, 242, 0.22);
  --pl-rule: rgba(242, 242, 242, 0.14);
  --pl-agent: #ffd400;
  --pl-cite: #8299b0;
  --pl-now: #ff5a3c;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  height: 100%;
  width: 100%;
  display: flex;
  background: var(--pl-paper);
  color: var(--pl-ink);
  user-select: none;
  -webkit-user-select: none;
}
.buzz-vizz[data-bv-theme="light"] .bv-plate-root {
  --pl-paper: #ffffff;
  --pl-ink: #141414;
  --pl-soft: rgba(20, 20, 20, 0.58);
  --pl-faint: rgba(20, 20, 20, 0.22);
  --pl-rule: rgba(20, 20, 20, 0.14);
  --pl-agent: #b57400;
  --pl-cite: #0969da;
  --pl-now: #d2462f;
}

.buzz-vizz .bv-plate-main {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--pl-paper);
}

.buzz-vizz .bv-type-bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 18px;
  height: 42px;
  border-bottom: 1px solid var(--pl-rule);
  background: var(--pl-paper);
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  overflow-x: auto;
  scrollbar-width: none;
}
.buzz-vizz .bv-type-bar::-webkit-scrollbar {
  display: none;
}
.buzz-vizz .bv-type-bar-label {
  flex: none;
  font-family: var(--mono);
  font-size: 10.5px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--pl-soft);
}
.buzz-vizz .bv-type-bar-items {
  display: flex;
  align-items: center;
  gap: 6px;
}
.buzz-vizz .bv-type-btn {
  appearance: none;
  border: 0;
  border-radius: var(--radius-capsule, 999px);
  background: transparent;
  color: var(--pl-soft);
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  height: 28px;
  padding: 0 11px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, color 120ms ease;
}
.buzz-vizz .bv-type-btn:hover {
  background: var(--affordance-subtle-hover, color-mix(in srgb, var(--pl-ink) 8%, transparent));
  color: var(--pl-ink);
}
.buzz-vizz .bv-type-btn.on {
  background: var(--affordance-selected, color-mix(in srgb, var(--pl-ink) 14%, transparent));
  color: var(--pl-ink);
  font-weight: 600;
}
.buzz-vizz .bv-type-btn.empty {
  opacity: 0.42;
}
.buzz-vizz .bv-type-btn-count {
  font-family: var(--mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  opacity: 0.68;
}
.buzz-vizz .bv-type-bar-redact {
  margin-left: auto;
  flex: none;
  font-family: var(--mono);
  font-size: 10.5px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--pl-now);
  white-space: nowrap;
}

.buzz-vizz .bv-plate-stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  width: 100%;
  overflow: hidden;
  background: var(--pl-paper);
}

.buzz-vizz .bv-plate-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  cursor: crosshair;
  touch-action: none;
}
.buzz-vizz .bv-plate-canvas.has-hit {
  cursor: pointer;
}
.buzz-vizz .bv-plate-canvas.is-loading {
  opacity: 0;
  pointer-events: none;
}

.buzz-vizz .bv-plate-note-tr {
  position: absolute;
  top: 10px;
  right: 16px;
  z-index: 4;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--pl-soft);
}
.buzz-vizz .bv-plate-loading {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}

.buzz-vizz .bv-plate-find {
  position: absolute;
  top: 10px;
  right: 16px;
  z-index: 6;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 5px 8px;
  background: var(--pl-paper);
  border: 1px solid var(--pl-faint);
}
.buzz-vizz .bv-plate-find-input {
  width: 240px;
  background: transparent;
  border: none;
  border-bottom: 1px solid var(--pl-faint);
  color: var(--pl-ink);
  font-family: var(--mono);
  font-size: 11px;
  padding: 2px 4px;
  outline: none;
}
.buzz-vizz .bv-plate-find-input:focus {
  border-bottom-color: var(--pl-ink);
}
.buzz-vizz .bv-plate-find-err {
  flex-basis: 100%;
  font-family: var(--mono);
  font-size: 10px;
  color: var(--pl-now);
}

.buzz-vizz .bv-plate-empty {
  position: absolute;
  left: 50%;
  top: 46%;
  transform: translate(-50%, -50%);
  pointer-events: none;
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--pl-soft);
  text-align: center;
}

/* Pure loading step: crisp 24-hour slice progress bar */
.buzz-vizz .bv-plate-loader {
  position: absolute;
  left: 50%;
  top: 47%;
  transform: translate(-50%, -50%);
  z-index: 6;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: min(440px, calc(100% - 48px));
  pointer-events: none;
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-plate-loader-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 500;
  color: var(--pl-ink);
}
.buzz-vizz .bv-plate-loader-slices {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 3px;
  width: 100%;
}
.buzz-vizz .bv-plate-slice {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.buzz-vizz .bv-plate-slice-bar {
  display: block;
  width: 100%;
  height: 3px;
  background: var(--pl-rule);
  transition: background-color 140ms ease, opacity 140ms ease;
}
.buzz-vizz .bv-plate-slice.is-loading .bv-plate-slice-bar {
  background: var(--pl-agent);
  opacity: 0.72;
}
.buzz-vizz .bv-plate-slice.is-done .bv-plate-slice-bar {
  background: var(--pl-ink);
}
.buzz-vizz .bv-plate-slice.is-error .bv-plate-slice-bar {
  background: var(--pl-now);
}
.buzz-vizz .bv-plate-slice-lbl {
  font-size: 9px;
  color: var(--pl-soft);
  opacity: 0.72;
}
.buzz-vizz .bv-plate-slice.is-done .bv-plate-slice-lbl {
  color: var(--pl-ink);
  opacity: 0.84;
}
.buzz-vizz .bv-plate-loader-meta {
  font-size: 10.5px;
  color: var(--pl-soft);
}

/* Bare on-sheet bottom colophon (in flex flow below the canvas so it never overlaps Dial or Cascade) */
.buzz-vizz .bv-plate-colophon {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px 14px;
  flex-wrap: wrap;
  padding: 7px 18px 9px;
  border-top: 1px solid color-mix(in srgb, var(--pl-rule) 75%, transparent);
  background: var(--pl-paper);
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-plate-col-stat strong {
  color: var(--pl-ink);
  font-weight: 600;
}
.buzz-vizz .bv-plate-col-key {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}
.buzz-vizz .bv-plate-key-h {
  color: var(--pl-ink);
  opacity: 0.78;
}
.buzz-vizz .bv-plate-key-a {
  color: var(--pl-agent);
}
.buzz-vizz .bv-plate-key-c {
  color: var(--pl-cite);
}
.buzz-vizz .bv-plate-key-rings {
  border-left: 1px solid var(--pl-rule);
  padding-left: 10px;
  color: var(--pl-soft);
}

/* Coronagraph calendar header, bare date range picker (no boxy button fill), classic ← Back, and high-contrast Every day button */
.buzz-vizz .corona-dates,
.buzz-vizz .corona-dates:hover {
  background: transparent;
  border: 0;
  border-radius: 0;
  padding: 0;
  color: var(--ink);
}
.buzz-vizz .corona-heading-grid {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
}
.buzz-vizz .corona-grid-left {
  display: inline-flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}
.buzz-vizz .corona-back-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px 0 10px;
  border: 1px solid var(--faint);
  border-radius: 999px;
  background: transparent;
  color: var(--ink);
  font-family: var(--font-sans, var(--sans));
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}
.buzz-vizz .corona-back-btn:hover {
  background: color-mix(in srgb, var(--ink) 10%, transparent);
  border-color: var(--soft);
}
.buzz-vizz .corona-back-arrow {
  font-size: 15px;
  line-height: 1;
}
.buzz-vizz .corona-dates-readout {
  display: inline-flex;
  align-items: baseline;
  gap: 10px;
  background: transparent;
  color: var(--ink);
}
.buzz-vizz .corona-dates-readout .corona-dates-v {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-size: 15px;
  font-weight: 500;
  color: var(--ink);
}
.buzz-vizz .corona-dates-readout .corona-dates-n {
  font-size: 12px;
  color: var(--soft);
  opacity: 1;
}
.buzz-vizz .corona-everyday-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--soft);
  border-radius: 999px;
  background: transparent;
  color: var(--ink);
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}
.buzz-vizz .corona-everyday-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ink) 12%, transparent);
  border-color: var(--ink);
}
.buzz-vizz .corona-everyday-btn:disabled {
  color: var(--soft);
  border-color: var(--faint);
  opacity: 0.72;
  cursor: default;
}
.buzz-vizz .corona-cell,
.buzz-vizz .corona-cell:hover,
.buzz-vizz .corona-notes button {
  background: transparent;
  border: 0;
  border-radius: 0;
}
.buzz-vizz .corona-cell,
.buzz-vizz .corona-cell:hover {
  padding: 0;
}
.buzz-vizz .corona-notes button:hover {
  background: color-mix(in srgb, var(--ink) 6%, transparent);
}
.buzz-vizz .bv-plate-key-b {
  color: var(--pl-soft);
}
.buzz-vizz .bv-plate-col-hint {
  opacity: 0.65;
}

/* Bare on-sheet pinned trace caption (museum-plate hairline footer, zero card box) */
.buzz-vizz .bv-plate-caption {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 5;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 9px 18px 11px;
  background: color-mix(in srgb, var(--pl-paper) 94%, transparent);
  border-top: 1px solid var(--pl-rule);
  user-select: text;
  -webkit-user-select: text;
}
.buzz-vizz .bv-plate-caption.hover-preview {
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}
.buzz-vizz .bv-plate-cap-role {
  font-weight: 400;
  color: var(--pl-soft);
}
.buzz-vizz .bv-plate-cap-facts {
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--pl-soft);
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.buzz-vizz .bv-plate-cap-hint {
  margin-left: auto;
  font-family: var(--mono);
  font-size: 10px;
  color: var(--pl-soft);
  opacity: 0.7;
}
.buzz-vizz .bv-plate-cap-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
  font-family: var(--mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-plate-cap-step {
  color: var(--pl-now);
  font-weight: 600;
}
.buzz-vizz .bv-plate-cap-clock {
  color: var(--pl-soft);
}
.buzz-vizz .bv-plate-cap-ch {
  color: var(--pl-cite);
  font-weight: 500;
}
.buzz-vizz .bv-plate-cap-who {
  color: var(--pl-ink);
  font-weight: 600;
}
.buzz-vizz .bv-plate-cap-who.agent {
  color: var(--pl-agent);
}
.buzz-vizz .bv-plate-cap-rel {
  color: var(--pl-soft);
}
.buzz-vizz .bv-plate-cap-rel.cite {
  color: var(--pl-cite);
}
.buzz-vizz .bv-plate-cap-meta {
  color: var(--pl-soft);
  opacity: 0.78;
}
.buzz-vizz .bv-plate-cap-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-plate-inline-btn {
  appearance: none;
  border: none;
  border-radius: 0;
  background: transparent;
  padding: 1px 2px;
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--pl-soft);
  text-decoration: underline;
  text-underline-offset: 3px;
  text-decoration-color: var(--pl-faint);
  cursor: pointer;
}
.buzz-vizz .bv-plate-inline-btn:hover:not(:disabled) {
  background: transparent;
  color: var(--pl-ink);
  text-decoration-color: currentColor;
}
.buzz-vizz .bv-plate-inline-btn.primary {
  color: var(--pl-ink);
  font-weight: 600;
}
.buzz-vizz .bv-plate-inline-btn:disabled {
  opacity: 0.3;
  text-decoration: none;
  cursor: default;
}

.buzz-vizz .bv-plate-cap-body {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-width: 0;
}
.buzz-vizz .bv-plate-cap-text {
  appearance: none;
  border: none;
  border-radius: 0;
  background: transparent;
  padding: 0;
  text-align: left;
  color: var(--pl-ink);
  font-family: var(--sans);
  font-size: 12.5px;
  line-height: 1.42;
  min-width: 0;
  flex: 1 1 auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.buzz-vizz .bv-plate-cap-text:hover {
  background: transparent;
}
.buzz-vizz .bv-plate-cap-text.expanded {
  white-space: pre-wrap;
  overflow: visible;
  max-height: 140px;
  overflow-y: auto;
}
.buzz-vizz .bv-plate-cap-text.preview-only {
  cursor: default;
}

.buzz-vizz .bv-plate-cap-dots {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
}
.buzz-vizz .bv-plate-dot {
  appearance: none;
  width: 7px;
  height: 7px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--pl-faint);
  background: transparent;
  cursor: pointer;
}
.buzz-vizz .bv-plate-dot:hover {
  background: var(--pl-faint);
}
.buzz-vizz .bv-plate-dot.agent {
  border-color: color-mix(in srgb, var(--pl-agent) 65%, transparent);
}
.buzz-vizz .bv-plate-dot.cross {
  border-color: var(--pl-cite);
}
.buzz-vizz .bv-plate-dot.on {
  background: var(--pl-ink);
  border-color: var(--pl-ink);
}
.buzz-vizz .bv-plate-dot.agent.on {
  background: var(--pl-agent);
  border-color: var(--pl-agent);
}

/* ─── Sparse Nostr Linkage Sheet (bare Coronagraph drafting-plate side panel) ─── */
.buzz-vizz .bv-ls {
  flex: 0 0 clamp(360px, 33vw, 460px);
  width: clamp(360px, 33vw, 460px);
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--pl-paper);
  color: var(--pl-ink);
  border-left: 1px solid var(--pl-rule);
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1.45;
  user-select: text;
  -webkit-user-select: text;
  overflow: hidden;
  z-index: 6;
}

.buzz-vizz .bv-ls-head {
  flex: none;
  padding: 12px 16px 12px;
  border-bottom: 1px solid var(--pl-rule);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.buzz-vizz .bv-ls-head-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.buzz-vizz .bv-ls-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  min-width: 0;
}

.buzz-vizz .bv-ls-arch {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--pl-ink);
  white-space: nowrap;
}
.buzz-vizz .bv-ls-arch.type-cross {
  color: var(--pl-cite);
}
.buzz-vizz .bv-ls-arch.type-swarm,
.buzz-vizz .bv-ls-arch.type-agent {
  color: var(--pl-agent);
}
.buzz-vizz .bv-ls-arch-sub {
  font-size: 10.5px;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--pl-soft);
  white-space: nowrap;
}
.buzz-vizz .bv-ls-redact-mark {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.07em;
  color: var(--pl-now);
  border: 1px solid color-mix(in srgb, var(--pl-now) 55%, transparent);
  border-radius: 4px;
  padding: 1px 6px;
  line-height: 1.35;
  flex: none;
}

.buzz-vizz .bv-ls-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
}

.buzz-vizz .bv-ls-step-pos {
  font-size: 11.5px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
  padding: 0 3px;
}

.buzz-vizz .bv-ls-btn {
  appearance: none;
  background: transparent;
  border: 1px solid var(--pl-rule);
  border-radius: 6px;
  color: var(--pl-soft);
  font-family: var(--mono);
  font-size: 11.5px;
  padding: 3px 8px;
  line-height: 1.3;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
.buzz-vizz .bv-ls-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--pl-ink) 7%, transparent);
  color: var(--pl-ink);
  border-color: var(--pl-soft);
}
.buzz-vizz .bv-ls-btn.on {
  background: color-mix(in srgb, var(--pl-ink) 13%, transparent);
  color: var(--pl-ink);
  border-color: var(--pl-soft);
  font-weight: 600;
}
.buzz-vizz .bv-ls-btn.close {
  border-color: transparent;
  font-size: 16px;
  padding: 1px 6px;
  line-height: 1;
}
.buzz-vizz .bv-ls-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

.buzz-vizz .bv-ls-summary {
  margin: 2px 0 2px;
  font-family: var(--font-sans, var(--sans));
  font-size: 14px;
  line-height: 1.55;
  color: var(--pl-soft);
}
.buzz-vizz .bv-ls-slot {
  color: var(--pl-ink);
  font-weight: 600;
  border-bottom: 1px dotted color-mix(in srgb, var(--pl-soft) 55%, transparent);
  padding-bottom: 1px;
}
.buzz-vizz .bv-ls-slot.is-agent {
  color: var(--pl-agent);
  border-bottom-color: color-mix(in srgb, var(--pl-agent) 55%, transparent);
}
.buzz-vizz .bv-ls-slot.is-cross {
  color: var(--pl-cite);
  border-bottom-color: color-mix(in srgb, var(--pl-cite) 55%, transparent);
}

.buzz-vizz .bv-ls-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 12px;
  font-size: 11.5px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}

.buzz-vizz .bv-ls-guide {
  padding: 12px 16px;
  border-bottom: 1px solid var(--pl-rule);
  background: color-mix(in srgb, var(--pl-ink) 4%, transparent);
  font-family: var(--font-sans, var(--sans));
}
.buzz-vizz .bv-ls-guide-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--pl-ink);
  margin-bottom: 8px;
}
.buzz-vizz .bv-ls-guide-list {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.buzz-vizz .bv-ls-guide-list dt {
  margin: 0 0 2px;
}
.buzz-vizz .bv-ls-guide-list dd {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--pl-soft);
}
.buzz-vizz .bv-ls-guide-code {
  font-family: var(--mono);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--pl-ink);
}
.buzz-vizz .bv-ls-guide-code.agent {
  color: var(--pl-agent);
}
.buzz-vizz .bv-ls-guide-code.cite {
  color: var(--pl-cite);
}

.buzz-vizz .bv-ls-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 0 16px;
}

.buzz-vizz .bv-ls-missing {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px dashed var(--pl-rule);
  font-size: 11.5px;
  color: var(--pl-soft);
}

.buzz-vizz .bv-ls-ladder-wrap {
  position: relative;
}

.buzz-vizz .bv-ls-rail {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
  overflow: visible;
  z-index: 2;
}

.buzz-vizz .bv-ls-rail-edge {
  fill: none;
  stroke: var(--pl-ink);
  stroke-width: 1;
  opacity: 0.36;
  transition: opacity 100ms ease, stroke-width 100ms ease;
}
.buzz-vizz .bv-ls-rail-edge.kind-agent {
  stroke: var(--pl-agent);
  opacity: 0.48;
}
.buzz-vizz .bv-ls-rail-edge.kind-cite {
  stroke: var(--pl-cite);
  opacity: 0.72;
}
.buzz-vizz .bv-ls-rail-edge.missing {
  stroke: var(--pl-soft);
  stroke-dasharray: 2 3;
  opacity: 0.5;
}
.buzz-vizz .bv-ls-rail-edge.lit {
  stroke-width: 1.55;
  opacity: 1;
}

.buzz-vizz .bv-ls-rail-node {
  fill: var(--pl-ink);
  stroke: var(--pl-paper);
  stroke-width: 1.25;
}
.buzz-vizz .bv-ls-rail-node.agent {
  fill: var(--pl-agent);
}
.buzz-vizz .bv-ls-rail-ring {
  fill: none;
  stroke: var(--pl-ink);
  stroke-width: 1;
  opacity: 0.45;
}
.buzz-vizz .bv-ls-rail-ring.focus {
  stroke: var(--pl-now);
  stroke-width: 1.25;
  opacity: 0.95;
}

.buzz-vizz .bv-ls-ladder {
  list-style: none;
  margin: 0;
  padding: 0;
}

.buzz-vizz .bv-ls-item {
  border-bottom: 1px solid color-mix(in srgb, var(--pl-rule) 65%, transparent);
}
.buzz-vizz .bv-ls-item:last-child {
  border-bottom: 0;
}

.buzz-vizz .bv-ls-edge {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  padding: 7px 16px 3px 34px;
  font-size: 11.5px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-ls-edge.cross {
  color: var(--pl-cite);
}
.buzz-vizz .bv-ls-edge-glyph {
  opacity: 0.8;
}
.buzz-vizz .bv-ls-edge-meaning {
  font-family: var(--font-sans, var(--sans));
  font-size: 11.5px;
  opacity: 0.72;
}
.buzz-vizz .bv-ls-edge-hop {
  font-weight: 600;
}
.buzz-vizz .bv-ls-edge-dt {
  margin-left: auto;
  opacity: 0.82;
}

.buzz-vizz .bv-ls-row {
  position: relative;
  padding: 7px 16px 10px 16px;
  cursor: pointer;
  border-left: 2px solid transparent;
  transition: background-color 100ms ease, border-color 100ms ease;
}
.buzz-vizz .bv-ls-item.hover .bv-ls-row,
.buzz-vizz .bv-ls-row:hover {
  background: color-mix(in srgb, var(--pl-ink) 4%, transparent);
}
.buzz-vizz .bv-ls-item.focus .bv-ls-row {
  border-left-color: var(--pl-now);
  background: color-mix(in srgb, var(--pl-now) 7%, transparent);
}

.buzz-vizz .bv-ls-row-top {
  display: flex;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
}

.buzz-vizz .bv-ls-idx {
  flex: none;
  width: 22px;
  font-size: 12px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-ls-item.focus .bv-ls-idx {
  color: var(--pl-now);
  font-weight: 700;
}

.buzz-vizz .bv-ls-role-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--pl-ink);
}
.buzz-vizz .bv-ls-role-dot.agent {
  background: var(--pl-agent);
}

.buzz-vizz .bv-ls-actor {
  font-family: var(--font-sans, var(--sans));
  font-size: 14px;
  font-weight: 600;
  color: var(--pl-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-ls-item.agent .bv-ls-actor {
  color: var(--pl-agent);
}

.buzz-vizz .bv-ls-ch {
  font-size: 12px;
  color: var(--pl-soft);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.buzz-vizz .bv-ls-time {
  margin-left: auto;
  flex: none;
  font-size: 12px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}

.buzz-vizz .bv-ls-row-proto {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  padding-left: 29px;
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--pl-soft);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-ls-kind {
  color: var(--pl-ink);
  opacity: 0.82;
}
.buzz-vizz .bv-ls-id {
  opacity: 0.76;
}
.buzz-vizz .bv-ls-sep {
  opacity: 0.42;
}
.buzz-vizz .bv-ls-shape {
  color: var(--pl-ink);
  opacity: 0.9;
}

.buzz-vizz .bv-ls-row-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 9px;
  padding-left: 29px;
  margin-top: 4px;
  font-size: 11px;
  color: var(--pl-soft);
  opacity: 0.82;
}
.buzz-vizz .bv-ls-tag.accent {
  color: var(--pl-agent);
  opacity: 1;
}

.buzz-vizz .bv-ls-peek {
  margin: 7px 0 2px 29px;
  padding: 6px 10px;
  border-left: 2px solid var(--pl-rule);
  font-family: var(--font-sans, var(--sans));
  font-size: 13px;
  line-height: 1.5;
  color: var(--pl-ink);
  opacity: 0.92;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 116px;
  overflow-y: auto;
}

.buzz-vizz .bv-ls-foot {
  flex: none;
  border-top: 1px solid var(--pl-rule);
  padding: 11px 16px 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  background: var(--pl-paper);
}

.buzz-vizz .bv-ls-specimens {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.buzz-vizz .bv-ls-specimen {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
}
.buzz-vizz .bv-ls-specimen-ch {
  color: var(--pl-ink);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-ls-specimen-meta {
  color: var(--pl-soft);
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.buzz-vizz .bv-ls-foot-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid color-mix(in srgb, var(--pl-rule) 65%, transparent);
}

@media (max-width: 900px) {
  .buzz-vizz .bv-plate-root.has-reader {
    flex-direction: column;
  }
  .buzz-vizz .bv-ls {
    flex: 0 0 46%;
    width: 100%;
    height: 46%;
    border-left: none;
    border-top: 1px solid var(--pl-rule);
  }
}

/* Unified Bottom-Right Stage Mute / Unmute Control across all audio visualizations */
.buzz-vizz .bv-stage-mute {
  position: absolute;
  right: 24px;
  bottom: 22px;
  z-index: 5;
  display: inline-flex;
  align-items: center;
  pointer-events: none;
  contain: layout style;
  transform: translateZ(0);
}
.buzz-vizz.bv-compact .bv-stage-mute,
.buzz-vizz .bv-metal-stage.is-compact .bv-stage-mute {
  right: 14px;
  bottom: 14px;
}
.buzz-vizz .bv-stage-mute-btn {
  pointer-events: auto;
  appearance: none;
  border: 0;
  background: transparent;
  padding: 7px;
  margin: -7px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: rgba(204, 220, 246, 0.44);
  cursor: pointer;
  transition: color 180ms ease;
}
.buzz-vizz .bv-stage-mute-btn.is-on {
  color: rgba(232, 242, 255, 0.78);
}
.buzz-vizz .bv-stage-mute-btn:hover,
.buzz-vizz .bv-stage-mute-btn:focus-visible {
  color: rgba(248, 251, 255, 0.98);
}
.buzz-vizz .bv-stage-mute-btn:focus-visible {
  outline: 2px solid var(--border-focus, var(--accent));
  outline-offset: 2px;
}
.buzz-vizz[data-bv-theme="light"] .bv-stage-mute-btn,
.buzz-vizz .bv-stage-mute.is-light .bv-stage-mute-btn {
  color: rgba(26, 36, 52, 0.44);
}
.buzz-vizz[data-bv-theme="light"] .bv-stage-mute-btn.is-on,
.buzz-vizz .bv-stage-mute.is-light .bv-stage-mute-btn.is-on {
  color: rgba(18, 28, 44, 0.82);
}
.buzz-vizz[data-bv-theme="light"] .bv-stage-mute-btn:hover,
.buzz-vizz[data-bv-theme="light"] .bv-stage-mute-btn:focus-visible,
.buzz-vizz .bv-stage-mute.is-light .bv-stage-mute-btn:hover,
.buzz-vizz .bv-stage-mute.is-light .bv-stage-mute-btn:focus-visible {
  color: #0c121d;
}
.buzz-vizz .bv-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 720px) {
  .buzz-vizz .bv-plate-col-hint {
    display: none;
  }
}
`;

const GALLERY_CSS = `
/* Observation Platform & Watch-Sized Tufte Small Multiples Gallery */
.buzz-vizz .bv-nav-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}
.buzz-vizz .bv-home-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px 0 4px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-subtle, var(--muted));
  font-family: var(--bv-font-display);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-home-btn:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-home-btn:focus-visible,
.buzz-vizz .bv-view-btn:focus-visible,
.buzz-vizz .bv-cta-primary:focus-visible,
.buzz-vizz .bv-cta-secondary:focus-visible,
.buzz-vizz .bv-cta-ghost:focus-visible,
.buzz-vizz .bv-gal-tile:focus-visible {
  outline: 2px solid var(--border-focus, var(--accent));
  outline-offset: 2px;
}
.buzz-vizz .bv-view-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  padding: 0 11px;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid var(--border-standard, var(--border));
  background: transparent;
  color: var(--text-standard, var(--text));
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  flex: none;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-view-btn:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  border-color: var(--border-prominent, var(--border));
}
.buzz-vizz .bv-bar .bv-view-btn {
  height: 26px;
  padding: 0 9px;
  gap: 5px;
  font-size: 11px;
}
.buzz-vizz .bv-close-btn {
  color: var(--text-subtle, var(--muted));
}
.buzz-vizz .bv-close-btn:hover {
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cache-toast {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-inset, var(--bg));
  color: var(--text-subtle, var(--muted));
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  white-space: nowrap;
}
.buzz-vizz .bv-fh-pill.fallback {
  color: var(--text-standard, var(--text));
  border-color: var(--border-standard, var(--border));
  background: transparent;
}
.buzz-vizz .bv-fh-pill.fallback:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  border-color: var(--border-prominent, var(--border));
}
.buzz-vizz .bv-fh-pill.fallback .bv-fh-dot {
  background: var(--affordance-prominent, var(--accent));
}

/* MoMA Museum Gallery & Watch-Sized Small Multiples */
.buzz-vizz .bv-gal {
  --gal-ink: var(--text-standard, #f2f2f2);
  --gal-agent: #ffd400;
  --gal-cite: #8299b0;
  --gal-face: var(--surface-inset, var(--bg));
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  background: var(--surface-panel, var(--bg));
  color: var(--text-standard, var(--text));
}
.buzz-vizz[data-bv-theme="light"] .bv-gal {
  --gal-ink: var(--text-standard, #141414);
  --gal-agent: #b57400;
  --gal-cite: #0969da;
}
.buzz-vizz .bv-gal-inner {
  width: 100%;
  max-width: 980px;
  flex: 1 0 auto;
  margin: 0 auto;
  padding: 40px 44px 32px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
}

/* Architectural Masthead + Refined Inline Observation Bar */
.buzz-vizz .bv-gal-masthead {
  flex: none;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px 20px;
  flex-wrap: wrap;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--border-standard, var(--border));
}
.buzz-vizz .bv-gal-brand {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-right: auto;
}
.buzz-vizz .bv-gal-title {
  margin: 0;
  font-family: var(--bv-font-display);
  font-size: 22px;
  font-weight: 500;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  line-height: 1.15;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-gal-lede {
  margin: 0;
  font-family: var(--bv-font-display);
  font-size: 12px;
  letter-spacing: 0.03em;
  line-height: 1.45;
  color: var(--text-subtle, var(--muted));
}

.buzz-vizz .bv-gal-controls {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-gal-notice {
  margin-top: 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-elevated, var(--bg-raised));
  color: var(--text-standard, var(--text));
  font-size: 12px;
  line-height: 1.45;
}
.buzz-vizz .bv-gal-notice.error {
  border-color: color-mix(in srgb, var(--warn) 38%, var(--border-standard, var(--border)));
  background: color-mix(in srgb, var(--warn) 9%, var(--surface-elevated, var(--bg-raised)));
}
.buzz-vizz .bv-gal-notice-copy {
  flex: 1 1 240px;
  min-width: 0;
  color: var(--text-subtle, var(--muted));
}
.buzz-vizz .bv-gal-notice-copy strong {
  color: var(--text-standard, var(--text));
  font-weight: 600;
}
.buzz-vizz .bv-gal-notice-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.buzz-vizz .bv-gal-bar {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 0;
  border: 0;
  background: transparent;
}
.buzz-vizz .bv-gal-status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  letter-spacing: 0.01em;
  color: var(--text-subtle, var(--muted));
}
.buzz-vizz .bv-gal-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
  background: var(--text-metadata, var(--muted));
}
.buzz-vizz .bv-gal-bar.tone-live .bv-gal-dot {
  background: var(--icon-success, var(--ok));
}
.buzz-vizz .bv-gal-bar.tone-live .bv-gal-status-label {
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-gal-bar.tone-busy .bv-gal-dot {
  background: var(--warn);
  animation: corona-pulse 1.2s ease-in-out infinite;
}
.buzz-vizz .bv-gal-bar.tone-fallback .bv-gal-dot {
  background: var(--affordance-prominent, var(--accent));
}
.buzz-vizz .bv-gal-bar-sep {
  width: 1px;
  height: 14px;
  background: var(--border-standard, var(--border));
  opacity: 0.8;
  flex: none;
}
.buzz-vizz .bv-gal-bar-actions {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-cta-primary,
.buzz-vizz .bv-cta-secondary,
.buzz-vizz .bv-cta-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
}
.buzz-vizz .bv-cta-primary {
  padding: 0 13px;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid transparent;
  background: var(--surface-inverse, var(--text));
  color: var(--text-inverse, var(--bg));
  font-weight: 600;
}
.buzz-vizz .bv-cta-primary:hover {
  opacity: 0.86;
}
.buzz-vizz .bv-cta-secondary {
  padding: 0 12px;
  border-radius: var(--radius-capsule, 999px);
  border: 1px solid var(--border-standard, var(--border));
  background: transparent;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cta-secondary:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  border-color: var(--border-prominent, var(--border));
}
.buzz-vizz .bv-cta-link {
  padding: 0 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-metadata, var(--muted));
}
.buzz-vizz .bv-cta-link:hover:not(:disabled) {
  background: transparent;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-cta-link:focus-visible {
  outline: 2px solid var(--border-focus, var(--accent));
  outline-offset: 2px;
}
.buzz-vizz .bv-cta-link:disabled {
  opacity: 0.45;
  cursor: default;
}

/* Eye-Level Gallery Wall — Activated Negative Space */
.buzz-vizz .bv-gal-wall {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px 0 68px;
  contain: layout style;
}

/* Watch-Sized Small Multiples Hung with Museum Breathing Room */
.buzz-vizz .bv-gal-grid {
  width: 100%;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: flex-start;
  gap: 40px 30px;
}
.buzz-vizz .bv-gal-tile {
  width: 152px;
  flex: 0 0 152px;
  display: flex;
  flex-direction: column;
  gap: 13px;
  text-align: left;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--text-standard, var(--text));
  cursor: pointer;
  contain: layout style;
}
.buzz-vizz .bv-gal-tile:hover,
.buzz-vizz .bv-gal-tile:active {
  background: transparent;
}
.buzz-vizz .bv-gal-dial {
  width: 152px;
  height: 152px;
  border-radius: 0;
  border: 1px solid var(--border-standard, var(--border));
  background: var(--gal-face);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  contain: strict;
  transform: translateZ(0);
  transition: border-color 0.1s ease;
}
.buzz-vizz .bv-gal-tile:hover .bv-gal-dial,
.buzz-vizz .bv-gal-tile:focus-visible .bv-gal-dial {
  border-color: var(--border-prominent, var(--text));
}
.buzz-vizz .bv-gal-svg {
  width: 100%;
  height: 100%;
  display: block;
}
.buzz-vizz .bv-gal-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 0 2px;
}
.buzz-vizz .bv-gal-tile-title {
  font-family: var(--bv-font-display);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-gal-tile-sub {
  font-family: var(--bv-font-display);
  font-size: 11.5px;
  letter-spacing: 0.015em;
  line-height: 1.42;
  color: var(--text-subtle, var(--muted));
}

/* Quiet Exhibition Colophon Anchoring the Bottom Edge */
.buzz-vizz .bv-gal-colophon {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px 20px;
  flex-wrap: wrap;
  padding-top: 16px;
  border-top: 1px solid var(--border-standard, var(--border));
  font-family: var(--bv-font-tech);
  font-size: 10.5px;
  letter-spacing: 0.06em;
  color: var(--text-metadata, var(--muted));
}
.buzz-vizz .bv-gal-colophon-left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.buzz-vizz .bv-gal-colophon-tag {
  text-transform: uppercase;
  letter-spacing: 0.12em;
}
.buzz-vizz .bv-gal-colophon-sep {
  opacity: 0.45;
}
.buzz-vizz .bv-gal-colophon-host {
  font-family: var(--bv-font-tech);
  letter-spacing: 0.03em;
  opacity: 0.85;
}
.buzz-vizz .bv-gal-colophon-detail {
  font-family: var(--bv-font-display);
  font-size: 11px;
  letter-spacing: 0.025em;
  color: var(--text-metadata, var(--muted));
}
@container bv-shell (max-width: 600px) {
  .buzz-vizz .bv-gal-inner {
    padding: 22px 18px 24px;
  }
  .buzz-vizz .bv-gal-masthead {
    align-items: flex-start;
    padding-bottom: 14px;
    gap: 12px;
  }
  .buzz-vizz .bv-gal-brand {
    order: 1;
    flex: 1 1 auto;
    margin-right: 0;
  }
  .buzz-vizz .bv-gal-masthead > .bv-view-btn {
    order: 2;
    align-self: flex-start;
  }
  .buzz-vizz .bv-gal-controls {
    order: 2;
    width: 100%;
    justify-content: space-between;
  }
  .buzz-vizz .bv-gal-bar {
    order: 3;
    flex: 1 0 100%;
  }
  .buzz-vizz .bv-gal-title {
    font-size: 20px;
  }
  .buzz-vizz .bv-gal-wall {
    padding: 28px 0 40px;
  }
  .buzz-vizz .bv-gal-grid {
    gap: 24px 18px;
  }
  .buzz-vizz .bv-gal-tile {
    width: 132px;
    flex: 0 0 132px;
  }
  .buzz-vizz .bv-gal-dial {
    width: 132px;
    height: 132px;
  }
}

/* Immediate-start CSS-only small-multiple watch-face motion for all home thumbnails */
@keyframes bv-gal-pulse-kf {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.58; }
}
@keyframes bv-gal-rain-kf {
  0% { transform: translateY(0); }
  50% { transform: translateY(3.6px); }
  100% { transform: translateY(0); }
}
@keyframes bv-gal-pin-kf {
  0% { opacity: 0.72; }
  35% { opacity: 1; }
  75% { opacity: 0.25; }
  100% { opacity: 0.72; }
}
@keyframes bv-gal-type-kf {
  0%, 100% { transform: scale(1); opacity: 0.9; }
  38% { transform: scale(1.1); opacity: 1; }
  72% { transform: scale(0.92); opacity: 0.72; }
}
@keyframes bv-gal-corona-sweep-kf {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@keyframes bv-gal-corona-inner-kf {
  0%, 100% { transform: scale(1); opacity: 0.92; }
  45% { transform: scale(1.06); opacity: 1; }
  78% { transform: scale(0.96); opacity: 0.8; }
}
@keyframes bv-gal-corona-outer-kf {
  0%, 100% { transform: scale(1); }
  45% { transform: scale(1.036); }
  78% { transform: scale(0.985); }
}
@keyframes bv-gal-bob-kf {
  0%, 100% { transform: translateY(0); }
  45% { transform: translateY(-3.4px); }
}
@keyframes bv-gal-tether-kf {
  0%, 100% { transform: scaleY(1); opacity: 0.44; }
  45% { transform: scaleY(1.11); opacity: 0.7; }
}
@keyframes bv-gal-ripple-kf {
  0% { transform: scale(0.84); opacity: 0.62; }
  100% { transform: scale(1.72); opacity: 0; }
}
@keyframes bv-gal-trace-flow-kf {
  0% { stroke-dashoffset: 6; }
  100% { stroke-dashoffset: -120; }
}
@keyframes bv-gal-handoff-flow-kf {
  0% { stroke-dashoffset: 6; }
  100% { stroke-dashoffset: -126; }
}
@keyframes bv-gal-node-kf {
  0%, 100% { transform: scale(1); opacity: 0.88; }
  30% { transform: scale(1.28); opacity: 1; }
  65% { transform: scale(0.92); opacity: 0.74; }
}
@keyframes bv-gal-now-scan-kf {
  0%, 100% { transform: translateX(0); opacity: 0.56; }
  45% { transform: translateX(2.4px); opacity: 0.92; }
}

/* Gallery thumbnails are static at rest (zero CPU-rasterized SVG work on WKWebView's
   shared main thread) and play immediately on hover/focus with zero delay or card jump. */
.buzz-vizz .bv-gal-type-a,
.buzz-vizz .bv-gal-type-b,
.buzz-vizz .bv-gal-type-c,
.buzz-vizz .bv-gal-type-d {
  transform-box: fill-box;
  transform-origin: center;
}
.buzz-vizz .bv-gal-corona-sweep,
.buzz-vizz .bv-gal-corona-inner,
.buzz-vizz .bv-gal-corona-outer {
  transform-box: view-box;
  transform-origin: 60px 60px;
}
.buzz-vizz .bv-gal-tether-a,
.buzz-vizz .bv-gal-tether-b,
.buzz-vizz .bv-gal-tether-c {
  transform-box: fill-box;
  transform-origin: 50% 100%;
}
.buzz-vizz .bv-gal-ripple-a,
.buzz-vizz .bv-gal-ripple-b,
.buzz-vizz .bv-gal-node-a,
.buzz-vizz .bv-gal-node-b,
.buzz-vizz .bv-gal-node-c {
  transform-box: fill-box;
  transform-origin: center;
}
@keyframes bv-gal-spin-kf {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pulse {
  animation: bv-gal-pulse-kf 1.8s cubic-bezier(0.22, 0.85, 0.36, 1) infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-rain {
  animation: bv-gal-rain-kf 1.8s cubic-bezier(0.25, 0.8, 0.45, 1) infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-rain-slow {
  animation: bv-gal-rain-kf 2.4s cubic-bezier(0.25, 0.8, 0.45, 1) infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pin-a {
  animation: bv-gal-pin-kf 1.4s ease-out infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pin-b {
  animation: bv-gal-pin-kf 1.7s ease-out -0.65s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-type-a {
  animation: bv-gal-type-kf 1.7s cubic-bezier(0.22, 0.85, 0.36, 1) infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-type-b {
  animation: bv-gal-type-kf 2.0s cubic-bezier(0.22, 0.85, 0.36, 1) -0.55s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-type-c {
  animation: bv-gal-type-kf 1.6s cubic-bezier(0.22, 0.85, 0.36, 1) -0.95s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-type-d {
  animation: bv-gal-type-kf 2.2s cubic-bezier(0.22, 0.85, 0.36, 1) -1.3s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-corona-sweep {
  animation: bv-gal-corona-sweep-kf 6s linear infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-corona-inner {
  animation: bv-gal-corona-inner-kf 2.2s cubic-bezier(0.22, 0.85, 0.36, 1) infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-corona-outer {
  animation: bv-gal-corona-outer-kf 2.8s cubic-bezier(0.22, 0.85, 0.36, 1) -0.8s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-bob-a {
  animation: bv-gal-bob-kf 1.8s cubic-bezier(0.22, 0.85, 0.36, 1) infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-bob-b {
  animation: bv-gal-bob-kf 2.0s cubic-bezier(0.22, 0.85, 0.36, 1) -0.6s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-bob-c {
  animation: bv-gal-bob-kf 2.2s cubic-bezier(0.22, 0.85, 0.36, 1) -1.2s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-tether-a {
  animation: bv-gal-tether-kf 1.8s cubic-bezier(0.22, 0.85, 0.36, 1) infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-tether-b {
  animation: bv-gal-tether-kf 2.0s cubic-bezier(0.22, 0.85, 0.36, 1) -0.6s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-tether-c {
  animation: bv-gal-tether-kf 2.2s cubic-bezier(0.22, 0.85, 0.36, 1) -1.2s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-ripple-a {
  animation: bv-gal-ripple-kf 1.8s ease-out infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-ripple-b {
  animation: bv-gal-ripple-kf 1.8s ease-out -0.9s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-trace-flow {
  stroke-dasharray: 26 100;
  animation: bv-gal-trace-flow-kf 1.8s linear infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-handoff-a {
  stroke-dasharray: 32 100;
  animation: bv-gal-handoff-flow-kf 2.0s linear -0.55s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-handoff-b {
  stroke-dasharray: 32 100;
  animation: bv-gal-handoff-flow-kf 2.3s linear -1.25s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-node-a {
  animation: bv-gal-node-kf 1.8s ease-out infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-node-b {
  animation: bv-gal-node-kf 1.8s ease-out -0.6s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-node-c {
  animation: bv-gal-node-kf 1.8s ease-out -1.2s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-spin-slow {
  animation: bv-gal-spin-kf 12s linear infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-now-scan {
  animation: bv-gal-now-scan-kf 1.8s cubic-bezier(0.22, 0.85, 0.36, 1) infinite;
}

@media (prefers-reduced-motion: reduce) {
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-spin-slow,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pulse,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-rain,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-rain-slow,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pin-a,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pin-b,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-type-a,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-type-b,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-type-c,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-type-d,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-corona-sweep,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-corona-inner,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-corona-outer,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-bob-a,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-bob-b,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-bob-c,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-tether-a,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-tether-b,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-tether-c,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-ripple-a,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-ripple-b,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-trace-flow,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-handoff-a,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-handoff-b,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-node-a,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-node-b,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-node-c,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-now-scan {
    animation: none;
  }
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-trace-flow,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-handoff-a,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-handoff-b {
    stroke-dasharray: none;
    stroke-dashoffset: 0;
  }
}

/* Stream — continuous fanfold stream printout */
.buzz-vizz .bv-str-controls {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-str-stage {
  --str-bed: #0d0d0e;
  --str-card: #1f2021;
  --str-ink: #e8e6dd;
  --str-btn-ink: #121213;
  --str-muted: rgba(216, 213, 204, 0.64);
  --str-surface: rgba(25, 25, 27, 0.94);
  --str-hairline: rgba(216, 213, 204, 0.22);
  --str-hole: #dddad0;
  --str-hole-ring: rgba(216, 213, 204, 0.32);
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--str-bed);
  color: var(--str-ink);
}
.buzz-vizz[data-bv-theme="light"] .bv-str-stage {
  --str-bed: #ffffff;
  --str-card: #e8e6dd;
  --str-ink: #3f423d;
  --str-btn-ink: #e8e6dd;
  --str-muted: rgba(63, 66, 61, 0.64);
  --str-surface: rgba(232, 230, 221, 0.96);
  --str-hairline: rgba(63, 66, 61, 0.28);
  --str-hole: #262729;
  --str-hole-ring: rgba(63, 66, 61, 0.18);
  background: var(--str-bed);
}
.buzz-vizz .bv-str-canvas {
  display: block;
  width: 100%;
  height: 100%;
}
.buzz-vizz .bv-str-col-tip {
  position: absolute;
  top: 60px;
  transform: translateX(-50%);
  width: 312px;
  max-width: calc(100% - 24px);
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 13px;
  border-radius: 3px;
  border: 1px solid var(--str-hairline);
  background: var(--str-surface);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.34);
  color: var(--str-ink);
  pointer-events: none;
  z-index: 4;
}
.buzz-vizz .bv-str-col-tip-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-family: var(--bv-font-tech);
}
.buzz-vizz .bv-str-col-tip-kind {
  padding: 1px 6px;
  border-radius: 2px;
  border: 1px solid var(--str-hairline);
  color: var(--str-ink);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  white-space: nowrap;
}
.buzz-vizz .bv-str-col-tip-name {
  font-family: var(--bv-font-display);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.08em;
  line-height: 1.3;
  text-transform: uppercase;
  color: var(--str-ink);
  white-space: normal;
  word-break: break-word;
}
.buzz-vizz .bv-str-col-tip-group {
  margin-left: auto;
  font-family: var(--bv-font-display);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.16em;
  color: var(--str-muted);
  white-space: nowrap;
}
.buzz-vizz .bv-str-col-tip-desc {
  font-family: var(--bv-font-display);
  font-size: 11.5px;
  letter-spacing: 0.015em;
  line-height: 1.42;
  color: var(--str-ink);
  opacity: 0.88;
}
.buzz-vizz .bv-str-col-tip-stats {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 5px;
  border-top: 1px solid var(--str-hairline);
  font-family: var(--bv-font-tech);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.04em;
  color: var(--str-muted);
}
.buzz-vizz .bv-str-col-tip-stats strong {
  color: var(--str-ink);
  font-weight: 600;
}
.buzz-vizz .bv-str-quiet {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  max-width: calc(100% - 32px);
  padding: 10px 18px;
  border-radius: 3px;
  border: 1px solid var(--str-hairline);
  background: var(--str-surface);
  text-align: center;
  pointer-events: none;
  user-select: none;
}
.buzz-vizz .bv-str-quiet-title {
  font-family: var(--bv-font-display);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--str-ink);
}
.buzz-vizz .bv-str-quiet-roll {
  position: relative;
  overflow: hidden;
  min-height: 15px;
}
.buzz-vizz .bv-str-quiet-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: var(--bv-font-tech);
  font-size: 10.5px;
  letter-spacing: 0.03em;
  color: var(--str-muted);
  animation: bv-str-roll-in 240ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.buzz-vizz .bv-str-quiet-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--str-muted);
  flex: none;
  opacity: 0.7;
  animation: bv-str-quiet-pulse 1.8s ease-in-out infinite;
}
@keyframes bv-str-roll-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@keyframes bv-str-quiet-pulse {
  0%, 100% {
    opacity: 0.32;
  }
  50% {
    opacity: 0.85;
  }
}
@media (prefers-reduced-motion: reduce) {
  .buzz-vizz .bv-str-quiet-line,
  .buzz-vizz .bv-str-quiet-dot {
    animation: none;
  }
}
.buzz-vizz .bv-str-key {
  position: absolute;
  left: 16px;
  bottom: 14px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 11px;
  border-radius: 3px;
  border: 1px solid var(--str-hairline);
  background: var(--str-surface);
  font-family: var(--bv-font-tech);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.05em;
  color: var(--str-muted);
  pointer-events: auto;
  user-select: none;
  z-index: 4;
}
.buzz-vizz .bv-str-pause {
  all: unset;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 2px;
  border: 1px solid var(--str-hairline);
  font-family: var(--bv-font-tech);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--str-ink);
  background: transparent;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}
.buzz-vizz .bv-str-pause:hover,
.buzz-vizz .bv-str-pause:focus-visible {
  border-color: var(--str-ink);
}
.buzz-vizz .bv-str-pause.on {
  background: var(--str-ink);
  border-color: var(--str-ink);
  color: var(--str-btn-ink);
}
.buzz-vizz .bv-str-jump {
  all: unset;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 7px;
  border-radius: 2px;
  border: 1px solid var(--str-ink);
  font-family: var(--bv-font-tech);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--str-btn-ink);
  background: var(--str-ink);
  transition: opacity 120ms ease;
}
.buzz-vizz .bv-str-jump:hover,
.buzz-vizz .bv-str-jump:focus-visible {
  opacity: 0.86;
}
.buzz-vizz .bv-str-jump-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}
.buzz-vizz .bv-str-jump-lag {
  opacity: 0.72;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-str-stat {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.buzz-vizz .bv-str-stat strong {
  font-weight: 600;
  color: var(--str-ink);
}
.buzz-vizz .bv-str-sep {
  opacity: 0.4;
}
.buzz-vizz .bv-str-swatch {
  display: inline-block;
  flex: none;
  background: var(--str-hole);
  box-shadow: inset 0 0 0 0.75px var(--str-hole-ring);
}
.buzz-vizz .bv-str-swatch.human {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.buzz-vizz .bv-str-swatch.agent {
  width: 5px;
  height: 8px;
  border-radius: 0;
}
.buzz-vizz .bv-str-card {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  max-width: min(560px, calc(100% - 36px));
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 14px;
  border-radius: 3px;
  border: 1px solid var(--str-hairline);
  background: var(--str-surface);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.34);
  font-family: var(--bv-font-tech);
  font-size: 11px;
  color: var(--str-ink);
  pointer-events: none;
  z-index: 5;
}
.buzz-vizz .bv-str-card.pinned {
  min-width: min(360px, calc(100% - 36px));
  gap: 7px;
  padding: 11px 15px;
  border-color: var(--str-ink);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.44);
  pointer-events: auto;
  user-select: text;
}
.buzz-vizz .bv-str-card-top {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-str-card-close {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--str-hairline);
  border-radius: 2px;
  background: transparent;
  color: var(--str-ink);
  font-family: var(--bv-font-tech);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
.buzz-vizz .bv-str-card-close:hover {
  background: rgba(128, 128, 128, 0.14);
}
.buzz-vizz .bv-str-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 6px;
  border-radius: 2px;
  border: 1px solid var(--str-hairline);
  font-family: var(--bv-font-display);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--str-ink);
}
.buzz-vizz .bv-str-author {
  font-family: var(--bv-font-display);
  font-weight: 600;
  letter-spacing: 0.03em;
  color: var(--str-ink);
}
.buzz-vizz .bv-str-owner {
  color: var(--str-muted);
  font-size: 10.5px;
}
.buzz-vizz .bv-str-meta {
  color: var(--str-muted);
  font-size: 10px;
  letter-spacing: 0.04em;
}
.buzz-vizz .bv-str-body {
  font-family: var(--bv-font-display);
  font-size: 12px;
  letter-spacing: 0.01em;
  line-height: 1.42;
  color: var(--str-ink);
  opacity: 0.92;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 120px;
  overflow-y: auto;
}
.buzz-vizz .bv-str-body.full {
  max-height: 220px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-word;
  padding: 6px 0 2px;
  border-top: 1px solid var(--str-hairline);
}
.buzz-vizz .bv-str-card-meta-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding-top: 5px;
  border-top: 1px solid var(--str-hairline);
  font-family: var(--bv-font-tech);
  font-size: 9.5px;
  letter-spacing: 0.03em;
  color: var(--str-muted);
}
.buzz-vizz .bv-str-card-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 4px;
}
.buzz-vizz .bv-str-card-btn {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 9px;
  border-radius: 2px;
  border: 1px solid var(--str-hairline);
  background: transparent;
  color: var(--str-ink);
  font-family: var(--bv-font-display);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  cursor: pointer;
}
.buzz-vizz .bv-str-card-btn:hover {
  border-color: var(--str-ink);
  background: rgba(128, 128, 128, 0.12);
}
.buzz-vizz .bv-str-card-btn.primary {
  background: var(--str-ink);
  border-color: var(--str-ink);
  color: var(--str-btn-ink);
}
.buzz-vizz .bv-str-card-btn.primary:hover {
  opacity: 0.88;
}
.buzz-vizz .bv-str-hint {
  font-family: var(--bv-font-display);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--str-muted);
}

/* ---- Rain & Metal WebGPU live-stream visualizations ---- */
.buzz-vizz .bv-rain,
.buzz-vizz .bv-rain-stage {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-height: 360px;
  overflow: hidden;
  background: #04060c;
  color: #e6eefc;
  user-select: none;
  -webkit-user-select: none;
  outline: none;
}
.buzz-vizz .bv-rain.light {
  background: #dce2e6;
  color: #1c2732;
}
.buzz-vizz .bv-rain-canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: crosshair;
  touch-action: none;
  contain: strict;
}
.buzz-vizz .bv-metal-stage {
  display: flex;
  align-items: center;
  justify-content: center;
  background: #000000;
  transition: background-color 240ms ease;
}
.buzz-vizz .bv-res-frame {
  position: relative;
  flex: none;
  max-width: 100%;
  max-height: 100%;
  aspect-ratio: 16 / 9;
}
.buzz-vizz .bv-metal-stage .bv-rain-canvas {
  cursor: default;
  background: transparent;
}
.buzz-vizz .bv-rain-controls {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.buzz-vizz .bv-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  height: 28px;
  box-sizing: border-box;
  border-radius: 6px;
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-panel, var(--bg));
}
.buzz-vizz .bv-seg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 9px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle, var(--muted));
  font-family: var(--bv-font-tech);
  font-size: 11px;
  letter-spacing: 0.04em;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.buzz-vizz .bv-seg-btn:hover {
  background: var(--affordance-row-hover, var(--bg-hover));
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-seg-btn.is-active {
  background: var(--surface-elevated, var(--bg-active));
  color: var(--text-standard, var(--text));
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
}
.buzz-vizz .bv-btn.is-active {
  background: var(--affordance-selected, var(--bg-active));
  color: var(--text-standard, var(--text));
  font-weight: 600;
}
.buzz-vizz .bv-rain-error {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: rgba(6, 10, 18, 0.92);
  color: #e6eefc;
  font-size: 13px;
  padding: 28px;
  text-align: center;
}
.buzz-vizz .bv-rain-error-kicker {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.16em;
  color: rgba(196, 214, 242, 0.56);
}
.buzz-vizz .bv-rain-error-title {
  font-weight: 500;
  font-size: 15px;
  letter-spacing: -0.01em;
}
.buzz-vizz .bv-rain-error-body {
  margin: 0;
  max-width: 360px;
  font-size: 12.5px;
  line-height: 1.5;
  color: rgba(196, 214, 242, 0.72);
}
.buzz-vizz .bv-rain-error-btn {
  margin-top: 6px;
  appearance: none;
  background: transparent;
  border: 1px solid rgba(210, 224, 248, 0.24);
  border-radius: 6px;
  padding: 6px 14px;
  font-size: 12px;
  color: #e6eefc;
  cursor: pointer;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.buzz-vizz .bv-rain-error-btn:hover {
  border-color: rgba(210, 224, 248, 0.48);
  background: rgba(210, 224, 248, 0.08);
}
.buzz-vizz .bv-rain-hud {
  position: absolute;
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  pointer-events: none;
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 11px;
  color: rgba(230, 238, 252, 0.88);
}
.buzz-vizz .bv-rain-hud-tl {
  top: 14px;
  left: 16px;
  right: 16px;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}
.buzz-vizz .bv-rain-hud-br {
  right: 16px;
  bottom: 14px;
  padding: 6px 11px;
  border-radius: 10px;
  background: rgba(7, 11, 20, 0.84);
  border: 1px solid rgba(180, 210, 255, 0.14);
}
.buzz-vizz .bv-rain-whisper,
.buzz-vizz .bv-rain-meta {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 6px 11px;
  border-radius: 10px;
  background: rgba(7, 11, 20, 0.84);
  border: 1px solid rgba(180, 210, 255, 0.14);
  color: rgba(230, 238, 252, 0.88);
  max-width: min(640px, 100%);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.buzz-vizz .bv-rain-legend {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 5px 10px;
  border-radius: 9px;
  background: rgba(7, 11, 20, 0.82);
  border: 1px solid rgba(180, 210, 255, 0.11);
  color: rgba(215, 226, 245, 0.80);
  font-size: 10px;
}
.buzz-vizz .bv-rain-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.buzz-vizz .bv-rain-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  display: inline-block;
  flex: none;
}
.buzz-vizz .bv-rain-dot.is-typing { background: #38e8ff; }
.buzz-vizz .bv-rain-dot.is-agent { background: #f5b942; }
.buzz-vizz .bv-rain-dot.is-presence { background: #6aa0ff; }
.buzz-vizz .bv-rain-dot.is-huddle { background: #ff5488; }
.buzz-vizz .bv-rain-dot.is-private { background: #a86bff; }
.buzz-vizz .bv-rain-dot.is-message { background: #edf2ff; }
.buzz-vizz .bv-rain-dot.is-artifact { background: #38a8ff; }
.buzz-vizz .bv-rain-dot.is-reaction { background: #ff8b2b; }
.buzz-vizz .bv-rain-dot.is-status { background: #ffd266; }
.buzz-vizz .bv-mix-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: rgba(215, 226, 245, 0.72);
  transition: color 0.35s ease, text-shadow 0.35s ease;
}
.buzz-vizz .bv-mix-chip b {
  font-weight: 600;
  color: rgba(235, 243, 255, 0.92);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-mix-chip.is-lit {
  color: #ffffff;
  text-shadow: 0 0 10px rgba(180, 220, 255, 0.75);
}
.buzz-vizz .bv-rain-sep {
  opacity: 0.35;
}
.buzz-vizz .bv-rain-hw {
  opacity: 0.65;
}

/* ==========================================================================
   Resonator — Whisper Abstract-Art HUD, Soft Hover Tooltip & About Overlay
   (Zero backdrop-filter on live layers to keep Retina WKWebView at 60 FPS)
   ========================================================================== */
@keyframes bvResPulse {
  0%, 100% { opacity: 0.95; transform: scale(1); }
  50% { opacity: 0.35; transform: scale(0.8); }
}
@keyframes bvAboutIn {
  from { opacity: 0; transform: translateY(8px) scale(0.985); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

/* Top-Left: Buzz Mark + Quiet Title + Micro Pulse Wave + Single Redacted Line */
.buzz-vizz .bv-res-tl {
  position: absolute;
  top: 22px;
  left: 24px;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 13px;
  width: min(390px, calc(100% - 140px));
  max-width: min(390px, calc(100% - 140px));
  pointer-events: none;
  z-index: 4;
  contain: layout style;
  transform: translateZ(0);
}
.buzz-vizz .bv-res-brand {
  flex: none;
  display: block;
  opacity: 0.92;
}
.buzz-vizz .bv-metal-stage .bv-res-brand .art-logo-fill {
  fill: #eef4ff;
}
.buzz-vizz .bv-res-brand-rule {
  width: 1px;
  height: 32px;
  flex: none;
  background: linear-gradient(
    180deg,
    rgba(215, 232, 255, 0.05) 0%,
    rgba(215, 232, 255, 0.3) 50%,
    rgba(215, 232, 255, 0.05) 100%
  );
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-brand-rule {
  height: 26px;
}
.buzz-vizz .bv-res-tl-stack {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.buzz-vizz .bv-res-idbar {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 10px;
  letter-spacing: 0.2em;
  color: rgba(236, 244, 255, 0.86);
}
.buzz-vizz .bv-res-beacon {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #f4f8ff;
  box-shadow: 0 0 9px rgba(210, 232, 255, 0.9);
  animation: bvResPulse 2.4s ease-in-out infinite;
}
.buzz-vizz .bv-res-idbar strong {
  font-weight: 500;
  color: rgba(244, 248, 255, 0.92);
}
.buzz-vizz .bv-res-wave {
  width: 112px;
  height: 22px;
  overflow: visible;
  opacity: 0.85;
  contain: strict;
  transform: translateZ(0);
}
.buzz-vizz .bv-res-wave-base {
  stroke: rgba(210, 228, 255, 0.12);
  stroke-width: 1;
}
.buzz-vizz .bv-res-wave-line {
  fill: none;
  stroke: rgba(236, 244, 255, 0.88);
  stroke-width: 1.25;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.buzz-vizz .bv-res-latest {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  font-size: 11.5px;
  color: rgba(226, 236, 252, 0.72);
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.95);
}
.buzz-vizz .bv-res-latest-pip {
  width: 2px;
  height: 11px;
  border-radius: 1px;
  flex: none;
  background: var(--lane-col, #f0f4ff);
  box-shadow: 0 0 8px var(--lane-col, #f0f4ff);
}
.buzz-vizz .bv-res-latest-text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Top-Right: Minimal About Trigger (bare architectural text matching top-left HUD) */
.buzz-vizz .bv-res-tr {
  position: absolute;
  top: 24px;
  right: 24px;
  display: flex;
  align-items: center;
  z-index: 5;
  contain: layout style;
  transform: translateZ(0);
}
.buzz-vizz .bv-res-about-btn {
  pointer-events: auto;
  appearance: none;
  border: 0;
  background: transparent;
  padding: 5px 2px;
  margin: -5px -2px;
  position: relative;
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: rgba(220, 234, 255, 0.58);
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.9);
  cursor: pointer;
  transition: color 180ms ease;
}
.buzz-vizz .bv-res-about-btn::after {
  content: "";
  position: absolute;
  left: 2px;
  right: 4px;
  bottom: 1px;
  height: 1px;
  background: rgba(232, 244, 255, 0.45);
  opacity: 0;
  transform: scaleX(0.6);
  transform-origin: center;
  transition: opacity 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.buzz-vizz .bv-res-about-btn:hover,
.buzz-vizz .bv-res-about-btn:focus-visible,
.buzz-vizz .bv-res-about-btn.is-active {
  color: rgba(246, 250, 255, 0.96);
  outline: none;
}
.buzz-vizz .bv-res-about-btn:hover::after,
.buzz-vizz .bv-res-about-btn:focus-visible::after,
.buzz-vizz .bv-res-about-btn.is-active::after {
  opacity: 1;
  transform: scaleX(1);
}

/* Bottom-Left: Live Event Telemetry (6-Band Equalizer + Events/sec Counter) */
.buzz-vizz .bv-res-bl {
  position: absolute;
  left: 24px;
  bottom: 20px;
  z-index: 5;
  display: inline-flex;
  align-items: center;
  gap: 14px;
  pointer-events: none;
  contain: layout style;
  transform: translateZ(0);
}
.buzz-vizz .bv-res-bl-rule {
  width: 1px;
  height: 26px;
  flex: none;
  background: linear-gradient(
    180deg,
    rgba(215, 232, 255, 0.05) 0%,
    rgba(215, 232, 255, 0.28) 50%,
    rgba(215, 232, 255, 0.05) 100%
  );
}
.buzz-vizz .bv-res-eq {
  pointer-events: auto;
  display: inline-flex;
  align-items: flex-end;
  gap: 8px;
  padding: 7px 11px 6px;
  border-radius: 6px;
  border: 1px solid rgba(215, 232, 255, 0.12);
  background: rgba(6, 9, 16, 0.72);
}
.buzz-vizz .bv-res-eq-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  width: 30px;
  cursor: pointer;
  opacity: 0.78;
  transition: opacity 180ms ease;
}
.buzz-vizz .bv-res-eq-col:hover,
.buzz-vizz .bv-res-eq-col.is-lit {
  opacity: 1;
}
.buzz-vizz .bv-res-eq-track {
  position: relative;
  width: 4px;
  height: 26px;
  border-radius: 2px;
  background: rgba(215, 232, 255, 0.1);
  overflow: hidden;
}
.buzz-vizz .bv-res-eq-fill {
  position: absolute;
  inset: 0;
  border-radius: 2px;
  background: var(--lane-col, #f0f4ff);
  opacity: 0.72;
  transform-origin: bottom;
  transform: scaleY(0.08);
  transition: transform 130ms ease-out;
}
.buzz-vizz .bv-res-eq-col.is-lit .bv-res-eq-fill {
  opacity: 1;
}
.buzz-vizz .bv-res-eq-label {
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  font-size: 9.5px;
  color: rgba(206, 222, 246, 0.66);
  letter-spacing: 0.01em;
  transition: color 180ms ease;
}
.buzz-vizz .bv-res-eq-col.is-lit .bv-res-eq-label,
.buzz-vizz .bv-res-eq-col:hover .bv-res-eq-label {
  color: #f4f8ff;
}

.buzz-vizz .bv-res-tempo {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  min-width: 175px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  white-space: nowrap;
}
.buzz-vizz .bv-res-rate-num {
  font-family: "SF Pro Display", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
  font-size: 28px;
  font-weight: 200;
  letter-spacing: -0.03em;
  color: rgba(242, 247, 255, 0.88);
  font-variant-numeric: tabular-nums;
  text-shadow: 0 1px 14px rgba(0, 0, 0, 0.9);
}
.buzz-vizz .bv-res-rate-unit {
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  font-size: 11px;
  letter-spacing: 0.04em;
  color: rgba(196, 214, 242, 0.56);
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.9);
}

/* Editorial Plain-English About Overlay (zero boxed callouts) */
.buzz-vizz .bv-about-backdrop {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(3, 5, 10, 0.82);
}
.buzz-vizz .bv-about-sheet {
  width: min(680px, 100%);
  max-height: 100%;
  overflow-y: auto;
  padding: 24px 28px 20px;
  border-radius: 4px;
  border: 1px solid rgba(215, 232, 255, 0.14);
  background: rgba(8, 11, 18, 0.96);
  box-shadow: 0 28px 72px rgba(0, 0, 0, 0.78);
  color: #e8f0fc;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  animation: bvAboutIn 190ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.buzz-vizz .bv-about-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 15px;
  border-bottom: 1px solid rgba(215, 232, 255, 0.10);
}
.buzz-vizz .bv-about-kicker {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9.5px;
  letter-spacing: 0.2em;
  color: rgba(185, 212, 248, 0.62);
  margin-bottom: 5px;
}
.buzz-vizz .bv-about-title {
  margin: 0;
  font-family: "SF Pro Display", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
  font-size: 20px;
  font-weight: 300;
  letter-spacing: -0.02em;
  color: #f6faff;
}
.buzz-vizz .bv-about-close {
  appearance: none;
  border: 0;
  background: transparent;
  padding: 5px 2px;
  margin: -5px -2px;
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: rgba(210, 226, 250, 0.64);
  cursor: pointer;
  transition: color 180ms ease;
}
.buzz-vizz .bv-about-close:hover,
.buzz-vizz .bv-about-close:focus-visible {
  color: #ffffff;
  outline: none;
}

.buzz-vizz .bv-about-body {
  display: grid;
  grid-template-columns: 1.12fr 1fr;
  gap: 28px;
  margin-top: 18px;
}
@media (max-width: 680px) {
  .buzz-vizz .bv-about-body {
    grid-template-columns: 1fr;
    gap: 20px;
  }
}
.buzz-vizz .bv-about-story > p {
  margin: 0;
  font-size: 13px;
  line-height: 1.58;
  color: rgba(224, 234, 248, 0.86);
}
.buzz-vizz .bv-about-rule {
  height: 1px;
  margin: 16px 0 14px;
  background: rgba(215, 232, 255, 0.09);
}
.buzz-vizz .bv-about-notes {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.buzz-vizz .bv-about-note {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.buzz-vizz .bv-about-note-label {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: rgba(185, 210, 245, 0.56);
}
.buzz-vizz .bv-about-note p {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: rgba(214, 226, 244, 0.78);
}
.buzz-vizz .bv-about-note strong {
  color: #f0f6ff;
  font-weight: 500;
}

.buzz-vizz .bv-about-legend {
  display: flex;
  flex-direction: column;
  padding-left: 24px;
  border-left: 1px solid rgba(215, 232, 255, 0.09);
}
@media (max-width: 680px) {
  .buzz-vizz .bv-about-legend {
    padding-left: 0;
    border-left: 0;
    padding-top: 16px;
    border-top: 1px solid rgba(215, 232, 255, 0.09);
  }
}
.buzz-vizz .bv-about-sec {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: rgba(185, 210, 245, 0.56);
  margin-bottom: 10px;
}
.buzz-vizz .bv-about-row {
  display: grid;
  grid-template-columns: 10px 96px 1fr;
  align-items: center;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px solid rgba(215, 232, 255, 0.06);
}
.buzz-vizz .bv-about-row:last-child {
  border-bottom: 0;
}
.buzz-vizz .bv-about-swatch {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--lane-col, #f0f4ff);
  box-shadow: 0 0 8px var(--lane-col, #f0f4ff);
}
.buzz-vizz .bv-about-lane-name {
  font-size: 12px;
  font-weight: 500;
  color: #f2f7ff;
}
.buzz-vizz .bv-about-lane-desc {
  font-size: 11.5px;
  color: rgba(196, 214, 240, 0.68);
  text-align: right;
}

/* Compact panel adaptation */
.buzz-vizz .bv-metal-stage.is-compact .bv-res-tl {
  top: 12px;
  left: 12px;
  gap: 10px;
  width: min(390px, calc(100% - 92px));
  max-width: min(390px, calc(100% - 92px));
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-latest {
  font-size: 11px;
  gap: 6px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-tr {
  top: 12px;
  right: 12px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-bl {
  left: 12px;
  bottom: 12px;
  max-width: calc(100% - 56px);
  gap: 8px 10px;
  flex-wrap: wrap-reverse;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-eq {
  gap: 5px;
  padding: 5px 8px 4px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-eq-col {
  width: 28px;
  gap: 4px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-eq-track {
  width: 3.5px;
  height: 20px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-eq-label {
  font-size: 9px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-bl-rule {
  height: 20px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-tempo {
  min-width: 0;
  gap: 5px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-wave {
  width: 72px;
  height: 18px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-rate-num {
  font-size: 20px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-rate-unit {
  font-size: 10.5px;
}

/* Resonator Light Mode — Archival Sumi-Ink on Gallery Alabaster */
.buzz-vizz .bv-metal-stage.is-light {
  background: #f6f5f2;
  color: #161d29;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-brand {
  opacity: 0.9;
  filter: none;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-brand .art-logo-fill {
  fill: #18202c;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-brand-rule,
.buzz-vizz .bv-metal-stage.is-light .bv-res-bl-rule {
  background: linear-gradient(
    180deg,
    rgba(22, 30, 44, 0.04) 0%,
    rgba(22, 30, 44, 0.24) 50%,
    rgba(22, 30, 44, 0.04) 100%
  );
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-idbar {
  color: rgba(20, 28, 42, 0.84);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-beacon {
  background: #1b2638;
  box-shadow: 0 0 7px rgba(24, 38, 64, 0.35);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-idbar strong {
  color: rgba(16, 22, 34, 0.92);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-wave-base {
  stroke: rgba(22, 32, 48, 0.14);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-wave-line {
  stroke: rgba(20, 28, 44, 0.84);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-latest {
  color: rgba(24, 34, 50, 0.72);
  text-shadow: 0 1px 8px rgba(246, 245, 242, 0.92);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-latest-pip {
  box-shadow: none;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-about-btn {
  color: rgba(24, 34, 50, 0.58);
  text-shadow: 0 1px 8px rgba(246, 245, 242, 0.92);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-about-btn::after {
  background: rgba(20, 30, 46, 0.45);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-about-btn:hover,
.buzz-vizz .bv-metal-stage.is-light .bv-res-about-btn:focus-visible,
.buzz-vizz .bv-metal-stage.is-light .bv-res-about-btn.is-active {
  color: rgba(12, 18, 28, 0.96);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq {
  border-color: rgba(22, 32, 48, 0.12);
  background: rgba(250, 249, 246, 0.82);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq-track {
  background: rgba(22, 32, 48, 0.10);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq-col.is-lit .bv-res-eq-fill {
  opacity: 1;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq-label {
  color: rgba(28, 38, 54, 0.66);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq-col.is-lit .bv-res-eq-label,
.buzz-vizz .bv-metal-stage.is-light .bv-res-eq-col:hover .bv-res-eq-label {
  color: #101826;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-rate-num {
  color: rgba(18, 26, 40, 0.88);
  text-shadow: 0 1px 10px rgba(246, 245, 242, 0.92);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-rate-unit {
  color: rgba(34, 46, 66, 0.56);
  text-shadow: 0 1px 8px rgba(246, 245, 242, 0.92);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-backdrop {
  background: rgba(236, 234, 228, 0.76);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-sheet {
  border-color: rgba(22, 32, 48, 0.14);
  background: rgba(251, 250, 247, 0.97);
  box-shadow: 0 24px 64px rgba(18, 26, 40, 0.16);
  color: #1a2230;
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-head {
  border-bottom-color: rgba(22, 32, 48, 0.10);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-kicker {
  color: rgba(38, 52, 74, 0.62);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-title {
  color: #101826;
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-close {
  color: rgba(28, 40, 58, 0.64);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-close:hover,
.buzz-vizz .bv-metal-stage.is-light .bv-about-close:focus-visible {
  color: #0b111c;
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-story > p {
  color: rgba(24, 34, 50, 0.86);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-rule {
  background: rgba(22, 32, 48, 0.09);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-note-label,
.buzz-vizz .bv-metal-stage.is-light .bv-about-sec {
  color: rgba(38, 52, 74, 0.60);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-note p {
  color: rgba(28, 40, 58, 0.78);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-legend {
  border-left-color: rgba(22, 32, 48, 0.09);
}
@media (max-width: 680px) {
  .buzz-vizz .bv-metal-stage.is-light .bv-about-legend {
    border-top-color: rgba(22, 32, 48, 0.09);
  }
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-row {
  border-bottom-color: rgba(22, 32, 48, 0.07);
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-swatch {
  box-shadow: none;
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-lane-name {
  color: #121a28;
}
.buzz-vizz .bv-metal-stage.is-light .bv-about-lane-desc {
  color: rgba(38, 52, 74, 0.68);
}
.buzz-vizz .bv-metal-stage.is-light .bv-rain-error {
  background: rgba(246, 245, 240, 0.94);
  color: #1c2638;
}
.buzz-vizz .bv-metal-stage.is-light .bv-rain-error-kicker {
  color: rgba(38, 52, 74, 0.56);
}
.buzz-vizz .bv-metal-stage.is-light .bv-rain-error-body {
  color: rgba(38, 52, 74, 0.72);
}
.buzz-vizz .bv-metal-stage.is-light .bv-rain-error-btn {
  border-color: rgba(28, 38, 56, 0.22);
  color: #1c2638;
}
.buzz-vizz .bv-metal-stage.is-light .bv-rain-error-btn:hover {
  border-color: rgba(28, 38, 56, 0.44);
  background: rgba(28, 38, 56, 0.06);
}

/* ==========================================================================
   RESONATOR CLICK-TO-PAUSE FIELD INTERPRETER OVERLAY (HUD-NATIVE)
   Uses the exact architectural HUD grammar of Resonator: bare monospace indices,
   whisper optical hairlines, translucent bottom-left readout matching bv-res-eq,
   and integrated top-left/top-right HUD state.
   ========================================================================== */
@keyframes bvInterpIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
.buzz-vizz .bv-metal-stage.is-interpreting .bv-res-tl,
.buzz-vizz .bv-metal-stage.is-interpreting .bv-res-tr,
.buzz-vizz .bv-metal-stage.is-interpreting .bv-stage-mute {
  z-index: 12;
}
.buzz-vizz .bv-metal-stage.is-interpreting .bv-res-wave {
  display: none;
}
.buzz-vizz .bv-metal-stage.is-interpreting .bv-res-beacon {
  background: #f5be4f;
  box-shadow: 0 0 8px rgba(245, 190, 79, 0.55);
  animation: none;
}
.buzz-vizz .bv-res-paused-flag {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9.5px;
  font-weight: 500;
  letter-spacing: 0.2em;
  color: rgba(245, 198, 102, 0.84);
  margin-left: 2px;
}
.buzz-vizz .bv-res-resume-btn {
  color: rgba(240, 246, 255, 0.86);
}
.buzz-vizz .bv-metal-stage.is-interpreting .bv-res-bl {
  opacity: 0;
  pointer-events: none;
  transition: opacity 160ms ease;
}

.buzz-vizz .bv-res-interp {
  position: absolute;
  inset: 0;
  z-index: 9;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(2, 5, 11, 0.18);
  animation: bvInterpIn 180ms ease-out;
}
.buzz-vizz .bv-res-interp-plate {
  position: relative;
  flex: none;
  max-width: 100%;
  max-height: 100%;
}
.buzz-vizz .bv-res-interp-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.buzz-vizz .bv-res-interp-affinity {
  stroke: rgba(210, 228, 255, 0.2);
  stroke-width: 0.8;
  stroke-dasharray: 2 5;
  pointer-events: none;
}
.buzz-vizz .bv-res-interp-bridge {
  pointer-events: none;
}
.buzz-vizz .bv-res-interp-bridge path {
  fill: none;
  stroke: var(--lane-col, #f0f4ff);
  stroke-opacity: 0.08;
  stroke-width: 0.8;
}
.buzz-vizz .bv-res-interp-bridge.is-hot path {
  stroke-opacity: 0.62;
  stroke-width: 1.05;
}
.buzz-vizz .bv-res-interp-bridge circle {
  fill: var(--lane-col, #f0f4ff);
  fill-opacity: 0.9;
}
.buzz-vizz .bv-res-interp-region {
  cursor: pointer;
}
.buzz-vizz .bv-res-interp-fill {
  fill: var(--reg-col, #f0f4ff);
  fill-opacity: 0;
  transition: fill-opacity 160ms ease;
}
.buzz-vizz .bv-res-interp-region:hover .bv-res-interp-fill {
  fill-opacity: 0.03;
}
.buzz-vizz .bv-res-interp-region.is-selected .bv-res-interp-fill {
  fill-opacity: 0.05;
}
.buzz-vizz .bv-res-interp-ring {
  fill: none;
  stroke: rgba(212, 228, 252, 0.14);
  stroke-width: 0.75;
  stroke-dasharray: 1.5 4.5;
  transition: stroke-opacity 160ms ease, stroke-width 160ms ease;
}
.buzz-vizz .bv-res-interp-region.is-active .bv-res-interp-ring {
  stroke: var(--reg-col, #e4eeff);
  stroke-opacity: 0.3;
  stroke-width: 0.85;
  stroke-dasharray: 3 4;
}
.buzz-vizz .bv-res-interp-region.is-related .bv-res-interp-ring {
  stroke: rgba(226, 238, 255, 0.42);
  stroke-opacity: 0.45;
  stroke-dasharray: 2.5 3.5;
}
.buzz-vizz .bv-res-interp-region.is-selected .bv-res-interp-ring {
  stroke: var(--reg-col, #f4f8ff);
  stroke-opacity: 0.82;
  stroke-width: 1.1;
  stroke-dasharray: none;
}
.buzz-vizz .bv-res-interp-ticks line {
  stroke: var(--reg-col, #f4f8ff);
  stroke-width: 0.95;
  stroke-opacity: 0.78;
}
.buzz-vizz .bv-res-interp-dot {
  fill: var(--lane-col, #f0f4ff);
  fill-opacity: 0.2;
  pointer-events: none;
}
.buzz-vizz .bv-res-interp-dot.is-selected-ev {
  fill-opacity: 0.65;
}
.buzz-vizz .bv-res-interp-dot.is-selected-ev.is-hero {
  fill-opacity: 0.92;
}
.buzz-vizz .bv-res-interp-dot.is-fresh {
  fill-opacity: 1;
}

/* Bare Monospace HUD Neighborhood Indices (zero pill capsules) */
.buzz-vizz .bv-res-interp-tags {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.buzz-vizz .bv-res-interp-tag {
  pointer-events: auto;
  position: absolute;
  transform: translate(-50%, -50%);
  appearance: none;
  border: 0;
  background: transparent;
  padding: 4px 5px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: rgba(202, 218, 244, 0.46);
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9.5px;
  font-weight: 500;
  letter-spacing: 0.14em;
  line-height: 1;
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.95), 0 0 18px rgba(0, 0, 0, 0.88);
  cursor: pointer;
  white-space: nowrap;
  transition: color 150ms ease, opacity 150ms ease;
}
.buzz-vizz .bv-res-interp-tag::after {
  content: "";
  position: absolute;
  left: 5px;
  right: 5px;
  bottom: 0;
  height: 1px;
  background: var(--reg-col, rgba(232, 244, 255, 0.7));
  opacity: 0;
  transform: scaleX(0.5);
  transform-origin: center;
  transition: opacity 150ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
.buzz-vizz .bv-res-interp-tag:hover,
.buzz-vizz .bv-res-interp-tag:focus-visible {
  color: rgba(246, 250, 255, 0.96);
  outline: none;
}
.buzz-vizz .bv-res-interp-tag:hover::after,
.buzz-vizz .bv-res-interp-tag.is-selected::after {
  opacity: 0.85;
  transform: scaleX(1);
}
.buzz-vizz .bv-res-interp-tag.is-active {
  color: rgba(232, 242, 255, 0.8);
}
.buzz-vizz .bv-res-interp-tag.is-selected {
  color: #ffffff;
  z-index: 3;
}
.buzz-vizz .bv-res-interp-tag-pip {
  width: 2px;
  height: 9px;
  border-radius: 1px;
  background: var(--reg-col, #f0f4ff);
  box-shadow: 0 0 6px var(--reg-col, #f0f4ff);
  flex: none;
}
.buzz-vizz .bv-res-interp-tag-num {
  font-variant-numeric: tabular-nums;
  opacity: 0.68;
}

/* Bottom-Left HUD Neighborhood Readout (styled identically to bv-res-eq) */
.buzz-vizz .bv-res-interp-hud {
  position: absolute;
  left: 24px;
  bottom: 20px;
  width: min(352px, calc(100% - 88px));
  max-height: min(312px, calc(100% - 110px));
  z-index: 12;
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 12px 14px 11px;
  border-radius: 6px;
  border: 1px solid rgba(215, 232, 255, 0.12);
  background: rgba(6, 9, 16, 0.90);
  color: #eaf1ff;
  overflow: hidden;
}
.buzz-vizz .bv-res-interp-hud-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex: none;
}
.buzz-vizz .bv-res-interp-hud-id {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.buzz-vizz .bv-res-interp-hud-kicker {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: rgba(242, 247, 255, 0.92);
}
.buzz-vizz .bv-res-interp-hud-sub {
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  font-size: 11px;
  color: rgba(196, 214, 242, 0.62);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.buzz-vizz .bv-res-interp-hud-chans {
  color: rgba(232, 241, 255, 0.86);
}
.buzz-vizz .bv-res-interp-hud-right {
  display: inline-flex;
  align-items: baseline;
  gap: 10px;
  flex: none;
}
.buzz-vizz .bv-res-interp-hud-count {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
}
.buzz-vizz .bv-res-interp-hud-num {
  font-family: "SF Pro Display", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
  font-size: 21px;
  font-weight: 200;
  letter-spacing: -0.025em;
  line-height: 1;
  color: rgba(242, 247, 255, 0.9);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-res-interp-hud-unit {
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  font-size: 10px;
  letter-spacing: 0.03em;
  color: rgba(196, 214, 242, 0.52);
}
.buzz-vizz .bv-res-interp-step {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding-left: 8px;
  border-left: 1px solid rgba(215, 232, 255, 0.12);
}
.buzz-vizz .bv-res-interp-step-btn {
  appearance: none;
  border: 0;
  background: transparent;
  padding: 2px 5px;
  color: rgba(206, 222, 246, 0.56);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  transition: color 140ms ease;
}
.buzz-vizz .bv-res-interp-step-btn:hover,
.buzz-vizz .bv-res-interp-step-btn:focus-visible {
  color: #ffffff;
  outline: none;
}

/* Hairline Signal Mix Spectrum */
.buzz-vizz .bv-res-interp-mix {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: none;
}
.buzz-vizz .bv-res-interp-mix-bar {
  display: flex;
  gap: 1.5px;
  height: 2px;
  border-radius: 1px;
  overflow: hidden;
  background: rgba(215, 232, 255, 0.08);
}
.buzz-vizz .bv-res-interp-mix-items {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
}
.buzz-vizz .bv-res-interp-mix-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  font-size: 10px;
  color: rgba(216, 230, 250, 0.74);
}
.buzz-vizz .bv-res-interp-mix-item.is-muted {
  color: rgba(186, 206, 236, 0.52);
}
.buzz-vizz .bv-res-interp-mix-item strong {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: rgba(242, 247, 255, 0.9);
}
.buzz-vizz .bv-res-interp-mix-pip {
  width: 2px;
  height: 8px;
  border-radius: 1px;
  background: var(--lane-col, #f0f4ff);
  flex: none;
}

/* Bare Inline Causal Links Strip */
.buzz-vizz .bv-res-interp-links {
  display: flex;
  align-items: baseline;
  gap: 9px;
  padding-top: 7px;
  border-top: 1px solid rgba(215, 232, 255, 0.08);
  flex: none;
}
.buzz-vizz .bv-res-interp-links-label {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9px;
  font-weight: 500;
  letter-spacing: 0.16em;
  color: rgba(186, 206, 236, 0.5);
  flex: none;
}
.buzz-vizz .bv-res-interp-peers {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  min-width: 0;
}
.buzz-vizz .bv-res-interp-peer {
  appearance: none;
  border: 0;
  background: transparent;
  padding: 1px 0;
  position: relative;
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  color: rgba(226, 238, 255, 0.8);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  font-size: 10.5px;
  cursor: pointer;
  transition: color 140ms ease;
}
.buzz-vizz .bv-res-interp-peer::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 1px;
  background: rgba(232, 244, 255, 0.45);
  opacity: 0;
  transition: opacity 140ms ease;
}
.buzz-vizz .bv-res-interp-peer:hover,
.buzz-vizz .bv-res-interp-peer:focus-visible {
  color: #ffffff;
  outline: none;
}
.buzz-vizz .bv-res-interp-peer:hover::after,
.buzz-vizz .bv-res-interp-peer:focus-visible::after {
  opacity: 1;
}
.buzz-vizz .bv-res-interp-peer-idx {
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: rgba(244, 248, 255, 0.94);
}
.buzz-vizz .bv-res-interp-peer-kind {
  color: rgba(196, 214, 242, 0.64);
}

/* Recent Events Ticker (exact bv-res-latest pip + text language) */
.buzz-vizz .bv-res-interp-feed {
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  min-height: 0;
  max-height: 142px;
  padding-top: 6px;
  border-top: 1px solid rgba(215, 232, 255, 0.08);
  padding-right: 2px;
}
.buzz-vizz .bv-res-interp-ev {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 4.5px 0;
  border-bottom: 1px solid rgba(215, 232, 255, 0.055);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
  font-size: 11px;
}
.buzz-vizz .bv-res-interp-ev:last-of-type {
  border-bottom: none;
}
.buzz-vizz .bv-res-interp-ev-pip {
  width: 2px;
  height: 10px;
  border-radius: 1px;
  background: var(--lane-col, #f0f4ff);
  box-shadow: 0 0 6px var(--lane-col, #f0f4ff);
  flex: none;
}
.buzz-vizz .bv-res-interp-ev-label {
  color: rgba(236, 243, 255, 0.88);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-res-interp-ev-kind {
  color: rgba(192, 212, 242, 0.56);
  white-space: nowrap;
  flex: none;
}
.buzz-vizz .bv-res-interp-ev-ago {
  margin-left: auto;
  font-family: "SF Mono", ui-monospace, Menlo, monospace;
  font-size: 9px;
  color: rgba(182, 202, 234, 0.48);
  font-variant-numeric: tabular-nums;
  flex: none;
}
.buzz-vizz .bv-res-interp-feed-foot {
  padding-top: 5px;
  font-size: 10px;
  color: rgba(182, 202, 234, 0.48);
}
.buzz-vizz .bv-res-interp-empty-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.buzz-vizz .bv-res-interp-empty {
  margin: 2px 0 0;
  font-size: 11px;
  line-height: 1.45;
  color: rgba(196, 214, 242, 0.62);
}

/* Compact Side-Panel & Narrow Viewport Layout */
.buzz-vizz .bv-metal-stage.is-compact .bv-res-interp-hud {
  left: 12px;
  right: 12px;
  bottom: 12px;
  width: auto;
  max-height: 46%;
  padding: 10px 12px 9px;
  gap: 7px;
}
.buzz-vizz .bv-metal-stage.is-compact .bv-res-interp-feed {
  max-height: 108px;
}
@media (max-width: 680px) {
  .buzz-vizz .bv-res-interp-hud {
    left: 14px;
    right: 14px;
    bottom: 14px;
    width: auto;
    max-height: 46%;
  }
}

/* Field Interpreter — Archival Alabaster & Sumi-Ink Light Mode */
.buzz-vizz .bv-metal-stage.is-light.is-interpreting .bv-res-beacon {
  background: #b57206;
  box-shadow: 0 0 7px rgba(181, 114, 6, 0.35);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-paused-flag {
  color: rgba(168, 102, 6, 0.88);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-resume-btn {
  color: rgba(16, 24, 38, 0.88);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp {
  background: rgba(246, 245, 242, 0.16);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-affinity {
  stroke: rgba(22, 34, 54, 0.2);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-region:hover .bv-res-interp-fill {
  fill-opacity: 0.035;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-region.is-selected .bv-res-interp-fill {
  fill-opacity: 0.06;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-ring {
  stroke: rgba(22, 34, 54, 0.16);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-region.is-active .bv-res-interp-ring {
  stroke: var(--reg-col, #1b3358);
  stroke-opacity: 0.36;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-region.is-related .bv-res-interp-ring {
  stroke: rgba(22, 34, 54, 0.44);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-region.is-selected .bv-res-interp-ring {
  stroke: var(--reg-col, #121c2c);
  stroke-opacity: 0.86;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-ticks line {
  stroke: var(--reg-col, #121c2c);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-tag {
  color: rgba(34, 46, 66, 0.56);
  text-shadow: 0 1px 8px rgba(246, 245, 242, 0.96), 0 0 14px rgba(246, 245, 242, 0.9);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-tag:hover,
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-tag.is-selected {
  color: #0e1522;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-tag.is-active {
  color: rgba(20, 30, 46, 0.82);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-tag-pip,
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-ev-pip {
  box-shadow: none;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-hud {
  border-color: rgba(22, 32, 48, 0.12);
  background: rgba(250, 249, 246, 0.86);
  color: #161e2c;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-hud-kicker {
  color: #121a28;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-hud-sub,
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-hud-unit,
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-links-label,
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-ev-kind,
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-ev-ago,
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-feed-foot,
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-empty {
  color: rgba(38, 52, 74, 0.66);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-hud-num {
  color: #101826;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-hud-chans {
  color: rgba(16, 26, 44, 0.88);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-step {
  border-left-color: rgba(22, 32, 48, 0.14);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-step-btn {
  color: rgba(28, 40, 58, 0.56);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-step-btn:hover {
  color: #0e1522;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-mix-bar {
  background: rgba(22, 32, 48, 0.08);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-mix-item {
  color: rgba(28, 40, 58, 0.76);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-mix-item strong {
  color: #101826;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-links,
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-feed {
  border-top-color: rgba(22, 32, 48, 0.09);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-peer {
  color: rgba(22, 32, 48, 0.8);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-peer::after {
  background: rgba(20, 30, 46, 0.45);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-peer:hover {
  color: #0e1522;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-peer-idx {
  color: #0e1522;
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-peer-kind {
  color: rgba(38, 52, 74, 0.68);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-ev {
  border-bottom-color: rgba(22, 32, 48, 0.07);
}
.buzz-vizz .bv-metal-stage.is-light .bv-res-interp-ev-label {
  color: #121a28;
}
`;

const PULSAR_CSS = `
/* Pulsar: Unknown Pleasures (CP 1919) stacked daily ridgeline visualization */
.buzz-vizz .bv-pul-stage {
  --pul-bg: #050506;
  --pul-rail-bg: #08080b;
  --pul-ink: #f2f2f5;
  --pul-muted: rgba(182, 184, 192, 0.72);
  --pul-border: rgba(242, 242, 245, 0.13);
  --pul-surface: rgba(11, 11, 14, 0.92);
  --pul-surface-2: rgba(242, 242, 245, 0.055);
  --pul-accent: #ffd400;
  --pul-accent-soft: rgba(255, 212, 0, 0.15);
  --pul-accent-line: rgba(255, 212, 0, 0.42);
  --bg: #050506;
  --human: #f2f2f5;
  --agent: #ffd400;
  background: var(--pul-bg);
  color: var(--pul-ink);
  display: flex;
  flex-direction: row;
}
.buzz-vizz[data-bv-theme="light"] .bv-pul-stage {
  --pul-bg: #f8f7f3;
  --pul-rail-bg: #f2f0ea;
  --pul-ink: #141416;
  --pul-muted: rgba(68, 70, 76, 0.78);
  --pul-border: rgba(20, 20, 22, 0.13);
  --pul-surface: rgba(248, 247, 243, 0.95);
  --pul-surface-2: rgba(20, 20, 22, 0.055);
  --pul-accent: #b57400;
  --pul-accent-soft: rgba(181, 116, 0, 0.12);
  --pul-accent-line: rgba(181, 116, 0, 0.4);
  --bg: #f8f7f3;
  --human: #141416;
  --agent: #b57400;
}
.buzz-vizz .bv-pul-main {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  overflow: hidden;
}
.buzz-vizz .bv-pul-rail {
  flex: 0 0 0px;
  width: 0;
  height: 100%;
  border-left: 1px solid transparent;
  background: var(--pul-rail-bg);
  overflow: hidden;
  opacity: 0;
  pointer-events: none;
  box-sizing: border-box;
  z-index: 2;
  transition:
    flex-basis 280ms cubic-bezier(0.22, 1, 0.36, 1),
    width 280ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 220ms ease,
    border-color 220ms ease;
}
.buzz-vizz .bv-pul-rail.open {
  flex: 0 0 var(--pul-rail-w, 336px);
  width: var(--pul-rail-w, 336px);
  border-left-color: var(--pul-border);
  overflow-y: auto;
  overflow-x: hidden;
  opacity: 1;
  pointer-events: auto;
}
.buzz-vizz .bv-pul-rail-inner {
  width: var(--pul-rail-w, 336px);
  padding: 14px 15px 56px;
  box-sizing: border-box;
  animation: bv-pul-rail-in 280ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.buzz-vizz .bv-pul-stage.rail-mid .bv-pul-rail-inner {
  padding: 12px 12px 56px;
}
@keyframes bv-pul-rail-in {
  from { opacity: 0; transform: translateX(18px); }
  to { opacity: 1; transform: translateX(0); }
}
@keyframes bv-pul-card-in {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: translateY(0); }
}
.buzz-vizz .bv-pul-canvas {
  cursor: crosshair;
}

/* Subbar controls */
.buzz-vizz .bv-pul-ctls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.buzz-vizz .bv-pul-slider-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-inset, var(--bg-raised));
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--muted);
}
.buzz-vizz .bv-pul-slider-lbl {
  text-transform: uppercase;
  letter-spacing: 0.08em;
  font-size: 9.5px;
}
.buzz-vizz .bv-pul-slider {
  width: 68px;
  accent-color: var(--text);
  cursor: pointer;
}
.buzz-vizz .bv-pul-slider-val {
  min-width: 28px;
  text-align: right;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

/* Editorial plate header */
.buzz-vizz .bv-pul-header {
  position: absolute;
  left: 16px;
  top: 12px;
  right: 16px;
  pointer-events: none;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.buzz-vizz .bv-pul-rail-toggle {
  pointer-events: auto;
  flex-shrink: 0;
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  color: var(--pul-muted);
  font-family: var(--mono);
  font-size: 10px;
  line-height: 1;
  padding: 5px 8px;
  border-radius: 5px;
  cursor: pointer;
  transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
}
.buzz-vizz .bv-pul-rail-toggle:hover {
  color: var(--pul-ink);
  border-color: var(--pul-ink);
}
.buzz-vizz .bv-pul-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 10px 14px;
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--pul-muted);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-pul-kicker {
  color: var(--pul-ink);
  font-weight: 600;
  letter-spacing: 0.22em;
  font-size: 11px;
}
.buzz-vizz .bv-pul-meta strong {
  color: var(--pul-ink);
  font-weight: 600;
}
.buzz-vizz .bv-pul-status {
  color: var(--pul-accent);
  font-size: 11px;
}
.buzz-vizz .bv-pul-redact-badge {
  font-size: 10px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--pul-accent);
  white-space: nowrap;
}
.buzz-vizz .bv-pul-status.err {
  color: var(--bad);
}
.buzz-vizz .bv-pul-status.err button {
  pointer-events: auto;
}

/* Row inspector: floating overlay on compact viewports, flat editorial panel when docked in right rail */
.buzz-vizz .bv-pul-inspector {
  position: absolute;
  right: 16px;
  top: 44px;
  z-index: 4;
  pointer-events: none;
  width: min(326px, calc(100% - 32px));
  max-height: calc(100% - 92px);
  overflow-y: auto;
  background: var(--pul-surface);
  border: 1px solid var(--pul-border);
  border-radius: 10px;
  padding: 10px 12px;
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1.45;
  color: var(--pul-muted);
  font-variant-numeric: tabular-nums;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.buzz-vizz .bv-pul-inspector.pinned {
  pointer-events: auto;
  border-color: var(--pul-accent-line);
}
.buzz-vizz .bv-pul-inspector:not(.docked) {
  animation: bv-pul-card-in 240ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.buzz-vizz .bv-pul-inspector.docked {
  position: static;
  width: 100%;
  max-height: none;
  overflow: visible;
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 0;
  box-shadow: none;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  pointer-events: auto;
  gap: 11px;
}
.buzz-vizz .bv-pul-insp-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.buzz-vizz .bv-pul-insp-title-group {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.buzz-vizz .bv-pul-insp-date {
  color: var(--pul-ink);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.buzz-vizz .bv-pul-insp-rank {
  font-size: 10px;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-insp-delta.up {
  color: var(--pul-accent);
  font-weight: 600;
}
.buzz-vizz .bv-pul-insp-delta.dn {
  opacity: 0.78;
}
.buzz-vizz .bv-pul-insp-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.buzz-vizz .bv-pul-insp-pin {
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--pul-accent);
  background: var(--pul-accent-soft);
  padding: 2px 6px;
  border-radius: 4px;
}
.buzz-vizz .bv-pul-insp-public {
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.1em;
  color: var(--pul-accent);
  border: 1px solid var(--pul-accent-line);
  padding: 1px 5px;
  border-radius: 4px;
}
.buzz-vizz .bv-pul-insp-close {
  border: 1px solid var(--pul-border);
  background: transparent;
  color: var(--pul-muted);
  width: 20px;
  height: 20px;
  border-radius: 5px;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
}
.buzz-vizz .bv-pul-insp-close:hover {
  color: var(--pul-ink);
  border-color: var(--pul-ink);
}

/* 5-minute spike hero readout */
.buzz-vizz .bv-pul-insp-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
  border-radius: 7px;
  padding: 7px 9px;
}
.buzz-vizz .bv-pul-insp-hero-left {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.buzz-vizz .bv-pul-insp-time-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-pul-insp-time {
  color: var(--pul-accent);
  font-size: 11px;
  font-weight: 600;
}
.buzz-vizz .bv-pul-insp-peak-badge {
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--pul-bg);
  background: var(--pul-accent);
  padding: 1px 5px;
  border-radius: 3px;
}
.buzz-vizz .bv-pul-insp-sub {
  font-size: 10px;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-insp-big {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  line-height: 1.05;
  flex-shrink: 0;
}
.buzz-vizz .bv-pul-insp-big strong {
  color: var(--pul-ink);
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.02em;
}
.buzz-vizz .bv-pul-insp-big span {
  font-size: 9.5px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--pul-muted);
}

/* Mini oscilloscope waveform */
.buzz-vizz .bv-pul-insp-osc-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.buzz-vizz .bv-pul-insp-osc {
  width: 100%;
  height: 48px;
  display: block;
  border-radius: 5px;
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
  touch-action: none;
}
.buzz-vizz .bv-pul-insp-osc.interactive {
  cursor: ew-resize;
}
.buzz-vizz .bv-pul-osc-base {
  stroke: var(--pul-border);
  stroke-width: 1;
}
.buzz-vizz .bv-pul-osc-area {
  fill: var(--pul-ink);
  fill-opacity: 0.09;
}
.buzz-vizz .bv-pul-osc-line {
  fill: none;
  stroke: var(--pul-ink);
  stroke-width: 1.15;
  stroke-linejoin: miter;
}
.buzz-vizz .bv-pul-osc-human {
  fill: none;
  stroke: var(--pul-ink);
  stroke-width: 1.1;
  stroke-linejoin: miter;
  opacity: 0.9;
}
.buzz-vizz .bv-pul-osc-agent {
  fill: none;
  stroke: var(--pul-accent);
  stroke-width: 1.15;
  stroke-linejoin: miter;
  opacity: 0.92;
}
.buzz-vizz .bv-pul-pos-spark {
  margin-top: -3px;
}
.buzz-vizz .bv-pul-pos-svg {
  width: 100%;
  height: 22px;
  display: block;
}
.buzz-vizz .bv-pul-spark-avg {
  stroke: var(--pul-border);
  stroke-width: 0.9;
  stroke-dasharray: 2 3;
}
.buzz-vizz .bv-pul-spark-line {
  fill: none;
  stroke: var(--pul-muted);
  stroke-width: 1.1;
  stroke-linejoin: miter;
}
.buzz-vizz .bv-pul-osc-peak {
  fill: var(--pul-ink);
  opacity: 0.72;
}
.buzz-vizz .bv-pul-osc-cursor {
  stroke: var(--pul-accent);
  stroke-width: 1;
  stroke-dasharray: 2 2;
  opacity: 0.8;
}
.buzz-vizz .bv-pul-osc-dot {
  fill: var(--pul-accent);
  stroke: var(--pul-bg);
  stroke-width: 1.2;
}
.buzz-vizz .bv-pul-insp-osc-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 9.5px;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-insp-jump {
  border: 1px solid var(--pul-accent-line);
  background: var(--pul-accent-soft);
  color: var(--pul-accent);
  font-family: var(--mono);
  font-size: 9.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 4px;
  cursor: pointer;
}
.buzz-vizz .bv-pul-insp-jump:hover {
  background: var(--pul-accent);
  color: var(--pul-bg);
}
.buzz-vizz .bv-pul-insp-osc-btns {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.buzz-vizz .bv-pul-insp-step {
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  color: var(--pul-ink);
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1;
  width: 19px;
  height: 18px;
  border-radius: 4px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.buzz-vizz .bv-pul-insp-step:hover:not(:disabled) {
  border-color: var(--pul-accent-line);
  background: var(--pul-accent-soft);
  color: var(--pul-accent);
}
.buzz-vizz .bv-pul-insp-step:disabled {
  opacity: 0.32;
  cursor: default;
}

/* Weekday / period mini-bars */
.buzz-vizz .bv-pul-insp-bars {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 4px;
}
.buzz-vizz .bv-pul-insp-bars.periods {
  grid-template-columns: repeat(4, 1fr);
}
.buzz-vizz .bv-pul-bar-col {
  border: 1px solid transparent;
  background: var(--pul-surface-2);
  border-radius: 5px;
  padding: 4px 2px 3px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  color: var(--pul-muted);
  font-family: var(--mono);
  cursor: default;
}
.buzz-vizz .bv-pul-bar-col.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-bar-col.clickable:hover {
  border-color: var(--pul-border);
  color: var(--pul-ink);
}
.buzz-vizz .bv-pul-bar-col.on {
  border-color: var(--pul-accent-line);
  background: var(--pul-accent-soft);
  color: var(--pul-accent);
}
.buzz-vizz .bv-pul-bar-val {
  font-size: 8.5px;
  line-height: 1;
}
.buzz-vizz .bv-pul-bar-track {
  width: 100%;
  max-width: 18px;
  height: 22px;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.buzz-vizz .bv-pul-bar-fill {
  width: 70%;
  border-radius: 2px 2px 0 0;
  background: var(--pul-ink);
  opacity: 0.45;
  transition: height 160ms ease;
}
.buzz-vizz .bv-pul-bar-col.on .bv-pul-bar-fill {
  background: var(--pul-accent);
  opacity: 0.95;
}
.buzz-vizz .bv-pul-bar-lbl {
  font-size: 9px;
  font-weight: 600;
  line-height: 1;
}

/* Row stats & People/Agents hairline ratio */
.buzz-vizz .bv-pul-insp-stats {
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-top: 1px solid var(--pul-border);
  padding-top: 7px;
}
.buzz-vizz .bv-pul-stat-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}
.buzz-vizz .bv-pul-stat {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.buzz-vizz .bv-pul-stat-k {
  font-size: 9px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-stat-v {
  font-size: 11px;
  font-weight: 600;
  color: var(--pul-ink);
}
.buzz-vizz .bv-pul-stat-v small {
  font-size: 9.5px;
  font-weight: 400;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-ratio {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.buzz-vizz .bv-pul-ratio-bar {
  height: 4px;
  border-radius: 99px;
  overflow: hidden;
  display: flex;
  background: var(--pul-surface-2);
}
.buzz-vizz .bv-pul-ratio-h {
  background: var(--pul-ink);
  opacity: 0.85;
}
.buzz-vizz .bv-pul-ratio-a {
  background: var(--pul-accent);
  opacity: 0.88;
}
.buzz-vizz .bv-pul-ratio-lbls {
  display: flex;
  justify-content: space-between;
  font-size: 9.5px;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-ratio-lbls strong {
  color: var(--pul-ink);
  font-weight: 600;
}

/* On-demand 5-minute spike drill-down (pinned) */
.buzz-vizz .bv-pul-insp-drill {
  border-top: 1px solid var(--pul-border);
  padding-top: 7px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.buzz-vizz .bv-pul-drill-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 9px;
  letter-spacing: 0.1em;
  font-weight: 600;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-drill-loading {
  color: var(--pul-accent);
  font-weight: 400;
  letter-spacing: 0.02em;
}
.buzz-vizz .bv-pul-drill-empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10px;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-drill-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.buzz-vizz .bv-pul-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  color: var(--pul-ink);
  border-radius: 99px;
  padding: 2px 7px;
  font-family: var(--mono);
  font-size: 10px;
  max-width: 100%;
  cursor: default;
}
.buzz-vizz .bv-pul-pill.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-pill.clickable:hover {
  border-color: var(--pul-accent-line);
  background: var(--pul-accent-soft);
}
.buzz-vizz .bv-pul-pill-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 140px;
}
.buzz-vizz .bv-pul-pill-n {
  color: var(--pul-accent);
  font-weight: 600;
}
.buzz-vizz .bv-pul-drill-voices {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.buzz-vizz .bv-pul-voice {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 9.5px;
  color: var(--pul-muted);
  background: var(--pul-surface-2);
  border-radius: 4px;
  padding: 1px 5px;
}
.buzz-vizz .bv-pul-voice-name {
  color: var(--pul-ink);
  max-width: 92px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-pul-voice-tag {
  font-size: 8px;
  font-weight: 600;
  color: var(--pul-accent);
  border: 1px solid var(--pul-accent-line);
  border-radius: 3px;
  padding: 0 3px;
  line-height: 1.3;
}
.buzz-vizz .bv-pul-voice-n {
  opacity: 0.78;
}
.buzz-vizz .bv-pul-drill-msgs {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.buzz-vizz .bv-pul-msg {
  text-align: left;
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  border-radius: 6px;
  padding: 5px 7px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-family: var(--mono);
  color: var(--pul-muted);
  cursor: default;
}
.buzz-vizz .bv-pul-msg.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-msg.clickable:hover {
  border-color: var(--pul-accent-line);
  background: var(--pul-accent-soft);
}
.buzz-vizz .bv-pul-msg-meta {
  display: flex;
  align-items: baseline;
  gap: 5px;
  font-size: 9.5px;
}
.buzz-vizz .bv-pul-msg-meta strong {
  color: var(--pul-ink);
  font-weight: 600;
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-pul-msg-ch {
  color: var(--pul-accent);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 105px;
}
.buzz-vizz .bv-pul-msg-t {
  margin-left: auto;
  font-size: 9px;
  opacity: 0.72;
  flex-shrink: 0;
}
.buzz-vizz .bv-pul-msg-body {
  font-size: 10px;
  color: var(--pul-ink);
  opacity: 0.88;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-pul-insp-osc-hint {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.buzz-vizz .bv-pul-insp-link {
  border: none;
  background: transparent;
  padding: 0;
  font-family: var(--mono);
  font-size: inherit;
  color: var(--pul-accent);
  font-weight: 600;
  cursor: pointer;
}
.buzz-vizz .bv-pul-insp-link:hover {
  text-decoration: underline;
}

/* Overview state inside docked right rail */
.buzz-vizz .bv-pul-ov-badge {
  font-size: 9.5px;
  color: var(--pul-muted);
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
  border-radius: 4px;
  padding: 2px 6px;
  white-space: nowrap;
  flex-shrink: 0;
}
.buzz-vizz .bv-pul-ov-sec {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.buzz-vizz .bv-pul-ov-top {
  border-top: 1px solid var(--pul-border);
  padding-top: 9px;
}
.buzz-vizz .bv-pul-top-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.buzz-vizz .bv-pul-top-item {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  color: var(--pul-ink);
  font-family: var(--mono);
  font-size: 10.5px;
  padding: 6px 8px;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
  transition: border-color 120ms ease;
}
.buzz-vizz .bv-pul-top-item:hover,
.buzz-vizz .bv-pul-top-item:focus-visible {
  border-color: var(--pul-accent-line);
}
.buzz-vizz .bv-pul-top-bar {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: var(--pul-accent-soft);
  pointer-events: none;
  z-index: 0;
}
.buzz-vizz .bv-pul-top-rank {
  position: relative;
  z-index: 1;
  color: var(--pul-accent);
  font-weight: 600;
  font-size: 9.5px;
  min-width: 18px;
}
.buzz-vizz .bv-pul-top-lbl {
  position: relative;
  z-index: 1;
  color: var(--pul-ink);
  font-weight: 500;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-pul-top-val {
  position: relative;
  z-index: 1;
  color: var(--pul-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  min-width: 34px;
  text-align: right;
}
.buzz-vizz .bv-pul-top-spark {
  position: relative;
  z-index: 1;
  width: 64px;
  height: 16px;
  flex-shrink: 0;
  display: block;
}

/* Zoomed ±1h local 5-minute burst micro-bars */
.buzz-vizz .bv-pul-local-wrap {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.buzz-vizz .bv-pul-local-bars {
  display: grid;
  grid-template-columns: repeat(25, minmax(0, 1fr));
  gap: 2px;
  height: 30px;
  align-items: end;
  padding: 3px 4px;
  border-radius: 5px;
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
}
.buzz-vizz .bv-pul-local-col {
  border: none;
  background: transparent;
  padding: 0;
  height: 100%;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  cursor: default;
  border-radius: 2px;
}
.buzz-vizz .bv-pul-local-col.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-local-col.clickable:hover {
  background: var(--pul-accent-soft);
}
.buzz-vizz .bv-pul-local-col.on {
  background: var(--pul-accent-soft);
  box-shadow: inset 0 0 0 1px var(--pul-accent-line);
}
.buzz-vizz .bv-pul-local-stack {
  width: 100%;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  border-radius: 1px 1px 0 0;
  overflow: hidden;
}
.buzz-vizz .bv-pul-local-h {
  display: block;
  width: 100%;
  background: var(--pul-ink);
  opacity: 0.78;
}
.buzz-vizz .bv-pul-local-a {
  display: block;
  width: 100%;
  background: var(--pul-accent);
  opacity: 0.92;
}
.buzz-vizz .bv-pul-local-zero {
  display: block;
  width: 100%;
  height: 1px;
  background: var(--pul-border);
}

/* Tufte Small Multiples: 7-day or 4×6h aligned sparklines on a shared Y-scale */
.buzz-vizz .bv-pul-sm-sec {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.buzz-vizz .bv-pul-sm-grid {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.buzz-vizz .bv-pul-sm-row {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) 34px;
  align-items: center;
  gap: 6px;
  width: 100%;
  border: 1px solid transparent;
  background: var(--pul-surface-2);
  border-radius: 5px;
  padding: 3px 6px;
  font-family: var(--mono);
  color: var(--pul-muted);
  text-align: left;
  cursor: default;
}
.buzz-vizz .bv-pul-sm-row.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-sm-row.clickable:hover {
  border-color: var(--pul-border);
  color: var(--pul-ink);
}
.buzz-vizz .bv-pul-sm-row.on {
  border-color: var(--pul-accent-line);
  background: var(--pul-accent-soft);
  color: var(--pul-ink);
}
.buzz-vizz .bv-pul-sm-lbl {
  font-size: 9.5px;
  font-weight: 600;
  color: var(--pul-muted);
}
.buzz-vizz .bv-pul-sm-row.on .bv-pul-sm-lbl {
  color: var(--pul-accent);
}
.buzz-vizz .bv-pul-sm-svg {
  width: 100%;
  height: 18px;
  display: block;
}
.buzz-vizz .bv-pul-sm-guide {
  stroke: var(--pul-border);
  stroke-width: 0.7;
  stroke-dasharray: 1.5 2;
  opacity: 0.55;
}
.buzz-vizz .bv-pul-sm-val {
  font-size: 9.5px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--pul-muted);
}

/* 30 × 10-second burst cadence histogram (pinned 5-minute window) */
.buzz-vizz .bv-pul-cadence {
  display: grid;
  grid-template-columns: repeat(30, minmax(0, 1fr));
  gap: 1.5px;
  height: 28px;
  align-items: end;
  padding: 3px 4px;
  border-radius: 5px;
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
}
.buzz-vizz .bv-pul-cad-col {
  height: 100%;
  display: flex;
  align-items: flex-end;
}
.buzz-vizz .bv-pul-cad-stack {
  width: 100%;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  border-radius: 1px 1px 0 0;
  overflow: hidden;
}
.buzz-vizz .bv-pul-cad-axis {
  display: flex;
  justify-content: space-between;
  font-size: 9px;
  color: var(--pul-muted);
  opacity: 0.85;
}

/* Horizontal proportional share bars (Channels & Voices) */
.buzz-vizz .bv-pul-hbar-sec {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 3px;
}
.buzz-vizz .bv-pul-hbars {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.buzz-vizz .bv-pul-hbar-row {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  border: 1px solid var(--pul-border);
  background: var(--pul-surface-2);
  border-radius: 5px;
  padding: 4px 7px;
  font-family: var(--mono);
  font-size: 10px;
  color: var(--pul-ink);
  text-align: left;
  cursor: default;
}
.buzz-vizz .bv-pul-hbar-row.clickable {
  cursor: pointer;
}
.buzz-vizz .bv-pul-hbar-row.clickable:hover {
  border-color: var(--pul-accent-line);
}
.buzz-vizz .bv-pul-hbar-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: var(--pul-accent-soft);
  pointer-events: none;
  z-index: 0;
}
.buzz-vizz .bv-pul-hbar-fill.human {
  background: rgba(242, 242, 245, 0.12);
}
.buzz-vizz[data-bv-theme="light"] .bv-pul-hbar-fill.human {
  background: rgba(20, 20, 22, 0.1);
}
.buzz-vizz .bv-pul-hbar-fill.agent {
  background: var(--pul-accent-soft);
}
.buzz-vizz .bv-pul-hbar-lbl {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.buzz-vizz .bv-pul-hbar-val {
  position: relative;
  z-index: 1;
  flex-shrink: 0;
  color: var(--pul-muted);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-pul-hbar-val small {
  font-size: 9px;
  opacity: 0.78;
}

/* 7×24 Circadian Heatmap Matrix (Overview) */
.buzz-vizz .bv-pul-heat-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 7px 5px;
  border-radius: 6px;
  background: var(--pul-surface-2);
  border: 1px solid var(--pul-border);
}
.buzz-vizz .bv-pul-heat-grid {
  display: flex;
  flex-direction: column;
  gap: 2.5px;
}
.buzz-vizz .bv-pul-heat-row {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  align-items: center;
  gap: 5px;
}
.buzz-vizz .bv-pul-heat-lbl {
  font-size: 8.5px;
  color: var(--pul-muted);
  text-transform: uppercase;
}
.buzz-vizz .bv-pul-heat-cells {
  display: grid;
  grid-template-columns: repeat(24, minmax(0, 1fr));
  gap: 1.5px;
}
.buzz-vizz .bv-pul-heat-cell {
  display: block;
  height: 9px;
  border-radius: 1.5px;
  background: var(--pul-ink);
}
.buzz-vizz .bv-pul-heat-cell.hot {
  background: var(--pul-accent);
}
.buzz-vizz .bv-pul-heat-axis {
  display: flex;
  justify-content: space-between;
  padding-left: 23px;
  font-size: 8.5px;
  color: var(--pul-muted);
  opacity: 0.78;
}

.buzz-vizz .bv-pul-insp-foot {
  border-top: 1px solid var(--pul-border);
  padding-top: 6px;
  font-size: 9.5px;
  color: var(--pul-muted);
  opacity: 0.8;
}
.buzz-vizz .bv-pul-sep {
  margin: 0 4px;
  opacity: 0.5;
}

.buzz-vizz .bv-pul-hint {
  position: absolute;
  right: 16px;
  top: 13px;
  z-index: 2;
  pointer-events: none;
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--pul-muted);
  opacity: 0.72;
}

/* Empty / loading centered pulse */
.buzz-vizz .bv-pul-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  pointer-events: none;
  z-index: 2;
}
.buzz-vizz .bv-pul-empty-line {
  width: 140px;
  height: 1px;
  background: var(--pul-ink);
  opacity: 0.45;
  animation: bv-pul-scan 1.8s ease-in-out infinite;
}
.buzz-vizz .bv-pul-empty-copy {
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--pul-muted);
}
@keyframes bv-pul-scan {
  0%, 100% { opacity: 0.25; transform: scaleX(0.86); }
  50% { opacity: 0.85; transform: scaleX(1.06); }
}

/* Immediate-start CSS-only thumbnail motion for PulsarThumbnail (hover/focus only) */
.buzz-vizz .bv-gal-pul-a {
  transform-origin: 60px 70px;
}
.buzz-vizz .bv-gal-pul-b {
  transform-origin: 60px 98px;
}
.buzz-vizz .bv-gal-pul-beacon {
  transform-origin: center;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pul-a {
  animation: bv-gal-pul-wave 2.0s cubic-bezier(0.22, 0.85, 0.36, 1) infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pul-b {
  animation: bv-gal-pul-wave 1.8s cubic-bezier(0.22, 0.85, 0.36, 1) -0.55s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pul-beacon {
  animation: bv-gal-pul-pip 1.4s ease-out infinite;
}
@keyframes bv-gal-pul-wave {
  0%, 100% { transform: scaleY(1); }
  45% { transform: scaleY(1.12); }
}
@keyframes bv-gal-pul-pip {
  0%, 100% { opacity: 1; }
  45% { opacity: 0.28; }
}
@media (prefers-reduced-motion: reduce) {
  .buzz-vizz .bv-pul-empty-line,
  .buzz-vizz .bv-pul-rail-inner,
  .buzz-vizz .bv-pul-inspector:not(.docked),
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pul-a,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pul-b,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pul-beacon {
    animation: none;
  }
  .buzz-vizz .bv-pul-rail {
    transition: none;
  }
}

/* Narrow / compact side-panel layout */
@container bv-shell (max-width: 640px) {
  .buzz-vizz .bv-pul-inspector {
    top: auto;
    bottom: 42px;
    left: 12px;
    right: 12px;
    max-width: none;
  }
  .buzz-vizz .bv-pul-hint {
    display: none;
  }
}
`;

const MULTIPLES_CSS = `
/* ============================================================================
   Small Multiples — Minimal Time-Ordered Grid + Pluggable Daily Cell Renderers
   ============================================================================ */
.buzz-vizz .bv-mult-ctls {
  display: flex;
  flex: 1 1 auto;
  width: 100%;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-mult-ctls-key {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
}
.buzz-vizz .bv-mult-key {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  font-family: var(--bv-font-tech, var(--mono));
  font-size: 10.5px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-metadata, var(--soft));
  user-select: none;
}
.buzz-vizz .bv-mult-key-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.buzz-vizz .bv-mult-swatch {
  display: inline-block;
  width: 10px;
  height: 10px;
  flex: none;
  color: var(--text-standard, var(--ink));
}
.buzz-vizz .bv-mult-swatch-frame {
  fill: none;
  stroke: currentColor;
  stroke-opacity: 0.4;
  stroke-width: 1;
}
.buzz-vizz .bv-mult-swatch-hatch {
  fill: none;
  stroke: currentColor;
  stroke-opacity: 0.84;
  stroke-width: 1.05;
  stroke-linecap: butt;
}
.buzz-vizz .bv-mult-swatch-shade {
  fill: currentColor;
  fill-opacity: 0.44;
}
.buzz-vizz[data-bv-theme="light"] .bv-mult-swatch-shade {
  fill-opacity: 0.3;
}
.buzz-vizz .bv-mult-swatch-outline {
  fill: none;
  stroke: currentColor;
  stroke-opacity: 0.82;
  stroke-width: 1;
}
.buzz-vizz .bv-mult-swatch-solid {
  fill: currentColor;
  fill-opacity: 0.85;
}
.buzz-vizz .bv-mult-range-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.buzz-vizz .bv-mult-range-trigger {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-panel, var(--bg));
  color: var(--text-standard, var(--text));
  letter-spacing: 0.02em;
}
.buzz-vizz .bv-mult-range-trigger:hover,
.buzz-vizz .bv-mult-range-trigger.on {
  background: var(--surface-elevated, var(--bg-active));
}
.buzz-vizz .bv-mult-range-prefix {
  font-weight: 500;
  color: var(--text-standard, var(--text));
}
.buzz-vizz .bv-mult-range-dates {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  color: var(--text-metadata, var(--muted));
}
.buzz-vizz .bv-mult-range-caret {
  opacity: 0.65;
  flex: none;
}
.buzz-vizz .bv-mult-range-menu {
  --bv-pop-radius: var(--radius-row, 12px);
  --bv-pop-inset: 6px;
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  min-width: 236px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--bv-pop-inset);
  background: var(--surface-popover, var(--surface-elevated, var(--bg-raised)));
  border: 1px solid var(--border-standard, var(--border));
  border-radius: var(--bv-pop-radius);
  z-index: 40;
  font-family: var(--font-sans, var(--sans));
  font-size: var(--text-body-sm, 12.5px);
  box-shadow: var(--shadow-panel, var(--elevation-popover, 0 12px 32px rgba(0, 0, 0, 0.28)));
}
.buzz-vizz .bv-mult-range-opt {
  appearance: none;
  background: transparent;
  border: 0;
  border-radius: max(0px, calc(var(--bv-pop-radius) - var(--bv-pop-inset) - 1px));
  min-height: 30px;
  padding: 5px 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  text-align: left;
  font-family: var(--font-sans, var(--sans));
  font-size: var(--text-body-sm, 12.5px);
  color: var(--text-standard, var(--text));
  cursor: pointer;
}
.buzz-vizz .bv-mult-range-opt:hover,
.buzz-vizz .bv-mult-range-opt:focus-visible {
  background: var(--affordance-row-hover, var(--bg-hover));
  outline: none;
}
.buzz-vizz .bv-mult-range-opt:disabled {
  opacity: 0.42;
  cursor: default;
}
.buzz-vizz .bv-mult-range-opt:disabled:hover {
  background: transparent;
}
.buzz-vizz .bv-mult-export-menu {
  left: auto;
  right: 0;
  width: max-content;
  min-width: 268px;
}
.buzz-vizz .bv-mult-export-menu .bv-mult-range-opt {
  gap: 18px;
}
.buzz-vizz .bv-mult-reel-busy {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  color: var(--text-standard, var(--text));
  border-color: color-mix(in srgb, #e5484d 45%, var(--border-standard, var(--border)));
}
.buzz-vizz .bv-mult-reel-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #e5484d;
  animation: bv-mult-pulse 1.1s ease-in-out infinite;
}
@keyframes bv-mult-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.38; transform: scale(0.82); }
}
.buzz-vizz .bv-mult-range-opt.on {
  font-weight: 600;
}
.buzz-vizz .bv-mult-range-opt-lbl {
  white-space: nowrap;
  flex-shrink: 0;
}
.buzz-vizz .bv-mult-range-opt-meta {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  color: var(--text-metadata, var(--muted));
  white-space: nowrap;
  flex-shrink: 0;
}
.buzz-vizz .bv-mult-range-sep {
  height: 1px;
  background: var(--border-standard, var(--border));
  margin: 4px 6px;
  opacity: 0.7;
}
.buzz-vizz .bv-mult-range-custom {
  padding: 6px 8px 6px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.buzz-vizz .bv-mult-range-custom-lbl {
  font-size: 10.5px;
  color: var(--text-metadata, var(--muted));
  letter-spacing: 0.03em;
}
.buzz-vizz .bv-mult-range-inputs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.buzz-vizz .bv-mult-range-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 10px;
  color: var(--text-metadata, var(--muted));
}
.buzz-vizz .bv-mult-range-field input[type="date"] {
  width: 100%;
  box-sizing: border-box;
  height: 26px;
  padding: 0 6px;
  border-radius: 5px;
  border: 1px solid var(--border-standard, var(--border));
  background: var(--surface-panel, var(--bg));
  color: var(--text-standard, var(--text));
  font-family: var(--mono);
  font-size: 10.5px;
  color-scheme: dark;
}
.buzz-vizz[data-bv-theme="light"] .bv-mult-range-field input[type="date"] {
  color-scheme: light;
}

.buzz-vizz .bv-mult-root {
  --paper: #080808;
  --ink: #f5f5f5;
  --soft: rgba(245, 245, 245, 0.58);
  --faint: rgba(245, 245, 245, 0.16);
  --mult-grid-line: rgba(245, 245, 245, 0.085);
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--paper);
  color: var(--ink);
  outline: none;
  -webkit-user-select: none;
  user-select: none;
  overflow: hidden;
}
.buzz-vizz[data-bv-theme="light"] .bv-mult-root {
  --paper: #ffffff;
  --ink: #111111;
  --soft: rgba(17, 17, 17, 0.56);
  --faint: rgba(17, 17, 17, 0.15);
  --mult-grid-line: rgba(17, 17, 17, 0.085);
}

.buzz-vizz .bv-mult-defs {
  position: absolute;
  width: 0;
  height: 0;
  pointer-events: none;
  border: none;
}

/* Plotter monochrome SVG ink tokens scoped to Small Multiples (explicit high contrast in dark & light) */
.buzz-vizz .bv-mult-root .s-1 {
  fill: none;
  stroke: var(--ink);
  stroke-width: 1.1;
  stroke-opacity: 0.92;
  stroke-linejoin: round;
}
.buzz-vizz .bv-mult-root .s-2 {
  fill: none;
  stroke: var(--ink);
  stroke-width: 1;
  stroke-opacity: 0.44;
  stroke-linejoin: round;
}
.buzz-vizz .bv-mult-root .s-hidden {
  fill: none;
  stroke: var(--ink);
  stroke-width: 1;
  stroke-opacity: 0.42;
  stroke-dasharray: 3 4.5;
}
.buzz-vizz .bv-mult-root .s-hatch {
  fill: none;
  stroke: var(--ink);
  stroke-width: 1;
  stroke-opacity: 0.35;
}
.buzz-vizz .bv-mult-root .s-hatch-strong {
  fill: none;
  stroke: var(--ink);
  stroke-width: 1;
  stroke-opacity: 0.56;
}
.buzz-vizz .bv-mult-root .s-mark {
  fill: var(--ink);
  fill-opacity: 0.44;
  stroke: none;
}
.buzz-vizz[data-bv-theme="light"] .bv-mult-root .s-2 {
  stroke-opacity: 0.38;
}
.buzz-vizz[data-bv-theme="light"] .bv-mult-root .s-mark {
  fill-opacity: 0.3;
}
.buzz-vizz[data-bv-theme="light"] .bv-mult-root .s-hatch {
  stroke-opacity: 0.22;
}
.buzz-vizz[data-bv-theme="light"] .bv-mult-root .s-hatch-strong {
  stroke-opacity: 0.52;
}

/* Main workspace: scrolling small-multiples grid + optional slide-in Day Inspector */
.buzz-vizz .bv-mult-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
  position: relative;
}
.buzz-vizz .bv-mult-scroll {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  overflow-x: hidden;
}
.buzz-vizz .bv-mult-scroll.mode-grid {
  padding: 0;
}
.buzz-vizz .bv-mult-scroll.mode-calendar {
  padding: 20px 26px 36px;
}

/* Mode 1: Full-bleed responsive wall of touching day squares */
.buzz-vizz .bv-mult-wall {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(var(--mult-wall-min, 118px), 100%), 1fr));
  gap: 0;
  width: 100%;
  box-sizing: border-box;
  border-top: 1px solid var(--mult-grid-line);
  border-left: 1px solid var(--mult-grid-line);
}
.buzz-vizz .bv-mult-wall.zoom-0 .bv-mult-cell-svg {
  inset: 2%;
  width: 96%;
  height: 96%;
}

/* Minimal +/- zoom button pair */
.buzz-vizz .bv-mult-zoom-btn {
  min-width: 24px;
  padding-left: 6px;
  padding-right: 6px;
  font-family: var(--mono);
  font-size: 13px;
  line-height: 1;
}
.buzz-vizz .bv-mult-zoom-btn:disabled {
  opacity: 0.32;
  cursor: default;
}

/* Mode 2: Ultra-minimal 7-column Mon..Sun calendar — zoomable into a multi-month grid */
.buzz-vizz .bv-mult-cal {
  display: grid;
  grid-template-columns: repeat(1, minmax(0, 1fr));
  gap: 28px;
  max-width: 1280px;
  margin: 0 auto;
  align-items: start;
}
.buzz-vizz .bv-mult-cal.cols-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 28px 26px;
  max-width: 1560px;
}
.buzz-vizz .bv-mult-cal.cols-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 24px 20px;
  max-width: 1760px;
}
.buzz-vizz .bv-mult-cal.cols-4 {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 20px 16px;
  max-width: none;
}
.buzz-vizz .bv-mult-cal-month {
  min-width: 0;
}
.buzz-vizz .bv-mult-cal-month-lbl {
  font-family: var(--mono);
  font-size: 9.5px;
  letter-spacing: 0.14em;
  color: var(--soft);
  opacity: 0.68;
  margin: 0 0 6px 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.buzz-vizz .bv-mult-cal-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
}
.buzz-vizz .bv-mult-cal-dow {
  font-family: var(--mono);
  font-size: 8.5px;
  color: var(--soft);
  opacity: 0.42;
  text-align: center;
  padding-bottom: 3px;
}
.buzz-vizz .bv-mult-cal-day {
  position: absolute;
  z-index: 2;
  top: 3px;
  left: 4px;
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-size: 8px;
  line-height: 1;
  color: var(--ink);
  opacity: 0.34;
  pointer-events: none;
  transition: opacity 0.12s ease;
}
.buzz-vizz .bv-mult-cell.cal.none .bv-mult-cal-day {
  opacity: 0.16;
}
.buzz-vizz .bv-mult-cell.cal:not(.none):hover .bv-mult-cal-day,
.buzz-vizz .bv-mult-cell.cal.selected .bv-mult-cal-day {
  opacity: 0.85;
}
.buzz-vizz .bv-mult-cal.cols-2 .bv-mult-cal-grid {
  gap: 3px;
}
.buzz-vizz .bv-mult-cal.cols-2 .bv-mult-cal-dow {
  font-size: 7.5px;
  padding-bottom: 2px;
}
.buzz-vizz .bv-mult-cal.cols-2 .bv-mult-cal-day {
  font-size: 7px;
  top: 2px;
  left: 3px;
  opacity: 0.28;
}
.buzz-vizz .bv-mult-cal.cols-3 .bv-mult-cal-grid {
  gap: 2px;
}
.buzz-vizz .bv-mult-cal.cols-3 .bv-mult-cal-month-lbl {
  font-size: 9px;
  margin: 0 0 4px 1px;
}
.buzz-vizz .bv-mult-cal.cols-3 .bv-mult-cal-dow {
  font-size: 7px;
  opacity: 0.32;
  padding-bottom: 2px;
}
.buzz-vizz .bv-mult-cal.cols-3 .bv-mult-cal-day,
.buzz-vizz .bv-mult-cal.cols-4 .bv-mult-cal-day {
  opacity: 0;
  font-size: 7px;
  top: 1px;
  left: 2px;
}
.buzz-vizz .bv-mult-cal.cols-3 .bv-mult-cell.cal:not(.none):hover .bv-mult-cal-day,
.buzz-vizz .bv-mult-cal.cols-3 .bv-mult-cell.cal.selected .bv-mult-cal-day,
.buzz-vizz .bv-mult-cal.cols-4 .bv-mult-cell.cal:not(.none):hover .bv-mult-cal-day,
.buzz-vizz .bv-mult-cal.cols-4 .bv-mult-cell.cal.selected .bv-mult-cal-day {
  opacity: 0.85;
}
.buzz-vizz .bv-mult-cal.cols-4 .bv-mult-cal-grid {
  gap: 1px;
}
.buzz-vizz .bv-mult-cal.cols-4 .bv-mult-cal-month-lbl {
  font-size: 8.5px;
  margin: 0 0 4px 1px;
}
.buzz-vizz .bv-mult-cal.cols-4 .bv-mult-cal-dow {
  display: none;
}
.buzz-vizz .bv-mult-cal.cols-3 .bv-mult-cell-svg,
.buzz-vizz .bv-mult-cal.cols-4 .bv-mult-cell-svg {
  inset: 2%;
  width: 96%;
  height: 96%;
}

/* Individual day cell */
.buzz-vizz .bv-mult-cell {
  all: unset;
  cursor: pointer;
  position: relative;
  display: block;
  aspect-ratio: 1;
  box-sizing: border-box;
  border-radius: 3px;
  transition: background-color 0.12s ease;
}
.buzz-vizz .bv-mult-cell.wall {
  border-radius: 0;
  border-right: 1px solid var(--mult-grid-line);
  border-bottom: 1px solid var(--mult-grid-line);
}
.buzz-vizz .bv-mult-cell.none {
  cursor: default;
  pointer-events: none;
}
.buzz-vizz .bv-mult-cell:not(.none):hover {
  background: color-mix(in srgb, var(--ink) 6%, transparent);
}
.buzz-vizz .bv-mult-cell:focus-visible {
  outline: 1.5px solid var(--ink);
  outline-offset: -1.5px;
  z-index: 3;
}
.buzz-vizz .bv-mult-cell.selected {
  background: color-mix(in srgb, var(--ink) 9%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ink) 45%, transparent);
  z-index: 2;
}
.buzz-vizz .bv-mult-cell-svg {
  position: absolute;
  z-index: 1;
  inset: 4%;
  width: 92%;
  height: 92%;
  overflow: visible;
  pointer-events: none;
}
.buzz-vizz .bv-mult-export-toast {
  position: absolute;
  right: 16px;
  bottom: 14px;
  z-index: 24;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 7px 11px;
  border-radius: var(--radius-row, 10px);
  background: var(--surface-popover, var(--paper));
  border: 1px solid var(--border-standard, var(--faint));
  box-shadow: var(--shadow-panel, 0 10px 28px rgba(0, 0, 0, 0.28));
  font-family: var(--font-sans, var(--sans));
  font-size: 12px;
  color: var(--text-standard, var(--ink));
}
.buzz-vizz .bv-mult-export-toast.is-err {
  border-color: color-mix(in srgb, #e5484d 50%, var(--border-standard, var(--faint)));
}
.buzz-vizz .bv-mult-export-toast-act {
  all: unset;
  cursor: pointer;
  padding: 2px 7px;
  border-radius: 5px;
  border: 1px solid var(--border-standard, var(--faint));
  font-size: 11px;
  font-weight: 500;
  color: var(--text-standard, var(--ink));
}
.buzz-vizz .bv-mult-export-toast-act:hover {
  background: var(--affordance-row-hover, color-mix(in srgb, var(--ink) 8%, transparent));
}
.buzz-vizz .bv-mult-export-toast-close {
  all: unset;
  cursor: pointer;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  font-size: 14px;
  line-height: 1;
  color: var(--text-metadata, var(--soft));
}
.buzz-vizz .bv-mult-export-toast-close:hover {
  color: var(--text-standard, var(--ink));
}

/* Slide-in Day Inspector */
.buzz-vizz .bv-mult-inspector {
  width: 316px;
  flex: none;
  border-left: 1px solid var(--faint);
  background: var(--paper);
  padding: 18px 18px 28px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.buzz-vizz .bv-mult-insp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.buzz-vizz .bv-mult-insp-title-wrap {
  min-width: 0;
}
.buzz-vizz .bv-mult-insp-date {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
  line-height: 1.25;
}
.buzz-vizz .bv-mult-live-pill {
  font-family: var(--mono);
  font-size: 9.5px;
  font-weight: 500;
  padding: 2px 6px;
  border-radius: 999px;
  border: 1px solid var(--faint);
  color: var(--ink);
}
.buzz-vizz .bv-mult-insp-sub {
  font-size: 11px;
  color: var(--soft);
  margin-top: 2px;
}
.buzz-vizz .bv-mult-insp-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.buzz-vizz .bv-mult-icon-btn {
  all: unset;
  cursor: pointer;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--faint);
  border-radius: 4px;
  font-family: var(--mono);
  font-size: 12px;
  color: var(--ink);
}
.buzz-vizz .bv-mult-icon-btn:hover:not(:disabled),
.buzz-vizz .bv-mult-icon-btn:focus-visible:not(:disabled) {
  background: color-mix(in srgb, var(--ink) 10%, transparent);
}
.buzz-vizz .bv-mult-icon-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

.buzz-vizz .bv-mult-insp-graphic {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 6px 0 2px;
}
.buzz-vizz .bv-mult-detail-svg {
  display: block;
  width: 100%;
  max-width: 268px;
  aspect-ratio: 1 / 1;
  overflow: visible;
}
.buzz-vizz .bv-mult-detail-rim {
  fill: none;
  stroke: var(--ink);
  stroke-opacity: 0.16;
  stroke-width: 0.75;
}
.buzz-vizz .bv-mult-detail-mid {
  fill: none;
  stroke: var(--ink);
  stroke-opacity: 0.1;
  stroke-width: 0.6;
  stroke-dasharray: 2 3;
}
.buzz-vizz .bv-mult-detail-spoke {
  stroke: var(--ink);
  stroke-opacity: 0.22;
  stroke-width: 0.7;
}
.buzz-vizz .bv-mult-detail-hour {
  fill: var(--ink);
  fill-opacity: 0.6;
  font-family: var(--mono);
  font-size: 9.5px;
}
.buzz-vizz .bv-mult-detail-peak {
  fill: var(--ink);
  stroke: var(--paper);
  stroke-width: 1.5;
}
.buzz-vizz .bv-mult-insp-dashed-note {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-size: 10px;
  color: var(--soft);
  text-align: center;
}

.buzz-vizz .bv-mult-insp-metrics {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-top: 1px solid var(--faint);
  border-bottom: 1px solid var(--faint);
  padding: 10px 0;
}
.buzz-vizz .bv-mult-metric-row {
  display: grid;
  grid-template-columns: 1.1fr 1fr 0.7fr 0.8fr;
  align-items: center;
  gap: 6px;
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  color: var(--ink);
}
.buzz-vizz .bv-mult-metric-lbl {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.buzz-vizz .bv-mult-metric-row > span:not(:first-child) {
  text-align: right;
}
.buzz-vizz .bv-mult-metric-head {
  font-size: 9.5px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--soft);
  padding-bottom: 2px;
}
.buzz-vizz .bv-mult-metric-total {
  font-weight: 600;
}

.buzz-vizz .bv-mult-insp-facts {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.buzz-vizz .bv-mult-fact {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 10px;
  font-size: 11px;
}
.buzz-vizz .bv-mult-fact dt {
  color: var(--soft);
}
.buzz-vizz .bv-mult-fact dd {
  margin: 0;
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
  text-align: right;
}

.buzz-vizz .bv-mult-insp-notes {
  border-top: 1px solid var(--faint);
  padding-top: 10px;
  font-size: 11.5px;
}
.buzz-vizz .bv-mult-insp-notes-head {
  font-family: var(--mono);
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--soft);
  margin-bottom: 6px;
}
.buzz-vizz .bv-mult-insp-notes ul {
  margin: 0;
  padding-left: 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  line-height: 1.38;
}
.buzz-vizz .bv-mult-insp-kbd {
  margin-top: auto;
  font-family: var(--mono);
  font-size: 9.5px;
  color: var(--soft);
  opacity: 0.72;
}

/* Empty state */
.buzz-vizz .bv-mult-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 36px 24px;
  text-align: center;
}
.buzz-vizz .bv-mult-empty-line {
  width: 120px;
  height: 1px;
  background: var(--ink);
  opacity: 0.35;
}
.buzz-vizz .bv-mult-empty-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--soft);
}

/* Borderless 15-Minute Chat Heatmap Quilt Small Multiples renderer — Dark & Light palettes */
.buzz-vizz {
  --bv-heat-0: #0b0d14;
  --bv-heat-1: #161830;
  --bv-heat-2: #281d48;
  --bv-heat-3: #432259;
  --bv-heat-4: #65275d;
  --bv-heat-5: #8a2e58;
  --bv-heat-6: #af3c4b;
  --bv-heat-7: #cf543c;
  --bv-heat-8: #e57633;
  --bv-heat-9: #f19b36;
  --bv-heat-10: #f7bf4b;
  --bv-heat-11: #fce077;
  --bv-heat-12: #fff5c0;
  --bv-heat-tick: rgba(245, 240, 230, 0.24);
  --bv-heat-peak: #ffffff;
  --bv-heat-cal-badge: rgba(11, 13, 20, 0.72);
}
.buzz-vizz[data-bv-theme="light"] {
  --bv-heat-0: #f4f0e6;
  --bv-heat-1: #efe3c8;
  --bv-heat-2: #edd19e;
  --bv-heat-3: #ebb874;
  --bv-heat-4: #e69952;
  --bv-heat-5: #dc763f;
  --bv-heat-6: #cb533b;
  --bv-heat-7: #b13946;
  --bv-heat-8: #8f2852;
  --bv-heat-9: #6a2059;
  --bv-heat-10: #471d55;
  --bv-heat-11: #2b1947;
  --bv-heat-12: #161230;
  --bv-heat-tick: rgba(24, 20, 14, 0.24);
  --bv-heat-peak: #161230;
  --bv-heat-cal-badge: rgba(244, 240, 230, 0.80);
}

.buzz-vizz .bv-mult-swatch.is-heat-scale {
  width: 52px;
  height: 10px;
}
.buzz-vizz .bv-mult-key-res {
  font-family: var(--mono);
  font-size: 9.5px;
  letter-spacing: 0.04em;
  color: var(--ink);
  opacity: 0.78;
  padding: 1px 4px;
  border: 1px solid var(--faint);
  border-radius: 3px;
}

.buzz-vizz .bv-heat-0 { fill: var(--bv-heat-0); }
.buzz-vizz .bv-heat-1 { fill: var(--bv-heat-1); }
.buzz-vizz .bv-heat-2 { fill: var(--bv-heat-2); }
.buzz-vizz .bv-heat-3 { fill: var(--bv-heat-3); }
.buzz-vizz .bv-heat-4 { fill: var(--bv-heat-4); }
.buzz-vizz .bv-heat-5 { fill: var(--bv-heat-5); }
.buzz-vizz .bv-heat-6 { fill: var(--bv-heat-6); }
.buzz-vizz .bv-heat-7 { fill: var(--bv-heat-7); }
.buzz-vizz .bv-heat-8 { fill: var(--bv-heat-8); }
.buzz-vizz .bv-heat-9 { fill: var(--bv-heat-9); }
.buzz-vizz .bv-heat-10 { fill: var(--bv-heat-10); }
.buzz-vizz .bv-heat-11 { fill: var(--bv-heat-11); }
.buzz-vizz .bv-heat-12 { fill: var(--bv-heat-12); }

.buzz-vizz .bv-heat-detail-tick {
  stroke: var(--bv-heat-tick);
  stroke-width: 1;
}
.buzz-vizz .bv-heat-detail-peak {
  fill: none;
  stroke: var(--bv-heat-peak);
  stroke-width: 1.5;
  pointer-events: none;
}

/* Full-bleed & borderless quilt cells: flush edge-to-edge touching squares with zero borders or gaps */
.buzz-vizz .bv-mult-root.is-full-bleed .bv-mult-wall .bv-mult-cell-svg,
.buzz-vizz .bv-mult-root.is-full-bleed .bv-mult-cal .bv-mult-cell-svg {
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
}
.buzz-vizz .bv-mult-root.is-borderless .bv-mult-wall {
  border-top: none;
  border-left: none;
  gap: 0;
}
.buzz-vizz .bv-mult-root.is-borderless .bv-mult-cell.wall {
  border-right: none;
  border-bottom: none;
  border-radius: 0;
}
.buzz-vizz .bv-mult-root.is-borderless .bv-mult-cal-grid,
.buzz-vizz .bv-mult-root.is-borderless .bv-mult-cal.cols-2 .bv-mult-cal-grid,
.buzz-vizz .bv-mult-root.is-borderless .bv-mult-cal.cols-3 .bv-mult-cal-grid,
.buzz-vizz .bv-mult-root.is-borderless .bv-mult-cal.cols-4 .bv-mult-cal-grid {
  gap: 0;
}
.buzz-vizz .bv-mult-root.is-borderless .bv-mult-cell.cal,
.buzz-vizz .bv-mult-root.is-borderless .bv-mult-cell.cal .bv-mult-cell-svg {
  border-radius: 0;
}
.buzz-vizz .bv-mult-root.is-full-bleed .bv-mult-cell.cal:not(.none) .bv-mult-cal-day {
  background: var(--bv-heat-cal-badge);
  padding: 0 3px;
  border-radius: 2px;
  opacity: 0.85;
  z-index: 2;
}
.buzz-vizz .bv-mult-root.is-full-bleed .bv-mult-cal.cols-3 .bv-mult-cell.cal:not(.none) .bv-mult-cal-day,
.buzz-vizz .bv-mult-root.is-full-bleed .bv-mult-cal.cols-4 .bv-mult-cell.cal:not(.none) .bv-mult-cal-day {
  padding: 0 2px;
}
/* Hover-only calendar day numbers (Heatmap): unobstructed quilt at rest, crisp date badge on hover/select */
.buzz-vizz .bv-mult-root.is-hover-cal-days .bv-mult-cal .bv-mult-cell.cal .bv-mult-cal-day {
  opacity: 0;
}
.buzz-vizz .bv-mult-root.is-hover-cal-days .bv-mult-cal .bv-mult-cell.cal:not(.none):is(:hover, :focus-visible, .selected) .bv-mult-cal-day {
  opacity: 0.92;
}
/* Borderless quilt cells keep hover and selection unobstructed (no clunky cell border or wash) */
.buzz-vizz .bv-mult-root.is-borderless .bv-mult-cell:not(.none):hover,
.buzz-vizz .bv-mult-root.is-borderless .bv-mult-cell.selected {
  background: transparent;
  box-shadow: none;
}

/* Pixel-exact Retina <canvas> quilt wall & calendar month overlays (zero CSS-grid subpixel seams) */
.buzz-vizz .bv-mult-wall.bv-mult-wall-canvas {
  display: block;
  position: relative;
  width: 100%;
  border: none;
  line-height: 0;
  font-size: 0;
}
.buzz-vizz .bv-mult-stack-axis {
  position: sticky;
  top: 0;
  z-index: 4;
  height: 20px;
  width: 100%;
  background: var(--paper);
  border-bottom: 1px solid var(--mult-grid-line);
  pointer-events: none;
}
.buzz-vizz .bv-mult-stack-tick {
  position: absolute;
  top: 50%;
  transform: translate(-50%, -50%);
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-size: 8.5px;
  line-height: 1;
  letter-spacing: 0.06em;
  color: var(--soft);
  opacity: 0.56;
}
.buzz-vizz .bv-mult-stack-tick.at-start {
  left: 6px;
  transform: translateY(-50%);
}
.buzz-vizz .bv-mult-stack-tick.at-end {
  right: 6px;
  transform: translateY(-50%);
}
.buzz-vizz .bv-mult-stack-body {
  position: relative;
  width: 100%;
  line-height: 0;
  font-size: 0;
}
.buzz-vizz .bv-mult-quilt-bands {
  display: flex;
  flex-direction: column;
  gap: 0;
  width: 100%;
  line-height: 0;
  font-size: 0;
}
.buzz-vizz .bv-mult-quilt-canvas {
  display: block;
  width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  pointer-events: none;
}
.buzz-vizz .bv-mult-wall-hit,
.buzz-vizz .bv-mult-cal-hit {
  position: absolute;
  inset: 0;
  display: grid;
  gap: 0;
  z-index: 2;
}
.buzz-vizz .bv-mult-wall-hit .bv-mult-cell,
.buzz-vizz .bv-mult-cal-hit .bv-mult-cell {
  aspect-ratio: auto;
  width: 100%;
  height: 100%;
  background: transparent;
}
.buzz-vizz .bv-mult-cal-dows {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 0;
}
.buzz-vizz .bv-mult-cal.cols-4 .bv-mult-cal-dows {
  display: none;
}
.buzz-vizz .bv-mult-cal-canvas-wrap {
  position: relative;
  width: 100%;
  line-height: 0;
  font-size: 0;
}

/* Subtle hover/focus thumbnail motion for MultiplesThumbnail */
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-mult-a {
  animation: bv-gal-mult-kf 2.1s ease-in-out infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-mult-b {
  animation: bv-gal-mult-kf 2.1s ease-in-out -0.7s infinite;
}
.buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-mult-c {
  animation: bv-gal-mult-kf 2.1s ease-in-out -1.4s infinite;
}
@keyframes bv-gal-mult-kf {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.09); }
}

@media (prefers-reduced-motion: reduce) {
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-mult-a,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-mult-b,
  .buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-mult-c {
    animation: none;
  }
}

/* Interactive Onion-Skin Flipbook view */
.buzz-vizz .bv-mult-flip {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding: 16px 28px 22px;
  gap: 8px;
  overflow: hidden;
  user-select: none;
}
.buzz-vizz .bv-mult-flip-stage {
  flex: 1 1 auto;
  width: 100%;
  min-height: 180px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.buzz-vizz .bv-mult-flip-canvas {
  display: block;
}
.buzz-vizz .bv-mult-flip-dock {
  flex: none;
  width: 100%;
  max-width: 680px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 6px;
}
.buzz-vizz .bv-mult-flip-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
}
.buzz-vizz .bv-mult-flip-date-group {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex-wrap: wrap;
}
.buzz-vizz .bv-mult-flip-date {
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: var(--ink);
}
.buzz-vizz .bv-mult-flip-msgs {
  font-size: 11px;
  color: var(--soft);
  opacity: 0.85;
}
.buzz-vizz .bv-mult-flip-counter {
  font-size: 11.5px;
  letter-spacing: 0.06em;
  color: var(--soft);
  flex: none;
}
.buzz-vizz .bv-mult-flip-track {
  position: relative;
  width: 100%;
  height: 30px;
  cursor: ew-resize;
  touch-action: none;
  display: flex;
  align-items: center;
}
.buzz-vizz .bv-mult-flip-track:focus-visible {
  outline: 1.5px solid var(--ink);
  outline-offset: 2px;
  border-radius: 3px;
}
.buzz-vizz .bv-mult-flip-rail {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: 1px;
  background: var(--mult-grid-line);
  transform: translateY(-0.5px);
  pointer-events: none;
}
.buzz-vizz .bv-mult-flip-fill {
  position: absolute;
  left: 0;
  top: 50%;
  height: 1.5px;
  background: var(--ink);
  opacity: 0.72;
  transform: translateY(-0.75px);
  pointer-events: none;
}
.buzz-vizz .bv-mult-flip-ticks {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.buzz-vizz .bv-mult-flip-tick {
  position: absolute;
  top: 50%;
  width: 1px;
  height: 6px;
  background: var(--ink);
  opacity: 0.2;
  transform: translate(-0.5px, -50%);
}
.buzz-vizz .bv-mult-flip-tick.on {
  height: 12px;
  opacity: 0.65;
}
.buzz-vizz .bv-mult-flip-target {
  position: absolute;
  top: 50%;
  width: 1px;
  height: 18px;
  background: var(--ink);
  opacity: 0;
  transform: translate(-0.5px, -50%);
  pointer-events: none;
  transition: opacity 0.12s ease;
}
.buzz-vizz .bv-mult-flip-thumb {
  position: absolute;
  top: 50%;
  width: 3px;
  height: 18px;
  border-radius: 1px;
  background: var(--ink);
  transform: translate(-1.5px, -50%);
  pointer-events: none;
}
.buzz-vizz .bv-mult-flip-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.buzz-vizz .bv-mult-flip-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.buzz-vizz .bv-mult-flip-btn {
  all: unset;
  cursor: pointer;
  height: 24px;
  padding: 0 9px;
  border-radius: 4px;
  border: 1px solid var(--mult-grid-line);
  font-family: var(--mono);
  font-size: 10.5px;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--soft);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: border-color 0.12s ease, color 0.12s ease, background-color 0.12s ease;
}
.buzz-vizz .bv-mult-flip-btn:hover:not(:disabled),
.buzz-vizz .bv-mult-flip-btn:focus-visible:not(:disabled) {
  color: var(--ink);
  border-color: color-mix(in srgb, var(--ink) 35%, transparent);
  background: color-mix(in srgb, var(--ink) 6%, transparent);
}
.buzz-vizz .bv-mult-flip-btn.on {
  color: var(--ink);
  border-color: color-mix(in srgb, var(--ink) 45%, transparent);
  background: color-mix(in srgb, var(--ink) 10%, transparent);
}
.buzz-vizz .bv-mult-flip-btn:disabled {
  opacity: 0.35;
  cursor: default;
}
.buzz-vizz .bv-mult-flip-hint {
  font-family: var(--mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  color: var(--soft);
  opacity: 0.55;
  margin-right: 4px;
}

/* Responsive layout for narrow side panels (preserve user-chosen calendar zoom columns; tighten spacing) */
@container bv-shell (max-width: 720px) {
  .buzz-vizz .bv-mult-workspace {
    flex-direction: column;
  }
  .buzz-vizz .bv-mult-inspector {
    width: 100%;
    max-height: 52%;
    border-left: none;
    border-top: 1px solid var(--faint);
  }
  .buzz-vizz .bv-mult-scroll.mode-calendar {
    padding: 14px 14px 28px;
  }
  .buzz-vizz .bv-mult-cal {
    gap: 22px;
  }
  .buzz-vizz .bv-mult-cal.cols-2 {
    gap: 18px 14px;
  }
  .buzz-vizz .bv-mult-cal.cols-3 {
    gap: 14px 10px;
  }
  .buzz-vizz .bv-mult-cal.cols-4 {
    gap: 12px 8px;
  }
  .buzz-vizz .bv-mult-cal-grid {
    gap: 4px;
  }
  .buzz-vizz .bv-mult-flip {
    padding: 12px 14px 16px;
  }
  .buzz-vizz .bv-mult-flip-hint {
    display: none;
  }
}
@container bv-shell (max-width: 520px) {
  .buzz-vizz .bv-mult-cal.cols-2 {
    gap: 16px 12px;
  }
  .buzz-vizz .bv-mult-cal.cols-3 {
    gap: 12px 8px;
  }
  .buzz-vizz .bv-mult-cal.cols-4 {
    gap: 10px 6px;
  }
  .buzz-vizz .bv-mult-cal.cols-4 .bv-mult-cal-month-lbl {
    font-size: 8px;
    letter-spacing: 0.08em;
    margin: 0 0 3px 0;
  }
}
`;

export function mountStyles(): () => void {
  if (typeof document === "undefined") return () => {};
  const style = document.createElement("style");
  style.setAttribute("data-buzz-vizz", "true");
  style.textContent = CSS + SHELL_CSS + GALLERY_CSS + PULSAR_CSS + MULTIPLES_CSS;
  document.head.appendChild(style);
  return () => {
    style.remove();
  };
}
