import { defaults, SCENARIOS, simulate } from './model.js';
import { chart } from './chart.js';
import { printSheet } from './print.js';
import { canonical, checkInCalendar, excursionCsv, handoffSummary, makeAudit,
  openHandoff, sealHandoff, verifyAudit } from './exports.js';
import { CARRIERS, CARRIER_ORDER, compareRoutes, routeDefaults } from './route.js';
import { routeChart } from './routechart.js';
import { certificateCsv, certificateMarkdown, signCertificate, verifyCertificate } from './certificate.js';
import { decodePreset, encodePreset } from './bookmark.js';
import { SELF_TESTS } from './selftest.js';
import { buildJudgeScript, describeJudgeIncident, describeJudgeSummary, judgeIndexAt } from './judge.js';

const q = id => document.getElementById(id);
const inputs = ['outage', 'offset', 'doors', 'pcm', 'transfer'];
const compact = matchMedia('(max-width: 700px)');
const fixed = n => n.toFixed(1);
const signed = n => n >= 0 ? `+${fixed(n)}` : fixed(n);
let state = defaults();
let result;
let sealRequest = 0;
let routeState = routeDefaults();
let comparison;
let judgeRun = null;

function loadScenario(scenario) {
  state = defaults(scenario);
  for (const id of inputs) {
    if (id === 'transfer') q(id).checked = state[id];
    else q(id).value = state[id];
  }
  q('outage').disabled = Boolean(SCENARIOS[scenario].carrier);
  q('hour').value = scenario === 'outreach' ? '1' : '12';
  render();
}

function draw() {
  const graphic = chart(result, Number(q('hour').value), compact.matches);
  q('chart').innerHTML = graphic.svg;
  q('cursor').value = graphic.caption;
  q('hour').setAttribute('aria-valuetext', graphic.caption);
}

function renderPrint() {
  const language = q('language').value;
  q('print-sheet').lang = language;
  q('print-sheet').innerHTML = printSheet(result, language);
}

function render() {
  result = simulate(state);
  const { baseline: b, best: o } = result;
  q('legend-transfer').hidden = o.at === null;
  q('outage-value').value = SCENARIOS[state.scenario].carrier ? 'Passive carrier' : `${state.outage} h`;
  q('offset-value').value = `${state.offset > 0 ? '+' : ''}${state.offset} °C`;
  q('doors-value').value = `${state.doors} ${SCENARIOS[state.scenario].carrier ? 'in session' : 'per day'}`;
  q('decision').classList.toggle('risk', result.emergency);
  q('decision').textContent = result.emergency ? 'Emergency response needed in this exercise' : 'All lots avoid both modeled alarms';
  const metrics = [
    ['Doses without hold', b.protected, o.protected, `/ ${o.doses} doses`],
    ['Doses on modeled hold', b.flagged, o.flagged, ''],
    ['Freeze alarm intervals', b.freeze.alarmCount, o.freeze.alarmCount, ''],
    ['Time to first band exit', `${fixed(b.holdover)} h`, `${fixed(o.holdover)} h`,
      `${signed(result.holdoverGain)} h`]
  ];
  q('metrics').innerHTML = metrics.map(([label, base, opt, context]) =>
    `<div><dt>${label}</dt><dd><span>${base}</span> <span aria-hidden="true">→</span>
    <strong aria-label="optimized ${opt}">${opt}</strong> <span>${context}</span></dd></div>`).join('');
  const transfer = o.at === null ? 'No transfer in the selected plan.' : `Selected transfer at h ${o.at} to a modeled 5 °C unit.`;
  const firstTrigger = Math.min(...o.lots.flatMap(lot => [lot.heatAt ?? Infinity, lot.freezeAt ?? Infinity]));
  const earlier = result.emergency
    ? ` First modeled hold at h ${fixed(firstTrigger)}. Rehearse an earlier transfer or another response.` : '';
  q('plan-note').textContent = `${transfer}${result.retainedBaseline ? ' The selected plan keeps unmanaged access and pack-out.' : ''}${earlier}`;
  const cell = (lot, name) => {
    const status = [lot.heatAt === null ? '' : `Heat endpoint at h ${fixed(lot.heatAt)}`,
      lot.freezeAt === null ? '' : `Freeze alarm at h ${fixed(lot.freezeAt)}`].filter(Boolean).join(' · ');
    const percent = 100 * lot.remaining;
    return `<div class="lot-plan"><label>${name}<meter min="0" max="100" value="${percent}"
      aria-label="${name} VVM budget remaining for ${lot.name}"></meter></label>
      <span>${percent > 0 && percent < 0.05 ? '&lt;0.1' : fixed(percent)}% remaining${status ? ` · ${status}` : ''}</span></div>`;
  };
  q('lots').innerHTML = o.lots.map((lot, i) => `<article class="lot"><div class="lot-name"><h3>${lot.name}</h3>
    <p>${lot.doses} fictional doses · ${lot.vvm}${lot.freezeSensitive ? ' · Freeze sensitive' : ''}</p></div>
    ${cell(b.lots[i], 'Unmanaged')}${cell(lot, 'Optimized')}</article>`).join('');
  sealRequest++;
  q('sealed').hidden = true;
  q('sealed-link').value = '';
  q('sealed-key').value = '';
  draw();
  renderPrint();
}

