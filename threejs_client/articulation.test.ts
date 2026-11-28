import { test } from "node:test";
import assert from "node:assert/strict";
import { loadState } from "../server/state.ts";
import {
  articulate,
  createLineTrack,
  createTrack,
  offsetLineGeometry,
  smoothLineGeometry,
  trackPoint,
  vehiclePosition,
  vehicleTrackPosition,
  type CarPose,
} from "../common/geometry.ts";
import type { TransitVehicle, Vector3D } from "../common/types.ts";
import { ROCKET_CARS, ROCKET_JOINTS, carAnchor } from "./rocket-layout.ts";

const near = (a: Vector3D, b: Vector3D, tolerance = 1e-6) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < tolerance;

const yaw = (pose: CarPose) => Math.atan2(pose.heading.y, pose.heading.x);
const degrees = (radians: number) => (radians * 180) / Math.PI;
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

function jointEnds(poses: CarPose[], i: number) {
  const at = (car: number) => {
    const { point, heading } = poses[car];
    const along = ROCKET_JOINTS[i] - carAnchor(ROCKET_CARS[car]);
    return {
      x: point.x + heading.x * along,
      y: point.y + heading.y * along,
      z: point.z,
    };
  };
  return [at(i), at(i + 1)] as const;
}

test("trackPoint interpolates, and carries on straight past both ends", () => {
  const track = createTrack([
    { x: 0, y: 0, z: 0 },
    { x: 100, y: 0, z: 0 },
    { x: 100, y: 0, z: 0 },
    { x: 100, y: 50, z: 0 },
  ]);
  assert.equal(track.length, 150);
  assert.equal(track.points.length, 3);
  assert.ok(near(trackPoint(track, 40), { x: 40, y: 0, z: 0 }));
  assert.ok(near(trackPoint(track, 125), { x: 100, y: 25, z: 0 }));
  assert.ok(near(trackPoint(track, -10), { x: -10, y: 0, z: 0 }));
  assert.ok(near(trackPoint(track, 170), { x: 100, y: 70, z: 0 }));
});

test("on straight track every car lines up behind the next", () => {
  const track = createTrack([
    { x: 0, y: 0, z: 0 },
    { x: 1000, y: 0, z: 0 },
  ]);
  for (const direction of [1, -1] as const) {
    const poses = articulate(track, 500, direction, ROCKET_CARS);
    poses.forEach((pose, car) => {
      assert.deepEqual(pose.heading, { x: direction, y: 0 });
      assert.ok(
        near(pose.point, {
          x: 500 + direction * carAnchor(ROCKET_CARS[car]),
          y: 0,
          z: 0,
        }),
      );
    });
  }
});

test("round a curve the cars ride their trucks and bend at every gangway", () => {
  const radius = 150;
  const arc: Vector3D[] = [];
  for (let i = 0; i <= 2000; i++) {
    const angle = (i / 2000) * Math.PI;
    arc.push({
      x: radius * Math.cos(angle),
      y: radius * Math.sin(angle),
      z: 0,
    });
  }
  const track = createTrack(arc);
  const poses = articulate(track, track.length / 2, 1, ROCKET_CARS);

  poses.forEach((pose, car) => {
    for (const truck of ROCKET_CARS[car].trucks) {
      const along = truck - carAnchor(ROCKET_CARS[car]);
      const p = {
        x: pose.point.x + pose.heading.x * along,
        y: pose.point.y + pose.heading.y * along,
      };
      assert.ok(Math.abs(Math.hypot(p.x, p.y) - radius) < 0.01);
    }
  });

  for (let i = 0; i < ROCKET_JOINTS.length; i++) {
    const pitch = carAnchor(ROCKET_CARS[i + 1]) - carAnchor(ROCKET_CARS[i]);
    const bend = wrap(yaw(poses[i + 1]) - yaw(poses[i]));
    assert.ok(
      Math.abs(bend - pitch / radius) < 1e-3,
      `joint ${i + 1} bends ${degrees(bend).toFixed(2)}°, expected ${degrees(pitch / radius).toFixed(2)}°`,
    );
    const [behind, ahead] = jointEnds(poses, i);
    assert.ok(near(behind, ahead, 0.02), `joint ${i + 1} pulls apart`);
  }
});

