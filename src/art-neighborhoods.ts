// Soft neighborhoods for the Presence disc: people who share channels sit near each other.
//
// Read once per session from the relay's channel member lists (kind 39002, about 6k channels,
// ~13 MB, a couple of seconds). Each person is the set of channels they're in, weighted so rare
// channels count more than common ones (company-wide channels are skipped). People are then sorted
// into NEIGHBORHOODS groups with similar sets (spherical k-means, as for clustering documents by
// their words). The groups are found among the people who are here when the lists arrive, so
// every blob has people in it; anyone who shows up later joins the group nearest their channels,
// and people in no channel we can see share one more blob of their own. Each group is a soft blob, sized by its head count, and blobs that share channels
// are pulled next to each other. Someone with a foot in a second group leans toward it, so the
// edges between related groups blur.
//
// (A plain smoothing pass, pulling each person toward their co-members, kept neighbors related but
// left the disc evenly spread, so no grouping could be seen. Label propagation made one giant group.)
//
// Only the resulting spots are kept. No channel ids, names or positions survive the pass, and none
// are drawn: the disc shows that people cluster, not where any channel is.
import { getCurrentCommunityScopeKey, queryEventsPaged } from "./relay-bridge";
import {
  clearNeighborhoodsDb,
  loadNeighborhoodsFromDb,
  saveNeighborhoodsToDb,
} from "./neighborhoods-cache";

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Channels bigger than this are company-wide; they say nothing about who works with whom. */
const MAX_CHANNEL = 400;
/** How many groups. On the live lists (about 2,900 people here) 16 gives blobs of ~100-300 people. */
const NEIGHBORHOODS = 16;
/** Share of the disc the blobs cover; the rest is the soft gaps between them. */
const COVER = 0.62;
/** How far someone leans toward their second group, at most (of the way between the two centers). */
const LEAN = 0.35;

type Row = { c: Int32Array; v: Float64Array };
type Layout = {
  cen: Float64Array[];
  x: Float64Array;
  y: Float64Array;
  r: Float64Array;
  size: Float64Array;
  loose: number;
  /** Per group: its number for people (1 = biggest), the groups it shares most with, and how many channels shape it. */
  label: number[];
  related: number[][];
  channels: number[];
};
/** What hovering shows about a group: nothing that names a person or a channel. */
export type GroupInfo = { group: number; label: number; loose: boolean; related: number[]; channels: number };
/** Privacy-safe geometric region of a working neighborhood in unit-disc coordinates ([-1, 1]). */
export type NeighborhoodRegion = {
  group: number;
  label: number;
  loose: boolean;
  x: number;
  y: number;
  r: number;
  people: number;
  channels: number;
  related: number[];
};

/** Each person's channels (as indices into the lists we read, never ids), weighted and unit length. */
let rows = new Map<string, Row>();
let knownPeople: string[] = [];
let channels = 0;
let layout: Layout | null = null;
const spots = new Map<string, readonly [number, number]>();
const groupOf = new Map<string, number>();
let loading: Promise<void> | null = null;
let loadController: AbortController | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let loadEpoch = 0;
let loadedAt = 0;
const listeners = new Set<() => void>();
let whoIsHere: () => string[] = () => [];

/** A person's spot in the unit disc, or undefined until the lists are in. */
export function neighborhoodOf(pk: string) {
  if (!layout) return undefined;
  let s = spots.get(pk);
  if (!s) {
    const [x, y, k] = place(layout, pk, rows.get(pk));
    s = [x, y];
    spots.set(pk, s);
    groupOf.set(pk, k);
  }
  return s;
}
/** Which group a person was placed in (-1 before the lists are in). */
export function neighborhoodGroup(pk: string) {
  if (!layout) return -1;
  if (!groupOf.has(pk)) neighborhoodOf(pk);
  return groupOf.get(pk) ?? -1;
}
export function groupInfo(k: number): GroupInfo | null {
  if (!layout || k < 0 || k >= layout.label.length) return null;
  return { group: k, label: layout.label[k], loose: k === layout.loose, related: layout.related[k], channels: layout.channels[k] };
}
export function neighborhoodRegions(): NeighborhoodRegion[] {
  const l = layout;
  if (!l) return [];
  const out: NeighborhoodRegion[] = [];
  for (let k = 0; k < l.label.length; k++) {
    out.push({
      group: k,
      label: l.label[k],
      loose: k === l.loose,
      x: l.x[k],
      y: l.y[k],
      r: l.r[k],
      people: Math.round(l.size[k]),
      channels: l.channels[k],
      related: l.related[k],
    });
  }
  return out;
}
export const neighborhoodsReady = () => !!layout;

