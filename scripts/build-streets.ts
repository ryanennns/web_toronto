import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toLocal } from "../common/coordinates.ts";
import {
  STREET_CLASSES,
  TCL_CLASSES,
  encodeStreets,
  polylineLength,
  type StreetClass,
  type Streets,
  type StreetsMeta,
} from "../common/streets.ts";

// Bakes Toronto's streets for the maps, from the City of Toronto's Toronto
// Centreline (TCL), version 2: every street's centreline as the City keeps
// it, in WGS84, from its Open Data portal.
//
//   node scripts/build-streets.ts [--refresh]
//
// The GeoJSON (about 90 MB) is cached in .cache/toronto-centreline/
// (--refresh fetches it again). Writes threejs_client/public/streets.bin
// and streets.json (common/streets.ts), in the scene's local metres.

const DATASET = "https://open.toronto.ca/dataset/toronto-centreline-tcl/";
const GEOJSON =
  "https://ckan0.cf.opendata.inter.prod-toronto.ca/dataset/1d079757-377b-4564-82df-eb5638583bfb/resource/7bc94ccf-7bcf-4a7d-88b1-bdfc8ec5aaf1/download/centreline-version-2-4326.geojson";

const root = new URL("..", import.meta.url).pathname;
const cacheDir = join(root, ".cache/toronto-centreline");
const cachePath = join(cacheDir, "centreline-version-2-4326.geojson");
const outDir = join(root, "threejs_client/public");
const refresh = process.argv.includes("--refresh");

interface Feature {
  properties: { FEATURE_CODE_DESC: string; CENTRELINE_ID: number };
  geometry: { type: "MultiLineString" | "LineString"; coordinates: number[][][] | number[][] } | null;
}

if (refresh || !existsSync(cachePath)) {
  console.log(`fetching ${GEOJSON}`);
  const response = await fetch(GEOJSON, { signal: AbortSignal.timeout(600_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(cachePath, new Uint8Array(await response.arrayBuffer()));
}
const fetched = readFileSync(cachePath);
const collection = JSON.parse(fetched.toString("utf8")) as {
  crs?: { properties?: { name?: string } };
  features: Feature[];
};
// Longitude, latitude in degrees.
const crs = collection.crs?.properties?.name ?? "urn:ogc:def:crs:OGC:1.3:CRS84";
if (!/CRS84|4326/.test(crs)) throw new Error(`expected WGS84 coordinates, got ${crs}`);

const byClass = new Map<StreetClass, Float32Array[]>(STREET_CLASSES.map((c) => [c, []]));
const skipped = new Map<string, number>();
for (const feature of collection.features) {
  const kind = feature.properties.FEATURE_CODE_DESC;
  const name = TCL_CLASSES[kind];
  if (!name || !feature.geometry) {
    skipped.set(kind, (skipped.get(kind) ?? 0) + 1);
    continue;
  }
  const lines =
    feature.geometry.type === "LineString"
      ? [feature.geometry.coordinates as number[][]]
      : (feature.geometry.coordinates as number[][][]);
  for (const line of lines) {
    if (line.length < 2) continue;
    const xy = new Float32Array(line.length * 2);
    line.forEach(([longitude, latitude], i) => {
      const p = toLocal({ latitude, longitude });
      xy[i * 2] = p.x;
      xy[i * 2 + 1] = p.y;
    });
    byClass.get(name)!.push(xy);
  }
}

const streets: Streets = {
  classes: STREET_CLASSES.map((name) => ({ name, polylines: byClass.get(name)! })),
};
const { counts, bytes } = encodeStreets(streets);
const meta: StreetsMeta = {
  source: "Toronto Centreline (TCL), version 2, City of Toronto Open Data",
  dataset: DATASET,
  attribution: "Contains information licensed under the Open Government Licence – Toronto.",
  // When the cached copy was fetched (the City refreshes it daily).
  fetched: statSync(cachePath).mtime.toLocaleDateString("en-CA"),
  classes: streets.classes.map((c, i) => ({
    name: c.name,
    counts: counts[i],
    length_km: Math.round(c.polylines.reduce((n, p) => n + polylineLength(p), 0) / 100) / 10,
  })),
};
writeFileSync(join(outDir, "streets.bin"), bytes);
writeFileSync(join(outDir, "streets.json"), JSON.stringify(meta) + "\n");
for (const c of meta.classes)
  console.log(`${c.name.padEnd(10)} ${String(c.counts.length).padStart(6)} centrelines ${c.length_km.toFixed(1).padStart(8)} km`);
console.log(`skipped (not streets): ${[...skipped].map(([k, n]) => `${k} ${n}`).join(", ")}`);
console.log(`wrote streets.bin (${(bytes.byteLength / 1e6).toFixed(1)} MB) and streets.json`);
