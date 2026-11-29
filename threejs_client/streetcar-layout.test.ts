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
    // Along the section, tipped to its pitch.
    x: pose.point.x + pose.heading.x * along * Math.cos(pose.pitch),
    y: pose.point.y + pose.heading.y * along * Math.cos(pose.pitch),
    z: pose.point.z + along * Math.sin(pose.pitch),
  };
};

// build.py's plan: x = (pixel - 460) * 0.0367, modules B, E, C, D and A.
const x = (pixel: number) => (pixel - 460) * 0.0367;
const MODULE_PIXELS = [
  [43, 234],
  [258, 378],
  [400, 520],
  [542, 661],
  [685, 878],
];

test("five streetcar modules in train order, matching build.py's plan", () => {
  assert.deepEqual(
    STREETCAR_CARS.map((car) => car.name),
    ["Module B", "Module E", "Module C", "Module D", "Module A"],
  );
  MODULE_PIXELS.forEach(([a, b], i) => {
    assert.ok(near(STREETCAR_SECTIONS[i][0], x(a), 1e-4), `module ${i}`);
    assert.ok(near(STREETCAR_SECTIONS[i][1], x(b), 1e-4), `module ${i}`);
  });
  [190, 464, 738].forEach((pixel, i) =>
    assert.ok(near(STREETCAR_BOGIES[i], x(pixel), 1e-4), `bogie ${i}`),
  );
  const length = STREETCAR_SECTIONS[4][1] - STREETCAR_SECTIONS[0][0];
  assert.ok(near(length, 30.645, 0.001), `${length} m long`);
});

test("each joint is mid-gangway and both its modules ride it", () => {
  STREETCAR_JOINTS.forEach((joint, i) => {
    const between =
      (STREETCAR_SECTIONS[i][1] + STREETCAR_SECTIONS[i + 1][0]) / 2;
    assert.ok(near(joint, between, 1e-4), `joint ${i}`);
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
  // C is posed from its joints; its bogie is 15 cm from their midpoint.
  assert.ok(near(carAnchor(STREETCAR_CARS[2]), c, 0.15));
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
    const gap = Math.hypot(behind.x - ahead.x, behind.y - ahead.y, behind.z - ahead.z);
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
      `${line.id}: worst streetcar joint gap ${worstGap.toFixed(4)} m, sharpest joint bend ${degrees(worstBend).toFixed(1)}°`,
    );
    // Terminal loops are the tightest curves: posing each section from two
    // points along the track opens a joint 5.6 cm round Bingham Loop (303),
    // 12 cm round Dundas West (304, 305) and 14 cm in the Union Station loop
    // (310), still inside the 0.65 m bellows. This catches broken track,
    // which pulls joints metres apart.
    assert.ok(worstGap < 0.2, `${line.id} joints pull ${worstGap} m apart`);
  }
});
