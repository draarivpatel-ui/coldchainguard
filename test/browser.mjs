import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { serve } from '../scripts/serve.mjs';
import { verifyAudit } from '../src/exports.js';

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
  const shot = async path => {
    await evaluate('window.scrollTo(0, 0); document.fonts.ready.then(() => true)');
    await pause(220);
    const result = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(new URL(`../docs/${path}`, import.meta.url), Buffer.from(result.data, 'base64'));
  };

  for (const [width, height] of [[1280, 800], [390, 844]]) {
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
    if (width === 1280) await shot('desktop.png');

    await click('label:has(input[value="outreach"])');
    assert.equal(await evaluate(`document.querySelector('#outage').disabled`), true);
    assert.match(await evaluate(`document.querySelector('#lots').textContent`), /Freeze alarm at h/);
    if (width === 1280) await shot('excursion.png');
    await click('label:has(input[value="dome"])');
    assert.match(await evaluate(`document.querySelector('#decision').textContent`), /Emergency/);
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));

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

  await until(() => evaluate(`navigator.serviceWorker.controller?.scriptURL.endsWith('/coldchainguard/sw.js')`),
    Boolean, 'offline service worker');
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await navigate(url + '?offline-reload=1');
  assert.equal(await evaluate(`navigator.onLine`), false);
  assert.match(await evaluate(`document.querySelector('#decision').textContent`), /avoid both/);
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