/* Judge demo */

function renderJudge(view) {
  q('judge-status').textContent = view.status;
  q('judge-verdict').textContent = view.verdict;
  q('judge-verdict').classList.toggle('risk', view.risk === true);
  q('judge-body').hidden = false;
  q('judge-tiles').replaceChildren(...view.tiles.map(([term, value]) => {
    const tile = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = term;
    dd.textContent = value;
    tile.append(dt, dd);
    return tile;
  }));
}

function stopJudge() {
  if (!judgeRun) return;
  clearInterval(judgeRun.timer);
  judgeRun = null;
  q('judge-run').textContent = 'Run 30s Judge Demo';
  q('judge-status').textContent = 'Demo stopped before the summary. The workbench now follows your inputs.';
}

function runJudge() {
  if (judgeRun) {
    stopJudge();
    return;
  }
  const script = buildJudgeScript();
  const { incidents } = script;
  q('judge-run').textContent = 'Stop demo';
  const started = performance.now();
  const show = index => {
    const incident = incidents[index];
    document.querySelector(`input[name="scenario"][value="${incident.key}"]`).checked = true;
    loadScenario(incident.key);
    renderJudge(describeJudgeIncident(incident, index));
  };
  const tick = () => {
    const elapsed = performance.now() - started;
    const index = judgeIndexAt(elapsed, incidents.length);
    if (index !== judgeRun.shown) {
      judgeRun.shown = index;
      show(index);
    }
    if (elapsed >= script.totalMs) {
      clearInterval(judgeRun.timer);
      judgeRun = null;
      q('judge-run').textContent = 'Run 30s Judge Demo';
      renderJudge(describeJudgeSummary(script));
    }
  };
  judgeRun = { timer: setInterval(tick, 200), shown: -1 };
  tick();
}
q('judge-run').addEventListener('click', runJudge);

document.querySelectorAll('[name="scenario"]').forEach(radio =>
  radio.addEventListener('change', () => { stopJudge(); loadScenario(radio.value); }));
q('reset').addEventListener('click', () => { stopJudge(); loadScenario(state.scenario); });
q('hard-case').addEventListener('click', () => {
  stopJudge();
  document.querySelector('input[name="scenario"][value="dome"]').checked = true;
  loadScenario('dome');
});
for (const id of inputs) {
  q(id).addEventListener('input', () => {
    stopJudge();
    state = { ...state, [id]: id === 'transfer' ? q(id).checked : id === 'pcm' ? q(id).value : Number(q(id).value) };
    render();
  });
}
q('hour').addEventListener('input', draw);
compact.addEventListener('change', () => { draw(); drawRoute(); });
q('language').addEventListener('change', renderPrint);
q('print').addEventListener('click', () => window.print());

