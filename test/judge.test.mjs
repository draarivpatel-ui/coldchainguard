import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { defaults, simulate } from '../src/model.js';
import {
  JUDGE_CLEAR, JUDGE_EMERGENCY, JUDGE_INCIDENTS, JUDGE_LABELS, JUDGE_PHASE_MS, JUDGE_TOTAL_MS,
  buildJudgeScript, describeJudgeIncident, describeJudgeSummary, judgeIndexAt
} from '../src/judge.js';

const root = new URL('../', import.meta.url);
const read = name => readFile(new URL(name, root), 'utf8');
const ascii = /^[\x00-\x7f]*$/;
const views = script => [
  ...script.incidents.map((incident, index) => describeJudgeIncident(incident, index)),
  describeJudgeSummary(script)
];
const strings = view => [view.status, view.verdict, ...view.tiles.flat()];

test('judge demo plays three incidents of ten seconds in thirty seconds', () => {
  const script = buildJudgeScript();
  assert.equal(JUDGE_PHASE_MS, 10000);
  assert.equal(JUDGE_TOTAL_MS, 30000);
  assert.equal(script.phaseMs, JUDGE_PHASE_MS);
  assert.equal(script.totalMs, JUDGE_TOTAL_MS);
  assert.equal(script.incidents.length, JUDGE_INCIDENTS.length);
  assert.deepEqual(script.incidents.map(incident => incident.key), [...JUDGE_INCIDENTS]);
});

test('judge demo numbers are the model output for each built-in incident', () => {
  for (const incident of buildJudgeScript().incidents) {
    const { baseline, best } = simulate(defaults(incident.key));
    assert.equal(incident.doses, best.doses, incident.key);
    assert.equal(incident.unmanagedHold, baseline.flagged, incident.key);
    assert.equal(incident.planHold, best.flagged, incident.key);
    assert.equal(incident.dosesCleared, best.protected - baseline.protected, incident.key);
    assert.equal(incident.unmanagedFreezeAlarms, baseline.freeze.alarmCount, incident.key);
    assert.equal(incident.planFreezeAlarms, best.freeze.alarmCount, incident.key);
    assert.equal(incident.unmanagedBandExit, baseline.holdover, incident.key);
    assert.equal(incident.planBandExit, best.holdover, incident.key);
    assert.equal(incident.transferAt, best.at, incident.key);
    assert.equal(incident.emergency, best.flagged > 0, incident.key);
    assert.ok(incident.plansRanked > 1, `${incident.key} ranks more than one plan`);
  }
});

test('judge demo reports the first hold from the lots the model flags', () => {
  for (const incident of buildJudgeScript().incidents) {
    const { best } = simulate(defaults(incident.key));
    const first = Math.min(...best.lots.flatMap(lot => [lot.heatAt ?? Infinity, lot.freezeAt ?? Infinity]));
    assert.equal(incident.firstHoldAt, Number.isFinite(first) ? first : null, incident.key);
  }
});

test('judge demo keeps the honest hard case instead of clearing every incident', () => {
  const { incidents, summary } = buildJudgeScript();
  assert.deepEqual(incidents.map(incident => incident.emergency), [false, false, true]);
  assert.equal(summary.incidents, incidents.length);
  assert.equal(summary.cleared, incidents.filter(incident => !incident.emergency).length);
  assert.equal(summary.unresolved, incidents.filter(incident => incident.emergency).length);
  assert.equal(summary.dosesCleared,
    incidents.reduce((sum, incident) => sum + incident.unmanagedHold - incident.planHold, 0));
  assert.equal(summary.freezeAlarmsRemoved,
    incidents.reduce((sum, incident) => sum + incident.unmanagedFreezeAlarms - incident.planFreezeAlarms, 0));
  assert.ok(summary.dosesCleared > 0 && summary.unresolved > 0);
});

test('judge demo agrees with the hard-case sentence on the first screen', async () => {
  const html = await read('index.html');
  const claim = /best plan leaves (\d+) of (\d+) doses on modeled hold/.exec(html);
  assert.ok(claim, 'the first screen states the hard case in doses');
  const dome = buildJudgeScript().incidents.find(incident => incident.key === 'dome');
  assert.equal(dome.planHold, Number(claim[1]));
  assert.equal(dome.doses, Number(claim[2]));
});

