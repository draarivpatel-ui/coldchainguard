import { SAMPLES_PER_HOUR, wearCurve } from './route.js';

const num = v => v.toFixed(2);
const temp = v => `${v.toFixed(1)} °C`;

function at(segments, time) {
  const last = segments.at(-1);
  if (!last || time < 0 || time > last.h1 + 1e-9) return null;
  const s = segments.find(seg => time < seg.h1) ?? last;
  const clamped = Math.min(time, s.h1);
  return s.t0 + (s.t1 - s.t0) * (clamped - s.h0) / (s.h1 - s.h0 || 1);
}

// Two stacked panels: payload temperature across the four supply-chain legs,
// then cumulative VVM wear for the baseline's worst-hit lot, each comparing
// the baseline cold box with the selected intervention.
export function routeChart(comparison, carrierKey, hour, compact) {
  const baseline = comparison.baseline;
  const option = carrierKey === 'coldbox' ? baseline
    : comparison.options.find(o => o.key === carrierKey) ?? baseline;
  const bounds = option.bounds;
  const total = Math.max(baseline.total, option.total);
  const left = compact ? 58 : 46;
  const width = compact ? 475 : 840;
  const right = width - 15;
  const tTop = compact ? 34 : 26;
  const tBase = compact ? 190 : 200;
  const wTop = tBase + 26;
  const wBase = wTop + 74;
  const height = wBase + 34;
  const temps = [0, 2, 8, ...[baseline, option].flatMap(p => p.segments.flatMap(s => [s.t0, s.t1]))];
  const min = Math.min(-5, Math.floor(Math.min(...temps) / 5) * 5);
  const max = Math.ceil(Math.max(...temps) / 5) * 5;
  const x = h => left + (right - left) * h / total;
  const y = c => tBase - (tBase - tTop) * (c - min) / (max - min);
  const wy = f => wBase - (wBase - wTop) * Math.min(f, 1.35) / 1.35;
  const line = (cls, a, b, c, d) =>
    `<line class="${cls}" x1="${num(a)}" y1="${num(b)}" x2="${num(c)}" y2="${num(d)}"/>`;
  const label = (a, b, value, anchor = 'end', cls = 'axis-text') =>
    `<text class="${cls}" x="${num(a)}" y="${num(b)}" text-anchor="${anchor}">${value}</text>`;
  const tracePath = segments => segments.map(({ h0, h1, t0, t1 }, i) =>
    `${i === 0 ? 'M' : 'L'}${num(x(h0))} ${num(y(t0))}L${num(x(h1))} ${num(y(t1))}`).join('');
  const wearPath = points => points.map((f, i) =>
    `${i === 0 ? 'M' : 'L'}${num(x(i / SAMPLES_PER_HOUR))} ${num(wy(f))}`).join('');

  // Same lot on both curves: the baseline's most worn lot keeps the comparison honest.
  const wearLot = baseline.lots.find(l => l.name === baseline.worstKey);
  const optionLot = option.lots.find(l => l.name === wearLot.name);
  const spent = wearLot.used - wearCurve(baseline.segments, wearLot.vvm, 0).at(-1);
  const wearB = wearCurve(baseline.segments, wearLot.vvm, spent);
  const wearO = wearCurve(option.segments, wearLot.vvm, spent);
  const cross = (lot, cls) => lot.heatAt === null ? '' :
    `<circle class="${cls}" cx="${num(x(lot.heatAt))}" cy="${num(wy(1))}" r="4"/>`;

  const legMarks = bounds.flatMap((b, i) => {
    const parts = i < bounds.length - 1 ? [line('leg-rule', x(b.h1), tTop, x(b.h1), wBase)] : [];
    const row = compact && i % 2 === 1 ? tTop - 20 : tTop - 6;
    parts.push(label((x(b.h0) + x(b.h1)) / 2, row, b.name, 'middle', 'leg-text'));
    return parts;
  });
  const grid = [];
  for (let c = min; c <= max; c += max - min >= 40 ? 10 : 5) {
    grid.push(line('grid', left, y(c), right, y(c)), label(left - 6, y(c) + 4, c));
  }
  for (const f of [0, 0.5, 1]) {
    grid.push(line('grid', left, wy(f), right, wy(f)), label(left - 6, wy(f) + 4, `${f * 100}%`));
  }
  const hourMarks = [];
  for (let h = 0; h <= total; h += 12) {
    hourMarks.push(label(x(h), height - 22, `${h}`, h === 0 ? 'start' : 'middle'));
  }
  const shown = Math.min(hour, total);
  const xs = x(shown);
  const u = at(baseline.segments, shown);
  const o = at(option.segments, shown);
  const wearIndex = points => Math.min(Math.floor(shown * SAMPLES_PER_HOUR), points.length - 1);
  const iB = wearIndex(wearB);
  const iO = wearIndex(wearO);
  const baseTemp = u === null ? `Cold box complete at h ${baseline.total.toFixed(2)}` : `Cold box ${temp(u)}`;
  const optionTemp = o === null ? `${option.name} complete at h ${option.total.toFixed(2)}` : `${option.name} ${temp(o)}`;
  const baseWear = u === null ? 'complete' : `${(100 * wearB[iB]).toFixed(0)}%`;
  const optionWear = o === null ? 'complete' : `${(100 * wearO[iO]).toFixed(0)}%`;
  const caption = `h ${shown.toFixed(2)} · ${baseTemp} · ${optionTemp}` +
    ` · ${wearLot.name} wear ${baseWear} vs ${optionWear}`;
  return {
    caption,
    svg: `<svg viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="route-graph-title route-graph-desc">
      <title id="route-graph-title">Multi-leg cold-chain trace and VVM wear</title>
      <desc id="route-graph-desc">Payload temperature across four supply-chain legs comparing the baseline cold box with the selected intervention, and cumulative VVM wear for the most worn lot. The shaded band is 2 to 8 degrees Celsius, the dotted line is the 0 degree freeze alert, and the wear panel marks the Stage 3 discard point.</desc>
      <rect class="band" x="${left}" y="${num(y(8))}" width="${right - left}" height="${num(y(2) - y(8))}"/>
      ${grid.join('')}${legMarks.join('')}
      ${line('freeze-rule', left, y(0), right, y(0))}
      ${line('discard-rule', left, wy(1), right, wy(1))}
      ${label(left - 6, tTop - 6, '°C')}${label(left - 6, wTop - 8, 'wear', 'end', 'leg-text')}
      ${label(right, height - 6, 'hours', 'end')}${hourMarks.join('')}
      <path class="trace-base" d="${tracePath(baseline.segments)}"/>
      <path class="trace-best" d="${tracePath(option.segments)}"/>
      <path class="wear-base" d="${wearPath(wearB)}"/><path class="wear-best" d="${wearPath(wearO)}"/>
      ${cross(wearLot, 'wear-cross-b')}${cross(optionLot, 'wear-cross-i')}
      ${line('cursor-rule', xs, tTop, xs, wBase)}
      ${u === null ? '' : `<circle class="cursor-base" cx="${num(xs)}" cy="${num(y(u))}" r="4"/>`}
      ${o === null ? '' : `<circle class="cursor-best" cx="${num(xs)}" cy="${num(y(o))}" r="4"/>`}
      ${u === null ? '' : `<circle class="cursor-base" cx="${num(xs)}" cy="${num(wy(wearB[iB]))}" r="3.5"/>`}
      ${o === null ? '' : `<circle class="cursor-best" cx="${num(xs)}" cy="${num(wy(wearO[iO]))}" r="3.5"/>`}
    </svg>`
  };
}
