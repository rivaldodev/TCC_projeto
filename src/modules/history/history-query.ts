import type { Prisma } from '../../generated/prisma/client.js';
import type { Database } from '../../infrastructure/database/client.js';
import { historyInclude, type HistoryRow } from './export-record.js';

export interface HistoryFilter {
  from?: Date;
  to?: Date;
  requestId?: string;
}

const pageSize = 200;

/** Read-only, ordered and paginated by (createdAt, id) so repeated exports list rows identically. */
export async function loadHistory(
  db: Database,
  filter: HistoryFilter,
): Promise<HistoryRow[]> {
  const where: Prisma.RecommendationRequestWhereInput = {
    ...(filter.requestId ? { id: filter.requestId } : {}),
    ...(filter.from || filter.to
      ? {
          createdAt: {
            ...(filter.from ? { gte: filter.from } : {}),
            ...(filter.to ? { lt: filter.to } : {}),
          },
        }
      : {}),
  };
  const rows: HistoryRow[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await db.recommendationRequest.findMany({
      where,
      include: historyInclude,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: pageSize,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    rows.push(...page);
    if (page.length < pageSize) return rows;
    cursor = page.at(-1)?.id;
  }
}
