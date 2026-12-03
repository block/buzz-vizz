import type { Context } from "@buzz/author";
import { bindReact, React } from "./react";
import { configureObserver } from "./observer";
import { mountStyles } from "./styles";
import { BuzzVizzPage } from "./BuzzVizzPage";
import { parseTraceInput } from "./art-connectome-model";

export const inject = ["react", "pages", "panels", "relay", "host", "conversation", "navigation"];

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

function BuzzVizzWorkspacePage() {
  return <BuzzVizzPage />;
}

function BuzzVizzPanel({
  target,
  channelContext,
  context,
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
  return (
    <BuzzVizzPage
      compact
      channelId={channelId}
      channelName={channelName}
      focusEventId={focusEventId}
    />
  );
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

  ctx.effect(() => {
    const stopStyles = mountStyles();
    const stopObserver = configureObserver(ctx.relay, ctx.host, ctx.navigation);
    return () => {
      stopObserver();
      stopStyles();
    };
  });

  ctx.pages.register({
    id: "main",
    title: "Buzz Vizz",
    icon: VIZZ_ICON,
    layout: "workspace",
    primary: true,
    placement: "topbar",
    component: BuzzVizzWorkspacePage,
  });

  // Contextual-only side panel: no persistent toolbar/channel buttons. Opens only when
  // tracing a specific message via the "Trace in Buzz Vizz" message action (or buzz-vizz: target).
  ctx.panels.register({
    id: "vizz",
    title: "Buzz Vizz",
    matches: (target) => target.startsWith("buzz-vizz:"),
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
