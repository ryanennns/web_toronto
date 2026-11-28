import { test } from "node:test";
import assert from "node:assert/strict";
import { loadState } from "../server/state.ts";
import {
  articulate,
  createLineTrack,
  createTrack,
  offsetLineGeometry,
  smoothLineGeometry,
  type CarPose,
} from "../common/geometry.ts";
import type { Vector3D } from "../common/types.ts";
import { carAnchor } from "./rocket-layout.ts";
import {
  STREETCAR_BOGIES,
  STREETCAR_CARS,
  STREETCAR_JOINTS,
  STREETCAR_SECTIONS,
} from "./streetcar-layout.ts";

const near = (a: number, b: number, tolerance = 1e-9) =>
  Math.abs(a - b) < tolerance;
const yaw = (pose: CarPose) => Math.atan2(pose.heading.y, pose.heading.x);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const degrees = (radians: number) => (radians * 180) / Math.PI;

// Where a point at train-space x lies, given its section's pose.
const onSection = (pose: CarPose, car: number, x: number) => {
  const along = x - carAnchor(STREETCAR_CARS[car]);
  return {
    x: pose.point.x + pose.heading.x * along,
    y: pose.point.y + pose.heading.y * along,
  };
};

test("five streetcar sections, 30.2 m end to end, matching build.py", () => {
  const lengths = STREETCAR_SECTIONS.map(([a, b]) => b - a);
  [7.05, 4.5, 4.5, 4.5, 7.05].forEach((length, i) =>
    assert.ok(near(lengths[i], length), `section ${i} is ${lengths[i]} m`),
  );
  STREETCAR_SECTIONS.slice(1).forEach(([a], i) =>
    assert.ok(near(a - STREETCAR_SECTIONS[i][1], 0.65), `bellows ${i}`),
  );
  assert.ok(near(STREETCAR_SECTIONS[4][1] - STREETCAR_SECTIONS[0][0], 30.2));
});

test("each joint is mid-bellows and both its sections ride it", () => {
  STREETCAR_JOINTS.forEach((joint, i) => {
    const between =
      (STREETCAR_SECTIONS[i][1] + STREETCAR_SECTIONS[i + 1][0]) / 2;
    assert.ok(near(joint, between), `joint ${i}`);
    assert.equal(STREETCAR_CARS[i].trucks[1], joint);
    assert.equal(STREETCAR_CARS[i + 1].trucks[0], joint);
  });
});

test("the cabs ride their bogies, and the centre section hangs over its own", () => {
  const [a, c, e] = STREETCAR_BOGIES;
  assert.ok(a > STREETCAR_SECTIONS[0][0] && a < STREETCAR_SECTIONS[0][1]);
  assert.ok(e > STREETCAR_SECTIONS[4][0] && e < STREETCAR_SECTIONS[4][1]);
  assert.equal(STREETCAR_CARS[0].trucks[0], a);
  assert.equal(STREETCAR_CARS[4].trucks[1], e);
  assert.ok(near(carAnchor(STREETCAR_CARS[2]), c));
});

test("round a 15 m street corner the bogies and joints stay on the rail", () => {
  const radius = 15;
  const arc: Vector3D[] = [];
  for (let i = 0; i <= 4000; i++) {
    const angle = (i / 4000) * Math.PI;
    arc.push({
      x: radius * Math.cos(angle),
      y: radius * Math.sin(angle),
      z: 0,
    });
  }
  const track = createTrack(arc);
  const poses = articulate(track, track.length / 2, 1, STREETCAR_CARS);
  const offRail = (p: { x: number; y: number }) =>
    Math.abs(Math.hypot(p.x, p.y) - radius);
  poses.forEach((pose, car) => {
    for (const truck of STREETCAR_CARS[car].trucks) {
      assert.ok(offRail(onSection(pose, car, truck)) < 0.01, `section ${car}`);
    }
  });
  STREETCAR_JOINTS.forEach((joint, i) => {
    const behind = onSection(poses[i], i, joint);
    const ahead = onSection(poses[i + 1], i + 1, joint);
    const gap = Math.hypot(behind.x - ahead.x, behind.y - ahead.y);
    assert.ok(gap < 0.05, `joint ${i + 1} pulls ${gap} m apart`);
  });
});

test("streetcar sections stay joined along every streetcar route, both tracks", () => {
  const state = loadState();
  const streetcars = state.transitLines.filter((l) => l.mode === "streetcar");
  assert.ok(streetcars.length > 0);
  for (const line of streetcars) {
    const centreline = state.transitLineGeometries.find(
      (g) => g.line_id === line.id,
    )!;
    const smooth = smoothLineGeometry(centreline);
    let worstGap = 0;
    let worstBend = 0;
    for (const side of [2.25, -2.25]) {
      const { track } = createLineTrack(offsetLineGeometry(smooth, side));
      for (let centre = 0; centre <= track.length; centre += 2) {
        const poses = articulate(track, centre, 1, STREETCAR_CARS);
        STREETCAR_JOINTS.forEach((joint, i) => {
          const behind = onSection(poses[i], i, joint);
          const ahead = onSection(poses[i + 1], i + 1, joint);
          worstGap = Math.max(
            worstGap,
            Math.hypot(behind.x - ahead.x, behind.y - ahead.y),
          );
          worstBend = Math.max(
            worstBend,
            Math.abs(wrap(yaw(poses[i + 1]) - yaw(poses[i]))),
          );
        });
      }
    }
    console.log(
      `${line.id}: worst streetcar joint gap ${worstGap.toFixed(4)} m, sharpest joint bend ${degrees(worstBend).toFixed(1)}°`,
    );
    assert.ok(worstGap < 0.05, `${line.id} joints pull ${worstGap} m apart`);
  }
});
