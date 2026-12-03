// Presence's camera sequence: a short, scripted move with a time dial. The camera never stops: it
// keeps orbiting while the scene's own motion goes from normal speed to slow motion to almost
// slow: it cuts in close over the star field and sits there, then creeps into one long sweep out and
// down across the levels, the disc turning a full circle; landed, it says what neighborhoods are
// and tours the biggest few, each drawing together while it's lit.
//
// Each channel is a list of keys; between two keys it eases (cubic in-out unless the key names
// another), so every channel starts and ends each move smoothly, with no jump in speed. The spin is a speed, integrated by the scene, so the turning
// never jumps even where a key changes how fast it turns.

export type SeqPose = {
  tilt: number;
  zoom: number;
  /** Spin speed, in multiples of the lazy Susan's own rate. */
  spinVel: number;
  /** Extra turn on top of the spin (radians), eased: the sweep's full circle. */
  spinOff: number;
  /** How far apart the levels stand, as a multiple of their usual spacing. */
  lift: number;
  /** How fast the scene's motion runs: 1 is normal, near 0 is suspended. */
  rate: number;
  /** Seconds into the cluster tour (-1: not touring). */
  pulse: number;
  /** How scattered everyone starts: 1 an even spread over the disc, 0 their real places. */
  scatter: number;
  /** How far every cluster has gathered in, before and through the tour (0..1). */
  gather: number;
  /** Which card is up: 0 none, 1 what we're about to look at, 2 the clusters it reveals. */
  card: 0 | 1 | 2;
  /** How far the closing rise is, 0 to 1: the scene lifts the picture back up with it. */
  rise: number;
  /** The tilts the closing rise goes between. */
  riseFrom: number;
  riseTo: number;
};

type Ease = (u: number) => number;
/** A key, and the easing into it from the key before. */
type Key = [t: number, v: number, ease?: Ease];
const ease: Ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
function at(keys: Key[], s: number) {
  if (s <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1, e = ease] = keys[i];
    if (s <= t1) {
      const [t0, v0] = keys[i - 1];
      return v0 + (v1 - v0) * e((s - t0) / Math.max(1e-6, t1 - t0));
    }
  }
  return keys[keys.length - 1][1];
}

export const SEQ_EDGE_TILT = 1.44;
/** Where it comes to rest: looking down on the stack at about 57 degrees from overhead. */
const RISE_TILT = 1.0; // lower than the default view: nearly across the levels
/**
 * The neighborhood tour, once the camera has landed: one at a time in label order, each held lit
 * for a slot and crossfading into the next over CROSS_S, so the handover is soft and never two at
 * full. The last one stays lit while everything else comes slowly back up around it (LIFT_S).
 * The stats panel follows whichever is brightest.
 */
export const SLOT_S = 3;
const CROSS_S = 0.4;
const LIFT_S = 2.8;
/** The tour visits the biggest clusters only; even at 3 s each, all of them would drag. */
export const TOUR_MAX = 5;
export type PulseSchedule = { n: number; total: number };
export function pulseSchedule(n: number): PulseSchedule {
  return { n, total: n * SLOT_S + LIFT_S };
}
const smooth = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
/** How lit neighborhood `i` is, `t` seconds into the tour: 0 dark, 1 full. */
export function pulseAt(t: number, i: number, sc: PulseSchedule) {
  const a = i * SLOT_S; // fades in over [a, a + CROSS_S], out over [a + SLOT_S, a + SLOT_S + CROSS_S]
  const out = i === sc.n - 1 ? 0 : smooth((t - a - SLOT_S) / CROSS_S); // the last stays up for the lift
  return smooth((t - a) / CROSS_S) * (1 - out);
}
/** How far everyone outside the lit neighborhood is sunk: in quickly, lifted very slowly at the end. */
export function dimAt(t: number, sc: PulseSchedule) {
  return Math.min(smooth(t / 0.4), 1 - smooth((t - sc.n * SLOT_S) / LIFT_S));
}
/**
 * How far neighborhood `i` has drawn together, `t` seconds into the tour: on the offbeat, a quick
 * pull just after it lights, landing with a little snap, and let go as its slot ends.
 */
export function pullAt(t: number, i: number, sc: PulseSchedule) {
  // One, two: it lights (CROSS_S), and right on the next beat it snaps together.
  const a = i * SLOT_S + PULL_AT;
  const end = i * SLOT_S + SLOT_S;
  // The last lets go slowly, over the same long lift that brings everyone else back.
  const release = i === sc.n - 1 ? smooth((t - end) / LIFT_S) : smooth((t - end) / CROSS_S);
  return backOut(smooth((t - a) / PULL_S)) * (1 - release);
}
/** When in its slot a neighborhood snaps together, and how long the snap takes. */
const PULL_AT = 0.55;
const PULL_S = 0.24;
/**
 * The tour's turn: as each cluster lights, the disc swings it round toward the front, over TURN_S,
 * running a touch past and settling back (a little overspin), eased in so it never lurches.
 * Progress of turn `i`, `t` seconds into the tour: 0 not started, 1 done.
 */
export const TURN_S = 2.2;
export function turnAt(t: number, i: number) {
  return backOut(smooth((t - i * SLOT_S) / TURN_S), 1.1);
}
/** Ease out with a small overshoot: past 1 and back, so the pull lands with a little snap. */
function backOut(u: number, c = 1.9) {
  const v = u - 1;
  return 1 + (c + 1) * v * v * v + c * v * v;
}
/** Which neighborhood leads the tour at `t` (-1: none yet, or done). */
export function pulseLead(t: number, sc: PulseSchedule) {
  const i = Math.floor((t - CROSS_S / 2) / SLOT_S);
  return i >= 0 && i < sc.n ? i : -1;
}

