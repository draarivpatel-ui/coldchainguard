import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';

const base = '/coldchainguard/';
const root = new URL('../', import.meta.url);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const route = /^(?:index\.html|styles\.css|sw\.js|icon\.svg|assets\/[a-z0-9-]+\.woff2|src\/[a-z0-9-]+\.js)$/;

export function serve(port = 0) {
  const server = createServer(async (req, res) => {
    const path = (req.url || '').split('?')[0];
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    if (path === '/' || path === base.slice(0, -1)) { res.writeHead(302, { Location: base }).end(); return; }
    const file = path === base ? 'index.html' : path.slice(base.length);
    if (!path.startsWith(base) || !route.test(file)) { res.writeHead(404).end(); return; }
    try {
      const data = await readFile(new URL(file, root));
      res.writeHead(200, { 'Content-Type': types[extname(file)], 'Content-Security-Policy': csp,
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Cache-Control': file === 'sw.js' ? 'no-cache' : 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve({ server, url: `http://127.0.0.1:${server.address().port}${base}` });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await serve(Number(process.env.PORT ?? 4173));
  console.log(url);
}
