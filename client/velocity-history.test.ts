import { test } from "node:test";
import assert from "node:assert/strict";
import type { TransitVehicle } from "../common/types.ts";
import { createVelocityHistory } from "./velocity-history.ts";

const vehicle = (id: string, velocity: number) =>
  ({ id, velocity }) as TransitVehicle;

test("has 90 empty bars before anything is recorded", () => {
  const history = createVelocityHistory(90, 20);
  const bars = history.bars("a");
  assert.equal(bars.length, 90);
  assert.ok(bars.every((bar) => bar.velocity === null));
  assert.equal(bars.at(-1)!.secondsAgo, 0);
  assert.equal(bars[0].secondsAgo, 89);
  assert.equal(history.recordedSeconds("a"), 0);
});

test("each bar is the average velocity over one whole second", () => {
  const history = createVelocityHistory(90, 20);
  for (let tick = 0; tick < 60; tick++) {
    history.record([vehicle("a", tick)]);
  }
  const filled = history.bars("a").filter((bar) => bar.velocity !== null);
  assert.deepEqual(filled, [
    { secondsAgo: 2, velocity: 9.5 },
    { secondsAgo: 1, velocity: 29.5 },
    { secondsAgo: 0, velocity: 49.5 },
  ]);
  assert.equal(history.recordedSeconds("a"), 3);
});

test("the newest bar fills in as its second goes by", () => {
  const history = createVelocityHistory(90, 20);
  for (let tick = 0; tick < 25; tick++) history.record([vehicle("a", 4)]);
  history.record([vehicle("a", 10)]);
  const bars = history.bars("a");
  assert.equal(bars.at(-2)!.velocity, 4);
  assert.equal(bars.at(-1)!.velocity, (5 * 4 + 10) / 6);
});

test("keeps only the last 90 seconds", () => {
  const history = createVelocityHistory(90, 20);
  for (let second = 0; second < 200; second++) {
    for (let tick = 0; tick < 20; tick++)
      history.record([vehicle("a", second)]);
  }
  const bars = history.bars("a");
  assert.deepEqual(
    bars.map((bar) => bar.velocity),
    Array.from({ length: 90 }, (_, i) => 110 + i),
  );
  assert.equal(history.recordedSeconds("a"), 90);
});

test("tracks every vehicle separately, from when it first appears", () => {
  const history = createVelocityHistory(90, 20);
  for (let tick = 0; tick < 40; tick++) history.record([vehicle("a", 1)]);
  for (let tick = 0; tick < 20; tick++) {
    history.record([vehicle("a", 1), vehicle("b", 7)]);
  }
  assert.deepEqual(
    history
      .bars("b")
      .filter((bar) => bar.velocity !== null)
      .map((bar) => bar.velocity),
    [7],
  );
  assert.equal(history.bars("a").at(-1)!.velocity, 1);
  assert.equal(history.bars("unknown").at(-1)!.velocity, null);
});

test("clear forgets everything", () => {
  const history = createVelocityHistory(90, 20);
  for (let tick = 0; tick < 40; tick++) history.record([vehicle("a", 3)]);
  history.clear();
  assert.ok(history.bars("a").every((bar) => bar.velocity === null));
  assert.equal(history.recordedSeconds("a"), 0);
});