test('judge demo text is built from the incident it describes', () => {
  const script = buildJudgeScript();
  const [monsoon, outreach, dome] = script.incidents.map((incident, index) => describeJudgeIncident(incident, index));
  assert.equal(monsoon.status, 'Incident 1 of 3. Monsoon outage.');
  assert.equal(monsoon.verdict, JUDGE_CLEAR);
  assert.equal(monsoon.risk, false);
  assert.equal(outreach.status, 'Incident 2 of 3. Outreach carrier.');
  assert.equal(dome.status, 'Incident 3 of 3. Heat dome blackout.');
  assert.equal(dome.verdict, JUDGE_EMERGENCY);
  assert.equal(dome.risk, true);
  for (const [view, incident] of [[monsoon, script.incidents[0]], [outreach, script.incidents[1]], [dome, script.incidents[2]]]) {
    assert.equal(view.tiles[0][1], `${incident.unmanagedHold} to ${incident.planHold} of ${incident.doses}`);
    assert.equal(view.tiles[1][1], `${incident.unmanagedFreezeAlarms} to ${incident.planFreezeAlarms}`);
    assert.equal(view.tiles[2][1], `${incident.unmanagedBandExit.toFixed(1)} h to ${incident.planBandExit.toFixed(1)} h`);
    assert.equal(view.tiles[3][1], String(incident.plansRanked));
    assert.equal(view.tiles[4][1], incident.firstHoldAt === null ? 'None' : `Hour ${incident.firstHoldAt.toFixed(1)}`);
    assert.equal(view.tiles.length, 5);
  }
  assert.equal(monsoon.tiles[4][1], 'None');
  assert.match(dome.tiles[4][1], /^Hour \d+\.\d$/);

  const summary = describeJudgeSummary(script);
  assert.equal(summary.status, `${script.summary.incidents} incidents replayed in ${script.totalMs / 1000} s on the model that drives this page.`);
  assert.equal(summary.verdict, `${script.summary.cleared} of ${script.summary.incidents} incidents clear both modeled alarms.`);
  assert.equal(summary.risk, script.summary.unresolved > 0);
  assert.deepEqual(summary.tiles, [
    ['Doses kept off modeled hold by the ranked plans', String(script.summary.dosesCleared)],
    ['Freeze alarm intervals removed', String(script.summary.freezeAlarmsRemoved)],
    ['Incidents still on modeled hold', `Heat dome blackout, ${script.incidents[2].planHold} of ${script.incidents[2].doses} doses`]
  ]);
});

test('judge demo text is ASCII and never uses a dash', () => {
  const script = buildJudgeScript();
  for (const text of views(script).flatMap(strings)) {
    assert.match(text, ascii, text);
    assert.doesNotMatch(text, /[\u2013\u2014]/, text);
    assert.doesNotMatch(text, /\u2212/, text);
  }
});

test('judge demo is deterministic and leaves the presets alone', () => {
  const first = buildJudgeScript();
  assert.equal(JSON.stringify(buildJudgeScript()), JSON.stringify(first));
  assert.ok(Object.isFrozen(JUDGE_INCIDENTS));
  assert.ok(Object.isFrozen(JUDGE_LABELS));
  assert.deepEqual(Object.keys(JUDGE_LABELS).sort(), [...JUDGE_INCIDENTS].sort());
  assert.equal(simulate(defaults('dome')).best.flagged, first.incidents[2].planHold);
});

test('judge playback picks its incident from the elapsed time', () => {
  assert.equal(judgeIndexAt(0), 0);
  assert.equal(judgeIndexAt(9999), 0);
  assert.equal(judgeIndexAt(10000), 1);
  assert.equal(judgeIndexAt(19999), 1);
  assert.equal(judgeIndexAt(20000), 2);
  assert.equal(judgeIndexAt(29999), 2);
  assert.equal(judgeIndexAt(30000), 2);
  assert.equal(judgeIndexAt(1e9), 2);
  assert.equal(judgeIndexAt(-1), 0);
  assert.equal(judgeIndexAt(Number.NaN), 0);
  assert.equal(judgeIndexAt(25000, 4), 2);
});

