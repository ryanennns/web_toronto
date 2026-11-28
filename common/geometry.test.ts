import { test } from "node:test";
import assert from "node:assert/strict";
import { loadState } from "../server/state.ts";
import { createVehicleControl } from "../server/vehicle-control.ts";
import {
  offsetLineGeometry,
  offsetPath,
  pathLength,
  pointAlong,
  vehiclePath,
  vehiclePosition,
} from "./geometry.ts";
import type { TransitVehicle, Vector3D } from "./types.ts";

const corner: Vector3D[] = [
  { x: 0, y: 0, z: 0 },
  { x: 100, y: 0, z: 0 },
  { x: 100, y: 50, z: 0 },
];

const near = (a: Vector3D, b: Vector3D) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-6;

test("pathLength adds up every piece of the path", () => {
  assert.equal(
    pathLength([
      { x: 0, y: 0, z: 0 },
      { x: 3, y: 4, z: 0 },
      { x: 3, y: 4, z: 12 },
    ]),
    17,
  );
});

test("pointAlong walks the path and reports the heading of the piece it lands on", () => {
  assert.deepEqual(pointAlong(corner, 40), {
    point: { x: 40, y: 0, z: 0 },
    heading: { x: 1, y: 0 },
  });
  assert.deepEqual(pointAlong(corner, 125), {
    point: { x: 100, y: 25, z: 0 },
    heading: { x: 0, y: 1 },
  });
});

test("pointAlong clamps to the ends of the path", () => {
  assert.deepEqual(pointAlong(corner, -5).point, { x: 0, y: 0, z: 0 });
  assert.deepEqual(pointAlong(corner, 999).point, { x: 100, y: 50, z: 0 });
});

const state = loadState();
const line = state.transitLines[0];
const geometry = state.transitLineGeometries[0];

test("vehiclePath runs from current_station to next_station in either direction", () => {
  const segment = geometry.segments[3];
  const forward = {
    current_station: segment.stop_a_id,
    next_station: segment.stop_b_id,
  } as TransitVehicle;
  const backward = {
    current_station: segment.stop_b_id,
    next_station: segment.stop_a_id,
  } as TransitVehicle;
  assert.deepEqual(vehiclePath(geometry, forward), segment.path);
  assert.deepEqual(
    vehiclePath(geometry, backward),
    [...segment.path].reverse(),
  );
});

test("every Line 1 vehicle sits on its segment, at its stations when value is 0 or 1", () => {
  for (const vehicle of line.vehicles) {
    const path = vehiclePath(geometry, vehicle)!;
    assert.ok(path, vehicle.id);
    const start = vehiclePosition(geometry, { ...vehicle, value: 0 })!;
    const end = vehiclePosition(geometry, { ...vehicle, value: 1 })!;
    assert.ok(near(start.point, path[0]), vehicle.id);
    assert.ok(near(end.point, path.at(-1)!), vehicle.id);
  }
});

test("vehicles stay on the track while the controller moves them", () => {
  const moving = loadState();
  const control = createVehicleControl(moving);
  const movingGeometry = moving.transitLineGeometries[0];
  for (let second = 0; second < 600; second++) {
    for (let tick = 0; tick < 20; tick++) control(1 / 20);
    for (const vehicle of moving.transitLines[0].vehicles) {
      const path = vehiclePath(movingGeometry, vehicle)!;
      const { point, heading } = vehiclePosition(movingGeometry, vehicle)!;
      const offTrack = Math.min(
        ...path.slice(1).map((b, i) => distanceToPiece(point, path[i], b)),
      );
      assert.ok(offTrack < 1e-6, `${vehicle.id} is ${offTrack} m off track`);
      assert.ok(Math.abs(Math.hypot(heading.x, heading.y) - 1) < 1e-9);
    }
  }
});

test("offsetPath shifts to the right of travel for positive distances, left for negative", () => {
  const straight: Vector3D[] = [
    { x: 0, y: 0, z: 3 },
    { x: 100, y: 0, z: 3 },
  ];
  assert.deepEqual(offsetPath(straight, 2), [
    { x: 0, y: -2, z: 3 },
    { x: 100, y: -2, z: 3 },
  ]);
  assert.deepEqual(offsetPath(straight, -2), [
    { x: 0, y: 2, z: 3 },
    { x: 100, y: 2, z: 3 },
  ]);
});

test("offsetPath mitres corners so the copy stays parallel to every piece", () => {
  const shifted = offsetPath(corner, 2);
  assert.ok(near(shifted[0], { x: 0, y: -2, z: 0 }));
  assert.ok(near(shifted[1], { x: 102, y: -2, z: 0 }));
  assert.ok(near(shifted[2], { x: 102, y: 50, z: 0 }));
});

test("offsetPath ignores repeated points", () => {
  const repeated = [corner[0], corner[1], { ...corner[1] }, corner[2]];
  const shifted = offsetPath(repeated, 2);
  assert.ok(near(shifted[1], { x: 102, y: -2, z: 0 }));
  assert.ok(near(shifted[2], { x: 102, y: -2, z: 0 }));
});

test("the two Line 1 tracks are parallel to the centreline and keep their segments joined", () => {
  for (const side of [2, -2]) {
    const track = offsetLineGeometry(geometry, side);
    assert.equal(track.segments.length, geometry.segments.length);
    track.segments.forEach((segment, i) => {
      const centre = geometry.segments[i];
      assert.equal(segment.stop_a_id, centre.stop_a_id);
      assert.equal(segment.stop_b_id, centre.stop_b_id);
      assert.equal(segment.path.length, centre.path.length);
      segment.path.slice(1).forEach((b, j) => {
        const a = segment.path[j];
        const ca = centre.path[j];
        const cb = centre.path[j + 1];
        const length = Math.hypot(cb.x - ca.x, cb.y - ca.y);
        const signedGap = (p: Vector3D) =>
          ((p.x - ca.x) * (cb.y - ca.y) - (p.y - ca.y) * (cb.x - ca.x)) /
          length;
        const where = `${centre.stop_a_id} -> ${centre.stop_b_id} piece ${j}`;
        assert.ok(Math.abs(signedGap(a) - side) < 1e-6, where);
        assert.ok(Math.abs(signedGap(b) - side) < 1e-6, where);
      });
      const next = track.segments[i + 1];
      if (next) assert.ok(near(segment.path.at(-1)!, next.path[0]));
    });
  }
});

function distanceToPiece(p: Vector3D, a: Vector3D, b: Vector3D) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  const t = lengthSquared
    ? Math.min(
        1,
        Math.max(
          0,
          ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) /
            lengthSquared,
        ),
      )
    : 0;
  return Math.hypot(
    p.x - (a.x + dx * t),
    p.y - (a.y + dy * t),
    p.z - (a.z + dz * t),
  );
}
