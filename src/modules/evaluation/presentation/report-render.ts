import type { ExperimentReport } from '../domain/report.js';

const seconds = (ms: number | null) =>
  ms === null ? '—' : (ms / 1000).toFixed(1).replace('.', ',');
const percent = (part: number, whole: number) =>
  whole ? `${((part / whole) * 100).toFixed(1).replace('.', ',')}%` : '—';
const decimal = (value: number | null) =>
  value === null ? '—' : value.toFixed(2).replace('.', ',');
const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Tables for dev.md and the article, derived only from the report JSON. */
export function renderMarkdown(report: ExperimentReport): string {
  const t = report.total;
  const lines = [
    `# Relatório ${report.experimentCode} (${report.reportVersion})`,
    '',
    '## Totais',
    '',
    '| Medida | Valor |',
    '|---|---|',
    `| Execuções | ${t.executions} |`,
    `| Estruturalmente válidas | ${t.structurallyValid} (${percent(t.structurallyValid, t.executions)}) |`,
    `| Aceitas pelo validador | ${t.semanticallyValid} (${percent(t.semanticallyValid, t.executions)}) |`,
    `| Com ações / sem ações / recusadas / falhas | ${t.outcomes.ACTIONS} / ${t.outcomes.NO_ACTION} / ${t.outcomes.REJECTED} / ${t.outcomes.FAILED} |`,
    `| Desfecho igual ao esperado | ${t.matchesExpectation} (${percent(t.matchesExpectation, t.executions)}) |`,
    `| Propostas com conflito (recusadas) | ${t.proposedConflicts} |`,
    `| Latência média / p50 / p95 (s) | ${seconds(t.latency.meanMs)} / ${seconds(t.latency.p50Ms)} / ${seconds(t.latency.p95Ms)} |`,
    `| Latência mínima / máxima (s) | ${seconds(t.latency.minMs)} / ${seconds(t.latency.maxMs)} |`,
    `| Rubrica: execuções avaliadas | ${t.rubric.evaluated} |`,
    `| Rubrica: adequação / coerência / utilidade (média, 0–2) | ${decimal(t.rubric.adequacy)} / ${decimal(t.rubric.coherence)} / ${decimal(t.rubric.utility)} |`,
    `| Rubrica: utilidade 0 / 1 / 2 | ${t.rubric.utilityDistribution.join(' / ')} |`,
    '',
    '## Códigos de recusa',
    '',
    '| Código | Execuções |',
    '|---|---|',
    ...Object.entries(t.errorCodes).map(
      ([code, count]) => `| ${code} | ${count} |`,
    ),
    '',
    '## Por cenário',
    '',
    '| Cenário | Categoria | Esperado | Acertos | Com ações | Sem ações | Recusadas | Falhas | Recusa mais frequente | p50 (s) | Utilidade média |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
    ...report.byScenario.map(
      (s) =>
        `| ${s.scenario} | ${s.category} | ${s.expected} | ${s.matchesExpectation}/${s.executions} | ${s.outcomes.ACTIONS} | ${s.outcomes.NO_ACTION} | ${s.outcomes.REJECTED} | ${s.outcomes.FAILED} | ${Object.keys(s.errorCodes)[0] ?? '—'} | ${seconds(s.latency.p50Ms)} | ${decimal(s.rubric.utility)} |`,
    ),
    '',
    '## Latência por repetição',
    '',
    '| Repetição | p50 (s) | Média (s) |',
    '|---|---|---|',
    ...report.byRepetition.map(
      (r) =>
        `| ${r.repetition} | ${seconds(r.latency.p50Ms)} | ${seconds(r.latency.meanMs)} |`,
    ),
    '',
    `Avaliadores: ${report.evaluators.join(', ') || '—'}.`,
    '',
  ];
  return lines.join('\n');
}

const patterns = `<defs>
  <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#ffffff"/><line x1="0" y1="0" x2="0" y2="6" stroke="#000000" stroke-width="2"/></pattern>
  <pattern id="dots" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#ffffff"/><circle cx="3" cy="3" r="1.2" fill="#000000"/></pattern>
</defs>`;

