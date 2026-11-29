// A railway's vertical profile fitted to what's known about it: heights
// sampled every `spacing` metres that come as close as they can to their
// targets, weighted, while bending as little as they can (a straight grade
// costs nothing, a vertical curve a little), never above an upper bound or
// below a lower one, never steeper than maxGrade, and never curving
// (vertically) tighter than minRadius.
//
// It's a quadratic program: minimise
//   Σ w_i (z_i − t_i)²  +  stiffness Σ (z_{i−1} − 2 z_i + z_{i+1})²
//   + Σ flat_i (z_{i+1} − z_i)²
// subject to lower_i ≤ z_i ≤ upper_i, |z_{i+1} − z_i| ≤ maxGrade × spacing
// and |z_{i−1} − 2 z_i + z_{i+1}| ≤ spacing² / minRadius,
// solved by ADMM as OSQP does (Stellato et al. 2020): every matrix in it is
// banded, so each iteration is a banded Cholesky solve.

export interface ProfileProblem {
  spacing: number;
  // Per sample: the height aimed at (NaN for none) and its weight, 1/σ².
  target: ArrayLike<number>;
  weight: ArrayLike<number>;
  // Per sample: bounds (±Infinity for none).
  upper?: ArrayLike<number>;
  lower?: ArrayLike<number>;
  // Per sample i: weight on the rise from i to i + 1, to hold platforms level.
  flat?: ArrayLike<number>;
  stiffness: number;
  // Rise over run between neighbouring samples.
  maxGrade: number;
  // Metres: the tightest vertical curve (Infinity for no limit).
  minRadius?: number;
}

export interface ProfileSolution {
  z: Float64Array;
  iterations: number;
  // Whether the constraints were met (to TOLERANCE) within MAX_ITERATIONS.
  converged: boolean;
  // Samples at a bound, steps at the grade limit, and samples at the
  // tightest curve.
  bound: number;
  graded: number;
  curved: number;
}

// A symmetric positive definite matrix with `width` diagonals either side,
// band[k][i] = A[i][i + k], and its right-hand side.
export class BandedSystem {
  readonly n: number;
  readonly width: number;
  readonly band: Float64Array[];
  readonly rhs: Float64Array;
  constructor(n: number, width: number) {
    this.n = n;
    this.width = width;
    this.band = Array.from({ length: width + 1 }, () => new Float64Array(n));
    this.rhs = new Float64Array(n);
  }

  // Adds weight × (Σ coeffs_k z_{indices_k} − target)² to the objective.
  addTerm(indices: number[], coeffs: number[], target: number, weight: number) {
    for (let a = 0; a < indices.length; a++) {
      const i = indices[a];
      this.rhs[i] += weight * coeffs[a] * target;
      for (let b = 0; b < indices.length; b++) {
        const j = indices[b];
        if (j < i) continue;
        if (j - i > this.width) throw new Error(`term spans ${j - i} > ${this.width} diagonals`);
        this.band[j - i][i] += weight * coeffs[a] * coeffs[b];
      }
    }
  }

  // The objective's minimum: band × z = rhs.
  solve(): Float64Array {
    return solveFactored(factor(this.band), this.rhs);
  }
}

// The Cholesky factor L of a banded matrix, in the same layout:
// l[k][j] = L[j + k][j].
export function factor(band: Float64Array[]): Float64Array[] {
  const width = band.length - 1;
  const n = band[0].length;
  const l = Array.from({ length: width + 1 }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    for (let j = Math.max(0, i - width); j <= i; j++) {
      let sum = band[i - j][j];
      for (let k = Math.max(0, i - width); k < j; k++) sum -= l[i - k][k] * l[j - k][k];
      if (i === j) {
        if (!(sum > 0)) throw new Error(`not positive definite at ${i}`);
        l[0][i] = Math.sqrt(sum);
      } else {
        l[i - j][j] = sum / l[0][j];
      }
    }
  }
  return l;
}

export function solveFactored(l: Float64Array[], rhs: ArrayLike<number>): Float64Array {
  const width = l.length - 1;
  const n = l[0].length;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = rhs[i];
    for (let k = Math.max(0, i - width); k < i; k++) sum -= l[i - k][k] * y[k];
    y[i] = sum / l[0][i];
  }
  const z = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    for (let k = i + 1; k <= Math.min(n - 1, i + width); k++) sum -= l[k - i][i] * z[k];
    z[i] = sum / l[0][i];
  }
  return z;
}

