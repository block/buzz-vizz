import type { Context, OpenTarget } from "@buzz/author";
import { bindReact, React } from "./react";
import { configureObserver } from "./observer";
import { mountStyles } from "./styles";
import { BuzzVizzPage, type BuzzVizzViewSnapshot } from "./BuzzVizzPage";
import { parseTraceInput } from "./art-connectome-model";

export const inject = ["react", "pages", "panels", "relay", "host", "conversation", "navigation"];

const DEFAULT_PLUGIN_ID = "xyz.block.buzz-vizz";
const PLUGIN_NAME = "Buzz Vizz";
const PAGE_ID = "main";
const PANEL_TARGET = "buzz-vizz:panel";
const SCOPED_PANEL_PREFIX = "buzz-vizz-panel:";

export function isDevPluginId(pluginId: string | undefined): boolean {
  return Boolean(pluginId && /(?:^|[._-])dev(?:$|[._-])/i.test(pluginId));
}

export function formatPluginTitle(pluginId: string | undefined): string {
  return isDevPluginId(pluginId) ? `${PLUGIN_NAME} (dev)` : PLUGIN_NAME;
}

type ConversationTarget = Extract<OpenTarget, { kind: "conversation" }>;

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

  let disposed = false;
  let lastReturnTarget: OpenTarget | null = null;
  let pendingFullPageView: BuzzVizzViewSnapshot | null = null;
  let explicitFullPagePending = false;
  let explicitFullPageEntryId: string | null = null;
  let redirectToken = 0;

  const cancelPendingRedirect = () => {
    redirectToken++;
  };

  const resolvePluginId = (): string => {
    if (ctx.pluginOwner?.id) return ctx.pluginOwner.id;
    const pages = typeof ctx.pages?.snapshot === "function" ? ctx.pages.snapshot() : undefined;
    const registered = pages?.find((p) => p.component === BuzzVizzWorkspacePage);
    return registered?.pluginId ?? DEFAULT_PLUGIN_ID;
  };

  // Scope the default side-panel target to this plugin ID (without the shared "buzz-vizz:"
  // prefix) so sibling dev copies like Galaxy/Pulsar cannot hijack requestOpen().
  const resolvePanelTarget = (): string => `${SCOPED_PANEL_PREFIX}${resolvePluginId()}`;

  const rememberReturnTarget = (target: OpenTarget | undefined) => {
    if (!target || target.kind === "settings") return;
    if (isOwnPageTarget(target, resolvePluginId())) return;
    lastReturnTarget = target;
  };

  const redirectToConversationSidePanel = (convTarget: ConversationTarget) => {
    const nav = ctx.navigation;
    const panels = ctx.panels;
    if (!nav || typeof nav.open !== "function" || !panels || typeof panels.requestOpen !== "function") {
      return;
    }
    const token = ++redirectToken;
    const { detail: _detail, ...cleanTarget } = convTarget;
    void (async () => {
      const result = await nav.open(cleanTarget, { replace: true });
      if (disposed || token !== redirectToken) return;
      if (result?.status === "cancelled" || result?.status === "superseded") return;
      const tryOpenPanel = (attemptsLeft: number) => {
        if (disposed || token !== redirectToken) return;
        const opened = panels.requestOpen({
          target: resolvePanelTarget(),
          channelId: convTarget.channelId,
        });
        if (opened) return;
        if (attemptsLeft > 0) {
          const schedule =
            typeof requestAnimationFrame === "function"
              ? requestAnimationFrame
              : (cb: () => void) => setTimeout(cb, 16);
          schedule(() => tryOpenPanel(attemptsLeft - 1));
          return;
        }
        // Fallback when the destination page cannot host a side panel: open full page.
        explicitFullPagePending = true;
        void nav.open(
          { version: 1, kind: "page", pluginId: resolvePluginId(), pageId: PAGE_ID },
          { replace: true },
        );
      };
      tryOpenPanel(10);
    })();
  };

  const openFullPage = (
    snapshot: BuzzVizzViewSnapshot,
    closeCompanion?: () => void,
  ) => {
    const nav = ctx.navigation;
    if (!nav || typeof nav.open !== "function") return;
    cancelPendingRedirect();
    rememberReturnTarget(typeof nav.snapshot === "function" ? nav.snapshot()?.entry?.target : undefined);
    explicitFullPagePending = true;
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
    cancelPendingRedirect();
    explicitFullPagePending = false;
    explicitFullPageEntryId = null;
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
    const entryId = navigation?.entryId;
    const [mountMode] = React.useState<{
      handoff: BuzzVizzViewSnapshot | null;
      redirectTarget: ConversationTarget | null;
    }>(() => {
      const isExplicit =
        explicitFullPagePending ||
        (entryId !== undefined && entryId === explicitFullPageEntryId);
      if (isExplicit) {
        return { handoff: pendingFullPageView, redirectTarget: null };
      }
      const prev = lastReturnTarget;
      const redirectTarget =
        prev?.kind === "conversation" &&
        typeof ctx.navigation?.open === "function" &&
        typeof ctx.panels?.requestOpen === "function"
          ? prev
          : null;
      return {
        handoff: null,
        redirectTarget,
      };
    });

    React.useEffect(() => {
      if (mountMode.redirectTarget) {
        redirectToConversationSidePanel(mountMode.redirectTarget);
        return;
      }
      if (entryId) explicitFullPageEntryId = entryId;
      explicitFullPagePending = false;
      if (mountMode.handoff && pendingFullPageView === mountMode.handoff) {
        pendingFullPageView = null;
      }
    }, [entryId, mountMode]);

    if (mountMode.redirectTarget) {
      return null;
    }

    const handleClose = ctx.navigation ? () => closeFullPage(entryId) : undefined;

    return (
      <BuzzVizzPage
        title={formatPluginTitle(resolvePluginId())}
        initialVizId={mountMode.handoff?.activeVizId ?? null}
        channelId={mountMode.handoff?.channelId}
        channelName={mountMode.handoff?.channelName}
        focusEventId={mountMode.handoff?.focusEventId}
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
        title={formatPluginTitle(resolvePluginId())}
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
      disposed = true;
      cancelPendingRedirect();
      stopObserver();
      stopStyles();
      pendingFullPageView = null;
      lastReturnTarget = null;
      explicitFullPagePending = false;
      explicitFullPageEntryId = null;
    };
  });

  const pluginTitle = formatPluginTitle(resolvePluginId());

  // Left Apps dock button: opens Buzz Vizz in a side panel beside the current conversation by
  // default, and hosts the full-page workspace when expanded from the side panel (or when opened
  // from a non-conversation page).
  ctx.pages.register({
    id: PAGE_ID,
    title: pluginTitle,
    icon: VIZZ_ICON,
    layout: "workspace",
    primary: true,
    placement: "topbar",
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

  // Side panel opened by default from the left Apps dock (via panels.requestOpen beside the active
  // conversation) as well as from the "Trace in Buzz Vizz" message action. No top-right launcher.
  ctx.panels.register({
    id: "vizz",
    title: pluginTitle,
    matches: (target) =>
      target === resolvePanelTarget() ||
      target === PANEL_TARGET ||
      target.startsWith("buzz-vizz:"),
    channelPlacement: "side",
    keepOpen: true,
    component: BuzzVizzPanel,
  });

  ctx.conversation?.registerMessageAction({
    id: "trace-message",
    title: `Trace in ${pluginTitle}`,
    icon: VizzIcon,
    matches: (message) => Boolean(message?.id),
    component: TraceMessageAction,
  });
}
