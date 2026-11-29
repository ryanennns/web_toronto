import { test } from "node:test";
import assert from "node:assert/strict";
import { drapeHeights, drapeSegments } from "./street-mesh.ts";
import { meshHeight, terrainMeshArrays } from "./terrain-mesh.ts";
import type { Terrain } from "../common/terrain.ts";

// A bumpy 4 × 4 cell terrain of 20 m, meshed a vertex every 2 cells (40 m).
const heights = Float32Array.from({ length: 16 }, (_, i) => 100 + ((i * 7) % 5) * 3);
const terrain: Terrain = { width: 4, height: 4, cell: 20, west: -40, north: 40, heights };
const mesh = terrainMeshArrays(terrain, 100, 2);
const grid = { west: mesh.west, north: mesh.north, step: mesh.step };

test("streets are split wherever they cross the mesh's grid or a quad's diagonal", () => {
  // Due east along local y = 10 (scene z = -10), x -35 to 35: crosses the
  // column at x 0 and the diagonals of both quads it passes through.
  const segments = drapeSegments([Float32Array.from([-35, 10, 35, 10])], grid);
  const xs = [];
  for (let s = 0; s < segments.length; s += 6) xs.push(segments[s], segments[s + 3]);
  assert.equal(segments.length / 6, 4);
  // Pieces join end to end, from -35 to 35.
  assert.equal(xs[0], -35);
  assert.equal(xs.at(-1), 35);
  for (let k = 1; k + 1 < xs.length; k += 2) assert.ok(Math.abs(xs[k] - xs[k + 1]) < 1e-4);
  assert.ok(xs.some((x) => Math.abs(x) < 1e-4));
});

test("draped, every point of every piece is on the mesh", () => {
  // A long diagonal street, and a short one inside a single triangle.
  const polylines = [Float32Array.from([-39, 38, -5, 12, 37, -33]), Float32Array.from([-30, 30, -29, 29])];
  const segments = drapeHeights(drapeSegments(polylines, grid), (x, z) => meshHeight(mesh, x, z));
  for (let s = 0; s < segments.length; s += 6)
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const x = segments[s] + (segments[s + 3] - segments[s]) * t;
      const y = segments[s + 1] + (segments[s + 4] - segments[s + 1]) * t;
      const z = segments[s + 2] + (segments[s + 5] - segments[s + 2]) * t;
      assert.ok(Math.abs(y - meshHeight(mesh, x, z)) < 1e-3, `piece ${s / 6} leaves the mesh at t ${t}`);
    }
});

test("a straight line between the ends would cut through the mesh", () => {
  // Undraped, a street's own two ends: what splitting is for.
  const [ax, az, bx, bz] = [-39, -38, 37, 33];
  const [ha, hb] = [meshHeight(mesh, ax, az), meshHeight(mesh, bx, bz)];
  const worst = Math.max(
    ...[0.25, 0.5, 0.75].map((t) =>
      Math.abs(ha + (hb - ha) * t - meshHeight(mesh, ax + (bx - ax) * t, az + (bz - az) * t)),
    ),
  );
  assert.ok(worst > 0.1);
});

test("lifted over the mesh, and collapsed off it", () => {
  const segments = drapeHeights(
    drapeSegments([Float32Array.from([-30, 30, -25, 30]), Float32Array.from([100, 0, 110, 0])], grid),
    (x, z) => meshHeight(mesh, x, z),
    0.5,
  );
  assert.ok(Math.abs(segments[1] - (meshHeight(mesh, -30, -30) + 0.5)) < 1e-4);
  const last = segments.subarray(segments.length - 6);
  assert.deepEqual([last[0], last[2]], [last[3], last[5]]);
});
