import type { ReactElement, ReactNode } from "react";
import type { ObserverCapability, RelayObserver } from "../observer";

export type VizThumbnailMotion = "static" | "subtle";

/**
 * Edward Tufte Small Multiples contract for gallery thumbnails.
 * Every visualization in the gallery MUST supply a compact, shared-frame (1:1)
 * watch-sized gestural miniature using static or subtle CSS-only motion.
 */
export type VizThumbnailSpec = {
  /** Gallery thumbnails must never spin up canvas/WebGL loops or relay fetches. */
  readonly motion: VizThumbnailMotion;
  /** Shared square watch-face ratio across all small multiples for direct comparison. */
  readonly aspectRatio: "1/1";
  /** Concise accessible description of the visual gesture. */
  readonly caption: string;
};

export type VizThumbnailProps = {
  /** True when the observer is actively streaming data. */
  active: boolean;
  /** Declared motion mode from thumbnailSpec. */
  motion: VizThumbnailMotion;
};

export type VizComponentProps = {
  observer: RelayObserver;
  compact?: boolean;
  publicMode?: boolean;
  channelId?: string;
  channelName?: string;
  focusEventId?: string;
  onControls: (node: ReactNode) => void;
};

export type VizCadence = "Live stream" | "Live + 24h" | "24h archive";
export type VizHardwareRequirement = "webgpu";

/**
 * Strongly-typed registration entry for a Buzz Vizz visualization.
 * TypeScript enforces that every viz declares its observer capabilities
 * and provides a Tufte Small Multiple watch-sized thumbnail + spec.
 */
export type VizDefinition<Id extends string = string> = {
  readonly id: Id;
  readonly title: string;
  readonly subtitle: string;
  readonly cadence: VizCadence;
  readonly requires: readonly ObserverCapability[];
  /** Optional hardware requirement — hidden from gallery & navigation when unsupported on this machine. */
  readonly requiresHardware?: VizHardwareRequirement;
  readonly thumbnailSpec: VizThumbnailSpec;
  readonly Thumbnail: (props: VizThumbnailProps) => ReactElement;
  readonly Component: (props: VizComponentProps) => ReactElement;
  /** True when this visualization synthesizes audio and renders the unified bottom-right StageMuteControl. */
  readonly hasAudio?: boolean;
  /** True when this visualization provides its own tailored Export/Poster/Reel controls instead of the generic live Record button. */
  readonly hasCustomExport?: boolean;
};

/** Identity helper that preserves literal types while enforcing VizDefinition. */
export function defineViz<const Id extends string>(viz: VizDefinition<Id>): VizDefinition<Id> {
  return viz;
}

/**
 * Runtime invariant check for tests and plugin validation:
 * guarantees every registered viz conforms to the Small Multiples contract.
 */
export function validateVizRegistry(vizzes: readonly VizDefinition[]): void {
  const seen = new Set<string>();
  for (const viz of vizzes) {
    if (!viz.id || seen.has(viz.id)) {
      throw new Error(`Duplicate or empty viz id: "${viz.id}"`);
    }
    seen.add(viz.id);
    if (typeof viz.Thumbnail !== "function") {
      throw new Error(`Viz "${viz.id}" must provide a Thumbnail component.`);
    }
    if (typeof viz.Component !== "function") {
      throw new Error(`Viz "${viz.id}" must provide a Component.`);
    }
    if (viz.thumbnailSpec.aspectRatio !== "1/1") {
      throw new Error(`Viz "${viz.id}" thumbnail must use shared 1/1 small-multiples aspectRatio.`);
    }
    if (viz.thumbnailSpec.motion !== "static" && viz.thumbnailSpec.motion !== "subtle") {
      throw new Error(`Viz "${viz.id}" thumbnail motion must be "static" or "subtle".`);
    }
    if (!viz.thumbnailSpec.caption.trim()) {
      throw new Error(`Viz "${viz.id}" must provide a non-empty thumbnailSpec.caption.`);
    }
    if (!viz.requires.length) {
      throw new Error(`Viz "${viz.id}" must declare at least one ObserverCapability.`);
    }
  }
}