function download(name, body, type) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const status = message => { q('export-status').textContent = message; };
document.querySelectorAll('[data-export]').forEach(button => button.addEventListener('click', async () => {
  const selected = result;
  try {
    const extension = button.dataset.export;
    const types = { ics: 'text/calendar', csv: 'text/csv', json: 'application/json' };
    const body = extension === 'ics' ? await checkInCalendar(selected, q('start').value)
      : extension === 'csv' ? excursionCsv(selected) : `${canonical(await makeAudit(selected))}\n`;
    download(`coldchainguard-${selected.input.scenario}.${extension}`, body, types[extension]);
    status(`Prepared ${extension.toUpperCase()} file for the fictional exercise.`);
  } catch (error) { status(error.message); }
}));

q('verify-file').addEventListener('change', async () => {
  const file = q('verify-file').files[0];
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new Error('Audit file exceeds 2 MB.');
    const ok = await verifyAudit(JSON.parse(await file.text()));
    status(ok ? 'Verified: digest and simulation replay match.' : 'Audit did not match. Do not rely on this file.');
  } catch { status('Could not verify. Choose a ColdChainGuard audit JSON file smaller than 2 MB.'); }
});

q('seal').addEventListener('click', async () => {
  const request = ++sealRequest;
  try {
    const { fragment, key } = await sealHandoff(handoffSummary(result));
    if (request !== sealRequest) return;
    q('sealed-link').value = new URL(fragment, location.href).href;
    q('sealed-key').value = key;
    q('sealed').hidden = false;
    status('Handoff sealed in this browser. Share the link and the separate key through different channels.');
  } catch { status('Sealing requires a secure connection and Web Crypto. Try localhost or HTTPS.'); }
});

function checkHash() {
  if (location.hash.startsWith('#ccg=')) applyPreset(location.hash);
  q('unseal-box').hidden = !location.hash.startsWith('#handoff=');
  q('opened').hidden = true;
  q('opened').textContent = '';
  q('open-key').value = '';
}
addEventListener('hashchange', checkHash);
q('unseal').addEventListener('click', async () => {
  const fragment = location.hash;
  q('opened').hidden = true;
  q('opened').textContent = '';
  try {
    const value = await openHandoff(fragment, q('open-key').value.trim());
    if (fragment !== location.hash) return;
    q('opened').textContent = JSON.stringify(value, null, 2);
    q('opened').hidden = false;
    status('Handoff decrypted in this browser.');
  } catch { status('Handoff could not be authenticated. Check the link and the separate key.'); }
});

/* Route carrier comparator */

const fmtUsd = n => `$${n}`;

function drawRoute() {
  const graphic = routeChart(comparison, routeState.carrier, Number(q('rt-hour').value), compact.matches);
  q('rt-chart').innerHTML = graphic.svg;
  q('rt-cursor').value = graphic.caption;
  q('rt-hour').setAttribute('aria-valuetext', graphic.caption);
}

