# Adding a Visualization to Buzz Vizz

Buzz Vizz is structured as a **read-only relay observation platform** with a **Small Multiples gallery**. The observation layer (`src/observer/`) owns relay transport (direct Firehose WebSocket + Buzz `ctx.relay` HTTP fallback), NIP-42 authentication, event deduplication, presence polling, channel directory caching, and cache clearing.

Visualizations never manage relay connections directly. Instead, every visualization is registered declaratively in `src/gallery/registry.tsx` and receives a shared `observer: RelayObserver` prop from `BuzzVizzPage`. New views should consume `props.observer` directly (as `Stream` does); older views in this repo still import some helpers directly from `src/observer/` and `src/relay-bridge.ts`.

## 1. Create your visualization component

Create a component in `src/` accepting `VizComponentProps`:

```tsx
import { React } from "./react";
import type { VizComponentProps } from "./gallery";

export function MyViz({ observer, onControls }: VizComponentProps) {
  const [count, setCount] = React.useState(0);

  React.useEffect(() => {
    // Subscribe to the unified, deduplicated live event stream.
    return observer.subscribeLive((events) => {
      setCount((n) => n + events.length);
    });
  }, [observer]);

  React.useEffect(() => {
    onControls(null);
    return () => onControls(null);
  }, [onControls]);

  return <div>Observed {count} events</div>;
}
```

### What `observer` provides

| Method | Purpose |
| --- | --- |
| `subscribeLive(cb)` | Live deduplicated stream of entitled Nostr events (Firehose or Buzz session). |
| `queryEvents(filter, opts)` | Single-page historical query routed automatically over Firehose or HTTP fallback. |
| `queryEventsPaged(filter, opts)` | Multi-page historical query across entitled channels. |
| `pollPresenceForAuthors(authors)` | Bounded-concurrency kind `20001` presence snapshots. |
| `getProfileSummary(pubkey)` / `ensureProfiles(pubkeys)` | Cached user & agent profiles. |
| `listChannels()` / `getChannelName(id)` | Entitled channel metadata. |
| `getTypingSnapshot()` / `subscribeTyping(cb)` | Ephemeral kind `20002` typing state. |
| `navigateToConversation(channelId, opts)` | Deep-link back into a Buzz channel or message. |

## 2. Create a watch-sized Small Multiple thumbnail (required)

TypeScript (`VizDefinition` in `src/gallery/types.ts`) and our test suite (`validateVizRegistry`) enforce an **Edward Tufte Small Multiples** rule for every visualization in the gallery:

- **Shared watch-sized frame**: `thumbnailSpec.aspectRatio` must be `"1/1"` (`viewBox="0 0 120 120"`), rendered compactly (~148–168 px) so multiple views compare side by side at a glance.
- **Gestural miniature, zero text clutter**: Mimic the signature visual form of your visualization (no fake UI chrome, legends, or axis labels inside the square dial).
- **Static or subtle CSS motion only**: `thumbnailSpec.motion` must be `"static"` or `"subtle"`. Never spin up `<canvas>`, WebGL, `requestAnimationFrame`, or relay queries inside a gallery thumbnail.
- **Respect reduced motion**: Gate subtle CSS animation classes on `motion === "subtle"` so thumbnails gently animate on the gallery home screen while automatically disabling motion under `prefers-reduced-motion: reduce`.

Add your thumbnail component to `src/gallery/thumbnails.tsx`:

```tsx
export function MyVizThumbnail({ active, motion }: VizThumbnailProps) {
  return (
    <svg className="bv-gal-svg" viewBox="0 0 120 120" role="img" aria-label="My Viz miniature">
      {/* Crisp 1:1 watch-sized visual gesture */}
    </svg>
  );
}
```

## 3. Register it in `src/gallery/registry.tsx`

Append a single `defineViz({ ... })` entry to `VIZ_REGISTRY`:

```tsx
defineViz({
  id: "my-viz",
  title: "My Viz",
  subtitle: "Short 4-5 word summary",
  cadence: "Live stream",
  requires: ["live"],
  thumbnailSpec: {
    motion: "subtle",
    aspectRatio: "1/1",
    caption: "Accessible description of the visual gesture",
  },
  Thumbnail: MyVizThumbnail,
  Component: (props) => <MyViz {...props} />,
  showLogo: true,
  // Set hasAudio: true and render <StageMuteControl audio={engine} scopeRef={stageRef} />
  // if your visualization synthesizes Web Audio (shares mute preference & M shortcut).
}),
```

Once registered, Buzz Vizz automatically adds your visualization to:

- The **Gallery Home** small-multiples grid
- The **in-viz top navigation bar** switcher
- The **registry invariant tests**

## 4. Verify & rebuild

```bash
pnpm check
```

`pnpm check` runs TypeScript type checking, Vitest unit tests (including `validateVizRegistry`), and rebuilds the self-contained `plugin.js` bundle.
