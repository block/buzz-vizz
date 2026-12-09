// Presence's live telemetry, bottom left: the kinds it listens for, each with a pip that fires as
// one arrives and its rate over the last minute, and above them a short stream of the latest events.
import { React } from "./react";
import { subscribePresenceTap, type PresenceTap } from "./art-counters";

const KINDS: { kind: number; label: string; wire: string }[] = [
  { kind: 20001, label: "presence", wire: "ephemeral" },
  { kind: 20002, label: "typing", wire: "ephemeral" },
  { kind: 9, label: "message", wire: "regular" },
  { kind: 1111, label: "reply", wire: "regular" },
  { kind: 7, label: "reaction", wire: "regular" },
];
const STREAM = 40;
const RATE_WINDOW_MS = 60_000;
const PIP_GAP_MS = 180;
const TELEMETRY_TICK_MS = 500;

type Line = { id: number; kind: number; who: string; agent: boolean; what: string };

const what = (t: PresenceTap) => {
  if (t.kind === 20001) return t.status || "ping";
  const k = KINDS.find((x) => x.kind === t.kind);
  return k?.label ?? String(t.kind);
};

export function PresenceTelemetry() {
  const pips = React.useRef(new Map<number, HTMLSpanElement>());
  const firedAt = React.useRef(new Map<number, number>());
  const times = React.useRef(new Map<number, number[]>());
  const pending = React.useRef<Line[]>([]);
  const seq = React.useRef(0);
  const [rates, setRates] = React.useState<Record<number, number>>({});
  const [stream, setStream] = React.useState<Line[]>([]);

  React.useEffect(() => {
    const pipResetTimers = new Map<number, ReturnType<typeof setTimeout>>();
    const off = subscribePresenceTap((t) => {
      const now = performance.now();
      const arr = times.current.get(t.kind) ?? [];
      arr.push(now);
      times.current.set(t.kind, arr);
      if (now - (firedAt.current.get(t.kind) ?? 0) > PIP_GAP_MS) {
        firedAt.current.set(t.kind, now);
        const el = pips.current.get(t.kind);
        if (el) {
          el.classList.add("on");
          const prevTimer = pipResetTimers.get(t.kind);
          if (prevTimer) clearTimeout(prevTimer);
          pipResetTimers.set(
            t.kind,
            setTimeout(() => {
              el.classList.remove("on");
              pipResetTimers.delete(t.kind);
            }, 320),
          );
        }
      }
      pending.current.push({ id: seq.current++, kind: t.kind, who: t.pubkey.slice(0, 8), agent: t.agent, what: what(t) });
      if (pending.current.length > STREAM) pending.current.splice(0, pending.current.length - STREAM);
    });
    const tick = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      const now = performance.now();
      const next: Record<number, number> = {};
      for (const k of KINDS) {
        const arr = (times.current.get(k.kind) ?? []).filter((x) => now - x <= RATE_WINDOW_MS);
        times.current.set(k.kind, arr);
        next[k.kind] = arr.length;
      }
      setRates((prev) => {
        for (const k of KINDS) {
          if ((prev[k.kind] ?? 0) !== next[k.kind]) return next;
        }
        return prev;
      });
      if (pending.current.length) {
        const fresh = pending.current;
        pending.current = [];
        setStream((s) => [...s, ...fresh].slice(-STREAM));
      }
    }, TELEMETRY_TICK_MS);
    return () => {
      off();
      clearInterval(tick);
      for (const timer of pipResetTimers.values()) clearTimeout(timer);
      pipResetTimers.clear();
    };
  }, []);

  return (
    <div className="art-nostr-tag art-pt" aria-hidden>
      <div className="art-pt-stream">
        {stream.map((l) => (
          <div key={l.id}>
            <span className="art-pt-k">{l.kind}</span> <span className={l.agent ? "art-pt-agent" : undefined}>{l.agent ? "agent" : "human"}</span>{" "}
            <span className="pii-id">{l.who}</span> <span className="art-pt-what">{l.what}</span>
          </div>
        ))}
      </div>
      {KINDS.map((k) => (
        <div key={k.kind}>
          <span
            className="art-pt-pip"
            ref={(el) => {
              if (el) pips.current.set(k.kind, el);
            }}
          />
          <span className="art-nostr-n">nostr</span>&nbsp;kind {k.kind} · {k.label} · {k.wire}
          <span className="art-pt-rate">{rates[k.kind] ?? 0}/min</span>
        </div>
      ))}
    </div>
  );
}
