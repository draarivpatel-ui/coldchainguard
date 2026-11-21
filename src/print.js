const names = {
  monsoon: ['Monsoon power outage', 'Corte eléctrico por monzón'],
  dome: ['Heat dome blackout', 'Apagón por ola de calor'],
  outreach: ['Outreach carrier', 'Nevera portátil para una campaña']
};
const translated = { 'Measles (unopened)': 'Sarampión (sin abrir)', 'BCG (unopened)': 'BCG (sin abrir)',
  OPV: 'VPO', DTP: 'DTP', HepB: 'HepB', IPV: 'VPI', TT: 'TT' };

export function printSheet(result, language) {
  const es = language === 'es';
  const l = (en, spanish) => es ? spanish : en;
  const h = x => new Intl.NumberFormat(es ? 'es' : 'en', { maximumFractionDigits: 2 }).format(x);
  const action = result.emergency
    ? l('Escalate the fictional incident. The best available plan still leaves lots on modeled hold.',
      'Escalar el incidente simulado. El mejor plan disponible todavía deja lotes en retención simulada.')
    : l('No lot reached either modeled trigger. This does not authorize use.',
      'Ningún lote alcanzó los umbrales simulados. Esto no autoriza su uso.');
  const transfer = result.best.at === null
    ? l('The selected plan has no scheduled transfer.', 'El plan seleccionado no incluye un traslado programado.')
    : l(`The selected plan simulates transfer at hour ${h(result.best.at)} to a 5 °C chamber.`,
      `El plan seleccionado simula el traslado a una cámara a 5 °C en la hora ${h(result.best.at)}.`);
  const status = lot => lot.freezeAt !== null && lot.heatAt !== null ? l('Heat and freeze', 'Calor y congelación')
    : lot.freezeAt !== null ? l('Freeze alarm', 'Alarma de congelación')
    : lot.heatAt !== null ? l('VVM endpoint', 'Punto final del VVM') : l('No trigger', 'Sin alarma');
  return `<h1>${l('Cold-chain exercise action sheet', 'Hoja de acción para el simulacro de cadena de frío')}</h1>
    <p class="print-meta">${names[result.input.scenario][es ? 1 : 0]} · ${l('72 simulated hours', '72 horas simuladas')}</p>
    <p class="print-safety"><strong>${l('Fictional exercise only.', 'Solo para un ejercicio ficticio.')}</strong>
    ${l('Not a medical device or clinical release authorization. For real vaccines follow physical VVM color checks, calibrated data loggers and national immunization guidelines.',
      'No es un dispositivo médico ni una autorización de uso clínico. Para vacunas reales, revise el color del VVM físico, utilice registradores calibrados y siga las normas nacionales de inmunización.')}</p>
    <h2>${l('Response to rehearse', 'Respuesta para ensayar')}</h2><ol><li>${action}</li><li>${transfer}</li>
    <li>${l('Document which fictional lots triggered and preserve the excursion record for review.',
      'Documente los lotes ficticios que activaron una alarma y conserve el registro de desviaciones.')}</li></ol>
    <h2>${l('Comparison', 'Comparación')}</h2>
    <p>${l('Modeled hold, unmanaged to optimized', 'Dosis en retención simulada, del plan no gestionado al optimizado')}:
      ${result.baseline.flagged} → ${result.best.flagged} / ${result.best.doses}.
      ${l('First exit from 2 to 8 °C', 'Primera salida del intervalo de 2 a 8 °C')}:
      ${h(result.baseline.holdover)} → ${h(result.best.holdover)} h.</p>
    <table><thead><tr><th scope="col">${l('Fictional lot', 'Lote ficticio')}</th><th scope="col">${l('Doses', 'Dosis')}</th>
    <th scope="col">${l('Unmanaged', 'No gestionado')}</th><th scope="col">${l('Optimized', 'Optimizado')}</th></tr></thead>
    <tbody>${result.best.lots.map((lot, i) => `<tr><th scope="row">${es ? translated[lot.name] : lot.name}</th>
      <td>${lot.doses}</td><td>${status(result.baseline.lots[i])}</td><td>${status(lot)}</td></tr>`).join('')}</tbody></table>
    <p>${l('A VVM result estimates indicator exposure, not vaccine potency. A modeled hold does not demonstrate spoilage.',
      'El VVM estima la exposición del indicador, no la potencia de la vacuna. Una retención simulada no demuestra deterioro.')}</p>`;
}
