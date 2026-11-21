export const HOURS = 72;
export const STEPS_PER_HOUR = 12;
export const STEP_SECONDS = 3600 / STEPS_PER_HOUR;

export function packTemperature(pack, enthalpy) {
  if (enthalpy < 0) return pack.meltC + enthalpy / pack.solidC;
  if (enthalpy <= pack.latent) return pack.meltC;
  return pack.meltC + (enthalpy - pack.latent) / pack.liquidC;
}

// Positive wall/door and PCM terms add heat to the chamber. PCM exchange cancels in total enthalpy.
export function thermalStep({ t, h }, { capacity, ua, pack, cooling, setpoint },
  { ambient, door = 0, power = false, seconds = STEP_SECONDS }) {
  const shellJ = (ua + door) * (ambient - t) * seconds;
  const pcmJ = pack ? pack.link * (packTemperature(pack, h) - t) * seconds : 0;
  const coolJ = power ? Math.min(cooling * seconds,
    Math.max(0, shellJ + pcmJ + capacity * (t - setpoint))) : 0;
  return { t: t + (shellJ + pcmJ - coolJ) / capacity, h: h - pcmJ, shellJ, coolJ, pcmJ };
}

export function packFor(preset, method) {
  const base = preset.pack;
  const pack = {
    link: base.link,
    solidC: base.kg * (method === 'phase4' ? 2200 : 2100),
    liquidC: base.kg * (method === 'phase4' ? 3500 : 4180),
    latent: base.kg * (method === 'phase4' ? 180000 : 334000),
    meltC: method === 'phase4' ? 4 : 0
  };
  const initial = method === 'frozen' ? -14 * pack.solidC : pack.latent * 0.05;
  return { ...pack, initial };
}

export function ambientAt(preset, h, offset) {
  return preset.mean + offset + preset.swing * Math.cos((h - 8) * Math.PI / 12);
}

export function doorSchedule(count, batched, carrier) {
  const steps = new Float64Array(HOURS * STEPS_PER_HOUR);
  const days = carrier ? 1 : 3;
  for (let d = 0; d < days; d++) {
    for (let n = 0; n < count; n++) {
      const hour = batched ? (n < Math.ceil(count / 2) ? 1 : 7) : 0.25 + n * 10 / count;
      const i = Math.floor((24 * d + hour) * STEPS_PER_HOUR);
      if (batched) steps[i] += n === 0 || n === Math.ceil(count / 2) ? 1.5 : 0.24;
      else steps[i] += 2.3;
    }
  }
  return steps;
}

export function thermalTrace(preset, input, plan) {
  const pack = packFor(preset, plan.pcm);
  const doors = doorSchedule(input.doors, plan.batched, preset.carrier);
  const chamber = { ...preset, pack };
  const trace = [];
  let state = { t: 5, h: pack.initial };
  for (let i = 0; i < HOURS * STEPS_PER_HOUR; i++) {
    const h0 = i / STEPS_PER_HOUR;
    const h1 = (i + 1) / STEPS_PER_HOUR;
    const ambient = ambientAt(preset, (h0 + h1) / 2, input.offset);
    const next = thermalStep(state, chamber, { ambient, door: doors[i],
      power: !preset.carrier && h0 >= input.outage });
    trace.push({ h0, h1, t0: state.t, t1: next.t });
    state = next;
  }
  return trace;
}
