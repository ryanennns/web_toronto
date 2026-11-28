import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { toLocal } from "../common/coordinates.ts";
import type {
  TransitLine,
  TransitLineGeometry,
  TransitStation,
  Vector3D,
} from "../common/types.ts";

type OsmNode = {
  type: "node";
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
};
type OsmWay = { type: "way"; id: number; nodes: number[] };
type OsmRelation = {
  type: "relation";
  id: number;
  members: { type: string; ref: number; role: string }[];
};
type OsmElement = OsmNode | OsmWay | OsmRelation;

const usage =
  "usage: node scripts/build-line-geometry.ts <relation-full.json> <relation id> <transit-line.json> [--network <tram-network.json> [--prefer <relation-full.json> <relation id>]... [--roads <highways.json>]]";
const [osmPath, relationId, linePath, ...options] = process.argv.slice(2);
if (!osmPath || !relationId || !linePath) throw new Error(usage);

// With --network, the track is routed through every railway=tram way in the
// network file, stop to stop, instead of following the relation alone: for
// routes that call where no relation goes (a night route over parts of two
// day routes, or a diversion). The relation's ways, and any --prefer
// relation's, are preferred; other track costs NETWORK_DETOUR times more.
// With --roads, a stop with no track near it is reached along the streets.
let networkPath: string | undefined;
let roadsPath: string | undefined;
const preferred: Array<[string, string]> = [];
for (let i = 0; i < options.length; i++) {
  if (options[i] === "--network" && options[i + 1]) networkPath = options[++i];
  else if (options[i] === "--roads" && options[i + 1]) roadsPath = options[++i];
  else if (options[i] === "--prefer" && options[i + 2]) {
    preferred.push([options[i + 1], options[i + 2]]);
    i += 2;
  } else throw new Error(usage);
}
if ((preferred.length || roadsPath) && !networkPath) throw new Error(usage);

const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8"));
const nodes = new Map<number, OsmNode>();
const ways = new Map<number, OsmWay>();

function loadRelation(path: string, id: string): OsmRelation {
  const elements = read<{ elements: OsmElement[] }>(path).elements;
  for (const e of elements) {
    if (e.type === "node") nodes.set(e.id, e);
    if (e.type === "way") ways.set(e.id, e);
  }
  const relation = elements.find(
    (e): e is OsmRelation => e.type === "relation" && e.id === Number(id),
  );
  if (!relation) throw new Error(`relation ${id} not in ${path}`);
  return relation;
}

// The relation's track ways, joined end to end into one list of node ids.
function stitch(relation: OsmRelation): number[] {
  const members = relation.members.filter(
    (m) => m.type === "way" && m.role === "",
  );
  const track: number[] = [];
  for (const member of members) {
    const way = ways.get(member.ref);
    if (!way) throw new Error(`way ${member.ref} missing`);
    let ids = way.nodes;
    if (track.length) {
      const end = track[track.length - 1];
      if (ids[ids.length - 1] === end) ids = [...ids].reverse();
      if (ids[0] !== end)
        throw new Error(`way ${way.id} does not connect to node ${end}`);
      ids = ids.slice(1);
    } else {
      const next = ways.get(members[1].ref)!;
      if (next.nodes.includes(ids[0])) ids = [...ids].reverse();
    }
    track.push(...ids);
  }
  return track;
}

const relation = loadRelation(osmPath, relationId);
const line = read<TransitLine>(linePath);
const stations = new Map(
  read<{ stations: TransitStation[] }>(
    new URL("../common/stations.json", import.meta.url).pathname,
  ).stations.map((s) => [s.id, s]),
);
const track = networkPath ? routeThroughNetwork(networkPath) : stitch(relation);

