import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createLineTrack, offsetLineGeometry, smoothLineGeometry } from "../common/geometry.ts";
import { decodeTerrain, type TerrainMeta } from "../common/terrain.ts";
import { loadState } from "../server/state.ts";
import { cutMesh, meshHeight, raiseMesh, terrainMeshArrays, type TerrainMeshArrays } from "./terrain-mesh.ts";
import {
  BOX_HEIGHT,
  BOX_WALL,
  LRT_BORE,
  SUBWAY_BORE,
  boreSpacing,
  outerRadius,
  planPath,
  planTunnels,
  samples,
} from "./tunnel-plan.ts";
import { buildTunnels } from "./tunnels.ts";

// Lines 1, 2 and 5 under the real terrain cover, as the 3D client draws
// them at relief 1 (terrain.ts's mesh, a vertex every 40 m, sunk 0.85 m).
const SINK = 0.85;
const OPEN_SPACING = 4.5;
const publicDir = new URL("./public/", import.meta.url);
const meta = JSON.parse(readFileSync(new URL("terrain.json", publicDir), "utf8")) as TerrainMeta;
const ground = terrainMeshArrays(
  decodeTerrain(meta, new Uint8Array(readFileSync(new URL("terrain.bin", publicDir)))),
  meta.water_level,
  2,
);
const state = loadState();
const lines = state.transitLineGeometries
  .filter((g) => g.runs_in)
  .map((geometry) => {
    const line = state.transitLines.find((l) => l.id === geometry.line_id)!;
    const centre = smoothLineGeometry(geometry);
    const bore = line.mode === "light_rail" ? LRT_BORE : SUBWAY_BORE;
    const plan = planTunnels({
      centre,
      raw: geometry,
      runsIn: geometry.runs_in!,
      ground: (x, y) => meshHeight(ground, x, -y),
      // As terrain.ts's raised(): the ground's mesh, raised.
      raised: (raise) => {
        const lifted = { ...ground, positions: ground.positions.slice() };
        raiseMesh(lifted, raise.map((p) => ({ x: p.x, z: -p.y, y: p.height })));
        return (x, y) => meshHeight(lifted, x, -y);
      },
      sink: SINK,
      bore,
      openSpacing: OPEN_SPACING,
      platformLength: line.mode === "light_rail" ? 31.2 : 137,
      platformReach: 5.6,
    });
    return { line, geometry, centre, bore, plan };
  });
// The cover as the client reshapes it: raised over the tunnels, the cuts
// cut out of it.
const raised: TerrainMeshArrays = { ...ground, positions: ground.positions.slice() };
raiseMesh(raised, lines.flatMap((l) => l.plan.raise.map((p) => ({ x: p.x, z: -p.y, y: p.height }))));
const drawn = cutMesh(
  raised,
  lines.flatMap((l) => l.plan.cuts.map((c) => c.map(([x, y]) => [x, -y] as const))),
);

// Whether any of the drawn cover's triangles is over scene (x, z): the
// grid's own two there (if they weren't cut), and any the cuts added.
const added = new Map<number, number[]>();
const cellOf = (x: number, z: number) =>
  Math.floor((z + drawn.north) / drawn.step) * drawn.columns + Math.floor((x - drawn.west) / drawn.step);
