import * as THREE from "three";
import type { TransitLineGeometry } from "../common/types.ts";
import {
  BOX_FLOOR,
  BOX_HEIGHT,
  BOX_WALL,
  CUT_WALL,
  PARAPET,
  outerRadius,
  planPath,
  samples,
  type Mouth,
  type TunnelPlan,
} from "./tunnel-plan.ts";

// The 3D client's tunnels, from a line's TunnelPlan at the relief it's
// drawn at: a bore round each track (its lining opaque on the inside, so
// the near side is cut away and the trains show, and a translucent shell),
// a box round each underground station's tracks and platforms, and at each
// mouth a headwall with the bores' (or the box's) openings in it and an
// open cut, floored and walled, out to where the rail meets the ground.

const lining = new THREE.MeshStandardMaterial({ color: "#8d8a84", roughness: 0.95 });
const shell = new THREE.MeshStandardMaterial({
  color: "#9aa4aa",
  roughness: 0.9,
  transparent: true,
  opacity: 0.28,
  depthWrite: false,
});
const concrete = new THREE.MeshStandardMaterial({
  color: "#b4b0a8",
  roughness: 0.9,
  side: THREE.DoubleSide,
});
// The open cuts' floors: the track bed.
const bed = new THREE.MeshStandardMaterial({ color: "#77736c", roughness: 1 });
export const TUNNEL_MATERIALS: ReadonlySet<THREE.Material> = new Set([lining, shell, concrete, bed]);

// Around a bore, this many faces.
const AROUND = 16;
const RING_STEP = 6;

export interface TunnelInput {
  plan: TunnelPlan;
  // The line's smoothed geometry at the relief it's drawn at (z is the
  // scene's y), and that relief.
  centre: TransitLineGeometry;
  // The terrain cover's scene y at local (x, y), or NaN where there's none.
  cover: (x: number, y: number) => number;
}

// Local (x, y north, z up) to the scene.
const scene = (x: number, y: number, z: number) => new THREE.Vector3(x, z, -y);

class Builder {
  positions: number[] = [];
  normals: number[] = [];
  indices: number[] = [];
  vertex(p: THREE.Vector3, n: THREE.Vector3) {
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(n.x, n.y, n.z);
    return this.positions.length / 3 - 1;
  }
  // a, b, c, d counter-clockwise seen from the side n faces.
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, n: THREE.Vector3) {
    const [i, j, k, l] = [a, b, c, d].map((p) => this.vertex(p, n));
    this.indices.push(i, j, k, i, k, l);
  }
  mesh(material: THREE.Material, name: string) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setIndex(this.indices);
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    return mesh;
  }
}

