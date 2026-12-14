import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apply, formatPluginTitle, inject, isDevPluginId } from "./index";
import workerSource from "./firehose-worker.cjs?raw";
import manifestRaw from "../manifest.json?raw";
import {
  configureRelayBridge,
  createBotClassifier,
  emitLiveEvents,
  getChannelMeta,
  getChannelName,
  pollPresenceForAuthors,
  resetLiveDedup,
  startRelayBridge,
  subscribeLive,
  type NostrEvent,
} from "./relay-bridge";
import { resetArtCounters, startArtCounters, subscribePresence } from "./art-counters";
import {
  extractReferencedEventIds,
  pickHonestColumnSpread,
  readStreamPalette,
  resolveStreamEventTimeMs,
  type StreamPunch,
} from "./art-stream-types";
import { collectTraceableLinks } from "./art-stream-renderers";
import {
  DAY_MS,
  buildConnectomeGraph,
  classifyGraphTraces,
  computeMindFocus,
  createRedactionMap,
  describeContentShape,
  describeEventTags,
  extractBuzzLinks,
  formatDayLabel,
  latencyBarRatio,
  localDayEndMs,
  localDayStartMs,
  orderChannelsStationary,
  parseTraceInput,
  shiftLocalDayMs,
  traceCausalPathway,
} from "./art-connectome-model";
import {
  computePlateLayout,
  findNearestMark,
  getPlateTheme,
  renderBasePlate,
  renderInteractiveOverlay,
} from "./art-trace-plates";

function makeRelayMock() {
  const snapshotRead = vi.fn(async (_filters: readonly { kinds?: readonly number[] }[]) => [] as NostrEvent[]);
  const readRemote = vi.fn(async (_filters: readonly { kinds?: readonly number[] }[]) => [] as NostrEvent[]);
  const session = {
    viewer: "a".repeat(64),
    subscribeLive: vi.fn(() => () => {}),
    snapshotRead,
    readRemote,
    profiles: {
      snapshot: () => new Map(),
      subscribe: () => () => {},
      ensure: async () => {},
      owner: () => undefined,
    },
  };
  return {
    snapshotRead,
    readRemote,
    relay: {
      snapshot: () => ({ status: "ready" as const, generation: 1, session, viewer: session.viewer }),
      subscribe: vi.fn(() => () => {}),
      retry: vi.fn(),
      disconnect: vi.fn(),
      clearCache: vi.fn(async () => {}),
    },
  };
}

function makeCanvasCtxMock() {
  return {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h,
    }),
    putImageData: vi.fn(),
    drawImage: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    arcTo: vi.fn(),
    ellipse: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    setLineDash: vi.fn(),
    getLineDash: () => [] as number[],
    stroke: vi.fn(),
    fill: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    transform: vi.fn(),
    setTransform: vi.fn(),
    resetTransform: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    measureText: () => ({ width: 10 }),
    createRadialGradient: () => ({ addColorStop: vi.fn() }),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
    createConicGradient: () => ({ addColorStop: vi.fn() }),
    createPattern: () => null,
  };
}

function setupDomMocks() {
  const ctx2d = makeCanvasCtxMock();
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx2d as unknown as CanvasRenderingContext2D);
  if (!window.matchMedia) {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
  }
}

describe("xyz.block.buzz-vizz", () => {
  afterEach(() => {
    cleanup();
    try {
      window.localStorage?.clear?.();
    } catch {
      // ignore in environments without storage
    }
  });

  it("declares react, pages, panels, relay, host, conversation, and navigation in inject", () => {
    expect(inject).toEqual(["react", "pages", "panels", "relay", "host", "conversation", "navigation"]);
  });

  it("registers Buzz Vizz on the left app dock (no top-right launcher) and side panel, uses snapshotRead, and switches between Presence, Typing, and Coronagraph", () => {
    setupDomMocks();
    const pages: {
      id: string;
      title: string;
      primary?: boolean;
      placement?: string;
      component: React.ComponentType;
    }[] = [];
    const panels: {
      id: string;
      title: string;
      launcher?: { icon: string; target: string };
      channelPlacement?: string;
      channelLauncher?: React.ComponentType;
      channelMenu?: { label: string };
      matches: (target: string) => boolean;
      component: React.ComponentType;
    }[] = [];
    const cleanups: (() => void)[] = [];
    const { relay, snapshotRead, readRemote } = makeRelayMock();

    apply({
      react: React,
      relay,
      effect: (fn: () => () => void) => {
        const stop = fn();
        if (stop) cleanups.push(stop);
      },
      pages: {
        register: (p: (typeof pages)[number]) => {
          pages.push(p);
        },
      },
      panels: {
        register: (p: (typeof panels)[number]) => {
          panels.push(p);
        },
      },
    } as never);

    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({
      id: "main",
      title: "Buzz Vizz",
      primary: true,
      placement: "topbar",
    });
    expect(panels).toHaveLength(1);
    expect(panels[0]).toMatchObject({
      id: "vizz",
      title: "Buzz Vizz",
      channelPlacement: "side",
    });
    expect(panels[0].launcher).toBeUndefined();
    expect(panels[0].channelLauncher).toBeUndefined();
    expect(panels[0].channelMenu).toBeUndefined();
    expect(panels[0].matches("buzz-vizz-panel:xyz.block.buzz-vizz")).toBe(true);
    expect(panels[0].matches("buzz-vizz-panel:other.plugin")).toBe(false);
    expect(panels[0].matches("buzz-vizz:panel")).toBe(true);
    expect(panels[0].matches("buzz-vizz:trace:abc123")).toBe(true);
    expect(panels[0].matches("other")).toBe(false);
    expect(document.querySelector("style[data-buzz-vizz]")).not.toBeNull();

    // Demand-driven: zero relay queries while Buzz Vizz has not been started
    expect(snapshotRead).not.toHaveBeenCalled();
    expect(readRemote).not.toHaveBeenCalled();

    // Render side panel — opens on the Tufte Small Multiples Gallery and auto-starts observing
    const Panel = panels[0].component;
    render(React.createElement(Panel));

    // Unified ObserverMenu pill is present on Gallery Home (tucking Clear all caches / Pause / Anonymous mode inside)
    const obsMenuBtn = screen.getByRole("button", { name: /Buzz reader|Observing|Connecting/i });
    expect(obsMenuBtn).toBeTruthy();
    fireEvent.click(obsMenuBtn);
    expect(screen.getByRole("menuitem", { name: /Clear all caches/i })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Pause observing/i })).toBeTruthy();
    expect(screen.getByRole("menuitemcheckbox", { name: /Anonymous mode/i })).toBeTruthy();
    fireEvent.click(obsMenuBtn);
    expect(screen.getByRole("button", { name: /Presence/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Typing/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Coronagraph/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Trace/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Stream/i })).toBeTruthy();

    // Clicking a watch-sized gallery tile initiates observation and opens that visualization
    fireEvent.click(screen.getByRole("button", { name: /Presence/i }));

    // Queries go through snapshotRead (not readRemote) for relay-wide visibility
    expect(snapshotRead).toHaveBeenCalled();
    expect(readRemote).not.toHaveBeenCalled();

    // Presence in Ungrouped mode, with ← Gallery and inline viz switcher
    expect(screen.getByRole("button", { name: /Gallery/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Presence" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Typing" })).toBeTruthy();
    const ungroupedBtn = screen.getByRole("button", { name: "Ungrouped" });
    const groupByChBtn = screen.getByRole("button", { name: "Group by channel" });
    expect(ungroupedBtn.getAttribute("aria-pressed")).toBe("true");
    expect(groupByChBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(groupByChBtn);
    expect(groupByChBtn.getAttribute("aria-pressed")).toBe("true");
    expect(ungroupedBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(ungroupedBtn);
    expect(ungroupedBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Find me/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Play sequence/i })).toBeTruthy();

    // Switch directly to Typing via inline switcher (no subbar, no bottom-right Buzz icon; mute lives in bottom-right stage control when Web Audio is available)
    fireEvent.click(screen.getByRole("button", { name: "Typing" }));
    expect(screen.getByRole("button", { name: "Typing" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("img", { name: /Typing across the relay, as a field of keys/i })).toBeTruthy();
    expect(screen.queryByRole("toolbar", { name: /Typing controls/i })).toBeNull();
    expect(screen.queryByRole("img", { name: "Buzz" })).toBeNull();
    expect(screen.getByText(/typing\/s/i)).toBeTruthy();

    // Switch directly to Coronagraph via inline switcher
    fireEvent.click(screen.getByRole("button", { name: "Coronagraph" }));
    expect(screen.getByRole("button", { name: "Coronagraph" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("img", { name: "Section through the relay" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Buzz" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Find me/i })).toBeNull();

    // Return to Gallery home via ← Gallery
    fireEvent.click(screen.getByRole("button", { name: /Gallery/i }));
    expect(screen.getByRole("region", { name: "Relay observer status" })).toBeTruthy();
    const galleryObsPill = screen.getByRole("button", { name: /Buzz reader|Observing|Connecting/i });
    fireEvent.click(galleryObsPill);
    fireEvent.click(screen.getByRole("menuitem", { name: /Pause observing/i }));
    expect(screen.getByRole("button", { name: /Resume observing/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Resume observing/i }));
    expect(screen.getByRole("button", { name: /Buzz reader|Observing|Connecting/i })).toBeTruthy();

    // Teardown removes injected stylesheet
    for (const stop of cleanups) stop();
    expect(document.querySelector("style[data-buzz-vizz]")).toBeNull();
  });

  it("opens in side panel by default from the left dock, expands into full page preserving active viz, and closes back to previous Buzz visit", async () => {
    setupDomMocks();
    const pages: {
      id: string;
      pluginId?: string;
      component: React.ComponentType<{ navigation?: { entryId?: string } }>;
    }[] = [];
    const panels: {
      id: string;
      component: React.ComponentType<{
        target?: string;
        channelContext?: { channelId?: string; channelName?: string };
        context?: { channelId?: string };
        close?: () => void;
      }>;
    }[] = [];
    const cleanups: (() => void)[] = [];
    const { relay } = makeRelayMock();

    const previousTarget = {
      version: 1 as const,
      kind: "conversation" as const,
      scope: { viewer: "a".repeat(64), communityOrigin: "https://relay.example.org" },
      channelId: "ch-general",
    };
    let currentEntry = { id: "visit-channel", target: previousTarget as Record<string, unknown> };
    const navListeners = new Set<() => void>();
    const open = vi.fn(async (target: Record<string, unknown>) => {
      currentEntry = { id: "visit-vizz-page", target };
      navListeners.forEach((cb) => cb());
      return { status: "opened" as const };
    });
    const dismiss = vi.fn();
    const back = vi.fn();
    const requestOpen = vi.fn(() => true);

    apply({
      react: React,
      relay,
      navigation: {
        snapshot: () => ({ entry: currentEntry, canGoBack: true, canGoForward: false }),
        subscribe: (cb: () => void) => {
          navListeners.add(cb);
          return () => navListeners.delete(cb);
        },
        open,
        dismiss,
        back,
      },
      effect: (fn: () => () => void) => {
        const stop = fn();
        if (stop) cleanups.push(stop);
      },
      pages: {
        register: (p: (typeof pages)[number]) => {
          pages.push({ ...p, pluginId: "xyz.block.buzz-vizz.dev" });
        },
        snapshot: () => pages,
      },
      panels: {
        register: (p: (typeof panels)[number]) => {
          panels.push(p);
        },
        requestOpen,
      },
    } as never);

    const Panel = panels[0].component;
    const Page = pages[0].component;

    // 0. Clicking the left-dock icon from a conversation redirects back to the conversation and opens the side panel
    const { unmount: unmountRedirect } = render(
      React.createElement(Page, { navigation: { entryId: "visit-dock-click" } }),
    );
    await waitFor(() => {
      expect(open).toHaveBeenCalledWith(previousTarget, { replace: true });
      expect(requestOpen).toHaveBeenCalledWith({
        target: "buzz-vizz-panel:xyz.block.buzz-vizz.dev",
        channelId: "ch-general",
      });
    });
    unmountRedirect();
    open.mockClear();

    // 1. Side panel shows "Full page" on Gallery home and inside active views
    const closeCompanion = vi.fn();
    const { unmount: unmountPanel } = render(
      React.createElement(Panel, { target: "buzz-vizz:panel", close: closeCompanion }),
    );
    expect(screen.getByRole("button", { name: "Open full page view" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close full page view" })).toBeNull();

    // Open Coronagraph in side panel, then click "Full page"
    fireEvent.click(screen.getByRole("button", { name: /Coronagraph/i }));
    fireEvent.click(screen.getByRole("button", { name: "Open full page view" }));

    expect(closeCompanion).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith({
      version: 1,
      kind: "page",
      pluginId: "xyz.block.buzz-vizz.dev",
      pageId: "main",
    });
    unmountPanel();

    // 2. Full page opens directly into Coronagraph (preserved from side panel) and shows Close button
    const { unmount: unmountPage } = render(
      React.createElement(Page, { navigation: { entryId: "visit-vizz-page" } }),
    );
    expect(screen.getByRole("button", { name: "Coronagraph" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("button", { name: "Open full page view" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close full page view" })).toBeTruthy();

    // Return to Gallery home in full page — Close button remains available
    fireEvent.click(screen.getByRole("button", { name: /Gallery/i }));
    fireEvent.click(screen.getByRole("button", { name: "Close full page view" }));

    expect(dismiss).toHaveBeenCalledWith(["visit-vizz-page"], previousTarget);
    unmountPage();

    // 3. Channel side-pane tab ("Trace in Buzz Vizz") expands without calling tab close() (avoiding history race)
    open.mockClear();
    const closeChannelTab = vi.fn();
    const traceEventId = "e".repeat(64);
    const { unmount: unmountChannelPanel } = render(
      React.createElement(Panel, {
        target: `buzz-vizz:trace:${traceEventId}?h=ch-general`,
        channelContext: { channelId: "ch-general", channelName: "general" },
        close: closeChannelTab,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Open full page view" }));
    expect(closeChannelTab).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith({
      version: 1,
      kind: "page",
      pluginId: "xyz.block.buzz-vizz.dev",
      pageId: "main",
    });
    unmountChannelPanel();

    // Full page mounts straight into Trace with the handed-off focus event
    const { unmount: unmountTracePage } = render(
      React.createElement(Page, { navigation: { entryId: "visit-vizz-trace" } }),
    );
    expect(screen.getByRole("button", { name: "Trace" }).getAttribute("aria-current")).toBe("page");
    unmountTracePage();

    for (const stop of cleanups) stop();
  });

  it("falls back to navigation.back() or home when closing full page without dismiss", () => {
    setupDomMocks();
    const pages: {
      id: string;
      component: React.ComponentType<{ navigation?: { entryId?: string } }>;
    }[] = [];
    const cleanups: (() => void)[] = [];
    const { relay } = makeRelayMock();
    const back = vi.fn();
    const open = vi.fn(async () => ({ status: "opened" as const }));

    apply({
      react: React,
      relay,
      navigation: {
        snapshot: () => ({
          entry: { id: "v1", target: { version: 1, kind: "page", pluginId: "xyz.block.buzz-vizz", pageId: "main" } },
          canGoBack: true,
          canGoForward: false,
        }),
        subscribe: () => () => {},
        open,
        back,
      },
      effect: (fn: () => () => void) => {
        const stop = fn();
        if (stop) cleanups.push(stop);
      },
      pages: {
        register: (p: (typeof pages)[number]) => pages.push(p),
      },
      panels: {
        register: () => {},
      },
    } as never);

    const Page = pages[0].component;
    const { unmount } = render(React.createElement(Page));
    fireEvent.click(screen.getByRole("button", { name: "Close full page view" }));
    expect(back).toHaveBeenCalledTimes(1);
    unmount();

    for (const stop of cleanups) stop();
  });

  it("unwraps relay-synthesized kind 20001 p-tags onto subject pubkeys", async () => {
    const relayPubkey = "0".repeat(64);
    const alice = "1".repeat(64);
    const bob = "2".repeat(64);
    const { relay, snapshotRead } = makeRelayMock();
    snapshotRead.mockImplementation(async (filters: readonly { kinds?: readonly number[] }[]) => {
      if (filters[0]?.kinds?.includes(20001)) {
        return [
          { id: "e1", pubkey: relayPubkey, created_at: 1000, kind: 20001, tags: [["p", alice]], content: "online" },
          { id: "e2", pubkey: relayPubkey, created_at: 1000, kind: 20001, tags: [["p", bob]], content: "away" },
        ] as never;
      }
      return [];
    });

    const cleanups: (() => void)[] = [];
    apply({
      react: React,
      relay,
      effect: (fn: () => () => void) => {
        const stop = fn();
        if (stop) cleanups.push(stop);
      },
      pages: { register: vi.fn() },
      panels: { register: vi.fn() },
    } as never);

    const seen: NostrEvent[] = [];
    const off = subscribeLive((batch) => seen.push(...batch));
    const count = await pollPresenceForAuthors([alice, bob]);
    off();
    for (const stop of cleanups) stop();

    expect(count).toBe(2);
    expect(seen.map((e) => [e.pubkey, e.content])).toEqual([
      [alice, "online"],
      [bob, "away"],
    ]);
  });

  it("spawns firehose worker, shows Connect Firehose when unpaired, and streams live events once live", async () => {
    setupDomMocks();
    const pages: { id: string; title: string; component: React.ComponentType }[] = [];
    const cleanups: (() => void)[] = [];
    const { relay } = makeRelayMock();

    let emitStdout: ((data: string) => void) | undefined;
    const writes: string[] = [];
    const kill = vi.fn(async () => {});
    const spawn = vi.fn(async (_id: string, opts?: { onStdout?: (s: string) => void }) => {
      emitStdout = opts?.onStdout;
      return {
        write: vi.fn(async (data: string) => {
          writes.push(data);
        }),
        end: vi.fn(async () => {}),
        kill,
        exited: new Promise<number | null>(() => {}),
      };
    });

    apply({
      react: React,
      relay,
      host: { spawn, runCommand: vi.fn(), request: vi.fn() },
      effect: (fn: () => () => void) => {
        const stop = fn();
        if (stop) cleanups.push(stop);
      },
      pages: {
        register: (p: { id: string; title: string; component: React.ComponentType }) => {
          pages.push(p);
        },
      },
      panels: { register: vi.fn() },
    } as never);

    // Demand-driven: firehose worker does NOT spawn on apply(ctx) while Buzz Vizz is closed
    expect(spawn).not.toHaveBeenCalled();

    const Page = pages[0].component;
    render(React.createElement(Page));

    // Opening Buzz Vizz auto-starts observation with zero manual "Start observing" click
    expect(spawn).toHaveBeenCalledWith("firehose", expect.objectContaining({ onStdout: expect.any(Function) }));

    await Promise.resolve();
    await Promise.resolve();
    expect(writes.length).toBe(2);
    expect(JSON.parse(writes[1])).toEqual({ cmd: "start", viewer: "a".repeat(64) });

    // When unpaired, Gallery Home shows a single upfront "Connect full relay stream" CTA
    emitStdout?.(`${JSON.stringify({ type: "status", status: "unpaired", channels: 0, paired: false })}\n`);
    expect(await screen.findByRole("button", { name: /Connect full relay stream/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Connect full relay stream/i }));
    expect(writes.some((w) => w.includes('"cmd":"pair"'))).toBe(true);

    // Open Presence tile so in-viz observer menu & live event stream are verified
    fireEvent.click(screen.getByRole("button", { name: /Presence/i }));

    const received: NostrEvent[] = [];
    const off = subscribeLive((batch) => received.push(...batch));
    emitStdout?.(`${JSON.stringify({ type: "status", status: "live", channels: 7245, paired: true })}\n`);
    emitStdout?.(
      `${JSON.stringify({
        type: "events",
        events: [
          { id: "ev-live", pubkey: "3".repeat(64), created_at: 2000, kind: 20002, tags: [], content: "" },
          { id: "ev-live", pubkey: "3".repeat(64), created_at: 2000, kind: 20002, tags: [], content: "" },
        ],
      })}\n`,
    );
    const observingBtn = await screen.findByRole("button", { name: /Observing · 7,245 ch/i });
    expect(observingBtn).toBeTruthy();
    // Bounded event.id dedup drops the duplicate live delivery
    expect(received.map((e) => e.id)).toEqual(["ev-live"]);

    // Clicking Observing opens the observation menu with Clear all caches, Pause observing, & Disconnect direct stream
    fireEvent.click(observingBtn);
    const clearItem = screen.getByRole("menuitem", { name: /Clear all caches/i });
    expect(clearItem).toBeTruthy();
    fireEvent.click(clearItem);
    await Promise.resolve();
    expect(writes.some((w) => w.includes('"cmd":"clearCache"'))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Observing · 7,245 ch/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Disconnect direct stream/i }));
    expect(writes.some((w) => w.includes('"cmd":"unpair"'))).toBe(true);

    off();
    for (const stop of cleanups) stop();
    expect(kill).toHaveBeenCalled();
  });

  it("renders all three 24-hour gestural Trace plates (Score, Dial, Cascade), pins cross-channel traces, and opens messages in Buzz", async () => {
    setupDomMocks();
    const humanPk = "1".repeat(64);
    const agentPk = "2".repeat(64);
    const msg1 = "a".repeat(64);
    const msg2 = "b".repeat(64);
    const msg3 = "c".repeat(64);
    const ch1 = "11111111-1111-4111-8111-111111111111";
    const ch2 = "22222222-2222-4222-8222-222222222222";

    const profilesMap = new Map([
      [humanPk, { name: "alice", username: "alice" }],
      [agentPk, { name: "Atlas", username: "atlas", isAgent: true as const, ownerPubkey: humanPk }],
    ]);

    const nowSec = Math.floor(Date.now() / 1000);
    const traceEvents: NostrEvent[] = [
      {
        id: msg1,
        pubkey: humanPk,
        created_at: nowSec - 600,
        kind: 9,
        tags: [
          ["h", ch1],
          ["p", agentPk],
          ["ms", "100"],
        ],
        content: "can we draw all 24 hours as gestural ink plates?",
      },
      {
        id: msg2,
        pubkey: agentPk,
        created_at: nowSec - 594,
        kind: 9,
        tags: [
          ["h", ch1],
          ["auth", humanPk],
          ["buzz:request", msg1],
          ["ms", "500"],
        ],
        content: "Yes — Marey Score, 24-Hour Dial, and Cascade Field.",
      },
      {
        id: msg3,
        pubkey: humanPk,
        created_at: nowSec - 560,
        kind: 9,
        tags: [
          ["h", ch2],
          ["ms", "0"],
        ],
        content: `Sharing update from buzz://message?channel=${ch1}&id=${msg2}`,
      },
    ];

    const snapshotRead = vi.fn(async (filters: readonly { "#h"?: readonly string[]; ids?: readonly string[] }[]) => {
      if (filters[0]?.ids?.includes(msg2)) return [traceEvents[1]];
      return traceEvents;
    });

    const openNav = vi.fn(async () => ({ status: "opened" }));

    const session = {
      viewer: humanPk,
      subscribeLive: vi.fn(() => () => {}),
      snapshotRead,
      readRemote: vi.fn(async () => []),
      profiles: {
        snapshot: () => profilesMap,
        subscribe: () => () => {},
        ensure: async () => {},
        owner: (pk: string) => (pk === agentPk ? humanPk : undefined),
      },
      channels: {
        list: () => ({
          status: "ready" as const,
          channels: [
            { id: ch1, name: "design-sync", lastActivityAt: nowSec - 594 },
            { id: ch2, name: "plugin-marketplace", lastActivityAt: nowSec - 560 },
          ],
        }),
        get: (id: string) =>
          id === ch1
            ? { id: ch1, name: "design-sync" }
            : id === ch2
              ? { id: ch2, name: "plugin-marketplace" }
              : undefined,
        subscribeList: () => () => {},
        ensureList: () => {},
      },
      typing: {
        snapshot: () => [],
        subscribe: () => () => {},
      },
    };

    const relay = {
      snapshot: () => ({
        status: "ready" as const,
        generation: 1,
        scope: `wss://buzz.example:${humanPk}`,
        session,
        viewer: humanPk,
      }),
      subscribe: vi.fn(() => () => {}),
      retry: vi.fn(),
      disconnect: vi.fn(),
      clearCache: vi.fn(async () => {}),
    };

    const panels: { component: React.ComponentType<Record<string, unknown>>; matches: (t: string) => boolean }[] = [];
    const actions: { id: string; title: string; component: React.ComponentType<Record<string, unknown>> }[] = [];
    const cleanups: (() => void)[] = [];

    apply({
      react: React,
      relay,
      navigation: { open: openNav },
      effect: (fn: () => () => void) => {
        const stop = fn();
        if (stop) cleanups.push(stop);
      },
      pages: { register: vi.fn() },
      panels: { register: (p: (typeof panels)[number]) => panels.push(p) },
      conversation: { registerMessageAction: (a: (typeof actions)[number]) => actions.push(a) },
    } as never);

    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ id: "trace-message", title: "Trace in Buzz Vizz" });

    // Invoking the message action opens buzz-vizz:trace:<id>?h=<ch>
    const openMock = vi.fn(() => true);
    const closeMock = vi.fn();
    const ActionComp = actions[0].component;
    const actionRender = render(
      React.createElement(ActionComp, {
        message: { id: msg2, channelId: ch1 },
        open: openMock,
        close: closeMock,
      }),
    );
    expect(openMock).toHaveBeenCalledWith(`buzz-vizz:trace:${msg2}?h=${encodeURIComponent(ch1)}`);
    expect(closeMock).toHaveBeenCalled();
    actionRender.unmount();

    // Render panel opened directly onto msg2 trace target
    const Panel = panels[0].component;
    render(
      React.createElement(Panel, {
        target: `buzz-vizz:trace:${msg2}?h=${encodeURIComponent(ch1)}`,
        channelContext: { channelId: ch1, channelName: "design-sync" },
        close: vi.fn(),
      }),
    );

    // Automatically opens Trace on 24-Hour Dial + sparse public-safe Nostr Linkage Sheet
    const sheet = await screen.findByLabelText("Nostr linkage sheet");
    expect(sheet).toBeTruthy();
    expect(screen.getByRole("img", { name: /24-Hour Dial/i })).toBeTruthy();
    expect(screen.getByText(/rings: inner quiet → outer busiest/i)).toBeTruthy();
    // Verify plate button order: Dial, Score, Cascade
    const plateGroup = screen.getByRole("group", { name: "Trace plate" });
    expect([...plateGroup.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Dial", "Score", "Cascade"]);
    expect(screen.getByText(/Cross-channel/i)).toBeTruthy();
    expect(screen.getByText(/3 events/i)).toBeTruthy();
    expect(screen.getByText(/buzz:request → 01/i)).toBeTruthy();
    expect(screen.getByText(/buzz:\/\/ cite → 02/i)).toBeTruthy();
    expect(screen.getAllByText(/kind:9/i).length).toBe(3);
    // SVG hairline DAG rail visually connects the 3 events (2 parent->child edges + 3 nodes)
    expect(sheet.querySelectorAll("svg.bv-ls-rail path.bv-ls-rail-edge").length).toBe(2);
    expect(sheet.querySelectorAll("svg.bv-ls-rail circle.bv-ls-rail-node").length).toBe(3);
    // Mad Libs-style top-level trace overview describes actor role, label, channel span, and participant counts
    const overview = screen.getByLabelText("Trace overview");
    expect(overview.textContent).toMatch(/This trace starts with human alice in #design-sync, followed by 2 events across 2 channels involving 1 human and 1 agent/i);

    // Public-safe by default: zero raw message prose is shown until Peek is explicitly enabled
    expect(screen.queryByText(/Yes — Marey Score, 24-Hour Dial, and Cascade Field/i)).toBeNull();
    expect(screen.queryByText(/can we draw all 24 hours as gestural ink plates\?/i)).toBeNull();
    // + Bridges is gone from the toolbar
    expect(screen.queryByRole("button", { name: /\+ Bridges/i })).toBeNull();

    // Opt-in local Peek shows text and toggles cleanly back off
    fireEvent.click(screen.getByRole("button", { name: "Peek" }));
    expect(screen.getByText(/Yes — Marey Score, 24-Hour Dial, and Cascade Field/i)).toBeTruthy();
    expect(screen.getByText(/can we draw all 24 hours as gestural ink plates\?/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide text" }));
    expect(screen.queryByText(/Yes — Marey Score, 24-Hour Dial, and Cascade Field/i)).toBeNull();

    // Step forward to msg3 and back to msg2
    expect(screen.getByText("02/03")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(screen.getByText("03/03")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous step" }));
    expect(screen.getByText("02/03")).toBeTruthy();

    // Open in Buzz acts on the focused step (msg2)
    fireEvent.click(screen.getByRole("button", { name: /Open in Buzz/i }));
    expect(openNav).toHaveBeenCalledWith(
      expect.objectContaining({
        version: 1,
        kind: "conversation",
        channelId: ch1,
        messageId: msg2,
      }),
    );

    // Frame button zooms into the trace's time span and flips to 24h
    fireEvent.click(screen.getByRole("button", { name: "Frame" }));
    expect(screen.getByRole("button", { name: "24h" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "24h" }));
    expect(screen.getByRole("button", { name: "Frame" })).toBeTruthy();

    // Trace Type filter ribbon counts and filters cleanly
    const crossFilterBtn = screen.getByRole("button", { name: /Cross-Ch/i });
    expect(crossFilterBtn.textContent).toContain("1");
    fireEvent.click(crossFilterBtn);
    expect(crossFilterBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(crossFilterBtn);
    expect(crossFilterBtn.getAttribute("aria-pressed")).toBe("false");

    // Anonymous mode toggle in the Observing dropdown pseudonymizes names, hides Peek & Open in Buzz, and stamps ANON
    fireEvent.click(screen.getByRole("button", { name: /Buzz reader|Observing/i }));
    const publicToggle = screen.getByRole("menuitemcheckbox", { name: /Anonymous mode/i });
    expect(publicToggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(publicToggle);
    expect(publicToggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("button", { name: "Peek" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Open in Buzz/i })).toBeNull();
    expect(screen.getByText("ANON")).toBeTruthy();
    expect(screen.getAllByText(/#ch-01/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/#design-sync/i)).toBeNull();
    // Turn Anonymous mode back off
    fireEvent.click(publicToggle);
    expect(publicToggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("button", { name: "Peek" })).toBeTruthy();
    // Close the Observing dropdown
    fireEvent.click(screen.getByRole("button", { name: /Buzz reader|Observing/i }));

    // Switch through Score and Cascade (Dial was default first)
    fireEvent.click(screen.getByRole("button", { name: "Score" }));
    expect(screen.getByRole("button", { name: "Score" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("img", { name: /Marey Score/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cascade" }));
    expect(screen.getByRole("button", { name: "Cascade" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("img", { name: /Cascade Field/i })).toBeTruthy();
    expect(screen.getByText(/y-axis: reply depth from origin/i)).toBeTruthy();

    // Vertical wheel zooms into the chart and reveals Reset day; horizontal wheel pans smoothly without resetting
    const cascadeCanvas = screen.getByRole("img", { name: /Cascade Field/i });
    fireEvent.wheel(cascadeCanvas, { deltaY: -80, deltaX: 0, clientX: 400, clientY: 200 });
    expect(screen.getByRole("button", { name: "Reset day" })).toBeTruthy();
    fireEvent.wheel(cascadeCanvas, { deltaY: 0, deltaX: 60, clientX: 400, clientY: 200 });
    expect(screen.getByRole("button", { name: "Reset day" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset day" }));
    expect(screen.queryByRole("button", { name: "Reset day" })).toBeNull();

    // Toggle My Fleet
    fireEvent.click(screen.getByRole("button", { name: "My Fleet" }));
    expect(screen.getByRole("button", { name: "My Fleet" }).getAttribute("aria-pressed")).toBe("true");

    // Day pagination: Next day and Today are disabled on Today; Previous day queries yesterday's full 00:00–24:00 window and enables Today
    const prevDayBtn = screen.getByRole("button", { name: "Previous day" });
    const nextDayBtn = screen.getByRole("button", { name: "Next day" }) as HTMLButtonElement;
    const todayBtn = screen.getByRole("button", { name: "Today" }) as HTMLButtonElement;
    expect(nextDayBtn.disabled).toBe(true);
    expect(todayBtn.disabled).toBe(true);

    fireEvent.click(prevDayBtn);
    expect((screen.getByRole("button", { name: "Today" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Next day" }) as HTMLButtonElement).disabled).toBe(false);

    // Verify yesterday's exact local-day [since, until] range was covered by parallel slices
    const yestStartSec = Math.floor(shiftLocalDayMs(localDayStartMs(Date.now()), -1) / 1000);
    const yestEndSec = Math.floor(localDayEndMs(shiftLocalDayMs(localDayStartMs(Date.now()), -1)) / 1000) - 1;
    await vi.waitFor(() => {
      const yestCalls = snapshotRead.mock.calls
        .map((call) => call[0]?.[0] as { since?: number; until?: number } | undefined)
        .filter((f): f is { since: number; until: number } =>
          Boolean(f && typeof f.since === "number" && typeof f.until === "number" && f.since >= yestStartSec && f.until <= yestEndSec),
        );
      expect(yestCalls.length).toBeGreaterThanOrEqual(1);
      expect(Math.min(...yestCalls.map((f) => f.since))).toBe(yestStartSec);
      expect(Math.max(...yestCalls.map((f) => f.until))).toBe(yestEndSec);
    });

    // Clicking the date trigger opens the calendar popover with month grid & quick jumps
    fireEvent.click(screen.getByRole("button", { name: "Choose date" }));
    expect(screen.getByRole("dialog", { name: "Choose date" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "7d ago" }));
    expect(screen.queryByRole("dialog", { name: "Choose date" })).toBeNull();

    // Clicking Today jumps back cleanly and disables Today + Next day again
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect((screen.getByRole("button", { name: "Today" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Next day" }) as HTMLButtonElement).disabled).toBe(true);

    for (const stop of cleanups) stop();
  });

  it("computes causal depth, cascade roots, strict vs bridged traces, and hit-testable plate geometry across Score, Dial, and Cascade", () => {
    const chA = "aaaa1111-bbbb-4ccc-8ddd-eeeeeeee0001";
    const chB = "aaaa1111-bbbb-4ccc-8ddd-eeeeeeee0002";
    const chC = "aaaa1111-bbbb-4ccc-8ddd-eeeeeeee0003";
    const chD = "aaaa1111-bbbb-4ccc-8ddd-eeeeeeee0004";
    const human1 = "1".repeat(64);
    const human2 = "2".repeat(64);
    const agent1 = "3".repeat(64);
    const ev1 = "a".repeat(64);
    const ev2 = "b".repeat(64);
    const ev3 = "c".repeat(64);
    const ev4 = "d".repeat(64);
    const ev5 = "e".repeat(64);

    const baseSec = 1_796_060_000;
    const events: NostrEvent[] = [
      { id: ev1, pubkey: human1, created_at: baseSec, kind: 9, tags: [["h", chA], ["p", agent1]], content: "Start in A" },
      {
        id: ev2,
        pubkey: agent1,
        created_at: baseSec + 10,
        kind: 9,
        tags: [["h", chA], ["auth", human1], ["buzz:request", ev1]],
        content: "Agent answered in A",
      },
      {
        id: ev3,
        pubkey: agent1,
        created_at: baseSec + 90,
        kind: 9,
        tags: [["h", chB], ["auth", human1]],
        content: `Carried result over from buzz://message?channel=${chA}&id=${ev2}`,
      },
      {
        id: ev5,
        pubkey: agent1,
        created_at: baseSec + 110,
        kind: 9,
        tags: [["h", chD], ["auth", human1]],
        content: "Agent also posted in unrelated channel D without citing A or B",
      },
      {
        id: ev4,
        pubkey: human2,
        created_at: baseSec + 120,
        kind: 9,
        tags: [["h", chC]],
        content: "Unrelated conversation in C",
      },
    ];

    expect(extractBuzzLinks(events[2].content)).toEqual([{ channelId: chA, eventId: ev2, threadId: undefined }]);
    expect(parseTraceInput(`buzz://message?channel=${chA}&id=${ev2}`)).toEqual({ channelId: chA, eventId: ev2 });
    expect(latencyBarRatio(0)).toBe(0);
    expect(latencyBarRatio(60_000)).toBeGreaterThan(latencyBarRatio(1_000));

    const nowMs = (baseSec + 300) * 1000;
    const graph = buildConnectomeGraph(events, {
      nowMs,
      currentChannelId: chA,
      typingSignals: [{ channelId: chB, pubkey: agent1, atMs: nowMs - 2000 }],
      resolveChannelName: (id) => (id === chA ? "alpha" : id === chB ? "beta" : id === chC ? "gamma" : "delta"),
      resolveProfile: (pk) =>
        pk === agent1
          ? { name: "Atlas", isAgent: true, owner: human1 }
          : { name: pk === human1 ? "alice" : "pat", isAgent: false },
    });

    // Causal depth & cascade root computation
    expect(graph.eventById.get(ev1)?.depth).toBe(0);
    expect(graph.eventById.get(ev2)?.depth).toBe(1);
    expect(graph.eventById.get(ev3)?.depth).toBe(2);
    expect(graph.eventById.get(ev3)?.cascadeRootId).toBe(ev1);
    expect(graph.eventById.get(ev1)?.descendantCount).toBe(2);
    expect(graph.maxDepth).toBe(2);
    expect(graph.cascadeCount).toBe(1);
    expect(graph.eventById.get(ev4)?.depth).toBe(0);

    // Stationary ordering preserves previously placed channel order even when rebuilt
    const initialOrder = graph.channels.map((c) => c.id);
    const reversedInput = [...graph.channels].reverse();
    const pinned = orderChannelsStationary(reversedInput, graph.crossChannelBundles, initialOrder);
    expect(pinned.map((c) => c.id)).toEqual(initialOrder);

    // Strict causal pathway (default): spans chA -> chB via explicit buzz:// citation, excludes chD actor bridge & chC
    const strictPath = traceCausalPathway(graph, { eventId: ev2 }, (pk) => pk.slice(0, 6));
    expect(strictPath).not.toBeNull();
    expect(strictPath!.includeBridges).toBe(false);
    expect(strictPath!.steps.map((s) => s.event.id)).toEqual([ev1, ev2, ev3]);
    expect(strictPath!.channelIds.has(chD)).toBe(false);
    expect(strictPath!.crossChannelHops).toBe(1);
    expect(strictPath!.availableBridgeCount).toBeGreaterThanOrEqual(1);

    // Explicit '+ Bridges' opt-in includes actor bridge into chD without snowballing unrelated chC
    const bridgedPath = traceCausalPathway(graph, { eventId: ev2 }, (pk) => pk.slice(0, 6), { includeBridges: true });
    expect(bridgedPath!.channelIds.has(chD)).toBe(true);
    expect(bridgedPath!.channelIds.has(chC)).toBe(false);

    // My Fleet for human1 pulls in owned agent1 across chA, chB, chD, excluding human2/chC
    const fleet = computeMindFocus(graph, human1, { includeFleet: true, label: "My Fleet" });
    expect(fleet.actorPubkeys.has(agent1)).toBe(true);
    expect(fleet.channelIds.has(chB)).toBe(true);
    expect(fleet.channelIds.has(chC)).toBe(false);

    // Trace typology classifier, content-shape fingerprint, protocol tags, and Public redaction
    const typeIndex = classifyGraphTraces(graph);
    expect(typeIndex.counts.all).toBe(3); // (ev1-ev2-ev3), (ev5), (ev4)
    expect(typeIndex.counts.cross).toBe(1);
    expect(typeIndex.counts.standalone).toBe(2);
    expect(typeIndex.primaryByEvent.get(ev2)).toBe("cross");
    expect(typeIndex.primaryByEvent.get(ev4)).toBe("standalone");

    const ev3Node = graph.eventById.get(ev3)!;
    expect(describeContentShape(ev3Node).buzzLinks).toBe(1);
    expect(describeContentShape(ev3Node).summary).toContain("1 cite");
    expect(describeEventTags(graph.eventById.get(ev2)!).some((t) => t.key === "buzz:request")).toBe(true);

    const redaction = createRedactionMap(graph);
    expect(redaction.channelName(chA)).toMatch(/^ch-\d{2}$/);
    expect(redaction.actorName(human1, false)).toMatch(/^Human \d{2}$/);
    expect(redaction.actorName(agent1, true)).toMatch(/^Agent \d{2}$/);
    expect(redaction.eventId(ev2)).toMatch(/^ev-\d{3}$/);

    // Plate layout, rendering, and O(1) spatial hit-testing across Score, Dial, and Cascade
    const viewport = {
      viewStartMs: nowMs - DAY_MS,
      viewEndMs: nowMs,
      scoreScrollY: 0,
      dialZoom: 1,
      dialPanX: 0,
      dialPanY: 0,
    };
    const ctx = makeCanvasCtxMock() as unknown as CanvasRenderingContext2D;
    for (const mode of ["score", "dial", "cascade"] as const) {
      const layout = computePlateLayout(mode, graph, 1000, 640, viewport, nowMs);
      expect(layout.marks).toHaveLength(5);
      const m2 = layout.markByEventId.get(ev2)!;
      const hit = findNearestMark(layout, m2.x + 1, m2.y + 1, 16);
      expect(hit).not.toBeNull();
      expect([ev1, ev2, ev3]).toContain(hit!.event.id);
      renderBasePlate(ctx, layout, graph, getPlateTheme(false));
      renderBasePlate(ctx, layout, graph, getPlateTheme(true), {
        redaction,
        typeFilter: {
          key: "cross",
          label: "Cross-Ch",
          traceCount: typeIndex.counts.cross,
          eventIds: typeIndex.eventIdsByType.cross,
          synapseIds: typeIndex.synapseIdsByType.cross,
        },
      });
    }

    // Cascade Field has generous left margin (origin never clips) and descends monotonically with causal depth
    const cascade = computePlateLayout("cascade", graph, 1000, 640, viewport, nowMs);
    expect(cascade.plotLeft).toBeGreaterThanOrEqual(76);
    expect(computePlateLayout("cascade", graph, 500, 480, viewport, nowMs, { compact: true }).plotLeft).toBeGreaterThanOrEqual(66);
    expect(cascade.markByEventId.get(ev2)!.y).toBeGreaterThan(cascade.markByEventId.get(ev1)!.y);
    expect(cascade.markByEventId.get(ev3)!.y).toBeGreaterThan(cascade.markByEventId.get(ev2)!.y);

    // Full calendar-day (00:00 -> 24:00) ticks and historical-day Dial plotting
    const dayStart = localDayStartMs(baseSec * 1000);
    const dayEnd = localDayEndMs(dayStart);
    const futureNow = shiftLocalDayMs(dayStart, 3) + 12 * 3600_000;
    const label = formatDayLabel(dayStart, futureNow);
    expect(label.isToday).toBe(false);
    const fullDayViewport = {
      viewStartMs: dayStart,
      viewEndMs: dayEnd,
      scoreScrollY: 0,
      dialZoom: 1,
      dialPanX: 0,
      dialPanY: 0,
    };
    const scoreDay = computePlateLayout("score", graph, 1000, 640, fullDayViewport, futureNow, {
      dayStartMs: dayStart,
      dayEndMs: dayEnd,
      isToday: false,
      dayLabel: label.dial,
    });
    expect(scoreDay.timeTicks[0]?.label).toBe("00:00");
    expect(scoreDay.timeTicks[scoreDay.timeTicks.length - 1]?.label).toBe("24:00");
    expect(scoreDay.isToday).toBe(false);

    // Past-day Dial plots all 5 events even though futureNow is 3 days later
    const dialPastDay = computePlateLayout("dial", graph, 1000, 640, fullDayViewport, futureNow, {
      dayStartMs: dayStart,
      dayEndMs: dayEnd,
      isToday: false,
      dayLabel: label.dial,
    });
    expect(dialPastDay.marks).toHaveLength(5);
    renderBasePlate(ctx, dialPastDay, graph, getPlateTheme(false));

    // Subtle dimming: hovering, pinning, and Trace Type filtering dim background appropriately
    const alphas: number[] = [];
    const trackingCtx = {
      ...makeCanvasCtxMock(),
      globalAlpha: 1,
      drawImage: vi.fn(function (this: { globalAlpha: number }) {
        alphas.push(this.globalAlpha);
      }),
    } as unknown as CanvasRenderingContext2D;
    const dummyBase = {} as HTMLCanvasElement;
    renderInteractiveOverlay(trackingCtx, dummyBase, scoreDay, graph, getPlateTheme(false), {
      activePathway: strictPath,
      isPinned: false,
      focusedEventId: ev2,
      hoveredEventId: ev2,
      mindFocus: null,
      pointerX: null,
      pointerY: null,
      zoomBrush: null,
      ripples: [],
      animNowMs: 0,
    });
    renderInteractiveOverlay(trackingCtx, dummyBase, scoreDay, graph, getPlateTheme(false), {
      activePathway: strictPath,
      isPinned: true,
      focusedEventId: ev2,
      hoveredEventId: null,
      mindFocus: null,
      redaction,
      pointerX: null,
      pointerY: null,
      zoomBrush: null,
      ripples: [],
      animNowMs: 0,
    });
    renderInteractiveOverlay(trackingCtx, dummyBase, scoreDay, graph, getPlateTheme(false), {
      activePathway: null,
      isPinned: false,
      focusedEventId: null,
      hoveredEventId: null,
      mindFocus: null,
      typeFilter: {
        key: "cross",
        label: "Cross-Ch",
        traceCount: typeIndex.counts.cross,
        eventIds: typeIndex.eventIdsByType.cross,
        synapseIds: typeIndex.synapseIdsByType.cross,
      },
      pointerX: null,
      pointerY: null,
      zoomBrush: null,
      ripples: [],
      animNowMs: 0,
    });
    // Type filters are baked directly into renderBasePlate, so overlay composites base at full 1.0 alpha (no chunky double-draw)
    expect(alphas).toEqual([0.54, 0.4, 1]);
  });

  it("keeps firehose-worker.cjs SHA-256 aligned with manifest.json host pin", async () => {
    const manifest = JSON.parse(manifestRaw) as {
      host?: { processes?: Array<{ args?: string[] }> };
    };
    const bootstrap = manifest.host?.processes?.[0]?.args?.[1] ?? "";
    const match = bootstrap.match(/!==\s*'([0-9a-f]{64})'/);
    expect(match).not.toBeNull();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(workerSource));
    const actualHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    expect(actualHash).toBe(match![1]);
    expect(workerSource).not.toMatch(/wss?:\/\//i);
  });

  it("passes the active community relay URL to the firehose worker on start and pair", async () => {
    const written: string[] = [];
    const kill = vi.fn(async () => {});
    const spawn = vi.fn(async () => ({
      write: async (chunk: string) => {
        written.push(chunk);
      },
      kill,
      exited: new Promise<number | null>(() => {}),
    }));
    const { relay } = makeRelayMock();
    const relayWithOrigin = {
      ...relay,
      snapshot: () => ({
        ...relay.snapshot(),
        origin: "https://relay.example.org/",
      }),
    };
    const { startRelayBridge, pairFirehose } = await import("./relay-bridge");
    const stop = startRelayBridge(relayWithOrigin as never, { spawn } as never);
    try {
      await new Promise((r) => setTimeout(r, 0));
      expect(spawn).toHaveBeenCalledWith("firehose", expect.any(Object));
      expect(written.length).toBeGreaterThanOrEqual(2);
      expect(JSON.parse(written[1])).toEqual({
        cmd: "start",
        relay: "wss://relay.example.org",
        viewer: "a".repeat(64),
      });

      await pairFirehose();
      expect(JSON.parse(written[written.length - 1])).toEqual({ cmd: "pair", relay: "wss://relay.example.org" });
    } finally {
      stop();
    }
  });

  it("enforces Edward Tufte Small Multiples registry invariants and gallery order", async () => {
    const { VIZ_REGISTRY, validateVizRegistry } = await import("./gallery");
    expect(VIZ_REGISTRY.map((v) => v.id)).toEqual([
      "stream",
      "typing",
      "coronagraph",
      "presence",
      "trace",
      "pulse",
      "resonator",
      "multiples",
    ]);
    expect(VIZ_REGISTRY.find((v) => v.id === "resonator")?.requiresHardware).toBe("webgpu");
    expect(() => validateVizRegistry(VIZ_REGISTRY)).not.toThrow();

    // Every home-screen thumbnail declares subtle CSS-only motion and animates cleanly
    for (const viz of VIZ_REGISTRY) {
      expect(viz.thumbnailSpec.motion).toBe("subtle");
      const subtleView = render(
        React.createElement(viz.Thumbnail, { active: false, motion: "subtle" }),
      );
      const animatedNodes = subtleView.container.querySelectorAll('[class*="bv-gal-"]');
      // Exclude the root <svg class="bv-gal-svg">
      const animatedChildren = Array.from(animatedNodes).filter(
        (el) => el.tagName.toLowerCase() !== "svg",
      );
      expect(animatedChildren.length).toBeGreaterThan(0);
      subtleView.unmount();

      const staticView = render(
        React.createElement(viz.Thumbnail, { active: true, motion: "static" }),
      );
      const staticAnimatedChildren = Array.from(
        staticView.container.querySelectorAll('[class*="bv-gal-"]'),
      ).filter((el) => el.tagName.toLowerCase() !== "svg");
      expect(staticAnimatedChildren.length).toBe(0);
      staticView.unmount();
    }

    // Missing Thumbnail must fail validation
    expect(() =>
      validateVizRegistry([
        {
          ...VIZ_REGISTRY[0],
          id: "broken-no-thumb",
          Thumbnail: undefined as never,
        },
      ]),
    ).toThrow(/Thumbnail/i);

    // Non-1/1 aspect ratio breaks the watch-sized Small Multiples shared-frame invariant
    expect(() =>
      validateVizRegistry([
        {
          ...VIZ_REGISTRY[0],
          id: "broken-ratio",
          thumbnailSpec: {
            ...VIZ_REGISTRY[0].thumbnailSpec,
            aspectRatio: "4/3" as never,
          },
        },
      ]),
    ).toThrow(/1\/1/i);

    // Disallowed heavy/unbounded motion mode must fail validation
    expect(() =>
      validateVizRegistry([
        {
          ...VIZ_REGISTRY[0],
          id: "broken-motion",
          thumbnailSpec: {
            ...VIZ_REGISTRY[0].thumbnailSpec,
            motion: "webgl" as never,
          },
        },
      ]),
    ).toThrow(/static.*subtle/i);
  });

  it("renders Stream view as a flow of falling Nostr events via RelayObserver with All events/Messages mode and Pause/Resume", async () => {
    setupDomMocks();
    const pages: { id: string; title: string; component: React.ComponentType }[] = [];
    const cleanups: (() => void)[] = [];
    const openConversation = vi.fn(async () => true);

    const chId = "aaaa1111-bbbb-4ccc-8ddd-eeeeeeee0009";
    const humanPk = "1".repeat(64);
    const agentPk = "2".repeat(64);
    let liveCb: ((batch: { events: readonly NostrEvent[] }) => void) | undefined;

    const profilesMap = new Map([
      [humanPk, { name: "alice", username: "alice" }],
      [agentPk, { name: "Atlas", username: "atlas", isAgent: true as const, ownerPubkey: humanPk }],
    ]);
    const channelsMap = new Map([[chId, { id: chId, name: "design-sync" }]]);
    const { relay } = makeRelayMock();
    const baseSnap = relay.snapshot();
    const liveRelay = {
      ...relay,
      snapshot: () => ({
        ...baseSnap,
        scope: "community:wss://relay.example.org",
        session: {
          ...baseSnap.session,
          subscribeLive: (cb: (batch: { events: readonly NostrEvent[] }) => void) => {
            liveCb = cb;
            return () => {
              liveCb = undefined;
            };
          },
          profiles: {
            snapshot: () => profilesMap,
            owner: (pk: string) => (pk === agentPk ? humanPk : undefined),
            ensure: vi.fn(),
            subscribe: () => () => {},
          },
          channels: {
            snapshot: () => channelsMap,
            subscribe: () => () => {},
          },
        },
      }),
    };

    apply({
      react: React,
      relay: liveRelay,
      navigation: { open: openConversation },
      effect: (fn: () => () => void) => {
        const stop = fn();
        if (stop) cleanups.push(stop);
      },
      pages: {
        register: (p: { id: string; title: string; component: React.ComponentType }) => {
          pages.push(p);
        },
      },
      panels: { register: vi.fn() },
    } as never);

    const Page = pages[0].component;
    render(React.createElement(Page));

    // Open Stream from the watch-sized gallery
    fireEvent.click(screen.getByRole("button", { name: /Stream/i }));
    expect(
      screen.getByRole("img", { name: /Continuous fanfold telemetry printer of live Nostr events across the relay/i }),
    ).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Buzz" })).toBeNull();
    expect(screen.queryByRole("toolbar", { name: /Stream controls/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "All events" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Labels" })).toBeNull();

    const nowSec = Math.floor(Date.now() / 1000);
    liveCb?.({
      events: [
        {
          id: "str-msg-1",
          pubkey: agentPk,
          created_at: nowSec,
          kind: 9,
          tags: [
            ["h", chId],
            ["auth", humanPk],
          ],
          content: "Stream view is live on the relay",
        },
        {
          id: "str-pres-1",
          pubkey: humanPk,
          created_at: nowSec,
          kind: 20001,
          tags: [],
          content: "online",
        },
      ],
    });

    // Stream runs full-bleed with no top sub-navigation bar
    expect(screen.queryByRole("toolbar", { name: /Stream controls/i })).toBeNull();

    // Dark mode uses desaturated charcoal paper over obsidian backdrop with ivory marks
    const darkPal = readStreamPalette();
    expect(darkPal.light).toBe(false);
    expect(darkPal.bed).toBe("#0d0d0e");
    expect(darkPal.card).toBe("#1f2021");
    expect(darkPal.hole).toBe("#dddad0");

    // Light mode places the warm cream fanfold printout over a clean white background
    const origMatchMedia = window.matchMedia;
    window.matchMedia = ((q: string) =>
      ({
        matches: q === "(prefers-color-scheme: light)",
        media: q,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList) as typeof window.matchMedia;
    try {
      const lightPal = readStreamPalette();
      expect(lightPal.light).toBe(true);
      expect(lightPal.bed).toBe("#ffffff");
      expect(lightPal.card).toBe("#e8e6dd");
    } finally {
      window.matchMedia = origMatchMedia;
    }

    // Both the human presence mark and agent message mark are printed and counted
    expect(await screen.findByLabelText("1 human events")).toBeTruthy();
    expect(screen.getByLabelText("1 agent events")).toBeTruthy();

    // Inline Pause / Resume control toggles cleanly
    const pauseBtn = screen.getByRole("button", { name: "Pause" });
    fireEvent.click(pauseBtn);
    expect(screen.getByRole("button", { name: "Resume" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(screen.getByRole("button", { name: "Pause" }).getAttribute("aria-pressed")).toBe("false");

    // Hovering a column in the top platen bar opens the Nostr kind inspector tooltip
    const canvas = screen.getByRole("img", {
      name: /Continuous fanfold telemetry printer of live Nostr events across the relay/i,
    });
    // Default jsdom 800x640 layout (collapsed 0x0 ResizeObserver is ignored) has cardX=44, railW=26, leftMarginW=54 => matrixX=124; col 0 (kind 9) spans 124..160
    fireEvent.pointerMove(canvas, { clientX: 142, clientY: 28 });
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toMatch(/kind 9/i);
    expect(tip.textContent).toMatch(/Channel Message/i);
    expect(tip.textContent).toMatch(/1 printed/i);
    fireEvent.pointerLeave(canvas);

    // Marks print behind the top platen bar and glide cleanly out into view before becoming clickable
    await new Promise((r) => setTimeout(r, 900));

    // Clicking a printed event pauses the stream and pins its full detail card for reading
    fireEvent.click(canvas, { clientX: 142, clientY: 60 });
    const pinned = await screen.findByRole("region", { name: /Pinned event details/i });
    expect(pinned.textContent).toMatch(/Stream view is live on the relay/i);
    expect(pinned.textContent).toMatch(/scroll paper/i);
    expect(screen.getByRole("button", { name: "Open in Buzz" })).toBeTruthy();
    const resumeButtons = screen.getAllByRole("button", { name: "Resume" });
    expect(resumeButtons.some((btn) => btn.getAttribute("aria-pressed") === "true")).toBe(true);

    // Wheel scrolling on the canvas while paused is captured to pan the printout
    const pausedWheel = new WheelEvent("wheel", { deltaY: 120, cancelable: true, bubbles: true });
    canvas.dispatchEvent(pausedWheel);
    expect(pausedWheel.defaultPrevented).toBe(true);

    // Closing the pinned event card resumes the stream
    fireEvent.click(screen.getByRole("button", { name: /Close event details and resume/i }));
    expect(screen.queryByRole("region", { name: /Pinned event details/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Pause" }).getAttribute("aria-pressed")).toBe("false");

    // Once resumed, wheel events are no longer intercepted by paused card scrolling
    const liveWheel = new WheelEvent("wheel", { deltaY: 120, cancelable: true, bubbles: true });
    canvas.dispatchEvent(liveWheel);
    expect(liveWheel.defaultPrevented).toBe(false);

    for (const stop of cleanups) stop();
  });

  it("links Stream solid curves only to strictly traceable Nostr event references", () => {
    const samePubkey = "a".repeat(64);
    const otherPubkey = "b".repeat(64);
    const makeTestPunch = (uid: number, event: NostrEvent, colIndex: number): StreamPunch => ({
      uid,
      event,
      colIndex,
      refEventIds: extractReferencedEventIds(event),
      isAgent: false,
      hasOwner: false,
      authorLabel: "test",
      spread: 0.5,
      y: 100 + uid * 20,
      x: 100 + colIndex * 20,
      slotH: 12,
      tsMs: 1_700_000_000_000 + uid * 1000,
      age: 1,
      sig: event.id.slice(0, 6),
      bytes: event.content.length,
    });

    const rootMsg = makeTestPunch(
      1,
      { id: "1".repeat(64), pubkey: samePubkey, created_at: 100, kind: 9, tags: [["h", "ch-1"]], content: "root" },
      0,
    );
    const unrelatedTyping = makeTestPunch(
      2,
      { id: "2".repeat(64), pubkey: samePubkey, created_at: 101, kind: 20002, tags: [["h", "ch-1"]], content: "" },
      6,
    );
    const unrelatedPresence = makeTestPunch(
      3,
      { id: "3".repeat(64), pubkey: samePubkey, created_at: 102, kind: 20001, tags: [], content: "" },
      7,
    );
    const replyMsg = makeTestPunch(
      4,
      {
        id: "4".repeat(64),
        pubkey: otherPubkey,
        created_at: 103,
        kind: 1111,
        tags: [["h", "ch-1"], ["e", rootMsg.event.id, "", "reply"]],
        content: "reply",
      },
      1,
    );
    const threadTypingOnRoot = makeTestPunch(
      5,
      {
        id: "5".repeat(64),
        pubkey: samePubkey,
        created_at: 104,
        kind: 20002,
        tags: [["h", "ch-1"], ["e", rootMsg.event.id]],
        content: "",
      },
      6,
    );
    const reactionOnReply = makeTestPunch(
      6,
      {
        id: "6".repeat(64),
        pubkey: samePubkey,
        created_at: 105,
        kind: 7,
        tags: [["h", "ch-1"], ["e", replyMsg.event.id]],
        content: "+",
      },
      2,
    );

    const all = [rootMsg, unrelatedTyping, unrelatedPresence, replyMsg, threadTypingOnRoot, reactionOnReply];

    // Selecting an untagged typing pulse or presence pulse links to nothing, even with same pubkey
    expect(collectTraceableLinks(all, unrelatedTyping).edges).toHaveLength(0);
    expect(collectTraceableLinks(all, unrelatedPresence).edges).toHaveLength(0);

    // Selecting replyMsg traces upstream to rootMsg and downstream to reactionOnReply,
    // without leaking sideways to threadTypingOnRoot or unrelated same-pubkey pulses
    const replyTrace = collectTraceableLinks(all, replyMsg);
    expect(Array.from(replyTrace.tracedUids).sort()).toEqual([rootMsg.uid, reactionOnReply.uid]);
    expect(replyTrace.edges).toHaveLength(2);

    // Selecting rootMsg traces downstream to explicit references (replyMsg, reactionOnReply, threadTypingOnRoot),
    // and never to untagged typing/presence pulses from the same author
    const rootTrace = collectTraceableLinks(all, rootMsg);
    expect(Array.from(rootTrace.tracedUids).sort()).toEqual([
      replyMsg.uid,
      threadTypingOnRoot.uid,
      reactionOnReply.uid,
    ]);
  });

  it("places Stream punches honestly from relay timestamps and continuous non-quantized lanes", () => {
    const baseSec = 1_796_309_900;
    const baseWall = baseSec * 1000 + 820;

    // 1. Events with Buzz's ["ms", "..."] tag keep their exact millisecond relay timestamp
    const msgWithMs: NostrEvent = {
      id: "a".repeat(64),
      pubkey: "1".repeat(64),
      created_at: baseSec,
      kind: 9,
      tags: [["ms", "485"]],
      content: "hello",
    };
    expect(resolveStreamEventTimeMs(msgWithMs, baseWall, baseWall)).toBe(baseSec * 1000 + 485);

    // 2. Events with integer-second created_at only stay strictly inside [created_at*1000, min(created_at*1000+999, receivedMs)]
    //    and spread deterministically across their feasible emission window so 60ms batches and second-boundary
    //    crossings never pile up onto `.999` horizontal stripes.
    const presenceA: NostrEvent = {
      id: "b".repeat(64),
      pubkey: "2".repeat(64),
      created_at: baseSec,
      kind: 20001,
      tags: [],
      content: "online",
    };
    const presenceB: NostrEvent = {
      id: "d".repeat(64),
      pubkey: "4".repeat(64),
      created_at: baseSec,
      kind: 20001,
      tags: [],
      content: "online",
    };
    const inSecA = resolveStreamEventTimeMs(presenceA, baseSec * 1000 + 347, baseWall);
    const inSecB = resolveStreamEventTimeMs(presenceB, baseSec * 1000 + 347, baseWall);
    expect(inSecA).toBeGreaterThanOrEqual(baseSec * 1000 + 87);
    expect(inSecA).toBeLessThanOrEqual(baseSec * 1000 + 347);
    expect(inSecB).toBeGreaterThanOrEqual(baseSec * 1000 + 87);
    expect(inSecB).toBeLessThanOrEqual(baseSec * 1000 + 347);
    expect(inSecA).not.toBe(inSecB);

    // Events crossing the second boundary in transit stay strictly inside their true created_at second
    // and spread across its tail emission window instead of clamping identically to `.999`
    const pastBoundaryA = resolveStreamEventTimeMs(presenceA, baseSec * 1000 + 1140, baseSec * 1000 + 1140);
    const pastBoundaryB = resolveStreamEventTimeMs(presenceB, baseSec * 1000 + 1140, baseSec * 1000 + 1140);
    expect(pastBoundaryA).toBeGreaterThanOrEqual(baseSec * 1000 + 800);
    expect(pastBoundaryA).toBeLessThanOrEqual(baseSec * 1000 + 999);
    expect(pastBoundaryB).toBeGreaterThanOrEqual(baseSec * 1000 + 800);
    expect(pastBoundaryB).toBeLessThanOrEqual(baseSec * 1000 + 999);
    expect(pastBoundaryA).not.toBe(pastBoundaryB);
    // Severely misconfigured future sender clocks (> 2s ahead) clamp safely to wall clock
    const futureEvent: NostrEvent = {
      id: "c".repeat(64),
      pubkey: "3".repeat(64),
      created_at: baseSec + 120,
      kind: 20001,
      tags: [],
      content: "online",
    };
    expect(resolveStreamEventTimeMs(futureEvent, baseWall, baseWall)).toBe(baseWall);

    // 3. Continuous horizontal lanes never collapse to 1 center spine or 6 rigid buckets, even on narrow widths
    const distinctHashes = [0.07, 0.19, 0.31, 0.44, 0.58, 0.71, 0.83, 0.94];
    const typingSpreadsNarrow = distinctHashes.map((h) =>
      pickHonestColumnSpread(6, 18, h, baseWall, []),
    );
    expect(new Set(typingSpreadsNarrow).size).toBe(distinctHashes.length);
    expect(typingSpreadsNarrow.every((s) => s !== 0.5)).toBe(true);

    // Simultaneous punches in the same column & lane (±260ms) still step apart by pitchPx
    const firstSpread = pickHonestColumnSpread(7, 240, 0.5, baseWall, []);
    const existing: StreamPunch = {
      uid: 1,
      event: presenceA,
      colIndex: 7,
      refEventIds: [],
      isAgent: false,
      hasOwner: false,
      authorLabel: "test",
      spread: firstSpread,
      y: 60,
      x: 120,
      slotH: 6,
      tsMs: baseWall,
      age: 0,
      sig: "bbbbbb",
      bytes: 6,
    };
    const collidingSpread = pickHonestColumnSpread(7, 240, 0.5, baseWall + 40, [existing]);
    expect(Math.abs(collidingSpread - firstSpread) * 240).toBeGreaterThanOrEqual(6.9);
    // Outside the ±260ms window, the same actor returns cleanly to its natural home lane
    const laterSpread = pickHonestColumnSpread(7, 240, 0.5, baseWall + 600, [existing]);
    expect(laterSpread).toBe(firstSpread);
  });

  it("keeps collecting Stream events while paused and shows Jump to live once delay exceeds 4 seconds", async () => {
    setupDomMocks();
    const pages: { id: string; title: string; component: React.ComponentType }[] = [];
    const cleanups: (() => void)[] = [];
    const humanPk = "5".repeat(64);
    const agentPk = "6".repeat(64);
    let liveCb: ((batch: { events: readonly NostrEvent[] }) => void) | undefined;

    const profilesMap = new Map([
      [humanPk, { name: "maya", username: "maya" }],
      [agentPk, { name: "Bot", username: "bot", isAgent: true as const, ownerPubkey: humanPk }],
    ]);
    const { relay } = makeRelayMock();
    const baseSnap = relay.snapshot();
    const liveRelay = {
      ...relay,
      snapshot: () => ({
        ...baseSnap,
        scope: "community:wss://relay.example.org",
        session: {
          ...baseSnap.session,
          subscribeLive: (cb: (batch: { events: readonly NostrEvent[] }) => void) => {
            liveCb = cb;
            return () => {
              liveCb = undefined;
            };
          },
          profiles: {
            snapshot: () => profilesMap,
            owner: (pk: string) => (pk === agentPk ? humanPk : undefined),
            ensure: vi.fn(),
            subscribe: () => () => {},
          },
          channels: {
            snapshot: () => new Map(),
            subscribe: () => () => {},
          },
        },
      }),
    };

    const realNow = Date.now;
    let clockOffsetMs = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + clockOffsetMs);

    try {
      apply({
        react: React,
        relay: liveRelay,
        navigation: { open: vi.fn(async () => true) },
        effect: (fn: () => () => void) => {
          const stop = fn();
          if (stop) cleanups.push(stop);
        },
        pages: {
          register: (p: { id: string; title: string; component: React.ComponentType }) => {
            pages.push(p);
          },
        },
        panels: { register: vi.fn() },
      } as never);

      const Page = pages[0].component;
      render(React.createElement(Page));
      fireEvent.click(screen.getByRole("button", { name: /Stream/i }));

      // Initial live event arrives; Jump to live is hidden while live
      const t0Sec = Math.floor(Date.now() / 1000);
      liveCb?.({
        events: [
          {
            id: "pause-ev-1",
            pubkey: humanPk,
            created_at: t0Sec,
            kind: 20001,
            tags: [],
            content: "online",
          },
        ],
      });
      expect(await screen.findByLabelText("1 human events")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Jump to live/i })).toBeNull();

      // Pause the stream
      fireEvent.click(screen.getByRole("button", { name: "Pause" }));
      expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();

      // Advance wall clock by 6 seconds while paused and emit a new agent event
      clockOffsetMs = 6000;
      const t1Sec = Math.floor(Date.now() / 1000);
      liveCb?.({
        events: [
          {
            id: "pause-ev-2",
            pubkey: agentPk,
            created_at: t1Sec,
            kind: 20001,
            tags: [["auth", humanPk]],
            content: "online",
          },
        ],
      });

      // Jump to live button appears once behind by >= 4 seconds
      const jumpBtn = await screen.findByRole("button", { name: /Jump to live/i });
      expect(jumpBtn.textContent).toMatch(/−[5-9]s/);

      // Clicking Jump to live resumes, snaps to present, hides Jump to live,
      // and immediately shows the agent event collected while paused (no gap!)
      fireEvent.click(jumpBtn);
      expect(screen.queryByRole("button", { name: /Jump to live/i })).toBeNull();
      expect(screen.getByRole("button", { name: "Pause" }).getAttribute("aria-pressed")).toBe("false");
      expect(await screen.findByLabelText("1 agent events")).toBeTruthy();
    } finally {
      nowSpy.mockRestore();
      for (const stop of cleanups) stop();
    }
  });

  it("holds Stream poised while firehose is warming up and absorbs the initial live EOSE burst", async () => {
    setupDomMocks();
    const pages: { id: string; title: string; component: React.ComponentType }[] = [];
    const cleanups: (() => void)[] = [];
    const humanPk = "7".repeat(64);
    let liveCb: ((batch: { events: readonly NostrEvent[] }) => void) | undefined;
    let onStdout: ((chunk: string) => void) | undefined;

    const profilesMap = new Map([[humanPk, { name: "sam", username: "sam" }]]);
    const { relay } = makeRelayMock();
    const baseSnap = relay.snapshot();
    const liveRelay = {
      ...relay,
      snapshot: () => ({
        ...baseSnap,
        scope: "community:wss://relay.example.org",
        session: {
          ...baseSnap.session,
          subscribeLive: (cb: (batch: { events: readonly NostrEvent[] }) => void) => {
            liveCb = cb;
            return () => {
              liveCb = undefined;
            };
          },
          profiles: {
            snapshot: () => profilesMap,
            owner: () => undefined,
            ensure: vi.fn(),
            subscribe: () => () => {},
          },
          channels: {
            snapshot: () => new Map(),
            subscribe: () => () => {},
          },
        },
      }),
    };

    const host = {
      spawn: vi.fn(async (_name: string, opts: { onStdout?: (chunk: string) => void }) => {
        onStdout = opts.onStdout;
        return {
          write: vi.fn(async () => {}),
          kill: vi.fn(async () => {}),
          exited: new Promise<number | null>(() => {}),
        };
      }),
    };

    const realNow = Date.now;
    let clockOffsetMs = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + clockOffsetMs);

    try {
      apply({
        react: React,
        relay: liveRelay,
        host,
        navigation: { open: vi.fn(async () => true) },
        effect: (fn: () => () => void) => {
          const stop = fn();
          if (stop) cleanups.push(stop);
        },
        pages: {
          register: (p: { id: string; title: string; component: React.ComponentType }) => {
            pages.push(p);
          },
        },
        panels: { register: vi.fn() },
      } as never);

      const Page = pages[0].component;
      render(React.createElement(Page));
      fireEvent.click(screen.getByRole("button", { name: /Stream/i }));

      // While firehose is starting/connecting, Stream holds ready to print and ignores sparse built-in reader events
      expect(screen.getByText(/Paper ready to print/i)).toBeTruthy();
      expect(screen.getByText(/Waiting on relay connection/i)).toBeTruthy();
      onStdout?.(`${JSON.stringify({ type: "status", status: "connecting", paired: true, channels: 0 })}\n`);
      liveCb?.({
        events: [
          {
            id: "warmup-sparse-1",
            pubkey: humanPk,
            created_at: Math.floor(Date.now() / 1000),
            kind: 20001,
            tags: [],
            content: "online",
          },
        ],
      });
      expect(screen.getByText(/Waiting on relay connection/i)).toBeTruthy();
      expect(screen.queryByLabelText("1 human events")).toBeNull();

      // Firehose flips live after NIP-42 auth (channels: 0, then 8,155), BEFORE the relay finishes the #h subscriptions:
      // Stream holds ready to print and rolls through each stage until the firehose reaches full density.
      onStdout?.(`${JSON.stringify({ type: "status", status: "live", paired: true, channels: 0 })}\n`);
      expect(await screen.findByText(/Waiting on channel directory/i)).toBeTruthy();
      onStdout?.(`${JSON.stringify({ type: "status", status: "live", paired: true, channels: 8155 })}\n`);
      expect(await screen.findByText(/Waiting on 8,155 channel subscriptions/i)).toBeTruthy();
      clockOffsetMs = 3000;
      liveCb?.({
        events: [
          {
            id: "warmup-sparse-2",
            pubkey: humanPk,
            created_at: Math.floor(Date.now() / 1000),
            kind: 20001,
            tags: [],
            content: "online",
          },
        ],
      });
      expect(screen.getByText(/Waiting on 8,155 channel subscriptions/i)).toBeTruthy();
      expect(screen.queryByLabelText("1 human events")).toBeNull();

      // Channel-only firehose event (kind 20002 typing) arrives before `live-global` (20001 presence):
      // Stream rolls to "Waiting on live presence & typing flow…" and keeps holding until full density arrives.
      onStdout?.(
        `${JSON.stringify({
          type: "events",
          events: [
            {
              id: "ch-early-typing-1",
              pubkey: humanPk,
              created_at: Math.floor(Date.now() / 1000),
              kind: 20002,
              tags: [],
              content: "",
            },
          ],
        })}\n`,
      );
      expect(await screen.findByText(/Waiting on live presence & typing flow/i)).toBeTruthy();
      expect(screen.queryByLabelText("1 human events")).toBeNull();

      // A single stray kind 20001 event is NOT enough to release the hold — Stream waits for full-density flow (>= 25 events)
      onStdout?.(
        `${JSON.stringify({
          type: "events",
          events: [
            {
              id: "stray-presence-1",
              pubkey: humanPk,
              created_at: Math.floor(Date.now() / 1000),
              kind: 20001,
              tags: [],
              content: "online",
            },
          ],
        })}\n`,
      );
      expect(screen.getByText(/Waiting on live presence & typing flow/i)).toBeTruthy();
      expect(screen.queryByLabelText("1 human events")).toBeNull();

      // Full-density firehose burst (>= 25 live events with presence 20001) -> stamps readyAt and enters 1.2s settle window
      const warmupBurst = Array.from({ length: 24 }, (_, idx) => ({
        id: `eose-burst-${idx}`,
        pubkey: humanPk,
        created_at: Math.floor(Date.now() / 1000) - 1,
        kind: idx % 2 === 0 ? 20001 : 20002,
        tags: [],
        content: idx % 2 === 0 ? "online" : "",
      }));
      onStdout?.(`${JSON.stringify({ type: "events", events: warmupBurst })}\n`);
      expect(await screen.findByText(/Settling live observations before feed/i)).toBeTruthy();
      expect(screen.queryByLabelText("1 human events")).toBeNull();

      // Still inside 1.2s EOSE settle window (500ms after readyAt) -> absorbed
      clockOffsetMs = 3500;
      onStdout?.(
        `${JSON.stringify({
          type: "events",
          events: [
            {
              id: "eose-burst-mid",
              pubkey: humanPk,
              created_at: Math.floor(Date.now() / 1000),
              kind: 9,
              tags: [],
              content: "burst-mid",
            },
          ],
        })}\n`,
      );
      expect(screen.getByText(/Settling live observations before feed/i)).toBeTruthy();
      expect(screen.queryByLabelText("1 human events")).toBeNull();

      // Once the 1.2s settle window elapses (4500ms = readyAt + 1500ms):
      // BOTH a 3s-old stale ephemeral straggler AND a borderline 850ms-old late ephemeral event
      // (already behind the print head) are dropped instead of clamped onto a horizontal pile-up row,
      // while a fresh live event feeds the paper cleanly at full density.
      clockOffsetMs = 4500;
      const lateMs = Date.now() - 850;
      onStdout?.(
        `${JSON.stringify({
          type: "events",
          events: [
            {
              id: "stale-ephemeral-straggler",
              pubkey: humanPk,
              created_at: Math.floor(Date.now() / 1000) - 3,
              kind: 20001,
              tags: [],
              content: "stale",
            },
            {
              id: "borderline-late-ephemeral",
              pubkey: humanPk,
              created_at: Math.floor(lateMs / 1000),
              kind: 20001,
              tags: [["ms", String(lateMs % 1000)]],
              content: "online",
            },
            {
              id: "live-full-1",
              pubkey: humanPk,
              created_at: Math.floor(Date.now() / 1000),
              kind: 9,
              tags: [],
              content: "steady live",
            },
          ],
        })}\n`,
      );
      expect(await screen.findByLabelText("1 human events")).toBeTruthy();
      expect(screen.queryByText(/Paper ready to print/i)).toBeNull();
    } finally {
      nowSpy.mockRestore();
      for (const stop of cleanups) stop();
    }
  });

  it("15. bundles every relay event kind (including gift-wrapped & private) into dedicated platen areas and matches relay gates", async () => {
    const [{ default: workerSrc }, { default: manifest }] = await Promise.all([
      import("./firehose-worker.cjs?raw"),
      import("../manifest.json"),
    ]);
    const {
      columnIndexForKind,
      isWrappedOrEncryptedKind,
      kindLabel,
      NOSTR_COLUMNS,
    } = await import("./art-stream-types");

    // 1. Platen area mapping: 5 super-groups (CHAT, LIVE, CHANNELS, APP, PRIVATE) with no standalone artifact column.
    const groups = [...new Set(NOSTR_COLUMNS.map((c) => c.group))];
    expect(groups).toEqual(["chat", "live", "channels", "app", "private"]);
    expect(NOSTR_COLUMNS.some((c) => c.id === "k45010")).toBe(false);

    const colOf = (k: number) => NOSTR_COLUMNS[columnIndexForKind(k)];
    // Artifacts & Git bundle into APP -> 450xx
    expect(colOf(45010).group).toBe("app");
    expect(colOf(45010).id).toBe("k450xx");
    expect(colOf(45011).id).toBe("k450xx");
    expect(colOf(1618).id).toBe("k450xx");
    expect(colOf(30617).id).toBe("k450xx");
    // Huddles, workflows, agent jobs bundle into APP -> 43-48k
    expect(colOf(48100).id).toBe("k48xxx");
    expect(colOf(46001).id).toBe("k48xxx");
    expect(colOf(43001).id).toBe("k48xxx");
    // Agent presence & huddle reaction bursts bundle into LIVE
    expect(colOf(20003).id).toBe("k20001");
    expect(colOf(24810).id).toBe("k20002");
    // Gift wrap & encrypted events bundle into PRIVATE -> WRAP (k1059)
    for (const k of [1059, 24200, 44200, 30174, 24134]) {
      expect(colOf(k).group).toBe("private");
      expect(colOf(k).id).toBe("k1059");
      expect(isWrappedOrEncryptedKind(k)).toBe(true);
    }
    // Personal notices, private self-authored & unknown custom kinds bundle into PRIVATE -> PRIV (kpriv)
    for (const k of [44100, 44101, 30622, 30300, 30350, 30179, 30078, 55555]) {
      expect(colOf(k).group).toBe("private");
      expect(colOf(k).id).toBe("kpriv");
    }

    // Worker enforces uniform 2 KiB IPC memory trim + loopback/TLS URL guards + O(1) dedup (zero kind redaction blocklist)
    expect(workerSrc).not.toContain("STRIP_CONTENT_KINDS");
    expect(workerSrc).not.toContain("seenOrder");
    expect(workerSrc).toContain("const MAX_IPC_CONTENT_CHARS = 2048;");
    expect(workerSrc).toContain("function trimEventForIpc(e)");
    expect(workerSrc).toContain("function isAllowedCredentialUrl(rawUrl)");
    expect(workerSrc).toContain("function isAllowedRelayUrl(rawUrl)");
    // Exercise trimEventForIpc + URL guard helpers directly from the worker source
    const helperMatch = workerSrc.match(
      /(const MAX_IPC_CONTENT_CHARS =[\s\S]*?function trimEventForIpc[\s\S]*?\n\})/,
    );
    expect(helperMatch).toBeTruthy();
    const helpers = new Function(
      `${helperMatch![1]}; return { trimEventForIpc, isAllowedCredentialUrl, isAllowedRelayUrl };`,
    )() as {
      trimEventForIpc: (e: { id: string; content: string }) => { id: string; content: string; contentLength?: number };
      isAllowedCredentialUrl: (u: string) => boolean;
      isAllowedRelayUrl: (u: string) => boolean;
    };
    const shortEv = { id: "short", content: "hello" };
    expect(helpers.trimEventForIpc(shortEv)).toBe(shortEv); // zero-copy fast path
    const longContent = `${"x".repeat(3000)} see buzz://message?channel=c1&id=m1 end`;
    const trimmedEv = helpers.trimEventForIpc({ id: "long", content: longContent });
    expect(trimmedEv.contentLength).toBe(longContent.length);
    expect(trimmedEv.content.length).toBeLessThan(2150);
    expect(trimmedEv.content).toContain("buzz://message?channel=c1&id=m1");
    expect(helpers.isAllowedCredentialUrl("http://127.0.0.1:49152/rpc")).toBe(true);
    expect(helpers.isAllowedCredentialUrl("https://evil.example/rpc")).toBe(false);
    expect(helpers.isAllowedRelayUrl("wss://relay.example.org")).toBe(true);
    expect(helpers.isAllowedRelayUrl("ws://127.0.0.1:7777")).toBe(true);
    expect(helpers.isAllowedRelayUrl("ws://relay.example.org")).toBe(false);

    // Exact event names survive bundling in specimen headers
    expect(kindLabel(1059)).toBe("Gift Wrap (kind 1059)");
    expect(kindLabel(45010)).toBe("Artifact (kind 45010)");
    expect(kindLabel(24200)).toBe("Agent Observer Frame (kind 24200)");
    expect(kindLabel(44200)).toBe("Agent Turn Metric (kind 44200)");
    expect(kindLabel(48100)).toBe("Huddle Started (kind 48100)");

    // 2. firehose-worker.cjs SHA-256 matches manifest.json pin and never puts P-gated/engram/author-only kinds
    //    into public channel/global subscriptions (which the Buzz relay rejects).
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(workerSrc));
    const actualSha = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    expect(manifest.host.processes[0].args[1]).toContain(actualSha);

    const parseConstArray = (name: string): number[] => {
      const m = workerSrc.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
      expect(m, `missing ${name}`).toBeTruthy();
      return (m![1].match(/\b\d+\b/g) ?? []).map((n: string) => Number.parseInt(n, 10));
    };
    const chKinds = new Set(parseConstArray("LIVE_CHANNEL_KINDS"));
    const globalKinds = new Set(parseConstArray("LIVE_GLOBAL_KINDS"));
    const restricted = [1059, 24200, 30174, 30179, 30300, 30350, 30622, 44100, 44101, 44200];
    for (const k of restricted) {
      expect(chKinds.has(k), `LIVE_CHANNEL_KINDS must not include restricted kind ${k}`).toBe(false);
      expect(globalKinds.has(k), `LIVE_GLOBAL_KINDS must not include restricted kind ${k}`).toBe(false);
    }
    expect(workerSrc).toContain('this.subscribe("live-me-p", [{ "#p": [this.pubkey], limit: 0 }]');
    expect(workerSrc).toContain(
      'this.subscribe("live-me-author", [{ kinds: LIVE_AUTHOR_ONLY_KINDS, authors: [this.pubkey], limit: 0 }]',
    );

    // 3. Stream plots a fuzzed-timestamp NIP-59 kind 1059 gift wrap without dropping it.
    setupDomMocks();
    const pages: { id: string; title: string; component: React.ComponentType }[] = [];
    const cleanups: (() => void)[] = [];
    let pushLive: ((batch: { events: readonly NostrEvent[] }) => void) | undefined;
    const { relay } = makeRelayMock();
    const baseSnap = relay.snapshot();
    const liveRelay = {
      ...relay,
      snapshot: () => ({
        ...baseSnap,
        session: {
          ...baseSnap.session,
          subscribeLive: (cb: (batch: { events: readonly NostrEvent[] }) => void) => {
            pushLive = cb;
            return () => {
              pushLive = undefined;
            };
          },
          profiles: {
            snapshot: () => new Map(),
            owner: () => undefined,
            ensure: vi.fn(),
            subscribe: () => () => {},
          },
          channels: {
            snapshot: () => new Map(),
            subscribe: () => () => {},
          },
        },
      }),
    };

    try {
      apply({
        react: React,
        pages: {
          register: (p: { id: string; title: string; component: React.ComponentType }) => (
            pages.push(p), () => {}
          ),
        },
        panels: { register: () => () => {} },
        relay: liveRelay,
        conversation: { registerMessageAction: () => () => {} },
        navigation: { navigateToConversation: vi.fn() },
        effect: (fn: () => void | (() => void)) => {
          const stop = fn();
          if (typeof stop === "function") cleanups.push(stop);
        },
      } as unknown as Parameters<typeof apply>[0]);

      const Page = pages[0].component;
      render(<Page />);
      fireEvent.click(screen.getByRole("button", { name: /stream/i }));

      // NIP-59 gift wrap with created_at fuzzed 12 hours in the past and stripped content
      const fuzzedSec = Math.floor(Date.now() / 1000) - 12 * 3600;
      const emit = pushLive as ((batch: { events: readonly NostrEvent[] }) => void) | undefined;
      expect(emit).toBeDefined();
      emit?.({
        events: [
          {
            id: "gift-wrap-1059-ev",
            pubkey: "f".repeat(64),
            created_at: fuzzedSec,
            kind: 1059,
            tags: [["p", "1".repeat(64)]],
            content: "",
            contentLength: 512,
          },
        ],
      });
      expect(await screen.findByLabelText("1 human events")).toBeTruthy();
    } finally {
      for (const stop of cleanups) stop();
    }
  });

  it("16. validates parseCommunityScope strictly and rejects port-only URLs without a 64-hex viewer", async () => {
    const { parseCommunityScope } = await import("./relay-bridge");
    const pk = "a".repeat(64);
    expect(parseCommunityScope(`https://relay.example.com:8443:${pk}`)).toEqual({
      communityOrigin: "https://relay.example.com:8443",
      viewer: pk,
    });
    expect(parseCommunityScope(`wss://relay.example.com:${pk.toUpperCase()}`)).toEqual({
      communityOrigin: "wss://relay.example.com",
      viewer: pk,
    });
    // Must not split a URL port like :8443 as a viewer pubkey
    expect(parseCommunityScope("https://relay.example.com:8443")).toBeNull();
    expect(parseCommunityScope("https://relay.example.com")).toBeNull();
    expect(parseCommunityScope(`not-a-url:${pk}`)).toBeNull();
    expect(parseCommunityScope("https://relay.example.com:deadbeef")).toBeNull();
  });

  it("17. scopes keyboard shortcuts to .buzz-vizz and ignores Buzz composer contenteditable inputs", async () => {
    setupDomMocks();
    const { isEditableTarget, isEventInPluginScope } = await import("./keyboard-scope");
    const pages: { id: string; title: string; component: React.ComponentType }[] = [];
    const cleanups: (() => void)[] = [];
    const { relay } = makeRelayMock();

    // External Buzz composer outside the plugin root
    const externalComposer = document.createElement("div");
    externalComposer.setAttribute("contenteditable", "true");
    externalComposer.setAttribute("role", "textbox");
    externalComposer.tabIndex = 0;
    document.body.appendChild(externalComposer);

    try {
      apply({
        react: React,
        relay,
        navigation: { open: vi.fn(async () => true) },
        effect: (fn: () => () => void) => {
          const stop = fn();
          if (stop) cleanups.push(stop);
        },
        pages: {
          register: (p: { id: string; title: string; component: React.ComponentType }) => {
            pages.push(p);
          },
        },
        panels: { register: vi.fn() },
      } as never);

      const Page = pages[0].component;
      const { container } = render(React.createElement(Page));
      fireEvent.click(screen.getByRole("button", { name: /Stream/i }));

      const shell = container.querySelector(".buzz-vizz") as HTMLElement;
      expect(shell).toBeTruthy();

      // Focus external Buzz composer and press Space: Stream must NOT pause and event must NOT be prevented
      externalComposer.focus();
      expect(isEditableTarget(externalComposer)).toBe(true);
      const extEv = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
      externalComposer.dispatchEvent(extEv);
      expect(extEv.defaultPrevented).toBe(false);
      expect(isEventInPluginScope(extEv, shell)).toBe(false);
      expect(screen.getByRole("button", { name: "Pause" }).getAttribute("aria-pressed")).toBe("false");

      // Even a non-editable element outside .buzz-vizz must not trigger Stream Space shortcut
      const outsideBtn = document.createElement("button");
      document.body.appendChild(outsideBtn);
      outsideBtn.focus();
      const outsideEv = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
      outsideBtn.dispatchEvent(outsideEv);
      expect(outsideEv.defaultPrevented).toBe(false);
      expect(screen.getByRole("button", { name: "Pause" }).getAttribute("aria-pressed")).toBe("false");
      outsideBtn.remove();

      // Clicking/focusing inside .buzz-vizz enables plugin keyboard shortcuts
      shell.focus();
      const inEv = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
      shell.dispatchEvent(inEv);
      expect(inEv.defaultPrevented).toBe(true);
      expect((await screen.findByRole("button", { name: "Resume" })).getAttribute("aria-pressed")).toBe("true");
    } finally {
      externalComposer.remove();
      for (const stop of cleanups) stop();
    }
  });

  it("18. follows Buzz host theme attributes over OS prefers-color-scheme and updates data-bv-theme", async () => {
    setupDomMocks();
    const { isHostLightTheme } = await import("./host-theme");
    const { readStreamPalette } = await import("./art-stream-types");
    const pages: { id: string; title: string; component: React.ComponentType }[] = [];
    const cleanups: (() => void)[] = [];
    const { relay } = makeRelayMock();

    const origMatchMedia = window.matchMedia;
    // Simulate OS in dark mode while Buzz host explicitly switches to light mode
    window.matchMedia = ((q: string) =>
      ({
        matches: false,
        media: q,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList) as typeof window.matchMedia;

    try {
      document.documentElement.setAttribute("data-theme", "light");
      expect(isHostLightTheme()).toBe(true);
      expect(readStreamPalette().light).toBe(true);

      apply({
        react: React,
        relay,
        effect: (fn: () => () => void) => {
          const stop = fn();
          if (stop) cleanups.push(stop);
        },
        pages: {
          register: (p: { id: string; title: string; component: React.ComponentType }) => {
            pages.push(p);
          },
        },
        panels: { register: vi.fn() },
      } as never);

      const Page = pages[0].component;
      const { container } = render(React.createElement(Page));
      const shell = container.querySelector(".buzz-vizz") as HTMLElement;
      expect(shell.getAttribute("data-bv-theme")).toBe("light");

      // Host flips to dark theme via DOM attribute mutation
      document.documentElement.setAttribute("data-theme", "dark");
      await waitFor(() => {
        expect(shell.getAttribute("data-bv-theme")).toBe("dark");
      });
      expect(readStreamPalette(shell).light).toBe(false);
    } finally {
      document.documentElement.removeAttribute("data-theme");
      window.matchMedia = origMatchMedia;
      for (const stop of cleanups) stop();
    }
  });

  it("19. respawns exited firehose worker on pairFirehose, clears cache in Standby, sends cancelQuery on abort, and shows GalleryHome Disconnect", async () => {
    setupDomMocks();
    const {
      startRelayBridge,
      pairFirehose,
      clearFirehoseCache,
      configureRelayBridge,
    } = await import("./relay-bridge");
    const { firehoseQuery } = await import("./firehose-client");

    const spawns: Array<{
      writes: string[];
      onStdout?: (chunk: string) => void;
      resolveExit: (code: number | null) => void;
      kill: ReturnType<typeof vi.fn>;
    }> = [];

    const spawn = vi.fn(async (_id: string, opts?: { onStdout?: (chunk: string) => void }) => {
      const writes: string[] = [];
      let resolveExit!: (code: number | null) => void;
      const exited = new Promise<number | null>((r) => {
        resolveExit = r;
      });
      const kill = vi.fn(async () => {
        resolveExit(0);
      });
      spawns.push({ writes, onStdout: opts?.onStdout, resolveExit, kill });
      return {
        write: async (chunk: string) => {
          writes.push(chunk);
        },
        kill,
        exited,
      };
    });

    const { relay } = makeRelayMock();
    const relayWithOrigin = {
      ...relay,
      snapshot: () => ({
        ...relay.snapshot(),
        origin: "https://relay.example.org/",
      }),
    };

    // Part A: Standby clearFirehoseCache runs a one-shot clearCache worker and kills it on cacheCleared
    const stopConfig = configureRelayBridge(relayWithOrigin as never, { spawn } as never);
    try {
      const clearPromise = clearFirehoseCache();
      await waitFor(() => expect(spawns.length).toBe(1));
      await waitFor(() => expect(spawns[0].writes.some((w) => w.includes('"cmd":"clearCache"'))).toBe(true));
      spawns[0].onStdout?.(`${JSON.stringify({ type: "cacheCleared" })}\n`);
      await clearPromise;
      expect(spawns[0].kill).toHaveBeenCalled();
    } finally {
      stopConfig();
    }

    // Part B: After worker exits unexpectedly, pairFirehose respawns a fresh worker and sends pair
    const stopActive = startRelayBridge(relayWithOrigin as never, { spawn } as never);
    try {
      await waitFor(() => expect(spawns.length).toBe(2));
      const firstWorker = spawns[1];
      // Worker exits unexpectedly
      firstWorker.resolveExit(1);
      await new Promise((r) => setTimeout(r, 0));

      // Clicking "Connect direct stream" / pairFirehose respawns a new worker instead of no-oping
      await pairFirehose();
      expect(spawns.length).toBe(3);
      const respawned = spawns[2];
      expect(respawned.writes.some((w) => w.includes('"cmd":"pair"'))).toBe(true);

      // Part C: Aborting firehoseQuery sends cancelQuery to worker
      respawned.onStdout?.(`${JSON.stringify({ type: "status", status: "live", channels: 5, paired: true })}\n`);
      const ctrl = new AbortController();
      const qPromise = firehoseQuery({ kinds: [9] }, { signal: ctrl.signal });
      await waitFor(() => expect(respawned.writes.some((w) => w.includes('"cmd":"query"'))).toBe(true));
      ctrl.abort();
      await expect(qPromise).rejects.toThrow("Aborted");
      expect(respawned.writes.some((w) => w.includes('"cmd":"cancelQuery"'))).toBe(true);
    } finally {
      stopActive();
    }

    // Part D: GalleryHome exposes Disconnect direct stream inside its unified Observing menu
    const { GalleryHome } = await import("./gallery/GalleryHome");
    const onUnpair = vi.fn();
    render(
      React.createElement(GalleryHome, {
        observerState: {
          active: true,
          relayUrl: "wss://relay.example.org",
          relay: { status: "live", pubkey: "a".repeat(64) },
          firehose: {
            available: true,
            status: "live",
            channels: 12,
            pubkey: "a".repeat(64),
            error: null,
            paired: true,
            firstEventAt: Date.now(),
            readyAt: Date.now(),
          },
        },
        cacheState: "idle",
        onOpenViz: vi.fn(),
        onStartObserving: vi.fn(),
        onPauseObserving: vi.fn(),
        onPairDirectStream: vi.fn(),
        onUnpairDirectStream: onUnpair,
        onClearCache: vi.fn(),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Observing · 12 ch/i }));
    const disconnectBtn = screen.getByRole("menuitem", { name: /Disconnect direct stream/i });
    fireEvent.click(disconnectBtn);
    expect(onUnpair).toHaveBeenCalledTimes(1);
  });

  it("20. decrements until across dense-second pages in HTTP fallback queryEventsPaged and isolates scope changes", async () => {
    const { configureRelayBridge, queryEventsPaged, subscribeScopeChange } = await import("./relay-bridge");
    const listeners = new Set<() => void>();
    let currentOrigin = "https://community-a.example.org";
    let currentViewer = "a".repeat(64);
    const seenFilters: Array<{ until?: number; limit?: number }> = [];

    const makeSession = () => ({
      viewer: currentViewer,
      snapshotRead: vi.fn(async (filters: Array<{ until?: number; limit?: number }>) => {
        const filter = filters[0] ?? {};
        seenFilters.push({ until: filter.until, limit: filter.limit });
        if (filter.until === undefined) {
          return [
            { id: "ev-a1", pubkey: currentViewer, created_at: 1700000100, kind: 9, tags: [], content: "a1" },
            { id: "ev-a2", pubkey: currentViewer, created_at: 1700000100, kind: 9, tags: [], content: "a2" },
          ];
        }
        if (filter.until === 1700000100) {
          return [
            { id: "ev-a3", pubkey: currentViewer, created_at: 1700000100, kind: 9, tags: [], content: "a3" },
            { id: "ev-a4", pubkey: currentViewer, created_at: 1700000100, kind: 9, tags: [], content: "a4" },
          ];
        }
        if (filter.until === 1700000099) {
          return [
            { id: "ev-a5", pubkey: currentViewer, created_at: 1700000090, kind: 9, tags: [], content: "a5" },
          ];
        }
        return [];
      }),
      profiles: { snapshot: () => new Map(), owner: () => undefined, ensure: vi.fn(), subscribe: () => () => {} },
      channels: { snapshot: () => new Map(), subscribe: () => () => {} },
    });

    let session = makeSession();
    const relay = {
      snapshot: () => ({
        status: "ready",
        origin: currentOrigin,
        viewer: currentViewer,
        scope: `${currentOrigin}:${currentViewer}`,
        session,
      }),
      subscribe: (cb: () => void) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    };

    const scopeChanges = vi.fn();
    const stopScope = subscribeScopeChange(scopeChanges);
    const stop = configureRelayBridge(relay as never);
    try {
      const events = await queryEventsPaged({ kinds: [9], limit: 2 }, { maxEvents: 10 });
      expect(events.map((e) => e.id)).toEqual(["ev-a1", "ev-a2", "ev-a3", "ev-a4", "ev-a5"]);
      expect(seenFilters.map((f) => f.until)).toEqual([undefined, 1700000100, 1700000099]);

      // Switching communities triggers scope change notification
      currentOrigin = "https://community-b.example.org";
      session = makeSession();
      for (const cb of listeners) cb();
      expect(scopeChanges).toHaveBeenCalledTimes(1);
    } finally {
      stopScope();
      stop();
    }
  });

  it("21. firehose-worker resets stopped flag on unpair->pair, isolates channel cache by scope, and cancels/times out queries", async () => {
    expect(workerSource).toContain("return `${this.url}::${this.pubkey}`");
    expect(workerSource).toContain('new Error("Firehose query timed out")');

    // In-memory filesystem + stubbed Node built-ins to execute firehose-worker.cjs directly in paired mode
    const files = new Map<string, string>();
    const instanceDir = "/tmp/buzz-vizz-test-home/.buzz-foundation/credential-providers";
    files.set(
      `${instanceDir}/inst-dead.json`,
      JSON.stringify({ url: "http://127.0.0.1:41233", instance: "inst-dead" }),
    );
    files.set(
      `${instanceDir}/inst-live.json`,
      JSON.stringify({ url: "http://127.0.0.1:41234", instance: "inst-live" }),
    );
    const fakeFs = {
      existsSync: (p: string) =>
        p === instanceDir || files.has(p),
      readFileSync: (p: string) => {
        const val = files.get(p);
        if (val === undefined) throw new Error("ENOENT");
        return val;
      },
      writeFileSync: (p: string, data: string) => {
        files.set(p, String(data));
      },
      mkdirSync: () => {},
      unlinkSync: (p: string) => {
        files.delete(p);
      },
      readdirSync: (p: string) => (p === instanceDir ? ["inst-dead.json", "inst-live.json"] : []),
      statSync: () => ({ mtimeMs: Date.now() }),
    };
    const fakePath = {
      join: (...parts: string[]) => parts.join("/").replace(/\/+/g, "/"),
      dirname: (p: string) => p.split("/").slice(0, -1).join("/") || "/",
    };
    const fakeOs = {
      homedir: () => "/tmp/buzz-vizz-test-home",
      platform: () => "darwin",
    };
    const fakeRequire = (mod: string) => {
      if (mod === "node:fs" || mod === "fs") return fakeFs;
      if (mod === "node:path" || mod === "path") return fakePath;
      if (mod === "node:os" || mod === "os") return fakeOs;
      throw new Error(`Unexpected require(${mod})`);
    };

    const emitted: Array<Record<string, unknown>> = [];
    let cmdHandler: ((msg: Record<string, unknown>) => Promise<void> | void) | undefined;
    const sentFrames: string[] = [];
    const sockets: FakeWebSocket[] = [];

    class FakeWebSocket {
      static OPEN = 1;
      readyState = 1;
      listeners = new Map<string, Array<(ev: unknown) => void>>();
      constructor(_url: string, _opts?: unknown) {
        sockets.push(this);
        queueMicrotask(() => {
          this.dispatch("open", {});
          this.dispatch("message", { data: JSON.stringify(["AUTH", "challenge-1"]) });
        });
      }
      addEventListener(type: string, fn: (ev: unknown) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      dispatch(type: string, ev: unknown) {
        for (const fn of this.listeners.get(type) ?? []) fn(ev);
      }
      send(raw: string) {
        sentFrames.push(raw);
        const frame = JSON.parse(raw) as unknown[];
        if (frame[0] === "AUTH") {
          const ev = frame[1] as { id: string };
          queueMicrotask(() => {
            this.dispatch("message", { data: JSON.stringify(["OK", ev.id, true, ""]) });
          });
        }
      }
      close() {
        this.readyState = 3;
      }
    }

    const fakeProcess = {
      env: {},
      stderr: { write: () => true },
    };
    const fakeBuffer = {
      byteLength: (s: string) => new TextEncoder().encode(s).byteLength,
    };
    const fakeFetch = async (url: string, init?: { body?: string }) => {
      if (url.includes(":41233")) {
        throw new Error("ECONNREFUSED");
      }
      const req = JSON.parse(String(init?.body ?? "{}")) as { id?: string; method?: string; params?: unknown[] };
      let result: unknown = "";
      if (req.method === "pair") {
        result = JSON.stringify({ token: "paired-tok", pubkey: "b".repeat(64), instance: "inst-live" });
      } else if (req.method === "get_public_key") {
        result = "b".repeat(64);
      } else if (req.method === "federated_identity") {
        result = "jwt-assertion";
      } else if (req.method === "auth_tag") {
        result = "";
      } else if (req.method === "sign_event") {
        const ev = JSON.parse(String((req.params ?? [])[0] ?? "{}")) as Record<string, unknown>;
        result = JSON.stringify({ ...ev, id: "auth-ev-1", pubkey: "b".repeat(64), sig: "0".repeat(128) });
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: req.id, result }),
      };
    };

    try {
      const fn = new Function(
        "require",
        "process",
        "console",
        "Buffer",
        "WebSocket",
        "fetch",
        "AbortSignal",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "onCommand",
        "emit",
        workerSource,
      );
      fn(
        fakeRequire,
        fakeProcess,
        console,
        fakeBuffer,
        FakeWebSocket,
        fakeFetch,
        AbortSignal,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        (cb: (msg: Record<string, unknown>) => Promise<void> | void) => {
          cmdHandler = cb;
        },
        (msg: Record<string, unknown>) => emitted.push(msg),
      );

      expect(cmdHandler).toBeDefined();
      const send = (msg: Record<string, unknown>) => Promise.resolve(cmdHandler?.(msg));

      // Pair worker and wait until live
      await send({ cmd: "pair", relay: "wss://relay-a.example.org" });
      await waitFor(() => expect(emitted.some((m) => m.type === "status" && m.status === "live")).toBe(true));

      // Cancel an in-flight query via cancelQuery -> sends CLOSE and emits queryError
      const q1 = send({ cmd: "query", id: "q-cancel-1", filter: { kinds: [9] }, timeoutMs: 5000 });
      await waitFor(() => expect(sentFrames.some((f) => f.includes('"REQ"') && f.includes('"kinds":[9]'))).toBe(true));
      await send({ cmd: "cancelQuery", id: "q-cancel-1" });
      await q1;
      expect(emitted.some((m) => m.type === "queryError" && m.id === "q-cancel-1" && m.error === "Aborted")).toBe(true);
      expect(sentFrames.some((f) => f.includes('"CLOSE"'))).toBe(true);

      // Query timeout rejects with queryError instead of returning empty partial results
      await send({ cmd: "query", id: "q-timeout-1", filter: { kinds: [9] }, timeoutMs: 25 });
      expect(
        emitted.some(
          (m) => m.type === "queryError" && m.id === "q-timeout-1" && m.error === "Firehose query timed out",
        ),
      ).toBe(true);

      // Unpair stops worker (unpaired), then pair clears stopped=false so subsequent WS close schedules retry (offline)
      await send({ cmd: "unpair" });
      expect(emitted[emitted.length - 1]).toMatchObject({ type: "status", status: "unpaired" });
      emitted.length = 0;
      await send({ cmd: "pair", relay: "wss://relay-a.example.org" });
      await waitFor(() => expect(emitted.some((m) => m.type === "status" && m.status === "live")).toBe(true));
      emitted.length = 0;
      // Simulate unexpected socket drop after unpair -> pair: must emit offline (retry scheduled), NOT stay stuck dead
      const activeSocket = sockets[sockets.length - 1];
      activeSocket.dispatch("close", { code: 1006, reason: "network drop" });
      expect(emitted.some((m) => m.type === "status" && m.status === "offline")).toBe(true);
    } finally {
      if (cmdHandler) await Promise.resolve(cmdHandler({ cmd: "unpair" }));
    }
  });

  it("22. Pulsar model & renderer compute Unknown Pleasures weekly/daily 5m ridgelines, scaling, and 2D occlusion hit-testing", async () => {
    setupDomMocks();
    const {
      buildPulsarSeries,
      DAY_SLOTS,
      formatSlotRange,
      normalizeAmplitude,
      pickMarginLabelIndices,
      sampleRidgeProfile,
      WEEK_SLOTS,
    } = await import("./art-pulsar-model");
    const {
      computePulsarLayout,
      hitTestPulsar,
      renderPulsarCanvas,
      slotToX,
    } = await import("./art-pulsar-renderer");
    const { midnight } = await import("./art-drafting-lib");
    const { FINE_SLOTS, SLOTS } = await import("./art-drafting-history");

    // 1. Raw jagged profile (sigma=0) & optional Gaussian smoothing + normalization invariants
    const spike = new Uint16Array(FINE_SLOTS);
    spike[144] = 100;
    const rawProfile = sampleRidgeProfile(spike, 0);
    expect(rawProfile[144]).toBe(100);
    expect(rawProfile[143]).toBe(0);
    expect(rawProfile[145]).toBe(0);

    const smoothed = sampleRidgeProfile(spike, 1.5);
    expect(smoothed[144]).toBeGreaterThan(smoothed[143]);
    expect(smoothed[143]).toBeCloseTo(smoothed[145], 4);
    expect(smoothed[143]).toBeGreaterThan(smoothed[142]);
    expect(smoothed[0]).toBe(0);
    const totalMass = Array.from(smoothed).reduce((acc, v) => acc + v, 0);
    expect(totalMass).toBeCloseTo(100, 1);

    expect(normalizeAmplitude(0, 100, "sqrt")).toBe(0);
    expect(normalizeAmplitude(25, 100, "sqrt")).toBeCloseTo(0.5, 4);
    expect(normalizeAmplitude(25, 100, "linear")).toBeCloseTo(0.25, 4);
    expect(normalizeAmplitude(25, 100, "peak")).toBeLessThan(0.25);
    expect(normalizeAmplitude(100, 100, "peak")).toBeCloseTo(1, 4);
    expect(normalizeAmplitude(25, 100, "log")).toBeGreaterThan(0.25);
    expect(formatSlotRange(144, "day")).toBe("12:00–12:05");
    expect(formatSlotRange(3 * DAY_SLOTS + 144, "week")).toBe("Wed 12:00–12:05");

    // 2. Build series with 40 historical days + Today across both Week (default, 2016 5m buckets) and Day (288 5m buckets)
    const nowSec = Math.floor(new Date(2026, 11, 4, 14, 20, 0).getTime() / 1000);
    const todayStart = midnight(nowSec);
    const historyDays = Array.from({ length: 40 }, (_, i) => {
      const start = midnight(nowSec, 40 - i);
      const human = new Uint16Array(SLOTS);
      const agent = new Uint16Array(SLOTS);
      const human5m = new Uint16Array(FINE_SLOTS);
      const agent5m = new Uint16Array(FINE_SLOTS);
      human[40 + (i % 12)] = 10 + i;
      agent[52] = 20 + i * 2;
      human5m[(40 + (i % 12)) * 3 + 1] = 10 + i;
      agent5m[52 * 3 + 2] = 20 + i * 2;
      return {
        start,
        human,
        agent,
        human5m,
        agent5m,
        total: 30 + i * 3,
        humans: [1, 2],
        agents: [3],
      };
    });
    const todayHuman = new Uint16Array(SLOTS);
    const todayAgent = new Uint16Array(SLOTS);
    const todayHuman5m = new Uint16Array(FINE_SLOTS);
    const todayAgent5m = new Uint16Array(FINE_SLOTS);
    todayHuman[56] = 15;
    todayAgent[56] = 45;
    todayHuman5m[169] = 15;
    todayAgent5m[169] = 45;
    const todayRow = {
      start: todayStart,
      human: todayHuman,
      agent: todayAgent,
      human5m: todayHuman5m,
      agent5m: todayAgent5m,
      total: 60,
      humans: [1],
      agents: [2, 3],
    };

    // Default week grain: Sun -> Sat, 2,016 five-minute buckets, This Week at front
    const sWeek = buildPulsarSeries({
      historyDays,
      todayRow,
      nowSec,
      grain: "week",
      windowCount: 0,
      order: "newest-front",
    });
    expect(sWeek.days.length).toBeGreaterThanOrEqual(6);
    expect(sWeek.days[0].slotCount).toBe(WEEK_SLOTS);
    expect(WEEK_SLOTS).toBe(2016);
    expect(sWeek.days[sWeek.days.length - 1].isCurrent).toBe(true);
    expect(sWeek.days[0].start).toBeLessThan(sWeek.days[sWeek.days.length - 1].start);
    expect(sWeek.summary.grain).toBe("week");
    expect(sWeek.summary.rowCount).toBe(sWeek.days.length);

    // Scaffolding with earliestStartSec creates flat pending baseline rows back to the earliest probed date
    const earliestProbed = midnight(nowSec, 90);
    const sScaffold = buildPulsarSeries({
      historyDays: [],
      todayRow,
      earliestStartSec: earliestProbed,
      nowSec,
      grain: "week",
      windowCount: 0,
      order: "newest-front",
    });
    expect(sScaffold.days.length).toBeGreaterThanOrEqual(13);
    expect(sScaffold.days[0].isPending).toBe(true);
    expect(sScaffold.days[sScaffold.days.length - 1].isCurrent).toBe(true);
    expect(sScaffold.days[sScaffold.days.length - 1].isPending).toBe(false);

    // Day grain: 288 five-minute buckets, slice to 30d window and flip order
    const s30 = buildPulsarSeries({
      historyDays,
      todayRow,
      nowSec,
      grain: "day",
      windowDays: 30,
      order: "newest-front",
    });
    expect(s30.days).toHaveLength(30);
    expect(s30.days[0].slotCount).toBe(DAY_SLOTS);
    expect(s30.days[s30.days.length - 1].isCurrent).toBe(true);
    expect(s30.days[s30.days.length - 1].profile[169]).toBe(60);
    expect(s30.days[0].start).toBeLessThan(s30.days[s30.days.length - 1].start);
    expect(s30.summary.dayCount).toBe(30);
    expect(s30.summary.ceiling).toBeGreaterThan(0);

    const sOldest = buildPulsarSeries({
      historyDays,
      todayRow,
      nowSec,
      grain: "day",
      windowDays: 30,
      order: "oldest-front",
    });
    expect(sOldest.days[0].isCurrent).toBe(true);

    // 3. Margin labels never crowd and always preserve current row
    const labels = pickMarginLabelIndices(s30.days, 12, 22);
    expect(labels.has(s30.days.length - 1)).toBe(true);
    expect(labels.size).toBeGreaterThan(2);

    // 4. Pure 2D canvas rendering across dark & light themes, weekly & daily grains
    const ctx = makeCanvasCtxMock() as unknown as CanvasRenderingContext2D;
    const weekLayout = renderPulsarCanvas({
      ctx,
      width: 900,
      height: 680,
      dpr: 2,
      days: sScaffold.days,
      ceiling: sScaffold.summary.ceiling,
      grain: "week",
      scale: "linear",
      relief: 4.6,
      light: false,
      compact: false,
      focusIndex: sScaffold.days.length - 1,
      focusSlot: 5 * DAY_SLOTS + 169,
      nowSlot: 5 * DAY_SLOTS + 169,
      livePulse: 0.6,
      cursorSec: todayStart - 3 * 86400,
      cursorTrailSec: 9 * 3600,
      cursorAlpha: 0.95,
      cursorBreath: 0.5,
      todayStartSec: todayStart,
    });
    expect(weekLayout.plotRight).toBeGreaterThan(weekLayout.plotLeft);
    expect(sScaffold.days[0].dayEnds).toHaveLength(7);
    expect(sScaffold.days[0].dayEnds[0]).toBeGreaterThan(sScaffold.days[0].dayStarts[0]);
    const weekTexts = (ctx.fillText as ReturnType<typeof vi.fn>).mock.calls.map((c: unknown[]) => String(c[0]));
    expect(weekTexts).toContain("FRI 14:05");
    expect(weekTexts).not.toContain("FRI");
    (ctx.fillText as ReturnType<typeof vi.fn>).mockClear();
    (ctx.arc as ReturnType<typeof vi.fn>).mockClear();

    const layout = renderPulsarCanvas({
      ctx,
      width: 900,
      height: 680,
      dpr: 2,
      days: s30.days,
      ceiling: s30.summary.ceiling,
      grain: "day",
      scale: "peak",
      relief: 4.6,
      light: false,
      compact: false,
      focusIndex: 29,
      focusSlot: 169,
      nowSlot: 169,
      livePulse: 0.6,
    });
    expect(layout.plotRight).toBeGreaterThan(layout.plotLeft);
    const dayTexts = (ctx.fillText as ReturnType<typeof vi.fn>).mock.calls.map((c: unknown[]) => String(c[0]));
    expect(dayTexts).toContain("14:05");
    // No weekend micro-dots next to date labels; all non-current ridges share the same stroke style
    const marginDotArcs = (ctx.arc as ReturnType<typeof vi.fn>).mock.calls.filter(
      (c: unknown[]) => Number(c[0]) < layout.plotLeft,
    );
    expect(marginDotArcs).toHaveLength(0);

    renderPulsarCanvas({
      ctx,
      width: 380,
      height: 520,
      dpr: 1,
      days: sOldest.days,
      ceiling: sOldest.summary.ceiling,
      grain: "day",
      scale: "log",
      relief: 5.0,
      light: true,
      compact: true,
      focusIndex: 0,
      focusSlot: 144,
      nowSlot: 169,
      livePulse: 0,
    });

    const todayIdx = s30.days.length - 1;
    const todayBaseY = layout.topY + todayIdx * layout.rowStep;
    const hitToday = hitTestPulsar(
      slotToX(169, layout, DAY_SLOTS),
      todayBaseY - 4,
      s30.days,
      s30.summary.ceiling,
      "linear",
      layout,
    );
    expect(hitToday).not.toBeNull();
    expect(hitToday!.dayIndex).toBe(todayIdx);
    expect(hitToday!.slot).toBe(169);
    expect(computePulsarLayout(380, 500, 80, 4.6, true).compact).toBe(true);

    // Tight CP 1919 baseline pitch & generous bottom footer clearance on wide desktop and side-panel viewports
    const desktopLayout = computePulsarLayout(1440, 820, 24, 7.0, false);
    const desktopPlotW = desktopLayout.plotRight - desktopLayout.plotLeft;
    expect(desktopPlotW).toBeLessThanOrEqual(1440 * 0.72);
    expect(desktopLayout.rowStep).toBeLessThanOrEqual(14);
    expect(desktopLayout.rowStep / desktopPlotW).toBeLessThanOrEqual(0.025);
    expect(820 - desktopLayout.bottomY).toBeGreaterThanOrEqual(80);

    // Full multi-month stack fills the 3:4 portrait aspect ratio cleanly
    const fullPortraitLayout = computePulsarLayout(1440, 820, 60, 7.0, false);
    const fullPlotW = fullPortraitLayout.plotRight - fullPortraitLayout.plotLeft;
    const fullStackH = fullPortraitLayout.bottomY - fullPortraitLayout.topY;
    expect(fullPlotW / Math.max(1, fullStackH)).toBeLessThan(0.95);

    // Tall narrow viewport still caps plot width as a percentage of view width
    const tallLayout = computePulsarLayout(720, 1200, 24, 7.0, true);
    expect(tallLayout.plotRight - tallLayout.plotLeft).toBeLessThanOrEqual(720 * 0.72);
    expect(tallLayout.rowStep).toBeLessThanOrEqual(14);

    // Edge case: very few rows still maintains a readable plot width without stretching across the screen
    const fewRowsLayout = computePulsarLayout(1200, 700, 3, 7.0, false);
    const fewW = fewRowsLayout.plotRight - fewRowsLayout.plotLeft;
    expect(fewW).toBeGreaterThanOrEqual(280);
    expect(fewW).toBeLessThanOrEqual(1200 * 0.72);
    expect(fewRowsLayout.rowStep).toBeLessThanOrEqual(14);
  });

  it("23. PulsarVignette renders pure-2D subbar controls, supports click/unclick pinning, folds live kind 9 events, and scopes keyboard shortcuts", async () => {
    setupDomMocks();
    const { PulsarVignette } = await import("./art-pulsar");
    const { midnight } = await import("./art-drafting-lib");
    const nowSec = Math.floor(Date.now() / 1000);
    const todayStart = midnight(nowSec);

    let liveCb: ((events: readonly import("./relay-bridge").NostrEvent[]) => void) | null = null;
    const mockObserver = {
      getState: () => ({
        active: true,
        relay: { status: "live" as const, channels: 3, events: 2 },
        firehose: { status: "live" as const, channels: 3, error: null },
        relayUrl: "wss://relay.example.org",
      }),
      subscribeState: () => () => {},
      start: vi.fn(),
      pause: vi.fn(),
      pairDirectStream: vi.fn().mockResolvedValue(undefined),
      unpairDirectStream: vi.fn().mockResolvedValue(undefined),
      clearAllCaches: vi.fn().mockResolvedValue(undefined),
      subscribeLive: (cb: (events: readonly import("./relay-bridge").NostrEvent[]) => void) => {
        liveCb = cb;
        return () => {
          liveCb = null;
        };
      },
      queryEvents: vi.fn().mockResolvedValue([]),
      queryEventsPaged: vi.fn().mockResolvedValue([
        {
          id: "ev-today-1",
          kind: 9,
          pubkey: "1".repeat(64),
          created_at: todayStart + 3600,
          content: "hello",
          tags: [["h", "ch-1"]],
        },
      ]),
      pollPresenceForAuthors: vi.fn().mockResolvedValue(0),
      getProfileSummary: vi.fn().mockReturnValue({ pubkey: "", name: "", bot: false }),
      ensureProfiles: vi.fn(),
      subscribeProfiles: () => () => {},
      listChannels: () => [],
      getChannelName: () => undefined,
      getChannelMeta: () => undefined,
      subscribeChannels: () => () => {},
      getTypingSnapshot: () => [],
      subscribeTyping: () => () => {},
      canNavigate: () => false,
      navigateToConversation: vi.fn().mockResolvedValue(false),
    };

    function Harness() {
      const [controls, setControls] = React.useState<React.ReactNode>(null);
      return React.createElement(
        "div",
        { className: "buzz-vizz", tabIndex: -1 },
        React.createElement("div", { className: "bv-subbar" }, controls),
        React.createElement(PulsarVignette, {
          observer: mockObserver as unknown as import("./observer").RelayObserver,
          onControls: setControls,
        }),
      );
    }

    const view = render(React.createElement(Harness));
    await waitFor(() => expect(view.container.textContent).toContain("PULSE"));
    // Public data toggle lives globally in the Observing dropdown, not in Pulse's subbar
    expect(
      Array.from(view.container.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Public"),
    ).toBeUndefined();
    expect(view.container.textContent).toContain("Week");
    expect(view.container.textContent).toContain("Day");
    expect(view.container.textContent).toContain("Linear");
    expect(view.container.textContent).toContain("Peak");
    expect(view.container.textContent).toContain("16w");
    // 3D and Split controls are removed
    expect(view.container.textContent).not.toContain("3D Stack");
    expect(view.container.textContent).not.toContain("Split");

    // Emit a live message and confirm message count updates immediately
    await act(async () => {
      liveCb?.([
        {
          id: "ev-today-live-2",
          kind: 9,
          pubkey: "2".repeat(64),
          created_at: todayStart + 7200,
          content: "reply",
          tags: [["h", "ch-1"]],
        },
      ]);
    });
    await waitFor(() => expect(view.container.textContent).toMatch(/[2-9]\s*msgs/));

    // Click pins the active ridge; clicking the same ridge again unclicks/unpins it
    const canvas = view.container.querySelector("canvas.bv-pul-canvas") as HTMLCanvasElement;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.click(canvas, { clientX: 400, clientY: 300 });
    await waitFor(() => expect(view.container.textContent).toContain("PINNED"));
    fireEvent.click(canvas, { clientX: 400, clientY: 300 });
    await waitFor(() => expect(view.container.textContent).not.toContain("PINNED"));

    // Keyboard outside .buzz-vizz must be ignored; inside .buzz-vizz ("w") switches to Day grain
    const externalInput = document.createElement("input");
    document.body.appendChild(externalInput);
    try {
      externalInput.focus();
      fireEvent.keyDown(externalInput, { key: "w" });
      const dayBtn = Array.from(view.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Day",
      )!;
      expect(dayBtn.getAttribute("aria-pressed")).toBe("false");

      const shell = view.container.querySelector(".buzz-vizz") as HTMLElement;
      shell.focus();
      fireEvent.keyDown(shell, { key: "w" });
      await waitFor(() => expect(dayBtn.getAttribute("aria-pressed")).toBe("true"));
      expect(view.container.textContent).toContain("80d");
    } finally {
      externalInput.remove();
      view.unmount();
    }
  });

  it("24. PulsarInspector shows oscilloscope, weekday bars, People/Agents ratio, burst stepping, and pinned 5m spike drill-down with Buzz navigation", async () => {
    setupDomMocks();
    const { PulsarVignette } = await import("./art-pulsar");
    const { findAdjacentActiveSlot, slotTimeRangeSec, buildPulsarSeries } = await import("./art-pulsar-model");
    const { midnight } = await import("./art-drafting-lib");
    const { FINE_SLOTS, SLOTS } = await import("./art-drafting-history");

    const nowSec = Math.floor(Date.now() / 1000);
    const todayStart = midnight(nowSec);
    const burstOneSec = todayStart + 3600 + 60; // 01:01 (5m slot 12)
    const burstTwoSec = todayStart + 7200 + 120; // 02:02 (5m slot 24)

    // Verify helper math: slotTimeRangeSec & findAdjacentActiveSlot
    const sampleDay = {
      start: todayStart,
      human: new Uint16Array(SLOTS),
      agent: new Uint16Array(SLOTS),
      human5m: new Uint16Array(FINE_SLOTS),
      agent5m: new Uint16Array(FINE_SLOTS),
      total: 3,
      humans: [1],
      agents: [2],
    };
    sampleDay.human5m[12] = 2;
    sampleDay.agent5m[24] = 1;
    const daySeries = buildPulsarSeries({
      historyDays: [],
      todayRow: sampleDay,
      grain: "day",
      windowCount: 1,
      order: "newest-front",
    });
    expect(findAdjacentActiveSlot(daySeries.days[0].counts, 12, 1)).toBe(24);
    expect(findAdjacentActiveSlot(daySeries.days[0].counts, 24, -1)).toBe(12);
    const win12 = slotTimeRangeSec(daySeries.days[0], 12);
    expect(win12.endSec - win12.startSec).toBe(300);

    const humanPk = "a".repeat(64);
    const agentPk = "b".repeat(64);
    const navigateSpy = vi.fn().mockResolvedValue(true);
    const queryEventsSpy = vi.fn().mockResolvedValue([
      {
        id: "ev-burst-1",
        kind: 9,
        pubkey: humanPk,
        created_at: burstOneSec,
        content: "Ship the new Pulsar inspector!",
        tags: [["h", "ch-design"]],
      },
      {
        id: "ev-burst-2",
        kind: 9,
        pubkey: agentPk,
        created_at: burstOneSec + 20,
        content: "Tests are green and deployed.",
        tags: [["h", "ch-design"], ["bot", "true"]],
      },
    ]);

    const mockObserver = {
      getState: () => ({
        active: true,
        relay: { status: "live" as const, channels: 2, events: 3 },
        firehose: { status: "live" as const, channels: 2, error: null },
        relayUrl: "wss://relay.example.org",
      }),
      subscribeState: () => () => {},
      start: vi.fn(),
      pause: vi.fn(),
      pairDirectStream: vi.fn().mockResolvedValue(undefined),
      unpairDirectStream: vi.fn().mockResolvedValue(undefined),
      clearAllCaches: vi.fn().mockResolvedValue(undefined),
      subscribeLive: () => () => {},
      queryEvents: queryEventsSpy,
      queryEventsPaged: vi.fn().mockResolvedValue([
        {
          id: "ev-burst-1",
          kind: 9,
          pubkey: humanPk,
          created_at: burstOneSec,
          content: "Ship the new Pulsar inspector!",
          tags: [["h", "ch-design"]],
        },
        {
          id: "ev-burst-2",
          kind: 9,
          pubkey: agentPk,
          created_at: burstOneSec + 20,
          content: "Tests are green and deployed.",
          tags: [["h", "ch-design"], ["bot", "true"]],
        },
        {
          id: "ev-burst-3",
          kind: 9,
          pubkey: humanPk,
          created_at: burstTwoSec,
          content: "Second smaller spike later.",
          tags: [["h", "ch-design"]],
        },
      ]),
      pollPresenceForAuthors: vi.fn().mockResolvedValue(0),
      getProfileSummary: (pk: string) =>
        pk === agentPk
          ? { pubkey: pk, name: "Gemini n4h", isAgent: true }
          : { pubkey: pk, name: "Alex", isAgent: false },
      ensureProfiles: vi.fn(),
      subscribeProfiles: () => () => {},
      listChannels: () => [],
      getChannelName: (id: string) => (id === "ch-design" ? "design-lab" : undefined),
      getChannelMeta: () => undefined,
      subscribeChannels: () => () => {},
      getTypingSnapshot: () => [],
      subscribeTyping: () => () => {},
      canNavigate: () => true,
      navigateToConversation: navigateSpy,
    };

    function Harness({ publicMode = false }: { publicMode?: boolean }) {
      const [controls, setControls] = React.useState<React.ReactNode>(null);
      return React.createElement(
        "div",
        { className: "buzz-vizz", tabIndex: -1 },
        React.createElement("div", { className: "bv-subbar" }, controls),
        React.createElement(PulsarVignette, {
          observer: mockObserver as unknown as import("./observer").RelayObserver,
          publicMode,
          onControls: setControls,
        }),
      );
    }

    const view = render(React.createElement(Harness, { publicMode: false }));
    try {
      await waitFor(() => expect(view.container.textContent).toContain("3 msgs"));

      // On load: right rail is hidden (not open), no collapse button, and no inspector mounted
      const rail = view.container.querySelector(".bv-pul-rail") as HTMLElement;
      expect(rail).not.toBeNull();
      expect(rail.classList.contains("open")).toBe(false);
      expect(view.container.querySelector(".bv-pul-rail-toggle")).toBeNull();
      expect(view.container.querySelector(".bv-pul-inspector")).toBeNull();

      // Hovering a ridge highlights only the line on canvas — detail panel MUST stay closed until click
      const canvas = view.container.querySelector("canvas.bv-pul-canvas") as HTMLCanvasElement;
      vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        right: 800,
        bottom: 600,
        width: 800,
        height: 600,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      fireEvent.pointerMove(canvas, { clientX: 400, clientY: 300 });
      expect(rail.classList.contains("open")).toBe(false);
      expect(view.container.querySelector(".bv-pul-inspector")).toBeNull();

      // Pinning the week ridge via keyboard ArrowDown (pins row 0 at its peak 5m slot) animates rail open
      const shell = view.container.querySelector(".buzz-vizz") as HTMLElement;
      shell.focus();
      fireEvent.keyDown(shell, { key: "ArrowDown" });

      await waitFor(() => expect(rail.classList.contains("open")).toBe(true));
      expect(view.container.textContent).toContain("PINNED");
      expect(view.container.querySelector("svg.bv-pul-insp-osc")).not.toBeNull();
      expect(view.container.querySelector('[aria-label="Activity around this moment"]')).not.toBeNull();
      expect(view.container.querySelectorAll(".bv-pul-local-col").length).toBe(25);
      expect(view.container.querySelector('[aria-label="Activity by day"]')).not.toBeNull();
      expect(view.container.querySelectorAll(".bv-pul-sm-row").length).toBe(7);
      expect(view.container.textContent).toContain("AROUND THIS MOMENT");
      expect(view.container.textContent).toContain("BY DAY");
      expect(view.container.textContent).toContain("★ PEAK");
      expect(view.container.textContent).toContain("People");
      expect(view.container.textContent).toContain("Agents");
      expect(view.container.textContent).toContain("WITHIN THIS 5-MIN WINDOW");
      expect(view.container.textContent?.toLowerCase()).not.toContain("sparkline");
      expect(view.container.textContent?.toLowerCase()).not.toContain("small multiple");

      // Wait for debounced on-demand 5-minute window breakdown (10s intervals, channels & voices — NO raw message prose)
      await waitFor(() => expect(view.container.textContent).toContain("#design-lab"));
      expect(queryEventsSpy).toHaveBeenCalledTimes(1);
      expect(view.container.querySelectorAll(".bv-pul-cad-col").length).toBe(30);
      expect(view.container.textContent).toContain("CHANNELS");
      expect(view.container.textContent).toContain("VOICES");
      expect(view.container.textContent).toContain("Gemini n4h");
      expect(view.container.textContent).toContain("AI");
      expect(view.container.textContent).not.toContain("Ship the new Pulsar inspector!");

      // Clicking a channel share bar opens that channel in Buzz
      const chBar = view.container.querySelector("button.bv-pul-hbar-row") as HTMLButtonElement;
      fireEvent.click(chBar);
      expect(navigateSpy).toHaveBeenCalledWith("ch-design");

      // Anonymous mode (driven by Observing dropdown's Anonymous mode toggle) pseudonymizes channels & voices, stamps ANON, and disables Buzz navigation
      expect(
        Array.from(view.container.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Public"),
      ).toBeUndefined();
      view.rerender(React.createElement(Harness, { publicMode: true }));
      await waitFor(() => expect(view.container.textContent).toContain("Anonymous · redacted"));
      expect(view.container.textContent).toContain("ANON");
      expect(view.container.textContent).toContain("#ch-01");
      expect(view.container.textContent).toContain("Agent 01");
      expect(view.container.textContent).toContain("Human 01");
      expect(view.container.textContent).not.toContain("#design-lab");
      expect(view.container.textContent).not.toContain("Gemini n4h");
      expect(view.container.textContent).not.toContain("Alex");
      expect(view.container.querySelector("button.bv-pul-hbar-row")).toBeNull();

      // Turning Public mode back off restores real names and clickable navigation
      view.rerender(React.createElement(Harness, { publicMode: false }));
      await waitFor(() => expect(view.container.textContent).toContain("#design-lab"));
      expect(view.container.textContent).toContain("Gemini n4h");
      expect(view.container.querySelector("button.bv-pul-hbar-row")).not.toBeNull();

      // Stepping to the next active burst updates the readout from peak (2 msgs) to burstTwo (1 msg)
      const nextBtn = view.container.querySelector(
        'button[aria-label="Next active 5-minute burst"]',
      ) as HTMLButtonElement;
      expect(nextBtn.disabled).toBe(false);
      fireEvent.click(nextBtn);
      await waitFor(() => expect(view.container.textContent).not.toContain("★ PEAK"));

      // Clicking × closes and hides the right rail cleanly
      const closeBtn = view.container.querySelector('button[aria-label="Unpin ridge"]') as HTMLButtonElement;
      fireEvent.click(closeBtn);
      await waitFor(() => expect(rail.classList.contains("open")).toBe(false));
      expect(view.container.querySelector(".bv-pul-inspector")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("docks Pulsar detail panel as a right-hand column in wide side panels (compact=true, stageWidth >= 640)", async () => {
    const { PulsarVignette } = await import("./art-pulsar");
    const nowSec = Math.floor(Date.now() / 1000);
    const todayStart = (() => {
      const d = new Date(nowSec * 1000);
      d.setHours(0, 0, 0, 0);
      return Math.floor(d.getTime() / 1000);
    })();
    const mockEvents = [
      {
        id: "m1",
        kind: 9,
        pubkey: "human-1",
        created_at: todayStart + 10 * 3600,
        content: "hi",
        tags: [["h", "ch-1"]],
      },
    ];
    const mockObserver = {
      getState: () => ({
        active: true,
        relay: { status: "live" as const, channels: 1, events: 1 },
        firehose: { status: "live" as const, channels: 1, error: null },
        relayUrl: "wss://relay.example.org",
      }),
      subscribeState: () => () => {},
      start: vi.fn(),
      pause: vi.fn(),
      pairDirectStream: vi.fn().mockResolvedValue(undefined),
      unpairDirectStream: vi.fn().mockResolvedValue(undefined),
      clearAllCaches: vi.fn().mockResolvedValue(undefined),
      subscribeLive: () => () => {},
      queryEvents: vi.fn().mockResolvedValue(mockEvents),
      queryEventsPaged: vi.fn().mockResolvedValue(mockEvents),
      pollPresenceForAuthors: vi.fn().mockResolvedValue(0),
      getProfileSummary: (pk: string) => ({ pubkey: pk, name: "Alice", isAgent: false }),
      ensureProfiles: vi.fn(),
      subscribeProfiles: () => () => {},
      listChannels: () => [],
      getChannelName: () => "general",
      getChannelMeta: () => undefined,
      subscribeChannels: () => () => {},
      getTypingSnapshot: () => [],
      subscribeTyping: () => () => {},
      canNavigate: () => true,
      navigateToConversation: vi.fn(),
    };

    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList?.contains("bv-pul-stage")) {
        return {
          left: 0,
          top: 0,
          right: 720,
          bottom: 700,
          width: 720,
          height: 700,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        };
      }
      return {
        left: 0,
        top: 0,
        right: 416,
        bottom: 700,
        width: 416,
        height: 700,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
    });

    const view = render(
      React.createElement(
        "div",
        { className: "buzz-vizz bv-compact", tabIndex: -1 },
        React.createElement(PulsarVignette, {
          observer: mockObserver as unknown as import("./observer").RelayObserver,
          compact: true,
          onControls: () => {},
        }),
      ),
    );

    try {
      await waitFor(() => expect(view.container.textContent).toContain("1 msgs"));
      const stage = view.container.querySelector(".bv-pul-stage") as HTMLElement;
      expect(stage.style.getPropertyValue("--pul-rail-w")).toBe("304px");
      expect(stage.classList.contains("rail-mid")).toBe(true);

      const rail = view.container.querySelector(".bv-pul-rail") as HTMLElement;
      expect(rail).not.toBeNull();
      expect(rail.classList.contains("open")).toBe(false);

      const shell = view.container.firstElementChild as HTMLElement;
      shell.focus();
      fireEvent.keyDown(window, { key: "ArrowDown" });

      await waitFor(() => expect(rail.classList.contains("open")).toBe(true));
      const dockedInspector = rail.querySelector(".bv-pul-inspector.docked");
      expect(dockedInspector).not.toBeNull();
    } finally {
      rectSpy.mockRestore();
      view.unmount();
    }
  });

  it("fetches Today in 2-hour windows back to local midnight so early-morning activity is never truncated", async () => {
    const { PulsarVignette } = await import("./art-pulsar");
    const nowSec = Math.floor(Date.now() / 1000);
    const todayStart = (() => {
      const d = new Date(nowSec * 1000);
      d.setHours(0, 0, 0, 0);
      return Math.floor(d.getTime() / 1000);
    })();
    const earlyMorningSec = todayStart + 90 * 60; // 01:30 local
    const recentSec = Math.max(todayStart + 120, nowSec - 60);
    const seenRanges: Array<{ since?: number; until?: number; maxEvents?: number }> = [];
    const allEvents = [
      {
        id: "ev-early-morning",
        kind: 9,
        pubkey: "human-early",
        created_at: earlyMorningSec,
        content: "early morning",
        tags: [["h", "ch-1"]],
      },
      {
        id: "ev-recent",
        kind: 9,
        pubkey: "human-recent",
        created_at: recentSec,
        content: "recent",
        tags: [["h", "ch-1"]],
      },
    ];
    const queryEventsPaged = vi.fn(
      async (filter: { since?: number; until?: number }, opts?: { maxEvents?: number }) => {
        seenRanges.push({ since: filter.since, until: filter.until, maxEvents: opts?.maxEvents });
        return allEvents.filter(
          (e) =>
            (filter.since === undefined || e.created_at >= filter.since) &&
            (filter.until === undefined || e.created_at <= filter.until),
        );
      },
    );
    const mockObserver = {
      getState: () => ({
        active: true,
        relay: { status: "live" as const, channels: 1, events: 2 },
        firehose: { status: "live" as const, channels: 1, error: null },
        relayUrl: "wss://relay.example.org",
      }),
      subscribeState: () => () => {},
      start: vi.fn(),
      pause: vi.fn(),
      pairDirectStream: vi.fn().mockResolvedValue(undefined),
      unpairDirectStream: vi.fn().mockResolvedValue(undefined),
      clearAllCaches: vi.fn().mockResolvedValue(undefined),
      subscribeLive: () => () => {},
      queryEvents: vi.fn().mockResolvedValue([]),
      queryEventsPaged,
      pollPresenceForAuthors: vi.fn().mockResolvedValue(0),
      getProfileSummary: (pk: string) => ({ pubkey: pk, name: pk, isAgent: false }),
      ensureProfiles: vi.fn(),
      subscribeProfiles: () => () => {},
      listChannels: () => [],
      getChannelName: () => "general",
      getChannelMeta: () => undefined,
      subscribeChannels: () => () => {},
      getTypingSnapshot: () => [],
      subscribeTyping: () => () => {},
      canNavigate: () => true,
      navigateToConversation: vi.fn(),
    };

    const view = render(
      React.createElement(
        "div",
        { className: "buzz-vizz", tabIndex: -1 },
        React.createElement(PulsarVignette, {
          observer: mockObserver as unknown as import("./observer").RelayObserver,
          onControls: () => {},
        }),
      ),
    );

    try {
      const expectedMsgs = earlyMorningSec <= nowSec ? "2 msgs" : "1 msgs";
      await waitFor(() => expect(view.container.textContent).toContain(expectedMsgs));
      expect(seenRanges.some((r) => r.since === todayStart)).toBe(true);
      expect(seenRanges.every((r) => (r.maxEvents ?? 0) >= 25_000)).toBe(true);
      expect(seenRanges.every((r) => r.since !== undefined && r.until !== undefined && r.until - r.since <= 2 * 3600)).toBe(
        true,
      );
    } finally {
      view.unmount();
    }
  });

  it("renders a 3:4 archival Pulse poster, encodes a valid 300-DPI indexed PNG-8, and downloads it from the Export button", async () => {
    const {
      POSTER_PIXEL_WIDTH,
      POSTER_PIXEL_HEIGHT,
      buildPosterFilename,
      computePosterPlotLayout,
      encodeOptimizedIndexedPng,
      renderPulsePosterCanvas,
    } = await import("./art-pulsar-poster");
    const { buildPulsarSeries } = await import("./art-pulsar-model");
    const { PulsarVignette } = await import("./art-pulsar");
    const { midnight } = await import("./art-drafting-lib");

    const nowSec = Math.floor(Date.now() / 1000);
    const todayStart = midnight(nowSec);
    const todayRow = {
      start: todayStart,
      total: 42,
      humans: [1, 2],
      agents: [3, 4],
      human: new Uint16Array(96),
      agent: new Uint16Array(96),
      human5m: new Uint16Array(288),
      agent5m: new Uint16Array(288),
    };
    todayRow.human5m[120] = 28;
    todayRow.agent5m[121] = 14;
    const series = buildPulsarSeries({
      historyDays: [],
      todayRow,
      nowSec,
      grain: "week",
      windowDays: 16 * 7,
      order: "newest-front",
    });

    // 1. Poster layout aligns flush with the Swiss frame [72, 828], keeps tight CP 1919 spacing,
    //    and crops poster height cleanly to the stack (instead of leaving huge vertical void)
    const posterLayout = computePosterPlotLayout(series.days, series.summary.ceiling, "linear", 7.0);
    expect(posterLayout.plotRight).toBe(828);
    expect(posterLayout.plotLeft).toBe(136);
    expect(posterLayout.rowStep).toBeLessThanOrEqual(14.5);
    expect(posterLayout.height).toBeGreaterThanOrEqual(540);
    expect(posterLayout.height).toBeLessThan(1200);
    expect(posterLayout.bottomY).toBeLessThanOrEqual(posterLayout.height - 170);

    // Dense 60+ row stack expands smoothly to the full 3:4 portrait ceiling (900×1200)
    const denseRows = Array.from({ length: 65 }, (_, i) => ({
      ...series.days[0],
      start: series.days[0].start + i * 86400,
    }));
    const densePosterLayout = computePosterPlotLayout(denseRows, series.summary.ceiling, "linear", 7.0);
    expect(densePosterLayout.height).toBe(1200);

    const ctx = makeCanvasCtxMock() as unknown as CanvasRenderingContext2D;
    renderPulsePosterCanvas(ctx, {
      days: series.days,
      summary: series.summary,
      grain: "week",
      windowLabel: "16w",
      scale: "linear",
      relief: 4.6,
      order: "newest-front",
      light: false,
      redact: true,
      nowSlot: 120,
      relayUrl: "wss://secret-relay.example.org",
      nowSec,
    });
    const texts = (ctx.fillText as ReturnType<typeof vi.fn>).mock.calls.map((c: unknown[]) => String(c[0]));
    expect(texts.join("")).toContain("PULSE");
    expect(texts.some((t) => t.includes("BUZZ COMMUNITY RELAY MESSAGES") && t.includes("5-MIN INTERVALS"))).toBe(true);
    expect(texts.some((t) => t === "LINEAR SCALE")).toBe(true);
    expect(texts.some((t) => t.includes("PUBLIC") || t.includes("ANON"))).toBe(false);
    expect(texts.some((t) => t.includes("SECRET-RELAY"))).toBe(false);
    expect(texts.some((t) => t.includes("RELIEF"))).toBe(false);
    expect(texts.some((t) => t.includes("This wk") || t.includes("Today"))).toBe(false);
    expect(texts.some((t) => t.includes("42 MESSAGES") && t.includes("PER 5 MIN"))).toBe(true);

    // 2. Optimized PNG-8 encoder produces a valid 300-DPI indexed PNG (both <=256 exact & >256 quantized)
    const w = 64;
    const h = 48;
    const monoRgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const off = (y * w + x) * 4;
        const isLine = y === 24 || x === 32;
        monoRgba[off] = isLine ? 244 : 5;
        monoRgba[off + 1] = isLine ? 244 : 5;
        monoRgba[off + 2] = isLine ? 248 : 6;
        monoRgba[off + 3] = 255;
      }
    }
    const pngBytes = await encodeOptimizedIndexedPng(monoRgba, w, h);
    expect(pngBytes).not.toBeNull();
    // Verify PNG signature, IHDR (color type 3 = indexed), pHYs (11811 ppm = 300 DPI), PLTE, IDAT, IEND
    expect(Array.from(pngBytes!.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const dv = new DataView(pngBytes!.buffer, pngBytes!.byteOffset, pngBytes!.byteLength);
    expect(dv.getUint32(16, false)).toBe(w);
    expect(dv.getUint32(20, false)).toBe(h);
    expect(pngBytes![24]).toBe(8); // bit depth
    expect(pngBytes![25]).toBe(3); // indexed color (PLTE)
    expect(pngBytes!.byteLength).toBeLessThan(w * h); // compressed smaller than 1 byte/px

    // Also exercise the >256 unique color quantization path
    const manyRgba = new Uint8ClampedArray(32 * 16 * 4);
    for (let i = 0; i < 32 * 16; i++) {
      manyRgba[i * 4] = i % 256;
      manyRgba[i * 4 + 1] = Math.floor(i / 2) % 256;
      manyRgba[i * 4 + 2] = (i * 3) % 256;
      manyRgba[i * 4 + 3] = 255;
    }
    const quantPng = await encodeOptimizedIndexedPng(manyRgba, 32, 16);
    expect(quantPng).not.toBeNull();
    expect(quantPng![25]).toBe(3);

    // 3. Filename helper reflects current view settings (scale, relief, and sort order after date)
    expect(
      buildPosterFilename({
        grain: "day",
        windowLabel: "60d",
        scale: "sqrt",
        relief: 5.2,
        order: "oldest-front",
        redact: true,
        light: false,
        nowSec: Math.floor(new Date(2026, 11, 7, 12, 0, 0).getTime() / 1000),
      }),
    ).toBe("buzz-pulse-day-60d-anon-2026-12-07-sqrt-5.2x-oldest.png");

    // 4. Clicking Export in PulsarVignette encodes & triggers a local PNG download
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;

    let downloadedName = "";
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloadedName = this.download;
    });
    const fakeBlob = new Blob([new Uint8Array(pngBytes!)], { type: "image/png" });
    URL.createObjectURL = vi.fn(() => "blob:pulse-poster-test");
    URL.revokeObjectURL = vi.fn();
    HTMLCanvasElement.prototype.toBlob = vi.fn(function (cb: BlobCallback) {
      cb(fakeBlob);
    });
    const getCtxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      const mockCtx = makeCanvasCtxMock() as unknown as CanvasRenderingContext2D;
      if (this.width === POSTER_PIXEL_WIDTH && this.height >= 1080 && this.height <= POSTER_PIXEL_HEIGHT) {
        (mockCtx as unknown as { getImageData?: () => ImageData }).getImageData = undefined;
      }
      return mockCtx;
    });

    const mockObserver = {
      getState: () => ({
        active: true,
        relay: { status: "live" as const, channels: 1, events: 1 },
        firehose: { status: "live" as const, channels: 1, error: null },
        relayUrl: "wss://relay.example.org",
      }),
      subscribeState: () => () => {},
      start: vi.fn(),
      pause: vi.fn(),
      pairDirectStream: vi.fn().mockResolvedValue(undefined),
      unpairDirectStream: vi.fn().mockResolvedValue(undefined),
      clearAllCaches: vi.fn().mockResolvedValue(undefined),
      subscribeLive: () => () => {},
      queryEvents: vi.fn().mockResolvedValue([]),
      queryEventsPaged: vi.fn().mockResolvedValue([
        {
          id: "ev-export-1",
          kind: 9,
          pubkey: "a".repeat(64),
          created_at: todayStart + 3600,
          content: "poster test",
          tags: [["h", "ch-1"]],
        },
      ]),
      pollPresenceForAuthors: vi.fn().mockResolvedValue(0),
      getProfileSummary: (pk: string) => ({ pubkey: pk, name: pk, isAgent: false }),
      ensureProfiles: vi.fn(),
      subscribeProfiles: () => () => {},
      listChannels: () => [],
      getChannelName: () => "general",
      getChannelMeta: () => undefined,
      subscribeChannels: () => () => {},
      getTypingSnapshot: () => [],
      subscribeTyping: () => () => {},
      canNavigate: () => true,
      navigateToConversation: vi.fn(),
    };

    function ExportHarness() {
      const [controls, setControls] = React.useState<React.ReactNode>(null);
      return React.createElement(
        "div",
        { className: "buzz-vizz", tabIndex: -1 },
        React.createElement("div", { className: "bv-subbar" }, controls),
        React.createElement(PulsarVignette, {
          observer: mockObserver as unknown as import("./observer").RelayObserver,
          onControls: setControls,
        }),
      );
    }

    const view = render(React.createElement(ExportHarness));
    try {
      await waitFor(() => expect(view.container.textContent).toContain("Export"));
      const exportBtn = Array.from(view.container.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Export",
      );
      expect(exportBtn).toBeTruthy();
      fireEvent.click(exportBtn!);
      await waitFor(() => expect(exportBtn!.textContent).toContain("Saved ·"));
      expect(downloadedName).toMatch(
        /^buzz-pulse-week-(?:all|16w)-\d{4}-\d{2}-\d{2}-linear-7\.0x-newest\.png$/,
      );
    } finally {
      view.unmount();
      clickSpy.mockRestore();
      getCtxSpy.mockRestore();
      HTMLCanvasElement.prototype.getContext = origGetContext;
      HTMLCanvasElement.prototype.toBlob = origToBlob;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it("22. gates Resonator behind hardware WebGPU support in GalleryHome and in-viz navigation", async () => {
    setupDomMocks();
    const { setWebGpuSupportForTest } = await import("./webgpu-support");
    const { relay } = makeRelayMock();
    const registeredPages: Array<{ component: React.ComponentType<Record<string, unknown>> }> = [];
    const cleanups: Array<() => void> = [];

    apply({
      react: React,
      relay,
      pages: {
        register: (p: { component: React.ComponentType<Record<string, unknown>> }) => {
          registeredPages.push(p);
        },
      },
      panels: { register: () => {} },
      conversation: { registerMessageAction: () => {} },
      navigation: { open: async () => ({ status: "opened" }) },
      effect: (fn: () => void | (() => void)) => {
        const stop = fn();
        if (typeof stop === "function") cleanups.push(stop);
      },
    } as unknown as Parameters<typeof apply>[0]);

    const Page = registeredPages[0].component;

    try {
      // Unsupported hardware: Resonator must be completely hidden from gallery and nav
      setWebGpuSupportForTest("unsupported");
      const { rerender, container } = render(React.createElement(Page));
      expect(screen.queryByRole("button", { name: /Resonator/i })).toBeNull();
      expect(screen.getByText(/7 views · Local/i)).toBeTruthy();

      // Open Stream and verify Resonator is absent from the top viz switcher
      fireEvent.click(screen.getByRole("button", { name: /Stream/i }));
      expect(screen.queryByRole("button", { name: "Resonator" })).toBeNull();

      // Return to gallery and enable hardware WebGPU support
      fireEvent.click(screen.getByRole("button", { name: /Gallery/i }));
      setWebGpuSupportForTest("supported", "WebGPU · Metal");
      rerender(React.createElement(Page));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Resonator/i })).toBeTruthy();
        expect(screen.getByText(/8 views · Local/i)).toBeTruthy();
      });

      // Opening Resonator mounts zero extra top-bar clutter (always full relay, always redacted, Buzz mark in HUD, bare About only in top-right)
      fireEvent.click(screen.getByRole("button", { name: /Resonator/i }));
      await waitFor(() => {
        expect(screen.getByRole("img", { name: "Buzz" })).toBeTruthy();
        const aboutBtn = screen.getByRole("button", { name: "About" });
        expect(aboutBtn.textContent).toBe("About");
        expect(screen.queryByRole("button", { name: /Hide/i })).toBeNull();
        expect(screen.queryByRole("group", { name: "Live aperture" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Public" })).toBeNull();
        const resonatorStage = container.querySelector(".bv-rain-stage");
        expect(resonatorStage).toBeTruthy();
        expect(resonatorStage!.textContent).not.toContain("Pulse");
        expect(screen.queryByRole("group", { name: "Resonator form" })).toBeNull();
        expect(screen.queryByRole("button", { name: /Ferrofluid/i })).toBeNull();
        expect(screen.queryByRole("button", { name: /Mycelium/i })).toBeNull();
      });

      // Plain-English About overlay opens and closes cleanly
      fireEvent.click(screen.getByRole("button", { name: "About" }));
      await waitFor(() => {
        expect(screen.getByRole("dialog", { name: "About Resonator" })).toBeTruthy();
      });
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "About Resonator" })).toBeNull();
      });
    } finally {
      setWebGpuSupportForTest("unknown");
      cleanups.forEach((fn) => fn());
    }
  });

  it("classifies full-relay live events (open, private, encrypted DMs, agents) with always-redacted public labels", async () => {
    const { classifyLiveSignal } = await import("./art-metal-events");
    const mockObserver = {
      getProfileSummary: (pk: string) => ({
        pubkey: pk,
        name: pk.startsWith("b") ? "Atlas" : "Alice",
        isAgent: pk.startsWith("b"),
      }),
      getChannelMeta: (id: string) =>
        id === "ch-secret"
          ? { id, name: "top-secret-board", visibility: "private" as const }
          : { id, name: "general", visibility: "public" as const },
      getChannelName: (id: string) => (id === "ch-secret" ? "top-secret-board" : "general"),
    } as unknown as import("./observer").RelayObserver;

    const dm = classifyLiveSignal(
      { id: "dm1", kind: 1059, pubkey: "a".repeat(64), created_at: 1700000000, tags: [], content: "ciphertext" },
      mockObserver,
      () => 0.5,
    );
    expect(dm.lane).toBe("private");
    expect(dm.isPrivate).toBe(true);
    expect(dm.label).toBe("Encrypted DM");

    const privPost = classifyLiveSignal(
      { id: "p1", kind: 9, pubkey: "a".repeat(64), created_at: 1700000001, tags: [["h", "ch-secret"]], content: "secret" },
      mockObserver,
      () => 0.5,
    );
    expect(privPost.lane).toBe("private");
    expect(privPost.isPrivate).toBe(true);
    expect(privPost.label).not.toContain("top-secret-board");

    const agentTurn = classifyLiveSignal(
      { id: "a1", kind: 44200, pubkey: "b".repeat(64), created_at: 1700000002, tags: [["h", "ch-open"]], content: "" },
      mockObserver,
      () => 0.5,
    );
    expect(agentTurn.lane).toBe("agent");
    expect(agentTurn.isAgent).toBe(true);
    expect(agentTurn.r).toBeGreaterThan(agentTurn.b); // gold accent

    const presence = classifyLiveSignal(
      { id: "pr1", kind: 20001, pubkey: "a".repeat(64), created_at: 1700000003, tags: [], content: "" },
      mockObserver,
      () => 0.5,
    );
    expect(presence.lane).toBe("pulse");
    expect(presence.priority).toBe("ambient");

    const msg = classifyLiveSignal(
      { id: "m1", kind: 9, pubkey: "a".repeat(64), created_at: 1700000004, tags: [["h", "ch-open"]], content: "hello" },
      mockObserver,
      () => 0.5,
    );
    expect(msg.lane).toBe("message");
    expect(msg.priority).toBe("hero");
    expect(msg.label).toBe("Message");
    expect(msg.label).not.toContain("general");

    const artifact = classifyLiveSignal(
      { id: "art1", kind: 45010, pubkey: "b".repeat(64), created_at: 1700000005, tags: [["h", "ch-open"]], content: "" },
      mockObserver,
      () => 0.5,
    );
    expect(artifact.lane).toBe("artifact");
    expect(artifact.priority).toBe("hero");
    expect(artifact.isAgent).toBe(true);
    expect(artifact.label).toBe("Agent artifact");
    expect(artifact.label).not.toContain("general");
    expect(artifact.channelName).toBe("general");
    expect(artifact.detailLabel).toContain("#general");

    const reaction = classifyLiveSignal(
      { id: "r1", kind: 7, pubkey: "a".repeat(64), created_at: 1700000006, tags: [["h", "ch-open"]], content: "+" },
      mockObserver,
      () => 0.5,
    );
    expect(reaction.lane).toBe("reaction");
    expect(reaction.priority).toBe("hero");

    const status = classifyLiveSignal(
      { id: "s1", kind: 30315, pubkey: "a".repeat(64), created_at: 1700000007, tags: [], content: "building" },
      mockObserver,
      () => 0.5,
    );
    expect(status.lane).toBe("status");
    expect(status.priority).toBe("hero");

    const canvas = classifyLiveSignal(
      { id: "cv1", kind: 40100, pubkey: "a".repeat(64), created_at: 1700000008, tags: [["h", "ch-open"]], content: "" },
      mockObserver,
      () => 0.5,
    );
    expect(canvas.lane).toBe("artifact");
    expect(canvas.priority).toBe("hero");
    expect(canvas.label).toContain("Canvas");

    const addMember = classifyLiveSignal(
      { id: "am1", kind: 9000, pubkey: "a".repeat(64), created_at: 1700000009, tags: [["h", "ch-open"]], content: "" },
      mockObserver,
      () => 0.5,
    );
    expect(addMember.lane).toBe("status");
    expect(addMember.priority).toBe("hero");
    expect(addMember.label).toContain("Add member");

    const edit = classifyLiveSignal(
      { id: "ed1", kind: 40003, pubkey: "a".repeat(64), created_at: 1700000010, tags: [["h", "ch-open"]], content: "" },
      mockObserver,
      () => 0.5,
    );
    expect(edit.lane).toBe("message");
    expect(edit.priority).toBe("hero");
    expect(edit.label).toContain("Edit");

    const managedAgent = classifyLiveSignal(
      { id: "ma1", kind: 30177, pubkey: "b".repeat(64), created_at: 1700000011, tags: [], content: "" },
      mockObserver,
      () => 0.5,
    );
    expect(managedAgent.lane).toBe("agent");
    expect(managedAgent.priority).toBe("hero");
    expect(managedAgent.label).toBe("Managed agent");

    // Private channel typing (kind:20002) must stay ambient (never hero) & strictly anonymous
    const privTyping = classifyLiveSignal(
      { id: "pt1", kind: 20002, pubkey: "a".repeat(64), created_at: 1700000012, tags: [["h", "ch-secret"]], content: "" },
      mockObserver,
      () => 0.5,
    );
    expect(privTyping.lane).toBe("private");
    expect(privTyping.isPrivate).toBe(true);
    expect(privTyping.priority).toBe("ambient");
    expect(privTyping.label).toBe("Private typing");
    expect(privTyping.label).not.toContain("Secret");
    expect(privTyping.channelName).toBeUndefined();
    expect(privTyping.detailLabel).toBeUndefined();
  });

  it("encodes real neighborhood coordinates and causal bridges (reply, mention, citation, agent-owner) in RelationalTracker", async () => {
    const { RelationalTracker } = await import("./art-metal-events");
    const alice = "a".repeat(64);
    const bob = "b".repeat(64);
    const agent = "c".repeat(64);
    const spots: Record<string, readonly [number, number]> = {
      [alice]: [-0.7, -0.5],
      [bob]: [0.7, 0.5],
    };
    const mockObserver = {
      getProfileSummary: (pk: string) => ({
        pubkey: pk,
        name: pk === agent ? "Atlas" : pk === bob ? "Bob" : "Alice",
        isAgent: pk === agent,
        owner: pk === agent ? alice : undefined,
      }),
      getChannelMeta: () => ({ id: "ch1", name: "general", visibility: "public" as const }),
      getChannelName: () => "general",
    } as unknown as import("./observer").RelayObserver;

    const tracker = new RelationalTracker((pk) => spots[pk]);

    // 1. Alice posts in ch1 -> anchored in Alice's real neighborhood lobe
    const rootSig = tracker.resolve(
      { id: "ev1", kind: 9, pubkey: alice, created_at: 1700000100, tags: [["h", "ch1"]], content: "hello" },
      mockObserver,
      () => 0.5,
      100_000,
    );
    expect(rootSig.seedX).toBeCloseTo(0.5 - 0.7 * 0.36, 3);
    expect(rootSig.seedY).toBeCloseTo(0.5 - 0.5 * 0.36, 3);
    expect(rootSig.label).toBe("Message");

    // 2. Bob replies to ev1 -> emits real reply bridge from Alice's event -> Bob's neighborhood
    const replySig = tracker.resolve(
      { id: "ev2", kind: 9, pubkey: bob, created_at: 1700000105, tags: [["h", "ch1"], ["e", "ev1", "", "reply"]], content: "on it" },
      mockObserver,
      () => 0.5,
      105_000,
    );
    expect(replySig.bridges?.some((b) => b.kind === "reply")).toBe(true);
    const replyBr = replySig.bridges!.find((b) => b.kind === "reply")!;
    expect(replyBr.fromX).toBeCloseTo(rootSig.seedX, 3);
    expect(replyBr.toX).toBeCloseTo(replySig.seedX, 3);

    // 3. Alice mentions Bob in ch2 -> emits mention bridge to Bob's neighborhood
    const mentionSig = tracker.resolve(
      { id: "ev3", kind: 9, pubkey: alice, created_at: 1700000110, tags: [["h", "ch2"], ["p", bob]], content: "hey @bob" },
      mockObserver,
      () => 0.5,
      110_000,
    );
    expect(mentionSig.bridges?.some((b) => b.kind === "mention")).toBe(true);

    // 4. Bob cites ev1 via buzz:// link in ch2 -> emits cross-channel citation bridge
    const citeSig = tracker.resolve(
      { id: "ev4", kind: 9, pubkey: bob, created_at: 1700000115, tags: [["h", "ch2"]], content: "see buzz://message?channel=ch1&id=ev1" },
      mockObserver,
      () => 0.5,
      115_000,
    );
    expect(citeSig.bridges?.some((b) => b.kind === "citation")).toBe(true);

    // 5. Alice's agent runs a turn -> anchored via owner & cleanly redacted
    const agentSig = tracker.resolve(
      { id: "ev5", kind: 44200, pubkey: agent, created_at: 1700000120, tags: [["h", "ch2"], ["auth", alice]], content: "" },
      mockObserver,
      () => 0.5,
      120_000,
    );
    expect(agentSig.lane).toBe("agent");
    expect(agentSig.label).toBe("Agent turn");
  });

  it("synthesizes spatial foley textures, panning bridge sweeps, and breathing room hum in ResonatorAudioEngine", async () => {
    const { ResonatorAudioEngine, mapFieldToSpace } = await import("./art-resonator-audio");

    // Spatial mapping: left -> negative pan, right -> positive pan, rim -> deeper reverb & air rolloff
    const center = mapFieldToSpace(0.5, 0.5);
    const leftRim = mapFieldToSpace(0.1, 0.5);
    const rightRim = mapFieldToSpace(0.9, 0.5);
    expect(center.pan).toBeCloseTo(0, 5);
    expect(leftRim.pan).toBeLessThan(-0.5);
    expect(rightRim.pan).toBeGreaterThan(0.5);
    expect(leftRim.wetSend).toBeGreaterThan(center.wetSend);
    expect(leftRim.airCutoffMul).toBeLessThan(center.airCutoffMul);

    // Mock Web Audio API to exercise the full audio graph lifecycle
    let oscStarts = 0;
    let oscStops = 0;
    let bufStarts = 0;
    let bufStops = 0;
    let panRamps = 0;
    let closed = false;
    let lastContextOpts: AudioContextOptions | undefined;
    const createdFilters: Array<{ type: string }> = [];
    const createdLoopBuffers: Float32Array[] = [];
    let teardownGainNode: { gain: ReturnType<typeof makeParam> } | null = null;
    let teardownGainParam: ReturnType<typeof makeParam> | null = null;
    let masterGainParam: ReturnType<typeof makeParam> | null = null;
    const gainConnections: Array<{ gain: ReturnType<typeof makeParam>; dest: unknown }> = [];

    const makeParam = (init = 0) => ({
      value: init,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      setTargetAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
    });
    const makeNode = () => ({
      connect: vi.fn(),
      disconnect: vi.fn(),
    });

    class MockAudioContext {
      sampleRate = 48000;
      currentTime = 1.0;
      state: AudioContextState = "running";
      destination = makeNode();
      onstatechange: (() => void) | null = null;
      constructor(opts?: AudioContextOptions) {
        lastContextOpts = opts;
      }
      createGain = () => {
        const gain = makeParam(1);
        const node = {
          ...makeNode(),
          gain,
        };
        node.connect = vi.fn((dest: unknown) => {
          gainConnections.push({ gain, dest });
          if (dest === this.destination) {
            teardownGainNode = node;
            teardownGainParam = gain;
            const upstream = gainConnections.find((c) => c.dest === node);
            if (upstream) masterGainParam = upstream.gain;
          } else if (teardownGainNode && dest === teardownGainNode) {
            masterGainParam = gain;
          }
        });
        return node;
      };
      createBiquadFilter = () => {
        const filter = {
          ...makeNode(),
          type: "lowpass",
          frequency: makeParam(440),
          Q: makeParam(1),
          gain: makeParam(0),
        };
        createdFilters.push(filter);
        return filter;
      };
      createDynamicsCompressor = () => ({
        ...makeNode(),
        threshold: makeParam(-18),
        knee: makeParam(18),
        ratio: makeParam(3.5),
        attack: makeParam(0.008),
        release: makeParam(0.22),
      });
      createConvolver = () => ({ ...makeNode(), buffer: null });
      createStereoPanner = () => {
        const pan = makeParam(0);
        pan.linearRampToValueAtTime = vi.fn(() => {
          panRamps++;
        });
        return { ...makeNode(), pan };
      };
      createBuffer = (channels: number, length: number, sr: number) => {
        const data = Array.from({ length: channels }, () => new Float32Array(length));
        if (channels === 1 && length >= sr * 3.5) {
          createdLoopBuffers.push(data[0]);
        }
        return {
          duration: length / sr,
          numberOfChannels: channels,
          length,
          sampleRate: sr,
          getChannelData: (c: number) => data[c],
        };
      };
      createBufferSource = () => ({
        ...makeNode(),
        buffer: null,
        loop: false,
        start: vi.fn(() => {
          bufStarts++;
        }),
        stop: vi.fn(() => {
          bufStops++;
        }),
      });
      createOscillator = () => ({
        ...makeNode(),
        type: "sine",
        frequency: makeParam(55),
        start: vi.fn(() => {
          oscStarts++;
        }),
        stop: vi.fn(() => {
          oscStops++;
        }),
      });
      resume = vi.fn(() => {
        this.state = "running";
        return Promise.resolve();
      });
      suspend = vi.fn(() => {
        this.state = "suspended";
        return Promise.resolve();
      });
      close = vi.fn(() => {
        this.state = "closed";
        closed = true;
        return Promise.resolve();
      });
    }

    const prevAC = window.AudioContext;
    (window as unknown as { AudioContext: unknown }).AudioContext = MockAudioContext;
    try {
      window.localStorage?.removeItem("buzz-vizz:pref:audio-muted");
      window.localStorage?.removeItem("buzz-vizz:pref:resonator-muted");
      const engine = new ResonatorAudioEngine();
      expect(engine.supported).toBe(true);
      expect(engine.savedMuted).toBe(false);

      // Auto-starts by default when not previously muted
      engine.autoStart();
      expect(engine.enabled).toBe(true);
      expect(engine.audible).toBe(true);
      expect(engine.ready).toBe(true);
      // Pop-free startup: playback buffer hint, DC-blocking highpass, DC-free loops,
      // and masterGain pinned at 0 until after resume() + hardware settle cushion.
      expect(lastContextOpts?.latencyHint).toBe("playback");
      expect(createdFilters.some((f) => f.type === "highpass")).toBe(true);
      expect(createdLoopBuffers.length).toBeGreaterThanOrEqual(2);
      for (const loopBuf of createdLoopBuffers) {
        let sum = 0;
        for (let i = 0; i < loopBuf.length; i++) sum += loopBuf[i];
        expect(Math.abs(sum / loopBuf.length)).toBeLessThan(1e-4);
      }
      expect(masterGainParam).not.toBeNull();
      expect(masterGainParam!.value).toBe(0);
      expect(masterGainParam!.setTargetAtTime).not.toHaveBeenCalled();

      // Room hum bed starts continuous oscillators + stereo air/rumble noise loops
      expect(oscStarts).toBeGreaterThanOrEqual(5);
      expect(bufStarts).toBeGreaterThanOrEqual(3);

      const baseOsc = oscStarts;
      const baseBuf = bufStarts;

      engine.setActivity(78);
      engine.triggerSignal({
        lane: "message",
        priority: "hero",
        kind: 9,
        r: 0.9,
        g: 0.94,
        b: 1,
        energy: 0.85,
        seedX: 0.2,
        seedY: 0.4,
        dirX: 0,
        dirY: 0,
        dirZ: 1,
        isPrivate: false,
        isAgent: false,
        label: "Message",
        bridges: [
          {
            fromX: 0.2,
            fromY: 0.4,
            toX: 0.82,
            toY: 0.62,
            kind: "reply",
            r: 0.9,
            g: 0.94,
            b: 1,
            strength: 0.9,
          },
        ],
      });
      engine.triggerSignal({
        lane: "agent",
        priority: "hero",
        kind: 44200,
        r: 1,
        g: 0.8,
        b: 0.4,
        energy: 0.8,
        seedX: 0.78,
        seedY: 0.35,
        dirX: 0,
        dirY: 0,
        dirZ: 1,
        isPrivate: false,
        isAgent: true,
        label: "Agent turn",
      });

      expect(oscStarts).toBeGreaterThan(baseOsc);
      expect(bufStarts).toBeGreaterThan(baseBuf);
      expect(panRamps).toBeGreaterThanOrEqual(1);

      // Pausing hushes new foley triggers until resumed
      const pausedOsc = oscStarts;
      engine.setPaused(true);
      engine.triggerSignal({
        lane: "message",
        priority: "hero",
        kind: 9,
        r: 1,
        g: 1,
        b: 1,
        energy: 0.9,
        seedX: 0.5,
        seedY: 0.5,
        dirX: 0,
        dirY: 0,
        dirZ: 1,
        isPrivate: false,
        isAgent: false,
        label: "Message",
      });
      expect(oscStarts).toBe(pausedOsc);
      engine.setPaused(false);

      // Muting persists across visits so next autoStart respects muted preference
      engine.toggle();
      expect(engine.enabled).toBe(false);
      expect(engine.audible).toBe(false);
      expect(engine.savedMuted).toBe(true);
      engine.dispose();
      expect(closed).toBe(true);

      const nextVisit = new ResonatorAudioEngine();
      nextVisit.autoStart();
      expect(nextVisit.enabled).toBe(false);
      nextVisit.dispose();

      // Click-free close teardown: once audio has faded in, dispose() must fade the
      // untouched unity-gain teardown stage exponentially without cancelScheduledValues
      // and wait past CoreAudio's playback hardware buffer before stopping bed + closing ctx.
      vi.useFakeTimers();
      try {
        closed = false;
        oscStops = 0;
        bufStops = 0;
        teardownGainNode = null;
        teardownGainParam = null;
        masterGainParam = null;
        gainConnections.length = 0;

        const live = new ResonatorAudioEngine();
        live.enable({ settleMs: 0, persist: false });
        await Promise.resolve();
        expect(teardownGainParam).not.toBeNull();
        expect(teardownGainParam!.value).toBe(1);

        live.dispose();
        expect(teardownGainParam!.cancelScheduledValues).not.toHaveBeenCalled();
        expect(teardownGainParam!.setTargetAtTime).toHaveBeenCalledWith(0, 1.0, 0.022);
        expect(teardownGainParam!.setValueAtTime).toHaveBeenCalledWith(0, 1.24);
        expect(closed).toBe(false);
        expect(oscStops).toBe(0);
        expect(bufStops).toBe(0);

        vi.advanceTimersByTime(200);
        expect(closed).toBe(false);
        expect(oscStops).toBe(0);

        vi.advanceTimersByTime(90);
        expect(oscStops).toBeGreaterThanOrEqual(5);
        expect(bufStops).toBeGreaterThanOrEqual(3);
        expect(closed).toBe(false);

        vi.advanceTimersByTime(70);
        expect(closed).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      window.localStorage?.removeItem("buzz-vizz:pref:audio-muted");
      window.localStorage?.removeItem("buzz-vizz:pref:resonator-muted");
      (window as unknown as { AudioContext: unknown }).AudioContext = prevAC;
    }
  });

  it("builds click-to-pause Field Interpreter snapshots for real neighborhoods, bridges, and fallback zones", async () => {
    const { buildInterpreterSnapshot, formatPausedAgo } = await import("./art-resonator-interpreter");
    const now = 1_700_000_000_000;

    const regions = [
      { group: 0, label: 1, loose: false, x: -0.5, y: 0.0, r: 0.35, people: 180, channels: 22, related: [1] },
      { group: 1, label: 2, loose: false, x: 0.5, y: 0.0, r: 0.3, people: 110, channels: 14, related: [0] },
      { group: 2, label: 0, loose: true, x: 0.0, y: 0.65, r: 0.22, people: 24, channels: 0, related: [] },
    ];
    const events = [
      {
        id: 1,
        ts: now - 4_000,
        lane: "message" as const,
        priority: "hero" as const,
        label: "Message",
        x: 0.32,
        y: 0.5,
        group: 0,
        isAgent: false,
        isPrivate: false,
      },
      {
        id: 2,
        ts: now - 2_000,
        lane: "agent" as const,
        priority: "hero" as const,
        label: "Agent turn",
        detailLabel: "Atlas · Agent turn in #design",
        channelName: "design",
        x: 0.68,
        y: 0.5,
        group: 1,
        isAgent: true,
        isPrivate: false,
        bridgeKind: "reply" as const,
      },
      {
        id: 3,
        ts: now - 15_000,
        lane: "private" as const,
        priority: "hero" as const,
        label: "Encrypted DM",
        channelName: "secret",
        x: 0.69,
        y: 0.52,
        group: 1,
        isAgent: false,
        isPrivate: true,
      },
    ];
    const bridges = [
      {
        ts: now - 2_000,
        fromX: 0.32,
        fromY: 0.5,
        toX: 0.68,
        toY: 0.5,
        fromGroup: 0,
        toGroup: 1,
        kind: "reply" as const,
        lane: "agent" as const,
      },
    ];

    // Clicking inside Neighborhood 02 (x=0.68, y=0.5) selects it immediately
    const snap = buildInterpreterSnapshot({
      regions,
      events,
      bridges,
      pausedAt: now,
      clickUv: [0.68, 0.5],
    });
    expect(snap.usingRealNeighborhoods).toBe(true);
    expect(snap.initialSelectedId).toBe(1);
    expect(snap.totalEvents).toBe(3);
    expect(snap.totalHeroEvents).toBe(3);
    expect(snap.activeRegionCount).toBe(2);

    const n2 = snap.regions.find((r) => r.id === 1)!;
    expect(n2.title).toBe("Neighborhood 02");
    expect(n2.recentEvents.map((e) => e.label)).toEqual(["Agent turn", "Encrypted DM"]);
    expect(n2.topChannels).toEqual(["design"]);
    expect(n2.linkedPeers[0]?.regionId).toBe(0);
    expect(n2.linkedPeers[0]?.kinds).toContain("reply");
    expect(formatPausedAgo(2_000)).toBe("2s ago");

    // Fallback spatial clustering works cleanly before neighborhood member lists finish loading
    const fallback = buildInterpreterSnapshot({
      regions: [],
      events,
      bridges,
      pausedAt: now,
      clickUv: null,
    });
    expect(fallback.usingRealNeighborhoods).toBe(false);
    expect(fallback.regions.length).toBeGreaterThanOrEqual(2);
    expect(fallback.regions[0].synthetic).toBe(true);
  });

  it("pauses Resonator into the Field Interpreter on canvas click and resumes cleanly", async () => {
    setupDomMocks();
    const { setWebGpuSupportForTest } = await import("./webgpu-support");
    const { ResonatorFieldEngine } = await import("./art-resonator-field-webgpu");
    const setPaused = vi.fn();
    const createSpy = vi.spyOn(ResonatorFieldEngine, "create").mockResolvedValue({
      setLightMode: vi.fn(),
      setPaused,
      isPaused: () => false,
      resize: vi.fn(),
      injectSignal: vi.fn(),
      renderFrame: vi.fn(),
      getLastFrameMs: () => 0,
      destroy: vi.fn(),
    } as unknown as Awaited<ReturnType<typeof ResonatorFieldEngine.create>>);

    const { relay } = makeRelayMock();
    const registeredPages: Array<{ component: React.ComponentType<Record<string, unknown>> }> = [];
    const registeredPanels: Array<{ component: React.ComponentType<Record<string, unknown>> }> = [];
    const cleanups: Array<() => void> = [];

    apply({
      react: React,
      relay,
      pages: {
        register: (p: { component: React.ComponentType<Record<string, unknown>> }) => {
          registeredPages.push(p);
        },
      },
      panels: {
        register: (p: { component: React.ComponentType<Record<string, unknown>> }) => {
          registeredPanels.push(p);
        },
      },
      conversation: { registerMessageAction: () => {} },
      navigation: { open: async () => ({ status: "opened" }) },
      effect: (fn: () => void | (() => void)) => {
        const stop = fn();
        if (typeof stop === "function") cleanups.push(stop);
      },
    } as unknown as Parameters<typeof apply>[0]);

    const Page = registeredPages[0].component;

    try {
      setWebGpuSupportForTest("supported", "WebGPU · Metal");
      const view = render(React.createElement(Page));
      fireEvent.click(screen.getByRole("button", { name: /Resonator/i }));

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "About" })).toBeTruthy();
        expect(createSpy).toHaveBeenCalled();
      });

      const canvas = view.container.querySelector("canvas.bv-rain-canvas");
      expect(canvas).not.toBeNull();

      // Clicking the canvas pauses the WebGPU engine and opens the Field Interpreter overlay
      fireEvent.click(canvas!);
      await waitFor(() => {
        expect(screen.getByRole("region", { name: "Resonator Field Interpreter" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
      });
      expect(setPaused).toHaveBeenCalledWith(true);

      // Clicking Resume unpauses the engine and dismisses the Interpreter overlay
      fireEvent.click(screen.getByRole("button", { name: "Resume" }));
      await waitFor(() => {
        expect(screen.queryByRole("region", { name: "Resonator Field Interpreter" })).toBeNull();
      });
      expect(setPaused).toHaveBeenCalledWith(false);

      // Observing dropdown exposes the global Anonymous mode toggle on Resonator as well
      const obsPill = screen.getByRole("button", { name: /Buzz reader|Observing/i });
      fireEvent.click(obsPill);
      const pubToggle = screen.getByRole("menuitemcheckbox", { name: /Anonymous mode/i });
      expect(pubToggle.getAttribute("aria-checked")).toBe("false");
      fireEvent.click(pubToggle);
      expect(pubToggle.getAttribute("aria-checked")).toBe("true");
      expect(view.container.querySelector(".bv-fh-pub")?.textContent).toBe("Anon");
      fireEvent.click(pubToggle);
      expect(pubToggle.getAttribute("aria-checked")).toBe("false");
      expect(view.container.querySelector(".bv-fh-pub")).toBeNull();

      // Side-panel (compact) Resonator also renders the 6-band event HUD and live spark line
      view.unmount();
      const Panel = registeredPanels[0].component;
      const panelView = render(React.createElement(Panel));
      fireEvent.click(screen.getByRole("button", { name: /Resonator/i }));
      await waitFor(() => {
        expect(panelView.container.querySelector(".bv-metal-stage.is-compact")).not.toBeNull();
      });
      expect(panelView.container.querySelector(".bv-res-eq")).not.toBeNull();
      expect(panelView.container.querySelectorAll(".bv-res-eq-col")).toHaveLength(6);
      expect(panelView.container.querySelector(".bv-res-latest")).not.toBeNull();
      panelView.unmount();
    } finally {
      createSpy.mockRestore();
      setWebGpuSupportForTest("unknown");
      cleanups.forEach((fn) => fn());
    }
  });

  it("probeWebGpuSupport rejects software adapters, insufficient compute limits, and broken compute pipelines while passing Metal hardware", async () => {
    const {
      probeWebGpuSupport,
      getWebGpuAdapterLabel,
      setWebGpuSupportForTest,
      isSoftwareAdapterInfo,
      meetsComputeLimits,
      RESONATOR_MIN_GPU_LIMITS,
    } = await import("./webgpu-support");

    expect(isSoftwareAdapterInfo({ description: "Google SwiftShader" })).toBe(true);
    expect(isSoftwareAdapterInfo({ description: "llvmpipe (LLVM 17)" })).toBe(true);
    expect(isSoftwareAdapterInfo({ description: "Microsoft Basic Render Driver" })).toBe(true);
    expect(isSoftwareAdapterInfo({ vendor: "apple", architecture: "metal-3" })).toBe(false);

    expect(meetsComputeLimits({ ...RESONATOR_MIN_GPU_LIMITS })).toBe(true);
    expect(meetsComputeLimits({ ...RESONATOR_MIN_GPU_LIMITS, maxStorageBuffersPerShaderStage: 2 })).toBe(false);
    expect(meetsComputeLimits({ ...RESONATOR_MIN_GPU_LIMITS, maxComputeInvocationsPerWorkgroup: 128 })).toBe(false);
    expect(meetsComputeLimits({ ...RESONATOR_MIN_GPU_LIMITS, maxStorageBufferBindingSize: 1_000_000 })).toBe(false);

    const origGpu = (navigator as unknown as { gpu?: unknown }).gpu;
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const configure = vi.fn();
    const unconfigure = vi.fn();
    const destroy = vi.fn();

    const makeMockGpu = (opts: {
      isFallbackAdapter?: boolean;
      info?: { vendor?: string; architecture?: string; description?: string };
      limits?: Record<string, number>;
      shaderError?: boolean;
      pipelineThrows?: boolean;
    }) => ({
      getPreferredCanvasFormat: () => "bgra8unorm",
      requestAdapter: vi.fn(async () => ({
        isFallbackAdapter: opts.isFallbackAdapter ?? false,
        info: opts.info ?? { vendor: "apple", architecture: "metal-3" },
        requestDevice: vi.fn(async () => ({
          limits: opts.limits ?? { ...RESONATOR_MIN_GPU_LIMITS },
          queue: { writeBuffer: vi.fn(), submit: vi.fn() },
          createBuffer: vi.fn(),
          createShaderModule: vi.fn(() => ({
            getCompilationInfo: async () => ({
              messages: opts.shaderError ? [{ type: "error", message: "unsupported compute" }] : [],
            }),
          })),
          createRenderPipeline: vi.fn(),
          createComputePipeline: vi.fn(() => {
            if (opts.pipelineThrows) throw new Error("compute failed");
            return { getBindGroupLayout: vi.fn() };
          }),
          createBindGroup: vi.fn(),
          createCommandEncoder: vi.fn(),
          destroy,
        })),
      })),
    });

    try {
      HTMLCanvasElement.prototype.getContext = vi.fn((type: string) =>
        type === "webgpu"
          ? ({ configure, unconfigure, getCurrentTexture: vi.fn() } as unknown as RenderingContext)
          : null,
      ) as unknown as typeof HTMLCanvasElement.prototype.getContext;

      // 1. Software adapter description rejected
      setWebGpuSupportForTest("unknown");
      Object.defineProperty(navigator, "gpu", {
        configurable: true,
        value: makeMockGpu({ info: { vendor: "google", description: "SwiftShader Device" } }),
      });
      expect(await probeWebGpuSupport()).toBe(false);

      // 2. Insufficient compute storage limits rejected
      setWebGpuSupportForTest("unknown");
      Object.defineProperty(navigator, "gpu", {
        configurable: true,
        value: makeMockGpu({ limits: { ...RESONATOR_MIN_GPU_LIMITS, maxStorageBuffersPerShaderStage: 2 } }),
      });
      expect(await probeWebGpuSupport()).toBe(false);

      // 3. Compute shader compilation error rejected
      setWebGpuSupportForTest("unknown");
      Object.defineProperty(navigator, "gpu", {
        configurable: true,
        value: makeMockGpu({ shaderError: true }),
      });
      expect(await probeWebGpuSupport()).toBe(false);

      // 4. Valid Apple Metal hardware adapter passes & cleans up probe device/canvas
      configure.mockClear();
      unconfigure.mockClear();
      destroy.mockClear();
      setWebGpuSupportForTest("unknown");
      Object.defineProperty(navigator, "gpu", {
        configurable: true,
        value: makeMockGpu({ info: { vendor: "apple", architecture: "metal-3" } }),
      });
      expect(await probeWebGpuSupport()).toBe(true);
      expect(getWebGpuAdapterLabel()).toBe("WebGPU · Metal");
      expect(configure).toHaveBeenCalledTimes(1);
      expect(unconfigure).toHaveBeenCalledTimes(1);
      expect(destroy).toHaveBeenCalledTimes(1);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      if (origGpu === undefined) {
        delete (navigator as unknown as { gpu?: unknown }).gpu;
      } else {
        Object.defineProperty(navigator, "gpu", { configurable: true, value: origGpu });
      }
      setWebGpuSupportForTest("unknown");
    }
  });

  it("exports Twitter/X-ready 16:9 HD MP4 recordings (with audio & synchronous WebGPU capture) and WebM fallback", async () => {
    const {
      pickTwitterMimeType,
      buildExportFilename,
      formatRecordDuration,
      formatFileSize,
      registerActiveCaptureBridge,
      ViewVideoRecorder,
      EXPORT_WIDTH,
      EXPORT_HEIGHT,
    } = await import("./art-recorder");

    expect(formatRecordDuration(0)).toBe("0:00");
    expect(formatRecordDuration(12_400)).toBe("0:12");
    expect(formatRecordDuration(140_000)).toBe("2:20");
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(1024 * 1024 * 4.5)).toBe("4.5 MB");
    expect(buildExportFilename("resonator", "mp4", new Date(2026, 11, 7, 15, 30, 5))).toBe(
      "buzz-resonator-20261207-153005.mp4",
    );
    expect(
      buildExportFilename("resonator", "mp4", new Date(2026, 11, 7, 15, 30, 5), new Date(2026, 11, 7, 15, 30, 36)),
    ).toBe("buzz-resonator-20261207-153005-to-153036.mp4");
    expect(
      buildExportFilename("resonator", "mp4", new Date(2026, 11, 7, 23, 59, 40), new Date(2026, 11, 8, 0, 0, 12)),
    ).toBe("buzz-resonator-20261207-235940-to-20261208-000012.mp4");

    const origMR = (globalThis as unknown as { MediaRecorder?: unknown }).MediaRecorder;
    const origMS = (globalThis as unknown as { MediaStream?: unknown }).MediaStream;
    const origCapture = HTMLCanvasElement.prototype.captureStream;
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;

    const videoTrackStop = vi.fn();
    const audioTrackStop = vi.fn();
    let supportedTypes = new Set<string>(["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1.640028"]);
    let capturedTracks: unknown[] = [];

    class MockMediaStream {
      tracks: Array<{ kind: string; readyState: string; stop: () => void }>;
      constructor(tracks: Array<{ kind: string; readyState: string; stop: () => void }> = []) {
        this.tracks = tracks;
        capturedTracks = tracks;
      }
      getVideoTracks() {
        return this.tracks.filter((t) => t.kind === "video");
      }
      getAudioTracks() {
        return this.tracks.filter((t) => t.kind === "audio");
      }
    }

    class MockMediaRecorder {
      static isTypeSupported(mime: string) {
        return supportedTypes.has(mime);
      }
      state: "inactive" | "recording" = "inactive";
      mimeType: string;
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(_stream: unknown, opts?: { mimeType?: string }) {
        this.mimeType = opts?.mimeType || "video/mp4";
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob([new Uint8Array(2048)], { type: this.mimeType }) });
        this.onstop?.();
      }
    }

    try {
      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = MockMediaRecorder;
      (globalThis as unknown as { MediaStream: unknown }).MediaStream = MockMediaStream;
      HTMLCanvasElement.prototype.captureStream = vi.fn(
        () => new MockMediaStream([{ kind: "video", readyState: "live", stop: videoTrackStop }]) as unknown as MediaStream,
      );
      URL.createObjectURL = vi.fn(() => "blob:mock-clip");
      URL.revokeObjectURL = vi.fn();

      // Prefers native H.264 MP4 (with AAC when audio present, video-only when silent)
      expect(pickTwitterMimeType(true)?.mimeType).toBe("video/mp4;codecs=avc1.640028,mp4a.40.2");
      expect(pickTwitterMimeType(false)?.mimeType).toBe("video/mp4;codecs=avc1.640028");

      // Falls back cleanly to WebM VP9 when MP4 isn't supported
      supportedTypes = new Set(["video/webm;codecs=vp9,opus", "video/webm;codecs=vp9"]);
      expect(pickTwitterMimeType(true)?.ext).toBe("webm");

      // Restore MP4 support & verify full synchronous bridge + audio muxing flow
      supportedTypes = new Set(["video/mp4;codecs=avc1.640028,mp4a.40.2"]);
      let pushFrame: ((c: HTMLCanvasElement) => void) | null = null;
      const unregister = registerActiveCaptureBridge("resonator", {
        fitMode: "contain",
        getBackgroundColor: () => "#000000",
        getLiveTelemetry: () => "14.2 Nostr events/s",
        getAudioStream: () =>
          new MockMediaStream([{ kind: "audio", readyState: "live", stop: audioTrackStop }]) as unknown as MediaStream,
        subscribeCanvasFrame: (cb) => {
          pushFrame = cb;
          return () => {
            pushFrame = null;
          };
        },
      });

      const stageEl = document.createElement("div");
      const srcCanvas = document.createElement("canvas");
      srcCanvas.width = 1024;
      srcCanvas.height = 576;
      stageEl.appendChild(srcCanvas);

      const recorder = new ViewVideoRecorder();
      recorder.start({
        vizId: "resonator",
        title: "Resonator",
        stageEl,
        isLight: false,
      });

      expect(pushFrame).not.toBeNull();
      expect(capturedTracks.length).toBe(2); // 1 video + 1 audio track muxed
      pushFrame!(srcCanvas);

      const clip = await recorder.stop();
      expect(clip.formatLabel).toBe("MP4");
      expect(clip.ext).toBe("mp4");
      expect(clip.width).toBe(EXPORT_WIDTH);
      expect(clip.height).toBe(EXPORT_HEIGHT);
      expect(clip.hasAudio).toBe(true);
      expect(clip.sizeBytes).toBe(2048);
      expect(clip.startedAt).toBeGreaterThan(0);
      expect(clip.endedAt).toBeGreaterThanOrEqual(clip.startedAt);
      expect(clip.filename).toMatch(/^buzz-resonator-\d{8}-\d{6}(-to-(\d{8}-)?\d{6})?\.mp4$/);
      // Stops compositor video track, leaves shared live Web Audio track running
      expect(videoTrackStop).toHaveBeenCalledTimes(1);
      expect(audioTrackStop).not.toHaveBeenCalled();

      unregister();
    } finally {
      if (origMR === undefined) delete (globalThis as unknown as { MediaRecorder?: unknown }).MediaRecorder;
      else (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = origMR;
      if (origMS === undefined) delete (globalThis as unknown as { MediaStream?: unknown }).MediaStream;
      else (globalThis as unknown as { MediaStream: unknown }).MediaStream = origMS;
      HTMLCanvasElement.prototype.captureStream = origCapture;
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });

  it("saves recordings via native Finder Save dialog, recalls last save folder, sets recording timestamps, and reveals in Finder", async () => {
    const dirs = new Set<string>([
      "/tmp/buzz-save-home",
      "/tmp/buzz-save-home/Downloads",
      "/tmp/buzz-save-home/Movies/BuzzClips",
    ]);
    const files = new Map<string, Uint8Array>();
    const utimesCalls: Array<{ path: string; atime: Date; mtime: Date }> = [];
    const openFds = new Map<number, { path: string; chunks: Uint8Array[] }>();
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const NodeBuffer = (
      globalThis as unknown as {
        Buffer: {
          from: (input: string | Uint8Array, encoding?: string) => Uint8Array;
        };
      }
    ).Buffer;
    let nextFd = 10;

    const fakeFs = {
      existsSync: (p: string) => dirs.has(p) || files.has(p),
      statSync: (p: string) => ({
        isDirectory: () => dirs.has(p),
        mtimeMs: Date.now(),
      }),
      mkdirSync: (p: string) => {
        dirs.add(p);
      },
      readFileSync: (p: string, enc?: string) => {
        const b = files.get(p);
        if (!b) throw new Error("ENOENT");
        return enc ? decoder.decode(b) : b;
      },
      writeFileSync: (p: string, data: string | Uint8Array) => {
        files.set(p, typeof data === "string" ? encoder.encode(data) : new Uint8Array(data));
      },
      openSync: (p: string) => {
        const fd = nextFd++;
        openFds.set(fd, { path: p, chunks: [] });
        return fd;
      },
      writeSync: (fd: number, buf: Uint8Array, offset: number, len: number) => {
        const entry = openFds.get(fd);
        if (!entry) throw new Error("EBADF");
        entry.chunks.push(new Uint8Array(buf.subarray(offset, offset + len)));
        return len;
      },
      closeSync: (fd: number) => {
        const entry = openFds.get(fd);
        if (!entry) return;
        const total = entry.chunks.reduce((acc, c) => acc + c.length, 0);
        const merged = new Uint8Array(total);
        let pos = 0;
        for (const c of entry.chunks) {
          merged.set(c, pos);
          pos += c.length;
        }
        files.set(entry.path, merged);
        openFds.delete(fd);
      },
      utimesSync: (p: string, atime: Date, mtime: Date) => {
        utimesCalls.push({ path: p, atime, mtime });
      },
      renameSync: (from: string, to: string) => {
        const b = files.get(from);
        if (!b) throw new Error("ENOENT");
        files.set(to, b);
        files.delete(from);
      },
      unlinkSync: (p: string) => {
        files.delete(p);
      },
      readdirSync: () => [],
    };
    const fakePath = {
      join: (...parts: string[]) => parts.join("/").replace(/\/+/g, "/"),
      dirname: (p: string) => p.split("/").slice(0, -1).join("/") || "/",
      basename: (p: string) => p.split("/").filter(Boolean).pop() || "",
      extname: (p: string) => {
        const base = p.split("/").filter(Boolean).pop() || "";
        const dot = base.lastIndexOf(".");
        return dot > 0 ? base.slice(dot) : "";
      },
    };
    const fakeOs = {
      homedir: () => "/tmp/buzz-save-home",
      platform: () => "darwin",
    };

    const execCalls: Array<{ file: string; args: string[] }> = [];
    let pickBehavior: "choose" | "cancel" = "choose";
    const fakeChildProcess = {
      execFile: (
        file: string,
        args: string[],
        optsOrCb: unknown,
        maybeCb?: (err: Error | null, stdout?: string, stderr?: string) => void,
      ) => {
        const cb = typeof optsOrCb === "function" ? (optsOrCb as typeof maybeCb) : maybeCb;
        execCalls.push({ file, args });
        if (file === "osascript") {
          if (pickBehavior === "cancel") {
            cb?.(new Error("Command failed"), "", "execution error: User canceled. (-128)");
          } else {
            cb?.(null, "/tmp/buzz-save-home/Movies/BuzzClips/buzz-resonator-20261208-133334-to-133405\n", "");
          }
          return;
        }
        cb?.(null, "", "");
      },
    };

    const fakeRequire = (mod: string) => {
      if (mod === "node:fs" || mod === "fs") return fakeFs;
      if (mod === "node:path" || mod === "path") return fakePath;
      if (mod === "node:os" || mod === "os") return fakeOs;
      if (mod === "node:child_process" || mod === "child_process") return fakeChildProcess;
      throw new Error(`Unexpected require(${mod})`);
    };

    const emitted: Array<Record<string, unknown>> = [];
    let cmdHandler: ((msg: Record<string, unknown>) => Promise<void> | void) | undefined;

    const fn = new Function(
      "require",
      "process",
      "console",
      "Buffer",
      "WebSocket",
      "fetch",
      "AbortSignal",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "onCommand",
      "emit",
      workerSource,
    );
    fn(
      fakeRequire,
      { platform: "darwin", pid: 4242, env: {} },
      console,
      NodeBuffer,
      class {},
      vi.fn(),
      AbortSignal,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      (cb: (msg: Record<string, unknown>) => Promise<void> | void) => {
        cmdHandler = cb;
      },
      (obj: Record<string, unknown>) => {
        emitted.push(obj);
      },
    );

    expect(cmdHandler).toBeDefined();

    // 1. First pick defaults to ~/Downloads, appends .mp4 when user omits extension
    await cmdHandler!({
      cmd: "saveFilePick",
      id: "pick-1",
      filename: "buzz-resonator-20261208-133334-to-133405.mp4",
      prompt: "Save MP4 recording",
    });
    expect(execCalls[0]?.file).toBe("osascript");
    expect(execCalls[0]?.args[4]).toBe("/tmp/buzz-save-home/Downloads");
    expect(emitted.at(-1)).toEqual({
      type: "saveFilePickResult",
      id: "pick-1",
      canceled: false,
      path: "/tmp/buzz-save-home/Movies/BuzzClips/buzz-resonator-20261208-133334-to-133405.mp4",
    });

    // 2. Chunked write + atomic rename + utimes within [startedAt, endedAt] + persists lastSaveDir
    const startedAt = new Date(2026, 11, 8, 13, 33, 34).getTime();
    const endedAt = new Date(2026, 11, 8, 13, 34, 5).getTime();
    const savedPath = "/tmp/buzz-save-home/Movies/BuzzClips/buzz-resonator-20261208-133334-to-133405.mp4";
    await cmdHandler!({ cmd: "saveFileStart", id: "s-1", path: savedPath, startedAt, endedAt });
    await cmdHandler!({ cmd: "saveFileChunk", id: "s-1", b64: btoa("hello ") });
    await cmdHandler!({ cmd: "saveFileChunk", id: "s-1", b64: btoa("mp4!") });
    await cmdHandler!({ cmd: "saveFileFinish", id: "s-1" });

    expect(decoder.decode(files.get(savedPath)!)).toBe("hello mp4!");
    expect(utimesCalls).toHaveLength(1);
    expect(utimesCalls[0].atime.getTime()).toBe(startedAt);
    expect(utimesCalls[0].mtime.getTime()).toBe(endedAt);
    expect(emitted.at(-1)).toEqual({
      type: "saveFileDone",
      id: "s-1",
      path: savedPath,
      dir: "/tmp/buzz-save-home/Movies/BuzzClips",
      name: "buzz-resonator-20261208-133334-to-133405.mp4",
    });

    // 3. Second pick remembers the last saved folder (/tmp/buzz-save-home/Movies/BuzzClips) and handles Cancel cleanly
    pickBehavior = "cancel";
    await cmdHandler!({
      cmd: "saveFilePick",
      id: "pick-2",
      filename: "buzz-resonator-20261208-133500-to-133530.mp4",
    });
    expect(execCalls[1]?.args[4]).toBe("/tmp/buzz-save-home/Movies/BuzzClips");
    expect(emitted.at(-1)).toEqual({ type: "saveFilePickResult", id: "pick-2", canceled: true });

    // 4. Reveal in Finder calls `open -R <savedPath>`
    await cmdHandler!({ cmd: "revealFile", id: "rev-1", path: savedPath });
    expect(execCalls[2]).toEqual({ file: "open", args: ["-R", savedPath] });
    expect(emitted.at(-1)).toEqual({ type: "revealFileResult", id: "rev-1", ok: true });

    // 5. Show in Finder / Save MP4 buttons use Buzz native prominent capsule tokens + pre-Finder loading spinner/bar
    const { mountStyles } = await import("./styles");
    const unmountStyles = mountStyles();
    try {
      const css = document.querySelector('style[data-buzz-vizz="true"]')?.textContent ?? "";
      const saveBtnBlock = css.match(/\.buzz-vizz \.bv-rec-pop-save\s*\{[\s\S]*?\}/)?.[0] ?? "";
      expect(saveBtnBlock).toContain("var(--affordance-prominent");
      expect(saveBtnBlock).toContain("var(--text-on-prominent");
      expect(saveBtnBlock).toContain("var(--radius-capsule");
      expect(css).toContain(".buzz-vizz .bv-rec-spinner");
      expect(css).toContain(".buzz-vizz .bv-rec-progress.is-indeterminate");
    } finally {
      unmountStyles();
    }
  });

  it("Batch 1: O(1) channel Map cache invalidates on list updates and createBotClassifier hoists snapshot()", () => {
    const snapshotMock = vi.fn(() => {
      const m = new Map<string, { bot?: boolean; isAgent?: boolean; ownerPubkey?: string }>();
      m.set("bot1", { bot: true });
      m.set("agent2", { isAgent: true });
      m.set("owned3", { ownerPubkey: "a".repeat(64) });
      m.set("human4", {});
      return m;
    });
    const ownerMock = vi.fn((pk: string) => (pk === "ownerfn5" ? "b".repeat(64) : undefined));

    let listVersion = 1;
    let channelList = [
      { id: "ch-1", name: "general", visibility: "public" as const, members: ["a", "b"] },
      { id: "ch-2", name: "design", visibility: "private" as const, members: ["a"] },
    ];
    const listSubscribers = new Set<() => void>();
    const listMock = vi.fn(() => ({ status: "ready", channels: channelList, version: listVersion }));

    const relay = {
      snapshot: () => ({
        status: "ready",
        viewer: "a".repeat(64),
        origin: "https://buzz.example.com",
        session: {
          viewer: "a".repeat(64),
          profiles: { snapshot: snapshotMock, owner: ownerMock, ensure: vi.fn(), subscribe: () => () => {} },
          channels: {
            get: () => undefined,
            list: listMock,
            subscribeList: (cb: () => void) => {
              listSubscribers.add(cb);
              return () => {
                listSubscribers.delete(cb);
              };
            },
          },
          subscribeLive: () => () => {},
        },
      }),
      subscribe: () => () => {},
    };

    const stop = startRelayBridge(relay as never);
    try {
      // Channel lookup resolves via O(1) Map cache and invalidates cleanly when subscribeList notifies
      expect(getChannelName("ch-1")).toBe("general");
      expect(getChannelMeta("ch-2")).toMatchObject({ id: "ch-2", name: "design", visibility: "private", memberCount: 1 });
      expect(getChannelName("ch-missing")).toBeUndefined();

      // Mutate in-place and notify via subscribeList -> cache must rebuild immediately
      channelList = [
        { id: "ch-1", name: "general-renamed", visibility: "public" as const, members: ["a", "b", "c"] },
        { id: "ch-3", name: "new-room", visibility: "public" as const, members: ["a"] },
      ];
      listVersion++;
      listSubscribers.forEach((cb) => cb());

      expect(getChannelName("ch-1")).toBe("general-renamed");
      expect(getChannelName("ch-2")).toBeUndefined();
      expect(getChannelName("ch-3")).toBe("new-room");

      // createBotClassifier snapshots profiles once and memoizes repeated pubkey queries
      snapshotMock.mockClear();
      ownerMock.mockClear();
      const isBot = createBotClassifier();
      for (let i = 0; i < 20; i++) {
        expect(isBot("bot1")).toBe(true);
        expect(isBot("agent2")).toBe(true);
        expect(isBot("owned3")).toBe(true);
        expect(isBot("ownerfn5")).toBe(true);
        expect(isBot("human4")).toBe(false);
        expect(isBot("unknown6")).toBe(false);
      }
      expect(snapshotMock).toHaveBeenCalledTimes(1);
      expect(ownerMock).toHaveBeenCalledTimes(6);
    } finally {
      stop();
    }
  });

  it("Batch 1: emitLiveEvents deduplicates in O(1) while passing kind 20001 through, and art-counters demand-gates backfillAgents", async () => {
    resetLiveDedup();
    resetArtCounters();

    const received: string[] = [];
    const offLive = subscribeLive((batch) => {
      for (const e of batch) received.push(`${e.kind}:${e.id}`);
    });
    const ev = (id: string, kind = 9): NostrEvent => ({
      id,
      pubkey: "a".repeat(64),
      created_at: Math.floor(Date.now() / 1000),
      kind,
      tags: [],
      content: "",
    });
    emitLiveEvents([ev("dup-1"), ev("dup-1"), ev("pres-1", 20001), ev("pres-1", 20001)]);
    expect(received).toEqual(["9:dup-1", "20001:pres-1", "20001:pres-1"]);
    offLive();

    // Demand-gated backfillAgents: starting counters without Presence subscribers fires zero reads,
    // and attaching multiple subscribers fires exactly ONE single-flight backfill.
    const snapshotRead = vi.fn().mockResolvedValue([]);
    const relay = {
      snapshot: () => ({
        status: "ready",
        viewer: "a".repeat(64),
        origin: "https://buzz.example.com",
        session: {
          viewer: "a".repeat(64),
          profiles: { snapshot: () => new Map(), ensure: vi.fn(), subscribe: () => () => {} },
          channels: { list: () => ({ status: "ready", channels: [] }), subscribeList: () => () => {} },
          snapshotRead,
          subscribeLive: () => () => {},
        },
      }),
      subscribe: () => () => {},
    };

    const unbind = configureRelayBridge(relay as never);
    const stopCounters = startArtCounters();
    try {
      await Promise.resolve();
      expect(snapshotRead).not.toHaveBeenCalled();

      const offP1 = subscribePresence(() => {});
      const offP2 = subscribePresence(() => {});
      await waitFor(() => {
        expect(snapshotRead).toHaveBeenCalledTimes(1);
      });
      offP1();
      offP2();
    } finally {
      stopCounters();
      unbind();
      resetArtCounters();
    }
  });

  it("WKWebView perf: isolates .bv-shell with contain: layout paint, removes backdrop-filter blur, gates gallery thumbnail animations to hover/focus, and skips idle Typing getImageData readbacks", async () => {
    const { mountStyles } = await import("./styles");
    const { TypingScene } = await import("./art-typing-scene");
    const { observeElementVisibility } = await import("./visibility");

    // 1. Layout & paint containment + zero backdrop-filter blur on live layers
    const unmountStyles = mountStyles();
    const cssText = Array.from(document.head.querySelectorAll("style"))
      .map((s) => s.textContent ?? "")
      .join("\n");
    unmountStyles();
    expect(cssText).toMatch(/\.buzz-vizz\.bv-shell\s*\{[^}]*contain:\s*layout paint;/);
    expect(cssText).not.toMatch(/backdrop-filter:\s*blur\(/);

    // 2. Gallery thumbnail animations scoped to hover/focus-visible (zero CPU rasterization at rest)
    expect(cssText).toContain(".buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pulse");
    expect(cssText).toContain(".buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-trace-flow");
    expect(cssText).toContain(".buzz-vizz .bv-gal-tile:is(:hover, :focus-visible) .bv-gal-pul-a");
    expect(cssText).not.toMatch(/\n\.buzz-vizz \.bv-gal-pulse\s*\{/);

    // 3. TypingScene skips getImageData/putImageData when idle after its first clean paint
    const origCreate = document.createElement.bind(document);
    const getImageDataSpy = vi.fn((_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h,
    }));
    const putImageDataSpy = vi.fn();
    const fakeCanvas = origCreate("canvas");
    const origGetCtx = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (function () {
      return {
        setTransform: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        beginPath: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        drawImage: vi.fn(),
        createRadialGradient: () => ({ addColorStop: vi.fn() }),
        getImageData: getImageDataSpy,
        putImageData: putImageDataSpy,
        imageSmoothingEnabled: false,
        fillStyle: "",
        strokeStyle: "",
        lineWidth: 1,
      };
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    try {
      const scene = new TypingScene(fakeCanvas);
      scene.resize(300, 200, 1);
      scene.frame(1000); // First clean paint
      expect(getImageDataSpy).toHaveBeenCalledTimes(1);
      expect(putImageDataSpy).toHaveBeenCalledTimes(1);
      // Subsequent idle frames with 0 typers must skip GPU->CPU readback completely
      scene.frame(1016);
      scene.frame(1032);
      scene.frame(1048);
      expect(getImageDataSpy).toHaveBeenCalledTimes(1);
      expect(putImageDataSpy).toHaveBeenCalledTimes(1);
      // Scheduling a keystroke wakes painting back up
      scene.schedule({ channel: "c1", pubkey: "a".repeat(64), agent: false }, 1050, 0);
      scene.frame(1064);
      expect(getImageDataSpy).toHaveBeenCalledTimes(2);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetCtx;
    }

    // 4. observeElementVisibility detects keepMounted hidden panels via IntersectionObserver
    const origIO = globalThis.IntersectionObserver;
    const ioCbs: IntersectionObserverCallback[] = [];
    globalThis.IntersectionObserver = class {
      constructor(cb: IntersectionObserverCallback) {
        ioCbs.push(cb);
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof IntersectionObserver;
    try {
      const el = document.createElement("div");
      const states: boolean[] = [];
      const stop = observeElementVisibility(el, (v) => states.push(v));
      expect(ioCbs.length).toBe(1);
      ioCbs[0](
        [{ isIntersecting: false, boundingClientRect: { width: 0, height: 0 } } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
      ioCbs[0](
        [{ isIntersecting: true, boundingClientRect: { width: 800, height: 600 } } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
      expect(states).toEqual([false, true]);
      stop();
    } finally {
      if (origIO === undefined) delete (globalThis as unknown as { IntersectionObserver?: unknown }).IntersectionObserver;
      else globalThis.IntersectionObserver = origIO;
    }
  });

  it("appends (dev) to registered sidebar, panel, message action, and Gallery Home titles when running under a dev plugin ID", () => {
    expect(isDevPluginId("xyz.block.buzz-vizz")).toBe(false);
    expect(isDevPluginId("xyz.block.device")).toBe(false);
    expect(isDevPluginId("xyz.block.buzz-vizz.dev")).toBe(true);
    expect(isDevPluginId("xyz.block.buzz-vizz-dev")).toBe(true);
    expect(isDevPluginId("xyz.block.buzz-vizz.galaxy-dev")).toBe(true);
    expect(formatPluginTitle("xyz.block.buzz-vizz")).toBe("Buzz Vizz");
    expect(formatPluginTitle("xyz.block.buzz-vizz.dev")).toBe("Buzz Vizz (dev)");

    const pages: Array<{ id: string; title: string; component: React.ComponentType }> = [];
    const panels: Array<{ id: string; title: string; component: React.ComponentType }> = [];
    const actions: Array<{ id: string; title: string }> = [];
    const cleanups: Array<() => void> = [];

    const ctx = {
      react: React,
      pluginOwner: { id: "xyz.block.buzz-vizz.dev", revision: "rev-dev" },
      effect: (fn: () => void | (() => void)) => {
        const stop = fn();
        if (typeof stop === "function") cleanups.push(stop);
      },
      pages: {
        register: (p: { id: string; title: string; component: React.ComponentType }) => pages.push(p),
        snapshot: () => pages.map((p) => ({ ...p, pluginId: "xyz.block.buzz-vizz.dev", key: p.id, revision: "rev-dev" })),
      },
      panels: {
        register: (p: { id: string; title: string; component: React.ComponentType }) => panels.push(p),
        requestOpen: () => true,
      },
      conversation: {
        registerMessageAction: (a: { id: string; title: string }) => actions.push(a),
      },
      relay: { snapshot: () => null, subscribe: () => () => {} },
      host: {},
      navigation: { snapshot: () => ({ entry: { target: { version: 1, kind: "home" } } }), subscribe: () => () => {} },
    };

    apply(ctx as unknown as Parameters<typeof apply>[0]);
    try {
      expect(pages[0]?.title).toBe("Buzz Vizz (dev)");
      expect(panels[0]?.title).toBe("Buzz Vizz (dev)");
      expect(actions[0]?.title).toBe("Trace in Buzz Vizz (dev)");

      const PanelComp = panels[0].component;
      render(<PanelComp />);
      expect(screen.getByRole("heading", { name: "Buzz Vizz (dev)" })).toBeTruthy();
    } finally {
      for (const stop of cleanups) stop();
    }
  });

  it("Active-panel WKWebView perf: eliminates Presence ctx.filter blurs, uses compositor-only VU scaleY, removes live drop-shadows, and caps active Typing dither to 30fps", async () => {
    const { mountStyles } = await import("./styles");
    const { TypingScene } = await import("./art-typing-scene");
    const presenceSceneSource = (await import("./art-presence-scene.ts?raw")).default;

    // 1. PresenceScene must not run ctx.filter blur passes or downscaled offscreen blur layers
    expect(presenceSceneSource).not.toMatch(/\.filter\s*=\s*`?["']?blur\(/);
    expect(presenceSceneSource).not.toContain("blurLayers");
    expect(presenceSceneSource).not.toContain("compositeBlur");

    // 2. Resonator VU meter bars animate compositor-only transform (not height layout) & no live drop-shadow
    const unmountStyles = mountStyles();
    const cssText = Array.from(document.head.querySelectorAll("style"))
      .map((s) => s.textContent ?? "")
      .join("\n");
    unmountStyles();
    expect(cssText).toMatch(/\.bv-res-eq-fill\s*\{[^}]*transition:\s*transform\s+130ms/);
    expect(cssText).not.toMatch(/\.bv-res-eq-fill\s*\{[^}]*transition:\s*height/);
    expect(cssText).not.toMatch(/\.bv-res-brand\s*\{[^}]*drop-shadow\(/);

    // 3. TypingScene caps continuous active Bayer dither repaints to ~30fps (>= 32ms)
    const getImageDataSpy = vi.fn((_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h,
    }));
    const putImageDataSpy = vi.fn();
    const fakeCanvas = document.createElement("canvas");
    const origGetCtx = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(function () {
      return {
        setTransform: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        drawImage: vi.fn(),
        beginPath: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        createRadialGradient: () => ({ addColorStop: vi.fn() }),
        getImageData: getImageDataSpy,
        putImageData: putImageDataSpy,
        imageSmoothingEnabled: false,
        fillStyle: "",
        strokeStyle: "",
        lineWidth: 1,
      };
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    try {
      const scene = new TypingScene(fakeCanvas);
      scene.resize(300, 200, 1);
      scene.frame(1000); // Initial clean paint (count = 1)
      scene.schedule({ channel: "c1", pubkey: "b".repeat(64), agent: false }, 1005, 0);
      scene.frame(1016); // < 32ms since last paint -> skipped
      expect(getImageDataSpy).toHaveBeenCalledTimes(1);
      scene.frame(1035); // >= 32ms since last paint -> paints (count = 2)
      expect(getImageDataSpy).toHaveBeenCalledTimes(2);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetCtx;
    }
  });

  it("Batch 2: binary IndexedDB caches round-trip dayHistory Uint16Arrays and neighborhoods layouts with TTL & clear", async () => {
    const {
      buildDayCacheKey,
      clearDayHistoryDb,
      loadDayHistoryFromDb,
      resetDayHistoryDbHandle,
      saveDayHistoryDeltaToDb,
    } = await import("./day-history-cache");
    const {
      clearNeighborhoodsDb,
      loadNeighborhoodsFromDb,
      NEIGHBORHOOD_CACHE_TTL_MS,
      resetNeighborhoodsDbHandle,
      saveNeighborhoodsToDb,
    } = await import("./neighborhoods-cache");

    // Minimal in-memory IndexedDB stub supporting object stores, put/get/getAll/clear, and byScope index
    const dbs = new Map<string, Map<string, Map<string, unknown>>>();
    const makeReq = <T,>(run: () => T) => {
      const req: { result?: T; onsuccess?: () => void; onerror?: () => void } = {};
      queueMicrotask(() => {
        req.result = run();
        req.onsuccess?.();
      });
      return req;
    };
    const fakeIdb = {
      open(name: string) {
        const req: {
          result?: unknown;
          onupgradeneeded?: () => void;
          onsuccess?: () => void;
          onerror?: () => void;
        } = {};
        let stores = dbs.get(name);
        const isNew = !stores;
        if (!stores) {
          stores = new Map();
          dbs.set(name, stores);
        }
        const db = {
          objectStoreNames: { contains: (s: string) => stores!.has(s) },
          createObjectStore(s: string) {
            stores!.set(s, new Map());
            return { createIndex: () => ({}) };
          },
          transaction(names: string | string[]) {
            const list = Array.isArray(names) ? names : [names];
            const tx: {
              objectStore: (s: string) => unknown;
              oncomplete?: () => void;
              onerror?: () => void;
              onabort?: () => void;
            } = {
              objectStore(s: string) {
                if (!list.includes(s)) throw new Error(`Unknown store ${s}`);
                const map = stores!.get(s)!;
                return {
                  put(val: Record<string, unknown>) {
                    const key = String(val.cacheKey ?? val.scopeKey);
                    map.set(key, val);
                  },
                  get(key: string) {
                    return makeReq(() => map.get(key));
                  },
                  clear() {
                    map.clear();
                  },
                  index() {
                    return {
                      getAll(scopeKey: string) {
                        return makeReq(() =>
                          [...map.values()].filter((v) => (v as { scopeKey?: string }).scopeKey === scopeKey),
                        );
                      },
                    };
                  },
                };
              },
            };
            setTimeout(() => tx.oncomplete?.(), 0);
            return tx;
          },
        };
        queueMicrotask(() => {
          req.result = db;
          if (isNew) req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      },
    };

    const origIdb = globalThis.indexedDB;
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = fakeIdb;
    resetDayHistoryDbHandle();
    resetNeighborhoodsDbHandle();
    try {
      const scope = "wss://relay.example::" + "a".repeat(64);
      const h5 = new Uint16Array(288);
      const a5 = new Uint16Array(288);
      h5[12] = 7;
      a5[12] = 3;

      const ok = await saveDayHistoryDeltaToDb(scope, 1700000000, [
        {
          cacheKey: buildDayCacheKey(scope, 1700086400),
          scopeKey: scope,
          start: 1700086400,
          human5m: h5,
          agent5m: a5,
          humans: [101],
          agents: [202],
        },
      ]);
      expect(ok).toBe(true);

      const loadedDays = await loadDayHistoryFromDb(scope);
      expect(loadedDays?.first).toBe(1700000000);
      expect(loadedDays?.days.length).toBe(1);
      expect(loadedDays?.days[0].human5m).toBeInstanceOf(Uint16Array);
      expect(loadedDays?.days[0].human5m[12]).toBe(7);
      expect(loadedDays?.days[0].agent5m[12]).toBe(3);

      await clearDayHistoryDb();
      const afterClearDays = await loadDayHistoryFromDb(scope);
      expect(afterClearDays?.days.length).toBe(0);

      const nowMs = 1_750_000_000_000;
      const savedNb = await saveNeighborhoodsToDb({
        scopeKey: scope,
        savedAtMs: nowMs,
        channels: 42,
        x: Float64Array.from([0.1, -0.2]),
        y: Float64Array.from([0.3, -0.4]),
        r: Float64Array.from([0.25, 0.2]),
        size: Float64Array.from([120, 40]),
        loose: 1,
        label: [1, 0],
        related: [[], []],
        groupChannels: [12, 0],
        spots: [["p".repeat(64), 0.12, 0.28, 0]],
      });
      expect(savedNb).toBe(true);

      const freshNb = await loadNeighborhoodsFromDb(scope, nowMs + 60_000);
      expect(freshNb?.channels).toBe(42);
      expect(freshNb?.spots).toEqual([["p".repeat(64), 0.12, 0.28, 0]]);

      // Past 12h TTL returns null
      const staleNb = await loadNeighborhoodsFromDb(scope, nowMs + NEIGHBORHOOD_CACHE_TTL_MS + 1);
      expect(staleNb).toBeNull();

      await clearNeighborhoodsDb();
      expect(await loadNeighborhoodsFromDb(scope, nowMs + 60_000)).toBeNull();
    } finally {
      resetDayHistoryDbHandle();
      resetNeighborhoodsDbHandle();
      if (origIdb === undefined) delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
      else (globalThis as unknown as { indexedDB: unknown }).indexedDB = origIdb;
    }
  });

  it("Batch 3: shared TodayStore deduplicates Today backfills across views, folds live events incrementally, and resets cleanly", async () => {
    const { getTodayStore } = await import("./observer");
    const nowSec = Math.floor(Date.now() / 1000);
    const liveListeners = new Set<(batch: readonly NostrEvent[]) => void>();
    const queryEventsPaged = vi.fn(async (filter: { since?: number; until?: number }) => {
      const evs: NostrEvent[] = [
        {
          id: "today-msg-1",
          kind: 9,
          pubkey: "1".repeat(64),
          created_at: nowSec - 120,
          content: "hello",
          tags: [["h", "ch-1"]],
        },
        {
          id: "today-reply-1",
          kind: 1111,
          pubkey: "2".repeat(64),
          created_at: nowSec - 60,
          content: "reply",
          tags: [["h", "ch-1"], ["auth", "agent-1"]],
        },
      ];
      return evs.filter(
        (e) =>
          (filter.since === undefined || e.created_at >= filter.since) &&
          (filter.until === undefined || e.created_at <= filter.until),
      );
    });

    const mockObserver = {
      getState: () => ({
        active: true,
        relay: { status: "live" as const, pubkey: "1".repeat(64) },
        firehose: { status: "live" as const, available: true, channels: 10, pubkey: "1".repeat(64), error: null, paired: true, firstEventAt: Date.now(), readyAt: Date.now() },
        relayUrl: "wss://relay.example.org",
      }),
      subscribeState: () => () => {},
      start: vi.fn(),
      pause: vi.fn(),
      pairDirectStream: vi.fn().mockResolvedValue(undefined),
      unpairDirectStream: vi.fn().mockResolvedValue(undefined),
      clearAllCaches: vi.fn().mockResolvedValue(undefined),
      subscribeLive: (cb: (batch: readonly NostrEvent[]) => void) => {
        liveListeners.add(cb);
        return () => void liveListeners.delete(cb);
      },
      queryEvents: vi.fn().mockResolvedValue([]),
      queryEventsPaged,
      pollPresenceForAuthors: vi.fn().mockResolvedValue(0),
      getProfileSummary: (pk: string) => ({ pubkey: pk, name: pk, isAgent: false }),
      ensureProfiles: vi.fn(),
      subscribeProfiles: () => () => {},
      listChannels: () => [],
      getChannelName: () => "general",
      getChannelMeta: () => undefined,
      subscribeChannels: () => () => {},
      getTypingSnapshot: () => [],
      subscribeTyping: () => () => {},
      canNavigate: () => true,
      navigateToConversation: vi.fn(),
    } as unknown as import("./observer").RelayObserver;

    const storeA = getTodayStore(mockObserver);
    const storeB = getTodayStore(mockObserver);
    expect(storeA).toBe(storeB);

    // Concurrent ensure() calls share a single backfill
    await Promise.all([storeA.ensure(), storeB.ensure()]);
    const callsAfterFirstLoad = queryEventsPaged.mock.calls.length;
    expect(callsAfterFirstLoad).toBeGreaterThan(0);

    const snap1 = storeA.getSnapshot();
    expect(snap1.status).toBe("ready");
    expect(snap1.events.size).toBe(2); // kind 9 + kind 1111
    expect(snap1.dayRow.total).toBe(1); // kind 9 only for Pulse DayRow

    // Switching views (second ensure within 30s) performs ZERO additional queries
    await storeB.ensure();
    expect(queryEventsPaged.mock.calls.length).toBe(callsAfterFirstLoad);

    // Live tail folds new kind 9 events incrementally and deduplicates repeats
    const prevLiveSeq = snap1.liveSeq;
    for (const cb of liveListeners) {
      cb([
        {
          id: "today-msg-1", // duplicate -> ignored
          kind: 9,
          pubkey: "1".repeat(64),
          created_at: nowSec - 120,
          content: "hello",
          tags: [["h", "ch-1"]],
        },
        {
          id: "today-live-2",
          kind: 9,
          pubkey: "3".repeat(64),
          created_at: nowSec,
          content: "live",
          tags: [["h", "ch-1"], ["auth", "agent-owner"]],
        },
      ]);
    }
    const snap2 = storeA.getSnapshot();
    expect(snap2.events.size).toBe(3);
    expect(snap2.dayRow.total).toBe(2);
    expect(snap2.liveSeq).toBe(prevLiveSeq + 1);

    // abort() keeps collected data; reset() wipes everything
    storeA.abort();
    expect(storeA.getSnapshot().events.size).toBe(3);
    storeA.reset();
    expect(storeA.getSnapshot().events.size).toBe(0);
    expect(storeA.getSnapshot().status).toBe("idle");
  });

  it("Batch 4: firehose-worker dedupes live kinds, persists kind:39000 metadata, streams projected queryPage, and aggregates days in Node", async () => {
    // 1. LIVE_CHANNEL_KINDS and LIVE_GLOBAL_KINDS are strictly disjoint with full kind coverage
    const parseConstArray = (name: string): number[] => {
      const m = workerSource.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
      expect(m, `missing ${name}`).toBeTruthy();
      const bodyNoComments = m![1].replace(/\/\/.*$/gm, "");
      return (bodyNoComments.match(/\b\d+\b/g) ?? []).map((n: string) => Number.parseInt(n, 10));
    };
    const chKinds = new Set(parseConstArray("LIVE_CHANNEL_KINDS"));
    const globalKinds = new Set(parseConstArray("LIVE_GLOBAL_KINDS"));
    const overlap = [...chKinds].filter((k) => globalKinds.has(k));
    expect(overlap).toEqual([]);
    const union = new Set([...chKinds, ...globalKinds]);
    for (const k of [5, 7, 9, 1111, 20001, 20002, 39000, 39002, 43001, 46001, 46020, 48100]) {
      expect(union.has(k), `missing kind ${k}`).toBe(true);
    }

    // 2. Execute firehose-worker.cjs in-memory to verify channelDirectory, projection+stream, and aggregateDays
    const files = new Map<string, string>();
    const instanceDir = "/tmp/buzz-vizz-b4-home/.buzz-foundation/credential-providers";
    const channelsCachePath = "/tmp/buzz-vizz-b4-home/.buzz-vizz/channels-cache.json";
    files.set(
      `${instanceDir}/inst-live.json`,
      JSON.stringify({ url: "http://127.0.0.1:41244", instance: "inst-live" }),
    );
    const fakeFs = {
      existsSync: (p: string) => p === instanceDir || files.has(p),
      readFileSync: (p: string) => {
        const val = files.get(p);
        if (val === undefined) throw new Error("ENOENT");
        return val;
      },
      writeFileSync: (p: string, data: string) => {
        files.set(p, String(data));
      },
      mkdirSync: () => {},
      rmSync: (p: string) => {
        files.delete(p);
      },
      readdirSync: (p: string) => (p === instanceDir ? ["inst-live.json"] : []),
    };
    const fakePath = {
      join: (...parts: string[]) => parts.join("/").replace(/\/+/g, "/"),
      dirname: (p: string) => p.split("/").slice(0, -1).join("/") || "/",
    };
    const fakeOs = {
      homedir: () => "/tmp/buzz-vizz-b4-home",
      platform: () => "darwin",
    };
    const fakeRequire = (mod: string) => {
      if (mod === "node:fs" || mod === "fs") return fakeFs;
      if (mod === "node:path" || mod === "path") return fakePath;
      if (mod === "node:os" || mod === "os") return fakeOs;
      throw new Error(`Unexpected require(${mod})`);
    };

    const emitted: Array<Record<string, unknown>> = [];
    let cmdHandler: ((msg: Record<string, unknown>) => Promise<void> | void) | undefined;

    const day1Start = 1_700_000_000;
    const day1End = day1Start + 86_400;
    const day2Start = day1End;
    const day2End = day2Start + 86_400;
    const botPk = "a".repeat(64);
    const humanPk = "b".repeat(64);

    class FakeWebSocket {
      static OPEN = 1;
      readyState = 1;
      listeners = new Map<string, Array<(ev: unknown) => void>>();
      constructor() {
        queueMicrotask(() => {
          this.dispatch("open", {});
          this.dispatch("message", { data: JSON.stringify(["AUTH", "ch-b4"]) });
        });
      }
      addEventListener(type: string, fn: (ev: unknown) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      dispatch(type: string, ev: unknown) {
        for (const fn of this.listeners.get(type) ?? []) fn(ev);
      }
      send(raw: string) {
        const frame = JSON.parse(raw) as unknown[];
        if (frame[0] === "AUTH") {
          const ev = frame[1] as { id: string };
          queueMicrotask(() => {
            this.dispatch("message", { data: JSON.stringify(["OK", ev.id, true, ""]) });
          });
          return;
        }
        if (frame[0] === "REQ") {
          const subId = String(frame[1]);
          const flt = (frame[2] ?? {}) as { kinds?: number[] };
          queueMicrotask(() => {
            if (flt.kinds?.includes(39000)) {
              this.dispatch("message", {
                data: JSON.stringify([
                  "EVENT",
                  subId,
                  {
                    id: "dir-1",
                    kind: 39000,
                    pubkey: "c".repeat(64),
                    created_at: day2Start,
                    content: "",
                    tags: [
                      ["d", "ch-alpha"],
                      ["name", "Alpha Room"],
                      ["public"],
                      ["channel_type", "stream"],
                    ],
                  },
                ]),
              });
              this.dispatch("message", { data: JSON.stringify(["EOSE", subId]) });
            } else if (flt.kinds?.includes(39002)) {
              this.dispatch("message", {
                data: JSON.stringify([
                  "EVENT",
                  subId,
                  {
                    id: "mem-1",
                    kind: 39002,
                    pubkey: "c".repeat(64),
                    created_at: day2Start,
                    content: "huge-unused-payload",
                    sig: "f".repeat(128),
                    tags: [
                      ["d", "ch-alpha"],
                      ["p", humanPk],
                      ["p", botPk],
                      ["noise", "drop-me"],
                    ],
                  },
                ]),
              });
              this.dispatch("message", { data: JSON.stringify(["EOSE", subId]) });
            } else if (flt.kinds?.includes(9) && subId.startsWith("agg-")) {
              // Day 2 has 1 human + 1 bot (via botPubkeys) + 1 auth-tagged agent; Day 1 is empty
              this.dispatch("message", {
                data: JSON.stringify([
                  "EVENT",
                  subId,
                  {
                    id: "m-1",
                    kind: 9,
                    pubkey: humanPk,
                    created_at: day2Start + 120,
                    content: "human hi",
                    tags: [["h", "ch-alpha"]],
                  },
                ]),
              });
              this.dispatch("message", {
                data: JSON.stringify([
                  "EVENT",
                  subId,
                  {
                    id: "m-2",
                    kind: 9,
                    pubkey: botPk,
                    created_at: day2Start + 420,
                    content: "bot hi",
                    tags: [["h", "ch-alpha"]],
                  },
                ]),
              });
              this.dispatch("message", {
                data: JSON.stringify([
                  "EVENT",
                  subId,
                  {
                    id: "m-3",
                    kind: 9,
                    pubkey: "d".repeat(64),
                    created_at: day2Start + 450,
                    content: "auth agent hi",
                    tags: [["h", "ch-alpha"], ["auth", humanPk]],
                  },
                ]),
              });
              this.dispatch("message", { data: JSON.stringify(["EOSE", subId]) });
            }
          });
        }
      }
      close() {
        this.readyState = 3;
      }
    }

    const fakeFetch = async (_url: string, init?: { body?: string }) => {
      const req = JSON.parse(String(init?.body ?? "{}")) as { id?: string; method?: string; params?: unknown[] };
      let result: unknown = "";
      if (req.method === "pair") {
        result = JSON.stringify({ token: "tok-b4", pubkey: "e".repeat(64), instance: "inst-live" });
      } else if (req.method === "get_public_key") {
        result = "e".repeat(64);
      } else if (req.method === "federated_identity") {
        result = "jwt-b4";
      } else if (req.method === "auth_tag") {
        result = "";
      } else if (req.method === "sign_event") {
        const ev = JSON.parse(String((req.params ?? [])[0] ?? "{}")) as Record<string, unknown>;
        result = JSON.stringify({ ...ev, id: "auth-b4", pubkey: "e".repeat(64), sig: "0".repeat(128) });
      }
      return { ok: true, status: 200, json: async () => ({ id: req.id, result }) };
    };

    try {
      const fn = new Function(
        "require",
        "process",
        "console",
        "Buffer",
        "WebSocket",
        "fetch",
        "AbortSignal",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "onCommand",
        "emit",
        workerSource,
      );
      fn(
        fakeRequire,
        { env: {}, stderr: { write: () => true } },
        console,
        { byteLength: (s: string) => new TextEncoder().encode(s).byteLength },
        FakeWebSocket,
        fakeFetch,
        AbortSignal,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        (cb: (msg: Record<string, unknown>) => Promise<void> | void) => {
          cmdHandler = cb;
        },
        (msg: Record<string, unknown>) => emitted.push(msg),
      );
      const send = (msg: Record<string, unknown>) => Promise.resolve(cmdHandler?.(msg));

      // Pair -> loads kind:39000 directory, emits channelDirectory, persists meta to channels-cache.json
      await send({ cmd: "pair", relay: "wss://relay-b4.example.org" });
      await waitFor(() =>
        expect(emitted.some((m) => m.type === "channelDirectory")).toBe(true),
      );
      const dirMsg = emitted.find((m) => m.type === "channelDirectory") as {
        channels: Array<{ id: string; name?: string; visibility?: string; channelType?: string }>;
      };
      expect(dirMsg.channels).toEqual([
        { id: "ch-alpha", name: "Alpha Room", visibility: "public", channelType: "stream" },
      ]);
      const cachedJson = JSON.parse(files.get(channelsCachePath) ?? "{}") as {
        byScope?: Record<string, { meta?: Array<{ id: string; name?: string }> }>;
      };
      expect(cachedJson.byScope?.["wss://relay-b4.example.org::" + "e".repeat(64)]?.meta?.[0]).toMatchObject({
        id: "ch-alpha",
        name: "Alpha Room",
      });

      // Streamed projected query (kind 39002): emits queryPage + queryDone, strips content/sig/non-matching tags
      await send({
        cmd: "query",
        id: "q-proj-1",
        stream: true,
        filter: { kinds: [39002], limit: 100 },
        max: 5000,
        projection: { stripContent: true, stripSig: true, keepTags: ["d", "p"] },
      });
      const pageMsg = emitted.find((m) => m.type === "queryPage" && m.id === "q-proj-1") as {
        events: Array<{ content: string; sig?: string; tags: string[][] }>;
      };
      expect(pageMsg).toBeDefined();
      expect(pageMsg.events).toHaveLength(1);
      expect(pageMsg.events[0].content).toBe("");
      expect(pageMsg.events[0].sig).toBeUndefined();
      expect(pageMsg.events[0].tags).toEqual([
        ["d", "ch-alpha"],
        ["p", humanPk],
        ["p", botPk],
      ]);
      expect(emitted.some((m) => m.type === "queryDone" && m.id === "q-proj-1")).toBe(true);

      // Worker-side aggregateDays: classifies human vs botPubkeys vs auth-tag in Node and compresses empty day
      await send({ cmd: "setBotPubkeys", pubkeys: [botPk] });
      await send({
        cmd: "aggregateDays",
        id: "agg-1",
        salt: "test-salt",
        days: [
          { start: day2Start, end: day2End },
          { start: day1Start, end: day1End },
        ],
      });
      const aggPage = emitted.find((m) => m.type === "aggregatePage" && m.id === "agg-1") as {
        eventsFetched: number;
        days: Array<{
          start: number;
          total: number;
          empty?: boolean;
          human5m?: number[];
          agent5m?: number[];
          humans?: number[];
          agents?: number[];
          completed: boolean;
        }>;
      };
      expect(aggPage).toBeDefined();
      expect(aggPage.eventsFetched).toBe(3);
      const d2 = aggPage.days.find((d) => d.start === day2Start)!;
      const d1 = aggPage.days.find((d) => d.start === day1Start)!;
      expect(d2.completed).toBe(true);
      expect(d2.total).toBe(3);
      expect(d2.human5m?.[0]).toBe(1); // +120s -> slot 0
      expect(d2.agent5m?.[1]).toBe(2); // +420s & +450s -> slot 1 (botPk + auth tag)
      expect(d2.humans).toHaveLength(1);
      expect(d2.agents).toHaveLength(2);
      expect(d1).toMatchObject({ start: day1Start, total: 0, empty: true, completed: true });
      expect(emitted.some((m) => m.type === "aggregateDone" && m.id === "agg-1")).toBe(true);
    } finally {
      if (cmdHandler) await Promise.resolve(cmdHandler({ cmd: "unpair" }));
    }
  });

  it("Panel-drag & Gallery Home polish: avoids getComputedStyle on drag style mutations, removes nested size-container, uses sharp corners and immediate non-jumping hover animations", async () => {
    const { subscribeHostTheme } = await import("./host-theme");
    const { mountStyles } = await import("./styles");

    // 1. CSS invariants: no nested container-type on .bv-gal, sharp corners (border-radius: 0),
    //    strict containment, no vertical jump or blurred shadow on hover, and zero positive delays.
    const unmountStyles = mountStyles();
    const cssText = Array.from(document.head.querySelectorAll('style[data-buzz-vizz="true"]'))
      .map((s) => s.textContent || "")
      .join("\n");
    unmountStyles();

    const bvGalBlock = cssText.match(/\.buzz-vizz \.bv-gal\s*\{[^}]*\}/)?.[0] ?? "";
    expect(bvGalBlock).not.toContain("container-type");
    expect(cssText).not.toContain("@container bv-gallery");
    expect(cssText).toContain("@container bv-shell (max-width: 600px)");

    const dialBlock = cssText.match(/\.buzz-vizz \.bv-gal-dial\s*\{[^}]*\}/)?.[0] ?? "";
    expect(dialBlock).toMatch(/border-radius:\s*0;/);
    expect(dialBlock).toMatch(/contain:\s*strict;/);
    expect(dialBlock).not.toContain("aspect-ratio");

    const dialHoverBlock =
      cssText.match(
        /\.buzz-vizz \.bv-gal-tile:hover \.bv-gal-dial,\s*\.buzz-vizz \.bv-gal-tile:focus-visible \.bv-gal-dial\s*\{[^}]*\}/,
      )?.[0] ?? "";
    expect(dialHoverBlock).toContain("border-color:");
    expect(dialHoverBlock).not.toContain("translateY");
    expect(dialHoverBlock).not.toContain("box-shadow");

    // Verify zero positive animation delays across all gallery thumbnail hover rules (only 0 or negative phase offsets).
    const hoverAnimRules = cssText.match(
      /\.buzz-vizz \.bv-gal-tile:is\(:hover, :focus-visible\)[^{]+\{[^}]*animation:[^;}]+/g,
    );
    expect(hoverAnimRules && hoverAnimRules.length).toBeGreaterThan(10);
    for (const rule of hoverAnimRules ?? []) {
      const animDecl = (rule.match(/animation:\s*([^;]+)/)?.[1] ?? "").trim();
      if (animDecl === "none") continue;
      // All time tokens after the first (duration) must be negative phase offsets, never positive delays.
      const times = animDecl.match(/-?\d*\.?\d+m?s/g) ?? [];
      expect(times.length).toBeGreaterThanOrEqual(1);
      for (const delay of times.slice(1)) {
        expect(delay.startsWith("-")).toBe(true);
      }
    }

    // 2. host-theme.ts: panel-drag inline style mutations on parent/body/root must NOT invoke getComputedStyle.
    const parent = document.createElement("div");
    const child = document.createElement("div");
    parent.appendChild(child);
    document.body.appendChild(parent);

    const changes: boolean[] = [];
    const origTheme = document.documentElement.getAttribute("data-theme");
    document.documentElement.removeAttribute("data-theme");

    const stop = subscribeHostTheme((isLight) => changes.push(isLight), child);
    const getComputedStyleSpy = vi.spyOn(window, "getComputedStyle");

    try {
      // Simulate 10 panel-drag frames mutating width, cursor, user-select, and --panel-width
      for (let i = 0; i < 10; i++) {
        parent.style.width = `${360 + i * 4}px`;
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        document.documentElement.style.setProperty("--panel-width", `${360 + i * 4}px`);
      }
      await new Promise((r) => setTimeout(r, 20));
      expect(getComputedStyleSpy).not.toHaveBeenCalled();
      expect(changes).toEqual([]);

      // Genuine host theme attribute switch still propagates immediately
      document.documentElement.setAttribute("data-theme", "light");
      await waitFor(() => {
        expect(changes).toContain(true);
      });
    } finally {
      stop();
      getComputedStyleSpy.mockRestore();
      parent.remove();
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      document.documentElement.style.removeProperty("--panel-width");
      if (origTheme !== null) document.documentElement.setAttribute("data-theme", origTheme);
      else document.documentElement.removeAttribute("data-theme");
    }
  });

  it("paces Resonator WebGPU frames to 60Hz, enforces in-flight GPU backpressure, toggles COPY_SRC only during capture, and uses shared-memory diffuse + hardware texture sampling", async () => {
    const { ResonatorFieldEngine } = await import("./art-resonator-field-webgpu");
    const { mountStyles } = await import("./styles");

    // 1. CSS containment & GPU layer isolation for Resonator canvas + HUD corners
    const unmountStyles = mountStyles();
    const cssText = Array.from(document.head.querySelectorAll('style[data-buzz-vizz="true"]'))
      .map((s) => s.textContent || "")
      .join("\n");
    unmountStyles();

    for (const sel of [".bv-res-tl", ".bv-res-tr", ".bv-res-bl", ".bv-stage-mute"]) {
      const escaped = sel.replace(".", "\\.");
      const block = cssText.match(new RegExp(`\\.buzz-vizz ${escaped}\\s*\\{[^}]*\\}`))?.[0] ?? "";
      expect(block).toContain("contain: layout style;");
      expect(block).toContain("transform: translateZ(0);");
    }
    const resTlBlock = cssText.match(/\.buzz-vizz \.bv-res-tl\s*\{[^}]*\}/)?.[0] ?? "";
    expect(resTlBlock).toContain("width: min(390px, calc(100% - 140px));");
    const resWaveBlock = cssText.match(/\.buzz-vizz \.bv-res-wave\s*\{[^}]*\}/)?.[0] ?? "";
    expect(resWaveBlock).toContain("contain: strict;");
    expect(resWaveBlock).toContain("transform: translateZ(0);");
    const resTempoBlock = cssText.match(/\.buzz-vizz \.bv-res-tempo\s*\{[^}]*\}/)?.[0] ?? "";
    expect(resTempoBlock).toContain("min-width: 175px;");
    const eqLitFillBlock = cssText.match(/\.buzz-vizz \.bv-res-eq-col\.is-lit \.bv-res-eq-fill\s*\{[^}]*\}/)?.[0] ?? "";
    expect(eqLitFillBlock).not.toContain("box-shadow");
    const rainCanvasBlock = cssText.match(/\.buzz-vizz \.bv-rain-canvas\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rainCanvasBlock).toContain("contain: strict;");

    // 2. Runtime WebGPU engine pacing, backpressure, framebufferOnly toggle, WGSL invariants & compacted uploads
    const shaderSources: string[] = [];
    const configuredUsages: number[] = [];
    const configuredAlphaModes: string[] = [];
    const renderPassClearValues: Array<{ r: number; g: number; b: number; a: number }> = [];
    const createdTextures: Array<{ format?: string; size?: unknown; usage?: number }> = [];
    const workDoneResolvers: Array<() => void> = [];
    let getCurrentTextureCalls = 0;
    let submitCalls = 0;
    const writtenUniforms: Uint32Array[] = [];

    const makePass = () => ({
      setPipeline: vi.fn(),
      setBindGroup: vi.fn(),
      dispatchWorkgroups: vi.fn(),
      draw: vi.fn(),
      end: vi.fn(),
    });
    const fakeDevice = {
      limits: {
        maxStorageBufferBindingSize: 256 * 1024 * 1024,
        maxBufferSize: 256 * 1024 * 1024,
        maxComputeWorkgroupSizeX: 256,
        maxComputeWorkgroupSizeY: 256,
        maxComputeInvocationsPerWorkgroup: 256,
        maxComputeWorkgroupsPerDimension: 65535,
      },
      createShaderModule: vi.fn((desc: { code: string }) => {
        shaderSources.push(desc.code);
        return {};
      }),
      createComputePipeline: vi.fn(() => ({ getBindGroupLayout: vi.fn(() => ({})) })),
      createRenderPipeline: vi.fn(() => ({ getBindGroupLayout: vi.fn(() => ({})) })),
      createBuffer: vi.fn((desc: { size: number; usage: number }) => ({
        size: desc.size,
        usage: desc.usage,
        destroy: vi.fn(),
      })),
      createTexture: vi.fn((desc: { format?: string; size?: unknown; usage?: number }) => {
        createdTextures.push(desc);
        return { createView: vi.fn(() => ({})), destroy: vi.fn() };
      }),
      createSampler: vi.fn(() => ({})),
      createBindGroup: vi.fn(() => ({})),
      createCommandEncoder: vi.fn(() => ({
        clearBuffer: vi.fn(),
        beginComputePass: vi.fn(makePass),
        beginRenderPass: vi.fn(
          (desc?: { colorAttachments?: Array<{ clearValue?: { r: number; g: number; b: number; a: number } }> }) => {
            const cv = desc?.colorAttachments?.[0]?.clearValue;
            if (cv) renderPassClearValues.push(cv);
            return makePass();
          },
        ),
        finish: vi.fn(() => ({})),
      })),
      queue: {
        writeBuffer: vi.fn((buf: { size: number }, _off: number, data: ArrayBufferView) => {
          if (buf.size === 64 && data.byteLength === 64) {
            writtenUniforms.push(new Uint32Array(data.buffer.slice(data.byteOffset, data.byteOffset + 64)));
          }
        }),
        submit: vi.fn(() => {
          submitCalls += 1;
        }),
        onSubmittedWorkDone: vi.fn(
          () =>
            new Promise<void>((resolve) => {
              workDoneResolvers.push(resolve);
            }),
        ),
      },
      destroy: vi.fn(),
    };
    const fakeCtx = {
      configure: vi.fn((cfg: { usage?: number; alphaMode?: string }) => {
        if (typeof cfg.usage === "number") configuredUsages.push(cfg.usage);
        if (typeof cfg.alphaMode === "string") configuredAlphaModes.push(cfg.alphaMode);
      }),
      unconfigure: vi.fn(),
      getCurrentTexture: vi.fn(() => {
        getCurrentTextureCalls += 1;
        return { createView: vi.fn(() => ({})) };
      }),
    };
    const canvas = document.createElement("canvas");
    const origGetContext = canvas.getContext.bind(canvas);
    canvas.getContext = ((kind: string) =>
      kind === "webgpu" ? fakeCtx : origGetContext(kind as "2d")) as typeof canvas.getContext;

    const origGpu = (navigator as unknown as { gpu?: unknown }).gpu;
    Object.defineProperty(navigator, "gpu", {
      configurable: true,
      value: {
        requestAdapter: vi.fn(async () => ({
          isFallbackAdapter: false,
          info: { vendor: "apple", architecture: "metal-3" },
          requestDevice: vi.fn(async () => fakeDevice),
        })),
        getPreferredCanvasFormat: () => "bgra8unorm",
      },
    });

    try {
      const engine = await ResonatorFieldEngine.create(canvas);
      // Verify WGSL shader invariants passed to createShaderModule
      const allWgsl = shaderSources.join("\n");
      expect(shaderSources).toHaveLength(3);
      expect(allWgsl).toContain("var<workgroup> tile: array<vec4<f32>, 324>;");
      expect(allWgsl).toContain("workgroupBarrier();");
      expect(allWgsl).toContain("textureStore(trailTex, vec2<i32>(x, y), val);");
      expect(allWgsl).toContain("textureSample(trailTex, trailSamp, inp.uv)");
      expect(allWgsl).toContain("let invLen = inverseSqrt(max(1e-6, r2));");
      expect(allWgsl).toContain("if (idx < (u32(u.count) >> 2u) && u.activeAgentBridges > 0u && u.bridgePull > 0.001)");
      expect(allWgsl).toContain("if (energy <= 0.0004)");
      expect(allWgsl).toContain("return vec4(0.0, 0.0, 0.0, 0.0);");
      expect(allWgsl).toContain("if (u.lightMix >= 0.999)");
      expect(allWgsl).toContain("let lightPremul = vec4(veinInk * inkAlpha, inkAlpha);");
      expect(allWgsl).not.toContain("paperVig");
      expect(allWgsl).not.toContain("fn evalBezier");

      // Default swapchain usage must omit COPY_SRC (0x01) so CAMetalLayer keeps framebufferOnly = YES,
      // and premultiplied alpha composites the 16:9 canvas seamlessly over both light & dark stage grounds.
      expect(configuredUsages).toEqual([0x10]);
      expect(configuredAlphaModes).toEqual(["premultiplied"]);
      // Hardware-filterable rgba16float trail texture created at exact 16:9 (640x360)
      expect(createdTextures).toContainEqual(
        expect.objectContaining({ format: "rgba16float", size: { width: 640, height: 360 } }),
      );

      // Resize enforces exact 16:9 backing store even inside portrait side panels so recordings never clip
      engine.resize(520, 1100, 2);
      expect(canvas.width).toBe(1024);
      expect(canvas.height).toBe(576);
      engine.resize(320, 480, 1);
      expect(canvas.width).toBe(640);
      expect(canvas.height).toBe(360);
      engine.resize(800, 600, 1);
      expect(canvas.width / canvas.height).toBeCloseTo(16 / 9, 5);

      // Toggling capture callback dynamically enables and disables COPY_SRC (0x11 -> 0x10)
      const frameCb = vi.fn();
      engine.setFrameCallback(frameCb);
      expect(configuredUsages[configuredUsages.length - 1]).toBe(0x11);
      expect(configuredAlphaModes[configuredAlphaModes.length - 1]).toBe("premultiplied");
      engine.setFrameCallback(null);
      expect(configuredUsages[configuredUsages.length - 1]).toBe(0x10);
      expect(configuredAlphaModes[configuredAlphaModes.length - 1]).toBe("premultiplied");

      // Reset submit counters after warmup
      submitCalls = 0;
      getCurrentTextureCalls = 0;

      // Inject a hero signal with a causal bridge to verify compacted GPU active counts
      engine.injectSignal({
        kind: 9,
        lane: "message",
        priority: "hero",
        label: "Message",
        isPrivate: false,
        isAgent: false,
        seedX: 0.35,
        seedY: 0.45,
        dirX: 0,
        dirY: 0,
        dirZ: 1,
        r: 0.9,
        g: 0.95,
        b: 1.0,
        energy: 0.8,
        bridges: [
          {
            fromX: 0.35,
            fromY: 0.45,
            toX: 0.65,
            toY: 0.55,
            kind: "reply",
            strength: 0.9,
            r: 0.4,
            g: 0.8,
            b: 1.0,
          },
        ],
      });

      // Frame 1 at t=1000ms submits (inFlight=1)
      engine.renderFrame(1000);
      expect(submitCalls).toBe(1);
      expect(getCurrentTextureCalls).toBe(1);
      expect(renderPassClearValues[renderPassClearValues.length - 1]).toEqual({ r: 0, g: 0, b: 0, a: 0 });
      const latestUni = writtenUniforms[writtenUniforms.length - 1];
      expect(latestUni[8]).toBeGreaterThanOrEqual(1); // activeAttractors
      expect(latestUni[9]).toBeGreaterThanOrEqual(1); // activePulses
      expect(latestUni[11]).toBeGreaterThanOrEqual(1); // activeAgentBridges
      expect(latestUni[12]).toBeGreaterThanOrEqual(1); // activeVisualBridges

      // 120Hz ProMotion half-beat (+8ms) must be skipped by MIN_FRAME_INTERVAL_MS (11.5ms)
      engine.renderFrame(1008);
      expect(submitCalls).toBe(1);
      expect(getCurrentTextureCalls).toBe(1);

      // Frame 2 at t=1020ms submits (inFlight=2)
      engine.renderFrame(1020);
      expect(submitCalls).toBe(2);
      expect(getCurrentTextureCalls).toBe(2);

      // Frame 3 at t=1040ms submits (inFlight=3, matching CAMetalLayer's triple-buffered pool)
      engine.renderFrame(1040);
      expect(submitCalls).toBe(3);
      expect(getCurrentTextureCalls).toBe(3);

      // Frame 4 at t=1060ms while 3 frames are still in flight must NOT block getCurrentTexture()
      engine.renderFrame(1060);
      expect(submitCalls).toBe(3);
      expect(getCurrentTextureCalls).toBe(3);

      // Completing one GPU frame immediately re-opens the pipeline
      workDoneResolvers.shift()?.();
      await Promise.resolve();
      engine.renderFrame(1080);
      expect(submitCalls).toBe(4);
      expect(getCurrentTextureCalls).toBe(4);

      engine.destroy();
    } finally {
      Object.defineProperty(navigator, "gpu", { configurable: true, value: origGpu });
    }
  });

  it("unifies mute/unmute UI, M hotkey, shared preference, autoplay unlock, and audio capture across Typing and Resonator", async () => {
    setupDomMocks();
    const { VIZ_REGISTRY } = await import("./gallery");
    expect(VIZ_REGISTRY.filter((v) => v.hasAudio).map((v) => v.id)).toEqual(["typing", "resonator"]);

    const { ArtAudio, AUDIO_MUTE_PREF, isAudioMutedPref } = await import("./art-audio");
    const { ResonatorAudioEngine } = await import("./art-resonator-audio");
    const { TypingVignette } = await import("./art-typing");
    const { getActiveCaptureBridge } = await import("./art-recorder");

    let autoplayBlocked = false;
    const makeParam = (init = 0) => ({
      value: init,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      setTargetAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
    });
    const makeNode = () => ({ connect: vi.fn(), disconnect: vi.fn() });
    const fakeStream = { getAudioTracks: () => [{ readyState: "live" }] } as unknown as MediaStream;

    class MockWebAudioContext {
      sampleRate = 48000;
      currentTime = 1.0;
      state: AudioContextState = autoplayBlocked ? "suspended" : "running";
      destination = makeNode();
      onstatechange: (() => void) | null = null;
      createGain = () => ({ ...makeNode(), gain: makeParam(1) });
      createBiquadFilter = () => ({ ...makeNode(), type: "lowpass", frequency: makeParam(440), Q: makeParam(1), gain: makeParam(0) });
      createDynamicsCompressor = () => ({
        ...makeNode(),
        threshold: makeParam(-16),
        knee: makeParam(12),
        ratio: makeParam(4),
        attack: makeParam(0.003),
        release: makeParam(0.15),
      });
      createConvolver = () => ({ ...makeNode(), buffer: null });
      createStereoPanner = () => ({ ...makeNode(), pan: makeParam(0) });
      createBuffer = (channels: number, length: number, sr: number) => {
        const data = Array.from({ length: channels }, () => new Float32Array(length));
        return { duration: length / sr, numberOfChannels: channels, length, sampleRate: sr, getChannelData: (c: number) => data[c] };
      };
      createBufferSource = () => ({ ...makeNode(), buffer: null, loop: false, start: vi.fn(), stop: vi.fn() });
      createOscillator = () => ({ ...makeNode(), type: "sine", frequency: makeParam(146), start: vi.fn(), stop: vi.fn() });
      createMediaStreamDestination = () => ({ ...makeNode(), stream: fakeStream });
      resume = vi.fn(() => {
        if (!autoplayBlocked) this.state = "running";
        return Promise.resolve();
      });
      suspend = vi.fn(() => {
        this.state = "suspended";
        return Promise.resolve();
      });
      close = vi.fn(() => {
        this.state = "closed";
        return Promise.resolve();
      });
    }

    const prevAC = window.AudioContext;
    (window as unknown as { AudioContext: unknown }).AudioContext = MockWebAudioContext;
    try {
      window.localStorage?.removeItem(`buzz-vizz:pref:${AUDIO_MUTE_PREF}`);
      window.localStorage?.removeItem("buzz-vizz:pref:resonator-muted");

      // Legacy resonator-muted preference migrates seamlessly into the shared mute preference
      window.localStorage?.setItem("buzz-vizz:pref:resonator-muted", "1");
      expect(isAudioMutedPref()).toBe(true);
      window.localStorage?.removeItem("buzz-vizz:pref:resonator-muted");
      expect(isAudioMutedPref()).toBe(false);

      // Typing mounts with no subbar controls and starts unmuted by default in bottom-right StageMuteControl
      const controlsSpy = vi.fn();
      const view = render(
        React.createElement(
          "div",
          { className: "buzz-vizz", tabIndex: -1 },
          React.createElement(TypingVignette, { onControls: controlsSpy }),
        ),
      );
      expect(controlsSpy).toHaveBeenCalledWith(null);

      const muteBtn = screen.getByRole("button", { name: "Mute sound" });
      expect(muteBtn.getAttribute("aria-pressed")).toBe("false");
      expect(muteBtn.getAttribute("title")).toBe("Mute sound (M)");

      // Typing exposes its live audio MediaStream for 16:9 video export while unmuted
      expect(getActiveCaptureBridge("typing")?.getAudioStream?.()).toBe(fakeStream);

      // Clicking the bottom-right control mutes Typing and persists the shared preference for Resonator
      fireEvent.click(muteBtn);
      expect(screen.getByRole("button", { name: "Unmute sound" }).getAttribute("aria-pressed")).toBe("true");
      expect(isAudioMutedPref()).toBe(true);
      expect(getActiveCaptureBridge("typing")?.getAudioStream?.()).toBeNull();

      // Resonator honors the mute toggled inside Typing
      const resAfterTypingMute = new ResonatorAudioEngine();
      expect(resAfterTypingMute.savedMuted).toBe(true);
      resAfterTypingMute.autoStart();
      expect(resAfterTypingMute.enabled).toBe(false);
      resAfterTypingMute.dispose();

      // Scoped M shortcut unmutes Typing when focus is inside the plugin shell
      const shell = view.container.querySelector(".buzz-vizz") as HTMLElement;
      shell.focus();
      fireEvent.keyDown(shell, { key: "m" });
      expect(screen.getByRole("button", { name: "Mute sound" }).getAttribute("aria-pressed")).toBe("false");
      expect(isAudioMutedPref()).toBe(false);

      // M inside an editable input is ignored
      const input = document.createElement("input");
      shell.appendChild(input);
      input.focus();
      fireEvent.keyDown(input, { key: "m" });
      expect(screen.getByRole("button", { name: "Mute sound" }).getAttribute("aria-pressed")).toBe("false");
      input.remove();

      view.unmount();

      // Autoplay-blocked ArtAudio stays honestly muted until a user gesture unlocks it
      autoplayBlocked = true;
      const blocked = new ArtAudio();
      blocked.autoStart();
      await Promise.resolve();
      expect(blocked.enabled).toBe(true);
      expect(blocked.audible).toBe(false);

      autoplayBlocked = false;
      window.dispatchEvent(new Event("pointerdown"));
      await Promise.resolve();
      expect(blocked.audible).toBe(true);

      // Surface visibility (hidden keepOpen side panel) suspends & resumes cleanly
      blocked.setSurfaceHidden(true);
      expect(blocked.ready).toBe(false);
      blocked.setSurfaceHidden(false);
      await Promise.resolve();
      expect(blocked.ready).toBe(true);
      blocked.dispose();
    } finally {
      window.localStorage?.removeItem(`buzz-vizz:pref:${AUDIO_MUTE_PREF}`);
      window.localStorage?.removeItem("buzz-vizz:pref:resonator-muted");
      (window as unknown as { AudioContext: unknown }).AudioContext = prevAC;
    }
  });

  it("builds Small Multiples calendar datasets, notable findings, and hotel-stay range edges", async () => {
    const {
      areaSplitRadius,
      buildCalendarMonths,
      buildMultiplesDataset,
      computeRangeEdges,
      formatSlotClock,
      reach,
      smoothSlots,
      summarizeRange,
    } = await import("./art-multiples-model");
    const { SLOTS } = await import("./art-drafting-history");

    const makeRow = (year: number, monthIdx: number, day: number, humanPerSlot: number, agentPerSlot: number) => {
      const start = Math.floor(new Date(year, monthIdx, day, 0, 0, 0, 0).getTime() / 1000);
      const human = new Uint16Array(SLOTS);
      const agent = new Uint16Array(SLOTS);
      for (let q = 0; q < SLOTS; q++) {
        human[q] = humanPerSlot;
        agent[q] = agentPerSlot;
      }
      return {
        start,
        human,
        agent,
        total: (humanPerSlot + agentPerSlot) * SLOTS,
        humans: humanPerSlot > 0 ? [101, 102] : [],
        agents: agentPerSlot > 0 ? [201] : [],
      };
    };

    // 20 days in March 2026, with a huge human+agent record on day 18
    const rows = Array.from({ length: 20 }, (_, idx) => {
      const d = idx + 1;
      if (d === 18) return makeRow(2026, 2, d, 25, 10);
      return makeRow(2026, 2, d, 4, 2);
    });
    const nowSec = Math.floor(new Date(2026, 2, 22, 14, 0, 0).getTime() / 1000);
    const todayRow = makeRow(2026, 2, 22, 5, 3);

    // By default, incomplete current day (todayRow or any history row >= todayStart) is excluded
    const ds = buildMultiplesDataset([...rows, todayRow], todayRow, { nowSec });
    expect(ds.days).toHaveLength(20);
    expect(ds.days.every((d) => !d.isToday)).toBe(true);
    expect(ds.days[ds.days.length - 1].dayKey).toBe("2026-03-20");
    expect(ds.globalScale).toBe(35);
    expect(ds.days[7].prevWeekIdx).toBe(0);
    expect(ds.notesByIndex.get(17)?.some((n) => n.tag === "busiest so far")).toBe(true);

    // Explicit opt-in still supports including today when needed
    const dsWithToday = buildMultiplesDataset(rows, todayRow, { nowSec, includeToday: true });
    expect(dsWithToday.days).toHaveLength(21);
    expect(dsWithToday.days[dsWithToday.days.length - 1].isToday).toBe(true);

    // Circular smoothing & reach
    const impulse = new Uint16Array(SLOTS);
    impulse[0] = 4;
    const sm = smoothSlots(impulse);
    expect(sm[0]).toBe(2);
    expect(sm[1]).toBe(1);
    expect(sm[SLOTS - 1]).toBe(1);
    expect(reach(25, 100)).toBeCloseTo(0.5);
    // Exact annulus area split: inner share f occupies literally f of (rOuter² - bore²)
    for (const f of [0, 0.2, 0.5, 0.8, 1]) {
      const rSplit = areaSplitRadius(52, 202, f);
      const areaFrac = (rSplit * rSplit - 52 * 52) / (202 * 202 - 52 * 52);
      expect(areaFrac).toBeCloseTo(f, 6);
    }
    expect(formatSlotClock(0)).toBe("12:00 am");
    expect(formatSlotClock(48)).toBe("12:00 pm");

    // Calendar month blocks (Monday-first: March 1, 2026 is Sunday -> lead = 6)
    const monthsOldest = buildCalendarMonths(ds.days, "oldest");
    expect(monthsOldest).toHaveLength(1);
    expect(monthsOldest[0].lead).toBe(6);
    expect(monthsOldest[0].days).toHaveLength(31);
    expect(monthsOldest[0].activeDays).toBe(20);

    // Range summary & continuous outline edges
    const summary = summarizeRange(ds.days, 1, 3);
    expect(summary.dayCount).toBe(3);
    expect(summary.total).toBe(3 * 6 * SLOTS);
    expect(summary.agentSharePct).toBe(33);

    const edgesFirst = computeRangeEdges(monthsOldest[0].days, monthsOldest[0].lead, 1, 1, 3);
    expect(edgesFirst).toContain("e-t");
    expect(edgesFirst).toContain("e-l");
    expect(edgesFirst).not.toContain("e-r");
  });

  it("renders minimal Small Multiples Grid (touching wall) and Calendar layouts, date range toolbar, and Day Inspector", async () => {
    const { SmallMultiplesVignette } = await import("./art-multiples");
    const { MULTIPLES_RENDERERS, getMultiplesRenderer } = await import("./art-multiples-renderers");
    const { buildMinimalCalendarMonths, buildMultiplesDataset, sliceDatasetToRange } = await import("./art-multiples-model");
    const { VIZ_REGISTRY } = await import("./gallery");
    const { dayHistory, SLOTS } = await import("./art-drafting-history");
    const { getTodayStore, relayObserver } = await import("./observer");

    expect(VIZ_REGISTRY.find((v) => v.id === "multiples")?.title).toBe("Small Multiples");
    expect(MULTIPLES_RENDERERS.length).toBeGreaterThanOrEqual(1);
    expect(getMultiplesRenderer("coronagraph").id).toBe("coronagraph");
    expect(getMultiplesRenderer("unknown-fallback").id).toBe("coronagraph");

    const makeRow = (year: number, monthIdx: number, day: number, hVal: number, aVal: number) => {
      const start = Math.floor(new Date(year, monthIdx, day, 0, 0, 0, 0).getTime() / 1000);
      const human = new Uint16Array(SLOTS);
      const agent = new Uint16Array(SLOTS);
      for (let q = 0; q < SLOTS; q++) {
        human[q] = hVal;
        agent[q] = aVal;
      }
      return {
        start,
        human,
        agent,
        total: (hVal + aVal) * SLOTS,
        humans: [11, 12],
        agents: [21],
      };
    };

    // 20 consecutive days (March 1..20, 2026)
    const sampleDays = Array.from({ length: 20 }, (_, i) => makeRow(2026, 2, i + 1, 3 + (i % 4), 2 + (i % 3)));
    const fullDs = buildMultiplesDataset(sampleDays, null, {
      nowSec: Math.floor(new Date(2026, 2, 22, 12, 0, 0).getTime() / 1000),
    });
    const sliced14 = sliceDatasetToRange(fullDs, "14d");
    expect(sliced14.days).toHaveLength(14);
    // March 7..20 -> single minimal month MAR, Saturday lead = 5, 14 day cells, zero trailing future blanks
    const minMonths = buildMinimalCalendarMonths(sliced14.days);
    expect(minMonths).toHaveLength(1);
    expect(minMonths[0].label).toBe("MAR");
    expect(minMonths[0].cells.filter((c) => c.kind === "lead")).toHaveLength(5);
    expect(minMonths[0].cells.filter((c) => c.kind === "day")).toHaveLength(14);

    const listSpy = vi.spyOn(dayHistory, "list").mockReturnValue(sampleDays);
    const subSpy = vi.spyOn(dayHistory, "subscribe").mockImplementation(() => () => {});
    const todayStore = getTodayStore(relayObserver);
    todayStore.reset();
    const todayEnsureSpy = vi.spyOn(todayStore, "ensure").mockResolvedValue(undefined);
    const origProgress = { ...dayHistory.progress };
    dayHistory.progress = {
      phase: "done",
      daysDone: sampleDays.length,
      daysWanted: sampleDays.length,
      eventsFetched: 0,
      first: sampleDays[0].start,
      frontierSec: sampleDays[0].start,
    };

    const Host = () => {
      const [controls, setControls] = React.useState<React.ReactNode>(null);
      return React.createElement(
        "div",
        { className: "buzz-vizz", "data-bv-theme": "dark" },
        React.createElement("div", { className: "test-toolbar" }, controls),
        React.createElement(SmallMultiplesVignette, {
          observer: relayObserver,
          onControls: setControls,
        }),
      );
    };

    try {
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-range");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-layout");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-cal-cols");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-grid-zoom");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-flipbook-onion");
      const view = render(React.createElement(Host));

      // Default Grid mode: full-bleed touching squares, no month/weekday/day labels, no Nostr footer
      expect(view.container.querySelector(".art-nostr")).toBeNull();
      expect(view.container.querySelector(".bv-mult-wall")).toBeTruthy();
      expect(view.container.querySelector(".bv-mult-wall")?.getAttribute("data-zoom")).toBe("2");
      expect(view.container.querySelector(".bv-mult-cal")).toBeNull();
      expect(view.container.querySelectorAll("button.bv-mult-cell.wall")).toHaveLength(20);
      expect(view.container.querySelector("button.bv-mult-cell svg.bv-mult-cell-svg")).toBeTruthy();

      // Grid zoom controls step tile density out and in
      fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
      expect(view.container.querySelector(".bv-mult-wall")?.getAttribute("data-zoom")).toBe("1");
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
      expect(view.container.querySelector(".bv-mult-wall")?.getAttribute("data-zoom")).toBe("3");

      // Screen-pixel-exact unrotated integer 45° diagonal hatch patterns (no patternTransform rotate)
      const cellHatch = view.container.querySelector('pattern[id$="-cor-cell-hatch"]');
      expect(cellHatch?.getAttribute("width")).toBe("6");
      expect(cellHatch?.getAttribute("height")).toBe("6");
      expect(cellHatch?.getAttribute("patternTransform")).toBeNull();
      const detailHatch = view.container.querySelector('pattern[id$="-cor-detail-hatch"]');
      expect(detailHatch?.getAttribute("width")).toBe("8");
      expect(detailHatch?.getAttribute("height")).toBe("8");
      expect(detailHatch?.getAttribute("patternTransform")).toBeNull();
      const firstCellSvg = view.container.querySelector("button.bv-mult-cell svg.bv-mult-cell-svg");
      expect(firstCellSvg?.getAttribute("viewBox")).toBeNull();
      expect(firstCellSvg?.querySelector('clipPath[clipPathUnits="objectBoundingBox"]')).toBeTruthy();
      expect(firstCellSvg?.querySelector("svg[viewBox]")).toBeTruthy();

      // Toolbar has small multiple picker + Grid/Calendar toggle + collapsed Date Range popover trigger
      const toolbarText = view.container.querySelector(".test-toolbar")!.textContent ?? "";
      expect(toolbarText).toContain("Coronagraph");
      expect(toolbarText).toContain("Grid");
      expect(toolbarText).toContain("Calendar");
      expect(toolbarText).toContain("Last 30 days");
      expect(toolbarText).not.toContain("Shared");
      expect(toolbarText).not.toContain("Per-day");

      // Opening the Date Range popover reveals prefixed rolling options and narrows grid to 14 cells
      fireEvent.click(screen.getByRole("button", { name: "Date range" }));
      expect(screen.getByRole("menuitemradio", { name: /Last 14 days/i })).toBeTruthy();
      expect(screen.getByRole("menuitemradio", { name: /All history/i })).toBeTruthy();
      fireEvent.click(screen.getByRole("menuitemradio", { name: /Last 14 days/i }));
      expect(view.container.querySelectorAll("button.bv-mult-cell.wall")).toHaveLength(14);
      expect(view.container.querySelector(".test-toolbar")!.textContent).toContain("Last 14 days");

      // Custom range slicing helper
      const { sliceDatasetToCustomRange } = await import("./art-multiples-model");
      expect(sliceDatasetToCustomRange(fullDs, "2026-03-05", "2026-03-09").days).toHaveLength(5);

      // Switching layout to Calendar shows minimal month label, weekday initials, and tiny day numbers
      fireEvent.click(screen.getByRole("button", { name: "Calendar" }));
      expect(view.container.querySelector(".bv-mult-cal")).toBeTruthy();
      expect(view.container.querySelector(".bv-mult-cal")?.getAttribute("data-cols")).toBe("1");
      expect(view.container.querySelector(".bv-mult-wall")).toBeNull();
      expect(view.container.querySelector(".bv-mult-cal-month-lbl")?.textContent).toBe("MAR");
      expect(view.container.querySelectorAll(".bv-mult-cal-dow")).toHaveLength(7);
      expect(view.container.querySelectorAll(".bv-mult-cal-day")).toHaveLength(14);

      // Calendar zoom steps from 1 month across out to 2, 3, 4 months across and back in
      fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
      expect(view.container.querySelector(".bv-mult-cal")?.getAttribute("data-cols")).toBe("2");
      fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
      fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
      expect(view.container.querySelector(".bv-mult-cal")?.getAttribute("data-cols")).toBe("4");
      expect((screen.getByRole("button", { name: "Zoom out" }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
      expect(view.container.querySelector(".bv-mult-cal")?.getAttribute("data-cols")).toBe("3");

      // Clicking a cell opens the Day Inspector with enlarged 24h Coronagraph disc
      const cells = view.container.querySelectorAll("button.bv-mult-cell.cal");
      fireEvent.click(cells[5]);
      const inspector = view.container.querySelector(".bv-mult-inspector");
      expect(inspector).toBeTruthy();
      const detailSvg = inspector!.querySelector("svg.bv-mult-detail-svg");
      expect(detailSvg).toBeTruthy();
      expect(detailSvg?.getAttribute("viewBox")).toBeNull();
      expect(detailSvg?.querySelector('clipPath[clipPathUnits="objectBoundingBox"]')).toBeTruthy();
      expect(detailSvg?.querySelector("svg[viewBox]")).toBeTruthy();

      // No live entrance animation clutter (no Replay button)
      expect(screen.queryByRole("button", { name: "Replay entrance animation" })).toBeNull();

      // Switch to ultra-minimal Flipbook layout mode (no onion skin, no sound, no detail inspector)
      fireEvent.click(screen.getByRole("button", { name: /^Flipbook$/i }));
      const slider = screen.getByRole("slider", { name: /Flipbook day scrubber/i });
      expect(slider.getAttribute("aria-valuenow")).toBe("14");
      expect(screen.queryByRole("button", { name: /Zoom out/i })).toBeNull();
      expect(screen.queryByRole("button", { name: /Onion skin/i })).toBeNull();
      expect(screen.queryByRole("button", { name: /Sound|Muted/i })).toBeNull();
      expect(screen.queryByRole("button", { name: /^Details$/i })).toBeNull();
      expect(screen.queryByRole("complementary", { name: /Day details/i })).toBeNull();
      expect(screen.getByRole("button", { name: /^Play$/i })).toBeTruthy();

      // Verify critically-damped spring scrubber easing (zero overshoot, smooth S-curve velocity)
      const { stepFlipbookSpring } = await import("./art-multiples-flipbook");
      let sp = { pos: 0, vel: 0 };
      const velocities: number[] = [];
      let maxPos = 0;
      for (let i = 0; i < 60; i++) {
        sp = stepFlipbookSpring(sp, 30, 1 / 60, 12.5);
        velocities.push(sp.vel);
        if (sp.pos > maxPos) maxPos = sp.pos;
      }
      expect(maxPos).toBeLessThanOrEqual(30.001);
      expect(velocities[4]).toBeGreaterThan(velocities[0]);
      expect(velocities[4]).toBeGreaterThan(velocities[35]);
      expect(sp.pos).toBeGreaterThan(29.8);

      // Export popover exposes Poster (PNG), Poster (SVG), and 1:1 Flipbook Reel (MP4)
      fireEvent.click(screen.getByRole("button", { name: "Export" }));
      expect(screen.getByRole("menuitem", { name: /Poster \(PNG\)/i })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: /Poster \(SVG\)/i })).toBeTruthy();
      expect(screen.getByRole("menuitem", { name: /Flipbook Reel \(MP4\)/i })).toBeTruthy();

      // Pure vector Poster SVG + slow->fast->slow Flipbook schedule + brutalist intro beats + distinct filenames
      const { coronagraphCellRenderer, getMultiplesExportPalette } = await import("./art-multiples-renderers");
      const {
        FLIPBOOK_AUDIO_THUMP_MS,
        FLIPBOOK_EXPORT_FPS,
        FLIPBOOK_INTRO_BEATS_MS,
        FLIPBOOK_INTRO_LEAD_IN_MS,
        FLIPBOOK_INTRO_MS,
        FLIPBOOK_INTRO_SHUTTER_MS,
        FLIPBOOK_MIN_CARD_FRAMES,
        FLIPBOOK_MIN_CARD_MS,
        FLIPBOOK_SIZE,
        buildFlipbookAudioCues,
        buildFlipbookScenePlan,
        buildMultiplesExportFilename,
        buildPosterSvgString,
        computeFlipSchedule,
        drawFlipbookFrame,
        drawFlipbookIntroFrame,
        resolveFlipbookIntroPhase,
      } = await import("./art-multiples-export");
      expect(FLIPBOOK_SIZE).toBe(960);
      expect(FLIPBOOK_EXPORT_FPS).toBe(30);
      expect(FLIPBOOK_MIN_CARD_FRAMES).toBeGreaterThanOrEqual(3);
      // Every card holds at least 3 video frames (100ms) > active thump body so polyphonic tails overlap cleanly
      expect(FLIPBOOK_MIN_CARD_MS).toBeGreaterThanOrEqual(FLIPBOOK_AUDIO_THUMP_MS);
      expect(FLIPBOOK_INTRO_BEATS_MS).toHaveLength(4);
      expect(FLIPBOOK_INTRO_LEAD_IN_MS).toBeGreaterThanOrEqual(600);
      expect(FLIPBOOK_INTRO_BEATS_MS[0]).toBe(FLIPBOOK_INTRO_LEAD_IN_MS);
      expect(FLIPBOOK_INTRO_SHUTTER_MS).toBe(FLIPBOOK_INTRO_BEATS_MS[3]);
      expect(FLIPBOOK_INTRO_MS).toBeGreaterThan(FLIPBOOK_INTRO_SHUTTER_MS);
      expect(resolveFlipbookIntroPhase(0)).toBe(-1);
      expect(resolveFlipbookIntroPhase(FLIPBOOK_INTRO_BEATS_MS[0])).toBe(0);
      expect(resolveFlipbookIntroPhase(FLIPBOOK_INTRO_BEATS_MS[1])).toBe(1);
      expect(resolveFlipbookIntroPhase(FLIPBOOK_INTRO_BEATS_MS[2])).toBe(2);
      expect(resolveFlipbookIntroPhase(FLIPBOOK_INTRO_BEATS_MS[3])).toBe(3);
      expect(resolveFlipbookIntroPhase(FLIPBOOK_INTRO_SHUTTER_MS)).toBe(3);
      const sched14 = computeFlipSchedule(sliced14.days.length);
      const cues14 = buildFlipbookAudioCues(sliced14.days, sched14);
      expect(cues14).toHaveLength(4 + sliced14.days.length);
      expect(cues14[0].timeMs).toBe(FLIPBOOK_INTRO_BEATS_MS[0]);
      expect(cues14[4].timeMs).toBe(FLIPBOOK_INTRO_MS);
      for (let i = 1; i < cues14.length; i++) {
        expect(cues14[i].timeMs - cues14[i - 1].timeMs).toBeGreaterThanOrEqual(FLIPBOOK_MIN_CARD_MS);
      }

      // Strict sequential scene plan guarantees every intro peel beat and every day card renders
      // >= FLIPBOOK_MIN_CARD_FRAMES frames and triggers exactly one synchronized audio thump.
      const plan14 = buildFlipbookScenePlan(sliced14.days, sched14);
      expect(plan14).toHaveLength(5 + sliced14.days.length);
      expect(plan14[0]).toMatchObject({ kind: "intro", phase: -1, hasSound: false });
      const soundedScenes = plan14.filter((s) => s.hasSound);
      expect(soundedScenes).toHaveLength(cues14.length);
      const cardScenes = plan14.filter((s) => s.kind === "card");
      expect(cardScenes.map((s) => (s.kind === "card" ? s.dayIndex : -1))).toEqual(
        sliced14.days.map((_, idx) => idx),
      );
      for (const s of cardScenes) {
        expect(s.hasSound).toBe(true);
        expect(s.durationMs).toBeGreaterThanOrEqual(FLIPBOOK_MIN_CARD_MS);
        expect(s.minFrames).toBeGreaterThanOrEqual(FLIPBOOK_MIN_CARD_FRAMES);
      }

      // Verify brutalist typographic intro starts with ALL 4 rows + colophon visible at Frame 0
      // (Twitter poster thumbnail), then peels away Row 1 -> Row 2 -> Row 3 -> Row 4 + footer (full blank)
      const introTexts: string[] = [];
      const horizontalStrokes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      let curX = 0;
      let curY = 0;
      const mockCtx = {
        save() {},
        restore() {},
        fillRect() {},
        strokeRect() {},
        rect() {},
        clip() {},
        arc() {},
        fill() {},
        closePath() {},
        beginPath() {},
        moveTo(x: number, y: number) {
          curX = x;
          curY = y;
        },
        lineTo(x: number, y: number) {
          if (Math.abs(y - curY) < 0.01 && Math.abs(x - curX) > 400) {
            horizontalStrokes.push({ x1: curX, y1: curY, x2: x, y2: y });
          }
          curX = x;
          curY = y;
        },
        stroke() {},
        measureText: (t: string) => ({ width: t.length * 8 }),
        fillText: (t: string) => {
          introTexts.push(t);
        },
        font: "",
        fillStyle: "",
        strokeStyle: "",
        globalAlpha: 1,
        lineWidth: 1,
        lineJoin: "miter",
        textAlign: "left",
        textBaseline: "alphabetic",
      } as unknown as CanvasRenderingContext2D;

      // Frame 0 (t=0): all 4 rows + colophon + frame rules visible
      drawFlipbookIntroFrame(mockCtx, {
        size: FLIPBOOK_SIZE,
        elapsedMs: 0,
        dataset: sliced14,
        renderer: coronagraphCellRenderer,
        palette: getMultiplesExportPalette(false),
      });
      expect(introTexts).toContain("BUZZ VIZZ");
      expect(introTexts).toContain("SMALL MULTIPLES");
      expect(introTexts).toContain("CORONAGRAPH");
      expect(introTexts).toContain("AGENTS");
      expect(introTexts).toContain("HUMANS");
      expect(introTexts.some((t) => t.includes("MAR 7") && t.includes("MAR 20"))).toBe(true);
      expect(introTexts).toContain("14 DAYS");
      expect(horizontalStrokes.length).toBe(6);

      // Beat 1: Row 1 hidden; Rows 2, 3, 4 + colophon remain
      introTexts.length = 0;
      drawFlipbookIntroFrame(mockCtx, {
        size: FLIPBOOK_SIZE,
        elapsedMs: FLIPBOOK_INTRO_BEATS_MS[0] + 10,
        dataset: sliced14,
        renderer: coronagraphCellRenderer,
        palette: getMultiplesExportPalette(false),
      });
      expect(introTexts).not.toContain("BUZZ VIZZ");
      expect(introTexts).toContain("SMALL MULTIPLES");
      expect(introTexts).toContain("CORONAGRAPH");
      expect(introTexts).toContain("14 DAYS");

      // Beat 2: Rows 1 & 2 hidden; Rows 3 & 4 + colophon remain
      introTexts.length = 0;
      drawFlipbookIntroFrame(mockCtx, {
        size: FLIPBOOK_SIZE,
        elapsedMs: FLIPBOOK_INTRO_BEATS_MS[1] + 10,
        dataset: sliced14,
        renderer: coronagraphCellRenderer,
        palette: getMultiplesExportPalette(false),
      });
      expect(introTexts).not.toContain("BUZZ VIZZ");
      expect(introTexts).not.toContain("SMALL MULTIPLES");
      expect(introTexts).toContain("CORONAGRAPH");
      expect(introTexts).toContain("14 DAYS");

      // Beat 3: Rows 1..3 hidden; Row 4 + colophon remain
      introTexts.length = 0;
      drawFlipbookIntroFrame(mockCtx, {
        size: FLIPBOOK_SIZE,
        elapsedMs: FLIPBOOK_INTRO_BEATS_MS[2] + 10,
        dataset: sliced14,
        renderer: coronagraphCellRenderer,
        palette: getMultiplesExportPalette(false),
      });
      expect(introTexts).not.toContain("CORONAGRAPH");
      expect(introTexts).toContain("14 DAYS");
      expect(introTexts).toContain("AGENTS");

      // Beat 4: Row 4 + everything below hidden -> completely full blank paper (zero text, zero rules)
      introTexts.length = 0;
      horizontalStrokes.length = 0;
      drawFlipbookIntroFrame(mockCtx, {
        size: FLIPBOOK_SIZE,
        elapsedMs: FLIPBOOK_INTRO_BEATS_MS[3] + 10,
        dataset: sliced14,
        renderer: coronagraphCellRenderer,
        palette: getMultiplesExportPalette(false),
      });
      expect(introTexts).toHaveLength(0);
      expect(horizontalStrokes).toHaveLength(0);

      // Flipbook card frame renders minimal AGENTS / HUMANS legend and never flashes a center hinge line
      introTexts.length = 0;
      horizontalStrokes.length = 0;
      drawFlipbookFrame(mockCtx, {
        size: FLIPBOOK_SIZE,
        dayIndex: 0,
        dataset: sliced14,
        renderer: coronagraphCellRenderer,
        palette: getMultiplesExportPalette(false),
        hatchPattern: null,
        sinceFlipMs: 0,
      });
      expect(introTexts).toContain("CORONAGRAPH");
      expect(introTexts).toContain("AGENTS");
      expect(introTexts).toContain("HUMANS");
      const midHeroY = FLIPBOOK_SIZE * 0.5;
      expect(horizontalStrokes.some((l) => Math.abs(l.y1 - midHeroY) < 40)).toBe(false);
      expect(
        buildMultiplesExportFilename({
          rendererId: "coronagraph",
          dataset: sliced14,
          layout: "grid",
          calCols: 1,
          gridZoom: 2,
          isLight: false,
          kind: "poster",
          ext: "png",
        }),
      ).toBe("buzz-small-multiples-coronagraph-grid-z2-dark-poster-2026-03-07-to-2026-03-20.png");
      expect(
        buildMultiplesExportFilename({
          rendererId: "coronagraph",
          dataset: sliced14,
          layout: "calendar",
          calCols: 3,
          gridZoom: 2,
          isLight: true,
          kind: "flipbook",
          ext: "mp4",
        }),
      ).toBe("buzz-small-multiples-coronagraph-light-flipbook-960-2026-03-07-to-2026-03-20.mp4");

      // Snappy ramp-up (~4 cards) -> sustained high-speed cruise (100ms) -> smooth ramp-down (~5 cards)
      const sched30 = computeFlipSchedule(30);
      expect(sched30.durationsMs).toHaveLength(30);
      expect(sched30.durationsMs[0]).toBeGreaterThan(sched30.durationsMs[14] * 3);
      expect(sched30.durationsMs[29]).toBeGreaterThan(sched30.durationsMs[14] * 3);
      expect(Math.min(...sched30.durationsMs)).toBe(FLIPBOOK_MIN_CARD_MS);
      // Reaches sustained cruise speed by card 5 and holds it across the entire middle run
      expect(sched30.durationsMs.slice(4, 25).every((d) => d === FLIPBOOK_MIN_CARD_MS)).toBe(true);
      // Monotonic ramp-down across the last 5 cards
      for (let i = 26; i < 30; i++) {
        expect(sched30.durationsMs[i]).toBeGreaterThan(sched30.durationsMs[i - 1]);
      }
      expect(sched30.totalDurationMs).toBeGreaterThan(3500);
      expect(sched30.totalDurationMs).toBeLessThan(11000);

      // Even very long ranges stay throttled >= FLIPBOOK_MIN_CARD_MS so rounded thumps never drop
      const sched120 = computeFlipSchedule(120);
      expect(Math.min(...sched120.durationsMs)).toBeGreaterThanOrEqual(FLIPBOOK_MIN_CARD_MS);

      const posterSvg = buildPosterSvgString({
        dataset: sliced14,
        renderer: coronagraphCellRenderer,
        layout: "calendar",
        calCols: 2,
        isLight: false,
      });
      expect(posterSvg).toContain("<svg xmlns=\"http://www.w3.org/2000/svg\"");
      expect(posterSvg).toContain("CORONAGRAPH");
      expect(posterSvg).toContain("AGENTS");
      expect(posterSvg).toContain("HUMANS");
      expect(posterSvg).toContain("bvm-exp-cor-hatch");
      expect(posterSvg).not.toContain('patternTransform="rotate(-45)"');

      view.unmount();
    } finally {
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-renderer");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-range");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-layout");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-cal-cols");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-grid-zoom");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-flipbook-onion");
      listSpy.mockRestore();
      subSpy.mockRestore();
      todayEnsureSpy.mockRestore();
      dayHistory.progress = origProgress;
    }
  });

  it("renders a five-minute Heatmap across zoom levels in Small Multiples Grid, Calendar, Inspector, Flipbook, and Poster exports", async () => {
    const { SmallMultiplesVignette } = await import("./art-multiples");
    const {
      MULTIPLES_RENDERERS,
      coronagraphCellRenderer,
      getMultiplesRenderer,
      getMultiplesExportPalette,
      heatmapCellRenderer,
    } = await import("./art-multiples-renderers");
    const {
      buildHeatmapGrid,
      heatLevelForCount,
      resolveHeatResolution,
      HEAT_LEVELS,
      HEAT_RAMP_DARK,
      HEAT_RAMP_LIGHT,
    } = await import("./art-multiples-heatmap");
    const {
      buildMultiplesDataset,
      sliceDatasetToCustomRange,
      sliceDatasetToRange,
    } = await import("./art-multiples-model");
    const {
      buildMultiplesExportFilename,
      buildPosterSvgString,
      computeExportScene,
      drawExportSceneToCanvas,
      drawFlipbookFrame,
    } = await import("./art-multiples-export");
    const { dayHistory, FINE_SLOTS, SLOTS } = await import("./art-drafting-history");
    const { getTodayStore, relayObserver } = await import("./observer");
    const { mountStyles } = await import("./styles");

    expect(MULTIPLES_RENDERERS.map((r) => r.id)).toEqual(["coronagraph", "heatmap"]);
    expect(getMultiplesRenderer("heatmap")).toBe(heatmapCellRenderer);
    expect(heatmapCellRenderer.fullBleed).toBe(true);
    expect(heatmapCellRenderer.borderless).toBe(true);
    expect(heatmapCellRenderer.stackedGrid).toBe(true);
    expect(heatmapCellRenderer.hoverOnlyCalDays).toBe(true);
    expect(heatmapCellRenderer.hideAuthorSplit).toBe(true);
    expect(HEAT_RAMP_DARK).toHaveLength(HEAT_LEVELS);
    expect(HEAT_RAMP_LIGHT).toHaveLength(HEAT_LEVELS);

    // Borderless Heatmap cells have no clunky selected border or wash
    const cleanupStyles = mountStyles();
    try {
      const styleText = document.querySelector('style[data-buzz-vizz="true"]')?.textContent ?? "";
      expect(styleText).not.toContain(".bv-mult-root.is-full-bleed .bv-mult-cell.selected::after");
      expect(styleText).not.toContain(".bv-mult-wall.is-stacked .bv-mult-cell.selected::after");
      expect(styleText).toContain(".bv-mult-root.is-borderless .bv-mult-cell.selected");
    } finally {
      cleanupStyles();
    }

    // Zoom tier -> resolution mapping (and honest fallback to 15m when 5m data is unavailable)
    expect(resolveHeatResolution(0, true).id).toBe("30m");
    expect(resolveHeatResolution(1, true).id).toBe("15m");
    expect(resolveHeatResolution(2, true).id).toBe("10m");
    expect(resolveHeatResolution(3, true).id).toBe("5m");
    expect(resolveHeatResolution(2, false).id).toBe("15m");
    expect(resolveHeatResolution(3, false).id).toBe("15m");

    // Level mapping invariants: 0 strictly maps to 0, positive counts are monotonic up to top stop
    expect(heatLevelForCount(0, 100)).toBe(0);
    expect(heatLevelForCount(1, 100)).toBeGreaterThanOrEqual(1);
    expect(heatLevelForCount(100, 100)).toBe(HEAT_LEVELS - 1);
    expect(heatLevelForCount(25, 100)).toBeLessThanOrEqual(heatLevelForCount(75, 100));

    // 14 days of kind: 9 chat message activity with exact 5-minute (288-slot) + 15-minute (96-slot) counts
    const sampleDays = Array.from({ length: 14 }, (_, idx) => {
      const start = Math.floor(new Date(2026, 2, idx + 1, 0, 0, 0, 0).getTime() / 1000);
      const human5m = new Uint16Array(FINE_SLOTS);
      const agent5m = new Uint16Array(FINE_SLOTS);
      const human = new Uint16Array(SLOTS);
      const agent = new Uint16Array(SLOTS);
      let total = 0;
      for (let i = 0; i < FINE_SLOTS; i++) {
        const hr = Math.floor(i / 12);
        const hVal = hr >= 9 && hr <= 17 ? 1 + ((idx + i) % 3) : 0;
        const aVal = hr >= 8 && hr <= 19 ? 2 + ((idx + i) % 4) : hr === 2 && idx % 3 === 0 ? 4 : 0;
        human5m[i] = hVal;
        agent5m[i] = aVal;
        const q = Math.floor(i / 3);
        human[q] += hVal;
        agent[q] += aVal;
        total += hVal + aVal;
      }
      return { start, human, agent, human5m, agent5m, total, humans: [1, 2, 3], agents: [10, 11] };
    });

    const fullDs = buildMultiplesDataset(sampleDays, null, {
      nowSec: Math.floor(new Date(2026, 2, 20, 12, 0, 0, 0).getTime() / 1000),
    });
    expect(fullDs.hasFineSlots).toBe(true);
    expect(fullDs.globalRaw5mScale).toBeGreaterThan(1);
    expect(fullDs.globalRaw10mScale).toBeGreaterThan(1);
    expect(fullDs.globalRawSlotScale).toBeGreaterThan(1);
    expect(fullDs.globalRaw30mScale).toBeGreaterThan(1);
    expect(fullDs.days[0].raw5mTotal).toHaveLength(FINE_SLOTS);
    expect(fullDs.days[0].raw10mTotal).toHaveLength(144);
    expect(fullDs.days[0].rawSlotTotal).toHaveLength(SLOTS);
    expect(fullDs.days[0].raw30mTotal).toHaveLength(48);

    const sliced = sliceDatasetToRange(fullDs, "14d");
    const lastDay = sliced.days[sliced.days.length - 1];
    expect(buildHeatmapGrid(lastDay, sliced, "shared", 0).levels).toHaveLength(48);
    expect(buildHeatmapGrid(lastDay, sliced, "shared", 1).levels).toHaveLength(96);
    expect(buildHeatmapGrid(lastDay, sliced, "shared", 2).levels).toHaveLength(144);
    expect(buildHeatmapGrid(lastDay, sliced, "shared", 3).levels).toHaveLength(288);

    // 95th-percentile ceiling anchored across all loaded days prevents single outlier bursts from
    // washing out the quilt AND keeps colors invariant when slicing to a shorter/custom date range.
    const outlierRows = Array.from({ length: 21 }, (_, idx) => {
      const base = sampleDays[idx % sampleDays.length];
      const start = Math.floor(new Date(2026, 2, idx + 1, 0, 0, 0, 0).getTime() / 1000);
      const h5 = new Uint16Array(base.human5m);
      const a5 = new Uint16Array(base.agent5m);
      // Make earlier 7 days much busier + one extreme burst, while trailing 14 days stay quieter
      if (idx < 7) {
        for (let i = 0; i < FINE_SLOTS; i++) {
          h5[i] = h5[i] * 4;
          a5[i] = a5[i] * 4;
        }
      }
      if (idx === 0) h5[100] = 5000;
      return { ...base, start, human5m: h5, agent5m: a5 };
    });
    const outlierDs = buildMultiplesDataset(outlierRows, null, {
      nowSec: Math.floor(new Date(2026, 2, 25, 12, 0, 0, 0).getTime() / 1000),
    });
    expect(outlierDs.globalRaw5mScale).toBeLessThan(100);
    expect(buildHeatmapGrid(outlierDs.days[0], outlierDs, "shared", 3).levels[100]).toBe(HEAT_LEVELS - 1);

    const quietTail14d = sliceDatasetToRange(outlierDs, "14d");
    expect(quietTail14d.days).toHaveLength(14);
    const customSlice = sliceDatasetToCustomRange(outlierDs, "2026-03-15", "2026-03-21");
    expect(customSlice.days).toHaveLength(7);
    for (const sub of [quietTail14d, customSlice]) {
      expect(sub.globalRaw5mScale).toBe(outlierDs.globalRaw5mScale);
      expect(sub.globalRaw10mScale).toBe(outlierDs.globalRaw10mScale);
      expect(sub.globalRawSlotScale).toBe(outlierDs.globalRawSlotScale);
      expect(sub.globalRaw30mScale).toBe(outlierDs.globalRaw30mScale);
      const dayInFull = outlierDs.days.find((d) => d.dayKey === sub.days[0].dayKey)!;
      expect(Array.from(buildHeatmapGrid(sub.days[0], sub, "shared", 3).levels)).toEqual(
        Array.from(buildHeatmapGrid(dayInFull, outlierDs, "shared", 3).levels),
      );
    }

    // Poster SVG + Canvas + Flipbook export for Heatmap in both themes:
    // Grid exports as stacked 1-day-per-row 24h strips (matching live Grid), while Calendar keeps 24h day squares
    // and Coronagraph Grid keeps square day blocks.
    const darkSvg = buildPosterSvgString({
      dataset: sliced,
      renderer: heatmapCellRenderer,
      layout: "grid",
      calCols: 1,
      gridZoom: 3,
      isLight: false,
    });
    expect(darkSvg).toContain("HEATMAP");
    expect(darkSvg).toContain('shape-rendering="crispEdges"');
    expect(darkSvg).toContain("bv-mult-export-stack-axis");
    expect(darkSvg).toContain(">00<");
    expect(darkSvg).toContain(">06<");
    expect(darkSvg).toContain(">12<");
    expect(darkSvg).toContain(">18<");
    expect(darkSvg).toContain(">24<");
    expect(darkSvg).toContain(HEAT_RAMP_DARK[0]);
    expect(darkSvg).toContain("QUIET");
    expect(darkSvg).toContain("PEAK");
    // No grid hairline path in borderless grid export (only the axis/footer <line> elements remain)
    expect(darkSvg).not.toContain(`fill="none" stroke="${getMultiplesExportPalette(false).gridLine}"`);

    const lightCalScene = computeExportScene({
      dataset: sliced,
      renderer: heatmapCellRenderer,
      layout: "calendar",
      calCols: 2,
      width: 1600,
    });
    expect(lightCalScene.monthHeaders[0]?.cellGap).toBe(0);
    expect(lightCalScene.stackedAxis).toBeUndefined();
    expect(lightCalScene.cells.every((c) => c.width == null && c.height == null)).toBe(true);
    expect(lightCalScene.cells.every((c) => c.showDayNum === false)).toBe(true);

    const coronaGridScene = computeExportScene({
      dataset: sliced,
      renderer: coronagraphCellRenderer,
      layout: "grid",
      calCols: 1,
      gridZoom: 2,
      width: 1280,
    });
    expect(coronaGridScene.stackedAxis).toBeUndefined();
    expect(coronaGridScene.effectiveCols).toBeGreaterThan(1);
    expect(coronaGridScene.cells.every((c) => c.width == null && c.height == null)).toBe(true);

    const lightCalSvg = buildPosterSvgString({
      dataset: sliced,
      renderer: heatmapCellRenderer,
      layout: "calendar",
      calCols: 2,
      isLight: true,
    });
    expect(lightCalSvg).toContain("HEATMAP");
    expect(lightCalSvg).toContain(HEAT_RAMP_LIGHT[0]);
    expect(lightCalSvg).not.toContain("bv-mult-export-stack-axis");

    expect(
      buildMultiplesExportFilename({
        rendererId: heatmapCellRenderer.id,
        dataset: sliced,
        layout: "grid",
        calCols: 1,
        gridZoom: 2,
        isLight: false,
        kind: "poster",
        ext: "svg",
      }),
    ).toBe("buzz-small-multiples-heatmap-grid-z2-dark-poster-2026-03-01-to-2026-03-14.svg");

    const scene = computeExportScene({
      dataset: sliced,
      renderer: heatmapCellRenderer,
      layout: "grid",
      calCols: 1,
      gridZoom: 3,
      width: 1280,
    });
    expect(scene.detailTier).toBe(3);
    expect(scene.effectiveCols).toBe(1);
    expect(scene.stackedAxis?.ticks.map((t) => t.label)).toEqual(["00", "06", "12", "18", "24"]);
    expect(scene.cells).toHaveLength(sliced.days.length);
    expect(scene.cells.every((c) => c.width === scene.gridBounds?.width && c.height === 24)).toBe(true);
    expect(scene.cells[1].y - scene.cells[0].y).toBe(24);
    const compactScene = computeExportScene({
      dataset: sliced,
      renderer: heatmapCellRenderer,
      layout: "grid",
      calCols: 1,
      gridZoom: 0,
      width: 1280,
    });
    expect(compactScene.cells[0].height).toBe(4);
    const canvas = document.createElement("canvas");
    canvas.width = scene.width;
    canvas.height = scene.height;
    const ctx = canvas.getContext("2d")!;
    expect(() =>
      drawExportSceneToCanvas(ctx, scene, {
        dataset: sliced,
        renderer: heatmapCellRenderer,
        palette: getMultiplesExportPalette(false),
      }),
    ).not.toThrow();

    expect(() =>
      drawFlipbookFrame(ctx, {
        size: 960,
        dayIndex: 0,
        dataset: sliced,
        renderer: heatmapCellRenderer,
        palette: getMultiplesExportPalette(true),
        hatchPattern: null,
      }),
    ).not.toThrow();

    // Live UI: legacy pref migration, fixed resolution across zoom levels, hover-only cal days, and 5m Inspector
    const listSpy = vi.spyOn(dayHistory, "list").mockReturnValue(sampleDays);
    const subSpy = vi.spyOn(dayHistory, "subscribe").mockImplementation(() => () => {});
    const todayStore = getTodayStore(relayObserver);
    todayStore.reset();
    const todayEnsureSpy = vi.spyOn(todayStore, "ensure").mockResolvedValue(undefined);
    const origProgress = { ...dayHistory.progress };
    dayHistory.progress = {
      phase: "done",
      daysDone: sampleDays.length,
      daysWanted: sampleDays.length,
      eventsFetched: 0,
      first: sampleDays[0].start,
      frontierSec: sampleDays[0].start,
    };

    const Host = () => {
      const [controls, setControls] = React.useState<React.ReactNode>(null);
      return React.createElement(
        "div",
        { className: "buzz-vizz", "data-bv-theme": "dark" },
        React.createElement("div", { className: "test-toolbar" }, controls),
        React.createElement(SmallMultiplesVignette, {
          observer: relayObserver,
          onControls: setControls,
        }),
      );
    };

    try {
      // Legacy "histogram" preference migrates automatically to "heatmap"
      window.localStorage?.setItem("buzz-vizz:pref:multiples-renderer", "histogram");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-range");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-layout");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-grid-zoom");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-cal-cols");
      const view = render(React.createElement(Host));

      const root = view.container.querySelector(".bv-mult-root");
      expect(root?.getAttribute("data-renderer")).toBe("heatmap");
      expect(root?.classList.contains("is-full-bleed")).toBe(true);
      expect(root?.classList.contains("is-borderless")).toBe(true);
      expect(root?.classList.contains("is-hover-cal-days")).toBe(true);
      expect(view.container.querySelector(".bv-mult-swatch.is-heat-scale")).toBeTruthy();

      // Heatmap Grid renders stacked 1-day-per-row 5m strips onto pixel-snapped Retina <canvas> bands
      // while zoom controls purely drive row height (4/8/14/24px) without shifting resolution.
      const wall = view.container.querySelector(".bv-mult-wall-canvas");
      expect(wall).toBeTruthy();
      expect(wall?.classList.contains("is-stacked")).toBe(true);
      expect(wall?.getAttribute("data-stack-rows")).toBe(String(sampleDays.length));
      expect(view.container.querySelector(".bv-mult-stack-axis")).toBeTruthy();
      expect(view.container.querySelectorAll("canvas.bv-mult-quilt-canvas").length).toBeGreaterThanOrEqual(1);
      expect(view.container.querySelector(".bv-mult-cell-svg")).toBeNull();
      expect(view.container.querySelector(".bv-mult-key-res")?.textContent).toBe("5m");
      expect(wall?.getAttribute("data-zoom")).toBe("2");
      expect(wall?.getAttribute("data-heat-res")).toBe("5m");
      expect((view.container.querySelector(".bv-mult-stack-body") as HTMLElement | null)?.style.height).toBe(`${sampleDays.length * 14}px`);

      const zoomInBtn = view.getByRole("button", { name: "Zoom in" });
      const zoomOutBtn = view.getByRole("button", { name: "Zoom out" });
      fireEvent.click(zoomInBtn);
      expect(view.container.querySelector(".bv-mult-wall-canvas")?.getAttribute("data-zoom")).toBe("3");
      expect((view.container.querySelector(".bv-mult-stack-body") as HTMLElement | null)?.style.height).toBe(`${sampleDays.length * 24}px`);
      expect(view.container.querySelector(".bv-mult-key-res")?.textContent).toBe("5m");
      expect(view.container.querySelector(".bv-mult-wall-canvas")?.getAttribute("data-heat-res")).toBe("5m");

      fireEvent.click(zoomOutBtn); // zoom 2
      fireEvent.click(zoomOutBtn); // zoom 1
      expect(view.container.querySelector(".bv-mult-wall-canvas")?.getAttribute("data-zoom")).toBe("1");
      expect((view.container.querySelector(".bv-mult-stack-body") as HTMLElement | null)?.style.height).toBe(`${sampleDays.length * 8}px`);
      expect(view.container.querySelector(".bv-mult-key-res")?.textContent).toBe("5m");
      fireEvent.click(zoomOutBtn); // zoom 0
      expect(view.container.querySelector(".bv-mult-wall-canvas")?.getAttribute("data-zoom")).toBe("0");
      expect((view.container.querySelector(".bv-mult-stack-body") as HTMLElement | null)?.style.height).toBe(`${sampleDays.length * 4}px`);
      expect(view.container.querySelector(".bv-mult-key-res")?.textContent).toBe("5m");

      // Calendar layout uses pixel-snapped <canvas> per month with hover-only day numbers;
      // zooming steps cols (1 -> 2 -> 3 -> 4) while keeping resolution fixed at 5m
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-cal-cols");
      fireEvent.click(view.getByRole("button", { name: "Calendar" }));
      expect(view.container.querySelector(".bv-mult-cal-canvas-wrap")).toBeTruthy();
      expect(view.container.querySelectorAll(".bv-mult-cal-canvas-wrap canvas.bv-mult-quilt-canvas").length).toBeGreaterThanOrEqual(1);
      expect(view.container.querySelectorAll(".bv-mult-cal-day").length).toBeGreaterThan(0);
      expect(view.container.querySelector(".bv-mult-cal")?.getAttribute("data-cols")).toBe("1");
      expect(view.container.querySelector(".bv-mult-cal-canvas-wrap")?.getAttribute("data-heat-res")).toBe("5m");
      fireEvent.click(view.getByRole("button", { name: "Zoom out" }));
      expect(view.container.querySelector(".bv-mult-cal")?.getAttribute("data-cols")).toBe("2");
      expect(view.container.querySelector(".bv-mult-cal-canvas-wrap")?.getAttribute("data-heat-res")).toBe("5m");
      fireEvent.click(view.getByRole("button", { name: "Zoom out" }));
      expect(view.container.querySelector(".bv-mult-cal")?.getAttribute("data-cols")).toBe("3");
      expect(view.container.querySelector(".bv-mult-cal-canvas-wrap")?.getAttribute("data-heat-res")).toBe("5m");
      fireEvent.click(view.getByRole("button", { name: "Zoom out" }));
      expect(view.container.querySelector(".bv-mult-cal")?.getAttribute("data-cols")).toBe("4");
      expect(view.container.querySelector(".bv-mult-cal-canvas-wrap")?.getAttribute("data-heat-res")).toBe("5m");

      // Flipbook locks to finest 5m resolution
      fireEvent.click(view.getByRole("button", { name: "Flipbook" }));
      expect(view.container.querySelector(".bv-mult-key-res")?.textContent).toBe("5m");
      expect(view.container.querySelector(".bv-mult-flip-canvas")).toBeTruthy();
      fireEvent.click(view.getByRole("button", { name: "Grid" }));

      // Mixed dataset (one legacy 15m row + modern 5m rows) keeps 5m for modern days instead of downgrading all
      const mixedRows = sampleDays.map((r, idx) =>
        idx === 0 ? { start: r.start, human: r.human, agent: r.agent, total: r.total, humans: r.humans, agents: r.agents } : r,
      );
      const mixedDs = buildMultiplesDataset(mixedRows, null, {
        nowSec: Math.floor(new Date(2026, 2, 20, 12, 0, 0, 0).getTime() / 1000),
      });
      expect(mixedDs.hasFineSlots).toBe(true);
      expect(buildHeatmapGrid(mixedDs.days[0], mixedDs, "shared", 3).spec.id).toBe("15m");
      expect(buildHeatmapGrid(mixedDs.days[mixedDs.days.length - 1], mixedDs, "shared", 3).spec.id).toBe("5m");

      // Hover border is removed and container queries never override user-selected Calendar zoom columns
      const styleText = Array.from(document.querySelectorAll("style"))
        .map((s) => s.textContent ?? "")
        .join("\n");
      expect(styleText).not.toContain(".bv-mult-cell:not(.none):hover::after");
      const containerBlocks = styleText.match(/@container bv-shell[\s\S]*?\n\}/g) ?? [];
      for (const block of containerBlocks) {
        expect(block).not.toContain("grid-template-columns");
      }

      // Switch to Coronagraph and back to Heatmap to verify persistence
      fireEvent.click(view.getByRole("button", { name: "Coronagraph" }));
      expect(window.localStorage?.getItem("buzz-vizz:pref:multiples-renderer")).toBe("coronagraph");
      fireEvent.click(view.getByRole("button", { name: "Heatmap" }));
      expect(window.localStorage?.getItem("buzz-vizz:pref:multiples-renderer")).toBe("heatmap");

      // Click the last day cell to open Day Inspector: renders at 5m resolution with pure kind: 9 metrics
      const cells = view.container.querySelectorAll<HTMLButtonElement>(".bv-mult-cell.wall");
      fireEvent.click(cells[cells.length - 1]);
      expect(view.container.querySelector(".bv-mult-detail-svg")?.getAttribute("data-heat-res")).toBe("5m");
      expect(view.container.querySelector(".bv-heat-detail-peak")).toBeTruthy();
      expect(view.container.textContent).toContain("Chat messages (kind: 9)");
      expect(view.container.textContent).toContain("Active 5m blocks");
      expect(view.container.textContent).not.toContain("Dashed outline:");

      view.unmount();
    } finally {
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-renderer");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-range");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-layout");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-grid-zoom");
      window.localStorage?.removeItem("buzz-vizz:pref:multiples-cal-cols");
      listSpy.mockRestore();
      subSpy.mockRestore();
      todayEnsureSpy.mockRestore();
      dayHistory.progress = origProgress;
    }
  });

  it("records Flipbook Reel sequentially at 30fps CFR with 1:1 synced audio thumps and zero dropped cards even under OS stalls", async () => {
    const { buildMultiplesDataset } = await import("./art-multiples-model");
    const { heatmapCellRenderer } = await import("./art-multiples-renderers");
    const { recordMultiplesFlipbookReel } = await import("./art-multiples-export");
    const { FINE_SLOTS, SLOTS } = await import("./art-drafting-history");

    const dayCount = 8;
    const sampleDays = Array.from({ length: dayCount }, (_, idx) => {
      const start = Math.floor(new Date(2026, 2, idx + 1, 0, 0, 0, 0).getTime() / 1000);
      const human5m = new Uint16Array(FINE_SLOTS);
      const agent5m = new Uint16Array(FINE_SLOTS);
      const human = new Uint16Array(SLOTS);
      const agent = new Uint16Array(SLOTS);
      human5m[120] = 5 + idx;
      human[40] = 5 + idx;
      return { start, human, agent, human5m, agent5m, total: 5 + idx, humans: [1], agents: [] };
    });
    const ds = buildMultiplesDataset(sampleDays, null, {
      nowSec: Math.floor(new Date(2026, 2, 15, 12, 0, 0, 0).getTime() / 1000),
    });

    const drawnDayKeys: string[] = [];
    const trackedRenderer = {
      ...heatmapCellRenderer,
      drawCanvasCell: (ctx: Parameters<typeof heatmapCellRenderer.drawCanvasCell>[0]) => {
        drawnDayKeys.push(ctx.day.dayKey);
        heatmapCellRenderer.drawCanvasCell(ctx);
      },
    };

    let virtualNow = 0;
    let rafCalls = 0;
    let frameRequests = 0;
    const thumpStartTimesSec: number[] = [];

    const origMediaRecorder = (globalThis as Record<string, unknown>).MediaRecorder;
    const origMediaStream = (globalThis as Record<string, unknown>).MediaStream;
    const origAudioCtx = (window as unknown as Record<string, unknown>).AudioContext;
    const origOfflineAudioCtx = (window as unknown as Record<string, unknown>).OfflineAudioContext;
    const origCaptureStream = HTMLCanvasElement.prototype.captureStream;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;

    try {
      class MockMediaStream {
        private tracks: Array<{ kind: string; stop: () => void; requestFrame?: () => void }>;
        constructor(tracks: Array<{ kind: string; stop: () => void; requestFrame?: () => void }> = []) {
          this.tracks = tracks;
        }
        getTracks() {
          return this.tracks;
        }
        getVideoTracks() {
          return this.tracks.filter((t) => t.kind === "video");
        }
        getAudioTracks() {
          return this.tracks.filter((t) => t.kind === "audio");
        }
      }

      class MockMediaRecorder {
        static isTypeSupported = () => true;
        state = "inactive";
        onstart: (() => void) | null = null;
        onstop: (() => void) | null = null;
        onerror: (() => void) | null = null;
        ondataavailable: ((ev: { data: Blob }) => void) | null = null;
        start() {
          this.state = "recording";
          queueMicrotask(() => this.onstart?.());
        }
        stop() {
          if (this.state === "inactive") return;
          this.state = "inactive";
          this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: "video/mp4" }) });
          this.onstop?.();
        }
      }

      class MockAudioContext {
        state = "running";
        sampleRate = 48000;
        get currentTime() {
          return Math.max(0.05, virtualNow / 1000);
        }
        resume = async () => {};
        close = async () => {};
        createMediaStreamDestination() {
          return { stream: new MockMediaStream([{ kind: "audio", stop() {} }]) };
        }
        createBiquadFilter() {
          return {
            type: "lowpass",
            frequency: { value: 0, setValueAtTime() {} },
            Q: { value: 0, setValueAtTime() {} },
            connect() {},
          };
        }
        createGain() {
          return {
            gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
            connect() {},
          };
        }
        createOscillator() {
          let isKeepalive = true;
          return {
            type: "sine",
            frequency: {
              value: 0,
              setValueAtTime() {
                isKeepalive = false;
              },
              exponentialRampToValueAtTime() {},
            },
            connect() {},
            start(when?: number) {
              if (!isKeepalive && typeof when === "number") {
                thumpStartTimesSec.push(when);
              }
            },
            stop() {},
          };
        }
        createBuffer(_ch: number, len: number) {
          const data = new Float32Array(len);
          return { getChannelData: () => data };
        }
        createBufferSource() {
          return {
            buffer: null as unknown,
            connect() {},
            start() {},
            stop() {},
          };
        }
      }

      (globalThis as Record<string, unknown>).MediaStream = MockMediaStream;
      (globalThis as Record<string, unknown>).MediaRecorder = MockMediaRecorder;
      (window as unknown as Record<string, unknown>).AudioContext = MockAudioContext;
      (window as unknown as Record<string, unknown>).OfflineAudioContext = undefined;
      HTMLCanvasElement.prototype.captureStream = (() =>
        new MockMediaStream([
          {
            kind: "video",
            stop() {},
            requestFrame() {
              frameRequests += 1;
            },
          },
        ])) as unknown as typeof HTMLCanvasElement.prototype.captureStream;

      globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
        rafCalls += 1;
        // Inject a severe 220ms OS stall mid-reel to prove cards are NEVER skipped!
        const stepMs = rafCalls === 180 ? 220 : 16.6667;
        virtualNow += stepMs;
        const ts = virtualNow;
        queueMicrotask(() => cb(ts));
        return rafCalls;
      }) as typeof globalThis.requestAnimationFrame;
      globalThis.cancelAnimationFrame = () => {};

      let lastProgress = 0;
      const result = await recordMultiplesFlipbookReel({
        dataset: ds,
        renderer: trackedRenderer,
        layout: "grid",
        calCols: 1,
        gridZoom: 2,
        isLight: false,
        onProgress: (p) => {
          lastProgress = p;
        },
      });

      expect(result.ext).toBe("mp4");
      expect(result.hasAudio).toBe(true);
      expect(result.blob.size).toBeGreaterThan(0);
      expect(lastProgress).toBe(1);

      // Every single day card was painted exactly once in strict chronological order (zero skipped cards!)
      expect(drawnDayKeys).toEqual(ds.days.map((d) => d.dayKey));
      // Exactly 1 audio thump per intro peel beat (4) + 1 per day card (8) = 12 total
      expect(thumpStartTimesSec).toHaveLength(4 + dayCount);
      for (let i = 1; i < thumpStartTimesSec.length; i++) {
        expect(thumpStartTimesSec[i] - thumpStartTimesSec[i - 1]).toBeGreaterThanOrEqual(0.065);
      }
      // Steady 30fps CFR blits captured well above minimum frame count across all scenes
      expect(frameRequests).toBeGreaterThanOrEqual(20 + 4 * 8 + dayCount * 3);
    } finally {
      (globalThis as Record<string, unknown>).MediaRecorder = origMediaRecorder;
      (globalThis as Record<string, unknown>).MediaStream = origMediaStream;
      (window as unknown as Record<string, unknown>).AudioContext = origAudioCtx;
      (window as unknown as Record<string, unknown>).OfflineAudioContext = origOfflineAudioCtx;
      HTMLCanvasElement.prototype.captureStream = origCaptureStream;
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });

  it("pre-renders one metronomic OfflineAudioContext soundtrack and locks 30fps video to it with zero 100ms/134ms gallop or skipped cards", async () => {
    const { buildMultiplesDataset } = await import("./art-multiples-model");
    const { heatmapCellRenderer } = await import("./art-multiples-renderers");
    const { FLIPBOOK_MIN_CARD_MS, recordMultiplesFlipbookReel } = await import("./art-multiples-export");
    const { FINE_SLOTS, SLOTS } = await import("./art-drafting-history");

    const dayCount = 30;
    const sampleDays = Array.from({ length: dayCount }, (_, idx) => {
      const start = Math.floor(new Date(2026, 2, idx + 1, 0, 0, 0, 0).getTime() / 1000);
      const human5m = new Uint16Array(FINE_SLOTS);
      const agent5m = new Uint16Array(FINE_SLOTS);
      const human = new Uint16Array(SLOTS);
      const agent = new Uint16Array(SLOTS);
      human5m[120] = 5 + idx;
      human[40] = 5 + idx;
      return { start, human, agent, human5m, agent5m, total: 5 + idx, humans: [1], agents: [] };
    });
    const ds = buildMultiplesDataset(sampleDays, null, {
      nowSec: Math.floor(new Date(2026, 3, 10, 12, 0, 0, 0).getTime() / 1000),
    });

    const drawnDays: Array<{ dayKey: string; atMs: number }> = [];
    let virtualNow = 0;
    const trackedRenderer = {
      ...heatmapCellRenderer,
      drawCanvasCell: (ctx: Parameters<typeof heatmapCellRenderer.drawCanvasCell>[0]) => {
        drawnDays.push({ dayKey: ctx.day.dayKey, atMs: virtualNow });
        heatmapCellRenderer.drawCanvasCell(ctx);
      },
    };

    let offlinePasses = 0;
    const offlineCueTimesSec: number[] = [];
    let liveSoundtrackStarts = 0;
    let liveOscillatorFlaps = 0;
    let recorderStartArg: unknown = "UNSET";
    let progressCalls = 0;
    let lastProgress = 0;

    const origMediaRecorder = (globalThis as Record<string, unknown>).MediaRecorder;
    const origMediaStream = (globalThis as Record<string, unknown>).MediaStream;
    const origAudioCtx = (window as unknown as Record<string, unknown>).AudioContext;
    const origOfflineAudioCtx = (window as unknown as Record<string, unknown>).OfflineAudioContext;
    const origCaptureStream = HTMLCanvasElement.prototype.captureStream;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;

    try {
      class MockMediaStream {
        private tracks: Array<{ kind: string; stop: () => void; requestFrame?: () => void }>;
        constructor(tracks: Array<{ kind: string; stop: () => void; requestFrame?: () => void }> = []) {
          this.tracks = tracks;
        }
        getTracks() {
          return this.tracks;
        }
        getVideoTracks() {
          return this.tracks.filter((t) => t.kind === "video");
        }
        getAudioTracks() {
          return this.tracks.filter((t) => t.kind === "audio");
        }
      }

      class MockMediaRecorder {
        static isTypeSupported = () => true;
        state = "inactive";
        onstart: (() => void) | null = null;
        onstop: (() => void) | null = null;
        onerror: (() => void) | null = null;
        ondataavailable: ((ev: { data: Blob }) => void) | null = null;
        start(timeslice?: number) {
          recorderStartArg = timeslice;
          this.state = "recording";
          queueMicrotask(() => this.onstart?.());
        }
        stop() {
          if (this.state === "inactive") return;
          this.state = "inactive";
          this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: "video/mp4" }) });
          this.onstop?.();
        }
      }

      class MockOfflineAudioContext {
        destination = {};
        sampleRate: number;
        length: number;
        constructor(_ch: number, length: number, sampleRate: number) {
          offlinePasses += 1;
          this.length = length;
          this.sampleRate = sampleRate;
        }
        createDynamicsCompressor() {
          return {
            threshold: { value: 0 },
            knee: { value: 0 },
            ratio: { value: 1 },
            attack: { value: 0 },
            release: { value: 0 },
            connect() {},
          };
        }
        createBiquadFilter() {
          return {
            type: "lowpass",
            frequency: { value: 0, setValueAtTime() {} },
            Q: { value: 0, setValueAtTime() {} },
            connect() {},
          };
        }
        createGain() {
          return {
            gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
            connect() {},
          };
        }
        createBuffer(_ch: number, len: number) {
          const data = new Float32Array(len);
          return { getChannelData: () => data };
        }
        createOscillator() {
          return {
            type: "sine",
            frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
            connect() {},
            start(when?: number) {
              if (typeof when === "number") offlineCueTimesSec.push(when);
            },
            stop() {},
          };
        }
        createBufferSource() {
          return { buffer: null as unknown, connect() {}, start() {}, stop() {} };
        }
        async startRendering() {
          return { duration: this.length / this.sampleRate, sampleRate: this.sampleRate };
        }
      }

      class MockAudioContext {
        state = "running";
        sampleRate = 48000;
        get currentTime() {
          // Hardware CoreAudio clock advances monotonically from 0.100s alongside virtualNow
          return 0.1 + virtualNow / 1000;
        }
        resume = async () => {};
        close = async () => {};
        createMediaStreamDestination() {
          return { stream: new MockMediaStream([{ kind: "audio", stop() {} }]) };
        }
        createDynamicsCompressor() {
          return {
            threshold: { value: 0 },
            knee: { value: 0 },
            ratio: { value: 1 },
            attack: { value: 0 },
            release: { value: 0 },
            connect() {},
          };
        }
        createBiquadFilter() {
          return {
            type: "lowpass",
            frequency: { value: 0, setValueAtTime() {} },
            Q: { value: 0, setValueAtTime() {} },
            connect() {},
          };
        }
        createGain() {
          return {
            gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
            connect() {},
          };
        }
        createOscillator() {
          let isKeepalive = true;
          return {
            type: "sine",
            frequency: {
              value: 0,
              setValueAtTime() {
                isKeepalive = false;
              },
              exponentialRampToValueAtTime() {},
            },
            connect() {},
            start() {
              if (!isKeepalive) liveOscillatorFlaps += 1;
            },
            stop() {},
          };
        }
        createBuffer(_ch: number, len: number) {
          const data = new Float32Array(len);
          return { getChannelData: () => data };
        }
        createBufferSource() {
          return {
            buffer: null as unknown,
            connect() {},
            start() {
              liveSoundtrackStarts += 1;
            },
            stop() {},
          };
        }
      }

      (globalThis as Record<string, unknown>).MediaStream = MockMediaStream;
      (globalThis as Record<string, unknown>).MediaRecorder = MockMediaRecorder;
      (window as unknown as Record<string, unknown>).AudioContext = MockAudioContext;
      (window as unknown as Record<string, unknown>).OfflineAudioContext = MockOfflineAudioContext;
      HTMLCanvasElement.prototype.captureStream = (() =>
        new MockMediaStream([{ kind: "video", stop() {}, requestFrame() {} }])) as unknown as typeof HTMLCanvasElement.prototype.captureStream;

      let rafCalls = 0;
      globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
        rafCalls += 1;
        // Realistic 120Hz ProMotion cadence with +/-1.2ms jitter + one 220ms OS stall mid-cruise
        const jitter = ((rafCalls % 5) - 2) * 0.6;
        const stepMs = rafCalls === 620 ? 220 : 8.3333 + jitter;
        virtualNow += stepMs;
        const ts = virtualNow;
        queueMicrotask(() => cb(ts));
        return rafCalls;
      }) as typeof globalThis.requestAnimationFrame;
      globalThis.cancelAnimationFrame = () => {};

      const result = await recordMultiplesFlipbookReel({
        dataset: ds,
        renderer: trackedRenderer,
        layout: "grid",
        calCols: 1,
        gridZoom: 2,
        isLight: false,
        onProgress: (p) => {
          progressCalls += 1;
          lastProgress = p;
        },
      });

      expect(result.ext).toBe("mp4");
      expect(result.hasAudio).toBe(true);
      expect(lastProgress).toBe(1);
      // No timeslice passed to MediaRecorder.start() (avoids periodic main-thread Blob flushes)
      expect(recorderStartArg).toBeUndefined();
      // Single OfflineAudioContext pass renders all 4 intro peel beats + 30 day cards cleanly
      expect(offlinePasses).toBe(1);
      expect(offlineCueTimesSec).toHaveLength(4 + dayCount);
      // Played via ONE AudioBufferSourceNode on the real-time CoreAudio thread (zero live JS thumps)
      expect(liveSoundtrackStarts).toBe(1);
      expect(liveOscillatorFlaps).toBe(0);

      // Every single cruise audio cue is mathematically metronomic at 100.0ms (zero 134ms gallop!)
      for (let i = 9; i <= 27; i++) {
        const dtMs = (offlineCueTimesSec[i] - offlineCueTimesSec[i - 1]) * 1000;
        expect(dtMs).toBeCloseTo(FLIPBOOK_MIN_CARD_MS, 2);
      }

      // Every single day card rendered in exact chronological order despite the 220ms OS stall
      expect(drawnDays.map((d) => d.dayKey)).toEqual(ds.days.map((d) => d.dayKey));
      // Un-stalled cruise visual transitions stay locked at ~100ms (never alternating to 134ms)
      const earlyCruiseVisualDts: number[] = [];
      for (let i = 6; i <= 12; i++) {
        earlyCruiseVisualDts.push(drawnDays[i].atMs - drawnDays[i - 1].atMs);
      }
      for (const dt of earlyCruiseVisualDts) {
        expect(dt).toBeGreaterThanOrEqual(85);
        expect(dt).toBeLessThanOrEqual(115);
      }

      // Progress callbacks are cleanly throttled (far below 30Hz frame count)
      expect(progressCalls).toBeLessThanOrEqual(55);
    } finally {
      (globalThis as Record<string, unknown>).MediaRecorder = origMediaRecorder;
      (globalThis as Record<string, unknown>).MediaStream = origMediaStream;
      (window as unknown as Record<string, unknown>).AudioContext = origAudioCtx;
      (window as unknown as Record<string, unknown>).OfflineAudioContext = origOfflineAudioCtx;
      HTMLCanvasElement.prototype.captureStream = origCaptureStream;
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });

  it("extracts AAC AudioSpecificConfig from Safari ES_Descriptor and muxes fast-start ISO-BMFF MP4", async () => {
    const { buildAacAudioSpecificConfig, extractAudioSpecificConfig, muxMp4 } = await import("./art-mp4-muxer");

    // Raw 2-byte ASC (Chromium format): 48kHz stereo AAC-LC -> 0x11 0x90
    const builtAsc = buildAacAudioSpecificConfig(48_000, 2);
    expect(Array.from(builtAsc)).toEqual([0x11, 0x90]);
    expect(Array.from(extractAudioSpecificConfig(new Uint8Array([0x11, 0x90]), 48_000, 2))).toEqual([0x11, 0x90]);

    // Safari / WKWebView full ISO 14496-1 ES_Descriptor wrapping 0x11 0x90
    const safariEsds = new Uint8Array([
      0x03, 0x80, 0x80, 0x80, 0x22, 0x00, 0x00, 0x00,
      0x04, 0x80, 0x80, 0x80, 0x14, 0x40, 0x15, 0x00, 0x18, 0x00,
      0x00, 0x01, 0xf4, 0x00, 0x00, 0x01, 0xf4, 0x00,
      0x05, 0x80, 0x80, 0x80, 0x02, 0x11, 0x90,
      0x06, 0x80, 0x80, 0x80, 0x01, 0x02,
    ]);
    expect(Array.from(extractAudioSpecificConfig(safariEsds, 48_000, 2))).toEqual([0x11, 0x90]);
    expect(Array.from(extractAudioSpecificConfig(undefined, 48_000, 2))).toEqual([0x11, 0x90]);

    // Mux 3 H.264 samples + 2 AAC samples with priming edit list
    const v0 = new Uint8Array([0x00, 0x00, 0x00, 0x02, 0x65, 0x88]);
    const v1 = new Uint8Array([0x00, 0x00, 0x00, 0x02, 0x41, 0x9a]);
    const v2 = new Uint8Array([0x00, 0x00, 0x00, 0x02, 0x41, 0x9b]);
    const a0 = new Uint8Array([0x21, 0x10, 0x04, 0x60]);
    const a1 = new Uint8Array([0x21, 0x10, 0x04, 0x61]);
    const fakeAvcC = new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x02, 0x67, 0x64, 0x01, 0x00, 0x02, 0x68, 0xee]);

    const bytes = muxMp4({
      width: 960,
      height: 960,
      videoTimescale: 90_000,
      videoDescription: fakeAvcC,
      videoSamples: [
        { data: v0, isKey: true, durationTicks: 3000 },
        { data: v1, isKey: false, durationTicks: 3000 },
        { data: v2, isKey: false, durationTicks: 3000 },
      ],
      audioSampleRate: 48_000,
      audioChannels: 2,
      audioBitrate: 128_000,
      audioDescription: safariEsds,
      audioSamples: [
        { data: a0, isKey: true, durationTicks: 1024 },
        { data: a1, isKey: true, durationTicks: 1024 },
      ],
      audioPrimingSamples: 2112,
    });

    // Top-level boxes must be fast-start: ftyp -> moov -> mdat covering exact byteLength
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const readType = (off: number) =>
      String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);

    const topBoxes: Array<{ type: string; offset: number; size: number }> = [];
    let pos = 0;
    while (pos < bytes.byteLength) {
      const size = view.getUint32(pos, false);
      topBoxes.push({ type: readType(pos + 4), offset: pos, size });
      pos += size;
    }
    expect(pos).toBe(bytes.byteLength);
    expect(topBoxes.map((b) => b.type)).toEqual(["ftyp", "moov", "mdat"]);

    // Verify essential codec/color/edit-list boxes exist inside moov
    const moovSlice = bytes.subarray(topBoxes[1].offset, topBoxes[1].offset + topBoxes[1].size);
    const moovAscii = Array.from(moovSlice, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");
    for (const boxName of ["mvhd", "avc1", "avcC", "colr", "stss", "mp4a", "esds", "edts", "elst"]) {
      expect(moovAscii).toContain(boxName);
    }

    // Verify mdat starts with exact concatenated video + audio payloads
    const mdatDataStart = topBoxes[2].offset + 8;
    expect(Array.from(bytes.subarray(mdatDataStart, mdatDataStart + v0.byteLength))).toEqual(Array.from(v0));
    const a0Start = mdatDataStart + v0.byteLength + v1.byteLength + v2.byteLength;
    expect(Array.from(bytes.subarray(a0Start, a0Start + a0.byteLength))).toEqual(Array.from(a0));
  });

  it("uses deterministic WebCodecs offline H.264+AAC encoding when available for exact 30fps CFR flipbooks", async () => {
    const { buildMultiplesDataset } = await import("./art-multiples-model");
    const { heatmapCellRenderer } = await import("./art-multiples-renderers");
    const { FLIPBOOK_EXPORT_FPS, FLIPBOOK_MIN_CARD_MS, recordMultiplesFlipbookReel } = await import("./art-multiples-export");
    const { FINE_SLOTS, SLOTS } = await import("./art-drafting-history");

    const dayCount = 24;
    const sampleDays = Array.from({ length: dayCount }, (_, idx) => {
      const start = Math.floor(new Date(2026, 6, idx + 1, 0, 0, 0, 0).getTime() / 1000);
      const human5m = new Uint16Array(FINE_SLOTS);
      const agent5m = new Uint16Array(FINE_SLOTS);
      const human = new Uint16Array(SLOTS);
      const agent = new Uint16Array(SLOTS);
      human5m[120] = 5 + idx;
      human[40] = 5 + idx;
      return { start, human, agent, human5m, agent5m, total: 5 + idx, humans: [1], agents: [] };
    });
    const ds = buildMultiplesDataset(sampleDays, null, {
      nowSec: Math.floor(new Date(2026, 7, 10, 12, 0, 0, 0).getTime() / 1000),
    });
    const paintedDays: string[] = [];
    const trackedRenderer = {
      ...heatmapCellRenderer,
      drawCanvasCell: (ctx: Parameters<typeof heatmapCellRenderer.drawCanvasCell>[0]) => {
        paintedDays.push(ctx.day.dayKey);
        heatmapCellRenderer.drawCanvasCell(ctx);
      },
    };

    const g = globalThis as Record<string, unknown>;
    const w = window as unknown as Record<string, unknown>;
    const origVideoEncoder = g.VideoEncoder;
    const origVideoFrame = g.VideoFrame;
    const origAudioEncoder = g.AudioEncoder;
    const origAudioData = g.AudioData;
    const origOfflineAudioCtx = w.OfflineAudioContext;
    const origMediaRecorder = g.MediaRecorder;
    const origRaf = globalThis.requestAnimationFrame;

    const encodedVideoTimestampsUs: number[] = [];
    const encodedAudioFrames: number[] = [];
    const offlineCueTimesSec: number[] = [];
    let mediaRecorderCalled = false;
    let rafCalled = false;
    let lastProgress = 0;

    try {
      class MockVideoFrame {
        timestamp: number;
        duration: number;
        constructor(_src: unknown, init: { timestamp: number; duration: number }) {
          this.timestamp = init.timestamp;
          this.duration = init.duration;
        }
        close() {}
      }

      class MockVideoEncoder {
        static async isConfigSupported() {
          return { supported: true };
        }
        encodeQueueSize = 0;
        private onOutput: (chunk: { type: string; byteLength: number; copyTo: (dst: Uint8Array) => void }, meta?: { decoderConfig?: { description?: Uint8Array } }) => void;
        private sentMeta = false;
        constructor(init: { output: MockVideoEncoder["onOutput"] }) {
          this.onOutput = init.output;
        }
        configure() {}
        encode(frame: MockVideoFrame, opts?: { keyFrame?: boolean }) {
          encodedVideoTimestampsUs.push(frame.timestamp);
          const payload = new Uint8Array([0x00, 0x00, 0x00, 0x02, opts?.keyFrame ? 0x65 : 0x41, encodedVideoTimestampsUs.length & 0xff]);
          const meta = this.sentMeta
            ? undefined
            : {
                decoderConfig: {
                  description: new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x02, 0x67, 0x64, 0x01, 0x00, 0x02, 0x68, 0xee]),
                },
              };
          this.sentMeta = true;
          this.onOutput(
            {
              type: opts?.keyFrame ? "key" : "delta",
              byteLength: payload.byteLength,
              copyTo: (dst) => dst.set(payload),
            },
            meta,
          );
        }
        async flush() {}
        close() {}
      }

      class MockAudioData {
        numberOfFrames: number;
        constructor(init: { numberOfFrames: number }) {
          this.numberOfFrames = init.numberOfFrames;
        }
        close() {}
      }

      class MockAudioEncoder {
        static async isConfigSupported() {
          return { supported: true };
        }
        private onOutput: (chunk: { byteLength: number; copyTo: (dst: Uint8Array) => void }, meta?: { decoderConfig?: { description?: Uint8Array } }) => void;
        private sentMeta = false;
        private bufferedSamples = 0;
        constructor(init: { output: MockAudioEncoder["onOutput"] }) {
          this.onOutput = init.output;
        }
        configure() {}
        encode(data: MockAudioData) {
          encodedAudioFrames.push(data.numberOfFrames);
          this.bufferedSamples += data.numberOfFrames;
          while (this.bufferedSamples >= 1024) {
            this.bufferedSamples -= 1024;
            this.emitAacFrame();
          }
        }
        private emitAacFrame() {
          const payload = new Uint8Array([0x21, 0x10, 0x04, 0x60]);
          const meta = this.sentMeta
            ? undefined
            : {
                decoderConfig: {
                  description: new Uint8Array([0x11, 0x90]),
                },
              };
          this.sentMeta = true;
          this.onOutput({ byteLength: payload.byteLength, copyTo: (dst) => dst.set(payload) }, meta);
        }
        async flush() {
          if (this.bufferedSamples > 0) {
            this.bufferedSamples = 0;
            this.emitAacFrame();
          }
        }
        close() {}
      }

      class MockOfflineAudioContext {
        sampleRate: number;
        length: number;
        numberOfChannels: number;
        destination = {};
        constructor(ch: number, len: number, sr: number) {
          this.numberOfChannels = ch;
          this.length = len;
          this.sampleRate = sr;
        }
        createBiquadFilter() {
          return {
            type: "bandpass",
            frequency: { value: 0, setValueAtTime() {} },
            Q: { value: 0, setValueAtTime() {} },
            connect() {},
          };
        }
        createGain() {
          return {
            gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
            connect() {},
          };
        }
        createOscillator() {
          return {
            type: "triangle",
            frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
            connect() {},
            start(when: number) {
              offlineCueTimesSec.push(when);
            },
            stop() {},
          };
        }
        createBuffer(_ch: number, len: number) {
          const data = new Float32Array(len);
          return { getChannelData: () => data };
        }
        createBufferSource() {
          return { buffer: null as unknown, connect() {}, start() {}, stop() {} };
        }
        async startRendering() {
          const left = new Float32Array(this.length);
          const right = new Float32Array(this.length);
          return {
            sampleRate: this.sampleRate,
            length: this.length,
            numberOfChannels: 2,
            getChannelData: (c: number) => (c === 0 ? left : right),
          };
        }
      }

      g.VideoEncoder = MockVideoEncoder;
      g.VideoFrame = MockVideoFrame;
      g.AudioEncoder = MockAudioEncoder;
      g.AudioData = MockAudioData;
      w.OfflineAudioContext = MockOfflineAudioContext;
      g.MediaRecorder = class {
        static isTypeSupported() {
          return true;
        }
        constructor() {
          mediaRecorderCalled = true;
        }
      };
      globalThis.requestAnimationFrame = (() => {
        rafCalled = true;
        return 0;
      }) as typeof globalThis.requestAnimationFrame;

      const result = await recordMultiplesFlipbookReel({
        dataset: ds,
        renderer: trackedRenderer,
        layout: "grid",
        calCols: 1,
        gridZoom: 2,
        isLight: false,
        onProgress: (p) => {
          lastProgress = p;
        },
      });

      expect(result.ext).toBe("mp4");
      expect(result.hasAudio).toBe(true);
      expect(lastProgress).toBe(1);
      // Must NOT fall back to live MediaRecorder or rAF when WebCodecs is available
      expect(mediaRecorderCalled).toBe(false);
      expect(rafCalled).toBe(false);
      // Every day card painted exactly once in chronological order
      expect(paintedDays).toEqual(ds.days.map((d) => d.dayKey));
      // Every video frame has exact constant 30fps timestamps (zero dropped/stuck frames)
      expect(encodedVideoTimestampsUs.length).toBeGreaterThan(dayCount * 3);
      for (let i = 0; i < encodedVideoTimestampsUs.length; i++) {
        expect(encodedVideoTimestampsUs[i]).toBe(Math.round((i * 1_000_000) / FLIPBOOK_EXPORT_FPS));
      }
      // Every audio cue (4 intro peel beats + 24 day cards) rendered cleanly, cruise at exact 100ms
      expect(offlineCueTimesSec).toHaveLength(4 + dayCount);
      for (let i = 9; i <= 20; i++) {
        const dtMs = (offlineCueTimesSec[i] - offlineCueTimesSec[i - 1]) * 1000;
        expect(dtMs).toBeCloseTo(FLIPBOOK_MIN_CARD_MS, 2);
      }
      expect(encodedAudioFrames.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);

      // Output Blob is a valid fast-start MP4 starting with ftyp
      const outBytes = new Uint8Array(await result.blob.arrayBuffer());
      expect(String.fromCharCode(outBytes[4], outBytes[5], outBytes[6], outBytes[7])).toBe("ftyp");
    } finally {
      g.VideoEncoder = origVideoEncoder;
      g.VideoFrame = origVideoFrame;
      g.AudioEncoder = origAudioEncoder;
      g.AudioData = origAudioData;
      w.OfflineAudioContext = origOfflineAudioCtx;
      g.MediaRecorder = origMediaRecorder;
      globalThis.requestAnimationFrame = origRaf;
    }
  });
});
