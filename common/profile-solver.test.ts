import { test } from "node:test";
import assert from "node:assert/strict";
import { BandedSystem, solveProfile, type ProfileProblem } from "./profile-solver.ts";

const near = (a: number, b: number, within: number, what = "") =>
  assert.ok(Math.abs(a - b) <= within, `${what}${a} is not within ${within} of ${b}`);

// n samples 10 m apart with targets at the given samples.
function problem(n: number, targets: Record<number, number>, extra: Partial<ProfileProblem> = {}): ProfileProblem {
  const target = new Float64Array(n).fill(NaN);
  const weight = new Float64Array(n);
  for (const [i, z] of Object.entries(targets)) {
    target[Number(i)] = z;
    weight[Number(i)] = 1;
  }
  return { spacing: 10, target, weight, stiffness: 2000, maxGrade: 0.035, ...extra };
}

test("a banded system solves like a dense one", () => {
  const system = new BandedSystem(5, 2);
  system.addTerm([0], [1], 3, 2);
  system.addTerm([0, 1, 2], [1, -2, 1], 0, 1);
  system.addTerm([2, 3, 4], [1, -2, 1], 0, 1);
  system.addTerm([4], [1], 7, 2);
  system.addTerm([1, 2], [-1, 1], 0.5, 1);
  const z = system.solve();
  // A z = rhs, from the band.
  const at = (i: number, j: number) => (Math.abs(i - j) > 2 ? 0 : system.band[Math.abs(i - j)][Math.min(i, j)]);
  for (let i = 0; i < 5; i++) {
    let sum = 0;
    for (let j = 0; j < 5; j++) sum += at(i, j) * z[j];
    near(sum, system.rhs[i], 1e-9);
  }
});

test("runs a straight grade between two targets", () => {
  const { z, converged } = solveProfile(problem(101, { 0: 100, 100: 120 }));
  assert.ok(converged);
  for (let i = 0; i <= 100; i++) near(z[i], 100 + 0.2 * i, 0.01, `sample ${i}: `);
});

test("stays under an upper bound, bending round it", () => {
  // Ground dips to 90 in the middle; the rail must stay 6 m under it.
  const n = 201;
  const upper = Float64Array.from({ length: n }, (_, i) => (Math.abs(i - 100) < 10 ? 84 : Infinity));
  const { z, converged } = solveProfile(problem(n, { 0: 95, 200: 95 }, { upper }));
  assert.ok(converged);
  for (let i = 0; i < n; i++) assert.ok(z[i] <= upper[i] + 1e-9, `sample ${i} at ${z[i]} over ${upper[i]}`);
  // It touches the bound and sags a little under it between, rather than
  // kinking twice.
  assert.ok(z[100] <= 84 && z[100] > 83, `${z[100]}`);
  near(Math.max(...Array.from(z.slice(91, 110))), 84, 0.01);
});

test("never steeper than the grade limit, even where the targets are", () => {
  // 30 m to climb in 300 m: 10%, against a 3.5% limit. The rail splits the
  // difference, as gently as it's allowed.
  const { z, converged } = solveProfile(problem(61, { 0: 100, 1: 100, 30: 130, 31: 130 }));
  assert.ok(converged);
  for (let i = 1; i < 61; i++)
    assert.ok(Math.abs(z[i] - z[i - 1]) <= 0.35 + 1e-3, `step ${i} rises ${(z[i] - z[i - 1]).toFixed(3)} m`);
});

test("lets a bound go where the grade would rather be lower: no dip under flat ground", () => {
  // Flat ground, targets at the ends 8 m under it, a 6 m cover bound all
  // along: the rail runs level, nowhere near the bound or the grade limit.
  const n = 301;
  const upper = new Float64Array(n).fill(94);
  const { z, converged, bound, graded } = solveProfile(problem(n, { 0: 92, 300: 92 }, { upper }));
  assert.ok(converged);
  assert.equal(bound, 0);
  assert.equal(graded, 0);
  for (let i = 0; i < n; i++) near(z[i], 92, 0.01, `sample ${i}: `);
});

test("curves no tighter than minRadius between grades", () => {
  // Level, then a sharp 3% climb: the change of grade is eased over a
  // vertical curve of at least 1500 m radius (a bend of at most 0.0667 m
  // per 10 m sample), not taken in one step.
  const n = 201;
  const targets: Record<number, number> = {};
  for (let i = 0; i <= 100; i++) targets[i] = 100;
  for (let i = 101; i <= 200; i++) targets[i] = 100 + 0.3 * (i - 100);
  const { z, converged, curved } = solveProfile(problem(n, targets, { stiffness: 0.01, minRadius: 1500 }));
  assert.ok(converged);
  assert.ok(curved > 0, "the curve limit should be what shapes it");
  for (let i = 1; i < n - 1; i++)
    assert.ok(Math.abs(z[i - 1] - 2 * z[i] + z[i + 1]) <= 100 / 1500 + 1e-3, `bend at ${i}`);
});

test("holds a platform level", () => {
  // A target either side, a flat weight over the middle.
  const n = 101;
  const flat = Float64Array.from({ length: n }, (_, i) => (i >= 40 && i < 60 ? 1e4 : 0));
  const { z } = solveProfile(problem(n, { 0: 100, 100: 110 }, { flat }));
  for (let i = 41; i < 60; i++) near(z[i], z[40], 0.02, `sample ${i}: `);
});