/** Load the neighborhoods once per session; `here` names the people to group; `cb` runs when ready. */
export function followNeighborhoods(here: () => string[], cb: () => void) {
  whoIsHere = here;
  listeners.add(cb);
  // Once per session: a fresh read would reshuffle the groups and send everyone walking.
  if (!loading && !loadedAt) loading = load().finally(() => (loading = null));
  return () => void listeners.delete(cb);
}

const hex = (pk: string, at: number) => parseInt(pk.slice(at, at + 8), 16) / 0xffffffff;

/** All distinct pubkeys seen across channel member lists (for batched presence polling). */
export function knownNeighborhoodPeople(): string[] {
  if (rows.size > 0) return [...rows.keys()];
  return knownPeople;
}

function persistCompactLayout(scopeKey: string | null, l: Layout): void {
  if (!scopeKey || rows.size === 0) return;
  const serializedSpots: Array<readonly [string, number, number, number]> = [];
  for (const pk of rows.keys()) {
    let s = spots.get(pk);
    let k = groupOf.get(pk);
    if (!s || k === undefined) {
      const [x, y, grp] = place(l, pk, rows.get(pk));
      s = [x, y];
      k = grp;
      spots.set(pk, s);
      groupOf.set(pk, k);
    }
    serializedSpots.push([pk, s[0], s[1], k]);
  }
  void saveNeighborhoodsToDb({
    scopeKey,
    savedAtMs: Date.now(),
    channels,
    x: l.x,
    y: l.y,
    r: l.r,
    size: l.size,
    loose: l.loose,
    label: l.label,
    related: l.related,
    groupChannels: l.channels,
    spots: serializedSpots,
  });
}

/**
 * Recompute the group layout once the initial presence poll has populated the crowd,
 * so the `loose` blob is sized to its real head count instead of cramming latecomers into a tiny circle.
 */
export function regroupNeighborhoods(here: string[]): boolean {
  if (!loadedAt || !channels || rows.size === 0) return false;
  layout = group(here);
  spots.clear();
  groupOf.clear();
  persistCompactLayout(getCurrentCommunityScopeKey(), layout);
  return true;
}

export function cancelNeighborhoodsLoad(): void {
  loadEpoch++;
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (loadController) {
    const ctrl = loadController;
    loadController = null;
    ctrl.abort();
  }
  loading = null;
}

export function clearNeighborhoodsCache(): void {
  cancelNeighborhoodsLoad();
  rows = new Map<string, Row>();
  knownPeople = [];
  channels = 0;
  layout = null;
  spots.clear();
  groupOf.clear();
  loadedAt = 0;
  void clearNeighborhoodsDb();
  listeners.forEach((l) => l());
}