export function buildTunnels({ plan, centre, cover }: TunnelInput): THREE.Group {
  const path = planPath(centre.segments.flatMap((s) => s.path));
  const { bore } = plan;
  const R = outerRadius(bore);
  // At s: the centreline in the scene, which way is along it, to the right
  // of it, and up.
  const frame = (s: number) => {
    const p = path.point(s);
    const h = path.heading(s);
    return {
      origin: scene(p.x, p.y, p.z),
      rail: p.z,
      along: scene(h.x, h.y, 0),
      right: scene(h.y, -h.x, 0),
      up: new THREE.Vector3(0, 1, 0),
    };
  };
  const at = (s: number, lateral: number, height: number) => {
    const f = frame(s);
    return f.origin.clone().addScaledVector(f.right, lateral).addScaledVector(f.up, height);
  };
  // The cover's height over the rail at s, `lateral` across.
  const coverOver = (s: number, lateral: number) => {
    const p = path.beside(s, lateral);
    return cover(p.x, p.y) - p.z;
  };

  const linings = new Builder();
  const shells = new Builder();
  const walls = new Builder();
  const floors = new Builder();

  // The bores: rings round each track's axis, every RING_STEP metres.
  for (const { from, to } of plan.bores) {
    const along = samples(from, to, RING_STEP);
    for (const side of [1, -1]) {
      const rings = along.map((s) => {
        const f = frame(s);
        const axis = f.origin
          .clone()
          .addScaledVector(f.right, side * plan.halfSpacing(s))
          .addScaledVector(f.up, bore.axis);
        return Array.from({ length: AROUND }, (_, j) => {
          const a = (2 * Math.PI * j) / AROUND;
          const radial = f.right.clone().multiplyScalar(Math.cos(a)).addScaledVector(f.up, Math.sin(a));
          return { radial, axis };
        });
      });
      for (const [builder, radius, inward] of [
        [linings, bore.innerRadius, true],
        [shells, R, false],
      ] as const) {
        const first = builder.positions.length / 3;
        for (const ring of rings)
          for (const { radial, axis } of ring)
            builder.vertex(
              axis.clone().addScaledVector(radial, radius),
              inward ? radial.clone().negate() : radial,
            );
        for (let k = 0; k + 1 < rings.length; k++) {
          for (let j = 0; j < AROUND; j++) {
            const a = first + k * AROUND + j;
            const b = first + (k + 1) * AROUND + j;
            const c = first + (k + 1) * AROUND + ((j + 1) % AROUND);
            const d = first + k * AROUND + ((j + 1) % AROUND);
            // Counter-clockwise from outside the shell, from inside the lining.
            if (inward) builder.indices.push(a, d, b, b, d, c);
            else builder.indices.push(a, b, d, b, c, d);
          }
        }
      }
    }
  }

  // The station boxes: a rectangle round both tracks and their platforms.
  const W = plan.boxHalfWidth;
  for (const box of plan.stations) {
    const along = samples(box.from, box.to, RING_STEP);
    for (let k = 0; k + 1 < along.length; k++) {
      const [s0, s1] = [along[k], along[k + 1]];
      const f = frame((s0 + s1) / 2);
      // Inside: floor, the walls and the roof, each facing in.
      for (const [builder, w, low, high, sign] of [
        [linings, W, -BOX_FLOOR, BOX_HEIGHT, -1],
        [shells, W + BOX_WALL, -BOX_FLOOR - BOX_WALL, BOX_HEIGHT + BOX_WALL, 1],
      ] as const) {
        const corners = (s: number) => ({
          lb: at(s, -w, low),
          rb: at(s, w, low),
          rt: at(s, w, high),
          lt: at(s, -w, high),
        });
        const [a, b] = [corners(s0), corners(s1)];
        const out = (n: THREE.Vector3) => n.clone().multiplyScalar(sign);
        // Each face wound to face `sign` × its outward normal.
        const face = (p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3, t: THREE.Vector3, n: THREE.Vector3) =>
          sign > 0 ? builder.quad(p, q, r, t, out(n)) : builder.quad(t, r, q, p, out(n));
        face(a.rb, b.rb, b.rt, a.rt, f.right); // right wall
        face(b.lb, a.lb, a.lt, b.lt, f.right.clone().negate()); // left wall
        face(a.lt, a.rt, b.rt, b.lt, f.up); // roof
        face(b.lb, b.rb, a.rb, a.lb, f.up.clone().negate()); // floor
      }
    }
  }

  // A wall across the line at s, `depth` thick toward the tunnel, from
  // `low` to `high` over the rail and `half` either side, with openings.
  const crossWall = (
    s: number,
    outward: 1 | -1,
    half: number,
    low: number,
    high: number,
    openings: "bores" | "box" | "none",
    depth: number,
  ) => {
    const shape = new THREE.Shape();
    shape.moveTo(-half, low);
    shape.lineTo(half, low);
    shape.lineTo(half, high);
    shape.lineTo(-half, high);
    shape.closePath();
    if (openings === "bores") {
      for (const side of [1, -1]) {
        const hole = new THREE.Path();
        hole.absarc(side * plan.halfSpacing(s), bore.axis, bore.innerRadius, 0, 2 * Math.PI, true);
        shape.holes.push(hole);
      }
    } else if (openings === "box") {
      const hole = new THREE.Path();
      hole.moveTo(-W, -BOX_FLOOR);
      hole.lineTo(-W, BOX_HEIGHT);
      hole.lineTo(W, BOX_HEIGHT);
      hole.lineTo(W, -BOX_FLOOR);
      hole.closePath();
      shape.holes.push(hole);
    }
    const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 24 });
    const f = frame(s);
    // x across (mirrored on a mouth facing back, so x × up is still inward:
    // the shape's symmetric), y up, z into the tunnel.
    const x = f.right.clone().multiplyScalar(outward);
    const z = f.along.clone().multiplyScalar(-outward);
    geometry.applyMatrix4(new THREE.Matrix4().makeBasis(x, f.up, z).setPosition(f.origin));
    const mesh = new THREE.Mesh(geometry, concrete);
    return mesh;
  };

  const group = new THREE.Group();
  const headwalls: THREE.Mesh[] = [];
  const mouths = plan.runs.flatMap((r) => r.mouths);
  const boxAt = (s: number) =>
    plan.stations.find((b) => Math.abs(b.from - s) < 0.5 || Math.abs(b.to - s) < 0.5);
  const boreAt = (s: number) =>
    plan.bores.some((b) => Math.abs(b.from - s) < 0.5 || Math.abs(b.to - s) < 0.5);

  // The station boxes' ends, where they're not a mouth: openings for the
  // bores, or closed at the line's end.
  for (const box of plan.stations) {
    for (const [s, outward] of [
      [box.from, -1],
      [box.to, 1],
    ] as const) {
      if (mouths.some((m) => Math.abs(m.at - s) < 0.5)) continue;
      const wall = crossWall(
        s,
        outward,
        W + BOX_WALL,
        -BOX_FLOOR - BOX_WALL,
        BOX_HEIGHT + BOX_WALL,
        boreAt(s) ? "bores" : "none",
        BOX_WALL,
      );
      wall.name = "Station box end";
      headwalls.push(wall);
    }
  }

  // The mouths.
  for (const m of mouths) {
    const box = !!boxAt(m.at);
    const half = m.halfWidth + CUT_WALL;
    const floor = box ? -BOX_FLOOR : bore.axis - bore.innerRadius;
    // Up to the cover over it, whichever is highest across, and a parapet.
    const crown = box ? BOX_HEIGHT + BOX_WALL : bore.axis + R;
    const top = Math.max(
      crown + 0.5,
      ...samples(-half, half, 2).map((l) => coverOver(m.at, l)).filter(Number.isFinite),
    );
    const wall = crossWall(m.at, m.outward, half, floor - 0.6, top + PARAPET, box ? "box" : "bores", 0.8);
    wall.name = "Headwall";
    headwalls.push(wall);
    cut(m, floor);
  }

  // The open cut from a mouth: a floor, a wall each side up to the cover
  // beside it and a parapet over that, and a sill at its end up to the cover.
  function cut(m: Mouth, floor: number) {
    const end = Math.max(0, Math.min(plan.length, m.open + m.outward * 4));
    if (Math.abs(end - m.at) < 0.5) return;
    const along = samples(m.at, end, 4);
    const inner = m.halfWidth;
    const outer = inner + CUT_WALL;
    // Each wall's top: the cover on its side, where it meets it, and a parapet.
    const tops = (side: 1 | -1) =>
      along.map(
        (s) =>
          Math.max(floor, ...[inner, outer].map((l) => coverOver(s, side * l)).filter(Number.isFinite)) + PARAPET,
      );
    const top = { [1]: tops(1), [-1]: tops(-1) };
    for (let k = 0; k + 1 < along.length; k++) {
      const [s0, s1] = [along[k], along[k + 1]];
      const f = frame((s0 + s1) / 2);
      // Counter-clockwise from above, whichever way the cut runs.
      const [a, b] = m.outward > 0 ? [s0, s1] : [s1, s0];
      floors.quad(at(a, outer, floor), at(b, outer, floor), at(b, -outer, floor), at(a, -outer, floor), f.up);
      for (const side of [1, -1] as const) {
        const [t0, t1] = [top[side][k], top[side][k + 1]];
        const n = f.right.clone().multiplyScalar(side);
        // Double-sided, so the winding doesn't matter.
        walls.quad(at(s0, side * inner, floor), at(s1, side * inner, floor), at(s1, side * inner, t1), at(s0, side * inner, t0), n);
        walls.quad(at(s0, side * outer, floor), at(s1, side * outer, floor), at(s1, side * outer, t1), at(s0, side * outer, t0), n);
        walls.quad(at(s0, side * inner, t0), at(s1, side * inner, t1), at(s1, side * outer, t1), at(s0, side * outer, t0), f.up);
      }
    }
    // The sill: from the floor up to the cover across the cut's end.
    const fe = frame(end);
    const sill = Math.max(floor, ...samples(-outer, outer, 2).map((l) => coverOver(end, l)).filter(Number.isFinite));
    if (sill > floor + 0.01)
      walls.quad(at(end, -outer, floor), at(end, outer, floor), at(end, outer, sill), at(end, -outer, sill), fe.along);
  }

  if (linings.indices.length) group.add(linings.mesh(lining, "Tunnel linings"));
  if (shells.indices.length) {
    const mesh = shells.mesh(shell, "Tunnel shells");
    mesh.renderOrder = 0.5;
    group.add(mesh);
  }
  if (walls.indices.length) group.add(walls.mesh(concrete, "Open cuts"));
  if (floors.indices.length) group.add(floors.mesh(bed, "Open cut floors"));
  group.add(...headwalls);
  return group;
}
