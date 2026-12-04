import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { serve } from '../scripts/serve.mjs';
import { verifyAudit } from '../src/exports.js';
import { verifyCertificate } from '../src/certificate.js';

async function until(read, predicate, label, ms = 8000) {
  const end = Date.now() + ms;
  let last;
  do {
    try {
      const current = await read();
      if (predicate(current)) return current;
    } catch (error) { last = error; }
    await pause(100);
  } while (Date.now() < end);
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}

async function connect(url) {
  const ws = new WebSocket(url);
  const pending = new Map();
  const listeners = new Map();
  let id = 0;
  ws.addEventListener('message', ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const request = pending.get(m.id);
      if (request) {
        pending.delete(m.id);
        clearTimeout(request.timer);
        if (m.error) request.reject(new Error(`${request.name}: ${m.error.message}`));
        else request.resolve(m.result);
      }
    } else {
      for (const listener of listeners.get(m.method) ?? []) listener(m.params);
    }
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const send = (name, params = {}) => new Promise((resolve, reject) => {
    const key = ++id;
    const timer = setTimeout(() => {
      pending.delete(key);
      reject(new Error(`CDP timed out: ${name}`));
    }, 12000);
    pending.set(key, { timer, resolve, reject, name });
    ws.send(JSON.stringify({ id: key, method: name, params }));
  });
  return {
    send, close: () => ws.close(),
    on: (name, listener) => listeners.set(name, [...(listeners.get(name) ?? []), listener])
  };
}

function pages(pdf) {
  return [...Buffer.from(pdf, 'base64').toString('latin1').matchAll(/\/Type\s*\/Page\b/g)].length;
}

const chromeBin = process.env.CHROME_BIN || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const directory = await mkdtemp(join(tmpdir(), 'coldchainguard-chrome-'));
const { server, url } = await serve();
const chrome = spawn(chromeBin, [
  '--headless=new', '--mute-audio', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--disable-domain-reliability', '--remote-debugging-port=0', `--user-data-dir=${directory}`, 'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] });