async function load() {
  const epoch = ++loadEpoch;
  const ctrl = new AbortController();
  loadController = ctrl;
  const scopeKey = getCurrentCommunityScopeKey();
  try {
    // 1. Fast path: hydrate compact clustered layout (~150 KB) from IndexedDB in <5ms,
    //    avoiding a 13 MB kind:39002 relay fetch and main-thread TF-IDF/k-means pass.
    if (scopeKey) {
      const cached = await loadNeighborhoodsFromDb(scopeKey);
      if (epoch !== loadEpoch || ctrl.signal.aborted) return;
      if (cached && cached.label.length > 0 && cached.spots.length > 0) {
        rows = new Map<string, Row>();
        channels = cached.channels;
        layout = {
          cen: [],
          x: cached.x,
          y: cached.y,
          r: cached.r,
          size: cached.size,
          loose: cached.loose,
          label: cached.label,
          related: cached.related,
          channels: cached.groupChannels,
        };
        spots.clear();
        groupOf.clear();
        knownPeople = new Array<string>(cached.spots.length);
        for (let i = 0; i < cached.spots.length; i++) {
          const [pk, x, y, grp] = cached.spots[i];
          spots.set(pk, [x, y]);
          groupOf.set(pk, grp);
          knownPeople[i] = pk;
        }
        loadedAt = cached.savedAtMs;
        listeners.forEach((l) => l());
        return;
      }
    }

    // 2. Cache miss: fetch kind:39002 (projected to d/p tags only) and cluster with cooperative main-thread yields.
    const got = await queryEventsPaged(
      { kinds: [39002], limit: 500 },
      {
        maxEvents: 20_000,
        timeoutMs: 120_000,
        signal: ctrl.signal,
        projection: { stripContent: true, stripSig: true, keepTags: ["d", "p"] },
      },
    );
    if (epoch !== loadEpoch || ctrl.signal.aborted) return;
    const lists: string[][] = [];
    for (let i = 0; i < got.length; i++) {
      const e = got[i];
      const m = new Set<string>();
      for (const t of e.tags) if (t[0] === "p" && t[1]) m.add(t[1]);
      if (m.size >= 2 && m.size <= MAX_CHANNEL) lists.push([...m]);
      if (i > 0 && (i & 1023) === 0) {
        await yieldToMain();
        if (epoch !== loadEpoch || ctrl.signal.aborted) return;
      }
    }
    const nextRows = await indexAsync(lists, ctrl.signal);
    if (epoch !== loadEpoch || ctrl.signal.aborted) return;
    rows = nextRows;
    knownPeople = [...nextRows.keys()];
    channels = lists.length;
    const here = whoIsHere();
    // If presence hasn't populated yet, seed initial layout across known people so the persisted
    // layout is immediately rich even before a Presence poll completes.
    const nextLayout = await groupAsync(here.length >= 20 ? here : knownPeople, ctrl.signal);
    if (epoch !== loadEpoch || ctrl.signal.aborted) return;
    layout = nextLayout;
    spots.clear();
    groupOf.clear();
    loadedAt = Date.now();
    persistCompactLayout(scopeKey ?? getCurrentCommunityScopeKey(), nextLayout);
    listeners.forEach((l) => l());
  } catch {
    if (epoch !== loadEpoch || ctrl.signal.aborted) return;
    // No member lists yet (still connecting, offline, or refused): everyone keeps their hashed
    // spot, and we try again shortly while someone is watching.
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (epoch === loadEpoch && listeners.size && !loading && !loadedAt) {
        loading = load().finally(() => {
          if (epoch === loadEpoch) loading = null;
        });
      }
    }, 15_000);
  } finally {
    if (loadController === ctrl) loadController = null;
  }
}

async function indexAsync(lists: string[][], signal: AbortSignal) {
  const all = new Set<string>();
  for (const m of lists) for (const p of m) all.add(p);
  const acc = new Map<string, { c: number[]; v: number[] }>();
  for (let ci = 0; ci < lists.length; ci++) {
    const m = lists[ci];
    const idf = Math.log(all.size / m.length); // rare channels say more
    for (const p of m) {
      let r = acc.get(p);
      if (!r) acc.set(p, (r = { c: [], v: [] }));
      r.c.push(ci);
      r.v.push(idf);
    }
    if (ci > 0 && (ci & 1023) === 0) {
      await yieldToMain();
      if (signal.aborted) return new Map<string, Row>();
    }
  }
  const out = new Map<string, Row>();
  let idx = 0;
  for (const [p, r] of acc) {
    const v = Float64Array.from(r.v);
    let sq = 0;
    for (let j = 0; j < v.length; j++) sq += v[j] * v[j];
    const len = Math.sqrt(sq) || 1;
    for (let j = 0; j < v.length; j++) v[j] /= len;
    out.set(p, { c: Int32Array.from(r.c), v });
    if (++idx % 1000 === 0) {
      await yieldToMain();
      if (signal.aborted) return new Map<string, Row>();
    }
  }
  return out;
}