const state = loadState();
const line = state.transitLines[0];
const centreline = state.transitLineGeometries[0];

test("a vehicle's track position is the point the debug client draws it at", () => {
  for (const geometry of [centreline, offsetLineGeometry(centreline, 2)]) {
    const lineTrack = createLineTrack(geometry);
    for (const vehicle of line.vehicles) {
      for (const value of [0, 0.37, 1]) {
        const moved = { ...vehicle, value } as TransitVehicle;
        const at = vehicleTrackPosition(geometry, lineTrack, moved)!;
        const expected = vehiclePosition(geometry, moved)!;
        assert.ok(
          near(trackPoint(lineTrack.track, at.distance), expected.point, 1e-6),
        );
        const ahead = trackPoint(lineTrack.track, at.distance + at.direction);
        const heading = {
          x: ahead.x - expected.point.x,
          y: ahead.y - expected.point.y,
        };
        assert.ok(
          heading.x * expected.heading.x + heading.y * expected.heading.y > 0,
          `${vehicle.id} faces backwards`,
        );
      }
    }
  }
});

test("smoothing rounds Line 1's corners without moving the line", () => {
  const smooth = smoothLineGeometry(centreline);
  assert.equal(smooth.segments.length, centreline.segments.length);
  const raw = createTrack(centreline.segments.flatMap((s) => s.path));
  let furthest = 0;
  smooth.segments.forEach((segment, i) => {
    assert.equal(segment.stop_a_id, centreline.segments[i].stop_a_id);
    assert.equal(segment.stop_b_id, centreline.segments[i].stop_b_id);
    const next = smooth.segments[i + 1];
    if (next) assert.ok(near(segment.path.at(-1)!, next.path[0]));
    for (const p of segment.path) {
      let closest = Infinity;
      for (let j = 1; j < raw.points.length; j++) {
        closest = Math.min(
          closest,
          distanceToPiece(p, raw.points[j - 1], raw.points[j]),
        );
      }
      furthest = Math.max(furthest, closest);
    }
  });
  assert.ok(near(smooth.segments[0].path[0], centreline.segments[0].path[0]));
  assert.ok(
    near(
      smooth.segments.at(-1)!.path.at(-1)!,
      centreline.segments.at(-1)!.path.at(-1)!,
    ),
  );
  console.log(
    `Smoothed Line 1 strays at most ${furthest.toFixed(2)} m from the surveyed line`,
  );
  assert.ok(furthest < 5, `smoothing moved the line ${furthest} m`);
});

function distanceToPiece(p: Vector3D, a: Vector3D, b: Vector3D) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2
    ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2))
    : 0;
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}

test("trains stay coupled and within the gangway's bend limit along the whole of Line 1, both tracks", () => {
  let worstGap = 0;
  let worstBend = 0;
  const smooth = smoothLineGeometry(centreline);
  for (const side of [2.25, -2.25]) {
    const { track } = createLineTrack(offsetLineGeometry(smooth, side));
    for (let centre = 0; centre <= track.length; centre += 2) {
      const poses = articulate(track, centre, 1, ROCKET_CARS);
      for (let i = 0; i < ROCKET_JOINTS.length; i++) {
        const [behind, ahead] = jointEnds(poses, i);
        worstGap = Math.max(
          worstGap,
          Math.hypot(behind.x - ahead.x, behind.y - ahead.y),
        );
        worstBend = Math.max(
          worstBend,
          Math.abs(wrap(yaw(poses[i + 1]) - yaw(poses[i]))),
        );
      }
    }
  }
  console.log(
    `Line 1: worst coupling gap ${worstGap.toFixed(3)} m, sharpest gangway bend ${degrees(worstBend).toFixed(1)}°`,
  );
  assert.ok(worstGap < 0.15, `couplings pull ${worstGap} m apart`);
  assert.ok(
    worstBend < (15 * Math.PI) / 180,
    `a gangway bends ${degrees(worstBend)}°`,
  );
});
