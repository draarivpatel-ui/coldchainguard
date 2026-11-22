import { MODEL, simulate } from './model.js';

const encoder = new TextEncoder();
const CONTEXT = encoder.encode('coldchainguard-handoff/1');

export function canonical(x) {
  if (x === null || ['string', 'boolean'].includes(typeof x)) return JSON.stringify(x);
  if (typeof x === 'number' && Number.isFinite(x)) return JSON.stringify(x);
  if (Array.isArray(x)) return `[${Array.from(x, canonical).join(',')}]`;
  if (typeof x === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(x))) {
    return `{${Object.keys(x).sort().map(k => `${JSON.stringify(k)}:${canonical(x[k])}`).join(',')}}`;
  }
  throw new TypeError('Not a canonical JSON value');
}

export async function sha256(s) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(s))),
    n => n.toString(16).padStart(2, '0')).join('');
}

export function auditValue(x) {
  // Quantize numerical outputs for reproducibility across JavaScript engines.
  if (typeof x === 'number') return Number(x.toFixed(8));
  if (Array.isArray(x)) return x.map(auditValue);
  if (x && typeof x === 'object') {
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, auditValue(v)]));
  }
  return x;
}

export async function makeAudit(result) {
  const payload = auditValue(result);
  return { payload, sha256: await sha256(canonical(payload)) };
}

export async function verifyAudit(bundle) {
  if (!bundle || typeof bundle !== 'object' || Object.keys(bundle).length !== 2 ||
      bundle.payload?.model !== MODEL || typeof bundle.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(bundle.sha256)) return false;
  try {
    const body = canonical(bundle.payload);
    return await sha256(body) === bundle.sha256 &&
      canonical(auditValue(simulate(bundle.payload.input))) === body;
  } catch {
    return false;
  }
}

export function csvCell(value) {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('Nonfinite field');
  let s = String(value);
  if (typeof value !== 'number' &&
      (/^[\s\u0000-\u001f]*[=+\-@\uff1d\uff0b\uff0d\uff20]/u.test(s) || /^ *[\t\r\n]/u.test(s))) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
}

export function excursionCsv(result) {
  const rows = [['scenario', 'plan', 'event', 'lot', 'start_h', 'end_h', 'duration_h']];
  const n = x => Number(x.toFixed(6));
  for (const [name, plan] of [['unmanaged', result.baseline], ['optimized', result.best]]) {
    for (const [event, intervals] of [['below_2c', plan.low], ['above_8c', plan.high],
      ['below_minus_0.5c', plan.freeze.events]]) {
      for (const { start, end, hours } of intervals) {
        rows.push([result.input.scenario, name, event, '', n(start), n(end), n(hours)]);
      }
    }
    for (const l of plan.lots) {
      for (const [event, hour] of [['vvm_endpoint', l.heatAt], ['freeze_alarm', l.freezeAt]]) {
        if (hour !== null) rows.push([result.input.scenario, name, event, l.name, n(hour), n(hour), 0]);
      }
    }
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function parseUtc(input) {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) {
    throw new RangeError('Enter a complete UTC start date and time');
  }
  const date = new Date(`${input}:00Z`);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 16) !== input ||
      date.getUTCFullYear() < 1) {
    throw new RangeError('Enter a valid UTC start date and time');
  }
  return date;
}

const stamp = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const escapeICS = s => s.replaceAll('\\', '\\\\').replace(/\r\n|\r|\n/g, '\\n')
  .replaceAll(',', '\\,').replaceAll(';', '\\;').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '');

export function foldICS(line) {
  let n = 0;
  let output = '';
  for (const char of line) {
    const len = encoder.encode(char).length;
    if (n + len > 75) { output += '\r\n '; n = 1; }
    output += char;
    n += len;
  }
  return output;
}

export async function checkInCalendar(result, start, created = new Date()) {
  const origin = parseUtc(start);
  const danger = Math.min(...result.best.lots.flatMap(l => [l.heatAt ?? 72, l.freezeAt ?? 72]));
  const hour = Math.max(0, Math.min(result.best.at ?? 6, result.emergency ? Math.floor(danger) : Infinity));
  const due = new Date(+origin + hour * 3600000);
  if (!Number.isFinite(+created) || due.getUTCFullYear() > 9999 || created.getUTCFullYear() > 9999 ||
      created.getUTCFullYear() < 1) throw new RangeError('Calendar export supports four-digit years');
  const title = result.emergency ? 'Synthetic cold-chain escalation check-in' : 'Synthetic cold-chain check-in';
  const description = `Fictional ${result.input.scenario} exercise; review hour ${hour}. Not for clinical use.`;
  const uid = (await sha256(canonical([result.input, start, hour]))).slice(0, 32);
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ColdChainGuard//Exercise Check-in//EN',
    'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${uid}@coldchainguard.invalid`,
    `DTSTAMP:${stamp(created)}`, `DTSTART:${stamp(due)}`,
    `SUMMARY:${escapeICS(title)}`, `DESCRIPTION:${escapeICS(description)}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', `DESCRIPTION:${escapeICS(title)}`,
    'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'
  ].map(foldICS).join('\r\n') + '\r\n';
}

const b64 = buffer => btoa(Array.from(new Uint8Array(buffer), v => String.fromCharCode(v)).join(''))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

function decode(str, max) {
  if (typeof str !== 'string' || str.length > max || !/^[A-Za-z0-9_-]+$/.test(str)) {
    throw new TypeError('Invalid handoff encoding');
  }
  const out = Uint8Array.from(atob(str.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  if (b64(out) !== str) throw new TypeError('Non-canonical handoff encoding');
  return out;
}

export function handoffSummary(result) {
  return { model: MODEL, exerciseOnly: true, input: result.input,
    baselineFlagged: result.baseline.flagged, optimizedFlagged: result.best.flagged,
    optimizedTransfer: result.best.at, emergency: result.emergency };
}

export async function sealHandoff(summary) {
  const data = encoder.encode(canonical(summary));
  if (data.length > 2048) throw new RangeError('Handoff is too long; use an audit file');
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: CONTEXT, tagLength: 128 }, key, data);
  return { fragment: `#handoff=v1.${b64(iv)}.${b64(cipher)}`, key: b64(raw) };
}

export async function openHandoff(fragment, keyText) {
  if (typeof fragment !== 'string' || fragment.length > 2800) throw new TypeError('Invalid handoff link');
  const match = /^#handoff=v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(fragment);
  if (!match) throw new TypeError('Invalid handoff link');
  const iv = decode(match[1], 16);
  const cipher = decode(match[2], 2752);
  const raw = decode(keyText, 43);
  if (iv.length !== 12 || raw.length !== 32 || cipher.length < 17) throw new TypeError('Invalid handoff dimensions');
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: CONTEXT, tagLength: 128 }, key, cipher);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
}