/** Stacked bars of outcomes per scenario; black, hatch, white and dots read in grayscale print. */
export function outcomeFigure(report: ExperimentReport): string {
  const rowHeight = 26;
  const left = 70;
  const barWidth = 400;
  const top = 50;
  const height = top + report.byScenario.length * rowHeight + 60;
  const fills = {
    ACTIONS: '#000000',
    NO_ACTION: 'url(#hatch)',
    REJECTED: '#ffffff',
    FAILED: 'url(#dots)',
  } as const;
  const labels = {
    ACTIONS: 'Com ações (válida)',
    NO_ACTION: 'Sem ações (válida)',
    REJECTED: 'Recusada pelo validador',
    FAILED: 'Falha',
  } as const;
  const rows = report.byScenario.map((s, index) => {
    const y = top + index * rowHeight;
    let x = left;
    const segments = (['ACTIONS', 'NO_ACTION', 'REJECTED', 'FAILED'] as const)
      .map((key) => {
        const width = (s.outcomes[key] / s.executions) * barWidth;
        const rect = width
          ? `<rect x="${x.toFixed(1)}" y="${y}" width="${width.toFixed(1)}" height="18" fill="${fills[key]}" stroke="#000000" stroke-width="1"/>`
          : '';
        x += width;
        return rect;
      })
      .join('');
    return `<text x="${left - 8}" y="${y + 13}" text-anchor="end" font-size="12">${s.scenario}</text>${segments}<text x="${left + barWidth + 8}" y="${y + 13}" font-size="12">acertos ${s.matchesExpectation}/${s.executions} (${s.expected === 'NO_SOLUTION' ? 'sem solução' : 'reagendar'})</text>`;
  });
  const legendY = top + report.byScenario.length * rowHeight + 20;
  const legend = (['ACTIONS', 'NO_ACTION', 'REJECTED', 'FAILED'] as const)
    .map(
      (key, index) =>
        `<rect x="${left + index * 150}" y="${legendY}" width="14" height="12" fill="${fills[key]}" stroke="#000000"/><text x="${left + index * 150 + 20}" y="${legendY + 10}" font-size="11">${labels[key]}</text>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 ${height}" width="680" height="${height}" font-family="Arial, Helvetica, sans-serif" fill="#000000">
${patterns}
<rect width="680" height="${height}" fill="#ffffff"/>
<text x="${left}" y="24" font-size="14" font-weight="bold">${escape(report.experimentCode)}: desfecho das execuções por cenário (n = ${report.byScenario[0]?.executions ?? 0} por cenário)</text>
${rows.join('\n')}
${legend}
</svg>
`;
}

/** Each execution as a dot; the vertical bar marks the scenario median. */
export function latencyFigure(report: ExperimentReport): string {
  const latencies = Object.fromEntries(
    report.byScenario.map((s) => [
      s.scenario,
      s.perRepetition
        .map((r) => r.latencyMs)
        .filter((ms): ms is number => ms !== null),
    ]),
  );
  const rowHeight = 26;
  const left = 70;
  const plotWidth = 520;
  const top = 50;
  const max = Math.max(60000, ...Object.values(latencies).flat());
  const scaleMax = Math.ceil(max / 10000) * 10000;
  const x = (ms: number) => left + (ms / scaleMax) * plotWidth;
  const height = top + report.byScenario.length * rowHeight + 40;
  const ticks = Array.from(
    { length: scaleMax / 10000 + 1 },
    (_, i) => i * 10000,
  );
  const axisY = top + report.byScenario.length * rowHeight + 4;
  const rows = report.byScenario.map((s, index) => {
    const y = top + index * rowHeight + 9;
    const dots = (latencies[s.scenario] ?? [])
      .map(
        (ms) =>
          `<circle cx="${x(ms).toFixed(1)}" cy="${y}" r="4" fill="#ffffff" stroke="#000000" stroke-width="1.5"/>`,
      )
      .join('');
    const median =
      s.latency.p50Ms === null
        ? ''
        : `<line x1="${x(s.latency.p50Ms).toFixed(1)}" x2="${x(s.latency.p50Ms).toFixed(1)}" y1="${y - 9}" y2="${y + 9}" stroke="#000000" stroke-width="2.5"/>`;
    return `<text x="${left - 8}" y="${y + 4}" text-anchor="end" font-size="12">${s.scenario}</text><line x1="${left}" x2="${left + plotWidth}" y1="${y}" y2="${y}" stroke="#bbbbbb" stroke-dasharray="2 3"/>${median}${dots}`;
  });
  const axis = ticks
    .map(
      (ms) =>
        `<line x1="${x(ms).toFixed(1)}" x2="${x(ms).toFixed(1)}" y1="${axisY}" y2="${axisY + 4}" stroke="#000000"/><text x="${x(ms).toFixed(1)}" y="${axisY + 16}" text-anchor="middle" font-size="11">${ms / 1000}</text>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 ${height + 14}" width="680" height="${height + 14}" font-family="Arial, Helvetica, sans-serif" fill="#000000">
<rect width="680" height="${height + 14}" fill="#ffffff"/>
<text x="${left}" y="24" font-size="14" font-weight="bold">${escape(report.experimentCode)}: latência da inferência por cenário (s); traço = mediana</text>
${rows.join('\n')}
<line x1="${left}" x2="${left + plotWidth}" y1="${axisY}" y2="${axisY}" stroke="#000000"/>
${axis}
<text x="${left + plotWidth / 2}" y="${axisY + 32}" text-anchor="middle" font-size="11">segundos</text>
</svg>
`;
}
