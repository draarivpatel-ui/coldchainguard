import { HOURS, STEPS_PER_HOUR, thermalTrace } from './thermal.js';
import { VVM, heatIntegral, endpointFraction, excursions, freezeReport } from './vvm.js';

export const MODEL = 'coldchainguard/1';
export const PCM = Object.freeze(['phase4', 'water', 'frozen']);
const lot = (name, vvm, doses, spent, freezeSensitive) =>
  Object.freeze({ name, vvm, doses, spent, freezeSensitive });
const lots = (spent) => Object.freeze([
  lot('OPV', 'VVM2', 120, spent, false),
  lot('Measles (unopened)', 'VVM7', 80, 0.94, false),
  lot('BCG (unopened)', 'VVM14', 60, 0.89, false),
  lot('DTP', 'VVM14', 110, 0.77, true),
  lot('HepB', 'VVM30', 90, 0.82, true),
  lot('IPV', 'VVM7', 60, 0.85, true),
  lot('TT', 'VVM30', 40, 0.74, true)
]);

const preset = (data) => Object.freeze({
  setpoint: 5, ...data, pack: Object.freeze(data.pack), lots: lots(data.spent)
});
export const SCENARIOS = Object.freeze({
  monsoon: preset({ mean: 30, swing: 4, outage: 48, doors: 12, earliest: 8, latest: 32,
    late: 46, capacity: 62000, ua: 1.55, cooling: 95, pack: { kg: 12, link: 23 },
    baselinePcm: 'water', spent: 0.968 }),
  dome: preset({ mean: 35, swing: 7, outage: 56, doors: 15, earliest: 16, latest: 29,
    late: 48, capacity: 46000, ua: 2.4, cooling: 130, pack: { kg: 8, link: 16 },
    baselinePcm: 'water', spent: 0.9865 }),
  outreach: preset({ mean: 29, swing: 6, outage: 72, doors: 20, earliest: 4, latest: 14,
    late: 28, carrier: true, capacity: 11000, ua: 0.55, cooling: 0,
    pack: { kg: 7.5, link: 9.5 }, baselinePcm: 'frozen', spent: 0.953 })
});

export function defaults(scenario = 'monsoon') {
  if (typeof scenario !== 'string' || !Object.hasOwn(SCENARIOS, scenario)) throw new RangeError('Unknown scenario');
  const p = SCENARIOS[scenario];
  return { scenario, outage: p.outage, offset: 0, doors: p.doors, pcm: 'phase4', transfer: true };
}

export function normalize(input) {
  const { scenario, outage, offset, doors, pcm, transfer } = input ?? {};
  if (typeof scenario !== 'string' || !Object.hasOwn(SCENARIOS, scenario) ||
      !Number.isInteger(outage) || outage < 0 || outage > HOURS ||
      !Number.isInteger(offset) || offset < -8 || offset > 12 ||
      !Number.isInteger(doors) || doors < 0 || doors > 36 ||
      !PCM.includes(pcm) || typeof transfer !== 'boolean') {
    throw new RangeError('Simulation inputs are outside the supported ranges');
  }
  return { scenario, outage: SCENARIOS[scenario].carrier ? HOURS : outage, offset, doors, pcm, transfer };
}

export function withTransfer(trace, at) {
  if (at === null) return trace;
  if (!Number.isFinite(at) || at < 0 || at > HOURS ||
      Math.abs(at * STEPS_PER_HOUR - Math.round(at * STEPS_PER_HOUR)) > 1e-9) {
    throw new RangeError('Transfer time must lie on the five-minute grid');
  }
  const prefix = trace.slice(0, Math.round(at * STEPS_PER_HOUR));
  // Instant placement in a separate 5 C chamber is an explicit scenario assumption.
  return [...prefix, { h0: at, h1: HOURS, t0: 5, t1: 5 }];
}

