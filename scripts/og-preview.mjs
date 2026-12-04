// Renders the social preview card (docs/og-preview.png, 1200 x 630) with headless Chrome.
// Node stdlib only. Usage: node scripts/og-preview.mjs
// Env: CHROME_PATH points at a Chrome or Chromium binary when it is not in the default location.
// On macOS, keep the render off the foreground:
//   taskpolicy -c background nice -n 15 node scripts/og-preview.mjs
//
// The card markup below is served on 127.0.0.1, captured at 2x device scale and box filtered
// down to 1200 x 630, so the PNG depends only on this file, the installed fonts and the Chrome
// build. A throwaway Chrome profile in one temp folder is removed on exit, together with the
// local server, whether the run succeeds or fails.

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { inflateSync, deflateSync } from 'node:zlib';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUTPUT = join(ROOT, 'docs', 'og-preview.png');
const WIDTH = 1200;
const HEIGHT = 630;
const SCALE = 2;

const CARD = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>ColdChainGuard preview card</title>
<style>
  html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; }
  body { background: #f1eddf; color: #173430; font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", Arial, sans-serif; }
  .mono { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
  .card { position: relative; box-sizing: border-box; width: 1200px; height: 630px; padding: 56px 72px; display: flex; flex-direction: column; }
  h1 { margin: 0; max-width: 620px; font-size: 108px; line-height: 1.02; font-weight: 800; letter-spacing: -0.045em; }
  h1 span { display: block; white-space: nowrap; }
  h1 em { font-style: normal; color: #14604a; }
  .cases { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; width: 600px; margin-top: 44px; }
  .case { box-sizing: border-box; display: flex; flex-direction: column; padding: 14px 16px; border: 1.5px solid #c3c9b8; border-radius: 14px; background: #faf7ec; }
  .case strong { display: block; font-size: 19px; line-height: 1.2; }
  .case span { display: block; margin-top: auto; padding-top: 8px; font-size: 15px; color: #48594f; }
  .chips { display: flex; flex-wrap: wrap; gap: 12px; margin-top: auto; max-width: 624px; }
  .chip { padding: 10px 18px; border: 1.5px solid #c3c9b8; border-radius: 999px; background: #faf7ec; color: #14604a; font-size: 20px; font-weight: 650; }
  .brand { display: flex; align-items: center; gap: 16px; margin-top: 28px; }
  .brand svg { display: block; }
  .brand .name { font-size: 34px; font-weight: 800; letter-spacing: -0.02em; }
  .url { margin-left: auto; font: 500 22px ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #48594f; }
  .art { position: absolute; left: 704px; top: 56px; width: 424px; height: 440px; }
</style>
</head>
<body>
<svg class="art" viewBox="0 0 424 440" aria-hidden="true">
  <rect x="1" y="1" width="422" height="438" rx="20" fill="#102a29" stroke="#27463f" stroke-width="2"/>
  <g transform="translate(28 22) scale(0.72)">
    <rect width="64" height="64" rx="10" fill="#173430"/>
    <g fill="none" stroke="#f1eddf" stroke-width="3" stroke-linecap="round">
      <path d="M28 40V14a4 4 0 0 1 8 0v26"/>
      <path d="M41 17h7M41 25h5M41 33h7"/>
    </g>
    <path d="M32 46V29" stroke="#ff9179" stroke-width="4.5" stroke-linecap="round"/>
    <circle cx="32" cy="47" r="8" fill="#ff9179"/>
  </g>
  <text x="392" y="52" text-anchor="end" class="mono" font-size="14" fill="#90e5bb">2 to 8 C target band</text>
  <rect x="64" y="177.8" width="308" height="61.1" fill="#90e5bb" opacity="0.14"/>
  <path d="M64 177.8H372" stroke="#90e5bb" stroke-width="1.5" opacity="0.55"/>
  <path d="M64 238.9H372" stroke="#90e5bb" stroke-width="1.5" opacity="0.55"/>
  <path d="M64 264.3H372" stroke="#ff9179" stroke-width="2" stroke-dasharray="6 6" opacity="0.75"/>
  <g class="mono" font-size="13" fill="#9fb3a8">
    <text x="52" y="177.8" dy="4" text-anchor="end">8</text>
    <text x="52" y="238.9" dy="4" text-anchor="end">2</text>
    <text x="52" y="264.3" dy="4" text-anchor="end">-0.5</text>
  </g>
  <path d="M64.0 212.4L66.1 211.3L68.3 211.5L70.4 212.7L72.6 213.6L74.7 212.9L76.8 211.6L79.0 211.0L81.1 211.9L83.3 213.1L85.4 213.1L87.5 211.9L89.7 210.7L91.8 211.0L93.9 212.2L96.1 212.9L98.2 212.1L100.4 210.7L102.5 210.2L104.6 211.1L106.8 212.3L108.9 212.2L111.1 210.9L113.2 209.8L115.3 210.1L117.5 211.4L119.6 212.0L121.8 211.1L123.9 209.8L126.0 209.4L128.2 210.5L130.3 211.6L132.4 211.4L134.6 210.1L136.7 209.2L138.9 209.7L141.0 211.0L143.1 210.9L145.3 208.0L147.4 203.6L149.6 199.4L151.7 195.8L153.8 191.5L156.0 185.6L158.1 178.4L160.3 171.7L162.4 166.6L164.5 162.6L166.7 158.3L168.8 153.3L170.9 149.0L173.1 146.9L175.2 147.4L177.4 147.9L179.5 146.2L181.6 142.8L183.8 139.4L185.9 136.8L188.1 134.5L190.2 131.0L192.3 126.0L194.5 120.8L196.6 117.0L198.8 114.7L200.9 112.4L203.0 109.2L205.2 105.8L207.3 103.8L209.4 104.1L211.6 105.4L213.7 105.8L215.9 104.9L218.0 104.0L220.1 104.5L222.3 106.2L224.4 107.4L226.6 107.3L228.7 106.4L230.8 106.4L233.0 107.7L235.1 109.4L237.3 110.0L239.4 109.2L241.5 108.5L243.7 109.1L245.8 110.7L247.9 111.7L250.1 111.1L252.2 109.9L254.4 110.0L256.5 112.6L258.6 116.4L260.8 119.8L262.9 122.5L265.1 125.9L267.2 130.9L269.3 137.1L271.5 142.6L273.6 146.6L275.8 149.7L277.9 153.3L280.0 157.6L282.2 161.4L284.3 162.9L286.4 162.3L288.6 163.7L290.7 170.6L292.9 180.9L295.0 191.7L297.1 201.2L299.3 208.9L301.4 215.0L303.6 218.5L305.7 224.5L307.8 236.3L310.0 250.7L312.1 265.6L314.3 278.2L316.4 284.4L318.5 285.3L320.7 285.4L322.8 285.3L324.9 286.2L327.1 287.8L329.2 284.3L331.4 273.2L333.5 258.9L335.6 247.3L337.8 243.4L339.9 243.6L342.1 240.9L344.2 235.5L346.3 229.2L348.5 224.2L350.6 221.0L352.8 218.8L354.9 217.3L357.0 215.8L359.2 214.8L361.3 215.1L363.4 215.8L365.6 215.5L367.7 214.0L369.9 212.5L372.0 212.5" fill="none" stroke="#ff9179" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M64.0 214.4L66.1 213.3L68.3 213.3L70.4 214.3L72.6 214.8L74.7 213.7L76.8 211.8L79.0 210.7L81.1 211.0L83.3 211.6L85.4 210.9L87.5 209.0L89.7 207.2L91.8 206.7L93.9 207.3L96.1 207.3L98.2 205.9L100.4 204.0L102.5 203.0L104.6 203.4L106.8 204.2L108.9 203.8L111.1 202.3L113.2 201.1L115.3 201.5L117.5 202.9L119.6 203.8L121.8 203.4L123.9 202.7L126.0 203.0L128.2 204.9L130.3 206.9L132.4 207.7L134.6 207.4L136.7 207.5L138.9 209.1L141.0 211.5L143.1 213.2L145.3 213.4L147.4 213.1L149.6 213.9L151.7 216.0L153.8 218.0L156.0 218.5L158.1 217.9L160.3 217.6L162.4 218.6L164.5 220.2L166.7 220.7L168.8 219.7L170.9 218.3L173.1 217.9L175.2 218.7L177.4 219.2L179.5 218.3L181.6 216.3L183.8 214.9L185.9 214.8L188.1 215.4L190.2 214.9L192.3 213.1L194.5 211.0L196.6 210.3L198.8 210.7L200.9 210.9L203.0 209.8L205.2 207.8L207.3 206.6L209.4 206.9L211.6 207.8L213.7 207.7L215.9 206.4L218.0 205.2L220.1 205.4L222.3 206.9L224.4 208.0L226.6 207.8L228.7 206.9L230.8 206.8L233.0 208.3L235.1 210.2L237.3 210.9L239.4 210.5L241.5 210.1L243.7 211.0L245.8 213.0L247.9 214.5L250.1 214.5L252.2 213.8L254.4 214.0L256.5 215.5L258.6 217.3L260.8 217.7L262.9 216.9L265.1 216.1L267.2 216.7L269.3 218.0L271.5 218.7L273.6 217.7L275.8 216.1L277.9 215.3L280.0 215.8L282.2 216.3L284.3 215.6L286.4 213.5L288.6 211.8L290.7 211.4L292.9 211.9L295.0 211.6L297.1 209.9L299.3 207.7L301.4 206.6L303.6 206.9L305.7 207.3L307.8 206.4L310.0 204.5L312.1 203.1L314.3 203.2L316.4 204.2L318.5 204.5L320.7 203.5L322.8 202.3L324.9 202.4L327.1 203.8L329.2 205.2L331.4 205.4L333.5 204.5L335.6 204.3L337.8 205.6L339.9 207.6L342.1 208.6L344.2 208.3L346.3 207.8L348.5 208.5L350.6 210.4L352.8 212.1L354.9 212.3L357.0 211.6L359.2 211.5L361.3 212.7L363.4 214.5L365.6 215.1L367.7 214.3L369.9 213.3L372.0 213.5" fill="none" stroke="#90e5bb" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M64 300H372" stroke="#27463f" stroke-width="1.5"/>
  <g class="mono" font-size="13" fill="#9fb3a8">
    <text x="64" y="322">0 h</text>
    <text x="166.7" y="322" text-anchor="middle">24 h</text>
    <text x="269.3" y="322" text-anchor="middle">48 h</text>
    <text x="372" y="322" text-anchor="end">72 h</text>
  </g>
  <path d="M24 348H400" stroke="#27463f" stroke-width="1.5"/>
  <g class="mono" font-size="14">
    <rect x="24" y="380" width="30" height="5" rx="2.5" fill="#ff9179"/>
    <text x="64" y="386" fill="#e7e1cd">Unmanaged</text>
    <rect x="204" y="380" width="30" height="5" rx="2.5" fill="#90e5bb"/>
    <text x="244" y="386" fill="#e7e1cd">Optimized</text>
  </g>
</svg>
<main class="card">
  <h1><span>ColdChain</span><span><em>Guard</em></span></h1>
  <div class="cases" aria-hidden="true">
    <div class="case"><strong>Monsoon outage</strong><span>48 h outage</span></div>
    <div class="case"><strong>Heat dome blackout</strong><span>42 C peak</span></div>
    <div class="case"><strong>Outreach carrier</strong><span>Passive carrier</span></div>
  </div>
  <div class="chips">
    <span class="chip">72-hour trace</span>
    <span class="chip">Lot ledger</span>
    <span class="chip">Carrier comparator</span>
  </div>
  <div class="brand">
    <svg viewBox="0 0 64 64" width="46" height="46" aria-hidden="true">
      <rect width="64" height="64" rx="10" fill="#102a29"/>
      <g fill="none" stroke="#f1eddf" stroke-width="3" stroke-linecap="round">
        <path d="M28 40V14a4 4 0 0 1 8 0v26"/>
        <path d="M41 17h7M41 25h5M41 33h7"/>
      </g>
      <path d="M32 46V29" stroke="#ff9179" stroke-width="4.5" stroke-linecap="round"/>
      <circle cx="32" cy="47" r="8" fill="#ff9179"/>
    </svg>
    <span class="name">ColdChainGuard</span>
    <span class="url">aariv.xyz/coldchainguard</span>
  </div>
</main>
</body>
</html>`;

/* ---------- PNG codec (8 bit RGB and RGBA, no interlacing) ---------- */

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG file');
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  for (let offset = 8; offset + 12 <= buf.length;) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (crc32(buf.subarray(offset + 4, offset + 8 + length)) !== buf.readUInt32BE(offset + 8 + length)) {
      throw new Error(`corrupt ${type} chunk`);
    }
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const depth = data[8];
      const colorType = data[9];
      if (depth !== 8 || (colorType !== 2 && colorType !== 6)) throw new Error(`unsupported PNG format: depth ${depth}, type ${colorType}`);
      if (data[10] !== 0 || data[11] !== 0 || data[12] !== 0) throw new Error('unsupported PNG compression, filter or interlace');
      channels = colorType === 2 ? 3 : 4;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[pos];
    pos += 1;
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    const prior = y ? pixels.subarray((y - 1) * stride, y * stride) : null;
    raw.copy(row, 0, pos, pos + stride);
    pos += stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? row[x - channels] : 0;
      const up = prior ? prior[x] : 0;
      const corner = prior && x >= channels ? prior[x - channels] : 0;
      if (filter === 1) row[x] = (row[x] + left) & 0xff;
      else if (filter === 2) row[x] = (row[x] + up) & 0xff;
      else if (filter === 3) row[x] = (row[x] + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) row[x] = (row[x] + paeth(left, up, corner)) & 0xff;
      else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`);
    }
  }
  return { width, height, channels, pixels };
}

function encodePng({ width, height, channels, pixels }) {
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = channels === 3 ? 2 : 6;
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* Averages each SCALE x SCALE block. Colors are weighted by alpha so transparent edges stay clean. */
function downsample(image) {
  const { channels, pixels } = image;
  const width = image.width / SCALE;
  const height = image.height / SCALE;
  const opaque = channels === 3 || !pixels.some((v, i) => i % 4 === 3 && v !== 255);
  const outChannels = opaque ? 3 : 4;
  const out = Buffer.alloc(width * height * outChannels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dy = 0; dy < SCALE; dy += 1) {
        for (let dx = 0; dx < SCALE; dx += 1) {
          const i = ((y * SCALE + dy) * image.width + x * SCALE + dx) * channels;
          const alpha = channels === 4 ? pixels[i + 3] : 255;
          r += pixels[i] * alpha;
          g += pixels[i + 1] * alpha;
          b += pixels[i + 2] * alpha;
          a += alpha;
        }
      }
      const o = (y * width + x) * outChannels;
      out[o] = Math.round(r / a);
      out[o + 1] = Math.round(g / a);
      out[o + 2] = Math.round(b / a);
      if (outChannels === 4) out[o + 3] = Math.round(a / (SCALE * SCALE));
    }
  }
  return { width, height, channels: outChannels, pixels: out };
}

/* ---------- Capture ---------- */

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Chrome not found; set CHROME_PATH to a Chrome or Chromium binary');
  return found;
}

function serveCard(html) {
  const body = Buffer.from(html, 'utf8');
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-length': body.length });
    res.end(body);
  });
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolvePromise({ server, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

function capture(url, workDir) {
  const shot = join(workDir, 'capture.png');
  const args = [
    '--headless=new',
    `--user-data-dir=${join(workDir, 'profile')}`,
    `--screenshot=${shot}`,
    `--window-size=${WIDTH},${HEIGHT}`,
    `--force-device-scale-factor=${SCALE}`,
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-component-update',
    '--metrics-recording-only',
    '--mute-audio',
    '--lang=en-US',
    '--virtual-time-budget=2000',
    '--run-all-compositor-stages-before-draw',
    url,
  ];
  return new Promise((resolvePromise, reject) => {
    const chrome = spawn(findChrome(), args, { stdio: 'ignore' });
    const timer = setTimeout(() => {
      chrome.kill('SIGKILL');
      reject(new Error('Chrome capture timed out'));
    }, 60000);
    chrome.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    chrome.once('exit', (code) => {
      clearTimeout(timer);
      if (code === 0 && existsSync(shot)) resolvePromise(readFileSync(shot));
      else reject(new Error(`Chrome capture failed (exit ${code})`));
    });
  });
}

async function main() {
  const workDir = mkdtempSync(join(tmpdir(), 'og-preview-'));
  let handle = null;
  try {
    handle = await serveCard(CARD);
    const shot = await capture(handle.url, workDir);
    const image = decodePng(shot);
    if (image.width !== WIDTH * SCALE || image.height !== HEIGHT * SCALE) {
      throw new Error(`captured ${image.width}x${image.height}, expected ${WIDTH * SCALE}x${HEIGHT * SCALE}`);
    }
    const png = encodePng(downsample(image));
    mkdirSync(dirname(OUTPUT), { recursive: true });
    writeFileSync(OUTPUT, png);
    console.log(`${OUTPUT} ${WIDTH}x${HEIGHT} ${png.length} bytes sha256 ${createHash('sha256').update(png).digest('hex')}`);
  } finally {
    if (handle) {
      handle.server.closeAllConnections();
      await new Promise((done) => handle.server.close(done));
    }
    rmSync(workDir, { recursive: true, force: true });
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => process.exit(130));
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
