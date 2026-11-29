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
  FLEXITY_BOGIES,
  FLEXITY_CARS,
  FLEXITY_JOINTS,
} from "./flexity-layout.ts";

const near = (a: number, b: number, tolerance = 1e-9) =>
  Math.abs(a - b) < tolerance;
const yaw = (pose: CarPose) => Math.atan2(pose.heading.y, pose.heading.x);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const degrees = (radians: number) => (radians * 180) / Math.PI;

// Each section's body in ttc_flexity_freedom.blend, from its build script.
const SECTIONS = [
  [-15.621, -9.0805],
  [-8.28675, -2.667],
  [-1.87325, 1.80975],
  [2.57175, 8.1915],
  [9.017, 15.621],
] as const;

// Where a point at train-space x lies, given its section's pose.
const onSection = (pose: CarPose, car: number, x: number) => {
  const along = x - carAnchor(FLEXITY_CARS[car]);
  return {
    // Along the section, tipped to its pitch.
    x: pose.point.x + pose.heading.x * along * Math.cos(pose.pitch),
    y: pose.point.y + pose.heading.y * along * Math.cos(pose.pitch),
    z: pose.point.z + along * Math.sin(pose.pitch),
  };
};

test("five Flexity sections, in train order", () => {
  assert.deepEqual(
    FLEXITY_CARS.map((car) => car.name),
    ["Section A", "Section B", "Section C", "Section D", "Section E"],
  );
  for (let i = 1; i < FLEXITY_CARS.length; i++) {
    assert.ok(carAnchor(FLEXITY_CARS[i]) > carAnchor(FLEXITY_CARS[i - 1]));
  }
  assert.ok(near(SECTIONS[4][1] - SECTIONS[0][0], 31.242));
});

test("each Flexity joint is midway between its sections, and both sections ride it", () => {
  FLEXITY_JOINTS.forEach((joint, i) => {
    assert.ok(near(joint, (SECTIONS[i][1] + SECTIONS[i + 1][0]) / 2), `${i}`);
    assert.equal(FLEXITY_CARS[i].trucks[1], joint);
    assert.equal(FLEXITY_CARS[i + 1].trucks[0], joint);
  });
});

test("the cab sections ride their bogies, and the centre section hangs over its own", () => {
  const [a, c, e] = FLEXITY_BOGIES;
  assert.ok(a > SECTIONS[0][0] && a < SECTIONS[0][1]);
  assert.ok(e > SECTIONS[4][0] && e < SECTIONS[4][1]);
  assert.equal(FLEXITY_CARS[0].trucks[0], a);
  assert.equal(FLEXITY_CARS[4].trucks[1], e);
  // C is posed from its joints; its bogie is within 8 mm of that midpoint.
  assert.ok(near(carAnchor(FLEXITY_CARS[2]), c, 0.008));
});

test("round a 25 m curve the bogies and joints stay on the rail", () => {
  const radius = 25;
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
  const poses = articulate(track, track.length / 2, 1, FLEXITY_CARS);
  const offRail = (p: { x: number; y: number }) =>
    Math.abs(Math.hypot(p.x, p.y) - radius);

  poses.forEach((pose, car) => {
    for (const truck of FLEXITY_CARS[car].trucks) {
      assert.ok(offRail(onSection(pose, car, truck)) < 0.01, `section ${car}`);
    }
  });
  // articulate() puts each section's points on the track by distance along
  // it, so a section's chord is a little shorter than its points' spacing,
  // which opens its joints by a centimetre or so on a curve this tight.
  FLEXITY_JOINTS.forEach((joint, i) => {
    const behind = onSection(poses[i], i, joint);
    const ahead = onSection(poses[i + 1], i + 1, joint);
    const gap = Math.hypot(behind.x - ahead.x, behind.y - ahead.y, behind.z - ahead.z);
    assert.ok(gap < 0.02, `joint ${i + 1} pulls ${gap} m apart`);
  });
  // The centre bogie isn't one of C's two points, so it sits a little inside.
  assert.ok(offRail(onSection(poses[2], 2, FLEXITY_BOGIES[1])) < 0.11);
});

test("Flexity sections stay joined and within the model's 22° joint limit along the whole of Line 5, both tracks", () => {
  const state = loadState();
  const centreline = state.transitLineGeometries.find(
    (g) => g.line_id === "ttc-line-5",
  )!;
  const smooth = smoothLineGeometry(centreline);
  let worstGap = 0;
  let worstBend = 0;
  for (const side of [2.25, -2.25]) {
    const { track } = createLineTrack(offsetLineGeometry(smooth, side));
    for (let centre = 0; centre <= track.length; centre += 1) {
      const poses = articulate(track, centre, 1, FLEXITY_CARS);
      FLEXITY_JOINTS.forEach((joint, i) => {
        const behind = onSection(poses[i], i, joint);
        const ahead = onSection(poses[i + 1], i + 1, joint);
        worstGap = Math.max(
          worstGap,
          Math.hypot(behind.x - ahead.x, behind.y - ahead.y, behind.z - ahead.z),
        );
        worstBend = Math.max(
          worstBend,
          Math.abs(wrap(yaw(poses[i + 1]) - yaw(poses[i]))),
        );
      });
    }
  }
  console.log(
    `Line 5: worst Flexity joint gap ${worstGap.toFixed(4)} m, sharpest joint bend ${degrees(worstBend).toFixed(1)}°`,
  );
  assert.ok(worstGap < 0.001, `joints pull ${worstGap} m apart`);
  assert.ok(
    worstBend < (22 * Math.PI) / 180,
    `a joint bends ${degrees(worstBend)}°`,
  );
});
