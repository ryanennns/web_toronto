import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_PROFILE,
  densifyPath,
  distancesAlong,
  railProfile,
  steepestGrade,
} from "../common/elevation.ts";
import { decodeTerrain, sampleHeight, type TerrainMeta } from "../common/terrain.ts";
import type { TransitLine, TransitLineGeometry, Vector3D } from "../common/types.ts";

// Puts the street-running lines on the ground: every point of a streetcar
// route's geometry (and its stops' points) gets z, its elevation in metres
// above Lake Ontario's surface, from the lidar terrain
// (scripts/build-terrain.ts), with bridges bridged and the grade eased
// (common/elevation.ts). Points are added so none are more than STEP metres
// apart, or the long straights would cut through the hills between them.
//
//   node scripts/elevate-lines.ts [line directory...]
//
// With no directories, every line under common/lines/ whose mode is
// streetcar. Run it again after scripts/build-line-geometry.ts, which
// writes the geometry flat.

const STEP = 20;

const root = new URL("..", import.meta.url).pathname;
const linesDir = join(root, "common/lines");
const publicDir = join(root, "threejs_client/public");
const meta: TerrainMeta = JSON.parse(readFileSync(join(publicDir, "terrain.json"), "utf8"));
const terrain = decodeTerrain(meta, readFileSync(join(publicDir, "terrain.bin")));
const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8"));
const round = (v: number) => Math.round(v * 100) / 100;

const dirs = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(linesDir).filter(
      (dir) => read<TransitLine>(join(linesDir, dir, "transit-line.json")).mode === "streetcar",
    );

for (const dir of dirs) {
  const linePath = join(linesDir, dir, "transit-line.json");
  const geometryPath = join(linesDir, dir, "transit-line-geometry.json");
  const line = read<TransitLine>(linePath);
  const geometry = read<TransitLineGeometry>(geometryPath);

  // The route as one path, densified segment by segment so every stop's
  // point stays a point of it.
  const segments = geometry.segments.map((s) => densifyPath(s.path, STEP));
  const whole: Vector3D[] = segments.flatMap((path, i) => (i ? path.slice(1) : path));
  const along = distancesAlong(whole);
  const length = along.at(-1)!;

  // The ground every DEFAULT_PROFILE.spacing metres along it.
  const spacing = DEFAULT_PROFILE.spacing;
  const count = Math.floor(length / spacing) + 1;
  const ground: number[] = [];
  let k = 0;
  for (let j = 0; j < count; j++) {
    const s = j * spacing;
    while (k < whole.length - 2 && along[k + 1] < s) k++;
    const t = (s - along[k]) / (along[k + 1] - along[k] || 1);
    const x = whole[k].x + (whole[k + 1].x - whole[k].x) * t;
    const y = whole[k].y + (whole[k + 1].y - whole[k].y) * t;
    const h = sampleHeight(terrain, x, y);
    ground.push(Number.isNaN(h) ? meta.water_level : h);
  }
  const rail = railProfile(ground);
  const railAt = (s: number) => {
    const f = Math.min(count - 1, s / spacing);
    const i = Math.min(count - 2, Math.floor(f));
    return count < 2 ? rail[0] : rail[i] + (rail[i + 1] - rail[i]) * (f - i);
  };

  // z for every point, by its distance along the route.
  let index = 0;
  const elevated = segments.map((path, i) => {
    if (i) index--; // a segment starts where the last one ended
    return path.map((p) => ({
      x: p.x,
      y: p.y,
      z: round(railAt(along[index++]) - meta.water_level),
    }));
  });
  const out: TransitLineGeometry = {
    ...geometry,
    segments: geometry.segments.map((s, i) => ({ ...s, path: elevated[i] })),
  };
  writeFileSync(geometryPath, JSON.stringify(out, null, 2) + "\n");

  // Stop points are their segments' ends. Only the stops array is
  // rewritten, as scripts/build-line-geometry.ts does, to keep the file's
  // formatting.
  const stops = line.stops.map((stop, i) => ({
    id: stop.id,
    station_id: stop.station_id,
    point: i < elevated.length ? elevated[i][0] : elevated[i - 1].at(-1)!,
  }));
  const text = readFileSync(linePath, "utf8");
  const start = text.indexOf('"stops": [');
  const end = text.indexOf("\n  ]", start) + "\n  ]".length;
  if (start === -1 || end < start) throw new Error(`can't find the stops array in ${linePath}`);
  writeFileSync(
    linePath,
    text.slice(0, start) +
      `"stops": ${JSON.stringify(stops, null, 2).replaceAll("\n", "\n  ")}` +
      text.slice(end),
  );

  let bridged = 0;
  ground.forEach((h, j) => (bridged = Math.max(bridged, rail[j] - h)));
  const points = geometry.segments.reduce((n, s) => n + s.path.length, 0);
  const zs = elevated.flat().map((p) => p.z);
  console.log(
    `${dir}: ${(length / 1000).toFixed(1)} km, ${points} → ${zs.length} points; z ${Math.min(...zs).toFixed(1)}–${Math.max(...zs).toFixed(1)} m above the lake; steepest over 50 m: ground ${(steepestGrade(ground, spacing, 50) * 100).toFixed(1)}%, rail ${(steepestGrade(rail, spacing, 50) * 100).toFixed(1)}%; deepest bridged ${bridged.toFixed(1)} m`,
  );
}
