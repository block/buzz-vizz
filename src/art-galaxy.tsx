// Galaxy vignette for Buzz Vizz:
// Hardware WebGPU (Metal-backed on macOS WKWebView) 3D logarithmic spiral cosmos rendering
// every known person and agent on the relay (online, away, active, and offline), connected
// by directed causal, citation, bridge, and fleet arcs from Buzz Vizz's Trace engine.
import { React } from "./react";
import type { VizComponentProps } from "./gallery";
import { artPref } from "./art-audio";
import {
  DAY_MS,
  formatAgo,
  localDayKey,
  localDayStartMs,
} from "./art-connectome-model";
import {
  agentRoster,
  humanActiveRoster,
  presenceRoster,
  subscribeAgents,
  subscribeHumanActivity,
  subscribePresence,
} from "./art-counters";
import {
  buildGalaxySnapshot,
  computeGalaxyFocus,
  parseProfileCatalogEvent,
  type GalaxyArcFilter,
  type GalaxyCatalogRecord,
  type GalaxyFocus,
  type GalaxySnapshot,
  type GalaxyStar,
  type GalaxyStarFilter,
} from "./art-galaxy-model";
import { GalaxyWebGpuEngine, type ProjectedLabel } from "./art-galaxy-webgpu";
import {
  followNeighborhoods,
  knownNeighborhoodPeople,
  neighborhoodsReady,
  regroupNeighborhoods,
} from "./art-neighborhoods";
import { isHostLightTheme, subscribeHostTheme } from "./host-theme";
import { isEditableTarget, isEventInPluginScope } from "./keyboard-scope";
import {
  getCurrentCommunityScopeKey,
  knownProfileKeys,
  useFirehoseState,
  useRelayState,
  type NostrEvent,
} from "./relay-bridge";
import { readCachedDay, subscribeCacheCleared } from "./trace-day-cache";
import { getWebGpuAdapterLabel } from "./webgpu-support";

const HEX64 = /^[0-9a-f]{64}$/;
const TRACE_KINDS = new Set([9, 1111]);
const PROFILE_KINDS = new Set([0, 10100]);
const PRESENCE_POLL_MS = 55_000;
const REBUILD_DEBOUNCE_MS = 320;
const MAX_TRACE_EVENTS = 18_000;

function statusLabel(status: GalaxyStar["status"]): string {
  if (status === "active") return "Active now";
  if (status === "online") return "Online";
  if (status === "away") return "Away";
  return "Offline";
}

function arcKindLabel(kind: string): string {
  if (kind === "citation") return "Citation";
  if (kind === "causal") return "Causal";
  if (kind === "bridge") return "Bridge";
  return "Fleet";
}