function cumulative(trace) {
  return Object.fromEntries(Object.keys(VVM).map(type => {
    const totals = [0];
    for (const s of trace) totals.push(totals.at(-1) + heatIntegral(type, s.t0, s.t1, s.h1 - s.h0));
    return [type, totals];
  }));
}

export function assess(trace, lotsData, sums = cumulative(trace), at = null) {
  const freeze = freezeReport(trace);
  const high = excursions(trace, 8, 'above');
  const low = excursions(trace, 2, 'below');
  const holdover = Math.min(high[0]?.start ?? HOURS, low[0]?.start ?? HOURS);
  const lotResults = lotsData.map(l => {
    const totals = sums[l.vvm];
    const prefix = at === null ? totals.length - 1 : Math.round(at * STEPS_PER_HOUR);
    const budget = 1 - l.spent;
    const total = totals[prefix] + (at === null ? 0 : heatIntegral(l.vvm, 5, 5, HOURS - at));
    let heatAt = budget <= 0 ? 0 : null;
    if (heatAt === null && total >= budget) {
      let i = 0;
      while (i < prefix && totals[i + 1] < budget) i++;
      const s = trace[i];
      const f = endpointFraction(l.vvm, s.t0, s.t1, s.h1 - s.h0, budget - totals[i]);
      heatAt = s.h0 + (s.h1 - s.h0) * (f ?? 1);
    }
    const freezeAt = l.freezeSensitive ? freeze.alarmAt : null;
    return { ...l, remaining: Math.max(0, budget - total), heatAt, freezeAt,
      flagged: heatAt !== null || freezeAt !== null };
  });
  const flagged = lotResults.reduce((n, l) => n + (l.flagged ? l.doses : 0), 0);
  const doses = lotResults.reduce((n, l) => n + l.doses, 0);
  return { trace, holdover, high, low, freeze, lots: lotResults, flagged, protected: doses - flagged, doses, at };
}

function score(result) {
  const freezeDoses = result.lots.reduce((n, l) => n + (l.freezeAt !== null ? l.doses : 0), 0);
  return [result.protected, -freezeDoses, -result.freeze.alarmCount, result.holdover, result.at ?? HOURS];
}

function beats(a, b) {
  const lhs = score(a);
  const rhs = score(b);
  for (let i = 0; i < lhs.length; i++) {
    if (Math.abs(lhs[i] - rhs[i]) > 1e-9) return lhs[i] > rhs[i];
  }
  return false;
}

export function simulate(raw) {
  const input = normalize(raw);
  const p = SCENARIOS[input.scenario];
  const unmanaged = thermalTrace(p, input, { pcm: p.baselinePcm, batched: false });
  const unmanagedSums = cumulative(unmanaged);
  const late = input.transfer ? p.late : null;
  const baseline = assess(withTransfer(unmanaged, late), p.lots, unmanagedSums, late);
  const managed = thermalTrace(p, input, { pcm: input.pcm, batched: true });
  const sums = cumulative(managed);
  const beforeTransfer = assess(managed, p.lots, sums);
  const unmanagedWithoutTransfer = input.transfer ? assess(unmanaged, p.lots, unmanagedSums) : baseline;
  const candidates = [beforeTransfer, baseline];
  if (input.transfer) {
    candidates.push(unmanagedWithoutTransfer);
    for (let hour = p.earliest; hour <= p.latest; hour += 0.5) {
      candidates.push(assess(withTransfer(managed, hour), p.lots, sums, hour));
    }
  }
  const best = candidates.reduce((winner, option) => beats(option, winner) ? option : winner);
  return { model: MODEL, input, baseline, best, retainedBaseline: best === baseline || best === unmanagedWithoutTransfer,
    compared: candidates.length, emergency: best.flagged > 0,
    holdoverGain: best.holdover - baseline.holdover,
    freezeEliminated: baseline.freeze.alarmCount - best.freeze.alarmCount };
}
