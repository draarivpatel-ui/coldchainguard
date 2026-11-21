import { readFile, stat } from 'node:fs/promises';
import { verifyAudit } from '../src/exports.js';

try {
  if (process.argv.length !== 3) throw new Error('Usage: npm run verify -- audit.json');
  const path = process.argv[2];
  if ((await stat(path)).size > 2_000_000) throw new Error('Audit file exceeds 2 MB');
  if (!await verifyAudit(JSON.parse(await readFile(path, 'utf8')))) throw new Error('Audit did not match');
  console.log('Audit verified: digest and deterministic simulation match.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
