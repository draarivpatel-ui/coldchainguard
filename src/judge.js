import { defaults, simulate } from './model.js';

// The judge demo replays the built-in incidents on the same model the
// workbench runs. It holds no outcome of its own. Every number it shows comes
// from simulate() at the moment the demo starts.
export const JUDGE_PHASE_MS = 10000;
export const JUDGE_INCIDENTS = Object.freeze(['monsoon', 'outreach', 'dome']);
export const JUDGE_TOTAL_MS = JUDGE_PHASE_MS * JUDGE_INCIDENTS.length;

// Display names. A test keeps them in step with the scenario labels in index.html.
export const JUDGE_LABELS = Object.freeze({
  monsoon: 'Monsoon outage',
  outreach: 'Outreach carrier',
  dome: 'Heat dome blackout'
});

export const JUDGE_CLEAR = 'All lots avoid both modeled alarms';
export const JUDGE_EMERGENCY = 'Emergency response needed in this exercise';

const hours = value => `${value.toFixed(1)} h`;
const atHour = value => value === null ? 'None' : `Hour ${Number.isInteger(value) ? value : value.toFixed(1)}`;

export function buildJudgeScript() {
  const incidents = JUDGE_INCIDENTS.map(key => {
    const run = simulate(defaults(key));
    const { baseline, best } = run;
    const firstHold = Math.min(...best.lots.flatMap(lot => [lot.heatAt ?? Infinity, lot.freezeAt ?? Infinity]));
    return {
      key,
      doses: best.doses,
      unmanagedHold: baseline.flagged,
      planHold: best.flagged,
      dosesCleared: best.protected - baseline.protected,
      unmanagedFreezeAlarms: baseline.freeze.alarmCount,
      planFreezeAlarms: best.freeze.alarmCount,
      unmanagedBandExit: baseline.holdover,
      planBandExit: best.holdover,
      plansRanked: run.compared,
      transferAt: best.at,
      firstHoldAt: Number.isFinite(firstHold) ? firstHold : null,
      emergency: run.emergency
    };
  });
  return {
    phaseMs: JUDGE_PHASE_MS,
    totalMs: JUDGE_TOTAL_MS,
    incidents,
    summary: {
      incidents: incidents.length,
      cleared: incidents.filter(incident => !incident.emergency).length,
      unresolved: incidents.filter(incident => incident.emergency).length,
      dosesCleared: incidents.reduce((sum, incident) => sum + incident.dosesCleared, 0),
      freezeAlarmsRemoved: incidents.reduce((sum, incident) =>
        sum + incident.unmanagedFreezeAlarms - incident.planFreezeAlarms, 0)
    }
  };
}

// Which incident belongs at a point in the playback, so a throttled or
// background timer still lands on the right one.
export function judgeIndexAt(elapsedMs, count = JUDGE_INCIDENTS.length) {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  return Math.min(count - 1, Math.floor(elapsedMs / JUDGE_PHASE_MS));
}

export function describeJudgeIncident(incident, index) {
  const tiles = [
    ['Doses on modeled hold, unmanaged to optimized',
      `${incident.unmanagedHold} to ${incident.planHold} of ${incident.doses}`],
    ['Freeze alarm intervals, unmanaged to optimized',
      `${incident.unmanagedFreezeAlarms} to ${incident.planFreezeAlarms}`],
    ['Time to first band exit, unmanaged to optimized',
      `${hours(incident.unmanagedBandExit)} to ${hours(incident.planBandExit)}`],
    ['Plans ranked by the model', String(incident.plansRanked)],
    ['First modeled hold in the ranked plan', atHour(incident.firstHoldAt)]
  ];
  return {
    status: `Incident ${index + 1} of ${JUDGE_INCIDENTS.length}. ${JUDGE_LABELS[incident.key]}.`,
    verdict: incident.emergency ? JUDGE_EMERGENCY : JUDGE_CLEAR,
    risk: incident.emergency,
    tiles
  };
}

export function describeJudgeSummary(script) {
  const { summary } = script;
  const held = script.incidents.filter(incident => incident.emergency)
    .map(incident => `${JUDGE_LABELS[incident.key]}, ${incident.planHold} of ${incident.doses} doses`);
  return {
    status: `${summary.incidents} incidents replayed in ${Math.round(script.totalMs / 1000)} s on the model that drives this page.`,
    verdict: `${summary.cleared} of ${summary.incidents} incidents clear both modeled alarms.`,
    risk: summary.unresolved > 0,
    tiles: [
      ['Doses kept off modeled hold by the ranked plans', String(summary.dosesCleared)],
      ['Freeze alarm intervals removed', String(summary.freezeAlarmsRemoved)],
      ['Incidents still on modeled hold', held.length ? held.join('; ') : 'None']
    ]
  };
}
