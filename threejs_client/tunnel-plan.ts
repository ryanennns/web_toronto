import { planDistances } from "../common/geometry.ts";
import type { TransitLineGeometry, Vector3D } from "../common/types.ts";

// Where a subway's or Line 5's tunnels are, and what's done to the ground
// for them: the 3D client wraps each of its two tracks in a bore from
// mouth to mouth, with a box for each underground station, and where the
// line comes out the bores end at a headwall over an open cut that runs out
// to where the rail meets the ground, cut out of the terrain cover.
//
// Everything here is at relief 1, in plan distance along the line's
// (smoothed) centreline from its first stop, so it holds at any relief:
// the client draws it at the relief it's at. Below relief 1 there's less
// ground over the bores than they're tall, and they show through.

export interface TunnelBore {
  // Metres: the lining's inside radius and thickness, and its axis over the
  // top of rail (the rail on a slab over the invert).
  innerRadius: number;
  wall: number;
  axis: number;
  // Ground left between the two bores.
  pillar: number;
}

// TTC's bored subway tunnels are 5.4 m inside; the Toronto Rocket and T1
// are 3.1 m wide and 3.65 m tall.
export const SUBWAY_BORE: TunnelBore = { innerRadius: 2.7, wall: 0.3, axis: 1.8, pillar: 4 };
// Line 5's are 5.75 m inside, 6.5 m outside.
export const LRT_BORE: TunnelBore = { innerRadius: 2.875, wall: 0.325, axis: 1.975, pillar: 4 };

export const outerRadius = (bore: TunnelBore) => bore.innerRadius + bore.wall;
// Track centres in the tunnels: the bores side by side with the pillar between.
export const boreSpacing = (bore: TunnelBore) => 2 * outerRadius(bore) + bore.pillar;

// A station box's height over the top of rail, inside, and its floor under it.
export const BOX_HEIGHT = 5.8;
export const BOX_FLOOR = 1.2;
export const BOX_WALL = 0.3;
// The open cut: its walls' thickness, the room between them and the bores,
// and how far they stand over the ground beside them.
export const CUT_WALL = 0.4;
export const CUT_ROOM = 0.5;
export const PARAPET = 0.3;

// Ground that must be over a bore's crown for it to be in the ground; and
// what counts as the rail having reached the ground.
const COVER = 0.5;
const EMERGED = 0.3;
// The tracks close up to their open spacing over this far past the cut.
const TRANSITION = 120;
// How far a mouth may be from OSM's portal: out (the ground over it is
// higher than OSM's tunnel), and how long a cut can be.
const MOUTH_REACH = 150;
const CUT_REACH = 400;
const STEP = 2;

export interface Mouth {
  // The headwall's face, where the bores end, and which way is out.
  at: number;
  outward: 1 | -1;
  // The open cut's far end, where the rail's reached the ground.
  open: number;
  // The cut's half-width to the inside of its walls: a station box's where
  // the mouth's at one or there are platforms in the cut.
  halfWidth: number;
}

export interface TunnelRun {
  // The bores (or station boxes) from `from` to `to`; a mouth at each end
  // that's not the line's.
  from: number;
  to: number;
  mouths: Mouth[];
}

export interface StationBox {
  // The stop's index on the line, and where it is.
  index: number;
  stop: number;
  from: number;
  to: number;
}

export interface TunnelPlan {
  bore: TunnelBore;
  // Track centres in the tunnels and in the open.
  spacing: number;
  openSpacing: number;
  length: number;
  runs: TunnelRun[];
  stations: StationBox[];
  // The bores themselves: the runs less the station boxes.
  bores: Array<{ from: number; to: number }>;
  // Each track's distance off the centreline, by plan distance along it.
  halfSpacing: (along: number) => number;
  // The open cuts' half-width to the inside of their walls.
  cutHalfWidth: number;
  boxHalfWidth: number;
  // Local x, y (north): the least height above the lake the terrain cover
  // must have at each point to be over the bores and boxes (at relief 1, as
  // the cover's mesh is).
  raise: Array<{ x: number; y: number; height: number }>;
  // The open cuts' footprints, to remove from the cover: convex quads,
  // local x, y.
  cuts: Array<Array<[number, number]>>;
}

