import type { Context, OpenTarget } from "@buzz/author";
import { bindReact, React } from "./react";
import { configureObserver } from "./observer";
import { mountStyles } from "./styles";
import { BuzzVizzPage, type BuzzVizzViewSnapshot } from "./BuzzVizzPage";
import { parseTraceInput } from "./art-connectome-model";

export const inject = ["react", "pages", "panels", "relay", "host", "conversation", "navigation"];

const DEFAULT_PLUGIN_ID = "xyz.block.buzz-vizz";
const PAGE_ID = "main";
const PANEL_TARGET = "buzz-vizz:panel";

const VIZZ_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><style>svg{color:#525252}@media (prefers-color-scheme:dark){svg{color:#c7c7c7}}</style><circle cx="12" cy="12" r="9" opacity="0.45"/><circle cx="12" cy="12" r="4.8" opacity="0.85"/><circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"/></svg>',
  );

function VizzIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6" opacity="0.45" />
      <circle cx="8" cy="8" r="3.2" opacity="0.8" />
      <circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function isOwnPageTarget(target: OpenTarget | undefined, pluginId: string): boolean {
  if (!target) return false;
  if (target.kind === "page") return target.pluginId === pluginId && target.pageId === PAGE_ID;
  const legacyOrPlugin = target as { kind?: string; pluginId?: string; pageId?: string };
  if (legacyOrPlugin.kind === "plugin") {
    return (
      legacyOrPlugin.pluginId === pluginId &&
      (legacyOrPlugin.pageId === undefined || legacyOrPlugin.pageId === PAGE_ID)
    );
  }
  return false;
}

function TraceMessageAction({
  message,
  open,
  close,
}: {
  message: { id: string; channelId?: string };
  open: (target: string) => boolean;
  close: () => void;
}) {
  React.useEffect(() => {
    const ch = message.channelId ? `?h=${encodeURIComponent(message.channelId)}` : "";
    open(`buzz-vizz:trace:${message.id}${ch}`);
    close();
  }, [message.id, message.channelId, open, close]);
  return null;
}

