import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PROFILE,
  densifyPath,
  distancesAlong,
  railProfile,
  steepestGrade,
} from "./elevation.ts";

const spacing = DEFAULT_PROFILE.spacing;
// A profile `km` long at 10 m spacing, from a function of distance in metres.
const profile = (km: number, at: (s: number) => number) =>
  Array.from({ length: km * 100 + 1 }, (_, i) => at(i * spacing));
const near = (a: number, b: number, within: number) =>
  assert.ok(Math.abs(a - b) <= within, `${a} is not within ${within} of ${b}`);

test("bridges a valley narrower than the bridge width", () => {
  // 90 m ground, a 12 m deep river valley 200 m across at 1 km (Gerrard
  // over the Don).
  const ground = profile(2, (s) => (Math.abs(s - 1000) < 100 ? 78 : 90));
  const rail = railProfile(ground);
  near(rail[100], 90, 0.01);
  assert.ok(Math.min(...rail) > 89.9);
});

test("follows a valley wider than the bridge width down and up", () => {
  const ground = profile(3, (s) => (Math.abs(s - 1500) < 400 ? 78 : 90));
  const rail = railProfile(ground);
  near(rail[150], 78, 0.01);
  near(rail[0], 90, 0.01);
});

test("never runs below the ground, over crests and bumps", () => {
  // A sharp hill, and a narrow bump (a terrain cell catching an embankment).
  const ground = profile(3, (s) =>
    Math.abs(s - 700) < 20 ? 85 : 80 + Math.max(0, 20 - Math.abs(s - 2000) / 25),
  );
  const rail = railProfile(ground);
  rail.forEach((h, i) => assert.ok(h >= ground[i] - 1e-9, `${h} under ${ground[i]} at ${i * 10} m`));
  near(rail[200], 100, 1e-9);
  near(rail[30], 80, 0.01);
});

test("eases a step into a gentle grade", () => {
  // A 6 m step, as a 20 m terrain cell might show at a retaining wall.
  const ground = profile(2, (s) => (s < 1000 ? 80 : 86));
  assert.ok(steepestGrade(ground, spacing, 50) > 0.1);
  const rail = railProfile(ground);
  assert.ok(steepestGrade(rail, spacing, 50) < 0.07);
  near(rail[0], 80, 0.01);
  near(rail.at(-1)!, 86, 0.01);
});

test("leaves level and evenly sloping ground as it is", () => {
  const slope = profile(2, (s) => 80 + s * 0.03);
  railProfile(slope).forEach((h, i) => {
    // Only the smoothing eases the last few samples into the ends.
    if (i > 10 && i < slope.length - 10) near(h, slope[i], 1e-6);
  });
});

test("a terminus on a slope stays at its ground's height", () => {
  for (const grade of [0.03, -0.03]) {
    const slope = profile(2, (s) => 100 + s * grade);
    const rail = railProfile(slope);
    near(rail[0], slope[0], 0.2);
    near(rail.at(-1)!, slope.at(-1)!, 0.2);
  }
});

test("densifies a path, keeping its own points", () => {
  const path = [
    { x: 0, y: 0, z: 0 },
    { x: 45, y: 0, z: 9 },
    { x: 45, y: 5, z: 9 },
  ];
  const dense = densifyPath(path, 10);
  assert.deepEqual(dense[0], path[0]);
  assert.deepEqual(dense.at(-1), path[2]);
  assert.ok(dense.includes(path[1]));
  assert.equal(dense.length, 1 + 5 + 1);
  const along = distancesAlong(dense);
  for (let i = 1; i < along.length; i++) assert.ok(along[i] - along[i - 1] <= 10);
  near(along.at(-1)!, 50, 1e-9);
});
