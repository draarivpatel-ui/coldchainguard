export const GAS_CONSTANT = 8.31446261815324;
export const FREEZE_C = -0.5;
export const FREEZE_HOURS = 1;

// WHO PQS E006/IN05.4 Table 1a. The last column is a lower bound, not a fit point.
export const VVM = Object.freeze(Object.fromEntries([
  ['VVM2', 2, 5, 225, null],
  ['VVM7', 7, 25, 45, 2],
  ['VVM14', 14, 25, 90, 3],
  ['VVM30', 30, 25, 193, 4]
].map(([name, days37, secondC, secondDays, minYears5]) => {
  const refK = 310.15;
  const slope = Math.log(secondDays / days37) / (1 / (secondC + 273.15) - 1 / refK);
  const logA = slope / refK - Math.log(days37 * 24);
  return [name, Object.freeze({ days37, secondC, secondDays, minYears5,
    ea: slope * GAS_CONSTANT, slope, logA, aPerHour: Math.exp(logA) })];
})));

export function rate(type, c) {
  if (!Object.hasOwn(VVM, type) || !Number.isFinite(c) || c <= -273.15) {
    throw new RangeError('Expected a known VVM type and a temperature above absolute zero');
  }
  const { logA, slope } = VVM[type];
  return Math.exp(logA - slope / (c + 273.15));
}

export const GAUSS = [
  [0.1834346424956498, 0.3626837833783620],
  [0.5255324099163290, 0.3137066458778873],
  [0.7966664774136267, 0.2223810344533745],
  [0.9602898564975363, 0.1012285362903763]
];

// First-order exposure integral. Constant segments are analytic; ramps use quadrature
// over panels of at most 40 C so the error stays span-bounded on extreme ramps.
export function heatIntegral(type, fromC, toC, hours) {
  if (!Number.isFinite(hours) || hours < 0) throw new RangeError('Expected nonnegative hours');
  if (fromC === toC) return rate(type, fromC) * hours;
  if (![fromC, toC].every(c => Number.isFinite(c) && c > -273.15)) {
    throw new RangeError('Invalid endpoint temperature');
  }
  const panels = Math.min(64, Math.ceil(Math.abs(toC - fromC) / 40));
  const width = (toC - fromC) / panels;
  let sum = 0;
  for (let i = 0; i < panels; i++) {
    const mean = fromC + width * (i + 0.5);
    const half = width / 2;
    sum += GAUSS.reduce((acc, [x, w]) =>
      acc + w * (rate(type, mean - half * x) + rate(type, mean + half * x)), 0);
  }
  return hours / (2 * panels) * sum;
}

export function endpointFraction(type, t0, t1, hours, budget) {
  if (budget <= 0) return 0;
  if (heatIntegral(type, t0, t1, hours) < budget) return null;
  if (t0 === t1) return Math.min(1, budget / (hours * rate(type, t0)));
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 36; i++) {
    const mid = (lo + hi) / 2;
    if (heatIntegral(type, t0, t0 + (t1 - t0) * mid, hours * mid) >= budget) hi = mid;
    else lo = mid;
  }
  return hi;
}

export function excursions(segments, threshold, side) {
  const inRange = c => side === 'below' ? c < threshold : c > threshold;
  const events = [];
  let active = null;
  let prior = null;
  for (const { h0, h1, t0, t1 } of segments) {
    const a = inRange(t0);
    const b = inRange(t1);
    if (a || b) {
      const cross = a === b ? null : h0 + (h1 - h0) * (threshold - t0) / (t1 - t0);
      const start = a ? h0 : cross;
      const end = b ? h1 : cross;
      if (end > start) {
        if (active && a && prior && inRange(prior.t1) && prior.h1 === h0) {
          active.end = end;
        } else {
          active = { start, end };
          events.push(active);
        }
      }
    }
    if (!b) active = null;
    prior = { h1, t1 };
  }
  return events.map(e => ({ ...e, hours: e.end - e.start }));
}

export function freezeReport(segments) {
  const events = excursions(segments, FREEZE_C, 'below');
  // A comparison allowance covering measured end-minus-start rounding (about 1.4e-14 h
  // at 72-hour offsets), not a physical time tolerance.
  const qualifying = events.filter(e => e.hours >= FREEZE_HOURS - 256 * Number.EPSILON);
  return {
    events,
    longest: Math.max(0, ...events.map(e => e.hours)),
    alarmAt: qualifying.length ? qualifying[0].start + FREEZE_HOURS : null,
    alarmCount: qualifying.length
  };
}