let startError;
let chromeLog = '';
chrome.stderr.on('data', data => { chromeLog = (chromeLog + data).slice(-6000); });
chrome.on('error', error => { startError = error; });
let cdp;
try {
  const targets = await until(async () => {
    const p = (await readFile(join(directory, 'DevToolsActivePort'), 'utf8')).split('\n')[0];
    return (await fetch(`http://127.0.0.1:${p}/json/list`)).json();
  }, value => value.some(t => t.type === 'page'), 'Chrome debugging target');
  cdp = await connect(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  const issues = { console: [], page: [], external: [], http: [] };
  const origin = new URL(url).origin;
  cdp.on('Runtime.consoleAPICalled', event => {
    if (event.type === 'error') issues.console.push(event.args.map(arg => arg.description ?? arg.value));
  });
  cdp.on('Runtime.exceptionThrown', event => issues.page.push(event.exceptionDetails.exception?.description));
  cdp.on('Log.entryAdded', ({ entry }) => { if (entry.level === 'error') issues.console.push(entry.text); });
  cdp.on('Network.requestWillBeSent', ({ request }) => {
    if (/^https?:/.test(request.url) && !request.url.startsWith(origin + '/')) issues.external.push(request.url);
  });
  cdp.on('Network.responseReceived', ({ response }) => {
    if (response.status >= 400) issues.http.push([response.status, response.url]);
  });
  const { send } = cdp;
  await Promise.all(['Runtime', 'Log', 'Network', 'Page', 'DOM'].map(domain => send(`${domain}.enable`)));
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const navigate = async url => {
    const oldPage = await evaluate('performance.timeOrigin');
    const navigation = await send('Page.navigate', { url });
    assert.ok(!navigation.errorText, navigation.errorText);
    await until(() => evaluate(`[
      performance.timeOrigin, location.href, document.querySelectorAll('#lots .lot').length
    ]`), ([time, current, count]) => time !== oldPage && current === url && count === 7, 'new workbench rendered');
  };
  const click = async selector => {
    const point = await evaluate(`(() => {
      const e = document.querySelector(${JSON.stringify(selector)});
      e.scrollIntoView({block:'center'});
      const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      return {x,y,hit:e.contains(document.elementFromPoint(x,y))};
    })()`);
    assert.ok(point.hit, `pointer cannot reach ${selector}`);
    const { x, y } = point;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  const switchLanguage = value => evaluate(`(() => {
    const select = document.querySelector('#language'); select.value = '${value}';
    select.dispatchEvent(new Event('change', {bubbles:true}));
    return document.querySelector('#print-sheet').lang;
  })()`);
  // The judge proof card beside the plan comparison it has to agree with.
  const proof = () => evaluate(`(() => {
    const rows = document.querySelectorAll('#metrics > div');
    return {
      button: document.querySelector('#judge-run').textContent,
      status: document.querySelector('#judge-status').textContent,
      verdict: document.querySelector('#judge-verdict').textContent,
      risk: document.querySelector('#judge-verdict').classList.contains('risk'),
      shown: !document.querySelector('#judge-body').hidden,
      tiles: Array.from(document.querySelectorAll('#judge-tiles > div'), tile => [
        tile.querySelector('dt').textContent, tile.querySelector('dd').textContent]),
      scenario: document.querySelector('input[name="scenario"]:checked').value,
      bench: {
        hold: rows[1].querySelectorAll('dd span')[0].textContent.trim(),
        optimized: rows[1].querySelector('dd strong').textContent.trim(),
        doses: rows[0].querySelectorAll('dd span')[2].textContent.replace(/\\D/g, '')
      }
    };
  })()`);
  // Without a selector the capture is the top of the page. With one it is the
  // whole element, even where that element is taller than the viewport.
  const shot = async (path, selector) => {
    const region = `(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: 0, y: r.top + scrollY, width: document.documentElement.clientWidth, height: Math.ceil(r.height), scale: 1 };
    })()`;
    await evaluate(selector ? `document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'start' })`
      : 'window.scrollTo(0, 0)');
    await evaluate('document.fonts.ready.then(() => true)');
    await pause(220);
    const clip = selector ? await evaluate(region) : undefined;
    const result = await send('Page.captureScreenshot', clip
      ? { format: 'png', clip, captureBeyondViewport: true } : { format: 'png' });
    await writeFile(new URL(`../docs/${path}`, import.meta.url), Buffer.from(result.data, 'base64'));
  };

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 });
    await navigate(url);
    const geometry = await evaluate(`(() => ({
      viewport: innerWidth, scroll: document.documentElement.scrollWidth,
      title: document.querySelector('h1').textContent.trim(),
      chart: document.querySelector('#chart svg').getBoundingClientRect().width
    }))()`);
    assert.equal(geometry.title, 'ColdChainGuard');
    assert.equal(geometry.viewport, width);
    assert.ok(geometry.scroll <= width && geometry.chart > 275, JSON.stringify(geometry));
    const faces = await evaluate(`document.fonts.ready.then(() => Array.from(document.fonts, f =>
      [f.family.replaceAll('"', ''), f.status]).sort())`);
    assert.deepEqual(faces, [['Barlow Condensed', 'loaded'], ['Source Sans 3', 'loaded']]);
    assert.match(await evaluate(`document.querySelector('#decision').textContent`), /avoid both/);
    const unlabelled = await evaluate(`Array.from(document.querySelectorAll('input, select, textarea'))
      .filter(e => !(e.labels && e.labels.length) && !e.getAttribute('aria-label')
        && !e.getAttribute('aria-labelledby')).map(e => e.id)`);
    assert.deepEqual(unlabelled, []);

    const routePanel = await evaluate(`(() => ({
      rows: document.querySelectorAll('#rt-body tr').length,
      svg: !!document.querySelector('#rt-chart svg'),
      legs: document.querySelectorAll('#rt-chart .leg-text').length,
      wear: document.querySelectorAll('#rt-chart .wear-base, #rt-chart .wear-best').length,
      metrics: document.querySelectorAll('#rt-metrics div').length
    }))()`);
    assert.deepEqual(routePanel, { rows: 6, svg: true, legs: 5, wear: 2, metrics: 5 });
    assert.match(await evaluate(`document.querySelector('#rt-link').value`), /#ccg=heatwave\.b500\.a0\.h16\.cpcm5$/);
    if (width === 1440) {
      await shot('comparator.png', 'section[aria-labelledby="route-title"]');
      await click('[data-route-carrier="pqskit"]');
      assert.equal(await evaluate(`document.querySelector('#rt-carrier').value`), 'pqskit');
      assert.equal(await evaluate(`document.querySelector('#rt-body tr.chosen [data-route-carrier]').dataset.routeCarrier`), 'pqskit');
      await click('label:has(input[name="route-scenario"][value="freeze"])');
      await evaluate(`(() => { const s = document.querySelector('#rt-carrier');
        s.value = 'iceguard'; s.dispatchEvent(new Event('input', {bubbles:true})); })()`);
      assert.match(await evaluate(`document.querySelector('#rt-verdict').textContent`), /clear both/);
      assert.match(await evaluate(`document.querySelector('#rt-body tr.baseline').textContent`), /alert/);
      await click('label:has(input[name="route-scenario"][value="heatwave"])');
      await evaluate(`(() => { const s = document.querySelector('#rt-carrier');
        s.value = 'pcm5'; s.dispatchEvent(new Event('input', {bubbles:true})); })()`);
    }

    if (width === 1440) await shot('desktop.png');

    if (width === 390) {
      // One press starts the demo, and touching a preset hands control back.
      await click('#judge-run');
      const started = await until(proof, v => v.status === 'Incident 1 of 3. Monsoon outage.', 'judge demo starts on a phone');
      assert.equal(started.button, 'Stop demo');
      assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
    }
    await click('label:has(input[value="outreach"])');
    if (width === 390) {
      const stopped = await proof();
      assert.equal(stopped.button, 'Run 30s Judge Demo');
      assert.match(stopped.status, /Demo stopped before the summary/);
    }
    assert.equal(await evaluate(`document.querySelector('#outage').disabled`), true);
    assert.match(await evaluate(`document.querySelector('#lots').textContent`), /Freeze alarm at h/);
    if (width === 1440) await shot('excursion.png', 'main > .bench');
    await click('#hard-case');
    assert.equal(await evaluate(`document.querySelector('input[name="scenario"][value="dome"]').checked`), true);
    assert.match(await evaluate(`document.querySelector('#decision').textContent`), /Emergency/);
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));

    if (width === 1440) {
      // The full thirty second run, checked against the plan comparison it drives.
      await click('#judge-run');
      const first = await until(proof, v => v.status === 'Incident 1 of 3. Monsoon outage.', 'judge demo first incident');
      assert.equal(first.button, 'Stop demo');
      assert.equal(first.scenario, 'monsoon');
      assert.equal(first.shown, true);
      assert.equal(first.risk, false);
      assert.equal(first.tiles.length, 5);
      assert.equal(first.tiles[0][1], `${first.bench.hold} to ${first.bench.optimized} of ${first.bench.doses}`);
      const replayed = [];
      let last;
      for (const status of ['Incident 2 of 3. Outreach carrier.', 'Incident 3 of 3. Heat dome blackout.']) {
        last = await until(proof, v => v.status === status, status, 15000);
        replayed.push(last.scenario);
        assert.equal(last.tiles[0][1], `${last.bench.hold} to ${last.bench.optimized} of ${last.bench.doses}`);
      }
      assert.deepEqual(replayed, ['outreach', 'dome']);
      assert.equal(last.risk, true);
      assert.match(last.verdict, /Emergency/);
      const done = await until(proof, v => v.status.startsWith('3 incidents replayed in'), 'judge demo summary', 15000);
      assert.equal(done.button, 'Run 30s Judge Demo');
      assert.equal(done.scenario, 'dome');
      assert.match(done.status, /in 30 s on the model that drives this page\.$/);
      assert.equal(done.tiles[2][1], `Heat dome blackout, ${last.tiles[0][1].split(' to ')[1]} doses`);
      assert.match(await evaluate(`document.querySelector('#decision').textContent`), /Emergency/);
      await shot('judge-proof.png', '.judge');
    }

    for (const language of ['en', 'es']) {
      assert.equal(await switchLanguage(language), language);
      const title = await evaluate(`document.querySelector('#print-sheet h1').textContent`);
      assert.match(title, language === 'en' ? /exercise action sheet/ : /simulacro de cadena de frío/);
      await send('Emulation.setEmulatedMedia', { media: 'print' });
      const contents = await evaluate(`[
        getComputedStyle(document.querySelector('main')).display,
        getComputedStyle(document.querySelector('#print-sheet')).display,
        document.querySelectorAll('#print-sheet tbody tr').length
      ]`);
      assert.deepEqual(contents, ['none', 'block', 7]);
      const { data } = await send('Page.printToPDF', { preferCSSPageSize: true, printBackground: false });
      assert.equal(pages(data), 1, `${width} ${language} print page count`);
      await send('Emulation.setEmulatedMedia', { media: 'screen' });
    }
    console.log(`${width}x${height} verified; no horizontal overflow, English and Spanish each print one page`);
  }

  const before = await evaluate(`document.querySelector('#cursor').textContent`);
  await evaluate(`document.querySelector('#hour').focus()`);
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  }
  assert.notEqual(await evaluate(`document.querySelector('#cursor').textContent`), before);
  await click('#transfer');
  assert.equal(await evaluate(`document.querySelector('#transfer').checked`), false);
  await click('#reset');
  assert.equal(await evaluate(`document.querySelector('#transfer').checked`), true);
  for (const extension of ['ics', 'csv', 'json']) {
    await click(`[data-export="${extension}"]`);
    const name = `coldchainguard-dome.${extension}`;
    await until(() => readdir(directory), list => list.includes(name), name);
    const content = await readFile(join(directory, name), 'utf8');
    if (extension === 'json') assert.ok(await verifyAudit(JSON.parse(content)));
    if (extension === 'csv') assert.match(content, /"unmanaged","vvm_endpoint","OPV"/);
    if (extension === 'ics') assert.ok(content.includes('BEGIN:VALARM\r\n'));
  }
  const file = await send('DOM.getDocument');
  const fileNode = await send('DOM.querySelector', { nodeId: file.root.nodeId, selector: '#verify-file' });
  await send('DOM.setFileInputFiles', { nodeId: fileNode.nodeId, files: [join(directory, 'coldchainguard-dome.json')] });
  await until(() => evaluate(`document.querySelector('#export-status').textContent`), t => t.startsWith('Verified'), 'audit upload');

  await click('#seal');
  const handoff = await until(() => evaluate(`[
    document.querySelector('#sealed-link').value, document.querySelector('#sealed-key').value
  ]`), ([link, key]) => link.includes('#handoff=v1.') && key.length === 43, 'sealed link');
  await evaluate(`location.hash = new URL(${JSON.stringify(handoff[0])}).hash`);
  await until(() => evaluate(`!document.querySelector('#unseal-box').hidden`), Boolean, 'handoff entry');
  await evaluate(`document.querySelector('#open-key').value = ${JSON.stringify(handoff[1])}`);
  await click('#unseal');
  await until(() => evaluate(`document.querySelector('#opened').textContent`),
    t => t.includes('"exerciseOnly": true'), 'unsealed handoff');

  await click('label:has(input[name="route-scenario"][value="outage"])');
  assert.match(await evaluate(`document.querySelector('#rt-verdict').textContent`), /doses on modeled hold/);
  await evaluate(`(() => { const b = document.querySelector('#rt-budget');
    b.value = '100'; b.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('#rt-body tr'))
    .slice(1).map(tr => tr.cells[2].textContent)`), ['over cap', 'fits', 'over cap', 'over cap', 'over cap']);
  await evaluate(`(() => { const b = document.querySelector('#rt-budget');
    b.value = '500'; b.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  await evaluate(`(() => { const h = document.querySelector('#rt-hour');
    h.value = '48'; h.dispatchEvent(new Event('input', {bubbles:true})); })()`);
  assert.match(await evaluate(`document.querySelector('#rt-cursor').value`), /h 48\.00 .+ wear \d+% vs \d+%/);
  await click('#rt-bookmark');
  assert.match(await evaluate('location.hash'), /^#ccg=outage\.b500\.a0\.h16\.cpcm5$/);
  await send('Page.navigate', { url: url + '#ccg=freeze.b220.a-2.h20.ctelemetry' });
  await until(() => evaluate(`({
    sc: document.querySelector('input[name="route-scenario"]:checked')?.value,
    b: document.querySelector('#rt-budget').value,
    a: document.querySelector('#rt-shift').value,
    h: document.querySelector('#rt-hours').value,
    c: document.querySelector('#rt-carrier').value
  })`), v => v?.sc === 'freeze' && v.b === '220', 'preset applied from hash');
  assert.deepEqual(await evaluate(`({
    a: document.querySelector('#rt-shift').value, h: document.querySelector('#rt-hours').value,
    c: document.querySelector('#rt-carrier').value })`), { a: '-2', h: '20', c: 'telemetry' });
  console.log('Comparator presets, budget caps, wear timeline and preset link verified.');

  for (const extension of ['json', 'csv', 'md']) {
    await click(`[data-cert="${extension}"]`);
    const name = `coldchainguard-certificate-freeze.${extension}`;
    await until(() => readdir(directory), list => list.includes(name), name);
  }
  const certContent = await readFile(join(directory, 'coldchainguard-certificate-freeze.json'), 'utf8');
  assert.ok(await verifyCertificate(JSON.parse(certContent)));
  assert.match(await readFile(join(directory, 'coldchainguard-certificate-freeze.csv'), 'utf8'), /"freeze","coldbox"/);
  assert.match(await readFile(join(directory, 'coldchainguard-certificate-freeze.md'), 'utf8'), /SHA-256 [a-f0-9]{64}/);
  const tampered = JSON.parse(certContent);
  tampered.payload.options[0].preserved += 1;
  await writeFile(join(directory, 'cert-tampered.json'), JSON.stringify(tampered));
  const certDoc = await send('DOM.getDocument');
  const certNode = await send('DOM.querySelector', { nodeId: certDoc.root.nodeId, selector: '#cert-verify' });
  await send('DOM.setFileInputFiles', { nodeId: certNode.nodeId, files: [join(directory, 'coldchainguard-certificate-freeze.json')] });
  await until(() => evaluate(`document.querySelector('#export-status').textContent`),
    t => t.startsWith('Certificate verified'), 'certificate upload');
  await send('DOM.setFileInputFiles', { nodeId: certNode.nodeId, files: [join(directory, 'cert-tampered.json')] });
  await until(() => evaluate(`document.querySelector('#export-status').textContent`),
    t => t.startsWith('Certificate did not match'), 'tampered certificate');
  console.log('Signed certificate JSON, CSV and Markdown exports verified; tampered certificate rejected.');

  await click('#run-selftests');
  await until(() => evaluate(`document.querySelector('#selftest-status').textContent`),
    t => /(\d+) of \1 self-tests passed/.test(t), 'self-test panel');
  assert.equal(await evaluate(`document.querySelectorAll('#selftest-list li.fail').length`), 0);
  const passedCount = await evaluate(`document.querySelectorAll('#selftest-list li.pass').length`);
  console.log(`In-page self-test runner: ${passedCount} passed, 0 failed.`);

  await until(() => evaluate(`navigator.serviceWorker.controller?.scriptURL.endsWith('/coldchainguard/sw.js')`),
    Boolean, 'offline service worker');
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await navigate(url + '?offline-reload=1');
  assert.equal(await evaluate(`navigator.onLine`), false);
  assert.match(await evaluate(`document.querySelector('#decision').textContent`), /avoid both/);
  assert.equal(await evaluate(`document.querySelectorAll('#rt-body tr').length`), 6);
  assert.ok(await evaluate(`!!document.querySelector('#rt-chart svg')`));
  assert.deepEqual(issues, { console: [], page: [], external: [], http: [] });
  console.log('Offline reload, keyboard inspection, controls, exports, local verification and sealed handoff passed.');
  console.log('0 console errors, 0 page errors, 0 external page requests, 0 HTTP errors.');
} catch (error) {
  console.error(startError ?? error);
  if (!cdp) console.error(chromeLog);
  process.exitCode = 1;
} finally {
  cdp?.close();
  const done = chrome.exitCode !== null || chrome.signalCode !== null || !chrome.pid ? null : once(chrome, 'exit');
  chrome.kill();
  if (done) await done;
  server.closeAllConnections();
  server.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
