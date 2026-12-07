import { React } from "../react";
import { StreamVignette } from "../art-stream";
import { TypingVignette } from "../art-typing";
import { CoronagraphVignette } from "../art-coronagraph";
import { PresenceVignette } from "../art-presence";
import { TraceVignette } from "../art-trace";
import { PulsarVignette } from "../art-pulsar";
import {
  CoronagraphThumbnail,
  PresenceThumbnail,
  PulsarThumbnail,
  StreamThumbnail,
  TraceThumbnail,
  TypingThumbnail,
} from "./thumbnails";
import { defineViz, type VizDefinition, validateVizRegistry } from "./types";

/**
 * Single registry for all visualizations in Buzz Vizz.
 * Order here drives both the Gallery Home wall and the primary navigation bar.
 *
 * To add a new visualization to the gallery:
 *   1. Build your visualization component consuming `props.observer` (RelayObserver).
 *   2. Build a 1:1 watch-sized Edward Tufte Small Multiple thumbnail mimicking its visual gesture.
 *   3. Add one `defineViz({ ... })` entry to `VIZ_REGISTRY` below.
 */
export const VIZ_REGISTRY = [
  defineViz({
    id: "stream",
    title: "Stream",
    subtitle: "Continuous fanfold telemetry printer of live relay events",
    cadence: "Live stream",
    requires: ["live"],
    thumbnailSpec: {
      motion: "subtle",
      aspectRatio: "1/1",
      caption: "Continuous fanfold telemetry printer of live Nostr events with tractor-feed sprockets and plotted ink marks",
    },
    Thumbnail: StreamThumbnail,
    Component: (props) => <StreamVignette {...props} />,
    showLogo: false,
  }),
  defineViz({
    id: "typing",
    title: "Typing",
    subtitle: "Dithered field of active typers",
    cadence: "Live stream",
    requires: ["live", "typing"],
    thumbnailSpec: {
      motion: "subtle",
      aspectRatio: "1/1",
      caption: "Bayer-dithered discs packed left for humans and right for agents",
    },
    Thumbnail: TypingThumbnail,
    Component: ({ onControls }) => <TypingVignette onControls={onControls} />,
    showLogo: true,
  }),
  defineViz({
    id: "coronagraph",
    title: "Coronagraph",
    subtitle: "24h cross-section of the relay",
    cadence: "Live + 24h",
    requires: ["live", "dayHistory"],
    thumbnailSpec: {
      motion: "subtle",
      aspectRatio: "1/1",
      caption: "Hatched polar section comparing agent and human density across days",
    },
    Thumbnail: CoronagraphThumbnail,
    Component: () => <CoronagraphVignette />,
    showLogo: true,
  }),
  defineViz({
    id: "presence",
    title: "Presence",
    subtitle: "People disc & tethered agents",
    cadence: "Live stream",
    requires: ["live", "presence", "neighborhoods"],
    thumbnailSpec: {
      motion: "subtle",
      aspectRatio: "1/1",
      caption: "Tilted 3D disc of people with agents floating above on vertical tethers",
    },
    Thumbnail: PresenceThumbnail,
    Component: ({ onControls }) => <PresenceVignette onControls={onControls} />,
    showLogo: true,
  }),
  defineViz({
    id: "trace",
    title: "Trace",
    subtitle: "24h causal score & cascades",
    cadence: "24h archive",
    requires: ["dayEvents", "live"],
    thumbnailSpec: {
      motion: "subtle",
      aspectRatio: "1/1",
      caption: "24-hour channel hairlines linked by reply, delegation, and citation arcs",
    },
    Thumbnail: TraceThumbnail,
    Component: ({ channelId, channelName, focusEventId, compact, onControls }) => (
      <TraceVignette
        channelId={channelId}
        channelName={channelName}
        focusEventId={focusEventId}
        compact={compact}
        onControls={onControls}
      />
    ),
    showLogo: false,
  }),
  defineViz({
    id: "pulse",
    title: "Pulse",
    subtitle: "Buzz community relay messages stacked by week or day",
    cadence: "Live + 24h",
    requires: ["live", "dayHistory"],
    thumbnailSpec: {
      motion: "subtle",
      aspectRatio: "1/1",
      caption: "Stacked Unknown Pleasures ridgelines where each row is a week (Sun–Sat) of 5-minute relay activity",
    },
    Thumbnail: PulsarThumbnail,
    Component: (props) => <PulsarVignette {...props} />,
    showLogo: true,
  }),
] as const;

export type VizId = (typeof VIZ_REGISTRY)[number]["id"];

export function getVizById(id: string | null | undefined): VizDefinition<VizId> | undefined {
  if (!id) return undefined;
  return VIZ_REGISTRY.find((viz) => viz.id === id);
}

// Enforce Small Multiples invariants at module load in tests and dev.
validateVizRegistry(VIZ_REGISTRY);
