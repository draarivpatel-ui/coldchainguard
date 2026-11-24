import { CARRIERS, ROUTE_SCENARIOS, normalizeRouteInput } from './route.js';

// URL-hash preset format: #ccg=<scenario>.b<budget>.a<shift>.h<hours>[.c<carrier>]
// Compact, human-readable and fully validated on load.

const FIELD = /^#ccg=([a-z]+)\.b(0|[1-9]\d*)\.a(0|-?[1-9]\d*)\.h(0|[1-9]\d*)(?:\.c([a-z0-9]+))?$/;

export function encodePreset(input) {
  const v = normalizeRouteInput(input);
  return `#ccg=${v.scenario}.b${v.budget}.a${v.shift}.h${v.hours}.c${v.carrier}`;
}

export function decodePreset(hash) {
  if (typeof hash !== 'string' || hash.length > 64) return null;
  const m = FIELD.exec(hash);
  if (!m) return null;
  const [, scenario, budget, shift, hours, carrier] = m;
  if (!Object.hasOwn(ROUTE_SCENARIOS, scenario)) return null;
  if (carrier !== undefined && !Object.hasOwn(CARRIERS, carrier)) return null;
  try {
    return normalizeRouteInput({
      scenario, budget: Number(budget), shift: Number(shift), hours: Number(hours),
      carrier: carrier ?? 'pcm5'
    });
  } catch {
    return null;
  }
}