export interface PlanInput {
  // The line's smoothed geometry at relief 1: z the rail above the lake.
  centre: TransitLineGeometry;
  // Its unsmoothed geometry, which runsIn is measured along.
  raw: TransitLineGeometry;
  runsIn: NonNullable<TransitLineGeometry["runs_in"]>;
  // The terrain cover's height above the lake at local (x, y), at relief 1
  // and before it's sunk, or NaN off it; without it, the mouths are OSM's
  // portals.
  ground?: (x: number, y: number) => number;
  // The cover's height as `ground`, once raised to the points given (the
  // plan's raise): raising it over the bores can lift it out past a mouth,
  // and the cut's made to reach as far as that.
  raised?: (raise: TunnelPlan["raise"]) => (x: number, y: number) => number;
  // How far the cover is sunk under the ground at relief 1.
  sink: number;
  bore: TunnelBore;
  openSpacing: number;
  // A station's platforms, so its box.
  platformLength: number;
  platformReach: number;
}

// A path by plan distance: its point, rail height and heading there.
export function planPath(path: Vector3D[]) {
  const along = planDistances(path);
  const length = along.at(-1) ?? 0;
  const index = (s: number) => {
    let lo = 0;
    let hi = path.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (along[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    return Math.max(0, lo);
  };
  const point = (s: number): Vector3D => {
    if (path.length === 1) return { ...path[0] };
    const at = Math.max(0, Math.min(length, s));
    const k = index(at);
    const a = path[k];
    const b = path[k + 1];
    const t = along[k + 1] > along[k] ? (at - along[k]) / (along[k + 1] - along[k]) : 0;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
  };
  const heading = (s: number) => {
    const a = point(Math.max(0, s - 1));
    const b = point(Math.min(length, s + 1));
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
  };
  // `lateral` metres to the right of travel at s, as offsetPath puts it.
  const beside = (s: number, lateral: number) => {
    const p = point(s);
    const h = heading(s);
    return { x: p.x + h.y * lateral, y: p.y - h.x * lateral, z: p.z };
  };
  return { length, point, heading, beside };
}

// The plan distance of each stop (each segment's start, and the last's end).
function stopDistances(geometry: TransitLineGeometry) {
  const out = [0];
  for (const segment of geometry.segments)
    out.push(out.at(-1)! + planDistances(segment.path).at(-1)!);
  return out;
}

// from to to, both included, at most `step` apart.
export function samples(from: number, to: number, step: number): number[] {
  const count = Math.max(1, Math.ceil(Math.abs(to - from) / step));
  return Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);
}

const ease = (t: number) => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, t)))) / 2;

