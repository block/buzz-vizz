// Sparse, public-safe Nostr Linkage Sheet for Buzz Vizz Trace.
// Bare Coronagraph/Plotter drafting aesthetic: 1px hairlines, tabular monospace,
// an interactive SVG hairline DAG rail visually connecting parent -> child events,
// zero rounded cards, zero raw prose by default — focuses on verifiable Nostr
// event kinds, linkage edges (buzz:request, e:reply, buzz:// citation), latencies,
// structural content-shape fingerprints, protocol tags, and channel specimen metadata.
import { React } from "./react";
import {
  classifyPathwayArchetype,
  describeContentShape,
  describeEventTags,
  formatClock,
  formatDuration,
  TRACE_TYPE_META,
  type CausalPathway,
  type ConnectomeGraph,
  type MindFocus,
  type RedactionMap,
  type TraceStep,
} from "./art-connectome-model";
import { getChannelMeta, type ChannelMeta } from "./relay-bridge";

export type TraceReaderProps = {
  pathway: CausalPathway;
  graph: ConnectomeGraph;
  focusedEventId: string;
  hoveredEventId: string | null;
  mindFocus: MindFocus | null;
  isZoomed: boolean;
  redact: boolean;
  redaction: RedactionMap | null;
  channelMetaFallback?: ReadonlyMap<string, Partial<ChannelMeta>>;
  onSelectEvent: (eventId: string) => void;
  onHoverEvent: (eventId: string | null) => void;
  onStepDelta: (delta: -1 | 1) => void;
  onFollowActor: (pubkey: string) => void;
  onZoomToTrace: () => void;
  onJumpToEvent?: (channelId: string, eventId: string) => void;
  onClose: () => void;
};

type RailEdge = {
  id: string;
  fromIdx: number;
  toIdx: number;
  fromEventId: string;
  toEventId: string;
  fromLane: number;
  toLane: number;
  kind: "cite" | "agent" | "human";
};

type RailLayout = {
  lanes: number[];
  maxLane: number;
  edges: RailEdge[];
};

const MAX_RAIL_LANE = 4;

/**
 * Compute compact git-graph/circuit rail lanes so linear chains stay straight
 * on lane 0 while fan-outs and multi-agent branches step cleanly onto parallel
 * vertical rails without clutter.
 */
function computeRailLayout(steps: readonly TraceStep[]): RailLayout {
  const n = steps.length;
  const lanes = new Array<number>(n).fill(0);
  const edges: RailEdge[] = [];

  // Map each step index -> list of child step indices
  const childrenByIdx = new Map<number, number[]>();
  const lastChildIdx = new Array<number>(n).fill(-1);

  for (let i = 0; i < n; i++) {
    const pStep = steps[i].parentStepIndex;
    if (pStep !== null && pStep >= 1 && pStep <= n && pStep - 1 < i) {
      const pIdx = pStep - 1;
      const list = childrenByIdx.get(pIdx) ?? [];
      list.push(i);
      childrenByIdx.set(pIdx, list);
      if (i > lastChildIdx[pIdx]) lastChildIdx[pIdx] = i;
    }
  }

  // Track which lanes are currently carrying an active vertical wire from an earlier node to a future child
  const laneOccupiedUntil = new Array<number>(MAX_RAIL_LANE + 1).fill(-1);
  const firstChildAssigned = new Set<number>();

  const pickFreeLane = (idx: number, preferred: number): number => {
    if (laneOccupiedUntil[preferred] < idx) return preferred;
    for (let l = 0; l <= MAX_RAIL_LANE; l++) {
      if (laneOccupiedUntil[l] < idx) return l;
    }
    return MAX_RAIL_LANE;
  };

  for (let i = 0; i < n; i++) {
    const step = steps[i];
    const pStep = step.parentStepIndex;
    const hasParent = pStep !== null && pStep >= 1 && pStep <= n && pStep - 1 < i;

    if (!hasParent) {
      const lane = pickFreeLane(i, 0);
      lanes[i] = lane;
      if (lastChildIdx[i] > i) {
        laneOccupiedUntil[lane] = Math.max(laneOccupiedUntil[lane], lastChildIdx[i]);
      }
    } else {
      const pIdx = pStep! - 1;
      const pLane = lanes[pIdx];
      let lane: number;

      if (!firstChildAssigned.has(pIdx)) {
        // Primary continuation stays on parent's lane for a crisp straight spine
        firstChildAssigned.add(pIdx);
        lane = pLane;
      } else {
        // Fan-out sibling branches cleanly onto the nearest open lane
        lane = pickFreeLane(i, Math.min(MAX_RAIL_LANE, pLane + 1));
      }

      lanes[i] = lane;
      if (lastChildIdx[i] > i) {
        laneOccupiedUntil[lane] = Math.max(laneOccupiedUntil[lane], lastChildIdx[i]);
      }

      const isCite = step.relation === "cited" || step.crossChannelFromPrev;
      edges.push({
        id: `${steps[pIdx].event.id}->${step.event.id}`,
        fromIdx: pIdx,
        toIdx: i,
        fromEventId: steps[pIdx].event.id,
        toEventId: step.event.id,
        fromLane: pLane,
        toLane: lane,
        kind: isCite ? "cite" : step.event.isAgent ? "agent" : "human",
      });
    }
  }

  let maxLane = 0;
  for (const l of lanes) {
    if (l > maxLane) maxLane = l;
  }

  return { lanes, maxLane, edges };
}