test('index.html places one typed judge demo button and a polite live proof card above the workbench', async () => {
  const html = await read('index.html');
  assert.equal(html.split('Run 30s Judge Demo').length - 1, 1, 'one button label');
  assert.match(html, /<button id="judge-run" type="button" aria-controls="judge-proof">Run 30s Judge Demo<\/button>/);
  assert.equal(html.split('id="judge-proof"').length - 1, 1);
  assert.match(html, /<div class="proof" id="judge-proof" aria-live="polite">/);
  assert.match(html, /<p class="proof-status" id="judge-status">[^<]+<\/p>/);
  assert.match(html, /<dl class="proof-tiles" id="judge-tiles"><\/dl>/);
  const at = marker => html.indexOf(marker);
  assert.ok(at('class="problem"') < at('id="judge-run"'), 'the problem comes before the demo');
  assert.ok(at('id="judge-run"') < at('class="hard-case"'), 'the demo sits in the first screen');
  assert.ok(at('id="judge-proof"') < at('name="scenario"'), 'the proof card precedes the scenario presets');
  assert.ok(at('id="judge-proof"') < at('class="bench"'), 'the proof card precedes the trace');
  assert.doesNotMatch(html, /<(?:script|link)[^>]+(?:src|href)="https?:/);
});

test('judge demo markup and styles are ASCII and load nothing external', async () => {
  const html = await read('index.html');
  const section = /<section class="judge"[\s\S]*?<\/section>/.exec(html)?.[0];
  assert.ok(section, 'the judge section exists');
  assert.match(section, ascii);
  assert.match(section, /aria-labelledby="judge-title"/);
  assert.match(section, /<h2 id="judge-title">[^<]+<\/h2>/);
  assert.doesNotMatch(section, /class="eyebrow"|class="tagline"|<img|<script|<link/);
  const css = await read('styles.css');
  const block = css.slice(css.indexOf('/* Judge demo'));
  assert.ok(block.startsWith('/* Judge demo'));
  assert.match(block, ascii);
  assert.match(css, /\.proof\s*\{[^}]*background:\s*var\(--surface\)[^}]*color:\s*var\(--text-on-dark\)/);
  assert.match(css, /\.proof-tiles dt\s*\{[^}]*color:\s*var\(--mint\)/);
  assert.match(css, /\.proof-verdict\.risk\s*\{\s*color:\s*var\(--coral\)/);
  assert.match(css, /#judge-run\s*\{[^}]*background:\s*var\(--mint-ink\)[^}]*color:\s*#ffffff/);
});

test('judge demo colors keep AA contrast on the dark proof card', async () => {
  const css = await read('styles.css');
  const token = name => new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`).exec(css)?.[1];
  const channel = value => {
    const srgb = value / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const luminance = hex => {
    const n = Number.parseInt(hex.slice(1), 16);
    return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  };
  const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  for (const name of ['surface', 'text-on-dark', 'mint', 'coral', 'mint-ink']) assert.match(token(name) ?? '', /^#[0-9a-f]{6}$/, name);
  assert.ok(ratio(token('mint'), token('surface')) >= 4.5, 'tile labels');
  assert.ok(ratio(token('coral'), token('surface')) >= 4.5, 'emergency verdict');
  assert.ok(ratio(token('text-on-dark'), token('surface')) >= 4.5, 'status and values');
  assert.ok(ratio('#ffffff', token('mint-ink')) >= 4.5, 'button label');
});

test('scenario labels in the judge script match the preset labels on the page', async () => {
  const html = await read('index.html');
  for (const key of JUDGE_INCIDENTS) {
    const label = new RegExp(`<input type="radio" name="scenario" value="${key}"[^>]*><span><strong>([^<]+)</strong>`).exec(html)?.[1];
    assert.equal(label, JUDGE_LABELS[key], key);
  }
});

test('the demo stops when the visitor drives the workbench and writes no markup of its own', async () => {
  const app = await read('src/app.js');
  assert.match(app, /import \{ buildJudgeScript, describeJudgeIncident, describeJudgeSummary, judgeIndexAt \} from '\.\/judge\.js';/);
  assert.match(app, /q\('judge-run'\)\.addEventListener\('click', runJudge\)/);
  assert.match(app, /radio\.addEventListener\('change', \(\) => \{ stopJudge\(\); loadScenario\(radio\.value\); \}\)/);
  assert.match(app, /q\('reset'\)\.addEventListener\('click', \(\) => \{ stopJudge\(\); loadScenario\(state\.scenario\); \}\)/);
  assert.match(app, /q\('hard-case'\)\.addEventListener\('click', \(\) => \{\s*stopJudge\(\);/);
  assert.match(app, /addEventListener\('input', \(\) => \{\s*stopJudge\(\);/);
  assert.match(app, /if \(judgeRun\) \{\s*stopJudge\(\);\s*return;\s*\}/, 'a second press stops playback');
  const block = app.slice(app.indexOf('/* Judge demo */'), app.indexOf("q('judge-run').addEventListener"));
  assert.ok(block.length > 500);
  assert.doesNotMatch(block, /innerHTML|outerHTML|insertAdjacentHTML/);
  assert.match(block, /dt\.textContent = term;/);
  assert.match(block, /dd\.textContent = value;/);
});

test('the offline shell caches the judge module with the rest of the app', async () => {
  const worker = await read('sw.js');
  const names = (await readdir(new URL('src/', root))).filter(name => name.endsWith('.js'));
  assert.ok(names.includes('judge.js'));
  for (const name of names) assert.ok(worker.includes(`'src/${name}'`), `sw.js shells src/${name}`);
  for (const name of ['index.html', 'styles.css']) assert.ok(worker.includes(`'${name}'`), name);
});

test('shipped judge demo source contains no em or en dash characters', async () => {
  for (const name of ['src/judge.js']) {
    assert.doesNotMatch(await read(name), /[\u2013\u2014]/, name);
  }
});
