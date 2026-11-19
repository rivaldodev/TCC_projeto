import { readdir } from 'node:fs/promises';

/** Versioned migration directories, in application order. */
export async function versionedMigrations(): Promise<string[]> {
  const entries = await readdir('prisma/migrations', { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}
