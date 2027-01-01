import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { HouseholdDb } from '../db/index.js';
import { activeViewers } from '../db/labels.js';
import { loadOpinion, readOpinions } from '../db/opinions.js';
import { opinion, titles } from '../db/schema/index.js';
import { isImdbId } from './library-row.js';

// How far ahead of this machine the clock of the one that exported may run
const SKEW_MS = 5 * 60 * 1000;

// Answers are personal data: written where the labels are, and nowhere else (SPEC §10.5)
const directory = '.private/labels';
// A file from before the present levels has no last column, and its answers are asked about again
const oldHeader = 'imdb_id,viewer,opinion,created_at,updated_at';
const header = `${oldHeader},confirmed_at`;

/** Writes every active viewer's answers as CSV, one line per title per viewer. */
export async function exportOpinions(db: HouseholdDb): Promise<void> {
  const slugs = new Map((await activeViewers(db)).map(({ id, slug }) => [id, slug]));
  const lines = (await readOpinions(db)).flatMap((row) => {
    const slug = slugs.get(row.viewerId);
    const times = [row.createdAt, row.updatedAt, row.confirmedAt].map((time) => time?.toISOString() ?? '');
    return slug ? [[row.titleId, slug, row.opinion, ...times].join()] : [];
  });

  await mkdir(directory, { recursive: true });
  const path = join(directory, `opinions-${new Date().toISOString().replaceAll(':', '-')}.csv`);
  await writeFile(path, `${[header, ...lines].join('\n')}\n`, { mode: 0o600, flag: 'wx' });
  console.log(`opinions:export: ${lines.length} answers, written to ${path}`);
}

function parseOpinions(text: string, slugs: string[]) {
  const time = z.iso.datetime({ error: 'must be a time in ISO 8601' });
  // A time in the future would refuse every real answer until then
  const past = time.refine((value) => Date.parse(value) <= Date.now() + SKEW_MS, { error: 'must not be in the future' });
  const line = z.tuple([
    z.string().refine(isImdbId, { error: 'must be an IMDb id' }),
    z.enum(slugs, { error: 'must be a configured viewer' }),
    z.enum(opinion.enumValues, { error: 'must be an answer' }),
    time,
    past,
    z.union([z.literal(''), past]),
  ]);
  const [first, ...rest] = text.trimEnd().split(/\r?\n/);
  if (first !== header && first !== oldHeader) throw new Error(`Line 1 must be "${header}"`);

  const seen = new Set<string>();
  return rest.map((row, index) => {
    const parsed = line.safeParse(first === header ? row.split(',') : [...row.split(','), '']);
    if (!parsed.success) throw new Error(`Invalid line ${index + 2}:\n${z.prettifyError(parsed.error)}`);
    const [titleId, slug, answer, createdAt, updatedAt, confirmedAt] = parsed.data;
    if (seen.has(`${titleId},${slug}`)) throw new Error(`Line ${index + 2} repeats a title and viewer`);
    seen.add(`${titleId},${slug}`);
    if (confirmedAt && Date.parse(confirmedAt) < Date.parse(updatedAt)) {
      throw new Error(`Line ${index + 2} was confirmed before it was given`);
    }
    return {
      titleId,
      slug,
      opinion: answer,
      createdAt: new Date(createdAt),
      updatedAt: new Date(updatedAt),
      confirmedAt: confirmedAt ? new Date(confirmedAt) : null,
    };
  });
}

/**
 * Loads an exported CSV. An invalid line stops it before anything is written, and a newer answer stays. An answer
 * undone since the export comes back.
 */
export async function importOpinions(db: HouseholdDb, [path]: string[]): Promise<void> {
  if (!path) throw new Error('Usage: opinions:import <file>');
  const ids = new Map((await activeViewers(db)).map(({ slug, id }) => [slug, id]));
  const rows = parseOpinions(await readFile(path, 'utf8'), [...ids.keys()]);

  const found = await db
    .select({ titleId: titles.imdbId })
    .from(titles)
    .where(inArray(titles.imdbId, [...new Set(rows.map(({ titleId }) => titleId))]));
  const known = new Set(found.map(({ titleId }) => titleId));
  const loadable = rows.filter(({ titleId }) => known.has(titleId));

  let written = 0;
  await db.transaction(async (tx) => {
    for (const { slug, ...row } of loadable) {
      if (await loadOpinion(tx, { ...row, viewerId: ids.get(slug)! })) written += 1;
    }
  });
  console.log(
    `opinions:import: ${rows.length} answers read, ${written} written, ${rows.length - loadable.length} for titles not in this database`,
  );
}
