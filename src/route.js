import { heatIntegral, endpointFraction } from './vvm.js';
import { meanKineticTemp, arithmeticMeanTemp } from './mkt.js';

export const ROUTE_MODEL = 'coldchainguard-route/1';
export const SAMPLES_PER_HOUR = 4;
export const FREEZE_ALERT_C = 0;
export const STAGE_2_WEAR = 0.5;
export const STAGE_4_WEAR = 1.25;
export const ROUTE_DOSES = 560;

// The shipment moves through four legs. Ambient shift applies to every
// leg except the powered central depot.
export const LEGS = Object.freeze([
  { key: 'depot', name: 'Central depot', hours: 18 },
  { key: 'hub', name: 'District hub', hours: 18 },
  { key: 'lastmile', name: 'Last-mile cooler', hours: 16 },
  { key: 'clinic', name: 'Clinic', hours: 20 }
]);

const scenario = (name, spent, legs) => Object.freeze({
  name, spent,
  legs: Object.freeze(Object.fromEntries(Object.entries(legs).map(([k, v]) => [k, Object.freeze(v)])))
});

// Equilibrium temperatures are illustrative planning inputs, not field data.
export const ROUTE_SCENARIOS = Object.freeze({
  heatwave: scenario('Heatwave transit', 0.85, {
    depot: { eq: 6, tau: 2 }, hub: { eq: 24, tau: 1.5 },
    lastmile: { eq: 40, tau: 4 }, clinic: { eq: 8, tau: 1.5 }
  }),
  outage: scenario('Rural power outage', 0.82, {
    depot: { eq: 5, tau: 2 }, hub: { eq: 31, tau: 2.5 },
    lastmile: { eq: 33, tau: 4 }, clinic: { eq: 30, tau: 1.5 }
  }),
  freeze: scenario('Accidental freeze', 0.8, {
    depot: { eq: 4, tau: 2 }, hub: { eq: 2, tau: 2 },
    lastmile: { eq: -14, tau: 4 }, clinic: { eq: 5, tau: 1.5 }
  })
});

// Carrier costs are disclosed illustrative planning rates in USD per route.
const carrier = (name, costUsd, summary, legs = {}) => Object.freeze({
  name, costUsd, summary,
  legs: Object.freeze(Object.fromEntries(Object.entries(legs).map(([k, v]) => [k, Object.freeze(v)])))
});

export const CARRIERS = Object.freeze({
  coldbox: carrier('Baseline cold box', 45,
    'Unmanaged passive carrier with no holdover buffer.'),
  pcm5: carrier('5 °C PCM liner', 160,
    'Phase-change liner holds the payload near 5 °C for its holdover window.',
    { lastmile: { holdC: 5, holdH: 10, tau: 5 } }),
  iceguard: carrier('Conditioned ice-pack freeze guard', 90,
    'Sweated packs buffer near 2 °C and a conditioned floor keeps the payload above freezing.',
    { lastmile: { holdC: 2, holdH: 8, floor: 0.5, tau: 3.5 } }),
  solar: carrier('Solar direct-drive clinic fridge', 420,
    'Keeps the receiving clinic leg at 5 °C even when the grid is down.',
    { clinic: { eq: 5, tau: 1 } }),
  telemetry: carrier('Telemetry + express reroute', 240,
    'Excursion telemetry triggers an express reroute that halves the last-mile leg.',
    { lastmile: { hoursScale: 0.5 } }),
  pqskit: carrier('Combined WHO PQS last-mile kit', 560,
    'PCM holdover, conditioned freeze floor, solar receiving fridge and a shortened last mile.',
    { lastmile: { holdC: 5, holdH: 12, floor: 0.5, tau: 5, hoursScale: 0.75 },
      clinic: { eq: 5, tau: 1 } })
});

export const CARRIER_ORDER = Object.freeze(Object.keys(CARRIERS));

const lot = (name, vvm, doses, freezeSensitive) => Object.freeze({ name, vvm, doses, freezeSensitive });
export const ROUTE_LOTS = Object.freeze([
  lot('OPV', 'VVM2', 120, false),
  lot('Measles (unopened)', 'VVM7', 80, false),
  lot('BCG (unopened)', 'VVM14', 60, false),
  lot('DTP', 'VVM14', 110, true),
  lot('HepB', 'VVM30', 90, true),
  lot('IPV', 'VVM7', 60, true),
  lot('TT', 'VVM30', 40, true)
]);

export function normalizeRouteInput(input) {
  const { scenario: key, budget, shift, hours, carrier: carrierKey } = input ?? {};
  if (typeof key !== 'string' || !Object.hasOwn(ROUTE_SCENARIOS, key) ||
      !Number.isInteger(budget) || budget < 0 || budget > 1200 ||
      !Number.isInteger(shift) || shift < -6 || shift > 10 ||
      !Number.isInteger(hours) || hours < 8 || hours > 28 ||
      (carrierKey !== undefined && !Object.hasOwn(CARRIERS, carrierKey))) {
    throw new RangeError('Route inputs are outside the supported ranges');
  }
  return { scenario: key, budget, shift, hours, carrier: carrierKey ?? 'pcm5' };
}

// Deterministic leg temperature: exponential pull toward the holdover set
// point while holdover lasts, then exponential drift toward the leg
// equilibrium, clamped by the carrier floor and ceiling.
export function legTempAt(p, tStart, t) {
  const holdH = p.holdH ?? 0;
  const holdC = p.holdC ?? tStart;
  const settle = Math.max(0.2, p.tau * 0.5);
  let temp;
  if (t <= holdH) {
    temp = holdC + (tStart - holdC) * Math.exp(-t / settle);
  } else {
    const atCut = holdC + (tStart - holdC) * Math.exp(-holdH / settle);
    temp = p.eq + (atCut - p.eq) * Math.exp(-(t - holdH) / p.tau);
  }
  if (p.floor !== undefined) temp = Math.max(p.floor, temp);
  if (p.ceil !== undefined) temp = Math.min(p.ceil, temp);
  return temp;
}

