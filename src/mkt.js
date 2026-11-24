import { GAS_CONSTANT, GAUSS } from './vvm.js';

// Mean kinetic temperature on the Arrhenius kernel exp(-deltaH / (R T)).
// The activation energy is a disclosed planning value, not a fitted
// product parameter. deltaH / R is about 10000 K here, matching the
// conventional 10000 K used in pharmaceutical MKT tables.
export const MKT_DELTA_H = 83144.72;
export const MKT_SLOPE = MKT_DELTA_H / GAS_CONSTANT;

const kernel = c => Math.exp(-MKT_SLOPE / (c + 273.15));

// Weighted integral of the Arrhenius kernel over one linear segment, using
// the same panel-bounded Gauss-Legendre quadrature as the VVM integral.
export function mktKernelIntegral(fromC, toC, hours) {
  if (!Number.isFinite(hours) || hours < 0) throw new RangeError('Expected nonnegative hours');
  if (![fromC, toC].every(c => Number.isFinite(c) && c > -273.15)) {
    throw new RangeError('Invalid endpoint temperature');
  }
  if (fromC === toC) return kernel(fromC) * hours;
  const panels = Math.min(64, Math.ceil(Math.abs(toC - fromC) / 40));
  const width = (toC - fromC) / panels;
  let sum = 0;
  for (let i = 0; i < panels; i++) {
    const mean = fromC + width * (i + 0.5);
    const half = width / 2;
    sum += GAUSS.reduce((acc, [x, w]) =>
      acc + w * (kernel(mean - half * x) + kernel(mean + half * x)), 0);
  }
  return hours / (2 * panels) * sum;
}

function checkedTrace(segments) {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new RangeError('Expected a nonempty temperature trace');
  }
  for (const s of segments) {
    if (!s || ![s.h0, s.h1, s.t0, s.t1].every(Number.isFinite) || s.h1 <= s.h0 ||
        s.t0 <= -273.15 || s.t1 <= -273.15) {
      throw new RangeError('Malformed trace segment');
    }
  }
  return segments;
}

export function traceHours(segments) {
  return checkedTrace(segments).reduce((hours, s) => hours + s.h1 - s.h0, 0);
}

// Exact MKT in Celsius: -slope / ln( mean of exp(-slope / T(t)) ), where the
// mean is weighted by segment duration and T is kelvin.
export function meanKineticTemp(segments) {
  const hours = traceHours(segments);
  const mean = segments.reduce((acc, s) =>
    acc + mktKernelIntegral(s.t0, s.t1, s.h1 - s.h0), 0) / hours;
  return MKT_SLOPE / -Math.log(mean) - 273.15;
}

// Duration-weighted arithmetic mean of the same trace, for the Jensen gap.
export function arithmeticMeanTemp(segments) {
  const hours = traceHours(segments);
  return segments.reduce((acc, s) =>
    acc + (s.t0 + s.t1) / 2 * (s.h1 - s.h0), 0) / hours;
}