export function planTunnels(input: PlanInput): TunnelPlan {
  const { bore, sink, ground } = input;
  const path = planPath(input.centre.segments.flatMap((s) => s.path));
  const { length } = path;
  const stops = stopDistances(input.centre);
  const rawStops = stopDistances(input.raw);
  const spacing = boreSpacing(bore);
  const half = spacing / 2;
  const R = outerRadius(bore);
  const cutHalfWidth = half + R + CUT_ROOM;
  const boxHalfWidth = half + input.platformReach + CUT_ROOM;

  // A distance along the raw geometry, on the smoothed one: the same
  // fraction of the same segment.
  const fromRaw = (s: number) => {
    let i = 0;
    while (i < rawStops.length - 2 && rawStops[i + 1] < s) i++;
    const f = rawStops[i + 1] > rawStops[i] ? (s - rawStops[i]) / (rawStops[i + 1] - rawStops[i]) : 0;
    return Math.max(0, Math.min(length, stops[i] + Math.max(0, Math.min(1, f)) * (stops[i + 1] - stops[i])));
  };

  // How much ground is over the bores' crowns at s (the least of their
  // outsides, axes and the middle), and over the rail (the most).
  const across = [-(half + R), -half, 0, half, half + R];
  const coverOver = (s: number) => {
    if (!ground) return Infinity;
    const z = path.point(s).z;
    return Math.min(
      ...across.map((l) => {
        const p = path.beside(s, l);
        const h = ground(p.x, p.y);
        return Number.isNaN(h) ? -Infinity : h - sink - (z + bore.axis + R);
      }),
    );
  };
  const buried = (s: number) => coverOver(s) >= COVER;
  const emerged = (s: number, on = ground) => {
    if (!on) return true;
    const z = path.point(s).z;
    return [-half, 0, half].every((l) => {
      const p = path.beside(s, l);
      const h = on(p.x, p.y);
      return Number.isNaN(h) || h - sink - z <= EMERGED;
    });
  };

  // OSM's tunnels (with the portals at their ends), joined where they touch.
  const spans: Array<[number, number]> = [];
  for (const span of input.runsIn) {
    if (span.value !== "tunnel" && span.value !== "portal") continue;
    // Its samples are every 10 m: it starts and ends halfway to the next.
    const from = span.from <= 0 ? 0 : span.from - 5;
    const to = span.to >= input.runsIn.at(-1)!.to ? Infinity : span.to + 5;
    const last = spans.at(-1);
    if (last && from <= last[1] + 1) last[1] = to;
    else spans.push([from, to]);
  }
  const osm = spans.map(([a, b]) => [fromRaw(a), b === Infinity ? length : fromRaw(b)] as [number, number]);

  // Out from a mouth, where the rail's reached the ground: the cut's end.
  const openFrom = (at: number, outward: 1 | -1, on = ground) => {
    let open = at;
    const far = Math.max(0, Math.min(length, at + outward * CUT_REACH));
    while ((open - far) * outward < 0 && !emerged(open, on)) open += outward * STEP;
    return Math.max(0, Math.min(length, open));
  };

  // Each end's mouth: the last of the run, from inside, the bores are
  // buried, near OSM's portal; and the open cut out from it to where the
  // rail's reached the ground.
  const mouth = (portal: number, outward: 1 | -1, inward: number, outwardLimit: number): Mouth | undefined => {
    let at = portal;
    if (buried(at)) {
      while ((at + outward * STEP - outwardLimit) * outward <= 0 && buried(at + outward * STEP)) at += outward * STEP;
    } else {
      while ((at - inward) * outward > 0 && !buried(at)) at -= outward * STEP;
      if (!buried(at)) return undefined;
    }
    at = Math.max(0, Math.min(length, at));
    return { at, outward, open: openFrom(at, outward), halfWidth: cutHalfWidth };
  };

  const runs: TunnelRun[] = [];
  osm.forEach(([a, b], k) => {
    const before = k > 0 ? osm[k - 1][1] : 0;
    const after = k + 1 < osm.length ? osm[k + 1][0] : length;
    const atStart = a <= 1;
    const atEnd = b >= length - 1;
    const start = atStart ? undefined : mouth(a, -1, b, Math.max(before, a - MOUTH_REACH));
    const end = atEnd ? undefined : mouth(b, 1, a, Math.min(after, b + MOUTH_REACH));
    // A "tunnel" with no ground over its bores anywhere (under a road at
    // grade, say) is open track here.
    if ((!atStart && !start) || (!atEnd && !end)) return;
    const from = start?.at ?? 0;
    const to = end?.at ?? length;
    if (to - from < STEP) return;
    runs.push({ from, to, mouths: [start, end].filter((m): m is Mouth => !!m) });
  });

  // Every stop's platforms, and a little.
  const reach = input.platformLength / 2 + 4;
  const platforms = stops.map((stop, index) => ({
    index,
    stop,
    from: Math.max(0, stop - reach),
    to: Math.min(length, stop + reach),
  }));
  // No mouth in a station: one in the tunnel is boxed to its platforms'
  // end, and the mouth's there; one in the open has its platforms in the
  // open cut, and the mouth's in past them.
  for (const run of runs) {
    for (const m of run.mouths) {
      for (const p of platforms) {
        const inside = p.stop >= run.from && p.stop <= run.to;
        const crosses = p.from < m.at && p.to > m.at;
        if (!crosses) continue;
        if (inside) m.at = m.outward > 0 ? p.to : p.from;
        else m.at = m.outward > 0 ? p.from : p.to;
        m.halfWidth = boxHalfWidth;
      }
      if (m.outward > 0) run.to = m.at;
      else run.from = m.at;
      m.open = openFrom(m.at, m.outward);
    }
  }
  // Platforms in a cut: it's as wide as a station box.
  const widen = () => {
    for (const m of runs.flatMap((r) => r.mouths)) {
      const [lo, hi] = [Math.min(m.at, m.open), Math.max(m.at, m.open)];
      if (platforms.some((p) => p.from < hi && p.to > lo)) m.halfWidth = boxHalfWidth;
    }
  };
  widen();
  // A box for every stop in a run.
  const stations: StationBox[] = [];
  for (const p of platforms) {
    const run = runs.find((r) => p.stop >= r.from && p.stop <= r.to);
    if (run) stations.push({ index: p.index, stop: p.stop, from: Math.max(run.from, p.from), to: Math.min(run.to, p.to) });
  }
  const bores: Array<{ from: number; to: number }> = [];
  for (const run of runs) {
    let at = run.from;
    for (const box of stations.filter((b) => b.from >= run.from && b.to <= run.to).sort((p, q) => p.from - q.from)) {
      if (box.from - at > 0.5) bores.push({ from: at, to: box.from });
      at = Math.max(at, box.to);
    }
    if (run.to - at > 0.5) bores.push({ from: at, to: run.to });
  }

  // The cover over the bores and boxes, where it dips.
  const raise: TunnelPlan["raise"] = [];
  const need = (s: number, lateral: number, over: number) => {
    const p = path.beside(s, lateral);
    const height = p.z + over + COVER + sink;
    if (!ground || !(ground(p.x, p.y) >= height)) raise.push({ x: p.x, y: p.y, height });
  };
  if (ground) {
    // Densely enough that no triangle of the cover's mesh (40 m on a side)
    // over them slips between the points.
    for (const { from, to } of bores)
      for (const s of samples(from, to, 2))
        for (const l of samples(-(half + R), half + R, 1)) need(s, l, bore.axis + R);
    const box = boxHalfWidth + BOX_WALL;
    for (const { from, to } of stations)
      for (const s of samples(from, to, 2))
        for (const l of samples(-box, box, 1)) need(s, l, BOX_HEIGHT + BOX_WALL);
  }
  // Raised, the cover may reach further out past a mouth: so does its cut.
  if (ground && input.raised && raise.length) {
    const after = input.raised(raise);
    for (const run of runs) for (const m of run.mouths) m.open = openFrom(m.at, m.outward, after);
    widen();
  }

  // The tracks are a bore's spacing apart from cut to cut, closing up in
  // the open; open stretches too short to close up in stay apart.
  // A station's platforms are never where they close up: past one, they
  // close up beyond it.
  const wide: Array<[number, number]> = [];
  for (const run of runs) {
    let lo = Math.min(run.from, ...run.mouths.filter((m) => m.outward < 0).map((m) => m.open));
    let hi = Math.max(run.to, ...run.mouths.filter((m) => m.outward > 0).map((m) => m.open));
    for (let moved = true; moved; ) {
      moved = false;
      for (const p of platforms) {
        if (p.to > lo - TRANSITION && p.from < lo) (lo = p.from), (moved = true);
        if (p.from < hi + TRANSITION && p.to > hi) (hi = p.to), (moved = true);
      }
    }
    const last = wide.at(-1);
    if (last && lo - last[1] < 2 * TRANSITION + 60) last[1] = Math.max(last[1], hi);
    else wide.push([lo, hi]);
  }
  const openHalf = input.openSpacing / 2;
  const halfSpacing = (s: number) => {
    let d = Infinity;
    for (const [lo, hi] of wide) d = Math.min(d, s < lo ? lo - s : s > hi ? s - hi : 0);
    return openHalf + (half - openHalf) * ease(1 - d / TRANSITION);
  };

  // The open cuts, out of the cover: from the headwall to a little past
  // where the rail reaches the ground, wall to wall.
  const cuts: TunnelPlan["cuts"] = [];
  for (const run of runs) {
    for (const m of run.mouths) {
      const outside = m.halfWidth + CUT_WALL;
      const end = Math.max(0, Math.min(length, m.open + m.outward * 4));
      const along = samples(m.at, end, 4);
      for (let i = 0; i + 1 < along.length; i++) {
        const [s0, s1] = [along[i], along[i + 1]];
        const l0 = path.beside(s0, -outside);
        const r0 = path.beside(s0, outside);
        const l1 = path.beside(s1, -outside);
        const r1 = path.beside(s1, outside);
        cuts.push([
          [l0.x, l0.y],
          [l1.x, l1.y],
          [r1.x, r1.y],
          [r0.x, r0.y],
        ]);
      }
    }
  }

  return {
    bore,
    spacing,
    openSpacing: input.openSpacing,
    length,
    runs,
    stations,
    bores,
    halfSpacing,
    cutHalfWidth,
    boxHalfWidth,
    raise,
    cuts,
  };
}