// Converged when both residuals are within ABSOLUTE + RELATIVE × their scale
// (metres, for the constraints: 0.1 mm on a 100 m profile); TOLERANCE is
// how close to a limit counts as at it, in the counts returned.
const ABSOLUTE = 1e-5;
const RELATIVE = 1e-6;
const TOLERANCE = 1e-3;
const MAX_ITERATIONS = 20_000;
// OSQP's defaults: relaxation, and the proximal term.
const ALPHA = 1.6;
const SIGMA = 1e-6;

export function solveProfile(problem: ProfileProblem): ProfileSolution {
  const n = problem.target.length;
  const { spacing, stiffness, maxGrade } = problem;
  if (n === 0)
    return { z: new Float64Array(0), iterations: 0, converged: true, bound: 0, graded: 0, curved: 0 };
  const upper = problem.upper ?? new Float64Array(n).fill(Infinity);
  const lower = problem.lower ?? new Float64Array(n).fill(-Infinity);
  const limit = maxGrade * spacing;
  const bend = problem.minRadius ? spacing ** 2 / problem.minRadius : Infinity;

  // The objective, ½ xᵀ P x − bᵀ x: P and b are the normal equations of the
  // weighted terms.
  const objective = new BandedSystem(n, 2);
  let anchored = false;
  for (let i = 0; i < n; i++) {
    const w = problem.weight[i];
    const t = problem.target[i];
    if (w > 0 && Number.isFinite(t)) {
      objective.addTerm([i], [1], t, w);
      anchored = true;
    }
  }
  if (!anchored) throw new Error("a profile needs at least one target");
  for (let i = 1; i < n - 1; i++) objective.addTerm([i - 1, i, i + 1], [1, -2, 1], 0, stiffness);
  for (let i = 0; i < n - 1; i++) {
    const f = problem.flat?.[i] ?? 0;
    if (f > 0) objective.addTerm([i, i + 1], [-1, 1], 0, f);
  }
  const P = objective.band;
  const b = objective.rhs;

  // The constraints, l ≤ A x ≤ u: A's first n rows are the samples, its
  // next n − 1 the rises between them, its last n − 2 the bends (second
  // differences) at each sample but the ends.
  const g0 = n;
  const c0 = 2 * n - 1;
  const m = Math.max(c0, 3 * n - 3);
  const lo = new Float64Array(m);
  const hi = new Float64Array(m);
  for (let i = 0; i < n; i++) [lo[i], hi[i]] = [lower[i], upper[i]];
  for (let i = 0; i < n - 1; i++) [lo[g0 + i], hi[g0 + i]] = [-limit, limit];
  for (let i = 0; i < n - 2; i++) [lo[c0 + i], hi[c0 + i]] = [-bend, bend];
  const times = (x: ArrayLike<number>, out = new Float64Array(m)) => {
    for (let i = 0; i < n; i++) out[i] = x[i];
    for (let i = 0; i < n - 1; i++) out[g0 + i] = x[i + 1] - x[i];
    for (let i = 0; i < n - 2; i++) out[c0 + i] = x[i] - 2 * x[i + 1] + x[i + 2];
    return out;
  };
  const transposeTimes = (v: ArrayLike<number>, out = new Float64Array(n)) => {
    for (let i = 0; i < n; i++) out[i] = v[i];
    for (let i = 0; i < n - 1; i++) {
      out[i] -= v[g0 + i];
      out[i + 1] += v[g0 + i];
    }
    for (let i = 0; i < n - 2; i++) {
      out[i] += v[c0 + i];
      out[i + 1] -= 2 * v[c0 + i];
      out[i + 2] += v[c0 + i];
    }
    return out;
  };
  // P + σI + ρAᵀA, factored: AᵀA is I, plus the rises' and the bends'
  // normal equations.
  const factorFor = (rho: number) => {
    const band = P.map((d) => Float64Array.from(d));
    for (let i = 0; i < n; i++) band[0][i] += SIGMA + rho;
    for (let i = 0; i < n - 1; i++) {
      band[0][i] += rho;
      band[0][i + 1] += rho;
      band[1][i] -= rho;
    }
    for (let i = 0; i < n - 2; i++) {
      band[0][i] += rho;
      band[0][i + 1] += 4 * rho;
      band[0][i + 2] += rho;
      band[1][i] -= 2 * rho;
      band[1][i + 1] -= 2 * rho;
      band[2][i] += rho;
    }
    return factor(band);
  };

  // Start from the unconstrained optimum.
  let x = objective.solve();
  const z = new Float64Array(m);
  times(x, z);
  for (let k = 0; k < m; k++) z[k] = Math.min(hi[k], Math.max(lo[k], z[k]));
  const y = new Float64Array(m);
  // ρ starts at the scale of the objective's diagonal, and adapts.
  let mean = 0;
  for (let i = 0; i < n; i++) mean += P[0][i] / n;
  let rho = Math.max(1e-6, 0.1 * mean);
  let l = factorFor(rho);
  const rhs = new Float64Array(n);
  const ax = new Float64Array(m);
  const aty = new Float64Array(n);
  let iterations = 0;
  let converged = false;
  for (; iterations < MAX_ITERATIONS; iterations++) {
    // x̃ = (P + σI + ρAᵀA)⁻¹ (σx + b + Aᵀ(ρz − y))
    const v = new Float64Array(m);
    for (let k = 0; k < m; k++) v[k] = rho * z[k] - y[k];
    transposeTimes(v, rhs);
    for (let i = 0; i < n; i++) rhs[i] += SIGMA * x[i] + b[i];
    const xt = solveFactored(l, rhs);
    const zt = times(xt);
    for (let i = 0; i < n; i++) x[i] = ALPHA * xt[i] + (1 - ALPHA) * x[i];
    let primal = 0;
    for (let k = 0; k < m; k++) {
      const relaxed = ALPHA * zt[k] + (1 - ALPHA) * z[k];
      const next = Math.min(hi[k], Math.max(lo[k], relaxed + y[k] / rho));
      y[k] += rho * (relaxed - next);
      z[k] = next;
    }
    if (iterations % 10 !== 9) continue;
    // Residuals, scaled as OSQP scales them (§3.4): the constraints' (A x
    // against z), and the optimality conditions' (P x − b + Aᵀy).
    times(x, ax);
    let primalScale = 0;
    for (let k = 0; k < m; k++) {
      primal = Math.max(primal, Math.abs(ax[k] - z[k]));
      if (Number.isFinite(z[k])) primalScale = Math.max(primalScale, Math.abs(ax[k]), Math.abs(z[k]));
    }
    transposeTimes(y, aty);
    let dual = 0;
    let dualScale = 0;
    for (let i = 0; i < n; i++) {
      let px = P[0][i] * x[i];
      if (i > 0) px += P[1][i - 1] * x[i - 1];
      if (i < n - 1) px += P[1][i] * x[i + 1];
      if (i > 1) px += P[2][i - 2] * x[i - 2];
      if (i < n - 2) px += P[2][i] * x[i + 2];
      dual = Math.max(dual, Math.abs(px - b[i] + aty[i]));
      dualScale = Math.max(dualScale, Math.abs(px), Math.abs(b[i]), Math.abs(aty[i]));
    }
    const primalTolerance = ABSOLUTE + RELATIVE * primalScale;
    const dualTolerance = ABSOLUTE + RELATIVE * dualScale;
    if (primal <= primalTolerance && dual <= dualTolerance) {
      converged = true;
      iterations++;
      break;
    }
    // Rebalance ρ between the two residuals now and then (OSQP §5.2).
    if (iterations % 50 === 49) {
      const ratio = Math.sqrt(
        (primal / Math.max(primalScale, 1e-12)) / Math.max(dual / Math.max(dualScale, 1e-12), 1e-30),
      );
      if (ratio > 5 || ratio < 0.2) {
        rho = Math.min(1e8, Math.max(1e-6, rho * ratio));
        l = factorFor(rho);
      }
    }
  }
  // ADMM meets the constraints to within its tolerance; the bounds are then
  // met exactly.
  for (let i = 0; i < n; i++) x[i] = Math.min(upper[i], Math.max(lower[i], x[i]));
  let bound = 0;
  let graded = 0;
  let curved = 0;
  for (let i = 0; i < n; i++) if (x[i] >= upper[i] - TOLERANCE || x[i] <= lower[i] + TOLERANCE) bound++;
  for (let i = 0; i < n - 1; i++) if (Math.abs(x[i + 1] - x[i]) >= limit - TOLERANCE) graded++;
  for (let i = 0; i < n - 2; i++)
    if (Math.abs(x[i] - 2 * x[i + 1] + x[i + 2]) >= bend - TOLERANCE / 10) curved++;
  return { z: x, iterations, converged, bound, graded, curved };
}
