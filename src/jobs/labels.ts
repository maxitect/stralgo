import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { asc, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { activeViewers, readLabels, writeLabel } from '../db/labels.js';
import type { HouseholdDb } from '../db/index.js';
import { titleAudiences, titles } from '../db/schema/index.js';
import { isImdbId } from './library-row.js';
import { NOBODY } from '../db/audiences.js';

// Labels are personal data: the one place they are written (SPEC §10.5)
const directory = '.private/labels';
const header = 'imdb_id,viewer,seen_before';
// The line of a title that nobody watched names no viewer
const NO_VIEWER = '';

async function labellingViewers(db: HouseholdDb) {
  const viewers = await activeViewers(db);
  if (viewers.length < 2) throw new Error('One viewer is configured: there is nothing to label');
  return viewers;
}

/** Writes every manual audience as CSV, one line per title per viewer, or one line with none. */
export async function exportLabels(db: HouseholdDb): Promise<void> {
  const viewers = await labellingViewers(db);
  const slugs = new Map(viewers.map(({ id, slug }) => [id, slug]));
  const labelled = await db.select({ titleId: titleAudiences.titleId }).from(titleAudiences).orderBy(asc(titleAudiences.titleId));
  const labels = await readLabels(db, labelled.map(({ titleId }) => titleId));
  const lines = [...labels]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([titleId, { viewerIds, seenBy }]) =>
      viewerIds.length
        ? viewerIds.map((id) => `${titleId},${slugs.get(id)},${seenBy.includes(id)}`)
        : [`${titleId},${NO_VIEWER},false`],
    );

  await mkdir(directory, { recursive: true });
  const path = join(directory, `labels-${new Date().toISOString().replaceAll(':', '-')}.csv`);
  await writeFile(path, `${[header, ...lines].join('\n')}\n`, { mode: 0o600, flag: 'wx' });
  console.log(`labels:export: ${labels.size} titles, ${lines.length} lines, written to ${path}`);
}

function parseLabels(text: string, slugs: string[]) {
  const line = z.tuple([
    z.string().refine(isImdbId, { error: 'must be an IMDb id' }),
    z.enum([...slugs, NO_VIEWER], { error: 'must be a configured viewer, or empty for nobody' }),
    z.enum(['true', 'false']),
  ]);
  const [first, ...rest] = text.trimEnd().split(/\r?\n/);
  if (first !== header) throw new Error(`Line 1 must be "${header}"`);

  const byTitle = new Map<string, Map<string, boolean>>();
  rest.forEach((row, index) => {
    const parsed = line.safeParse(row.split(','));
    if (!parsed.success) throw new Error(`Invalid line ${index + 2}:\n${z.prettifyError(parsed.error)}`);
    const [titleId, slug, seen] = parsed.data;
    const audience = byTitle.get(titleId) ?? new Map<string, boolean>();
    if (audience.has(slug)) throw new Error(`Line ${index + 2} repeats a title and viewer`);
    if (audience.size && (slug === NO_VIEWER || audience.has(NO_VIEWER))) {
      throw new Error(`Line ${index + 2} names a viewer and nobody for one title`);
    }
    if (slug === NO_VIEWER && seen === 'true') throw new Error(`Line ${index + 2} marks nobody as having seen it`);
    byTitle.set(titleId, audience.set(slug, seen === 'true'));
  });
  return byTitle;
}

/** Loads an exported CSV. An invalid line stops it before anything is written. */
export async function importLabels(db: HouseholdDb, [path]: string[]): Promise<void> {
  if (!path) throw new Error('Usage: labels:import <file>');
  const viewers = await labellingViewers(db);
  const ids = new Map(viewers.map(({ slug, id }) => [slug, id]));
  const labels = parseLabels(await readFile(path, 'utf8'), [...ids.keys()]);

  const found = await db.select({ titleId: titles.imdbId }).from(titles).where(inArray(titles.imdbId, [...labels.keys()]));
  const known = new Set(found.map(({ titleId }) => titleId));
  const current = await readLabels(db, [...known]);
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((id) => b.includes(id));

  let written = 0;
  await db.transaction(async (tx) => {
    for (const [titleId, audience] of labels) {
      if (!known.has(titleId)) continue;
      const viewerIds = [...audience.keys()].flatMap((slug) => (slug === NO_VIEWER ? [] : [ids.get(slug)!]));
      const seenBy = [...audience].flatMap(([slug, seen]) => (seen ? [ids.get(slug)!] : []));
      const stored = current.get(titleId);
      if (stored && same(stored.viewerIds, viewerIds) && same(stored.seenBy, seenBy)) continue;
      await writeLabel(tx, titleId, audience.has(NO_VIEWER) ? NOBODY : viewerIds, seenBy);
      written += 1;
    }
  });
  console.log(`labels:import: ${labels.size} titles read, ${written} written, ${labels.size - known.size} not in this database`);
}
