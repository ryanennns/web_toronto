import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toLocal } from "../common/coordinates.ts";
import { pointsEvery, wholePath } from "../common/elevation.ts";
import type { StructureFile, StructureKind, StructureSpan } from "../common/subway-profile.ts";
import type { TransitLineGeometry, Vector3D } from "../common/types.ts";

// What each rapid transit line runs in, along its geometry: tunnel, bridge
// or open (at grade, in a cutting or on an embankment, which OSM rarely
// says), from the tunnel=* and bridge=* tags of the OpenStreetMap relation
// the geometry was built from (scripts/build-line-geometry.ts).
//
//   node scripts/osm-structure.ts [--refresh]
//
// The relations are cached in .cache/osm/ (--refresh fetches them again).
// Writes data/elevation/<line>/structure.json, in metres along the line's
// geometry from its first stop, which scripts/elevate-lines.ts reads.
// Track data (c) OpenStreetMap contributors, ODbL 1.0.

const RELATIONS: Record<string, number> = {
  "line-1": 102388,
  "line-2": 7885232,
  "line-5": 20191959,
};
// Sampled every SPACING metres; a sample further than MAX_GAP from every way
// of the relation is "unknown" (the relation has changed since the geometry
// was built).
const SPACING = 10;
const MAX_GAP = 25;
// Geometry is densified like scripts/elevate-lines.ts does, so distances
// along it agree.
const STEP = 20;

type OsmNode = { type: "node"; id: number; lat: number; lon: number };
type OsmWay = { type: "way"; id: number; nodes: number[]; tags?: Record<string, string> };
type OsmRelation = {
  type: "relation";
  id: number;
  version: number;
  timestamp?: string;
  members: { type: string; ref: number; role: string }[];
};

const root = new URL("..", import.meta.url).pathname;
const cacheDir = join(root, ".cache/osm");
const refresh = process.argv.includes("--refresh");
const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8"));

async function relation(id: number) {
  const path = join(cacheDir, `relation-${id}.json`);
  if (refresh || !existsSync(path)) {
    const response = await fetch(
      `https://api.openstreetmap.org/api/0.6/relation/${id}/full.json`,
      { headers: { "User-Agent": "web_toronto-elevation/0.1" } },
    );
    if (!response.ok) throw new Error(`relation ${id}: HTTP ${response.status}`);
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(path, await response.text());
  }
  return read<{ elements: Array<OsmNode | OsmWay | OsmRelation> }>(path).elements;
}

function kindOf(tags: Record<string, string>): StructureKind {
  if (tags.tunnel && tags.tunnel !== "no") return "tunnel";
  if (tags.bridge && tags.bridge !== "no") return "bridge";
  return "open";
}

for (const [dir, id] of Object.entries(RELATIONS)) {
  const elements = await relation(id);
  const rel = elements.find((e): e is OsmRelation => e.type === "relation" && e.id === id)!;
  const nodes = new Map<number, Vector3D>();
  for (const e of elements)
    if (e.type === "node") nodes.set(e.id, toLocal({ latitude: e.lat, longitude: e.lon }));
  const ways = new Map<number, OsmWay>();
  for (const e of elements) if (e.type === "way") ways.set(e.id, e);

  // Every segment of every track way of the relation.
  const pieces: Array<{ a: Vector3D; b: Vector3D; way: OsmWay }> = [];
  for (const m of rel.members) {
    if (m.type !== "way" || m.role !== "") continue;
    const way = ways.get(m.ref)!;
    for (let i = 1; i < way.nodes.length; i++)
      pieces.push({ a: nodes.get(way.nodes[i - 1])!, b: nodes.get(way.nodes[i])!, way });
  }

  const geometry = read<TransitLineGeometry>(
    join(root, "common/lines", dir, "transit-line-geometry.json"),
  );
  const { whole, along } = wholePath(geometry.segments, STEP);
  const samples = pointsEvery(whole, along, SPACING);

  const spans: StructureSpan[] = [];
  let unknown = 0;
  samples.forEach((p, i) => {
    let best: OsmWay | undefined;
    let gap = Infinity;
    for (const { a, b, way } of pieces) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
      if (d < gap) [gap, best] = [d, way];
    }
    const tags = best?.tags ?? {};
    const kind: StructureKind = gap > MAX_GAP ? "unknown" : kindOf(tags);
    if (kind === "unknown") unknown++;
    const layer = gap > MAX_GAP ? 0 : Number(tags.layer ?? 0);
    const s = i * SPACING;
    const last = spans.at(-1);
    if (last && last.kind === kind && last.layer === layer) {
      last.to = s;
      if (best && kind !== "unknown" && !last.ways.includes(best.id)) last.ways.push(best.id);
    } else {
      // A span runs from halfway between its first sample and the last
      // span's, so spans tile the line.
      if (last) last.to = s - SPACING / 2;
      spans.push({
        from: last ? s - SPACING / 2 : 0,
        to: s,
        kind,
        layer,
        ways: best && kind !== "unknown" ? [best.id] : [],
      });
    }
  });
  const length = along.at(-1)!;
  spans.at(-1)!.to = length;
  for (const span of spans) {
    span.from = Math.round(span.from * 10) / 10;
    span.to = Math.round(span.to * 10) / 10;
  }

  const out: StructureFile = {
    line: dir,
    source: `https://api.openstreetmap.org/api/0.6/relation/${id}/full.json`,
    relation_version: rel.version,
    attribution: "Track data (c) OpenStreetMap contributors, ODbL 1.0.",
    length: Math.round(length * 10) / 10,
    spans,
  };
  const outDir = join(root, "data/elevation", dir);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "structure.json"), JSON.stringify(out, null, 2) + "\n");
  const total = (kind: StructureKind) =>
    spans.filter((s) => s.kind === kind).reduce((sum, s) => sum + s.to - s.from, 0);
  console.log(
    `${dir}: relation ${id} v${rel.version}, ${(length / 1000).toFixed(2)} km in ${spans.length} spans: tunnel ${(total("tunnel") / 1000).toFixed(2)} km, bridge ${(total("bridge") / 1000).toFixed(2)} km, open ${(total("open") / 1000).toFixed(2)} km${unknown ? `, ${unknown} samples more than ${MAX_GAP} m from the relation` : ""}`,
  );
}
