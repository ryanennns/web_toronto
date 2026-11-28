import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { toLocal } from "../common/coordinates.ts";
import type {
  TransitLine,
  TransitLineGeometry,
  TransitStation,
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

const [osmPath, relationId, linePath] = process.argv.slice(2);
if (!osmPath || !relationId || !linePath) {
  throw new Error(
    "usage: node scripts/build-line-geometry.ts <relation-full.json> <relation id> <transit-line.json>",
  );
}

const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8"));
const elements: OsmElement[] = read<{ elements: OsmElement[] }>(
  osmPath,
).elements;
const nodes = new Map<number, OsmNode>();
const ways = new Map<number, OsmWay>();
for (const e of elements) {
  if (e.type === "node") nodes.set(e.id, e);
  if (e.type === "way") ways.set(e.id, e);
}
const relation = elements.find(
  (e): e is OsmRelation => e.type === "relation" && e.id === Number(relationId),
);
if (!relation) throw new Error(`relation ${relationId} not in ${osmPath}`);

const track: number[] = [];
for (const member of relation.members.filter(
  (m) => m.type === "way" && m.role === "",
)) {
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
    const next = ways.get(
      relation.members.filter((m) => m.type === "way" && m.role === "")[1].ref,
    )!;
    if (next.nodes.includes(ids[0])) ids = [...ids].reverse();
  }
  track.push(...ids);
}

const line = read<TransitLine>(linePath);
const stations = new Map(
  read<{ stations: TransitStation[] }>(
    new URL("../common/stations.json", import.meta.url).pathname,
  ).stations.map((s) => [s.id, s]),
);
const osmStops = relation.members.filter(
  (m) => m.type === "node" && m.role.startsWith("stop"),
);
if (osmStops.length !== line.stops.length) {
  throw new Error(
    `${osmStops.length} OSM stops vs ${line.stops.length} line stops`,
  );
}

const metres = (
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
) => {
  const p = toLocal(a);
  const q = toLocal(b);
  return Math.hypot(p.x - q.x, p.y - q.y);
};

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

const trackPoint = (id: number) => {
  const node = nodes.get(id)!;
  const point = toLocal({ latitude: node.lat, longitude: node.lon });
  return { x: round(point.x), y: round(point.y), z: round(point.z) };
};

const geometry: TransitLineGeometry = {
  line_id: line.id,
  segments: line.stops.slice(0, -1).map((stop, i) => ({
    stop_a_id: stop.id,
    stop_b_id: line.stops[i + 1].id,
    path: track.slice(stopIndexes[i], stopIndexes[i + 1] + 1).map(trackPoint),
  })),
};

function round(v: number) {
  return Math.round(v * 100) / 100;
}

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
  point: trackPoint(track[stopIndexes[i]]),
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