function renderRoute() {
  comparison = compareRoutes(routeState);
  const selected = routeState.carrier === 'coldbox' ? comparison.baseline
    : comparison.options.find(o => o.key === routeState.carrier);
  q('rt-budget-value').value = fmtUsd(routeState.budget);
  q('rt-shift-value').value = `${routeState.shift > 0 ? '+' : ''}${routeState.shift} °C`;
  q('rt-hours-value').value = `${routeState.hours} h`;
  q('rt-hour').max = Math.max(comparison.baseline.total, selected.total);
  q('rt-verdict').classList.toggle('risk', selected.flagged > 0);
  q('rt-verdict').textContent = selected.flagged > 0
    ? `${selected.flagged} of ${selected.doses} doses on modeled hold`
    : 'All lots clear both modeled alarms';
  const worst = Math.max(...selected.lots.map(l => l.stage));
  const discardAt = selected.lots.reduce((a, l) => Math.min(a, l.heatAt ?? Infinity), Infinity);
  const metrics = [
    ['Mean kinetic temperature', `${fixed(selected.mktC)} °C`, `mean ${fixed(selected.meanC)} °C`],
    ['Coldest payload reading', `${fixed(selected.minT)} °C`, selected.freezeAlert ? 'Freeze alert' : 'No freeze alert'],
    ['Worst VVM stage', `Stage ${worst}`, discardAt === Infinity ? 'No discard point' : `Stage 3 at h ${fixed(discardAt)}`],
    ['Potent doses preserved', `${selected.preserved} / ${selected.doses}`, `${fixed(selected.preservedPct)}%`],
    ['Doses saved per $100', selected.savedPer100 ?? 'n/a',
      selected.withinBudget === false ? `Over the ${fmtUsd(routeState.budget)} cap` : `${fmtUsd(selected.costUsd)} per route`]
  ];
  q('rt-metrics').innerHTML = metrics.map(([label, value, context]) =>
    `<div><dt>${label}</dt><dd><strong>${value}</strong> <span>${context}</span></dd></div>`).join('');
  q('rt-note').textContent = `${CARRIERS[selected.key].summary} Baseline holds ${comparison.baseline.preserved} of ${comparison.baseline.doses} doses in this scenario.`;
  const cell = (v, label, cls = '') => `<td class="${cls}" data-label="${label}">${v}</td>`;
  const row = (c, isBase) => `<tr class="${c.key === routeState.carrier ? 'chosen' : ''}${isBase ? ' baseline' : ''}${c.withinBudget === false ? ' over' : ''}">` +
    `<th scope="row">${c.name}</th>${cell(fmtUsd(c.costUsd), 'Cost')}` +
    `${cell(isBase ? 'baseline' : c.withinBudget ? 'fits' : 'over cap', 'Budget')}` +
    `${cell(`${fixed(c.mktC)} °C`, 'MKT')}${cell(`${fixed(c.meanC)} °C`, 'Mean')}${cell(`${fixed(c.minT)} °C`, 'Min')}` +
    `${cell(c.freezeAlert ? 'alert' : 'clear', 'Freeze', c.freezeAlert ? 'bad' : 'good')}` +
    `${cell(`S${Math.max(...c.lots.map(l => l.stage))}`, 'Worst stage')}` +
    `${cell(`${c.preserved} / ${c.doses}`, 'Potent doses')}${cell(c.savedPer100 ?? 'n/a', 'Saved / $100')}` +
    `<td data-label="Select"><button type="button" class="rowbtn" data-route-carrier="${c.key}"${c.key === routeState.carrier ? ' disabled' : ''}>View</button></td></tr>`;
  q('rt-body').innerHTML = row(comparison.baseline, true) + comparison.options.map(o => row(o, false)).join('');
  q('rt-link').value = new URL(encodePreset(routeState), location.href).href;
  drawRoute();
}

for (const [id, key] of [['rt-budget', 'budget'], ['rt-shift', 'shift'], ['rt-hours', 'hours']]) {
  q(id).addEventListener('input', () => { routeState = { ...routeState, [key]: Number(q(id).value) }; renderRoute(); });
}
q('rt-carrier').innerHTML = CARRIER_ORDER.map(k =>
  `<option value="${k}">${CARRIERS[k].name}</option>`).join('');
q('rt-budget').value = routeState.budget;
q('rt-shift').value = routeState.shift;
q('rt-hours').value = routeState.hours;
q('rt-carrier').value = routeState.carrier;
q('rt-carrier').addEventListener('input', () => { routeState = { ...routeState, carrier: q('rt-carrier').value }; renderRoute(); });
document.querySelectorAll('[name="route-scenario"]').forEach(radio =>
  radio.addEventListener('change', () => { routeState = { ...routeState, scenario: radio.value }; renderRoute(); }));
q('rt-body').addEventListener('click', event => {
  const key = event.target.dataset?.routeCarrier;
  if (key) {
    q('rt-carrier').value = key;
    routeState = { ...routeState, carrier: key };
    renderRoute();
  }
});
q('rt-hour').addEventListener('input', drawRoute);
q('rt-bookmark').addEventListener('click', async () => {
  const link = new URL(encodePreset(routeState), location.href);
  history.replaceState(null, '', link.hash);
  q('rt-link').value = link.href;
  q('rt-link').select();
  try { await navigator.clipboard.writeText(link.href); } catch { /* the field stays selected for manual copy */ }
});

