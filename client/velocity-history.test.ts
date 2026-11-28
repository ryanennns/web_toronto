import { test } from "node:test";
import assert from "node:assert/strict";
import type { TransitVehicle } from "../common/types.ts";
import { createVelocityHistory } from "./velocity-history.ts";

const vehicle = (id: string, velocity: number) =>
  ({ id, velocity }) as TransitVehicle;

test("has no samples before anything is recorded", () => {
  const history = createVelocityHistory(90, 20);
  assert.deepEqual(history.samples("a"), []);
  assert.equal(history.recordedSeconds("a"), 0);
  assert.equal(history.secondsPerSample, 0.25);
});

test("samples the velocity every 5 ticks, starting with the first", () => {
  const history = createVelocityHistory(90, 20);
  for (let tick = 0; tick < 12; tick++) history.record([vehicle("a", tick)]);
  assert.deepEqual(history.samples("a"), [0, 5, 10]);
  assert.equal(history.recordedSeconds("a"), 0.75);
});

test("keeps only the last 90 seconds, 360 samples", () => {
  const history = createVelocityHistory(90, 20);
  for (let tick = 0; tick < 200 * 20; tick++) {
    history.record([vehicle("a", tick)]);
  }
  const samples = history.samples("a");
  assert.equal(samples.length, 360);
  assert.equal(samples[0], 4000 - 360 * 5);
  assert.equal(samples.at(-1), 3995);
  assert.equal(history.recordedSeconds("a"), 90);
});

test("tracks every vehicle separately, from when it first appears", () => {
  const history = createVelocityHistory(90, 20);
  for (let tick = 0; tick < 40; tick++) history.record([vehicle("a", 1)]);
  for (let tick = 0; tick < 20; tick++) {
    history.record([vehicle("a", 1), vehicle("b", 7)]);
  }
  assert.equal(history.samples("a").length, 12);
  assert.deepEqual(history.samples("b"), [7, 7, 7, 7]);
  assert.deepEqual(history.samples("unknown"), []);
});

test("samples returns a copy", () => {
  const history = createVelocityHistory(90, 20);
  history.record([vehicle("a", 3)]);
  history.samples("a").push(99);
  assert.deepEqual(history.samples("a"), [3]);
});

test("clear forgets everything", () => {
  const history = createVelocityHistory(90, 20);
  for (let tick = 0; tick < 40; tick++) history.record([vehicle("a", 3)]);
  history.clear();
  assert.deepEqual(history.samples("a"), []);
  assert.equal(history.recordedSeconds("a"), 0);
});
