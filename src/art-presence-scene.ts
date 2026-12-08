// The Presence vignette's canvas scene: a disc of people heard from on kind 20001 and, on a layer
// floating above it, the agents seen at work, each tied by a line to the person who owns it.
//
// People: every pubkey that sends kind 20001 heartbeats. A pubkey is uniformly random hex, so its
// first 16 hex digits are a stable (u, v) in the unit square, mapped into the disc: the same person
// lands in the same place every time. Height says how present they are: anyone who typed, posted or
// reacted in the last five minutes rises to a second layer, bright and a little larger; the rest stay
// on the disc, medium if online, dim if away.
// A heartbeat flashes the dot and pulses a ring. Nobody heard from fades after ~90 s and is gone at
// 4.5 min; an "offline" heartbeat fades the dot in three seconds.
//
// Agents never send kind 20001, so an agent is here while it is active: any event that carries its
// owner's NIP-OA auth tag (typing pulses every few seconds while it works, messages, reactions).
// An agent hovers over its owner at a fixed bearing from its own key: on the top layer while busy
// (heard from in the last 2 min), sinking to the third layer when idle, fading out from 6 min and
// gone at 10. A new agent rises out of its owner. If the owner isn't pinging, a faint ring on the
// disc stands in for them. So, bottom up: idle people, active people, idle agents, busy agents.
//
// Camera: top-down by default. Drag up and down to pivot the disc, sideways to spin it, double-click
// to go back to top-down. The pose is kept across reloads. Left alone, the disc turns slowly like a
// lazy Susan (not with reduced motion).
//
// There is no cap on people: dot size and spacing shrink with the count, repulsion uses a grid,
// and dots are drawn in batched paths. A hard ceiling (MAX_DOTS) only guards against runaway input.
import { dimAt, pullAt, pulseAt, pulseLead, pulseSchedule, seqScript, SLOT_S, TURN_S, turnAt, type PulseSchedule, type SeqScript } from "./art-presence-sequence";
import { artPref } from "./art-audio";
import { groupInfo, groupOrder, neighborhoodGroup, neighborhoodOf } from "./art-neighborhoods";
import { ThemeEase, clamp01, mix, rgba, smooth, type RGB } from "./art-flaps-theme";

/** Hovering a person: their neighborhood, in counts only (no names, keys or channels). */
export type HoverInfo = { x: number; y: number; label: number; loose: boolean; here: number; active: number; online: number; away: number; agents: number; busy: number; channels: number; related: number[] };
export type PresenceStats = { online: number; away: number; active: number; humans: number; agents: number; busy: number };

// ---- tuning knobs
const MAX_DOTS = 30_000;
const MAX_RINGS = 600;
const DIM_FROM_MS = 90_000; // fully bright until here
const DIM_HALF_MS = 180_000; // 30% bright here (the relay's own window)
const GONE_MS = 270_000; // invisible here, then dropped
const HERE_MS = 180_000; // counted as here
const ACTIVE_MS = 300_000; // typed, posted or reacted this recently: lit up
const AGENT_BUSY_MS = 120_000; // an agent heard from this recently rides the top layer
const AGENT_FADE_FROM_MS = 360_000; // then it fades out by AGENT_GONE_MS
const AGENT_GONE_MS = 600_000;
const LEAVE_MS = 3_000; // an "offline" heartbeat fades this fast
const APPEAR_MS = 900;
const TRAIL_MS = 1_600; // a contrail point fades over this long
const TRAIL_EVERY_MS = 40;
const TRAIL_POINTS = 28;
/** The altitude scale's rings sit just outside the disc; the fit measures them, not the disc. */
const RING_R = 1.08;
/** "Find me": a blue opposite the agents' yellow on the color wheel. */
const ME: RGB = [72, 136, 255];
/** Depth of field: blur radius (px) per unit of log-scale away from the focal plane, and its cap. */
const BOKEH_PX = 10;
const BOKEH_MAX = 5;
/** The tour's pull: how far a lit neighborhood draws in toward its middle (0..1 of the way). */
const TIGHTEN = 0.22;
const GATHER = 0.4; // how far every cluster draws in for the sequence's gather, so the disc visibly sorts
const TIGHTEN_LIT = 0.5; // and how far the lit one goes on its beat, from there
const FOCUS_EASE_S = 0.5; // how fast the lens pulls focus onto the lit cluster
/** Hover crossfade: time constant, and how many tint levels it steps through. */
const HOVER_FADE_MS = 90;
const HOVER_LEVELS = 64; // fine enough that a slow fade (the tour's closing lift) never shows steps
/**
 * The blur steps a defocused dot snaps to (px), rendered onto progressively downscaled offscreen
 * layers and composited with hardware bilinear upscaling (zero ctx.filter Gaussian passes, which
 * stall CoreGraphics/WKWebView at 60 FPS on Retina displays).
 */
const BLUR_STEPS = [1.2, 2.8, 5.2];
const BLUR_LAYER_SCALES = [0.28, 0.14, 0.075];
/** Below this blur (px) a dot is in focus and drawn sharp on the stage itself. */
const BLUR_FROM = 0.4;
/** Past this tilt (radians) the view is "across the planes", and a saved zoom-in is let go. */
const EDGE_TILT = 1.3;
/** Room for the widest level label ("humans · online"), plus its gap. */
const LABEL_W = 120;
const Z_EASE_S = 0.9; // how fast a dot moves between layers (a new agent rises out of its owner at this pace)
// The rule: height is activity. Five contours, one `step` apart, with the disc (0) as the line
// between people who are doing something and everyone else:
//   +2 busy agents · +1 idle agents · 0 active people · -1 online people · -2 away people
const Z_AWAY = -2;
const Z_ONLINE = -1;
const Z_ACTIVE = 0;
const Z_AGENT_IDLE = 1;
const Z_AGENT_BUSY = 2;
const CONTOURS: { z: number; label: string; agent: boolean }[] = [
  { z: Z_AWAY, label: "humans · away", agent: false },
  { z: Z_ONLINE, label: "humans · online", agent: false },
  { z: Z_ACTIVE, label: "humans · active", agent: false },
  { z: Z_AGENT_IDLE, label: "agents · idle", agent: true },
  { z: Z_AGENT_BUSY, label: "agents · busy", agent: true },
];
const RING_MS = 1_900;
const FLASH_MS = 420;
const MIN_RING_GAP_MS = 250; // one person never spawns rings faster than this
const AGENT_RING_GAP_MS = 2_500; // agents pulse typing every ~3 s; one ring per pulse at most
const SPRING = 1.1; // 1/s toward home
const REPEL = 3.2; // 1/s, times the overlap
const DRIFT_PX = 60;
const ALPHA_STEPS = 12; // dots are batched into this many alpha buckets per color
// How bright a person is, by how present they are.
const LEVEL_ACTIVE = 1;
// Full white: size, halo and height set active people apart, not brightness.
const LEVEL_ONLINE = 1;
const LEVEL_AWAY = LEVEL_ONLINE; // same white as online; smaller dots set them apart
// Camera
const MAX_TILT = 1.53; // radians from top-down: down to looking across the disc, almost edge-on
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 6;
const DEFAULT_TILT = 1.25; // steeply tipped, so the slow turn reads
const DRAG_RAD_PER_PX = 0.006;
const CAM_EASE_S = 0.12;
const LAZY_SUSAN = (Math.PI * 2) / 240; // rad/s: one slow turn every four minutes

type Dot = {
  pk: string;
  agent: boolean;
  owner: string; // agents only
  hx: number; // home, CSS px in the disc's own (top-down) frame; agents follow the owner each frame
  hy: number;
  x: number;
  y: number;
  away: boolean;
  activeAt: number; // people: last typing, message or reaction (performance.now()), or -Infinity
  lastAt: number; // performance.now() of the last heartbeat or activity
  leftAt: number; // 0 or when an "offline" arrived
  born: number;
  ringAt: number;
  ang: number; // agents: bearing around the owner
  ph1: number;
  ph2: number;
  // per frame
  a: number; // overall visibility 0..1
  vx: number; // spring target
  vy: number;
  r: number;
  dx: number; // draw position (projected), with wobble
  dy: number;
  ds: number; // perspective scale
  bk: number; // bokeh: extra blur radius in px (0 = in focus)
  hv?: number; // hover dimming, 0 (lit) to 1 (sunk), eased so hovering crossfades
  hvAt?: number;
  z: number; // current height above the disc, CSS px (eases toward its layer)
  zq: boolean; // seeded: jump straight to its layer on the first frame
  zt: number; // the level it is heading for
  trail: number[]; // contrail while changing level: x, y, z (disc frame), t, repeated
  trailAt: number;
};
type Ring = { d: Dot; t0: number };

const hex = (pk: string, from: number) => {
  const n = parseInt(pk.slice(from, from + 8), 16);
  return Number.isNaN(n) ? 0.5 : n / 0x100000000;
};
const num = (k: string, d: number) => {
  const v = Number(artPref.get(k, String(d)));
  return Number.isFinite(v) ? v : d;
};