function formatTtl(sec: number): string {
  if (sec < 3600) return `${Math.round(sec / 60)}m ttl`;
  if (sec < 86400) return `${Math.round(sec / 3600)}h ttl`;
  return `${Math.round(sec / 86400)}d ttl`;
}

type EdgeBadgeInfo = {
  glyph: string;
  label: string;
  meaning: string;
  title: string;
  cross: boolean;
};

function edgeBadge(step: TraceStep): EdgeBadgeInfo | null {
  if (step.relation === "origin") return null;
  const target = step.parentStepIndex ? ` → ${String(step.parentStepIndex).padStart(2, "0")}` : "";
  if (step.relation === "cited" || step.crossChannelFromPrev) {
    return {
      glyph: "⤤",
      label: `buzz:// cite${target}`,
      meaning: step.crossChannelFromPrev ? "cited across channels" : "cited link",
      title:
        "buzz:// cite — This message pasted a buzz://message URL pointing back to an earlier event, linking work across channels or threads.",
      cross: true,
    };
  }
  const via = step.event.via;
  if (via === "request") {
    return {
      glyph: "↳",
      label: `buzz:request${target}`,
      meaning: "triggered by",
      title:
        "buzz:request — Explicit Buzz handoff tag recording the exact message ID that woke up or triggered this agent turn.",
      cross: false,
    };
  }
  if (via === "reply") {
    return {
      glyph: "↳",
      label: `e:reply${target}`,
      meaning: "replied to",
      title:
        "e:reply (NIP-10) — Standard Nostr reply tag pointing directly to the specific message this event answers.",
      cross: false,
    };
  }
  if (via === "root") {
    return {
      glyph: "↳",
      label: `e:root${target}`,
      meaning: "in thread",
      title:
        "e:root (NIP-10) — Standard Nostr thread-root tag attaching this reply to the thread's opening message.",
      cross: false,
    };
  }
  return {
    glyph: "↳",
    label: `e:link${target}`,
    meaning: "linked to",
    title: "e:link — Generic Nostr event reference tag pointing to a prior event ID.",
    cross: false,
  };
}

function tagTooltip(key: string): string {
  switch (key) {
    case "h":
      return "h — Channel ID (NIP-29 group) where this event was posted.";
    case "buzz:request":
      return "buzz:request — The exact triggering message ID that started this agent turn.";
    case "e":
      return "e — Nostr event reference (reply or thread root) linking this message to an earlier event.";
    case "audience":
      return "audience — Buzz visibility tier (everyone, details, or agents-only).";
    case "auth":
      return "auth — Proves this event was posted by an agent authorized by its human owner.";
    case "p":
      return "p — Mentioned pubkeys notified by this event.";
    case "ms":
      return "ms — Millisecond precision timestamp suffix.";
    default:
      return `${key} — Nostr event tag.`;
  }
}