function legParams(input, carrierKey) {
  const preset = ROUTE_SCENARIOS[input.scenario];
  const mods = CARRIERS[carrierKey].legs;
  return LEGS.map(leg => {
    const base = { ...preset.legs[leg.key], ...(mods[leg.key] ?? {}) };
    if (leg.key !== 'depot') base.eq += input.shift;
    const hours = leg.key === 'lastmile' ? input.hours * (base.hoursScale ?? 1) : leg.hours;
    return { leg, hours, p: base };
  });
}

export function routeTrace(input, carrierKey) {
  const bounds = [];
  const segments = [];
  let h = 0;
  let t = 5;
  for (const { leg, hours, p } of legParams(input, carrierKey)) {
    const tStart = t;
    const n = Math.round(hours * SAMPLES_PER_HOUR);
    bounds.push({ key: leg.key, name: leg.name, h0: h, h1: h + n / SAMPLES_PER_HOUR });
    for (let i = 0; i < n; i++) {
      const t1 = legTempAt(p, tStart, (i + 1) / SAMPLES_PER_HOUR);
      segments.push({ h0: h + i / SAMPLES_PER_HOUR, h1: h + (i + 1) / SAMPLES_PER_HOUR, t0: t, t1 });
      t = t1;
    }
    h += n / SAMPLES_PER_HOUR;
  }
  return { segments, bounds };
}

// VVM wear stage on the WHO endpoint fraction. Stages 1 and 2 split the
// usable range at the midpoint. Stage 3 is the discard point, reached when
// the indicator endpoint is consumed. Stage 4 is an illustrative convention
// for wear beyond 125 percent of the endpoint.
export function vvmStage(used) {
  if (!Number.isFinite(used) || used < 0) throw new RangeError('Invalid wear fraction');
  return used < STAGE_2_WEAR ? 1 : used < 1 ? 2 : used < STAGE_4_WEAR ? 3 : 4;
}

export function assessRoute(segments, lotsData, spent) {
  const total = segments.at(-1).h1;
  const mktC = meanKineticTemp(segments);
  const meanC = arithmeticMeanTemp(segments);
  const minT = Math.min(...segments.flatMap(s => [s.t0, s.t1]));
  const freezeAlert = minT <= FREEZE_ALERT_C;
  const sums = {};
  for (const type of new Set(lotsData.map(l => l.vvm))) {
    const totals = [0];
    for (const s of segments) {
      totals.push(totals.at(-1) + heatIntegral(type, s.t0, s.t1, s.h1 - s.h0));
    }
    sums[type] = totals;
  }
  const lots = lotsData.map(l => {
    const totals = sums[l.vvm];
    const used = spent + totals.at(-1);
    let heatAt = null;
    if (spent >= 1) heatAt = 0;
    else if (used >= 1) {
      let i = 0;
      while (totals[i + 1] < 1 - spent) i++;
      const s = segments[i];
      const f = endpointFraction(l.vvm, s.t0, s.t1, s.h1 - s.h0, 1 - spent - totals[i]);
      heatAt = s.h0 + (s.h1 - s.h0) * (f ?? 1);
    }
    const stage = vvmStage(used);
    const freezeFlag = l.freezeSensitive && freezeAlert;
    return { ...l, used, remaining: Math.max(0, 1 - used), stage, heatAt, freezeFlag,
      flagged: stage >= 3 || freezeFlag };
  });
  const flagged = lots.reduce((n, l) => n + (l.flagged ? l.doses : 0), 0);
  const doses = lots.reduce((n, l) => n + l.doses, 0);
  const worst = lots.reduce((a, l) => l.used > a.used ? l : a, lots[0]);
  return { segments, total, mktC, meanC, minT, freezeAlert, lots,
    flagged, doses, preserved: doses - flagged, preservedPct: 100 * (doses - flagged) / doses,
    worstKey: worst.name, wearType: worst.vvm };
}

// Cumulative wear fraction at each segment end for the wear timeline.
export function wearCurve(segments, type, spent) {
  const points = [spent];
  for (const s of segments) {
    points.push(points.at(-1) + heatIntegral(type, s.t0, s.t1, s.h1 - s.h0));
  }
  return points;
}

export function compareRoutes(raw) {
  const input = normalizeRouteInput(raw);
  const preset = ROUTE_SCENARIOS[input.scenario];
  const run = key => {
    const { segments, bounds } = routeTrace(input, key);
    return { key, ...CARRIERS[key], bounds, ...assessRoute(segments, ROUTE_LOTS, preset.spent) };
  };
  const baseline = run('coldbox');
  const options = CARRIER_ORDER.slice(1).map(key => {
    const option = run(key);
    const gain = option.preserved - baseline.preserved;
    const extra = option.costUsd - baseline.costUsd;
    return { ...option, withinBudget: option.costUsd <= input.budget,
      savedPer100: gain > 0 && extra > 0 ? Math.round(1000 * gain / extra) / 10 : null };
  });
  return { model: ROUTE_MODEL, input, baseline, options };
}

export function routeDefaults(scenarioKey = 'heatwave') {
  if (!Object.hasOwn(ROUTE_SCENARIOS, scenarioKey)) throw new RangeError('Unknown route scenario');
  return { scenario: scenarioKey, budget: 500, shift: 0, hours: 16, carrier: 'pcm5' };
}
