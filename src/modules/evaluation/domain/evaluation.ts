import { createHash } from 'node:crypto';

/** docs/experiments/rubric.v1.md, written before EXP-001 (dev.md, passo 8.3). */
export const rubricVersion = 'rubric-v1';

export interface Scores {
  adequacy: number;
  coherence: number;
  utility: number;
}

export interface BlindEntry<T extends { id: string }> {
  ref: string;
  result: T;
}

/**
 * Orders evaluable results by a digest of their id, so the sheet does not reveal repetition,
 * seed or execution order, and labels them A01, A02, ... The sheet hash ties scores to this
 * exact ordering: if the set of results changes, previously issued references are refused.
 */
export function blindSheet<T extends { id: string }>(
  results: readonly T[],
): { entries: BlindEntry<T>[]; sheetHash: string } {
  const key = (id: string) =>
    createHash('sha256').update(`${rubricVersion}:${id}`).digest('hex');
  const entries = [...results]
    .sort((left, right) => key(left.id).localeCompare(key(right.id)))
    .map((result, index) => ({
      ref: `A${String(index + 1).padStart(2, '0')}`,
      result,
    }));
  const sheetHash = createHash('sha256')
    .update(entries.map((entry) => `${entry.ref}=${entry.result.id}`).join(','))
    .digest('hex')
    .slice(0, 8);
  return { entries, sheetHash };
}

/** Parses "A01=212,A02=120": adequacy, coherence and utility, each 0 to 2. */
export function parseScores(text: string): Map<string, Scores> {
  const scores = new Map<string, Scores>();
  for (const item of text.split(',')) {
    const match = /^(A\d{2})=([0-2])([0-2])([0-2])$/.exec(item.trim());
    if (!match) throw new Error('INVALID_SCORES');
    const [, ref, adequacy, coherence, utility] = match;
    if (!ref || scores.has(ref)) throw new Error('INVALID_SCORES');
    scores.set(ref, {
      adequacy: Number(adequacy),
      coherence: Number(coherence),
      utility: Number(utility),
    });
  }
  return scores;
}
