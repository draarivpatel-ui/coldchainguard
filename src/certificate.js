import { ROUTE_SCENARIOS, compareRoutes } from './route.js';
import { canonical, auditValue, csvCell } from './exports.js';
import { sha256Hex } from './sha256.js';

export const CERT_MODEL = 'coldchainguard-certificate/1';

const carrierRow = c => ({
  carrier: c.key, name: c.name, costUsd: c.costUsd,
  withinBudget: c.withinBudget ?? null, savedPer100: c.savedPer100 ?? null,
  mktC: c.mktC, meanC: c.meanC, minT: c.minT, totalH: c.total,
  freezeAlert: c.freezeAlert, preserved: c.preserved, flagged: c.flagged,
  legs: c.bounds.map(b => ({ leg: b.key, h0: b.h0, h1: b.h1 })),
  lots: c.lots.map(l => ({ name: l.name, vvm: l.vvm, doses: l.doses,
    used: l.used, stage: l.stage, heatAt: l.heatAt, freezeFlag: l.freezeFlag, flagged: l.flagged }))
});

// Deterministic summary of a comparison, quantized so the digest replays
// across engines. This is a consistency signature, not a legal attestation.
export function certificateView(comparison) {
  return auditValue({
    model: CERT_MODEL,
    exerciseOnly: true,
    disclosure: 'Synthetic planning model. Not a medical device, not a clinical release, '
      + 'and not a substitute for physical VVM checks or calibrated data loggers.',
    scenario: comparison.input.scenario,
    input: comparison.input,
    baseline: carrierRow(comparison.baseline),
    options: comparison.options.map(carrierRow)
  });
}

export function signCertificate(comparison) {
  const payload = certificateView(comparison);
  return { payload, sha256: sha256Hex(canonical(payload)) };
}

export function verifyCertificate(bundle) {
  if (!bundle || typeof bundle !== 'object' || Object.keys(bundle).length !== 2 ||
      bundle.payload?.model !== CERT_MODEL || typeof bundle.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(bundle.sha256)) return false;
  try {
    const body = canonical(bundle.payload);
    return sha256Hex(body) === bundle.sha256 &&
      canonical(certificateView(compareRoutes(bundle.payload.input))) === body;
  } catch {
    return false;
  }
}

const pct = n => Number(n.toFixed(2));
const hour = n => n === null ? '' : Number(n.toFixed(2));

export function certificateCsv(bundle) {
  const p = bundle.payload;
  const lotNames = p.baseline.lots.map(l => l.name);
  const rows = [[
    'scenario', 'carrier', 'cost_usd', 'within_budget', 'mkt_c', 'mean_c', 'min_c',
    'freeze_alert', 'potent_doses', 'preserved_pct', 'saved_per_100usd',
    ...lotNames.map(n => `${n} stage`), ...lotNames.map(n => `${n} discard_h`)
  ]];
  for (const c of [p.baseline, ...p.options]) {
    rows.push([
      p.scenario, c.carrier, c.costUsd, c.withinBudget === null ? '' : c.withinBudget,
      pct(c.mktC), pct(c.meanC), pct(c.minT), c.freezeAlert, c.preserved,
      pct(100 * c.preserved / c.lots.reduce((n, l) => n + l.doses, 0)),
      c.savedPer100 ?? '',
      ...c.lots.map(l => `S${l.stage}`), ...c.lots.map(l => hour(l.heatAt))
    ]);
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const mdCell = s => String(s).replaceAll('|', '\\|');

export function certificateMarkdown(bundle) {
  const p = bundle.payload;
  const head = '| Carrier | Cost USD | Within budget | MKT °C | Min °C | Freeze alert | Potent doses | Saved per $100 |';
  const rule = '| --- | --- | --- | --- | --- | --- | --- | --- |';
  const lines = [
    '# ColdChainGuard excursion certificate', '',
    `${p.disclosure}`, '',
    `Scenario ${ROUTE_SCENARIOS[p.scenario].name}. Simulated route ${p.baseline.totalH} h.`,
    '', head, rule
  ];
  for (const c of [p.baseline, ...p.options]) {
    lines.push(`| ${mdCell(c.name)} | ${c.costUsd} | ` +
      `${c.withinBudget === null ? '-' : c.withinBudget ? 'yes' : 'no'} | ` +
      `${pct(c.mktC)} | ${pct(c.minT)} | ${c.freezeAlert ? 'flagged' : 'clear'} | ` +
      `${c.preserved} / ${c.lots.reduce((n, l) => n + l.doses, 0)} | ${c.savedPer100 ?? '-'} |`);
  }
  lines.push('', `SHA-256 ${bundle.sha256}`, '',
    'Verify this certificate in the workbench. The digest covers the payload only.',
    '');
  return lines.join('\n');
}