for (let t = ground.indices.length / 3; t < drawn.indices.length / 3; t++) {
  const xs = [0, 1, 2].map((k) => drawn.positions[drawn.indices[t * 3 + k] * 3]);
  const zs = [0, 1, 2].map((k) => drawn.positions[drawn.indices[t * 3 + k] * 3 + 2]);
  for (let z = Math.min(...zs); z <= Math.max(...zs) + drawn.step; z += drawn.step)
    for (let x = Math.min(...xs); x <= Math.max(...xs) + drawn.step; x += drawn.step) {
      const cell = cellOf(Math.min(x, Math.max(...xs)), Math.min(z, Math.max(...zs)));
      if (!added.get(cell)?.push(t)) added.set(cell, [t]);
    }
}
function covered(x: number, z: number) {
  const c = Math.floor((x - drawn.west) / drawn.step);
  const r = Math.floor((z + drawn.north) / drawn.step);
  const quad = 2 * (r * (drawn.columns - 1) + c);
  for (const t of [quad, quad + 1, ...(added.get(cellOf(x, z)) ?? [])]) {
    const [a, b, d] = [0, 1, 2].map((k) => drawn.indices[t * 3 + k]);
    if (a === b && b === d) continue; // cut away
    const p = [a, b, d].map((i) => [drawn.positions[i * 3], drawn.positions[i * 3 + 2]]);
    const side = (u: number[], v: number[]) => (v[0] - u[0]) * (z - u[1]) - (v[1] - u[1]) * (x - u[0]);
    const s = [side(p[0], p[1]), side(p[1], p[2]), side(p[2], p[0])];
    if (s.every((v) => v >= -1e-9) || s.every((v) => v <= 1e-9)) return true;
  }
  return false;
}

test("Lines 1, 2 and 5 each have tunnels, with mouths where they come out", () => {
  const mouths = Object.fromEntries(
    lines.map((l) => [l.line.short_name, l.plan.runs.reduce((n, r) => n + r.mouths.length, 0)]),
  );
  // Line 1: Vaughan to the Allen, Cedarvale to Rosedale's valley, Rosedale
  // to Davisville, and Eglinton to Finch. Line 2: Kennedy, under Danforth
  // and Bloor between its valleys. Line 5: Kennedy, the Don Valley and
  // Laird to Mount Dennis.
  assert.deepEqual(mouths, { "1": 6, "2": 15, "5": 5 });
  for (const { plan } of lines) assert.ok(plan.stations.length > 10);
});

test("underground, the tracks are a bore's spacing apart, so the bores don't touch; in the open, 4.5 m", () => {
  for (const { line, centre, bore, plan } of lines) {
    // The two tracks as the client lays them, point for point with the centreline.
    const tracks = [1, -1].map((side) =>
      createLineTrack(offsetLineGeometry(centre, (s) => side * plan.halfSpacing(s))).track.points,
    );
    const centreTrack = createLineTrack(centre).track;
    assert.equal(tracks[0].length, centreTrack.points.length);
    assert.equal(tracks[1].length, centreTrack.points.length);
    const apart = (i: number) => Math.hypot(tracks[0][i].x - tracks[1][i].x, tracks[0][i].y - tracks[1][i].y);
    // Two bores this far apart leave the pillar between them.
    assert.ok(boreSpacing(bore) - 2 * outerRadius(bore) >= bore.pillar - 1e-9);
    let underground = 0;
    let open = 0;
    for (let i = 0; i < centreTrack.points.length; i += 3) {
      const s = planDistanceOf(centreTrack.points, i);
      const under = [...plan.bores, ...plan.stations].some((b) => s > b.from + 2 && s < b.to - 2);
      if (under) {
        assert.ok(Math.abs(apart(i) - boreSpacing(bore)) < 0.05, `${line.name} at ${s.toFixed(0)} m: ${apart(i).toFixed(2)} m apart`);
        underground++;
      }
      // Well away from any tunnel or its cut, they're back to the open spacing.
      const far = plan.runs.every(
        (r) =>
          s < Math.min(r.from, ...r.mouths.map((m) => m.open)) - 600 ||
          s > Math.max(r.to, ...r.mouths.map((m) => m.open)) + 600,
      );
      if (far) {
        assert.ok(Math.abs(apart(i) - OPEN_SPACING) < 0.05, `${line.name} at ${s.toFixed(0)} m in the open: ${apart(i).toFixed(2)} m`);
        open++;
      }
    }
    assert.ok(underground > 1000, `${line.name}: ${underground} underground samples`);
    assert.ok(open > 100, `${line.name}: ${open} open samples`);
  }
});

const planDistanceCache = new Map<unknown, number[]>();
function planDistanceOf(points: Array<{ x: number; y: number }>, i: number) {
  let along = planDistanceCache.get(points);
  if (!along) {
    along = [0];
    for (let k = 1; k < points.length; k++)
      along.push(along[k - 1] + Math.hypot(points[k].x - points[k - 1].x, points[k].y - points[k - 1].y));
    planDistanceCache.set(points, along);
  }
  return along[i];
}

