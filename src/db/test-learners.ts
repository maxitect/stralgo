import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import {
  currentModel,
  embeddingModels,
  imdbRatings,
  librarySnapshots,
  titleEmbeddings,
  titleOpinions,
  titles,
  viewers,
} from './schema/index.js';
import { FIRST_HOUSEHOLD, householdDb, type HouseholdDb } from './index.js';
import { proposeAudience } from './test-db.js';
import { ensureViewers } from './viewers.js';
import { seeded } from '../engine/clusters.js';
import { params } from '../engine/params.js';

/** A synthetic household with a history and answers enough for every part of a learner's test. */
export const alex = { slug: 'alex', name: 'Alex' };
export const sam = { slug: 'sam', name: 'Sam' };

const id = (from: number, i: number) => `tt9${from}${String(i).padStart(5, '0')}`;
export const day = (number: number) => new Date(Date.UTC(2026, 0, number, 12));
/** When the seeded answers were given. */
export const ANSWERED = day(60);

// An angle from 0, what the household likes, to 1.5, what it does not
const catalogueOf = (length: number) => Array.from({ length }, (_, i) => ({ imdbId: id(0, i), angle: (i % 20) / 13 }));
const answered = Array.from({ length: 48 }, (_, i) => ({ imdbId: id(1, i), angle: i % 2 ? 1.5 - (i % 9) / 20 : (i % 9) / 20 }));
const watched = Array.from({ length: 30 }, (_, i) => ({ imdbId: id(2, i), angle: (i % 9) / 20 }));

const vectorAt = (angle: number) =>
  Array.from({ length: currentModel.dimension }, (_, i) => [Math.cos(angle), Math.sin(angle)][i] ?? 0);

/** The opinion of the seeded answer on a title: liked near the household's angle, disliked far from it. */
const opinionOf = (i: number) => (i % 2 ? ('disliked' as const) : ('loved' as const));

/** `size` is the titles nobody has seen: rows hold them all where it is small, so that no version differs there. */
export async function seedHousehold(household: (typeof alex)[] = [alex, sam], size = 40, db: HouseholdDb = householdDb(FIRST_HOUSEHOLD)) {
  // The release regions are read from the settings. A test with a configuration of its own keeps it
  if (!existsSync(process.env.CONFIG_PATH!)) {
    const path = join(mkdtempSync(join(tmpdir(), 'stralgo-learners-')), 'config.json');
    writeFileSync(path, JSON.stringify({ viewers: household, region: 'GB' }));
    vi.stubEnv('CONFIG_PATH', path);
  }
  await ensureViewers(db, { viewers: household });
  await db.insert(embeddingModels).values(currentModel).onConflictDoNothing();
  const all = [...catalogueOf(size), ...answered, ...watched];
  await db.insert(titles).values(
    all.map(({ imdbId }, i) => ({
      imdbId,
      name: `Name ${imdbId}`,
      type: i % 2 ? ('series' as const) : ('movie' as const),
      releaseDate: '2015-01-01',
    })),
  );
  const random = seeded(7);
  await db
    .insert(imdbRatings)
    .values(all.map(({ imdbId }) => ({ imdbId, averageRating: 6.5 + 2.5 * random(), voteCount: 50_000 })));
  await db.insert(titleEmbeddings).values(
    all.map(({ imdbId, angle }) => ({ titleId: imdbId, modelId: currentModel.id, documentHash: imdbId, embedding: vectorAt(angle) })),
  );
  const found = (await db.select().from(viewers)).filter((one) => one.active);
  await db.insert(librarySnapshots).values(
    watched.map(({ imdbId }, i) => ({
      titleId: imdbId,
      name: imdbId,
      stremioType: 'movie',
      removed: false,
      temp: false,
      mtime: day(i + 1),
      lastWatched: day(i + 1),
      timeWatched: 100,
      timeOffset: 0,
      duration: 100,
      overallTimeWatched: 100,
      timesWatched: 1,
      flaggedWatched: 1,
      videoId: imdbId,
      capturedAt: day(i + 1),
    })),
  );
  for (const { imdbId } of watched) await proposeAudience(db, imdbId, found.map((one) => one.id), 'auto', 1);
  await db.insert(titleOpinions).values(
    found.flatMap(({ id: viewerId }) =>
      answered.map(({ imdbId }, i) => ({
        titleId: imdbId,
        viewerId,
        opinion: opinionOf(i),
        createdAt: ANSWERED,
        updatedAt: ANSWERED,
      })),
    ),
  );
  return { viewerIds: found.map((one) => one.id), answeredIds: answered.map((one) => one.imdbId) };
}

/**
 * Cheaper clusters and fits for the tests, which try neither: a test of a learner builds some hundred profiles, and
 * most of its time would go into them.
 */
export function quicklyFitted() {
  Object.assign(params as Record<'cluster_restarts' | 'cluster_k_max' | 'learned_max_steps', number>, {
    cluster_restarts: 1,
    cluster_k_max: 3,
    learned_max_steps: 100,
  });
}