/** Score a person against each group center: best and second-best group, with their scores. */
function nearest(cen: Float64Array[], row: Row) {
  let b = -1;
  let bs = -1;
  let b2 = -1;
  let s2 = -1;
  for (let k = 0; k < cen.length; k++) {
    let sc = 0;
    const ck = cen[k];
    for (let j = 0; j < row.c.length; j++) sc += row.v[j] * ck[row.c[j]];
    if (sc > bs) {
      s2 = bs;
      b2 = b;
      bs = sc;
      b = k;
    } else if (sc > s2) {
      s2 = sc;
      b2 = k;
    }
  }
  return { b, bs, b2, s2 };
}

function group(here: string[]): Layout {
  const people = [...new Set(here)].filter((p) => rows.has(p));
  const loose = new Set(here).size - people.length; // here, but in no channel we can see
  const n = people.length;
  const K = Math.max(1, Math.min(NEIGHBORHOODS, Math.floor(n / 20)));
  const m = channels;
  // Spherical k-means, seeded from people picked by key so the same crowd groups the same way.
  const cen = Array.from({ length: K }, () => new Float64Array(m));
  const byKey = Array.from({ length: n }, (_, i) => i).sort((a, b) => hex(people[a], 16) - hex(people[b], 16));
  if (n)
    for (let k = 0; k < K; k++) {
      const r = rows.get(people[byKey[Math.floor(((k + 0.5) / K) * n)]])!;
      r.c.forEach((c, j) => (cen[k][c] = r.v[j]));
    }
  const lab = new Int32Array(n);
  for (let it = 0; it < 30 && n; it++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      const { b } = nearest(cen, rows.get(people[i])!);
      if (lab[i] !== b || !it) moved++;
      lab[i] = b;
    }
    for (const c of cen) c.fill(0);
    for (let i = 0; i < n; i++) {
      const r = rows.get(people[i])!;
      r.c.forEach((c, j) => (cen[lab[i]][c] += r.v[j]));
    }
    for (const c of cen) {
      let len = 0;
      for (const v of c) len += v * v;
      len = Math.sqrt(len) || 1;
      for (let j = 0; j < m; j++) c[j] /= len;
    }
    if (!moved) break;
  }
  // One more blob, last, for people in no channel we can see. It has no likeness to the others.
  const G = K + 1;
  const size = new Float64Array(G);
  for (const l of lab) size[l]++;
  size[K] = Math.max(loose, 1);
  const total = size.reduce((a, b) => a + b, 0);
  const aff = Array.from({ length: G }, () => new Float64Array(G));
  for (let a = 0; a < K; a++)
    for (let b = a + 1; b < K; b++) {
      let sc = 0;
      for (let j = 0; j < m; j++) sc += cen[a][j] * cen[b][j];
      aff[a][b] = aff[b][a] = sc;
    }
  // Lay the blobs out in the unit disc: alike groups attract, overlapping ones push apart, all stay inside.
  const R = Float64Array.from(size, (s) => Math.sqrt((COVER * s) / total));
  const px = new Float64Array(G);
  const py = new Float64Array(G);
  for (let k = 0; k < G; k++) {
    const a = k * 2.39996; // golden-angle spiral, a fixed start
    const r = 0.6 * Math.sqrt((k + 0.5) / G);
    px[k] = Math.cos(a) * r;
    py[k] = Math.sin(a) * r;
  }
  const fx = new Float64Array(G);
  const fy = new Float64Array(G);
  for (let step = 0; step < 600; step++) {
    fx.fill(0);
    fy.fill(0);
    for (let a = 0; a < G; a++)
      for (let b = a + 1; b < G; b++) {
        const dx = px[b] - px[a];
        const dy = py[b] - py[a];
        const d = Math.hypot(dx, dy) || 1e-6;
        const gap = R[a] + R[b] + 0.05;
        let f = aff[a][b] * 0.05 * (d - gap); // springs toward touching, as hard as they're alike
        if (d < gap) f += (d - gap) * 0.25; // and never overlap
        fx[a] += (f * dx) / d;
        fy[a] += (f * dy) / d;
        fx[b] -= (f * dx) / d;
        fy[b] -= (f * dy) / d;
      }
    for (let k = 0; k < G; k++) {
      px[k] += fx[k] - px[k] * 0.004; // a little gravity keeps the pack round
      py[k] += fy[k] - py[k] * 0.004;
      const d = Math.hypot(px[k], py[k]);
      const lim = Math.max(0, 1 - R[k]);
      if (d > lim) {
        px[k] *= lim / d;
        py[k] *= lim / d;
      }
    }
  }
  // Fill the disc: center the pack on its head count, then scale it so its outermost blob touches the rim.
  let cx = 0;
  let cy = 0;
  for (let k = 0; k < G; k++) {
    cx += px[k] * size[k];
    cy += py[k] * size[k];
  }
  for (let k = 0; k < G; k++) {
    px[k] -= cx / total;
    py[k] -= cy / total;
  }
  let reach = 0;
  for (let k = 0; k < G; k++) reach = Math.max(reach, Math.hypot(px[k], py[k]) + R[k]);
  const fit = reach > 0 ? 0.97 / reach : 1;
  for (let k = 0; k < G; k++) {
    px[k] *= fit;
    py[k] *= fit;
    R[k] *= fit;
  }
  // Numbers by size (1 = most people), the two groups each shares most with, and how many
  // channels carry real weight in its center (counted, never named).
  const bySize = Array.from({ length: K }, (_, k) => k).sort((a, b) => size[b] - size[a]);
  const label = new Array<number>(G).fill(0);
  bySize.forEach((k, i) => (label[k] = i + 1));
  label[K] = 0;
  const related = Array.from({ length: G }, (_, a) =>
    a === K
      ? []
      : Array.from({ length: K }, (_, b) => b)
          .filter((b) => b !== a && aff[a][b] > 0.02)
          .sort((x, y) => aff[a][y] - aff[a][x])
          .slice(0, 2),
  );
  const chans = Array.from({ length: G }, (_, k) => {
    if (k === K) return 0;
    let n = 0;
    for (const v of cen[k]) if (v > 0.02) n++;
    return n;
  });
  return { cen, x: px, y: py, r: R, size, loose: K, label, related, channels: chans };
}