// The track from stop to stop through the tram network, as OSM node ids.
function routeThroughNetwork(path: string): number[] {
  const NETWORK_DETOUR = 3;
  const PIECE = 10;
  const MAX_SNAP = 60;
  const preferredWays = new Set(
    [relation, ...preferred.map(([p, id]) => loadRelation(p, id))].flatMap(
      (r) => r.members.filter((m) => m.type === "way").map((m) => m.ref),
    ),
  );
  const local = new Map<number, Vector3D>();
  const at = (id: number) => {
    let p = local.get(id);
    if (!p) {
      const node = nodes.get(id)!;
      p = toLocal({ latitude: node.lat, longitude: node.lon });
      local.set(id, p);
    }
    return p;
  };

  // A graph of the given ways, each split into pieces of at most PIECE
  // metres so a stop can snap to the middle of a long straight. Pieces get
  // negative ids.
  let pieceId = 0;
  type Graph = Map<number, Array<{ to: number; cost: number }>>;
  function graphOf(
    file: string,
    factorFor: (way: OsmWay, tags: Record<string, string>) => number | null,
  ) {
    const elements = read<{ elements: OsmElement[] }>(file).elements;
    for (const e of elements) if (e.type === "node") nodes.set(e.id, e);
    const edges: Graph = new Map();
    const cheapest = new Set<number>();
    const link = (a: number, b: number, cost: number) => {
      if (!edges.has(a)) edges.set(a, []);
      if (!edges.has(b)) edges.set(b, []);
      edges.get(a)!.push({ to: b, cost });
      edges.get(b)!.push({ to: a, cost });
    };
    let ways = 0;
    for (const way of elements) {
      if (way.type !== "way") continue;
      const tags = (way as OsmWay & { tags?: Record<string, string> }).tags;
      const factor = tags ? factorFor(way, tags) : null;
      if (factor === null) continue;
      ways++;
      for (let i = 1; i < way.nodes.length; i++) {
        const a = nodes.get(way.nodes[i - 1])!;
        const b = nodes.get(way.nodes[i])!;
        const length = Math.hypot(
          at(b.id).x - at(a.id).x,
          at(b.id).y - at(a.id).y,
        );
        const pieces = Math.max(1, Math.ceil(length / PIECE));
        let previous = a.id;
        for (let k = 1; k < pieces; k++) {
          const id = --pieceId;
          const t = k / pieces;
          nodes.set(id, {
            type: "node",
            id,
            lat: a.lat + (b.lat - a.lat) * t,
            lon: a.lon + (b.lon - a.lon) * t,
          });
          link(previous, id, (length / pieces) * factor);
          if (factor === 1) cheapest.add(id);
          previous = id;
        }
        link(previous, b.id, (length / pieces) * factor);
        if (factor === 1) cheapest.add(a.id).add(b.id);
      }
    }
    return { edges, cheapest, ways };
  }

  // Track: the preferred relations' ways at face value, other running track
  // NETWORK_DETOUR times dearer. Yard track (carhouse leads) is left out.
  const track = graphOf(path, (way, tags) =>
    tags.railway !== "tram" || tags.service === "yard"
      ? null
      : preferredWays.has(way.id)
        ? 1
        : NETWORK_DETOUR,
  );
  console.log(
    `network: ${track.ways} tram ways, ${track.edges.size} nodes after splitting into ${PIECE} m pieces`,
  );
  // Roads, for stops where no streetcar track runs (a diversion over a
  // street without rails): legs to and from such a stop follow the streets.
  const roads = roadsPath
    ? graphOf(roadsPath, (_, tags) =>
        /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential)(_link)?$/.test(
          tags.highway ?? "",
        )
          ? 1
          : null,
      )
    : undefined;
  if (roads) console.log(`roads: ${roads.ways} ways`);

  const nearest = (station: Vector3D, ids: Iterable<number>) => {
    let best = 0;
    let gap = Infinity;
    for (const id of ids) {
      const p = at(id);
      const d = Math.hypot(p.x - station.x, p.y - station.y);
      if (d < gap) [best, gap] = [id, d];
    }
    return { id: best, gap };
  };
  // Snap each stop to the route's own track when that's within MAX_SNAP
  // metres, otherwise to the nearest track (where the route diverts), and
  // only failing that to a road. A stop at a junction would otherwise often
  // snap onto the cross street.
  const counts = { own: 0, other: 0, road: 0 };
  const snapped = line.stops.map((stop) => {
    const station = toLocal(stations.get(stop.station_id)!.location);
    const road = roads && nearest(station, roads.edges.keys());
    const onRoad = road && road.gap <= MAX_SNAP ? road.id : undefined;
    const own = nearest(station, track.cheapest);
    if (own.gap <= MAX_SNAP) {
      counts.own++;
      return { track: own.id, road: onRoad };
    }
    const any = nearest(station, track.edges.keys());
    if (any.gap <= MAX_SNAP) {
      counts.other++;
      return { track: any.id, road: onRoad };
    }
    if (onRoad === undefined)
      throw new Error(
        `stop ${stop.id} is ${any.gap.toFixed(0)} m from any tram track${roads ? " and road" : " (try --roads)"}`,
      );
    counts.road++;
    console.log(
      `stop ${stop.id} ${stations.get(stop.station_id)!.name} is ${any.gap.toFixed(0)} m from any tram track; it's reached by road`,
    );
    return { track: undefined, road: onRoad };
  });
  console.log(
    `stops: ${counts.own} on the preferred relations' track, ${counts.other} on other track, ${counts.road} on roads only`,
  );

  const route = (edges: Graph, from: number, to: number): number[] => {
    const cost = new Map([[from, 0]]);
    const via = new Map<number, number>();
    const queue: Array<[number, number]> = [[0, from]];
    const push = (item: [number, number]) => {
      queue.push(item);
      for (let i = queue.length - 1; i > 0;) {
        const parent = (i - 1) >> 1;
        if (queue[parent][0] <= queue[i][0]) break;
        [queue[parent], queue[i]] = [queue[i], queue[parent]];
        i = parent;
      }
    };
    const pop = () => {
      const top = queue[0];
      const last = queue.pop()!;
      if (queue.length) {
        queue[0] = last;
        for (let i = 0; ;) {
          let smallest = i;
          for (const c of [2 * i + 1, 2 * i + 2])
            if (c < queue.length && queue[c][0] < queue[smallest][0])
              smallest = c;
          if (smallest === i) break;
          [queue[smallest], queue[i]] = [queue[i], queue[smallest]];
          i = smallest;
        }
      }
      return top;
    };
    while (queue.length) {
      const [c, id] = pop();
      if (id === to) break;
      if (c > cost.get(id)!) continue;
      for (const { to: next, cost: step } of edges.get(id)!) {
        if (c + step < (cost.get(next) ?? Infinity)) {
          cost.set(next, c + step);
          via.set(next, id);
          push([c + step, next]);
        }
      }
    }
    if (!cost.has(to)) throw new Error(`no way from node ${from} to ${to}`);
    const path = [to];
    while (path[path.length - 1] !== from) path.push(via.get(path.at(-1)!)!);
    return path.reverse();
  };

  let roadLegs = 0;
  const routed: number[] = [];
  snapped.slice(1).forEach((to, i) => {
    const from = snapped[i];
    let leg: number[];
    if (from.track !== undefined && to.track !== undefined) {
      leg = route(track.edges, from.track, to.track);
    } else {
      if (from.road === undefined || to.road === undefined)
        throw new Error(
          `stops ${line.stops[i].id} and ${line.stops[i + 1].id} need a road between them, and one isn't within ${MAX_SNAP} m of a road`,
        );
      leg = route(roads!.edges, from.road, to.road);
      roadLegs++;
    }
    if (!routed.length) {
      routed.push(...leg);
      return;
    }
    // A stop at a junction can snap onto the cross street's track, a few
    // metres off the route, which the route then runs into and back out of.
    // Trim that spur; the stop is projected onto the route below.
    let spur = 0;
    while (leg.length > 1 && routed.length > 1 && leg[1] === routed.at(-2)) {
      const a = at(routed.pop()!);
      const b = at(routed.at(-1)!);
      spur += Math.hypot(a.x - b.x, a.y - b.y);
      leg.shift();
    }
    if (spur > MAX_SNAP)
      throw new Error(
        `the track doubles back ${spur.toFixed(0)} m at stop ${line.stops[i].id}; is it on the right track?`,
      );
    if (spur) {
      console.log(
        `trimmed a ${spur.toFixed(0)} m spur off the track at stop ${line.stops[i].id}`,
      );
    }
    // Between track and road the route jumps a few metres, stop to stop.
    routed.push(...(leg[0] === routed.at(-1) ? leg.slice(1) : leg));
  });
  if (roadLegs) console.log(`${roadLegs} legs follow roads, not track`);
  const used = new Set<number>();
  for (const id of routed) if (id > 0) used.add(id);
  console.log(
    `routed ${routed.length} piece nodes through ${used.size} OSM nodes`,
  );
  // Pieces lie on straight lines between OSM nodes, so keep only the first
  // and last of them (where the route starts and ends mid-way).
  return routed.filter((id, i) => id > 0 || i === 0 || i === routed.length - 1);
}

