import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { createDatabase } from '../src/infrastructure/database/client.js';
import {
  historyExportVersion,
  summarize,
  toHistoryRecord,
} from '../src/modules/history/export-record.js';
import { loadHistory } from '../src/modules/history/history-query.js';
import { readConfig } from '../src/shared/config.js';

const argsSchema = z.strictObject({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  request: z.uuid().optional(),
  out: z.string().min(1).optional(),
  'include-content': z.boolean().optional(),
});

try {
  const { values } = parseArgs({
    options: {
      from: { type: 'string' },
      to: { type: 'string' },
      request: { type: 'string' },
      out: { type: 'string' },
      'include-content': { type: 'boolean' },
    },
  });
  const args = argsSchema.parse(values);
  const options = { includeContent: args['include-content'] ?? false };
  const filter = {
    ...(args.from ? { from: new Date(args.from) } : {}),
    ...(args.to ? { to: new Date(args.to) } : {}),
    ...(args.request ? { requestId: args.request } : {}),
  };
  const db = createDatabase(readConfig(process.env), () =>
    process.stderr.write('DATABASE_CONNECTION_ERROR\n'),
  );
  try {
    const records = (await loadHistory(db, filter)).map((row) =>
      toHistoryRecord(row, options),
    );
    const document = {
      exportVersion: historyExportVersion,
      generatedAt: new Date().toISOString(),
      runtime: `Bun ${process.versions.bun ?? 'unavailable'}`,
      mode: options.includeContent ? 'content' : 'metrics',
      filter: {
        from: args.from ?? null,
        to: args.to ?? null,
        requestId: args.request ?? null,
      },
      counts: summarize(records),
      records,
    };
    const text = `${JSON.stringify(document, null, 2)}\n`;
    if (args.out) {
      await writeFile(args.out, text, { flag: 'wx' });
      process.stderr.write(
        `${JSON.stringify({ written: args.out, counts: document.counts })}\n`,
      );
    } else process.stdout.write(text);
  } finally {
    await db.$disconnect();
  }
} catch (error) {
  process.stderr.write(
    `HISTORY_EXPORT_FAILED: ${error instanceof z.ZodError ? 'argumentos inválidos' : 'verifique a conexão, as migrations e o arquivo de saída (não é sobrescrito)'}.\n`,
  );
  process.exitCode = 1;
}