async function groupAsync(here: string[], signal: AbortSignal): Promise<Layout> {
  const people = [...new Set(here)].filter((p) => rows.has(p));
  const loose = new Set(here).size - people.length;
  const n = people.length;
  const K = Math.max(1, Math.min(NEIGHBORHOODS, Math.floor(n / 20)));
  const m = channels;
  const cen = Array.from({ length: K }, () => new Float64Array(m));
  const byKey = Array.from({ length: n }, (_, i) => i).sort((a, b) => hex(people[a], 16) - hex(people[b], 16));
  if (n)
    for (let k = 0; k < K; k++) {
      const r = rows.get(people[byKey[Math.floor(((k + 0.5) / K) * n)]])!;
      r.c.forEach((c, j) => (cen[k][c] = r.v[j]));
    }
  const lab = new Int32Array(n);
  for (let it = 0; it < 30 && n; it++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      const { b } = nearest(cen, rows.get(people[i])!);
      if (lab[i] !== b || !it) moved++;
      lab[i] = b;
    }
    for (const c of cen) c.fill(0);
    for (let i = 0; i < n; i++) {
      const r = rows.get(people[i])!;
      r.c.forEach((c, j) => (cen[lab[i]][c] += r.v[j]));
    }
    for (const c of cen) {
      let len = 0;
      for (const v of c) len += v * v;
      len = Math.sqrt(len) || 1;
      for (let j = 0; j < m; j++) c[j] /= len;
    }
    if (!moved) break;
    if (it % 4 === 3) {
      await yieldToMain();
      if (signal.aborted) break;
    }
  }
  const G = K + 1;
  const size = new Float64Array(G);
  for (const l of lab) size[l]++;
  size[K] = Math.max(loose, 1);
  const total = size.reduce((a, b) => a + b, 0);
  const aff = Array.from({ length: G }, () => new Float64Array(G));
  for (let a = 0; a < K; a++)
    for (let b = a + 1; b < K; b++) {
      let sc = 0;
      for (let j = 0; j < m; j++) sc += cen[a][j] * cen[b][j];
      aff[a][b] = aff[b][a] = sc;
    }
  const R = Float64Array.from(size, (s) => Math.sqrt((COVER * s) / total));
  const px = new Float64Array(G);
  const py = new Float64Array(G);
  for (let k = 0; k < G; k++) {
    const a = k * 2.39996;
    const r = 0.6 * Math.sqrt((k + 0.5) / G);
    px[k] = Math.cos(a) * r;
    py[k] = Math.sin(a) * r;
  }
  const fx = new Float64Array(G);
  const fy = new Float64Array(G);
  for (let step = 0; step < 600; step++) {
    fx.fill(0);
    fy.fill(0);
    for (let a = 0; a < G; a++)
      for (let b = a + 1; b < G; b++) {
        const dx = px[b] - px[a];
        const dy = py[b] - py[a];
        const d = Math.hypot(dx, dy) || 1e-6;
        const gap = R[a] + R[b] + 0.05;
        let f = aff[a][b] * 0.05 * (d - gap);
        if (d < gap) f += (d - gap) * 0.25;
        fx[a] += (f * dx) / d;
        fy[a] += (f * dy) / d;
        fx[b] -= (f * dx) / d;
        fy[b] -= (f * dy) / d;
      }
    for (let k = 0; k < G; k++) {
      px[k] += fx[k] - px[k] * 0.004;
      py[k] += fy[k] - py[k] * 0.004;
      const d = Math.hypot(px[k], py[k]);
      const lim = Math.max(0, 1 - R[k]);
      if (d > lim) {
        px[k] *= lim / d;
        py[k] *= lim / d;
      }
    }
    if (step % 150 === 149) {
      await yieldToMain();
      if (signal.aborted) break;
    }
  }
  let cx = 0;
  let cy = 0;
  for (let k = 0; k < G; k++) {
    cx += px[k] * size[k];
    cy += py[k] * size[k];
  }
  for (let k = 0; k < G; k++) {
    px[k] -= cx / total;
    py[k] -= cy / total;
  }
  let reach = 0;
  for (let k = 0; k < G; k++) reach = Math.max(reach, Math.hypot(px[k], py[k]) + R[k]);
  const fit = reach > 0 ? 0.97 / reach : 1;
  for (let k = 0; k < G; k++) {
    px[k] *= fit;
    py[k] *= fit;
    R[k] *= fit;
  }
  const bySize = Array.from({ length: K }, (_, k) => k).sort((a, b) => size[b] - size[a]);
  const label = new Array<number>(G).fill(0);
  bySize.forEach((k, i) => (label[k] = i + 1));
  label[K] = 0;
  const related = Array.from({ length: G }, (_, a) =>
    a === K
      ? []
      : Array.from({ length: K }, (_, b) => b)
          .filter((b) => b !== a && aff[a][b] > 0.02)
          .sort((x, y) => aff[a][y] - aff[a][x])
          .slice(0, 2),
  );
  const chans = Array.from({ length: G }, (_, k) => {
    if (k === K) return 0;
    let count = 0;
    for (const v of cen[k]) if (v > 0.02) count++;
    return count;
  });
  return { cen, x: px, y: py, r: R, size, loose: K, label, related, channels: chans };
}