const metres = (
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
) => {
  const p = toLocal(a);
  const q = toLocal(b);
  return Math.hypot(p.x - q.x, p.y - q.y);
};

function round(v: number) {
  return Math.round(v * 100) / 100;
}
const roundPoint = (p: Vector3D): Vector3D => ({
  x: round(p.x),
  y: round(p.y),
  z: round(p.z),
});
const trackPoint = (id: number) => {
  const node = nodes.get(id)!;
  return roundPoint(toLocal({ latitude: node.lat, longitude: node.lon }));
};

// Each stop's point, and the track points from one stop to the next.
const { stopPoints, paths } = networkPath
  ? stopsProjectedOntoTrack()
  : stopsAtOsmStopPositions();

// One-to-one: the relation's stop positions, in order, are the line's stops.
function stopsAtOsmStopPositions() {
  const osmStops = relation.members.filter(
    (m) => m.type === "node" && m.role.startsWith("stop"),
  );
  if (osmStops.length !== line.stops.length) {
    throw new Error(
      `${osmStops.length} OSM stops vs ${line.stops.length} line stops (try --project-stops)`,
    );
  }

  let previous = -1;
  const stopIndexes = line.stops.map((stop, i) => {
    const node = nodes.get(osmStops[i].ref)!;
    const station = stations.get(stop.station_id)!;
    const index = track.indexOf(node.id, previous + 1);
    const distance = metres(
      { latitude: node.lat, longitude: node.lon },
      station.location,
    );
    console.log(
      `${String(i + 1).padStart(2)} ${stop.id.padEnd(28)} OSM "${node.tags?.name}"`.padEnd(
        70,
      ),
      `${distance.toFixed(0).padStart(4)} m from station, track node ${index}`,
    );
    if (index <= previous)
      throw new Error(
        `stop ${stop.id} is not on the track after the previous stop`,
      );
    if (distance > 250)
      throw new Error(
        `stop ${stop.id} is ${distance.toFixed(0)} m from its station`,
      );
    previous = index;
    return index;
  });

  return {
    stopPoints: stopIndexes.map((index) => trackPoint(track[index])),
    paths: line.stops
      .slice(0, -1)
      .map((_, i) =>
        track.slice(stopIndexes[i], stopIndexes[i + 1] + 1).map(trackPoint),
      ),
  };
}

