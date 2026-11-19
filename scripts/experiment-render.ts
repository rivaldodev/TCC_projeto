import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import {
  experimentReportVersion,
  type ExperimentReport,
} from '../src/modules/evaluation/domain/report.js';
import {
  latencyFigure,
  outcomeFigure,
  renderMarkdown,
} from '../src/modules/evaluation/presentation/report-render.js';

/** Turns a saved report JSON into tables and figures; never overwrites existing files. */
try {
  const { values } = parseArgs({
    options: { input: { type: 'string' }, 'out-dir': { type: 'string' } },
  });
  const args = z
    .strictObject({ input: z.string().min(1), 'out-dir': z.string().min(1) })
    .parse(values);
  const parsed: unknown = JSON.parse(await readFile(args.input, 'utf8'));
  const report = z
    .looseObject({
      reportVersion: z.literal(experimentReportVersion),
      experimentCode: z.string().regex(/^EXP-[0-9]{3}$/),
    })
    .parse(parsed) as unknown as ExperimentReport;
  await mkdir(args['out-dir'], { recursive: true });
  const name = report.experimentCode;
  const files: [string, string][] = [
    [`${name}-report.md`, renderMarkdown(report)],
    [`${name}-outcomes.svg`, outcomeFigure(report)],
    [`${name}-latency.svg`, latencyFigure(report)],
  ];
  for (const [file, content] of files)
    await writeFile(join(args['out-dir'], file), content, { flag: 'wx' });
  process.stdout.write(
    `${JSON.stringify({ written: files.map(([file]) => join(args['out-dir'], file)) })}\n`,
  );
} catch (error) {
  process.stderr.write(
    `EXPERIMENT_RENDER_FAILED: ${error instanceof z.ZodError ? 'argumentos ou relatório inválidos (--input relatorio.json --out-dir pasta)' : 'verifique o arquivo de entrada e se os arquivos de saída já existem (não são sobrescritos)'}.\n`,
  );
  process.exitCode = 1;
}