/* Signed excursion certificate */

document.querySelectorAll('[data-cert]').forEach(button => button.addEventListener('click', () => {
  try {
    const extension = button.dataset.cert;
    const bundle = signCertificate(comparison);
    const types = { json: 'application/json', csv: 'text/csv', md: 'text/markdown' };
    const body = extension === 'json' ? `${canonical(bundle)}\n`
      : extension === 'csv' ? certificateCsv(bundle) : certificateMarkdown(bundle);
    download(`coldchainguard-certificate-${comparison.input.scenario}.${extension}`, body, types[extension]);
    status(`Prepared signed ${extension.toUpperCase()} certificate for the fictional comparison.`);
  } catch (error) { status(error.message); }
}));

q('cert-verify').addEventListener('change', async () => {
  const file = q('cert-verify').files[0];
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new Error('Certificate exceeds 2 MB.');
    const ok = verifyCertificate(JSON.parse(await file.text()));
    status(ok ? 'Certificate verified: digest and deterministic replay match.'
      : 'Certificate did not match. Do not rely on this file.');
  } catch { status('Could not verify. Choose a ColdChainGuard certificate JSON under 2 MB.'); }
});

/* In-page self-tests */

q('run-selftests').addEventListener('click', () => {
  const list = q('selftest-list');
  let passed = 0;
  list.innerHTML = '';
  for (const t of SELF_TESTS) {
    let ok = false;
    try { ok = t.run() === true; } catch { ok = false; }
    passed += ok ? 1 : 0;
    const li = document.createElement('li');
    li.className = ok ? 'pass' : 'fail';
    li.textContent = `${t.name}: ${ok ? 'pass' : 'fail'}`;
    list.append(li);
  }
  q('selftest-status').textContent = `${passed} of ${SELF_TESTS.length} self-tests passed.`;
});

function applyPreset(hash) {
  const preset = decodePreset(hash);
  if (!preset) return false;
  routeState = preset;
  document.querySelector(`input[name="route-scenario"][value="${preset.scenario}"]`).checked = true;
  q('rt-budget').value = preset.budget;
  q('rt-shift').value = preset.shift;
  q('rt-hours').value = preset.hours;
  q('rt-carrier').value = preset.carrier;
  renderRoute();
  return true;
}

q('method').innerHTML = `<p>WHO PQS E006/IN05.4 Table 1a sets the calibration pairs. VVM2 uses 37 and 5 °C.
VVM7, VVM14 and VVM30 use 37 and 25 °C. Their 5 °C values are minimums, not fit points.
The meter integrates a first-order indicator rate from each fictional lot's assigned starting exposure.</p>
<p>The freeze indicator models one continuous hour strictly below −0.5 °C for freeze-sensitive lots.
It is an instrument alarm, not an assertion that any listed formulation physically froze there.
VVM categories and initial exposure are synthetic lot assumptions, not product assignments.</p>
<p>The chamber and pack exchange heat every five minutes. The pack stores heat at its melt point until
its latent reservoir is exhausted. Door events add thermal conductance. Transfers assume instant
placement at 5 °C, with no transit or receiving-capacity model. The grid search considers no transfer
and staffed half-hour slots, ranking doses without hold before freeze alarms and first band exit.
A trace still in band at hour 72 is capped at 72 hours.</p>`;

loadScenario('monsoon');
renderRoute();
checkHash();
if ('serviceWorker' in navigator) {
  const refresh = () => { q('offline').textContent = navigator.serviceWorker.controller ? 'Offline ready' : 'Online session'; };
  navigator.serviceWorker.addEventListener('controllerchange', refresh);
  navigator.serviceWorker.register('./sw.js').then(refresh).catch(() => {
    q('offline').textContent = 'Offline cache unavailable';
  });
} else q('offline').textContent = 'Offline cache unavailable';