// Projected: the line calls at stops OSM doesn't list (or skips some it
// does), so each stop goes where its station is nearest the track, searching
// forward from the previous stop. Streetcar stops are kerbside poles a few
// metres from the rails, so the projection is where the car stops.
function stopsProjectedOntoTrack() {
  const MAX_FROM_TRACK = 60;
  const SEARCH_AHEAD = 4000;
  const points = track.map((id) => {
    const node = nodes.get(id)!;
    return toLocal({ latitude: node.lat, longitude: node.lon });
  });
  const along = [0];
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1];
    const b = points[k];
    along.push(along[k - 1] + Math.hypot(b.x - a.x, b.y - a.y));
  }

  let previous = { k: 0, t: 0, s: -Infinity };
  const projected = line.stops.map((stop, i) => {
    const station = toLocal(stations.get(stop.station_id)!.location);
    let best: { k: number; t: number; s: number; gap: number } | undefined;
    for (let k = previous.k; k < points.length - 1; k++) {
      if (along[k] > Math.max(previous.s, 0) + SEARCH_AHEAD) break;
      const a = points[k];
      const b = points[k + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length2 = dx * dx + dy * dy;
      if (length2 === 0) continue;
      let t = ((station.x - a.x) * dx + (station.y - a.y) * dy) / length2;
      t = Math.min(1, Math.max(k === previous.k ? previous.t : 0, t));
      const s = along[k] + t * (along[k + 1] - along[k]);
      const gap = Math.hypot(
        a.x + dx * t - station.x,
        a.y + dy * t - station.y,
      );
      if (!best || gap < best.gap) best = { k, t, s, gap };
    }
    if (!best) throw new Error(`stop ${stop.id} is past the end of the track`);
    console.log(
      `${String(i + 1).padStart(2)} ${stop.id.padEnd(8)} ${stations.get(stop.station_id)!.name.padEnd(56)}`,
      `${best.gap.toFixed(0).padStart(3)} m from the track, ${best.s.toFixed(0).padStart(5)} m along it`,
    );
    if (best.gap > MAX_FROM_TRACK)
      throw new Error(
        `stop ${stop.id} is ${best.gap.toFixed(0)} m from the track`,
      );
    if (best.s <= previous.s + 1)
      throw new Error(
        `stop ${stop.id} is not on the track after the previous stop`,
      );
    previous = best;
    return best;
  });

  const at = ({ k, t }: { k: number; t: number }) =>
    roundPoint({
      x: points[k].x + (points[k + 1].x - points[k].x) * t,
      y: points[k].y + (points[k + 1].y - points[k].y) * t,
      z: points[k].z + (points[k + 1].z - points[k].z) * t,
    });
  const stopPoints = projected.map(at);
  const same = (a: Vector3D, b: Vector3D) =>
    a.x === b.x && a.y === b.y && a.z === b.z;
  const paths = projected.slice(0, -1).map((from, i) => {
    const to = projected[i + 1];
    const path = [stopPoints[i]];
    for (let k = from.k + 1; k <= to.k; k++) {
      const p = trackPoint(track[k]);
      if (!same(p, path[path.length - 1])) path.push(p);
    }
    if (!same(stopPoints[i + 1], path[path.length - 1]))
      path.push(stopPoints[i + 1]);
    return path;
  });
  return { stopPoints, paths };
}