export class PresenceScene {
  frameMs = 0;
  private g: CanvasRenderingContext2D;
  private te: ThemeEase;
  private W = 0;
  private H = 0;
  private dpr = 1;
  private reduced = false;
  private active = true;
  private last = 0;
  private dots = new Map<string, Dot>();
  private rings: Ring[] = [];
  private dirty = true; // layout depends on the head count
  private trailing = new Set<Dot>();
  private arcOnly = location.hash.includes("parc");
  /** Depth of field: B toggles it; `#art&pdof=0` / `=1` forces it, for snapshots. */
  private dof = /pdof=([01])/.exec(location.hash)?.[1] ? /pdof=1/.test(location.hash) : artPref.get("presence-dof", "1") === "1";
  toggleDof() {
    this.dof = !this.dof;
    artPref.set("presence-dof", this.dof ? "1" : "0");
    return this.dof;
  }
  /** Hover: the pointer (stage px), the person under it, and their neighborhood (-1: none). */
  // `#art&phover=X,Y` parks a pointer there, for snapshots.
  private pointer: { x: number; y: number } | null = ((m) => (m ? { x: +m[1], y: +m[2] } : null))(/phover=(\d+),(\d+)/.exec(location.hash));
  private hoverDot: Dot | null = null;
  hoverGroup = -1;
  private hoverRelated: number[] = [];
  /** 0: in the hovered neighborhood, 2: everyone else. Agents go with their owner. */
  private tierOf(d: Dot, hg: number) {
    const k = neighborhoodGroup(d.agent ? d.owner : d.pk);
    return k === hg ? 0 : 2;
  }
  /** The camera sequence (P): when it started (0: not running), and what it's driving. */
  private seqAt = 0;
  private seqFrom = 0;
  private script: SeqScript | null = null;
  private seqOff = 0;
  /** How far the sequence has let the stack drop toward the bottom of the stage (0..1, eased). */
  private seqDrop = 0;
  private seqRiseTilts: [number, number] = [0, 0];
  private seqRise = 0; // the closing rise, 0 to 1; it takes the picture's downward slide back out
  /** The sequence played out: keep its framing until the camera is next touched. */
  private seqStay = false;
  /** How far apart the levels stand (1: their usual spacing); the sequence plays with it. */
  private zs = 1;
  /** The tour's turns: each cluster's swing to the front (radians), worked out as its turn starts. */
  private seqTurns: number[] = [];
  private seqTurnOff = 0;
  private seqGroups: number[] = [];
  private seqPulse = -1; // seconds into the neighborhood tour (-1: none)
  private seqCard: 0 | 1 | 2 = 0;
  private seqGather = 0;
  /** How scattered the people are, for the sequence's opening star field (0: their real places). */
  private scatter = 0;
  /** Every cluster, for the gather before the tour (the tour itself visits only the biggest). */
  private seqAll: number[] = [];
  /** Where the lens focuses: the scale of the lit cluster's middle (1: the disc's middle), eased. */
  private focusPf = 1;
  private focusSum = 0;
  private focusN = 0;
  private focusGroup = -1;
  /** The tour's pull: each lit neighborhood draws in toward its middle, eased with a little snap. */
  private tighten = new Map<number, { x: number; y: number; k: number; n: number }>();
  private seqIndex = new Map<number, number>(); // group key to its place in the pulse order
  private seqPulses: PulseSchedule = { n: 0, total: 0 };
  private clock = 0;
  private seqGo = false;
  private rate = 1;
  /** `#art&pseq=S` holds the sequence S seconds in once the neighborhoods load, for snapshots. */
  private seqHold = ((m) => (m ? +m[1] : null))(/pseq=([\d.]+)/.exec(location.hash));
  /** Start the sequence, or stop it if it's running. Returns whether it's running. */
  playSequence() {
    if (this.seqAt) {
      this.stopSequence();
      return false;
    }
    if (!this.grouped) {
      this.grouped = true;
      this.dirty = true;
    }
    this.seqAt = this.last || performance.now(); // the frame clock, so the script and the spin step together
    for (const d of this.trailing) d.trail.length = 0; // trails laid down before it would streak once it scatters everyone
    this.trailing.clear();
    this.seqFrom = this.tilt;
    this.seqOff = 0;
    this.seqTurns = [];
    this.seqTurnOff = 0;
    this.seqGroups = groupOrder();
    this.seqAll = this.seqGroups.slice();
    this.script = seqScript(this.seqFrom, this.seqGroups.length, this.lineTilt());
    // The tour visits only the biggest. Schedule and index just those, so the last of them is the
    // one that stays lit for the lift, and nothing past them ever lights.
    this.seqGroups = this.seqGroups.slice(0, this.script.tour);
    this.seqPulses = pulseSchedule(this.seqGroups.length);
    this.seqIndex = new Map(this.seqGroups.map((k, i) => [k, i]));
    return true;
  }
  /**
   * Hand the camera back where the sequence left it. Played out to the end, the framing stays as it
   * was (no last move); the first drag, scroll or double-click lets it ease back.
   */
  stopSequence(natural = false) {
    if (!natural) this.seqStay = false;
    if (!this.seqAt) return;
    this.seqStay = natural;
    this.seqAt = 0;
    this.seqPulse = -1;
    this.seqCard = 0;
    if (!natural) this.seqGather = 0; // played out, the clusters stay part gathered (eased off on the next touch)
    this.scatter = 0;
    this.focusGroup = -1;
    this.zs = 1;
    this.tighten.clear();
    this.rate = 1;
    this.tiltT = this.tilt;
    this.spinT = this.spin;
    this.userZoomT = this.userZoom;
    this.savePose();
  }
  get sequencing() {
    return this.seqAt > 0;
  }
  /** During the neighborhood pass, which one is lit ("Neighborhood 3"), for a caption. */
  /** While a card is up: which one, and how many clusters there are. */
  /** Where the top ring's far edge is on screen (CSS px), for the sequence's titles to sit on. */
  titleAt: { x: number; y: number } | null = null;
  seqCaption() {
    return this.seqAt && this.seqCard ? { card: this.seqCard, clusters: this.seqAll.length } : null;
  }
  /** During the tour, the stats of the neighborhood it's on, and its place in the tour. */
  seqStats(now: number): (HoverInfo & { index: number; of: number; clusters: number }) | null {
    if (!this.seqAt || this.seqPulse < 0) return null;
    const i = pulseLead(this.seqPulse, this.seqPulses);
    const k = i >= 0 ? this.seqGroups[i] : undefined;
    const h = k === undefined ? null : this.groupStats(k, now, 0, 0);
    return h ? { ...h, index: i + 1, of: this.seqGroups.length, clusters: this.seqAll.length } : null;
  }
  /**
   * The tilt at which the agents' busy ring is seen exactly edge-on, as a straight line. Measured,
   * not derived: trace the ring through the real projection (soft perspective limit and all) at
   * each candidate tilt and keep the one where its outline is thinnest, refined to a fine step.
   */
  private lineTilt() {
    const z = Z_AGENT_BUSY * this.step;
    const save = [this.ct, this.st, this.cs, this.ss, this.mid, this.fitting] as const;
    this.cs = 1;
    this.ss = 0;
    this.mid = 0;
    this.fitting = true;
    const thickness = (t: number) => {
      this.ct = Math.cos(t);
      this.st = Math.sin(t);
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < 96; i++) {
        const a = (i / 96) * Math.PI * 2;
        this.proj(this.cx + Math.cos(a) * this.rx * RING_R, this.cy + Math.sin(a) * this.ry * RING_R, z);
        lo = Math.min(lo, this.py);
        hi = Math.max(hi, this.py);
      }
      return hi - lo;
    };
    let best = 1.2;
    let bestH = Infinity;
    for (let t = 1.0; t <= MAX_TILT; t += 0.005) {
      const h = thickness(t);
      if (h < bestH) [best, bestH] = [t, h];
    }
    for (let t = best - 0.005; t <= best + 0.005; t += 0.0002) {
      const h = thickness(t);
      if (h < bestH) [best, bestH] = [t, h];
    }
    [this.ct, this.st, this.cs, this.ss, this.mid, this.fitting] = save;
    return best;
  }
  private stepSeq(dt: number) {
    const s = this.seqHold ?? Math.max(0, this.last - this.seqAt) / 1000;
    if (!this.script || s >= this.script.end) {
      return this.stopSequence(true);
    }
    const p = this.script.pose(s);
    this.tilt = this.tiltT = p.tilt;
    this.userZoom = this.userZoomT = p.zoom;
    this.spin = this.spinT = this.spin + dt * LAZY_SUSAN * p.spinVel + (p.spinOff - this.seqOff);
    this.seqOff = p.spinOff;
    this.zs = p.lift;
    const turn = this.tourTurn(p.pulse, p.spinVel);
    this.spin = this.spinT = this.spin + (turn - this.seqTurnOff);
    this.seqTurnOff = turn;
    this.rate = p.rate;
    this.seqPulse = p.pulse;
    this.seqCard = p.card;
    this.seqRise = p.rise;
    this.seqRiseTilts = [p.riseFrom, p.riseTo];
    this.seqGather = p.gather;
    this.scatter = p.scatter;
  }

  /**
   * How far the tour has turned the disc, `t` seconds in: each cluster in turn swings toward the
   * front (the bottom of the screen, nearest the camera), the short way round, so the lit one sits
   * in front of the rest. Each swing is measured as it starts, from where the disc will be by then.
   */
  private tourTurn(t: number, spinVel: number) {
    if (t < 0) return this.seqTurnOff;
    const n = this.seqGroups.length;
    const i = Math.min(n - 1, Math.floor(t / SLOT_S));
    while (this.seqTurns.length <= i) {
      const k = this.seqTurns.length;
      const done = this.seqTurns.reduce((a, b) => a + b, 0);
      this.seqTurns.push(this.frontTurn(this.seqGroups[k], this.spin + (done - this.seqTurnOff) + TURN_S * LAZY_SUSAN * spinVel));
    }
    let off = 0;
    for (let k = 0; k < this.seqTurns.length; k++) off += this.seqTurns[k] * turnAt(Math.max(t, 0), k);
    return off;
  }
  /** The turn that brings `group`'s middle to the front, given the disc will be at `spin`. */
  private frontTurn(group: number | undefined, spin: number) {
    if (group === undefined) return 0;
    let u = 0;
    let v = 0;
    for (const d of this.dots.values()) {
      if (d.agent || neighborhoodGroup(d.pk) !== group) continue;
      u += (d.x - this.cx) / this.rx;
      v += (d.y - this.cy) / this.ry;
    }
    if (!u && !v) return 0;
    // A point at angle a sits at a + spin on screen; the front is +pi/2 (straight down, nearest).
    const d = Math.PI / 2 - Math.atan2(v, u) - spin;
    return d - Math.PI * 2 * Math.round(d / (Math.PI * 2));
  }
  /**
   * The tour's pull: once a neighborhood is lit, its people draw in toward their middle by up to
   * TIGHTEN, on a curve that overshoots a touch and settles (snappy, but eased), and let go as it
   * fades.
   */
  private stepTighten(people: Dot[], dt: number) {
    this.tighten.clear();
    if (!this.seqAt) {
      // After the sequence: hold its resting gather, and ease it off once the camera is touched.
      if (!this.seqStay) this.seqGather *= this.reduced ? 0 : Math.exp(-dt / 1.5);
      if (this.seqGather < 0.002) {
        this.seqGather = 0;
        return;
      }
    }
    // Everyone gathers in part way; the lit cluster pulls the rest of the way on its beat.
    const base = GATHER * this.seqGather;
    if (base > 0.001) for (const k of this.seqAll) this.tighten.set(k, { x: 0, y: 0, k: base, n: 0 });
    if (this.seqPulse >= 0)
      for (const [k, i] of this.seqIndex) {
        const pull = pullAt(this.seqPulse, i, this.seqPulses);
        const kk = base + (TIGHTEN_LIT - base) * pull;
        if (Math.abs(kk) > 0.001) this.tighten.set(k, { x: 0, y: 0, k: kk, n: 0 });
      }
    if (!this.tighten.size) return;
    for (const d of people) {
      const tg = this.tighten.get(neighborhoodGroup(d.pk));
      if (!tg) continue;
      tg.x += d.x;
      tg.y += d.y;
      tg.n++;
    }
    for (const [k, tg] of this.tighten) {
      if (!tg.n) this.tighten.delete(k);
      else {
        tg.x /= tg.n;
        tg.y /= tg.n;
      }
    }
  }
  /**
   * Pull focus: during the tour the lens racks onto the lit cluster (the mean scale of its people,
   * measured last frame), and back to the disc's middle otherwise.
   */
  private stepFocus(dt: number) {
    const target = this.focusN ? this.focusSum / this.focusN : 1;
    this.focusPf += (target - this.focusPf) * (this.reduced ? 1 : 1 - Math.exp(-dt / FOCUS_EASE_S));
    this.focusSum = 0;
    this.focusN = 0;
    const i = this.seqPulse >= 0 ? pulseLead(this.seqPulse, this.seqPulses) : -1;
    this.focusGroup = i >= 0 ? (this.seqGroups[i] ?? -1) : -1;
  }
  /**
   * Where `d` sits in the opening star field, as an offset from where it really is (scx, scy): a
   * spot spread evenly over the disc, fixed per key so it doesn't jump between frames.
   */
  private scx = 0;
  private scy = 0;
  private scatterOf(d: Dot) {
    let h = 2166136261;
    for (let i = 0; i < d.pk.length; i++) h = Math.imul(h ^ d.pk.charCodeAt(i), 16777619);
    const a = ((h >>> 0) / 4294967296) * Math.PI * 2;
    const r = Math.sqrt((Math.imul(h, 2654435761) >>> 0) / 4294967296) * RING_R * 0.92;
    this.scx = this.cx + Math.cos(a) * this.rx * r - d.x;
    this.scy = this.cy + Math.sin(a) * this.ry * r - d.y;
  }
  private findHover(people: Dot[]) {
    const p = this.pointer;
    this.hoverDot = null;
    this.hoverGroup = -1;
    this.hoverRelated = [];
    if (!p || this.dragging()) return;
    let best = 14 * 14;
    for (const d of people) {
      if (d.a < 0.3) continue;
      const dx = d.dx - p.x;
      const dy = d.dy - p.y;
      const q = dx * dx + dy * dy;
      if (q < best) {
        best = q;
        this.hoverDot = d;
      }
    }
    if (!this.hoverDot || !this.grouped) return;
    const k = neighborhoodGroup(this.hoverDot.pk);
    const info = groupInfo(k);
    if (!info) return;
    this.hoverGroup = k;
    this.hoverRelated = info.related;
  }
  hoverInfo(now: number): HoverInfo | null {
    const d = this.hoverDot;
    return d ? this.groupStats(this.hoverGroup, now, d.dx, d.dy) : null;
  }
  private groupStats(group: number, now: number, x: number, y: number): HoverInfo | null {
    const info = groupInfo(group);
    if (!info) return null;
    const h: HoverInfo = { x, y, label: info.label, loose: info.loose, here: 0, active: 0, online: 0, away: 0, agents: 0, busy: 0, channels: info.channels, related: info.related.map((r) => groupInfo(r)?.label ?? 0).filter(Boolean) };
    for (const o of this.dots.values()) {
      if (o.leftAt) continue;
      if (o.agent) {
        if (now - o.lastAt > AGENT_GONE_MS || neighborhoodGroup(o.owner) !== group) continue;
        h.agents++;
        if (now - o.lastAt <= AGENT_BUSY_MS) h.busy++;
        continue;
      }
      if (now - o.lastAt > HERE_MS || neighborhoodGroup(o.pk) !== group) continue;
      h.here++;
      if (now - o.activeAt <= ACTIVE_MS) h.active++;
      else if (o.away) h.away++;
      else h.online++;
    }
    return h;
  }
  /** "Find me": these keys (and, for an agent, its owner) are drawn on top in the complement of yellow. */
  private me = new Set<string>();
  setMe(keys: string[]) {
    this.me = new Set(keys);
  }
  private drawMe(now: number) {
    const g = this.g;
    const mine: Dot[] = [];
    for (const pk of this.me) {
      const d = this.dots.get(pk);
      if (!d) continue;
      mine.push(d);
      const o = d.agent ? this.dots.get(d.owner) : undefined;
      if (o && !o.agent && !this.me.has(o.pk)) mine.push(o);
    }
    const pulse = this.reduced ? 0.5 : (now % 1600) / 1600;
    for (const d of mine) {
      if (d.a < 0.02) continue;
      const rr = Math.max(3, d.r * d.ds * 1.25);
      g.fillStyle = rgba(ME, 1);
      g.beginPath();
      g.arc(d.dx, d.dy, rr, 0, Math.PI * 2);
      g.fill();
      // A ring that keeps opening out from it, so it can be found among thousands.
      g.strokeStyle = rgba(ME, 0.9 * (1 - pulse));
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(d.dx, d.dy, rr + 4 + 22 * pulse, 0, Math.PI * 2);
      g.stroke();
    }
  }
  private pf = 1; // the last projection's perspective scale (1 at the focal plane)
  /** Offscreen layers for out-of-focus dots: drawn sharp, then laid on the stage through a blur. */
  /** Offscreen layers for out-of-focus dots, half resolution (they're blurred anyway): far steps, then near. */
  private blurLayers: (HTMLCanvasElement | undefined)[] = [];
  private layerUsed: boolean[] = [];
  private layer(i: number) {
    const scale = BLUR_LAYER_SCALES[i % BLUR_STEPS.length] ?? 0.25;
    let c = this.blurLayers[i];
    if (!c) {
      c = this.blurLayers[i] = document.createElement("canvas");
      c.width = Math.max(1, Math.round(this.W * this.dpr * scale));
      c.height = Math.max(1, Math.round(this.H * this.dpr * scale));
    }
    const g = c.getContext("2d")!;
    if (!this.layerUsed[i]) {
      this.layerUsed[i] = true;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, c.width, c.height);
      g.setTransform(this.dpr * scale, 0, 0, this.dpr * scale, 0, 0);
    }
    return g;
  }
  /**
   * A thin lens focused on the disc's middle: the blur circle grows with how far a point is from
   * the focal plane, (D - F) / D, which in this projection is 1 - scale. Signed: positive in front
   * of the focal plane, negative behind. Top-down every dot is at the same depth, so nothing blurs.
   */
  private bokeh() {
    if (!this.dof && !this.seqAt) return 0; // the sequence is a shot: always with depth of field
    const c = BOKEH_PX * (this.pf - this.focusPf) * this.zoom * Math.sqrt(this.userZoom);
    return Math.max(-BOKEH_MAX, Math.min(BOKEH_MAX, c));
  }
  /** Lay the blur layers on: behind-focus ones under everything (farthest lowest), in-front ones on top. */
  private compositeBlur() {
    const g = this.g;
    const n = BLUR_STEPS.length;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    const lay = (i: number, op: GlobalCompositeOperation) => {
      if (!this.layerUsed[i]) return;
      g.globalCompositeOperation = op;
      g.drawImage(this.blurLayers[i]!, 0, 0, this.canvas.width, this.canvas.height);
    };
    for (let i = 0; i < n; i++) lay(i, "destination-over"); // each one under the last: the blurriest is deepest
    for (let i = 0; i < n; i++) lay(n + i, "source-over"); // the blurriest, nearest, last on top
    g.restore();
    this.layerUsed.fill(false);
  }
  private placed = false;
  // layout, CSS px
  private cx = 0;
  private cy = 0;
  private rx = 0;
  private ry = 0;
  private d0 = 40;
  private radius = 5;
  private reach = 30;
  private orbit = 20;
  private step = 50; // the height between two contours, CSS px
  // camera: wanted and eased pose
  // `#art&ptilt=0.9` forces a tilt, for snapshots.
  private tiltT = clamp(Number(/ptilt=([\d.]+)/.exec(location.hash)?.[1] ?? num("presence-tilt2", DEFAULT_TILT)), 0, MAX_TILT);
  private spinT = num("presence-spin", 0);
  private tilt = this.tiltT;
  private dragging = () => false;
  private spin = this.spinT;
  // projection, refreshed each frame
  private ct = 1;
  private st = 0;
  private cs = 1;
  private ss = 0;
  private focal = 1000;
  private oy = 0;
  private zoom = 1;
  private fitting = false;
  private userZoomT = clamp(Number(/pzoom=([\d.]+)/.exec(location.hash)?.[1] ?? num("presence-zoom", 1)), MIN_ZOOM, MAX_ZOOM); // `#art&pzoom=` for snapshots
  private userZoom = (this.fitEdgeOn(), this.userZoomT);
  private mid = 0; // unzoomed screen y of the stack's middle
  private px = 0; // proj() output
  private py = 0;
  private ps = 1;

  constructor(private canvas: HTMLCanvasElement) {
    this.g = canvas.getContext("2d")!;
    this.te = new ThemeEase(canvas);
    this.wireDrag();
  }

  setReducedMotion(v: boolean) {
    this.reduced = v;
  }
  refreshTheme() {
    this.te.refresh();
  }
  /** While false (tab hidden) heartbeats still update dots but spawn no rings. */
  setActive(v: boolean) {
    this.active = v;
    if (!v) this.last = 0;
  }

  resize(w: number, h: number, dpr: number) {
    this.W = w;
    this.H = h;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.blurLayers = [];
    this.layerUsed = [];
    this.dirty = true;
  }

  // ---- camera

  private wireDrag() {
    const cv = this.canvas;
    cv.style.cursor = "grab";
    cv.style.touchAction = "none";
    let drag: { id: number; x: number; y: number } | null = null;
    this.dragging = () => drag !== null;
    cv.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.stopSequence(); // grabbing the disc takes the camera back
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      cv.setPointerCapture(e.pointerId);
      cv.style.cursor = "grabbing";
    });
    cv.addEventListener("pointermove", (e) => {
      const r = cv.getBoundingClientRect();
      this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (!drag || e.pointerId !== drag.id) return;
      // Dragging up tips the far edge away, like pushing the disc back.
      this.tiltT = clamp(this.tiltT - (e.clientY - drag.y) * DRAG_RAD_PER_PX, 0, MAX_TILT);
      this.spinT -= (e.clientX - drag.x) * DRAG_RAD_PER_PX; // the near edge follows the pointer
      this.fitEdgeOn();
      drag.x = e.clientX;
      drag.y = e.clientY;
    });
    const end = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      cv.style.cursor = "grab";
      this.savePose();
    };
    cv.addEventListener("pointerup", end);
    cv.addEventListener("pointerleave", () => (this.pointer = null));
    cv.addEventListener("pointercancel", end);
    cv.addEventListener("dblclick", () => {
      this.stopSequence();
      this.tiltT = 0;
      this.userZoomT = 1;
      this.savePose();
    });
    // The wheel (or a trackpad pinch, which arrives as ctrl+wheel) zooms in and out.
    let saveAt = 0;
    cv.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.stopSequence();
        const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        this.userZoomT = clamp(this.userZoomT * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)), MIN_ZOOM, MAX_ZOOM);
        clearTimeout(saveAt);
        saveAt = window.setTimeout(() => this.savePose(), 300);
      },
      { passive: false },
    );
  }
  /**
   * Orbiting down to look across the planes lets go of any zoom-in, so the whole stack (rings and
   * labels) comes into view; the fit only frames it at zoom 1. The wheel can still zoom in after.
   */
  private fitEdgeOn() {
    if (this.tiltT > EDGE_TILT && this.userZoomT > 1) this.userZoomT = 1;
  }
  private savePose() {
    artPref.set("presence-tilt2", this.tiltT.toFixed(3));
    artPref.set("presence-spin", (this.spinT % (Math.PI * 2)).toFixed(3));
    artPref.set("presence-zoom", this.userZoomT.toFixed(3));
  }
  private stepCamera(dt: number) {
    if (this.seqAt) this.stepSeq(dt);
    else if (!this.reduced && !this.dragging()) {
      this.spinT += dt * LAZY_SUSAN;
      this.spin += dt * LAZY_SUSAN; // turn together, so the ease below doesn't lag the spin
    }
    const k = this.reduced ? 1 : 1 - Math.exp(-dt / CAM_EASE_S);
    this.tilt += (this.tiltT - this.tilt) * k;
    this.spin += (this.spinT - this.spin) * k;
    this.ct = Math.cos(this.tilt);
    this.st = Math.sin(this.tilt);
    // Far enough back that the rings' near edge (depth up to ~1.2 r edge-on) stays in front of the
    // soft limit below; nearer, the limit flattened the front of each ring into a straight cut.
    this.focal = 2.0 * Math.max(this.rx, this.ry); // strong perspective: the near edge looms, so heights read
    // Probe unspun: the disc is a circle, so its outline doesn't change as it turns.
    this.cs = 1;
    this.ss = 0;
    // Fit the tipped stack to the stage: measure its front edge and its top (the far edge of the
    // agents' layer, or of the disc), then zoom and center so both fit. Top-down this is a no-op.
    this.zoom = 1;
    this.mid = 0;
    this.oy = 0;
    this.fitting = true;
    // Trace the outline of the lowest and highest levels: in strong perspective the widest point
    // isn't at the middle, so sample around the circle.
    const measure = () => {
      let yBot = -Infinity;
      let yTop = Infinity;
      let half = 0;
      for (const z of [Z_AWAY * this.step, Z_AGENT_BUSY * this.step])
        for (let i = 0; i < 48; i++) {
          const a = (i / 48) * Math.PI * 2;
          this.proj(this.cx + Math.cos(a) * this.rx * RING_R, this.cy + Math.sin(a) * this.ry * RING_R, z);
          yBot = Math.max(yBot, this.py);
          yTop = Math.min(yTop, this.py);
          half = Math.max(half, Math.abs(this.px - this.cx));
        }
      return { yBot, yTop, half };
    };
    const { yBot, yTop, half } = measure();
    const top = 72;
    // The telemetry, bottom left, sits over the front of the rings otherwise. The sequence lets the
    // stack sit lower (the titles can overlap the front of it), eased so it never jumps.
    this.seqDrop += ((this.seqAt || this.seqStay ? 1 : 0) - this.seqDrop) * (this.reduced ? 1 : 1 - Math.exp(-dt / 3.5)); // slow, so it melts into the opening move
    const bottom = 210 - 150 * this.seqDrop;
    // The scale's labels hang off the right of the rings; keep room for them on both sides so it stays centered.
    const wAvail = this.W - 2 * (24 + LABEL_W);
    const hAvail = Math.max(40, this.H - top - bottom);
    const fit = (m: { yBot: number; yTop: number; half: number }) =>
      Math.max(0.2, Math.min(wAvail / Math.max(1, 2 * m.half), hAvail / Math.max(1, m.yBot - m.yTop)));
    this.zoom = fit({ yBot, yTop, half });
    // Through the closing rise the fit alone would zoom out and back in as the stack's outline
    // changes shape, a second move under the camera's; instead it goes straight from the fit at the
    // start of the rise to the fit at its end, on the rise's own curve.
    if (this.seqAt && this.seqRise > 0 && this.seqRise < 1) {
      const at = (t: number) => {
        this.zoom = 1; // measured unzoomed, like the fit above
        this.ct = Math.cos(t);
        this.st = Math.sin(t);
        return fit(measure());
      };
      const [a, b] = this.seqRiseTilts;
      const za = at(a);
      const zb = at(b);
      this.ct = Math.cos(this.tilt);
      this.st = Math.sin(this.tilt);
      this.zoom = za + (zb - za) * this.seqRise;
    }
    this.mid = (yTop + yBot) / 2;
    // The sequence also slides the whole picture down a tenth of the view, and the closing rise lifts it back. It's a screen shift after
    // the projection, so the perspective (the top ring edge-on as a line) is untouched.
    this.oy = top + hAvail / 2 + 0.1 * this.H * this.seqDrop * (1 - this.seqRise);
    this.fitting = false;
    this.userZoom += (this.userZoomT - this.userZoom) * k;
    this.cs = Math.cos(this.spin);
    this.ss = Math.sin(this.spin);
  }
  /**
   * Disc frame (top-down CSS px, height z above the disc) to the screen. The disc is spun in its
   * own unit circle so its elliptical footprint stays put, then tipped about the horizontal axis
   * and seen in gentle perspective. Results in px, py, ps.
   */
  private proj(x: number, y: number, z: number) {
    const u = (x - this.cx) / this.rx;
    const v = (y - this.cy) / this.ry;
    const X = (u * this.cs - v * this.ss) * this.rx;
    const Y = (u * this.ss + v * this.cs) * this.ry;
    z *= this.zs; // the sequence presses the levels together and opens them out
    const sy = Y * this.ct - z * this.st;
    const depth = (Y + z * this.ct) * this.st; // flat when top-down, so the layers line up there
    // Limit the scale, so a dot past the near edge (an agent orbiting an owner at the rim) can't blow up off screen.
    // Soft, so a curve passing the limit stays round instead of turning a corner.
    // The knee sits well past the stack's near edge, so the rings themselves stay true projective
    // curves (a ring seen edge-on comes out a straight line); only stray dots past it are tamed.
    const m = this.focal * 0.25;
    const w = this.focal * 0.07;
    const q = (this.focal - depth - m) / w;
    const s = this.focal / (m + w * (q > 20 ? q : Math.log1p(Math.exp(q))));
    const uz = this.fitting ? 1 : this.userZoom;
    const k = s * this.zoom * uz;
    this.px = this.cx + X * k;
    const raw = this.cy + sy * s;
    this.py = this.mid ? this.oy + (raw - this.mid) * this.zoom * uz : raw;
    // Dots keep their size when the stage fits itself; perspective scales them, and the wheel
    // zoom a little (by its square root), so zooming in also opens up the crowd.
    this.ps = s * Math.sqrt(uz);
    this.pf = s;
  }

  // ---- population

  private layout() {
    this.dirty = false;
    const mx = 48;
    const top = 72; // room for the readout
    const bottom = 80; // room for the Nostr tag and the logo
    this.cx = this.W / 2;
    this.cy = top + (this.H - top - bottom) / 2;
    // A true circle, so it reads as a disc when tipped.
    this.rx = this.ry = Math.max(40, Math.min((this.W - 2 * mx) / 2, (this.H - top - bottom) / 2));
    let people = 0;
    for (const d of this.dots.values()) if (!d.agent) people++;
    const area = Math.PI * this.rx * this.ry;
    this.d0 = Math.max(5, Math.min(60, Math.sqrt(area / Math.max(1, people)) * 0.75));
    this.radius = Math.max(1.2, Math.min(5, this.d0 * 0.17));
    this.reach = Math.max(10, Math.min(30, this.d0 * 1.6));
    this.orbit = Math.max(10, Math.min(40, this.d0 * 1.6));
    this.step = this.ry * 0.15;
    for (const d of this.dots.values()) if (!d.agent) this.homeOf(d.pk, d);
    if (!this.placed && this.W > 1) {
      // Dots seeded before the first real size were placed against a 0×0 stage; put them home
      // so nothing flies in from the corner.
      this.placed = true;
      for (const pass of [false, true])
        for (const d of this.dots.values()) {
          if (d.agent !== pass) continue;
          if (d.agent) this.agentHome(d); // after the people, so owners are already home
          d.x = d.hx;
          d.y = d.hy;
        }
    }
  }
  /**
   * A person's home in the disc: their neighborhood (near the people they share channels with) once
   * the member lists are in, else a spot from their key. `#art&pgroup=0` keeps the key spots.
   */
  private homeOf(pk: string, out: { hx: number; hy: number }) {
    const n = this.grouped ? neighborhoodOf(pk) : undefined;
    let u: number;
    let v: number;
    if (n) [u, v] = n;
    else {
      const a = hex(pk, 0) * Math.PI * 2;
      const rr = Math.sqrt(hex(pk, 8));
      u = Math.cos(a) * rr;
      v = Math.sin(a) * rr;
    }
    out.hx = this.cx + u * this.rx;
    out.hy = this.cy + v * this.ry;
    return out;
  }
  private grouped = location.hash.includes("pgroup=1");
  get isGrouped() {
    return this.grouped;
  }
  /** Toggle channel-neighborhood grouping on or off without unnecessary initial-load shifts. */
  setGrouped(on: boolean) {
    if (this.grouped === on) return;
    if (!on && this.seqAt) this.stopSequence();
    this.grouped = on;
    this.dirty = true;
  }
  /** Everyone on the disc who isn't an agent, to group into neighborhoods. */
  humanKeys() {
    const out: string[] = [];
    for (const d of this.dots.values()) if (!d.agent) out.push(d.pk);
    return out;
  }
  /** The neighborhoods changed: walk everyone to their group only when grouping is active. */
  regroup() {
    if (this.grouped) this.dirty = true;
    if (this.seqHold !== null && !this.seqAt) this.playSequence();
  }

  private make(pk: string, agent: boolean, owner: string, now: number, quiet: boolean): Dot | undefined {
    if (this.dots.size >= MAX_DOTS) return undefined;
    const d: Dot = { pk, agent, owner, hx: 0, hy: 0, x: 0, y: 0, away: false, activeAt: -Infinity, lastAt: now, leftAt: 0, born: quiet ? now - APPEAR_MS : now, z: 0, zt: 0, zq: quiet, trail: [], trailAt: 0, ringAt: 0, ang: hex(pk, 0) * Math.PI * 2, ph1: hex(pk, 16) * 6.28, ph2: hex(pk, 24) * 6.28, a: 0, vx: 0, vy: 0, r: 0, dx: 0, dy: 0, ds: 1, bk: 0 };
    if (this.dirty) this.layout();
    if (agent) {
      this.agentHome(d);
      this.emerge(d, owner);
    } else {
      this.homeOf(pk, d);
      d.x = d.hx;
      d.y = d.hy;
    }
    this.dots.set(pk, d);
    this.dirty = true;
    return d;
  }
  /** A new agent emerges from its owner: it starts on top of them and rises to its layer. */
  private emerge(d: Dot, owner: string) {
    d.owner = owner;
    const o = this.dots.get(owner);
    const at = o && !o.agent ? { hx: o.x, hy: o.y } : this.homeOf(owner, { hx: 0, hy: 0 });
    d.x = at.hx;
    d.y = at.hy;
    d.z = o && !o.agent ? o.z : 0;
    d.zq = false;
    d.trail.length = 0;
    this.trailing.delete(d);
  }
  /** Where an agent wants to be (in the disc's frame): a short way off its owner, at its own bearing. */
  private agentHome(d: Dot) {
    const o = this.dots.get(d.owner);
    const base = o && !o.agent ? { hx: o.x, hy: o.y } : this.homeOf(d.owner, { hx: 0, hy: 0 });
    d.hx = base.hx + Math.cos(d.ang) * this.orbit;
    d.hy = base.hy + Math.sin(d.ang) * this.orbit;
  }

  private ring(d: Dot, now: number, gap: number) {
    if (!this.active || now - d.ringAt <= gap) return;
    d.ringAt = now;
    if (this.rings.length >= MAX_RINGS) this.rings.shift();
    this.rings.push({ d, t0: now });
  }

  /** Seed people from the counters' roster when the vignette mounts. */
  seed(list: { pubkey: string; ageMs: number; status: "online" | "away" }[], now: number) {
    for (const p of list) this.ping(p.pubkey, p.status, now - p.ageMs, true);
  }
  /** Seed agents from the counters' roster when the vignette mounts. */
  seedAgents(list: { pubkey: string; owner: string; ageMs: number }[], now: number) {
    for (const a of list) this.agentSeen(a.pubkey, a.owner, now - a.ageMs, true);
  }
  /** Seed who has been active lately when the vignette mounts. */
  seedActive(list: { pubkey: string; ageMs: number }[], now: number) {
    for (const p of list) this.humanActive(p.pubkey, now - p.ageMs, true);
  }

  /** One heartbeat from a person. `quiet` skips the ring and the grow-in (seeding). */
  ping(pk: string, status: "online" | "away" | "offline", now: number, quiet = false) {
    let d = this.dots.get(pk);
    if (status === "offline") {
      if (d && !d.agent && !d.leftAt) d.leftAt = now;
      return;
    }
    if (d?.agent) return; // keys are either; an agent's own pings (none seen so far) don't move it
    if (!d) d = this.make(pk, false, "", now, quiet);
    if (!d) return;
    d.away = status === "away";
    d.leftAt = 0;
    d.lastAt = Math.max(d.lastAt, now);
    if (!quiet) this.ring(d, now, MIN_RING_GAP_MS);
  }

  /** A person typed, posted or reacted. They are clearly here, whatever their last ping said. */
  humanActive(pk: string, now: number, quiet = false) {
    let d = this.dots.get(pk);
    if (d?.agent) return;
    if (!d) d = this.make(pk, false, "", now, quiet);
    if (!d) return;
    d.activeAt = Math.max(d.activeAt, now);
    d.leftAt = 0;
    d.lastAt = Math.max(d.lastAt, now);
  }

  /** An agent did something (any event with its owner's auth tag). */
  agentSeen(pk: string, owner: string, now: number, quiet = false) {
    let d = this.dots.get(pk);
    if (d && !d.agent) {
      // It showed up as a person first (a typing pulse or a ping without an auth tag); it's an agent
      // after all. Start it over from its owner, so it doesn't sail across the disc to get there.
      d.agent = true;
      this.dirty = true;
      this.emerge(d, owner);
    } else if (d && d.owner !== owner) this.emerge(d, owner);
    if (!d) d = this.make(pk, true, owner, now, quiet);
    if (!d) return;
    d.owner = owner;
    d.leftAt = 0;
    d.away = false;
    d.lastAt = Math.max(d.lastAt, now);
    if (!quiet) this.ring(d, now, AGENT_RING_GAP_MS);
  }

  stats(now: number): PresenceStats {
    let online = 0;
    let away = 0;
    let active = 0;
    let agents = 0;
    let busy = 0;
    for (const d of this.dots.values()) {
      if (d.leftAt) continue;
      if (d.agent) {
        if (now - d.lastAt <= AGENT_GONE_MS) agents++;
        if (now - d.lastAt <= AGENT_BUSY_MS) busy++;
        continue;
      }
      if (now - d.lastAt > HERE_MS) continue;
      // One count per ring, so the readout adds up: active people aren't also online or away.
      if (now - d.activeAt <= ACTIVE_MS) active++;
      else if (d.away) away++;
      else online++;
    }
    return { online, away, active, humans: active + online + away, agents, busy };
  }

  // ---- frame

  frame(now: number) {
    const t0 = performance.now();
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016;
    this.last = now;
    this.te.step(now, dt);
    const th = this.te.theme;
    const g = this.g;
    if (this.dirty) this.layout();
    // `#art&pseqgo`: play the sequence once, 38 s in, for recorded checks.
    if (!this.seqGo && now > 38_000 && /pseqgo/.test(location.hash)) {
      this.seqGo = true;
      this.playSequence();
    }
    this.stepCamera(dt);
    this.clock += dt * this.rate;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.W, this.H); // the stage paints the background; the canvas is transparent
    const calm = this.reduced;

    // Retire, then step each dot's visibility and spring target. People first, so agents can follow them.
    const people: Dot[] = [];
    const agents: Dot[] = [];
    for (const d of this.dots.values()) {
      const age = now - d.lastAt;
      const gone = d.leftAt ? now - d.leftAt : 0;
      const [from, half, end] = d.agent ? [0, 0, AGENT_GONE_MS] : [DIM_FROM_MS, DIM_HALF_MS, GONE_MS];
      if (age > end || gone > LEAVE_MS) {
        this.dots.delete(d.pk);
        this.trailing.delete(d);
        this.dirty = true;
        continue;
      }
      let f = 1;
      if (d.agent) f = age > AGENT_FADE_FROM_MS ? 1 - (age - AGENT_FADE_FROM_MS) / (AGENT_GONE_MS - AGENT_FADE_FROM_MS) : 1;
      else if (age > from) f = age < half ? 1 - 0.7 * ((age - from) / (half - from)) : 0.3 * (1 - (age - half) / (end - half));
      if (d.leftAt) f = Math.min(f, 1 - gone / LEAVE_MS);
      const born = clamp01((now - d.born) / APPEAR_MS);
      d.a = f * smooth(0, 1, born);
      const grow = 0.35 + 0.65 * smooth(0, 1, born);
      const zk = d.zq || this.reduced ? 1 : 1 - Math.exp(-dt / Z_EASE_S);
      d.zq = false;
      if (d.agent) {
        // Size says busy, as it says active for people: busy agents are as big as active people.
        d.r = this.radius * (age <= AGENT_BUSY_MS ? 2.1 : 1.1) * grow;
        const zt = (age <= AGENT_BUSY_MS ? Z_AGENT_BUSY : Z_AGENT_IDLE) * this.step;
        d.z += (zt - d.z) * zk;
        d.zt = zt;
        agents.push(d);
        continue;
      }
      const lit = now - d.activeAt <= ACTIVE_MS;
      const zt = (lit ? Z_ACTIVE : d.away ? Z_AWAY : Z_ONLINE) * this.step;
      d.z += (zt - d.z) * zk;
      d.zt = zt;
      // Active people breathe: each swells and settles at its own slow, uneven pace.
      const breath = lit && !calm ? 1 + 0.16 * Math.sin(this.clock * (0.9 + 0.5 * Math.sin(d.ph2)) + d.ph1) + 0.06 * Math.sin(this.clock * 2.3 + d.ph2) : 1;
      d.r = this.radius * (lit ? 2.1 * breath : d.away ? 0.6 : 1) * grow;
      // Stale or leaving: drift outward along the dot's own radius.
      const out = calm ? 0 : Math.max(smooth(120_000, GONE_MS, age) * DRIFT_PX, d.leftAt ? smooth(0, LEAVE_MS, gone) * 30 : 0);
      const ox = d.hx - this.cx;
      const oy = d.hy - this.cy;
      const len = Math.hypot(ox, oy) || 1;
      d.vx = d.hx + (ox / len) * out;
      d.vy = d.hy + (oy / len) * out;
      people.push(d);
    }
    for (const d of agents) {
      this.agentHome(d);
      d.vx = d.hx;
      d.vy = d.hy;
    }
    const pdt = dt * Math.min(1, Math.abs(this.rate)); // slow motion slows the springs too
    this.physics(people, pdt);
    this.physics(agents, pdt);

    // Project. Wobble is applied in the disc's frame so it tilts with it.
    const t = this.clock; // the scene's own clock: slow motion or a freeze runs it slow or still
    const wob = calm ? 0 : Math.min(2.4, this.d0 * 0.2);
    this.stepTighten(people, dt);
    this.stepFocus(dt);
    const fg = this.focusGroup;
    for (const d of people) {
      let wx = d.x + Math.sin(t * 0.31 + d.ph1) * wob;
      let wy = d.y + Math.cos(t * 0.23 + d.ph2) * wob;
      const tg = this.tighten.size ? this.tighten.get(neighborhoodGroup(d.pk)) : undefined;
      if (tg) {
        wx += (tg.x - wx) * tg.k;
        wy += (tg.y - wy) * tg.k;
      }
      if (this.scatter > 0) {
        this.scatterOf(d);
        wx += this.scx * this.scatter;
        wy += this.scy * this.scatter;
      }
      this.contrail(d, wx, wy, now); // the same point the dot is drawn at, so the tail meets it
      this.proj(wx, wy, d.z);
      d.dx = this.px;
      d.dy = this.py;
      d.ds = this.ps;
      d.bk = this.bokeh();
      if (fg >= 0 && neighborhoodGroup(d.pk) === fg) {
        this.focusSum += this.pf;
        this.focusN++;
      }
    }
    // Busy agents buzz in small, uneven circles; idle ones bob up and down like on a slow swell.
    const buzz = calm ? 0 : Math.min(3, this.d0 * 0.22);
    const swell = calm ? 0 : this.step * 0.14;
    for (const d of agents) {
      let wx = d.x + Math.sin(t * 0.31 + d.ph1) * wob;
      let wy = d.y + Math.cos(t * 0.23 + d.ph2) * wob;
      let wz = d.z;
      const tg = this.tighten.size ? this.tighten.get(neighborhoodGroup(d.owner)) : undefined;
      if (tg) {
        wx += (tg.x - wx) * tg.k; // agents go with their owner's neighborhood
        wy += (tg.y - wy) * tg.k;
      }
      const own = this.scatter > 0 ? this.dots.get(d.owner) : undefined;
      if (own) {
        this.scatterOf(own); // and with their owner's scatter
        wx += this.scx * this.scatter;
        wy += this.scy * this.scatter;
      }
      if (now - d.lastAt <= AGENT_BUSY_MS) {
        const a = t * (9 + 3 * Math.sin(d.ph2)) + d.ph1 + Math.sin(t * 2.3 + d.ph2) * 1.5;
        const r = buzz * (0.55 + 0.45 * Math.sin(t * 3.7 + d.ph1 * 2));
        wx += Math.cos(a) * r;
        wy += Math.sin(a) * r;
      } else wz += Math.sin(t * 0.9 + d.ph1) * swell + Math.sin(t * 0.37 + d.ph2) * swell * 0.5;
      this.contrail(d, wx, wy, now);
      this.proj(wx, wy, wz);
      d.dx = this.px;
      d.dy = this.py;
      d.ds = this.ps;
      d.bk = this.bokeh();
    }

    // ---- draw, bottom up: away, online, active people, the tethers, idle then busy agents.
    // No rings: an altitude scale on the right names each level once the disc is tipped.
    this.findHover(people);
    const tiltK = smooth(0.05, 0.5, this.tilt);
    if (tiltK > 0.01) this.scale(th, tiltK);
    this.drawTrails(people, agents, th, now);
    const lit = (d: Dot) => now - d.activeAt <= ACTIVE_MS;
    const away = people.filter((d) => !lit(d) && d.away);
    const online = people.filter((d) => !lit(d) && !d.away);
    const active = people.filter(lit);
    this.drawDots(away, th, now, () => LEVEL_AWAY);
    this.drawDots(online, th, now, () => LEVEL_ONLINE);
    this.drawRings(now, th, false);
    this.drawDots(active, th, now, () => LEVEL_ACTIVE);

    const tether = mix(th.bg, th.agent, 0.6);
    // The sequence opens on a plain star field: no tethers until the camera has tipped down to see
    // the levels, where they come in as the levels open (the lift rides the same curve as the
    // tilt). Keyed to the lift, not the tilt, so the closing rise, which tips the camera back up,
    // doesn't fade them again.
    const tetherA = this.seqAt ? Math.min(1, Math.max(0, (this.zs - 0.4) / 0.44)) ** 2 : 1;
    const ghost = mix(th.bg, th.human, 0.55);
    g.lineWidth = 1;
    for (const d of agents) {
      if (d.a < 0.02 || tetherA < 0.01) continue;
      const o = this.dots.get(d.owner);
      const here = !!o && !o.agent && o.a > 0.02;
      let ex: number;
      let ey: number;
      if (here) {
        ex = o.dx;
        ey = o.dy;
      } else {
        const h = this.homeOf(d.owner, { hx: 0, hy: 0 });
        this.proj(h.hx, h.hy, Z_AWAY * this.step); // not pinging: the lowest contour
        ex = this.px;
        ey = this.py;
        // The owner isn't pinging: a faint ring on the disc where they would be.
        g.strokeStyle = rgba(ghost, 0.55 * d.a * tetherA);
        g.beginPath();
        g.ellipse(ex, ey, this.radius * this.ps, this.radius * this.ps * (0.35 + 0.65 * this.ct), 0, 0, Math.PI * 2);
        g.stroke();
      }
      g.strokeStyle = rgba(tether, 0.7 * d.a * tetherA * (here ? Math.max(0.5, o.a) : 0.6));
      g.beginPath();
      g.moveTo(d.dx, d.dy);
      g.lineTo(ex, ey);
      g.stroke();
    }
    this.drawRings(now, th, true);
    this.drawDots(agents, th, now, () => 1); // busy and idle differ by size alone

    this.compositeBlur();
    if (this.me.size) this.drawMe(now);

    this.frameMs = this.frameMs * 0.9 + (performance.now() - t0) * 0.1;
  }

  /** Springs to home and soft repulsion between neighbors in one layer (grid-bucketed), overdamped. */
  private physics(live: Dot[], dt: number) {
    const n = live.length;
    if (!n) return;
    const ax = new Float32Array(n);
    const ay = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      ax[i] = (live[i].vx - live[i].x) * SPRING;
      ay[i] = (live[i].vy - live[i].y) * SPRING;
    }
    const d0 = live[0].agent ? this.d0 * 1.8 : this.d0; // agents a little roomier than people
    const cell = d0;
    const cols = Math.max(1, Math.ceil(this.W / cell) + 4);
    const grid = new Map<number, number[]>();
    const keyOf = (x: number, y: number) => (Math.floor(y / cell) + 2) * cols + (Math.floor(x / cell) + 2);
    for (let i = 0; i < n; i++) {
      const k = keyOf(live[i].x, live[i].y);
      const b = grid.get(k);
      if (b) b.push(i);
      else grid.set(k, [i]);
    }
    for (let i = 0; i < n; i++) {
      const p = live[i];
      const k = keyOf(p.x, p.y);
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const b = grid.get(k + oy * cols + ox);
          if (!b) continue;
          for (const j of b) {
            if (j <= i) continue;
            const q = live[j];
            const dx = q.x - p.x;
            const dy = q.y - p.y;
            if (dx > d0 || dx < -d0 || dy > d0 || dy < -d0) continue;
            const dist = Math.hypot(dx, dy);
            if (dist >= d0) continue;
            const push = ((d0 - dist) * REPEL) / (dist || 1);
            const fx = dx === 0 && dy === 0 ? (i % 2 ? 1 : -1) * d0 * REPEL * 0.1 : dx * push;
            const fy = dx === 0 && dy === 0 ? 0 : dy * push;
            ax[i] -= fx;
            ay[i] -= fy;
            ax[j] += fx;
            ay[j] += fy;
          }
        }
    }
    for (let i = 0; i < n; i++) {
      live[i].x += ax[i] * dt;
      live[i].y += ay[i] * dt;
    }
  }

  /**
   * The altitude scale, built in the scene so it can't drift from the dots: a post standing at the
   * disc's right edge (which stays put as the disc turns) and, at each level, a short arc of that
   * level's own ring through the post, so you can see how the level bends with depth. The name sits
   * at the arc's outer end.
   */
  private scale(th: { bg: RGB; human: RGB; agent: RGB; mono: string }, k: number) {
    const cs = this.cs;
    const ss = this.ss;
    this.cs = 1;
    this.ss = 0;
    const R = RING_R;
    const at = (a: number, z: number) => {
      this.proj(this.cx + Math.cos(a) * this.rx * R, this.cy + Math.sin(a) * this.ry * R, z);
      return [this.px, this.py] as const;
    };
    const g = this.g;
    g.lineWidth = 1;
    g.font = `10.5px ${th.mono}`;
    g.textBaseline = "middle";
    g.textAlign = "left";
    for (const c of CONTOURS) {
      const z = c.z * this.step;
      const col = mix(th.bg, c.agent ? th.agent : th.human, c.z === Z_ACTIVE ? 0.95 : 0.65);
      g.strokeStyle = rgba(col, (this.arcOnly ? 0.7 : 0.38) * k);
      g.beginPath();
      // Full ring around each level (`#art&parc` brings back the short arc).
      const span = this.arcOnly ? 0.7 : Math.PI * 2;
      const n = this.arcOnly ? 16 : 96;
      let top = Infinity;
      let x0 = Infinity;
      let x1 = -Infinity;
      for (let i = 0; i <= n; i++) {
        const [x, y] = at(-span / 2 + (i / n) * span, z);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
        top = Math.min(top, y);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
      }
      // The sequence's titles sit centered just above the top ring, so note where its far edge is.
      if (c.z === Z_AGENT_BUSY) this.titleAt = { x: (x0 + x1) / 2, y: top };
      g.stroke();
      // The label sits at the ring's rightmost point. Perspective moves that point around the ring
      // as the camera tips, so find it exactly (the best sample, then a parabola through its
      // neighbors) rather than snapping between samples, which made the labels hop.
      const [lx, ly] = this.rightmost(at, z);
      g.fillStyle = rgba(col, k);
      g.fillText(c.label, lx + 8, ly);
    }
    this.cs = cs;
    this.ss = ss;
  }

  private rightmost(at: (a: number, z: number) => readonly [number, number], z: number) {
    const n = 72;
    const da = (Math.PI * 2) / n;
    let bi = 0;
    let bx = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = at(i * da, z)[0];
      if (x > bx) {
        bx = x;
        bi = i;
      }
    }
    const x0 = at((bi - 1) * da, z)[0];
    const x2 = at((bi + 1) * da, z)[0];
    const den = x0 - 2 * bx + x2;
    const off = den < 0 ? Math.max(-1, Math.min(1, (0.5 * (x0 - x2)) / den)) : 0;
    return at((bi + off) * da, z);
  }

  /** Contrails: while a dot changes level, keep a short trail of where it has been (in the disc's frame). */
  private contrail(d: Dot, x: number, y: number, now: number) {
    const tr = d.trail;
    // Drop points older than the trail's life.
    let cut = 0;
    while (cut < tr.length && now - tr[cut + 3] > TRAIL_MS) cut += 4;
    if (cut) tr.splice(0, cut);
    // Not in the sequence: it moves everyone at once (the scatter, the snap), and a trail point laid
    // down before a move joins up with one after it in a streak right across the stage.
    if (this.seqAt || this.reduced || Math.abs(d.zt - d.z) < 0.6 || now - d.trailAt < TRAIL_EVERY_MS) return;
    d.trailAt = now;
    tr.push(x, y, d.z, now);
    if (tr.length > TRAIL_POINTS * 4) tr.splice(0, 4);
    if (tr.length === 4) this.trailing.add(d);
  }
  private drawTrails(people: Dot[], agents: Dot[], th: { human: RGB; agent: RGB }, now: number) {
    void people;
    void agents;
    const g = this.g;
    g.lineCap = "round";
    for (const d of this.trailing) {
      const tr = d.trail;
      if (tr.length < 8 || !this.dots.has(d.pk)) {
        if (!tr.length || !this.dots.has(d.pk)) this.trailing.delete(d);
        continue;
      }
      const col = d.agent ? th.agent : th.human;
      let px = 0;
      let py = 0;
      for (let i = 0; i < tr.length; i += 4) {
        this.proj(tr[i], tr[i + 1], tr[i + 2]);
        if (i) {
          const life = 1 - (now - tr[i + 3]) / TRAIL_MS;
          const al = 0.35 * life * life * d.a;
          if (al > 0.01) {
            g.strokeStyle = rgba(col, al);
            g.lineWidth = Math.max(0.6, d.r * d.ds * 0.9 * life);
            g.beginPath();
            g.moveTo(px, py);
            g.lineTo(this.px, this.py);
            g.stroke();
          }
        }
        px = this.px;
        py = this.py;
      }
      // Join the trail to the dot itself.
      const life = 1 - (now - tr[tr.length - 1]) / TRAIL_MS;
      if (life > 0) {
        g.strokeStyle = rgba(col, 0.35 * life * life * d.a);
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(d.dx, d.dy);
        g.stroke();
      }
    }
    g.lineCap = "butt";
  }

  /** Rings lie flat in their layer, so they foreshorten as the disc tips. */
  private drawRings(now: number, th: { human: RGB; agent: RGB }, agents: boolean) {
    const g = this.g;
    const flat = 0.35 + 0.65 * this.ct;
    let w = 0;
    for (const r of this.rings) {
      const p = (now - r.t0) / RING_MS;
      if (p >= 1 || !this.dots.has(r.d.pk)) continue;
      this.rings[w++] = r;
      const d = r.d;
      if (this.reduced || d.agent !== agents) continue; // reduced motion: the flash alone marks a heartbeat
      const e = 1 - (1 - p) * (1 - p) * (1 - p);
      const al = 0.5 * (1 - p) * (1 - p) * d.a * (d.away ? 0.5 : 1);
      if (al < 0.01) continue;
      const rad = (d.r + 2 + this.reach * e) * d.ds;
      g.strokeStyle = rgba(d.agent ? th.agent : th.human, al);
      g.lineWidth = 1.4 * (1 - p) + 0.5;
      g.beginPath();
      g.ellipse(d.dx, d.dy, rad, rad * flat, 0, 0, Math.PI * 2);
      g.stroke();
    }
    this.rings.length = w;
  }

  /** Dots, batched: one path per (color, alpha bucket). Fresh heartbeats get a halo on top. */
  private drawDots(list: Dot[], th: { bg: RGB; human: RGB; agent: RGB }, now: number, level: (d: Dot) => number, hollow = false) {
    const main = this.g;
    const n = BLUR_STEPS.length;
    // Bucket by where it's drawn (the stage, or one blur layer), how it's tinted (hover), and alpha.
    const buckets = new Map<number, Dot[]>();
    const flashing: Dot[] = [];
    const hg = this.hoverGroup;
    // The pulses: the dark comes in and lifts gently around them, so only the pulses are sharp.
    const dimIn = this.seqPulse < 0 ? 0 : dimAt(this.seqPulse, this.seqPulses);
    for (const d of list) {
      // Solid: dots only fade while they appear or leave, never to show state.
      const al = Math.min(1, d.a * 4) * Math.min(1, level(d));
      if (al < 0.01) continue;
      const step = Math.max(1, Math.round(al * ALPHA_STEPS));
      const b = Math.abs(d.bk);
      let li = -1; // -1: sharp, on the stage
      if (b >= BLUR_FROM) {
        let s = 0;
        while (s < n - 1 && Math.abs(BLUR_STEPS[s + 1] - b) < Math.abs(BLUR_STEPS[s] - b)) s++;
        li = (d.bk > 0 ? n : 0) + s;
      }
      // Hover dimming eases toward its target, so lighting a neighborhood crossfades.
      // During the sequence's pulses, everyone sinks and each neighborhood flashes in turn, sharply.
      const pulsing = this.seqPulse >= 0;
      const pi = pulsing ? this.seqIndex.get(neighborhoodGroup(d.agent ? d.owner : d.pk)) : undefined;
      const target = pulsing ? dimIn * (1 - (pi === undefined ? 0 : pulseAt(this.seqPulse, pi, this.seqPulses))) : hg >= 0 && this.tierOf(d, hg) ? 1 : 0;
      const dt = Math.min(200, now - (d.hvAt ?? now));
      d.hvAt = now;
      const hv = (d.hv ?? 0) + (target - (d.hv ?? 0)) * (1 - Math.exp(-dt / (pulsing ? 10 : HOVER_FADE_MS)));
      d.hv = Math.abs(hv - target) < 0.004 ? target : hv;
      const tier = Math.round(d.hv * (HOVER_LEVELS - 1));
      const key = ((li + 1) * HOVER_LEVELS + tier) * 64 + step;
      const bk = buckets.get(key);
      if (bk) bk.push(d);
      else buckets.set(key, [d]);
      if (now - d.lastAt < FLASH_MS * 4) flashing.push(d);
    }
    const base: RGB = list[0]?.agent ? th.agent : th.human;
    // Faint first, so the brightest sit on top.
    for (const key of [...buckets.keys()].sort((a, b) => (a % 64) - (b % 64) || a - b)) {
      const step = key % 64;
      const tier = Math.floor(key / 64) % HOVER_LEVELS;
      const li = Math.floor(key / (64 * HOVER_LEVELS)) - 1;
      const g = li < 0 ? main : this.layer(li);
      // Out of focus also sinks toward the background color, smoothly with the blur (solid, so it
      // holds in light and dark). Hovering a neighborhood sinks everyone outside it the same way.
      const focus = li < 0 ? 1 : 1 - 0.32 * ((li % n) + 1) / n;
      const col = mix(th.bg, base, focus * (1 - 0.78 * tier / (HOVER_LEVELS - 1)));
      g.beginPath();
      for (const d of buckets.get(key)!) {
        const rr = d.r * d.ds;
        if (li >= 0) {
          // Bokeh: the blur disc, a little bigger, squashed a touch along the radius toward the
          // frame's edges (the cat's-eye a real lens gives off-axis).
          const big = rr + Math.abs(d.bk) * 0.35;
          const ox = d.dx - this.W / 2;
          const oy = d.dy - this.H / 2;
          const off = Math.min(1, Math.hypot(ox, oy) / (0.5 * Math.hypot(this.W, this.H)));
          const squash = 1 - 0.25 * off * off;
          const rot = Math.atan2(oy, ox);
          g.moveTo(d.dx + Math.cos(rot) * big * squash, d.dy + Math.sin(rot) * big * squash);
          g.ellipse(d.dx, d.dy, big * squash, big, rot, 0, Math.PI * 2);
        } else {
          g.moveTo(d.dx + rr, d.dy);
          g.arc(d.dx, d.dy, rr, 0, Math.PI * 2);
        }
      }
      if (hollow) {
        g.strokeStyle = rgba(col, step / ALPHA_STEPS);
        g.lineWidth = 0.8;
        g.stroke();
      } else {
        g.fillStyle = rgba(col, step / ALPHA_STEPS);
        g.fill();
      }
    }
    const g = main;
    for (const d of flashing) {
      const k = Math.exp(-(now - d.lastAt) / FLASH_MS); // 1 on a heartbeat, then settles
      if (k < 0.02) continue;
      // A heartbeat: the dot swells for a moment (solid, no glow). Out-of-focus dots skip it.
      if (Math.abs(d.bk) >= BLUR_FROM || d.a < 0.5 || (d.hv ?? 0) > 0.05) continue;
      const rr = d.r * d.ds;
      g.fillStyle = rgba(base, 1);
      g.beginPath();
      g.arc(d.dx, d.dy, rr * (1 + 0.3 * k), 0, Math.PI * 2);
      g.fill();
    }
  }
}

function clamp(x: number, lo: number, hi: number) {
  return x < lo ? lo : x > hi ? hi : x;
}