/**
 * A soft spot in the person's blob (denser toward the middle, a little past the edge), leaning
 * toward their second group by how strongly they belong to it.
 */
function place(l: Layout, pk: string, row: Row | undefined): readonly [number, number, number] {
  const near = row ? nearest(l.cen, row) : null;
  const k = near && near.bs > 0 ? near.b : l.loose;
  const a = hex(pk, 0) * Math.PI * 2;
  const r = l.r[k] * Math.pow(hex(pk, 8), 0.6);
  let x = l.x[k] + Math.cos(a) * r;
  let y = l.y[k] + Math.sin(a) * r;
  if (near && k !== l.loose && near.b2 >= 0 && near.s2 > 0) {
    const t = LEAN * Math.min(1, near.s2 / near.bs) ** 2;
    x += (l.x[near.b2] - l.x[k]) * t;
    y += (l.y[near.b2] - l.y[k]) * t;
  }
  const d = Math.hypot(x, y);
  if (d > 0.99) {
    x *= 0.99 / d;
    y *= 0.99 / d;
  }
  return [x, y, k];
}

/** Group keys in label order (1 = the biggest), without the loose group. */
export function groupOrder(): number[] {
  const l = layout;
  if (!l) return [];
  return l.label
    .map((lab, k) => [lab, k] as const)
    .filter(([, k]) => k !== l.loose)
    .sort((a, b) => a[0] - b[0])
    .map(([, k]) => k);
}