export function TraceReader({
  pathway,
  graph,
  focusedEventId,
  hoveredEventId,
  mindFocus,
  isZoomed,
  redact,
  redaction,
  channelMetaFallback,
  onSelectEvent,
  onHoverEvent,
  onStepDelta,
  onFollowActor,
  onZoomToTrace,
  onJumpToEvent,
  onClose,
}: TraceReaderProps) {
  const [peek, setPeek] = React.useState(false);
  const [showGuide, setShowGuide] = React.useState(false);
  const activeStepRef = React.useRef<HTMLDivElement | null>(null);
  const ladderRef = React.useRef<HTMLOListElement | null>(null);
  const anchorRefs = React.useRef<Array<HTMLDivElement | null>>([]);
  const [railGeo, setRailGeo] = React.useState<{ ys: number[]; height: number }>({ ys: [], height: 0 });

  // Redact mode forces Peek off immediately so sensitive prose can never appear.
  const peekEnabled = peek && !redact;

  const focusedIdx = Math.max(
    0,
    pathway.steps.findIndex((s) => s.event.id === focusedEventId),
  );
  const focusedStep = pathway.steps[focusedIdx] ?? pathway.steps[0];

  React.useEffect(() => {
    const el = activeStepRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [focusedEventId]);

  const rail = React.useMemo(() => computeRailLayout(pathway.steps), [pathway.steps]);
  const railPaddingLeft = 22 + rail.maxLane * 11;

  // Measure each row's exact vertical center relative to the ladder so SVG lines hit node centers pixel-accurately
  const measureRail = React.useCallback(() => {
    const ol = ladderRef.current;
    if (!ol) return;
    const olRect = ol.getBoundingClientRect();
    const ys: number[] = [];
    let hasRealLayout = false;

    for (let i = 0; i < pathway.steps.length; i++) {
      const anchor = anchorRefs.current[i];
      if (anchor) {
        const r = anchor.getBoundingClientRect();
        if (r.height > 0) {
          hasRealLayout = true;
          ys.push(r.top - olRect.top + r.height * 0.5);
          continue;
        }
      }
      ys.push(i * 58 + 20);
    }

    const h = hasRealLayout ? Math.max(ol.scrollHeight, olRect.height) : pathway.steps.length * 58;
    setRailGeo((cur) => {
      if (
        cur.height === h &&
        cur.ys.length === ys.length &&
        cur.ys.every((v, idx) => Math.abs(v - ys[idx]) < 0.5)
      ) {
        return cur;
      }
      return { ys, height: h };
    });
  }, [pathway.steps.length]);

  React.useLayoutEffect(() => {
    measureRail();
    const ol = ladderRef.current;
    if (!ol || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measureRail());
    ro.observe(ol);
    return () => ro.disconnect();
  }, [measureRail, peekEnabled, redact, pathway.steps]);

  const archetype = React.useMemo(() => classifyPathwayArchetype(pathway), [pathway]);

  const displayChannel = (channelId: string, fallback: string) =>
    redact && redaction ? redaction.channelName(channelId) : fallback;
  const displayActor = (pubkey: string, isAgent: boolean, fallback: string) =>
    redact && redaction ? redaction.actorName(pubkey, isAgent) : fallback;
  const displayEventId = (eventId: string) =>
    redact && redaction ? redaction.eventId(eventId) : eventId.slice(0, 6);

  const focusedActorPubkey = focusedStep?.event.pubkey ?? "";
  const focusedActorName = focusedStep
    ? displayActor(focusedStep.event.pubkey, focusedStep.event.isAgent, focusedStep.actorName)
    : "";
  const isFollowingFocused = Boolean(mindFocus && mindFocus.rootPubkey === focusedActorPubkey);

  // Collect ordered channel specimens involved in this trace
  const channelSpecimens = React.useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{
      id: string;
      name: string;
      dayEvents: number;
      meta: Partial<ChannelMeta> | undefined;
    }> = [];
    for (const s of pathway.steps) {
      const cid = s.event.channelId;
      if (seen.has(cid)) continue;
      seen.add(cid);
      const region = graph.channelById.get(cid);
      const liveMeta = getChannelMeta(cid);
      const fallbackMeta = channelMetaFallback?.get(cid);
      const merged: Partial<ChannelMeta> | undefined =
        liveMeta || fallbackMeta
          ? { ...fallbackMeta, ...liveMeta }
          : undefined;
      list.push({
        id: cid,
        name: displayChannel(cid, region?.name ?? s.channelName),
        dayEvents: region?.eventCount ?? 0,
        meta: merged,
      });
    }
    return list;
  }, [pathway.steps, graph.channelById, channelMetaFallback, redact, redaction]);

  const secondaryTags = archetype.tags.filter((t) => t !== archetype.primary);
  const canStep = pathway.steps.length > 1;
  const activeHighlightId = hoveredEventId ?? focusedEventId;

  const originStep = pathway.steps[0];
  const originRole = originStep?.event.isAgent ? "agent" : "human";
  const originActor = originStep
    ? displayActor(originStep.event.pubkey, originStep.event.isAgent, originStep.actorName)
    : "";
  const originActorPhrase = originActor.toLowerCase().startsWith(originRole)
    ? originActor
    : `${originRole} ${originActor}`;
  const originChannel = originStep
    ? displayChannel(
        originStep.event.channelId,
        graph.channelById.get(originStep.event.channelId)?.name ?? originStep.channelName,
      )
    : "";
  const followUpCount = Math.max(0, pathway.steps.length - 1);
  const chCount = pathway.channelIds.size;

  const laneX = (lane: number) => 12 + lane * 11;

  return (
    <aside className="bv-ls" aria-label="Nostr linkage sheet">
      <header className="bv-ls-head">
        <div className="bv-ls-head-row">
          <div className="bv-ls-title">
            <span className={`bv-ls-arch type-${archetype.primary}`}>
              {TRACE_TYPE_META[archetype.primary].label}
            </span>
            {secondaryTags.map((t) => (
              <span key={t} className="bv-ls-arch-sub">
                · {TRACE_TYPE_META[t].shortLabel}
              </span>
            ))}
            {redact && <span className="bv-ls-redact-mark">ANON</span>}
          </div>

          <div className="bv-ls-head-actions">
            {canStep && (
              <>
                <button
                  type="button"
                  className="bv-ls-btn"
                  disabled={focusedIdx <= 0}
                  onClick={() => onStepDelta(-1)}
                  title="Previous event (←)"
                  aria-label="Previous step"
                >
                  ←
                </button>
                <span className="bv-ls-step-pos">
                  {String(focusedIdx + 1).padStart(2, "0")}/{String(pathway.steps.length).padStart(2, "0")}
                </span>
                <button
                  type="button"
                  className="bv-ls-btn"
                  disabled={focusedIdx >= pathway.steps.length - 1}
                  onClick={() => onStepDelta(1)}
                  title="Next event (→)"
                  aria-label="Next step"
                >
                  →
                </button>
              </>
            )}
            <button
              type="button"
              className={`bv-ls-btn${isZoomed ? " on" : ""}`}
              onClick={onZoomToTrace}
              title={isZoomed ? "Reset to full 24h plate" : "Frame time window around this trace"}
            >
              {isZoomed ? "24h" : "Frame"}
            </button>
            {!redact && (
              <button
                type="button"
                className={`bv-ls-btn${peekEnabled ? " on" : ""}`}
                onClick={() => setPeek((v) => !v)}
                aria-pressed={peekEnabled}
                title="Local-only opt-in preview of event text (hidden in Anonymous mode)"
              >
                {peekEnabled ? "Hide text" : "Peek"}
              </button>
            )}
            <button
              type="button"
              className={`bv-ls-btn${showGuide ? " on" : ""}`}
              aria-expanded={showGuide}
              onClick={() => setShowGuide((v) => !v)}
              title="Explain how Nostr tracing links (reply, request, cite) work"
            >
              ?
            </button>
            <button
              type="button"
              className="bv-ls-btn close"
              onClick={onClose}
              title="Close linkage sheet (Esc)"
              aria-label="Close linkage sheet"
            >
              ×
            </button>
          </div>
        </div>

        {originStep && (
          <p className="bv-ls-summary" aria-label="Trace overview">
            {pathway.missingParentId ? "This trace continues with " : "This trace starts with "}
            <span className={`bv-ls-slot ${originStep.event.isAgent ? "is-agent" : "is-human"}`}>
              {originActorPhrase}
            </span>
            {" in "}
            <span className="bv-ls-slot">#{originChannel}</span>
            {followUpCount > 0 ? (
              <>
                {", followed by "}
                <span className="bv-ls-slot">
                  {followUpCount} {followUpCount === 1 ? "event" : "events"}
                </span>
                {" across "}
                <span className={`bv-ls-slot${chCount > 1 ? " is-cross" : ""}`}>
                  {chCount} {chCount === 1 ? "channel" : "channels"}
                </span>
                {" involving "}
                {pathway.humanActorCount > 0 && pathway.agentActorCount > 0 ? (
                  <>
                    <span className="bv-ls-slot is-human">
                      {pathway.humanActorCount} {pathway.humanActorCount === 1 ? "human" : "humans"}
                    </span>
                    {" and "}
                    <span className="bv-ls-slot is-agent">
                      {pathway.agentActorCount} {pathway.agentActorCount === 1 ? "agent" : "agents"}
                    </span>
                  </>
                ) : pathway.humanActorCount > 0 ? (
                  <span className="bv-ls-slot is-human">
                    {pathway.humanActorCount} {pathway.humanActorCount === 1 ? "human" : "humans"}
                  </span>
                ) : (
                  <span className="bv-ls-slot is-agent">
                    {pathway.agentActorCount} {pathway.agentActorCount === 1 ? "agent" : "agents"}
                  </span>
                )}
                {pathway.spanMs > 0 && (
                  <>
                    {" over "}
                    <span className="bv-ls-slot">{formatDuration(pathway.spanMs)}</span>
                  </>
                )}
                .
              </>
            ) : (
              <>
                {" — a standalone event in "}
                <span className="bv-ls-slot">1 channel</span>
                {" involving "}
                <span className={`bv-ls-slot ${originStep.event.isAgent ? "is-agent" : "is-human"}`}>
                  1 {originRole}
                </span>
                .
              </>
            )}
          </p>
        )}

        <div className="bv-ls-metrics">
          <span>
            {pathway.steps.length} {pathway.steps.length === 1 ? "event" : "events"}
          </span>
          <span>{pathway.channelIds.size} ch</span>
          {archetype.maxDepth > 0 && <span>depth {archetype.maxDepth}</span>}
          {pathway.spanMs > 0 && <span>span {formatDuration(pathway.spanMs)}</span>}
          <span>
            {pathway.humanActorCount}H / {pathway.agentActorCount}A
          </span>
        </div>
      </header>

      <div className="bv-ls-body" onMouseLeave={() => onHoverEvent(null)}>
        {showGuide && (
          <section className="bv-ls-guide" aria-label="How Nostr tracing links work">
            <div className="bv-ls-guide-title">How Buzz traces link events</div>
            <dl className="bv-ls-guide-list">
              <div>
                <dt>
                  <code className="bv-ls-guide-code agent">buzz:request</code>
                </dt>
                <dd>
                  Explicit trigger tag: when an agent wakes up to answer or work on a message, Buzz stamps{" "}
                  <code>req→id</code> pointing to the exact triggering event.
                </dd>
              </div>
              <div>
                <dt>
                  <code className="bv-ls-guide-code">e:reply</code> / <code className="bv-ls-guide-code">e:root</code>
                </dt>
                <dd>
                  Standard Nostr thread tags (NIP-10) linking a reply to the specific message it answers (
                  <code>reply</code>) or the thread&apos;s opening post (<code>root</code>).
                </dd>
              </div>
              <div>
                <dt>
                  <code className="bv-ls-guide-code cite">buzz:// cite</code>
                </dt>
                <dd>
                  Cross-channel bridge: pasting a <code>buzz://message</code> link in another channel connects
                  follow-up work back to the source event.
                </dd>
              </div>
              <div>
                <dt>
                  <code className="bv-ls-guide-code">kind:9</code> · <code className="bv-ls-guide-code">auth</code> ·{" "}
                  <code className="bv-ls-guide-code">aud:</code>
                </dt>
                <dd>
                  <code>kind:9</code> is a chat message; <code>auth</code> marks an owner-authorized agent;{" "}
                  <code>aud:</code> sets visibility (<code>everyone</code>, <code>details</code>, or{" "}
                  <code>agents</code>).
                </dd>
              </div>
            </dl>
          </section>
        )}

        {pathway.missingParentId && (
          <div className="bv-ls-missing" style={{ paddingLeft: `${railPaddingLeft + 6}px` }}>
            <span className="bv-ls-idx">··</span>
            <span>
              parent {displayEventId(pathway.missingParentId)} precedes this 24h window
            </span>
          </div>
        )}

        <div className="bv-ls-ladder-wrap">
          {/* Crisp SVG hairline linkage rail visually connecting parent -> child events */}
          {railGeo.ys.length === pathway.steps.length && railGeo.height > 0 && (
            <svg
              className="bv-ls-rail"
              width={railPaddingLeft + 4}
              height={railGeo.height}
              viewBox={`0 0 ${railPaddingLeft + 4} ${railGeo.height}`}
              aria-hidden="true"
            >
              {/* Dashed stub upward if parent precedes this 24h window */}
              {pathway.missingParentId && railGeo.ys[0] !== undefined && (
                <line
                  x1={laneX(rail.lanes[0] ?? 0)}
                  y1={0}
                  x2={laneX(rail.lanes[0] ?? 0)}
                  y2={railGeo.ys[0]}
                  className="bv-ls-rail-edge missing"
                />
              )}

              {/* Causal & citation connector curves */}
              {rail.edges.map((edge) => {
                const x1 = laneX(edge.fromLane);
                const y1 = railGeo.ys[edge.fromIdx];
                const x2 = laneX(edge.toLane);
                const y2 = railGeo.ys[edge.toIdx];
                if (y1 === undefined || y2 === undefined) return null;

                const isLit =
                  edge.fromEventId === activeHighlightId || edge.toEventId === activeHighlightId;
                const dy = Math.max(8, y2 - y1);
                let d: string;
                if (Math.abs(x1 - x2) < 0.5) {
                  d = `M ${x1} ${y1} L ${x2} ${y2}`;
                } else {
                  const bend = Math.min(18, dy * 0.45);
                  d = `M ${x1} ${y1} C ${x1} ${y1 + bend}, ${x2} ${y1 + bend * 0.25}, ${x2} ${y1 + bend} L ${x2} ${y2}`;
                }

                return (
                  <path
                    key={edge.id}
                    d={d}
                    className={`bv-ls-rail-edge kind-${edge.kind}${isLit ? " lit" : ""}`}
                  />
                );
              })}

              {/* Event nodes pinned on the rail */}
              {pathway.steps.map((step, i) => {
                const cx = laneX(rail.lanes[i] ?? 0);
                const cy = railGeo.ys[i];
                if (cy === undefined) return null;
                const isFocus = step.event.id === focusedEventId;
                const isHover = step.event.id === hoveredEventId;
                return (
                  <g key={step.event.id}>
                    {(isFocus || isHover) && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isFocus ? 6 : 5}
                        className={`bv-ls-rail-ring${isFocus ? " focus" : " hover"}`}
                      />
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isFocus ? 3.2 : 2.6}
                      className={`bv-ls-rail-node ${step.event.isAgent ? "agent" : "human"}${isFocus ? " focus" : ""}`}
                    />
                  </g>
                );
              })}
            </svg>
          )}

          <ol className="bv-ls-ladder" ref={ladderRef}>
            {pathway.steps.map((step, idx) => {
              const isFocus = step.event.id === focusedEventId;
              const isHover = step.event.id === hoveredEventId;
              const actorLabel = displayActor(step.event.pubkey, step.event.isAgent, step.actorName);
              const chLabel = displayChannel(step.event.channelId, step.channelName);
              const evShort = displayEventId(step.event.id);
              const edge = edgeBadge(step);
              const shape = describeContentShape(step.event);
              const tags = describeEventTags(step.event, {
                redact,
                redactChannel: redaction?.channelShort,
                redactEvent: redaction?.eventId,
              });
              const showCh = pathway.channelIds.size > 1 || step.index === 1;

              return (
                <li
                  key={step.event.id}
                  className={`bv-ls-item${isFocus ? " focus" : ""}${isHover ? " hover" : ""}${step.event.isAgent ? " agent" : " human"}`}
                >
                  {edge && (
                    <div
                      className={`bv-ls-edge${edge.cross ? " cross" : ""}`}
                      style={{ paddingLeft: `${railPaddingLeft + 6}px` }}
                      title={edge.title}
                    >
                      <span className="bv-ls-edge-glyph" aria-hidden>
                        {edge.glyph}
                      </span>
                      <span className="bv-ls-edge-kind">{edge.label}</span>
                      <span className="bv-ls-edge-meaning">({edge.meaning})</span>
                      {step.crossChannelFromPrev && (
                        <span className="bv-ls-edge-hop">→ #{chLabel}</span>
                      )}
                      {step.deltaMs !== null && (
                        <span className="bv-ls-edge-dt">+{formatDuration(step.deltaMs)}</span>
                      )}
                    </div>
                  )}

                  <div
                    ref={isFocus ? activeStepRef : null}
                    role="button"
                    tabIndex={0}
                    className="bv-ls-row"
                    style={{ paddingLeft: `${railPaddingLeft + 6}px` }}
                    onClick={() => onSelectEvent(step.event.id)}
                    onMouseEnter={() => onHoverEvent(step.event.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectEvent(step.event.id);
                      }
                    }}
                  >
                    <div
                      className="bv-ls-row-top"
                      ref={(el) => {
                        anchorRefs.current[idx] = el;
                      }}
                    >
                      <span className="bv-ls-idx">{String(step.index).padStart(2, "0")}</span>
                      <span className="bv-ls-actor">{actorLabel}</span>
                      {showCh && <span className="bv-ls-ch">#{chLabel}</span>}
                      <span className="bv-ls-time">{formatClock(step.event.tsMs)}</span>
                    </div>

                    <div className="bv-ls-row-proto">
                      <span className="bv-ls-kind">kind:{step.event.event.kind}</span>
                      <span className="bv-ls-id">{evShort}</span>
                      <span className="bv-ls-sep" aria-hidden>
                        ·
                      </span>
                      <span className="bv-ls-shape">{shape.summary}</span>
                    </div>

                    {tags.length > 0 && (
                      <div className="bv-ls-row-tags" aria-label="Nostr event tags">
                        {tags.map((t, i) => (
                          <span
                            key={`${t.key}-${i}`}
                            className={`bv-ls-tag${t.key === "buzz:request" || t.key === "audience" ? " accent" : ""}`}
                            title={tagTooltip(t.key)}
                          >
                            {t.display}
                          </span>
                        ))}
                      </div>
                    )}

                    {peekEnabled && (
                      <div className="bv-ls-peek">
                        {step.event.content.trim() || "(no text content)"}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      <footer className="bv-ls-foot">
        <div className="bv-ls-specimens" aria-label="Channel metadata">
          {channelSpecimens.map((sp) => {
            const parts: string[] = [];
            if (sp.meta?.channelType) parts.push(sp.meta.channelType);
            if (sp.meta?.visibility) parts.push(sp.meta.visibility);
            if (typeof sp.meta?.memberCount === "number" && sp.meta.memberCount > 0) {
              parts.push(`${sp.meta.memberCount} mem`);
            }
            if (sp.dayEvents > 0) parts.push(`${sp.dayEvents} ev/24h`);
            if (sp.meta?.huddle) parts.push("huddle");
            if (sp.meta?.archived) parts.push("archived");
            if (sp.meta?.ttlSeconds && sp.meta.ttlSeconds > 0) {
              parts.push(formatTtl(sp.meta.ttlSeconds));
            }
            return (
              <div key={sp.id} className="bv-ls-specimen">
                <span className="bv-ls-specimen-ch">#{sp.name}</span>
                <span className="bv-ls-specimen-meta">
                  {parts.length > 0 ? parts.join(" · ") : "relay channel"}
                </span>
              </div>
            );
          })}
        </div>

        {focusedStep && (
          <div className="bv-ls-foot-actions">
            <button
              type="button"
              className={`bv-ls-btn${isFollowingFocused ? " on" : ""}`}
              onClick={() => onFollowActor(focusedActorPubkey)}
            >
              {isFollowingFocused ? `Following ${focusedActorName}` : `Follow ${focusedActorName}`}
            </button>
            {onJumpToEvent && !redact && (
              <button
                type="button"
                className="bv-ls-btn"
                onClick={() => onJumpToEvent(focusedStep.event.channelId, focusedStep.event.id)}
              >
                Open in Buzz ↗
              </button>
            )}
          </div>
        )}
      </footer>
    </aside>
  );
}
