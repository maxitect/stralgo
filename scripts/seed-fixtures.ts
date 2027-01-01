// Loads the synthetic Stremio library into `titles` and `library_snapshots`, with synthetic related titles, rated, for
// `rebuild` to rank and episodes for its series, and gives every title a synthetic vector. A few impressions give the
// Stats page something to count. Running it again changes nothing.
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { closeDb, FIRST_HOUSEHOLD, householdDb } from '../src/db/index.js';
import {
  currentModel,
  embeddingModels,
  imdbRatings,
  impressions,
  libraryItems,
  librarySnapshots,
  seriesEpisodes,
  titleEmbeddings,
  titleRelated,
  titles,
  titleSources,
  titleType,
} from '../src/db/schema/index.js';
import { isWatched } from '../src/engine/naive.js';
import { toEpisodeRows } from '../src/jobs/episode-rows.js';
import { isImdbId, toLibraryRow } from '../src/jobs/library-row.js';
import { libraryItemSchema } from '../src/sources/stremio.js';
import { seasonSchema } from '../src/sources/tmdb.js';

// The synthetic library is the first household's
const db = householdDb(FIRST_HOUSEHOLD);

const fixture = new URL('../fixtures/stremio/library.json', import.meta.url);
const items = z
  .array(libraryItemSchema)
  .parse(JSON.parse(readFileSync(fixture, 'utf8')))
  .filter((item) => isImdbId(item._id));

const rows = items.map(toLibraryRow);
const seasonsFile = new URL('../fixtures/tmdb/library-seasons.json', import.meta.url);
const episodes = Object.entries(
  z.record(z.string(), z.array(seasonSchema)).parse(JSON.parse(readFileSync(seasonsFile, 'utf8'))),
).flatMap(([titleId, seasons]) => toEpisodeRows(titleId, seasons));
const seeds = rows.filter((row) => isWatched({ ...row, videoId: row.videoId ?? null, watched: row.watched ?? null }));
// Enough of each type to leave the viewers' rows something once the shared rows have taken theirs
const SUGGESTIONS = 300;
const related = Array.from({ length: SUGGESTIONS }, (_, index) => ({
  imdbId: `tt99100${String(index + 1).padStart(2, '0')}`,
  name: `Synthetic Suggestion ${index + 1}`,
  type: index % 2 ? ('series' as const) : ('movie' as const),
  popularity: SUGGESTIONS - index,
  releaseDate: `${2020 + (index % 6)}-01-01`,
}));
// Above the vote and quality floors, so that `rebuild` can place every one
const ratings = related.map(({ imdbId }, index) => ({
  imdbId,
  averageRating: 7 + (index % 20) / 10,
  voteCount: 5000 + 100 * index,
}));
// Each related title gets one to three seeds, so both the count and the popularity order show
const links = related.flatMap(({ imdbId }, index) =>
  Array.from({ length: (index % 3) + 1 }, (_, seed) => ({
    seedTitleId: seeds[(index + seed) % seeds.length]!.titleId,
    titleId: imdbId,
  })),
);

// Four groups, in turn down the list: the vectors of a group are close, and two groups are near orthogonal
const GROUPS = 4;
const vector = (index: number) => {
  const values = Array.from({ length: currentModel.dimension }, (_, i) =>
    i % GROUPS === index % GROUPS ? 1 + 0.5 * Math.sin((index + 1) * (i + 1)) : 0,
  );
  const length = Math.hypot(...values);
  return values.map((value) => value / length);
};
const embeddings = [...items.map((item) => item._id), ...related.map((title) => title.imdbId)].map((titleId, index) => ({
  titleId,
  modelId: currentModel.id,
  embedding: vector(index),
  // No document hashes to this, so a real `embed` run replaces the vector
  documentHash: 'synthetic',
}));

// SPEC §9.3: rows shown before a fixture play, after one, and with no play at all, for the Stats page
const shown = (
  [
    ['tt9900003', 'for-alex-movie', '2026-12-16'],
    ['tt9900003', 'for-us-movie', '2026-12-17'],
    ['tt9900006', 'for-us-movie', '2026-12-14'],
    ['tt9900018', 'for-us-series', '2026-12-18'],
    ['tt9900015', 'for-us-series', '2026-12-10'],
    ['tt9910001', 'for-us-movie', '2026-12-14'],
  ] as const
).map(([titleId, rowId, shownOn]) => ({
  titleId,
  rowId,
  position: 1,
  shownOn,
  createdAt: new Date(`${shownOn}T12:00:00Z`),
}));

await db.transaction(async (tx) => {
  await tx
    .insert(titles)
    .values(items.map((item) => ({ imdbId: item._id, name: item.name, type: z.enum(titleType.enumValues).parse(item.type) })))
    .onConflictDoNothing();
  // Snapshots are history, so only a title with none gets one
  const stored = new Set((await tx.select().from(libraryItems)).map((item) => item.titleId));
  const unstored = rows.filter((row) => !stored.has(row.titleId));
  if (unstored.length) await tx.insert(librarySnapshots).values(unstored);
  await tx.insert(titles).values(related).onConflictDoNothing();
  await tx.insert(imdbRatings).values(ratings).onConflictDoNothing();
  await tx
    .insert(titleSources)
    .values(links.map((link) => ({ titleId: link.titleId, source: 'tmdb_related' as const })))
    .onConflictDoNothing();
  await tx.insert(titleRelated).values(links).onConflictDoNothing();
  await tx.insert(seriesEpisodes).values(episodes).onConflictDoNothing();
  await tx.insert(embeddingModels).values(currentModel).onConflictDoNothing();
  await tx.insert(titleEmbeddings).values(embeddings).onConflictDoNothing();
  await tx.insert(impressions).values(shown).onConflictDoNothing();
});
await closeDb();
console.log(`Seeded ${items.length} library items, ${related.length} related titles, ${episodes.length} episodes, ${embeddings.length} vectors and ${shown.length} impressions`);
