import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { HouseholdDb } from '../db/index.js';
import { activeViewers } from '../db/labels.js';
import { titles, verdict, verdicts } from '../db/schema/index.js';
import { readVerdictHistory } from '../db/verdicts.js';
import { isImdbId } from './library-row.js';

// How far ahead of this machine the clock of the one that exported may run
const SKEW_MS = 5 * 60 * 1000;
// Rows per insert, well under the database's limit of parameters
const BATCH = 1000;

// Verdicts are personal data: written where the labels are, and nowhere else (SPEC §10.5)
const directory = '.private/labels';
// A run is named by its time: its number is the database's own
const header = 'imdb_id,viewer,run_at,row_id,verdict,answered_at';

/** Writes every active viewer's verdict history as CSV, one line per verdict or undoing. */
export async function exportVerdicts(db: HouseholdDb): Promise<void> {
  const slugs = new Map((await activeViewers(db)).map(({ id, slug }) => [id, slug]));
  const lines = (await readVerdictHistory(db)).flatMap((row) => {
    const slug = slugs.get(row.viewerId);
    if (!slug) return [];
    return [[row.titleId, slug, row.runAt.toISOString(), row.rowId, row.verdict ?? '', row.answeredAt.toISOString()].join()];
  });

  await mkdir(directory, { recursive: true });
  const path = join(directory, `verdicts-${new Date().toISOString().replaceAll(':', '-')}.csv`);
  await writeFile(path, `${[header, ...lines].join('\n')}\n`, { mode: 0o600, flag: 'wx' });
  console.log(`verdicts:export: ${lines.length} lines, written to ${path}`);
}

function parseVerdicts(text: string, slugs: string[]) {
  const time = z.iso.datetime({ error: 'must be a time in ISO 8601' });
  // A time in the future would outrank every real verdict until then
  const past = time.refine((value) => Date.parse(value) <= Date.now() + SKEW_MS, { error: 'must not be in the future' });
  const line = z.tuple([
    z.string().refine(isImdbId, { error: 'must be an IMDb id' }),
    z.enum(slugs, { error: 'must be a configured viewer' }),
    past,
    z.string().regex(/^(picks|because|for-[a-z0-9-]+-(movie|series))$/, { error: 'must be a row id' }),
    z.enum(['', ...verdict.enumValues], { error: 'must be a verdict, or empty' }),
    past,
  ]);
  const [first, ...rest] = text.trimEnd().split(/\r?\n/);
  if (first !== header) throw new Error(`Line 1 must be "${header}"`);

  return rest.map((row, index) => {
    const parsed = line.safeParse(row.split(','));
    if (!parsed.success) throw new Error(`Invalid line ${index + 2}:\n${z.prettifyError(parsed.error)}`);
    const [titleId, slug, runAt, rowId, answer, answeredAt] = parsed.data;
    return { titleId, slug, runAt: new Date(runAt), rowId, verdict: answer || null, answeredAt: new Date(answeredAt) };
  });
}

/**
 * Loads an exported CSV. An invalid line stops it before anything is written, and a verdict already held adds
 * nothing. An imported verdict belongs to no run of this database: it keeps its run's time and its row.
 */
export async function importVerdicts(db: HouseholdDb, [path]: string[]): Promise<void> {
  if (!path) throw new Error('Usage: verdicts:import <file>');
  const ids = new Map((await activeViewers(db)).map(({ slug, id }) => [slug, id]));
  const rows = parseVerdicts(await readFile(path, 'utf8'), [...ids.keys()]);

  const found = await db
    .select({ titleId: titles.imdbId })
    .from(titles)
    .where(inArray(titles.imdbId, [...new Set(rows.map(({ titleId }) => titleId))]));
  const known = new Set(found.map(({ titleId }) => titleId));
  const loadable = rows.filter(({ titleId }) => known.has(titleId)).map(({ slug, ...row }) => ({ ...row, viewerId: ids.get(slug)! }));

  let written = 0;
  await db.transaction(async (tx) => {
    for (let from = 0; from < loadable.length; from += BATCH) {
      const added = await tx
        .insert(verdicts)
        .values(loadable.slice(from, from + BATCH))
        .onConflictDoNothing()
        .returning({ id: verdicts.id });
      written += added.length;
    }
  });
  console.log(
    `verdicts:import: ${rows.length} lines read, ${written} written, ${rows.length - loadable.length} for titles not in this database`,
  );
}