const geometry: TransitLineGeometry = {
  line_id: line.id,
  segments: line.stops.slice(0, -1).map((stop, i) => ({
    stop_a_id: stop.id,
    stop_b_id: line.stops[i + 1].id,
    path: paths[i],
  })),
};

const out = join(dirname(linePath), "transit-line-geometry.json");
writeFileSync(out, JSON.stringify(geometry, null, 2) + "\n");
console.log(
  `wrote ${geometry.segments.length} segments, ${track.length} track nodes to ${out}`,
);

// Each stop's point is where OSM says this line's trains stop, which is
// where its segments start and end. Only the stops array is rewritten so
// the rest of the file keeps its formatting.
const stops = line.stops.map((stop, i) => ({
  id: stop.id,
  station_id: stop.station_id,
  point: stopPoints[i],
}));
const lineText = readFileSync(linePath, "utf8");
const stopsStart = lineText.indexOf('"stops": [');
const stopsEnd = lineText.indexOf("\n  ]", stopsStart) + "\n  ]".length;
if (stopsStart === -1 || stopsEnd < stopsStart) {
  throw new Error(`can't find the stops array in ${linePath}`);
}
writeFileSync(
  linePath,
  lineText.slice(0, stopsStart) +
    `"stops": ${JSON.stringify(stops, null, 2).replaceAll("\n", "\n  ")}` +
    lineText.slice(stopsEnd),
);
console.log(`wrote ${stops.length} stop points to ${linePath}`);
