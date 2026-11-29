// Streets draped on the terrain cover's mesh (terrain-mesh.ts): each piece
// of a street split where it crosses one of the mesh's grid lines or its
// quads' diagonals, so every piece lies on one triangle, which is flat, and
// with its ends on the mesh, lies on it all along.

export interface MeshGrid {
  // The grid's north-west vertex at scene (west, -north), a vertex every
  // `step` metres.
  west: number;
  north: number;
  step: number;
}

// Line segments, two scene points (x, y, z) each, for the polylines (local
// x, y pairs): split on the grid, y left 0 for drapeHeights to fill in.
export function drapeSegments(polylines: ReadonlyArray<Float32Array>, grid: MeshGrid): Float32Array {
  const out: number[] = [];
  const ts: number[] = [];
  for (const p of polylines) {
    for (let i = 2; i < p.length; i += 2) {
      const [ax, az, bx, bz] = [p[i - 2], -p[i - 1], p[i], -p[i + 1]];
      if (ax === bx && az === bz) continue;
      // In grid units: columns east, rows south; diagonals where they sum
      // to a whole number.
      const [ac, ar] = [(ax - grid.west) / grid.step, (az + grid.north) / grid.step];
      const [bc, br] = [(bx - grid.west) / grid.step, (bz + grid.north) / grid.step];
      ts.length = 0;
      ts.push(0, 1);
      for (const [a, b] of [
        [ac, bc],
        [ar, br],
        [ac + ar, bc + br],
      ]) {
        if (a === b) continue;
        for (let k = Math.ceil(Math.min(a, b)); k <= Math.floor(Math.max(a, b)); k++) {
          const t = (k - a) / (b - a);
          if (t > 0 && t < 1) ts.push(t);
        }
      }
      ts.sort((x, y) => x - y);
      for (let k = 1; k < ts.length; k++) {
        const [t0, t1] = [ts[k - 1], ts[k]];
        if (t1 - t0 < 1e-9) continue;
        out.push(ax + (bx - ax) * t0, 0, az + (bz - az) * t0, ax + (bx - ax) * t1, 0, az + (bz - az) * t1);
      }
    }
  }
  return Float32Array.from(out);
}

// Sets each point's y to the height at its x, z, and `lift` over it; a
// segment with an end off the mesh (NaN) is collapsed to nothing at 0.
export function drapeHeights(
  positions: Float32Array,
  heightAt: (x: number, z: number) => number,
  lift = 0,
): Float32Array {
  for (let s = 0; s < positions.length; s += 6) {
    const h0 = heightAt(positions[s], positions[s + 2]);
    const h1 = heightAt(positions[s + 3], positions[s + 5]);
    if (Number.isNaN(h0) || Number.isNaN(h1)) {
      positions[s + 1] = positions[s + 4] = 0;
      positions[s + 3] = positions[s];
      positions[s + 5] = positions[s + 2];
      continue;
    }
    positions[s + 1] = h0 + lift;
    positions[s + 4] = h1 + lift;
  }
  return positions;
}