export function apply(ctx: Context) {
  bindReact(ctx.react);

  let lastReturnTarget: OpenTarget | null = null;
  let pendingFullPageView: BuzzVizzViewSnapshot | null = null;

  const resolvePluginId = (): string => {
    const pages = typeof ctx.pages?.snapshot === "function" ? ctx.pages.snapshot() : undefined;
    const registered = pages?.find((p) => p.component === BuzzVizzWorkspacePage);
    return registered?.pluginId ?? DEFAULT_PLUGIN_ID;
  };

  const rememberReturnTarget = (target: OpenTarget | undefined) => {
    if (!target || target.kind === "settings") return;
    if (isOwnPageTarget(target, resolvePluginId())) return;
    lastReturnTarget = target;
  };

  const openFullPage = (
    snapshot: BuzzVizzViewSnapshot,
    closeCompanion?: () => void,
  ) => {
    const nav = ctx.navigation;
    if (!nav || typeof nav.open !== "function") return;
    rememberReturnTarget(typeof nav.snapshot === "function" ? nav.snapshot()?.entry?.target : undefined);
    pendingFullPageView = snapshot;
    closeCompanion?.();
    void nav.open({
      version: 1,
      kind: "page",
      pluginId: resolvePluginId(),
      pageId: PAGE_ID,
    });
  };

  const closeFullPage = (entryId?: string) => {
    const nav = ctx.navigation;
    if (!nav) return;
    const snap = typeof nav.snapshot === "function" ? nav.snapshot() : undefined;
    const pluginId = resolvePluginId();
    const fallback: OpenTarget = lastReturnTarget ?? { version: 1, kind: "home" };
    const visitId = entryId ?? snap?.entry?.id;
    if (typeof nav.dismiss === "function") {
      nav.dismiss(
        visitId ? [visitId] : (target) => isOwnPageTarget(target, pluginId),
        fallback,
      );
      return;
    }
    if (snap?.canGoBack && typeof nav.back === "function") {
      nav.back();
      return;
    }
    if (typeof nav.open === "function") {
      void nav.open(fallback);
    }
  };

  function BuzzVizzWorkspacePage({
    navigation,
  }: {
    navigation?: { entryId?: string };
  }) {
    const [handoff] = React.useState<BuzzVizzViewSnapshot | null>(() => pendingFullPageView);
    React.useEffect(() => {
      if (handoff && pendingFullPageView === handoff) {
        pendingFullPageView = null;
      }
    }, [handoff]);

    const handleClose = ctx.navigation ? () => closeFullPage(navigation?.entryId) : undefined;

    return (
      <BuzzVizzPage
        initialVizId={handoff?.activeVizId ?? null}
        channelId={handoff?.channelId}
        channelName={handoff?.channelName}
        focusEventId={handoff?.focusEventId}
        onCloseFullPage={handleClose}
      />
    );
  }

  function BuzzVizzPanel({
    target,
    channelContext,
    context,
    close,
  }: {
    target?: string;
    channelContext?: { channelId?: string; channelName?: string };
    context?: { channelId?: string };
    close?: () => void;
  }) {
    const parsed = target ? parseTraceInput(target) : null;
    const channelId = parsed?.channelId ?? channelContext?.channelId ?? context?.channelId;
    const channelName = channelContext?.channelName;
    const focusEventId = parsed?.eventId;

    // Only close the shell companion panel before navigating to full page. Inside a channel
    // side-pane tab, close() triggers an async history dismissal that would race navigation.open;
    // navigating to the full-page view already unmounts the channel workspace cleanly.
    const isShellCompanion = !channelContext && !context;
    const handleOpenFullPage =
      ctx.navigation && typeof ctx.navigation.open === "function"
        ? (snapshot: BuzzVizzViewSnapshot) =>
            openFullPage(snapshot, isShellCompanion ? close : undefined)
        : undefined;

    return (
      <BuzzVizzPage
        compact
        channelId={channelId}
        channelName={channelName}
        focusEventId={focusEventId}
        onOpenFullPage={handleOpenFullPage}
      />
    );
  }

  ctx.effect(() => {
    const stopStyles = mountStyles();
    const stopObserver = configureObserver(ctx.relay, ctx.host, ctx.navigation);
    return () => {
      stopObserver();
      stopStyles();
      pendingFullPageView = null;
      lastReturnTarget = null;
    };
  });

  // Full-page workspace view: hidden from primary navigation so Buzz Vizz opens in
  // the side panel by default, and opened on demand via the side panel's Full page button.
  ctx.pages.register({
    id: PAGE_ID,
    title: "Buzz Vizz",
    icon: VIZZ_ICON,
    layout: "workspace",
    primary: false,
    component: BuzzVizzWorkspacePage,
  });

  ctx.effect(() => {
    const nav = ctx.navigation;
    const syncReturnTarget = () => {
      if (nav && typeof nav.snapshot === "function") {
        rememberReturnTarget(nav.snapshot()?.entry?.target);
      }
    };
    syncReturnTarget();
    const stopNav =
      nav && typeof nav.subscribe === "function" ? nav.subscribe(syncReturnTarget) : undefined;
    return () => {
      stopNav?.();
    };
  });

  // Default entry point: top-right shell launcher opens Buzz Vizz in a side panel,
  // and "Trace in Buzz Vizz" message actions open directly beside the conversation.
  ctx.panels.register({
    id: "vizz",
    title: "Buzz Vizz",
    launcher: {
      icon: VIZZ_ICON,
      target: PANEL_TARGET,
    },
    matches: (target) => target === PANEL_TARGET || target.startsWith("buzz-vizz:"),
    channelPlacement: "side",
    keepOpen: true,
    component: BuzzVizzPanel,
  });

  ctx.conversation?.registerMessageAction({
    id: "trace-message",
    title: "Trace in Buzz Vizz",
    icon: VizzIcon,
    matches: (message) => Boolean(message?.id),
    component: TraceMessageAction,
  });
}
