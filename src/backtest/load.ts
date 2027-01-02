import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { readDismissals } from '../db/dismissals.js';
import { readPackedVectors } from '../db/embeddings.js';
import type { HouseholdDb } from '../db/index.js';
import { homeRelease } from '../db/home-releases.js';
import { poolMeans } from '../db/pool-means.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { imdbRatings, titlePeople, titleRelated, titles } from '../db/schema/index.js';
import { loadSettings } from '../db/settings.js';
import { readNarrowFine, readStatedTastes, readSubjectTitles } from '../db/tastes.js';
import { ensureViewers } from '../db/viewers.js';
import { concepts } from '../engine/concepts.js';
import { neverTitles } from '../engine/tastes.js';
import type { FullData } from './full.js';
import type { Data } from './run.js';
import { sealAnswers } from './splits.js';

/** Everything the backtest reads from the database. */
export async function loadBacktestData(db: HouseholdDb): Promise<Data> {
  const { releaseRegions } = await loadSettings(db);
  const catalogue = await db
    .select({
      imdbId: titles.imdbId,
      type: titles.type,
      name: titles.name,
      releaseDate: titles.releaseDate,
      homeReleaseDate: await homeRelease(db, releaseRegions),
    })
    .from(titles);
  // IMDb's table holds its whole dataset, so only the catalogue's rows are read
  const ratings = await db
    .select({ titleId: imdbRatings.imdbId, averageRating: imdbRatings.averageRating, voteCount: imdbRatings.voteCount })
    .from(imdbRatings)
    .innerJoin(titles, eq(titles.imdbId, imdbRatings.imdbId));
  const inputs = await loadProfileInputs(db);
  const stated = await readStatedTastes(db);
  const answers = [...stated.concepts, ...(await readNarrowFine(db))];
  const byConcept = await readSubjectTitles(db, new Set(answers.map((taste) => taste.concept)));
  // `never` is left out: the backtest reads no refusal
  const tastes = new Map(
    inputs.viewers.map(({ id }) => {
      const people = stated.people.filter((taste) => taste.viewerId === id);
      return [
        id,
        {
          loved: people.filter((taste) => taste.answer === 'favourite' || taste.answer === 'love'),
          less: people.filter((taste) => taste.answer === 'less'),
          concepts: answers.filter((taste) => taste.viewerId === id),
          byConcept,
        },
      ];
    }),
  );
  return {
    inputs,
    tastes,
    vectors: await readPackedVectors(catalogue.map((title) => title.imdbId)),
    ratings: new Map(ratings.map(({ titleId, ...rating }) => [titleId, rating])),
    means: await poolMeans(),
    links: await db.select().from(titleRelated),
    credits: await db.select().from(titlePeople),
    titles: catalogue,
  };
}

/** The same, with what the full test reads besides: every concept's titles, and what is refused or dismissed. */
export async function loadFullData(db: HouseholdDb): Promise<FullData> {
  const data = await loadBacktestData(db);
  const stated = await readStatedTastes(db);
  const refused = {
    people: stated.people.filter((taste) => taste.answer === 'never'),
    concepts: stated.concepts.filter((taste) => taste.answer === 'never'),
  };
  const answers = [...stated.concepts, ...(await readNarrowFine(db))];
  const byConcept = await readSubjectTitles(
    db,
    new Set([...concepts.map((concept) => concept.slug), ...answers.map((taste) => taste.concept)]),
  );
  return {
    ...data,
    byConcept,
    dismissals: await readDismissals(db),
    never: neverTitles(refused.people, refused.concepts, data.credits, byConcept, answers),
  };
}

/** The same without the answers a list names, as `imdb_id,viewer` lines under a header. `all` still holds them. */
export async function loadSealedData(db: HouseholdDb, path: string) {
  await ensureViewers(db, loadConfig());
  const all = await loadFullData(db);
  const ids = new Map(all.inputs.viewers.map((viewer) => [viewer.slug, viewer.id]));
  const [, ...lines] = readFileSync(path, 'utf8').trim().split('\n');
  const sealed = new Set(
    lines.map((line) => {
      const [titleId, slug = ''] = line.split(',');
      if (!ids.has(slug)) throw new Error('A sealed answer is of no configured viewer');
      return `${titleId},${ids.get(slug)}`;
    }),
  );
  const isSealed = (titleId: string, viewerId: number) => sealed.has(`${titleId},${viewerId}`);
  return { all, data: { ...all, inputs: sealAnswers(all.inputs, isSealed) }, isSealed, count: lines.length };
}