export type SeqScript = { end: number; tour: number; pose: (s: number) => SeqPose };

/**
 * Build an easing from a speed profile: integrate `speed` over 0..1 and normalize, so a move can
 * drift, surge and glide as one continuous motion with no seam between them.
 */
function fromSpeed(speed: (u: number) => number, steps = 400): Ease {
  const acc = [0];
  for (let k = 1; k <= steps; k++) acc.push(acc[k - 1] + speed((k - 0.5) / steps));
  const total = acc[steps];
  return (u) => {
    const x = Math.max(0, Math.min(1, u)) * steps;
    const k = Math.min(steps - 1, Math.floor(x));
    return (acc[k] + (acc[k + 1] - acc[k]) * (x - k)) / total;
  };
}
/**
 * The sweep, as one curve from the very first frame: its speed grows with the fourth power of time,
 * so for the first few seconds it's a star field just sitting there turning, and you don't notice
 * it moving until it is; it peaks halfway and glides in on a matching tail that lands with no speed
 * at all (speed ~ u^4 (1-u)^4).
 */
const sweepIn = fromSpeed((u) => u ** 1.5 * (1 - u) ** 3);
/** The pull-out rides the very same curve, so pulling back, tipping down and turning are one move. */
const pullOut = sweepIn;

/**
 * Build the script for `groups` neighborhoods, landing at tilt `edge`. It cuts straight in, close
 * over the star field.
 */
export function seqScript(_from: number, groups: number, edge = SEQ_EDGE_TILT): SeqScript {
  // It opens wide, straight down on the whole disc, holds a beat, and glides in close over the star
  // field; at the bottom of that glide, with no stop, it turns into one long sweep out and down to
  // look across the levels, the disc turning a full circle on the way.
  const inFrom = 1.5;
  const go = inFrom + 3.5; // close in: the sweep out starts here
  const landed = go + 13.0;
  // Landed, a card says what we're looking at; then, under a second card, everyone slowly draws
  // into their clusters (the closing relax run forwards), holds a moment, and lets go as the camera
  // rises to look down on it.
  const askAt = landed + 0.8;
  const snapAt = askAt + 5.2;
  const relaxFrom = snapAt + CLUSTER_S + 1.5;
  const riseTo = relaxFrom + CLUSTER_S;
  const end = riseTo + 0.2;

  const tilt: Key[] = [[0, 0.02], [go, 0.1], [landed, edge, sweepIn], [relaxFrom, edge], [riseTo, RISE_TILT]];
  const zoom: Key[] = [[0, WIDE_ZOOM], [inFrom, WIDE_ZOOM], [go, 3.2], [landed, 1, pullOut]];
  const spinOff: Key[] = [[0, 0], [go, 0], [landed, Math.PI * 2, sweepIn]];
  // Everything in the opening rides the one curve (pull-out, tip, turn, the levels opening, the
  // star field settling), so it reads as a single move rather than steps that start in turn.
  // The levels start pressed almost flat together and reach their true spacing as it lands.
  const lift: Key[] = [[0, 0.04], [go, 0.04], [landed, 1, sweepIn]];
  // Barely turning at first, so the opening isn't a flat spin; it comes up to speed with the move.
  const spin: Key[] = [[0, 0.3], [go, 0.3], [landed, 1, sweepIn], [end, 1]];
  const rate: Key[] = [[0, 1], [end, 1]];
  // The star field starts as an even spread with no clusters in it. Through the sweep people drift
  // most of the way to their own places, so the disc is loosely sorted but has no gaps yet; at the
  // snap they spring the rest of the way, and the clusters draw in, all at once.
  const loose: Key[] = [[0, 1], [go, 1], [landed, SCATTER_HELD, sweepIn]];
  // It lets go only part way, so some clumping stays when it comes to rest.
  const relax = (t: number) => 1 - (1 - REST_GATHER) * smooth((t - relaxFrom) / (riseTo - relaxFrom));
  const pose = (s: number): SeqPose => {
    const snap = groups ? smooth((s - snapAt) / CLUSTER_S) : 0;
    return {
      tilt: at(tilt, s),
      zoom: at(zoom, s),
      spinVel: at(spin, s),
      spinOff: at(spinOff, s),
      lift: at(lift, s),
      gather: snap * relax(s),
      scatter: s < snapAt || !groups ? at(loose, s) : SCATTER_HELD * (1 - snap),
      rate: at(rate, s),
      pulse: -1,
      // The rise's progress, read off the tilt itself, so everything the scene hangs on it (the
      // framing, the slide back up) moves on the camera's one curve.
      rise: s < relaxFrom ? 0 : Math.min(1, Math.max(0, (edge - at(tilt, s)) / (edge - RISE_TILT))),
      riseFrom: edge,
      riseTo: RISE_TILT,
      card: s >= askAt && s < snapAt ? 1 : groups && s >= snapAt && s < relaxFrom ? 2 : 0,
    };
  };
  return { end, tour: 0, pose };
}
/** How gathered the clusters stay once it's let go (of the full gather). */
const REST_GATHER = 0.4;
/** How far out it opens: the whole disc, with room around it. */
const WIDE_ZOOM = 0.85;
/** How scattered people still are when the camera lands, waiting for the snap. */
const SCATTER_HELD = 0.4;
/** How long everyone takes to draw into their clusters, and to let go again: slow, both ways. */
const CLUSTER_S = 6.5;