test("every bore and station box is under the cover", () => {
  for (const { line, centre, bore, plan } of lines) {
    const path = planPath(centre.segments.flatMap((s) => s.path));
    const R = outerRadius(bore);
    let worst = Infinity;
    for (const { from, to } of plan.bores)
      for (const s of samples(from, to, 5))
        for (const side of [1, -1])
          for (const l of [-R, 0, R]) {
            const p = path.beside(s, side * plan.halfSpacing(s) + l);
            const over = meshHeight(raised, p.x, -p.y) - SINK - (p.z + bore.axis + R);
            worst = Math.min(worst, over);
          }
    for (const box of plan.stations)
      for (const s of samples(box.from, box.to, 5))
        for (const l of samples(-plan.boxHalfWidth - BOX_WALL, plan.boxHalfWidth + BOX_WALL, 2)) {
          const p = path.beside(s, l);
          worst = Math.min(worst, meshHeight(raised, p.x, -p.y) - SINK - (p.z + BOX_HEIGHT + BOX_WALL));
        }
    assert.ok(worst >= 0, `${line.name}: a bore or box ${(-worst).toFixed(2)} m out of the cover`);
  }
});

test("at every mouth the cover's cut away from the headwall to where the rail's out of the ground", () => {
  for (const { line, centre, plan } of lines) {
    const path = planPath(centre.segments.flatMap((s) => s.path));
    for (const run of plan.runs) {
      for (const m of run.mouths) {
        // In the cut, wall to wall: no cover at all, from just off the
        // headwall's face to the cut's end.
        for (const s of samples(m.at + m.outward * 0.05, m.open, 1))
          for (const l of samples(-m.halfWidth, m.halfWidth, 0.5)) {
            const p = path.beside(s, l);
            assert.equal(covered(p.x, -p.y), false, `${line.name}: cover in the cut at ${s.toFixed(1)} m, ${l.toFixed(1)} m across (mouth at ${m.at.toFixed(0)} m)`);
          }
        // Behind the headwall the cover's still there, over the bores (or box).
        for (const l of [-plan.spacing / 2, 0, plan.spacing / 2]) {
          const p = path.beside(m.at - m.outward * 3, l);
          assert.equal(covered(p.x, -p.y), true, `${line.name}: no cover behind the headwall at ${m.at.toFixed(0)} m`);
        }
        // And where it ends, the rail's out of the ground (or it's a bridge).
        const z = path.point(m.open).z;
        for (const l of [-plan.spacing / 2, 0, plan.spacing / 2]) {
          const p = path.beside(m.open, l);
          const over = meshHeight(raised, p.x, -p.y) - SINK - z;
          assert.ok(over <= 0.3 + 1e-6, `${line.name}: the rail's still ${over.toFixed(2)} m under at ${m.open.toFixed(0)} m`);
        }
      }
    }
  }
});

test("buildTunnels draws bores, boxes, headwalls and cuts", () => {
  for (const { line, centre, plan } of lines) {
    const group = buildTunnels({ plan, centre, cover: (x, y) => meshHeight(raised, x, -y) - SINK });
    const names = new Map<string, number>();
    group.traverse((n) => names.set(n.name, (names.get(n.name) ?? 0) + 1));
    const mouths = plan.runs.reduce((n, r) => n + r.mouths.length, 0);
    assert.equal(names.get("Headwall"), mouths, line.name);
    assert.ok(names.get("Tunnel linings") === 1 && names.get("Tunnel shells") === 1 && names.get("Open cuts") === 1, line.name);
    group.traverse((n) => {
      const g = (n as { geometry?: { attributes: { position: { array: ArrayLike<number> } } } }).geometry;
      if (g) for (const v of Array.from(g.attributes.position.array)) assert.ok(Number.isFinite(v), `${line.name}: ${n.name} has a non-finite vertex`);
    });
  }
});
