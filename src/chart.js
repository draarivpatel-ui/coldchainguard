const SCALE = 72;
const num = value => value.toFixed(2);
const temp = value => `${value.toFixed(1)} °C`;

function at(trace, time) {
  const s = trace.find(segment => time < segment.h1) ?? trace.at(-1);
  return s.t0 + (s.t1 - s.t0) * (time - s.h0) / (s.h1 - s.h0 || 1);
}

export function chart(result, hour, compact) {
  const left = 46;
  const width = compact ? 475 : 840;
  const right = width - 15;
  const top = compact ? 31 : 23;
  const base = 267;
  const temperatures = [0, 9, ...[result.baseline, result.best].flatMap(p => p.trace.map(s => s.t1))];
  const min = Math.min(-5, Math.floor(Math.min(...temperatures) / 5) * 5);
  const max = Math.ceil(Math.max(...temperatures) / 5) * 5;
  const x = h => left + (right - left) * h / SCALE;
  const y = c => base - (base - top) * (c - min) / (max - min);
  const line = (cls, a, b, c, d) =>
    `<line class="${cls}" x1="${num(a)}" y1="${num(b)}" x2="${num(c)}" y2="${num(d)}"/>`;
  const label = (a, b, value, anchor = 'end') =>
    `<text class="axis-text" x="${num(a)}" y="${num(b)}" text-anchor="${anchor}">${value}</text>`;
  const path = trace => trace.map(({ h0, h1, t0, t1 }, i) =>
    `${i === 0 ? 'M' : 'L'}${num(x(h0))} ${num(y(t0))}L${num(x(h1))} ${num(y(t1))}`).join('');
  const u = at(result.baseline.trace, hour);
  const o = at(result.best.trace, hour);
  const xs = x(hour);
  const yLabels = [];
  for (let c = min; c <= max; c += max >= 30 ? 10 : 5) {
    yLabels.push(line('grid', left, y(c), right, y(c)), label(left - 6, y(c) + 4, c));
  }
  const timeLabels = (compact ? [0, 24, 48, 72] : [0, 12, 24, 36, 48, 60, 72])
    .map(h => line('grid', x(h), top, x(h), base) + label(x(h), base + 22, `${h}`, h === 72 ? 'end' : 'middle'));
  return {
    caption: `h ${hour.toFixed(2)}  ·  Unmanaged ${temp(u)}  ·  Optimized ${temp(o)}`,
    svg: `<svg viewBox="0 0 ${width} ${compact ? 326 : 312}" role="img" aria-labelledby="graph-title graph-description">
      <title id="graph-title">72-hour temperature comparison</title>
      <desc id="graph-description">Chamber temperatures for both plans. The target band is 2 to 8 degrees Celsius. Use the hour slider for numerical readings.</desc>
      <rect class="band" x="${left}" y="${num(y(8))}" width="${right - left}" height="${num(y(2) - y(8))}"/>
      ${yLabels.join('')}${timeLabels.join('')}
      ${line('freeze-rule', left, y(-0.5), right, y(-0.5))}
      ${label(left - 6, top - (compact ? 14 : 8), '°C')}${label(right, base + (compact ? 42 : 37), 'hours')}
      ${result.best.at === null ? '' : line('transfer-rule', x(result.best.at), top, x(result.best.at), base)}
      <path class="trace-base" d="${path(result.baseline.trace)}"/><path class="trace-best" d="${path(result.best.trace)}"/>
      ${line('cursor-rule', xs, top, xs, base)}
      <circle class="cursor-base" cx="${num(xs)}" cy="${num(y(u))}" r="4"/>
      <circle class="cursor-best" cx="${num(xs)}" cy="${num(y(o))}" r="4"/>
    </svg>`
  };
}