export function GalaxyVignette({ observer, compact = false, onControls }: VizComponentProps) {
  const stageRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const engineRef = React.useRef<GalaxyWebGpuEngine | null>(null);

  const relayState = useRelayState();
  const firehose = useFirehoseState();
  const myKey = /pme=([0-9a-f]{64})/.exec(location.hash)?.[1] ?? relayState.pubkey ?? null;

  const [isLight, setIsLight] = React.useState<boolean>(() => isHostLightTheme());
  const [starFilter, setStarFilter] = React.useState<GalaxyStarFilter>("all");
  const [arcFilter, setArcFilter] = React.useState<GalaxyArcFilter>("all");
  const [autoOrbit, setAutoOrbit] = React.useState<boolean>(() => artPref.get("galaxy-orbit", "1") !== "0");
  const [findMe, setFindMe] = React.useState<boolean>(() => artPref.get("galaxy-me", "0") === "1");

  const [gpuError, setGpuError] = React.useState<string | null>(null);
  const [gpuReady, setGpuReady] = React.useState(false);
  const [loadingStage, setLoadingStage] = React.useState<string>("Seeding star catalog…");
  const [snapshot, setSnapshot] = React.useState<GalaxySnapshot | null>(null);
  const [hoveredKey, setHoveredKey] = React.useState<string | null>(null);
  const [pinnedKey, setPinnedKey] = React.useState<string | null>(null);
  const [labels, setLabels] = React.useState<ProjectedLabel[]>([]);
  const [cacheEpoch, setCacheEpoch] = React.useState(0);

  // Mutable live data stores held across renders without triggering churn
  const catalogRef = React.useRef<Map<string, GalaxyCatalogRecord>>(new Map());
  const traceMapRef = React.useRef<Map<string, NostrEvent>>(new Map());
  const pulsesRef = React.useRef<Map<string, number>>(new Map());
  const snapshotRef = React.useRef<GalaxySnapshot | null>(null);
  const focusRef = React.useRef<GalaxyFocus | null>(null);
  const rebuildTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const draggingRef = React.useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    lastX: number;
    lastY: number;
  }>({ active: false, moved: false, pointerId: -1, lastX: 0, lastY: 0 });

  const reducedMotion = React.useMemo(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return Boolean(window.matchMedia("(prefers-reduced-motion: reduce)")?.matches);
  }, []);

  const activeFocusKey = pinnedKey ?? hoveredKey;

  const focus = React.useMemo<GalaxyFocus | null>(() => {
    if (!snapshot || !activeFocusKey) return null;
    return computeGalaxyFocus(snapshot, activeFocusKey);
  }, [snapshot, activeFocusKey]);

  React.useEffect(() => {
    focusRef.current = focus;
    engineRef.current?.setFocus(focus);
  }, [focus]);

  // Sync host light/dark theme
  React.useEffect(() => {
    const el = stageRef.current;
    setIsLight(isHostLightTheme(el));
    return subscribeHostTheme((next) => setIsLight(next), el);
  }, []);

  // Push render options to WebGPU engine
  React.useEffect(() => {
    engineRef.current?.setOptions({
      isLight,
      starFilter,
      arcFilter,
      autoOrbit,
      reducedMotion,
      mePubkey: findMe ? myKey : null,
    });
  }, [isLight, starFilter, arcFilter, autoOrbit, reducedMotion, findMe, myKey]);

  // Rebuild snapshot from current catalog + presence + 24h Trace events
  const rebuildNow = React.useCallback(() => {
    if (rebuildTimerRef.current !== null) {
      clearTimeout(rebuildTimerRef.current);
      rebuildTimerRef.current = null;
    }

    // Seed any newly discovered Buzz session profiles & channel members into catalog
    const cat = catalogRef.current;
    for (const pk of knownProfileKeys()) {
      if (!cat.has(pk)) {
        const p = observer.getProfileSummary(pk);
        cat.set(pk, {
          pubkey: pk,
          name: p.name,
          username: p.username,
          isAgent: p.isAgent,
          ownerPubkey: p.owner ?? null,
        });
      }
    }
    for (const pk of knownNeighborhoodPeople()) {
      if (HEX64.test(pk) && !cat.has(pk)) {
        const p = observer.getProfileSummary(pk);
        cat.set(pk, {
          pubkey: pk,
          name: p.name,
          username: p.username,
          isAgent: p.isAgent,
          ownerPubkey: p.owner ?? null,
        });
      }
    }

    const nowMs = Date.now();
    const built = buildGalaxySnapshot({
      catalog: cat,
      traceEvents: [...traceMapRef.current.values()],
      presence: presenceRoster(nowMs),
      activeHumans: humanActiveRoster(nowMs),
      activeAgents: agentRoster(nowMs),
      pulses: pulsesRef.current,
      getProfileSummary: observer.getProfileSummary,
      getChannelName: observer.getChannelName,
      viewerPubkey: myKey,
      nowMs,
    });

    snapshotRef.current = built;
    setSnapshot(built);
    const nextFocus = activeFocusKey ? computeGalaxyFocus(built, activeFocusKey) : null;
    focusRef.current = nextFocus;
    engineRef.current?.setData(built, nextFocus);
  }, [observer, myKey, activeFocusKey]);

  const scheduleRebuild = React.useCallback(() => {
    if (rebuildTimerRef.current !== null) return;
    rebuildTimerRef.current = setTimeout(() => {
      rebuildTimerRef.current = null;
      rebuildNow();
    }, REBUILD_DEBOUNCE_MS);
  }, [rebuildNow]);

  React.useEffect(() => {
    return () => {
      if (rebuildTimerRef.current !== null) {
        clearTimeout(rebuildTimerRef.current);
        rebuildTimerRef.current = null;
      }
    };
  }, []);

  // Reset local catalog/trace buffers when user clears caches
  React.useEffect(() => {
    return subscribeCacheCleared(() => {
      catalogRef.current.clear();
      traceMapRef.current.clear();
      pulsesRef.current.clear();
      setPinnedKey(null);
      setHoveredKey(null);
      setCacheEpoch((n) => n + 1);
    });
  }, []);

  // Initialize hardware WebGPU engine + animation loop + ResizeObserver
  React.useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    let cancelled = false;
    let rafId = 0;
    let engine: GalaxyWebGpuEngine | null = null;
    let ro: ResizeObserver | null = null;
    let lastLabelSync = 0;

    void GalaxyWebGpuEngine.create(canvas, {
      isLight: isHostLightTheme(stage),
      starFilter,
      arcFilter,
      autoOrbit,
      reducedMotion,
      mePubkey: findMe ? myKey : null,
    })
      .then((created) => {
        if (cancelled) {
          created?.destroy();
          return;
        }
        if (!created) {
          setGpuError("Hardware WebGPU device unavailable on this display.");
          return;
        }
        engine = created;
        engineRef.current = created;
        setGpuError(null);
        setGpuReady(true);

        const syncSize = () => {
          const rect = stage.getBoundingClientRect();
          created.resize(Math.max(1, rect.width), Math.max(1, rect.height), window.devicePixelRatio || 1);
        };
        syncSize();

        if (snapshotRef.current) {
          created.setData(snapshotRef.current, focusRef.current);
        }

        if (typeof ResizeObserver !== "undefined") {
          ro = new ResizeObserver(syncSize);
          ro.observe(stage);
        } else {
          window.addEventListener("resize", syncSize);
        }

        const tick = (now: number) => {
          if (cancelled) return;
          created.renderFrame(now);
          if (now - lastLabelSync >= 60) {
            lastLabelSync = now;
            setLabels(created.getProjectedLabels(compact ? 6 : 10));
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      })
      .catch((err) => {
        if (!cancelled) {
          setGpuError(err instanceof Error ? err.message : "Could not initialize WebGPU.");
        }
      });

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      engineRef.current = null;
      engine?.destroy();
    };
    // Intentionally initialize WebGPU once per mount; live option changes flow via engineRef.setOptions
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load full catalog (offline + online people & agents), neighborhoods, 24h Trace corpus, and live stream
  React.useEffect(() => {
    const ctrl = new AbortController();
    let active = true;

    const ingestProfileEvent = (e: NostrEvent) => {
      const rec = parseProfileCatalogEvent(e);
      if (!rec) return false;
      const prev = catalogRef.current.get(rec.pubkey);
      if (
        prev &&
        prev.isAgent === rec.isAgent &&
        prev.ownerPubkey === rec.ownerPubkey &&
        (prev.name || !rec.name)
      ) {
        return false;
      }
      catalogRef.current.set(rec.pubkey, {
        pubkey: rec.pubkey,
        name: rec.name ?? prev?.name,
        username: rec.username ?? prev?.username,
        isAgent: prev?.isAgent || rec.isAgent,
        ownerPubkey: rec.ownerPubkey ?? prev?.ownerPubkey ?? null,
      });
      return true;
    };

    const ingestTraceEvent = (e: NostrEvent) => {
      if (!TRACE_KINDS.has(e.kind)) return false;
      if (traceMapRef.current.has(e.id)) return false;
      if (traceMapRef.current.size >= MAX_TRACE_EVENTS) {
        const oldestKey = traceMapRef.current.keys().next().value;
        if (oldestKey) traceMapRef.current.delete(oldestKey);
      }
      traceMapRef.current.set(e.id, e);
      return true;
    };

    // Immediate seed from in-memory session & rosters
    rebuildNow();

    // Follow channel neighborhoods so people cluster organically along spiral arms
    const stopNb = followNeighborhoods(
      () => [...catalogRef.current.keys()],
      () => {
        if (!active) return;
        if (neighborhoodsReady()) {
          regroupNeighborhoods([...catalogRef.current.keys()]);
        }
        scheduleRebuild();
      },
    );

    const stopPresence = subscribePresence(() => scheduleRebuild());
    const stopAgents = subscribeAgents((a) => {
      pulsesRef.current.set(a.pubkey, Date.now());
      scheduleRebuild();
    });
    const stopHuman = subscribeHumanActivity((pk) => {
      pulsesRef.current.set(pk, Date.now());
      scheduleRebuild();
    });
    const stopProfiles = observer.subscribeProfiles(() => scheduleRebuild());

    const stopLive = observer.subscribeLive((batch) => {
      const now = Date.now();
      let changed = false;
      for (const e of batch) {
        if (PROFILE_KINDS.has(e.kind)) {
          if (ingestProfileEvent(e)) changed = true;
        } else if (TRACE_KINDS.has(e.kind)) {
          pulsesRef.current.set(e.pubkey, now);
          if (ingestTraceEvent(e)) changed = true;
        } else if (e.kind === 7 || e.kind === 20002 || e.kind === 40002) {
          pulsesRef.current.set(e.pubkey, now);
          changed = true;
        }
      }
      if (changed) scheduleRebuild();
    });

    // Progressive backfill: cached Trace day -> live 24h Trace messages -> all relay profiles (including offline!)
    void (async () => {
      const nowMs = Date.now();
      const todayKey = localDayKey(localDayStartMs(nowMs));
      const scopeKey = getCurrentCommunityScopeKey() ?? undefined;

      // 1. Instant warm-start from Trace's local IndexedDB day cache if present
      try {
        const cached = await readCachedDay(todayKey, scopeKey);
        if (active && cached?.events?.length) {
          for (const ev of cached.events) ingestTraceEvent(ev);
          rebuildNow();
        }
      } catch {
        // ignore cache read failures
      }

      if (!active || ctrl.signal.aborted) return;
      setLoadingStage("Loading 24h traces & full roster…");

      const sinceSec = Math.floor((nowMs - DAY_MS) / 1000);
      const untilSec = Math.floor(nowMs / 1000);

      // 2. Parallel load: 24h Trace messages (causal links) + kind 0 & 10100 profiles (everyone, even offline!)
      const tracePromise = observer
        .queryEventsPaged(
          { kinds: [9, 1111], since: sinceSec, until: untilSec, limit: 1000 },
          { maxEvents: 10_000, timeoutMs: 35_000, signal: ctrl.signal },
        )
        .then((evs) => {
          if (!active || ctrl.signal.aborted) return;
          for (const ev of evs) ingestTraceEvent(ev);
          scheduleRebuild();
        })
        .catch(() => {});

      const profilePromise = observer
        .queryEventsPaged(
          { kinds: [0, 10100], limit: 1000 },
          { maxEvents: 14_000, timeoutMs: 40_000, signal: ctrl.signal },
        )
        .then((evs) => {
          if (!active || ctrl.signal.aborted) return;
          for (const ev of evs) ingestProfileEvent(ev);
          scheduleRebuild();
        })
        .catch(() => {});

      await Promise.all([tracePromise, profilePromise]);
      if (!active || ctrl.signal.aborted) return;

      // Ensure Buzz profile metadata for traced stars so display names resolve crisply
      const sampleKeys = [...catalogRef.current.keys()].slice(0, 600);
      if (sampleKeys.length) observer.ensureProfiles(sampleKeys);

      setLoadingStage("");
      rebuildNow();

      // Initial presence poll across discovered people so online/away/offline status is accurate
      const humanKeys = [...catalogRef.current.values()]
        .filter((r) => !r.isAgent)
        .map((r) => r.pubkey);
      if (humanKeys.length) {
        void observer.pollPresenceForAuthors(humanKeys, ctrl.signal).then(() => {
          if (active) scheduleRebuild();
        });
      }
    })();

    const pollTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      const humanKeys = [...catalogRef.current.values()]
        .filter((r) => !r.isAgent)
        .map((r) => r.pubkey);
      if (humanKeys.length) {
        void observer.pollPresenceForAuthors(humanKeys, ctrl.signal).then(() => {
          if (active) scheduleRebuild();
        });
      }
    }, PRESENCE_POLL_MS);

    return () => {
      active = false;
      ctrl.abort();
      clearInterval(pollTimer);
      stopLive();
      stopProfiles();
      stopHuman();
      stopAgents();
      stopPresence();
      stopNb();
    };
    // Re-run backfill if Firehose connects live or cache is cleared
  }, [observer, firehose.status === "live", cacheEpoch, rebuildNow, scheduleRebuild]);

  const toggleFindMe = React.useCallback(() => {
    setFindMe((prev) => {
      const next = !prev;
      artPref.set("galaxy-me", next ? "1" : "0");
      if (next && myKey && snapshotRef.current) {
        const me = snapshotRef.current.starByPubkey.get(myKey);
        if (me) {
          setPinnedKey(myKey);
          engineRef.current?.focusOnStar(me);
        }
      }
      return next;
    });
  }, [myKey]);

  const toggleAutoOrbit = React.useCallback(() => {
    setAutoOrbit((prev) => {
      const next = !prev;
      artPref.set("galaxy-orbit", next ? "1" : "0");
      return next;
    });
  }, []);

  const resetView = React.useCallback(() => {
    setPinnedKey(null);
    setHoveredKey(null);
    engineRef.current?.resetCamera();
  }, []);

  // Contextual top subbar controls
  React.useEffect(() => {
    onControls(
      <>
        <div className="bv-trace-seg" role="group" aria-label="Galaxy stars">
          {(
            [
              ["all", "All"],
              ["traced", "Traced"],
              ["online", "Online"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`bv-trace-seg-btn${starFilter === id ? " on" : ""}`}
              aria-pressed={starFilter === id}
              onClick={() => setStarFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <span className="bv-bar-sep" aria-hidden />

        <div className="bv-trace-seg" role="group" aria-label="Galaxy trace arcs">
          {(
            [
              ["all", "All traces"],
              ["causal", "Causal"],
              ["citation", "Citations"],
              ["fleet", "Fleet"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`bv-trace-seg-btn${arcFilter === id ? " on" : ""}`}
              aria-pressed={arcFilter === id}
              onClick={() => setArcFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <span className="bv-bar-sep" aria-hidden />

        <button
          type="button"
          className={`bv-btn${findMe ? " on" : ""}`}
          aria-pressed={findMe}
          disabled={!myKey}
          onClick={toggleFindMe}
          title="Highlight and focus your star (M)"
        >
          Find me
        </button>
        <button
          type="button"
          className={`bv-btn${autoOrbit ? " on" : ""}`}
          aria-pressed={autoOrbit}
          onClick={toggleAutoOrbit}
          title="Toggle gentle orbital drift (Space)"
        >
          Orbit
        </button>
        <button
          type="button"
          className="bv-btn"
          onClick={resetView}
          title="Reset camera and clear selection (R)"
        >
          Reset
        </button>
      </>,
    );
  }, [
    onControls,
    starFilter,
    arcFilter,
    findMe,
    myKey,
    autoOrbit,
    toggleFindMe,
    toggleAutoOrbit,
    resetView,
  ]);

  React.useEffect(() => {
    return () => onControls(null);
  }, [onControls]);

  // Scoped keyboard shortcuts (R = reset, M = find me, Space = orbit, Escape = unpin)
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isEventInPluginScope(e, stageRef.current)) return;
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;
      if (e.key === "Escape") {
        setPinnedKey(null);
        setHoveredKey(null);
        return;
      }
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === "r") resetView();
      else if (k === "m" && myKey) toggleFindMe();
      else if (e.key === " ") {
        e.preventDefault();
        toggleAutoOrbit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [resetView, toggleFindMe, toggleAutoOrbit, myKey]);

  // 3D pointer orbit, zoom, hover pick, click pin
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    draggingRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = draggingRef.current;
    if (d.active) {
      const dx = e.clientX - d.lastX;
      const dy = e.clientY - d.lastY;
      if (Math.hypot(dx, dy) > 2) d.moved = true;
      d.lastX = e.clientX;
      d.lastY = e.clientY;
      engineRef.current?.orbitBy(-dx * 0.006, dy * 0.005);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const picked = engineRef.current?.pickStarAt(e.clientX - rect.left, e.clientY - rect.top, 18) ?? null;
    setHoveredKey((cur) => (cur === (picked?.pubkey ?? null) ? cur : picked?.pubkey ?? null));
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = draggingRef.current;
    if (!d.active) return;
    d.active = false;
    try {
      e.currentTarget.releasePointerCapture(d.pointerId);
    } catch {
      // ignore
    }
    if (!d.moved) {
      const rect = e.currentTarget.getBoundingClientRect();
      const picked = engineRef.current?.pickStarAt(e.clientX - rect.left, e.clientY - rect.top, 18) ?? null;
      if (picked) {
        setPinnedKey(picked.pubkey);
        engineRef.current?.focusOnStar(picked);
        observer.ensureProfiles([picked.pubkey]);
      } else {
        setPinnedKey(null);
      }
    }
  };

  const onPointerLeave = () => {
    if (!draggingRef.current.active) setHoveredKey(null);
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = Math.exp(Math.max(-240, Math.min(240, e.deltaY)) * 0.0014);
    engineRef.current?.zoomBy(factor);
  };

  const onDoubleClick = () => {
    resetView();
  };

  const hopToStar = (star: GalaxyStar) => {
    setPinnedKey(star.pubkey);
    engineRef.current?.focusOnStar(star);
    observer.ensureProfiles([star.pubkey]);
  };

  const stats = snapshot?.stats;
  const focusStar = focus && snapshot ? snapshot.stars[focus.centerIndex] : null;
  const adapterLabel = getWebGpuAdapterLabel() ?? "WebGPU";
  const nowMs = Date.now();

  return (
    <div className={`bv-galx${isLight ? " light" : " dark"}`} ref={stageRef}>
      <canvas
        ref={canvasRef}
        className="bv-galx-canvas"
        aria-label="Galaxy: WebGPU 3D cosmos of all people, agents, and traced causal connections"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerLeave}
        onWheel={onWheel}
        onDoubleClick={onDoubleClick}
      />

      {/* Crisp projected star labels for focused constellation & Find me */}
      <div className="bv-galx-labels" aria-hidden>
        {labels.map((lbl) => (
          <span
            key={lbl.star.pubkey}
            className={`bv-galx-lbl${lbl.isCenter ? " center" : ""}${lbl.star.isAgent ? " agent" : ""}${lbl.isMe ? " me" : ""}`}
            style={{ transform: `translate(${lbl.x.toFixed(1)}px, ${(lbl.y - 12).toFixed(1)}px)` }}
          >
            {lbl.star.name}
          </span>
        ))}
      </div>

      {gpuError && (
        <div className="bv-galx-error" role="alert">
          <strong>WebGPU unavailable</strong>
          <span>{gpuError}</span>
        </div>
      )}

      {/* Minimal bottom-left telemetry HUD */}
      <div className="bv-galx-hud" role="status" aria-label="Galaxy telemetry">
        <div className="bv-galx-hud-row">
          <span className="bv-galx-badge">{adapterLabel}</span>
          {stats ? (
            <>
              <span className="bv-galx-metric">
                <strong>{stats.humans.toLocaleString()}</strong> people
              </span>
              <span className="bv-galx-sep" aria-hidden>
                ·
              </span>
              <span className="bv-galx-metric agent">
                <strong>{stats.agents.toLocaleString()}</strong> agents
              </span>
              <span className="bv-galx-sep" aria-hidden>
                ·
              </span>
              <span className="bv-galx-metric">
                <strong>{(stats.active + stats.online).toLocaleString()}</strong> online
              </span>
              <span className="bv-galx-sep" aria-hidden>
                ·
              </span>
              <span className="bv-galx-metric offline">
                <strong>{stats.offline.toLocaleString()}</strong> offline
              </span>
              <span className="bv-galx-sep" aria-hidden>
                ·
              </span>
              <span className="bv-galx-metric trace">
                <strong>{(stats.causalArcs + stats.citationArcs).toLocaleString()}</strong> traced links
              </span>
            </>
          ) : (
            <span className="bv-galx-metric">{gpuReady ? "Mapping galaxy…" : "Starting WebGPU…"}</span>
          )}
        </div>
        <div className="bv-galx-legend">
          <span className="bv-galx-key">
            <span className="bv-galx-dot human" aria-hidden />
            Person
          </span>
          <span className="bv-galx-key">
            <span className="bv-galx-dot agent" aria-hidden />
            Agent
          </span>
          <span className="bv-galx-key">
            <span className="bv-galx-dot offline" aria-hidden />
            Offline
          </span>
          <span className="bv-galx-key">
            <span className="bv-galx-line causal" aria-hidden />
            Trace
          </span>
          <span className="bv-galx-key">
            <span className="bv-galx-line citation" aria-hidden />
            Citation
          </span>
          {loadingStage && <span className="bv-galx-loading">{loadingStage}</span>}
        </div>
      </div>

      {/* Focused star & traced constellation card */}
      {focus && focusStar && (
        <aside className="bv-galx-card" aria-label="Star constellation details">
          <div className="bv-galx-card-head">
            <div className="bv-galx-card-title-wrap">
              <span className={`bv-galx-status-dot ${focusStar.status}`} aria-hidden />
              <strong className="bv-galx-card-title">{focusStar.name}</strong>
              <span className={`bv-galx-kind-pill${focusStar.isAgent ? " agent" : ""}`}>
                {focusStar.isAgent ? "Agent" : "Person"}
              </span>
            </div>
            {pinnedKey && (
              <button
                type="button"
                className="bv-galx-card-close"
                aria-label="Unpin constellation"
                onClick={() => setPinnedKey(null)}
              >
                ×
              </button>
            )}
          </div>

          <div className="bv-galx-card-meta">
            <span>{statusLabel(focusStar.status)}</span>
            {focusStar.eventCount > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>{focusStar.eventCount} events (24h)</span>
              </>
            )}
            {focusStar.lastActiveMs > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>{formatAgo(focusStar.lastActiveMs, nowMs)}</span>
              </>
            )}
          </div>

          {focus.owner && (
            <div className="bv-galx-card-row">
              <span className="bv-galx-card-k">Owner</span>
              <button
                type="button"
                className="bv-galx-peer-chip"
                onClick={() => hopToStar(focus.owner!)}
              >
                {focus.owner.name}
              </button>
            </div>
          )}

          {focus.ownedAgents.length > 0 && (
            <div className="bv-galx-card-row">
              <span className="bv-galx-card-k">Agents ({focus.ownedAgents.length})</span>
              <div className="bv-galx-chips">
                {focus.ownedAgents.slice(0, 6).map((ag) => (
                  <button
                    key={ag.pubkey}
                    type="button"
                    className="bv-galx-peer-chip agent"
                    onClick={() => hopToStar(ag)}
                  >
                    {ag.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {focus.peers.length > 0 ? (
            <div className="bv-galx-card-section">
              <div className="bv-galx-card-k">
                Traced connections ({focus.peers.length})
              </div>
              <div className="bv-galx-peer-list">
                {focus.peers.slice(0, compact ? 5 : 8).map((link) => {
                  const chName = link.sampleChannelId
                    ? observer.getChannelName(link.sampleChannelId)
                    : undefined;
                  return (
                    <div key={`${link.peer.pubkey}:${link.kind}`} className="bv-galx-peer-item">
                      <button
                        type="button"
                        className="bv-galx-peer-btn"
                        onClick={() => hopToStar(link.peer)}
                      >
                        <span className={`bv-galx-dot-sm ${link.peer.isAgent ? "agent" : link.peer.status}`} />
                        <span className="bv-galx-peer-name">{link.peer.name}</span>
                        <span className={`bv-galx-peer-kind ${link.kind}`}>
                          {arcKindLabel(link.kind)}
                          {link.weight > 1 ? ` ×${link.weight}` : ""}
                        </span>
                      </button>
                      {link.sampleChannelId && observer.canNavigate() && (
                        <button
                          type="button"
                          className="bv-galx-open-btn"
                          title={chName ? `Open traced message in #${chName}` : "Open traced message in Buzz"}
                          onClick={() =>
                            void observer.navigateToConversation(link.sampleChannelId!, {
                              messageId: link.sampleEventId,
                              threadRootId: link.sampleThreadId,
                            })
                          }
                        >
                          ↗
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="bv-galx-card-empty">
              No 24h traced arcs yet — rendered in catalog as {statusLabel(focusStar.status).toLowerCase()}.
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
