import { meanKineticTemp, arithmeticMeanTemp } from './mkt.js';
import { sha256Hex } from './sha256.js';
import { compareRoutes, routeDefaults, assessRoute, vvmStage, legTempAt, ROUTE_LOTS,
  ROUTE_SCENARIOS, CARRIER_ORDER } from './route.js';
import { signCertificate, verifyCertificate, certificateCsv } from './certificate.js';
import { csvCell } from './exports.js';
import { encodePreset, decodePreset } from './bookmark.js';
import { heatIntegral } from './vvm.js';

const seg = (h0, h1, t0, t1 = t0) => ({ h0, h1, t0, t1 });
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

// Each entry runs synchronously in the browser panel and under node --test.
// A test passes when run() returns true; a throw counts as a failure.
export const SELF_TESTS = [
  { id: 'sha256-empty', name: 'SHA-256 FIPS 180-4 empty-message vector',
    run: () => sha256Hex('') ===
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
  { id: 'sha256-abc', name: 'SHA-256 FIPS 180-4 abc vector',
    run: () => sha256Hex('abc') ===
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' },
  { id: 'sha256-448bit', name: 'SHA-256 FIPS 180-4 448-bit vector',
    run: () => sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq') ===
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1' },
  { id: 'mkt-constant', name: 'MKT equals a constant trace temperature',
    run: () => near(meanKineticTemp([seg(0, 24, 5), seg(24, 72, 5)]), 5) &&
      near(meanKineticTemp([seg(0, 10, -3), seg(10, 30, -3)]), -3) },
  { id: 'mkt-jensen', name: 'Jensen inequality, MKT is at or above the mean',
    run: () => {
      const ramp = [seg(0, 12, 2), seg(12, 40, 2, 30), seg(40, 72, 30, 4)];
      const mkt = meanKineticTemp(ramp);
      const mean = arithmeticMeanTemp(ramp);
      return mkt > mean && mkt <= 30 && mkt >= 2;
    } },
  { id: 'vvm-monotone', name: 'VVM wear is monotone in time and temperature',
    run: () =>
      heatIntegral('VVM7', 8, 8, 4) < heatIntegral('VVM7', 8, 8, 8) &&
      heatIntegral('VVM7', 20, 20, 4) > heatIntegral('VVM7', 8, 8, 4) &&
      vvmStage(0.4) === 1 && vvmStage(0.6) === 2 && vvmStage(1) === 3 && vvmStage(1.3) === 4 },
  { id: 'freeze-invariant', name: 'A leg at or below 0 °C flags freeze-sensitive lots',
    run: () => {
      const segments = [seg(0, 12, 5), seg(12, 24, 5, -2), seg(24, 40, -2)];
      const a = assessRoute(segments, ROUTE_LOTS, 0.1);
      return a.freezeAlert && a.lots.every(l => !l.freezeSensitive || l.flagged);
    } },
  { id: 'freeze-guard', name: 'Conditioned freeze guard keeps the floor above 0 °C',
    run: () => {
      const cmp = compareRoutes({ ...routeDefaults('freeze'), carrier: 'iceguard' });
      const guard = cmp.options.find(o => o.key === 'iceguard');
      return cmp.baseline.freezeAlert && !guard.freezeAlert && guard.minT >= 0.5;
    } },
  { id: 'csv-escape', name: 'CSV neutralizes formula prefixes and quotes',
    run: () => csvCell('=1+1') === `"'=1+1"` && csvCell('a"b') === '"a""b"' },
  { id: 'cert-tamper', name: 'Certificate digest catches a changed row',
    run: () => {
      const cmp = compareRoutes(routeDefaults('heatwave'));
      const bundle = signCertificate(cmp);
      if (!verifyCertificate(bundle)) return false;
      bundle.payload.options[0].mktC += 5;
      return !verifyCertificate(bundle);
    } },
  { id: 'cert-replay', name: 'Certificate replay matches a recomputed comparison',
    run: () => verifyCertificate(signCertificate(compareRoutes(routeDefaults('outage')))) },
  { id: 'bookmark-roundtrip', name: 'Preset hash round-trips and rejects corruption',
    run: () => {
      const input = { scenario: 'freeze', budget: 320, shift: -3, hours: 20, carrier: 'iceguard' };
      const back = decodePreset(encodePreset(input));
      return JSON.stringify(back) === JSON.stringify(input) &&
        decodePreset('#ccg=freeze.b320.a-3.h20.ciceguard!') === null &&
        decodePreset('#ccg=bogus.b320.a-3.h20.ciceguard') === null;
    } },
  { id: 'leg-floor', name: 'Leg floor clamp is never violated mid-leg',
    run: () => {
      const p = { eq: -14, tau: 3, holdC: 2, holdH: 8, floor: 0.5 };
      for (let t = 0; t <= 16; t += 0.25) if (legTempAt(p, 5, t) < 0.5 - 1e-9) return false;
      return true;
    } },
  { id: 'carrier-set', name: 'Baseline plus five deterministic upgrades compare',
    run: () => CARRIER_ORDER.length === 6 &&
      Object.keys(ROUTE_SCENARIOS).length === 3 &&
      compareRoutes(routeDefaults('heatwave')).options.length === 5 },
  { id: 'cert-csv', name: 'Certificate CSV is CRLF terminated and injection safe',
    run: () => {
      const csv = certificateCsv(signCertificate(compareRoutes(routeDefaults('freeze'))));
      return csv.endsWith('\r\n') && csv.split('\r\n')[0].includes('mkt_c') &&
        !csv.split('\r\n').some(line => line.includes('\n'));
    } }
];
