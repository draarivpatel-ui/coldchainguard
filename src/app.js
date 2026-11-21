import { defaults, SCENARIOS, simulate } from './model.js';
import { chart } from './chart.js';
import { printSheet } from './print.js';
import { canonical, checkInCalendar, excursionCsv, handoffSummary, makeAudit,
  openHandoff, sealHandoff, verifyAudit } from './exports.js';

const q = id => document.getElementById(id);
const inputs = ['outage', 'offset', 'doors', 'pcm', 'transfer'];
const compact = matchMedia('(max-width: 700px)');
const fixed = n => n.toFixed(1);
const signed = n => n >= 0 ? `+${fixed(n)}` : fixed(n);
let state = defaults();
let result;
let sealRequest = 0;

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

document.querySelectorAll('[name="scenario"]').forEach(radio =>
  radio.addEventListener('change', () => loadScenario(radio.value)));
q('reset').addEventListener('click', () => loadScenario(state.scenario));
for (const id of inputs) {
  q(id).addEventListener('input', () => {
    state = { ...state, [id]: id === 'transfer' ? q(id).checked : id === 'pcm' ? q(id).value : Number(q(id).value) };
    render();
  });
}
q('hour').addEventListener('input', draw);
compact.addEventListener('change', draw);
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
checkHash();
if ('serviceWorker' in navigator) {
  const refresh = () => { q('offline').textContent = navigator.serviceWorker.controller ? 'Offline ready' : 'Online session'; };
  navigator.serviceWorker.addEventListener('controllerchange', refresh);
  navigator.serviceWorker.register('./sw.js').then(refresh).catch(() => {
    q('offline').textContent = 'Offline cache unavailable';
  });
} else q('offline').textContent = 'Offline cache unavailable';
