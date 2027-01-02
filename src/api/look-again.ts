import { latestSucceededRun } from '../db/latest-run.js';
import { readOpinionsToLookAt, readViewerOpinions } from '../db/opinions.js';
import { readCredits } from '../db/people.js';
import { readPackedVectors } from '../db/embeddings.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { readSubjectTitles, readTastesToLookAt } from '../db/tastes.js';
import { readRunCards } from '../db/verdicts.js';
import { readWatches } from '../db/watches.js';
import { shapes } from '../engine/look-again.js';
import { isGuest } from '../engine/people.js';
import { buildProfile } from '../engine/profile.js';
import { isDoubtful, isSeenAnswer } from '../engine/seen.js';
import { servingRows } from './serving-rows.js';
import { type HouseholdDb, whenHouseholdGoes } from '../db/index.js';

/** The titles in the viewer's rows of the latest run. */
async function shownTo(db: HouseholdDb, viewer: { slug: string }) {
  const run = await latestSucceededRun(db);
  const items = run ? await readRunCards(db, run.id, servingRows(viewer.slug)) : [];
  return { runId: run?.id, titleIds: [...new Set(items.map(({ titleId }) => titleId))].sort() };
}

// What shapes a viewer's rows is slow to work out, and a page asks every few answers. The order need not follow them
const cached = new Map<number, { runId: number | undefined; found: Map<string, number> }>();
// Worked out again for the others
whenHouseholdGoes(() => cached.clear());

async function shapesOfRows(db: HouseholdDb, viewer: { id: number; slug: string }, today: Date) {
  const { runId, titleIds } = await shownTo(db, viewer);
  const held = cached.get(viewer.id);
  if (held && held.runId === runId) return held.found;
  const inputs = await loadProfileInputs(db);
  const vectors = new Map<string, ArrayLike<number>>(await readPackedVectors(titleIds));
  for (const { titleId, vector } of inputs.titles) if (vector) vectors.set(titleId, vector);
  // Without vectors no taste clusters are made, which nothing here reads and which take most of the time
  const titles = inputs.titles.map((title) => ({ ...title, vector: undefined }));
  const found = shapes(buildProfile(viewer, { ...inputs, titles }, today), vectors, titleIds);
  cached.set(viewer.id, { runId, found });
  return found;
}

/** The seen answers on titles that only others are said to have watched. */
async function doubtful(db: HouseholdDb, viewerId: number) {
  const seen = (await readViewerOpinions(db, viewerId)).filter(({ opinion }) => isSeenAnswer(opinion));
  const watches = await readWatches(db, seen.map(({ titleId }) => titleId));
  return seen.filter(({ titleId }) => isDoubtful(watches.get(titleId)!, viewerId));
}

/**
 * The viewer's title answers to look at again (SPEC §8.3): those from before the present levels, and those that may be
 * false. Those that shape their present rows most come first.
 */
export async function titlesToLookAt(db: HouseholdDb, viewer: { id: number; slug: string }, today: Date) {
  const maybeFalse = await doubtful(db, viewer.id);
  const asked = new Set(maybeFalse.map(({ titleId }) => titleId));
  const old = (await readOpinionsToLookAt(db, viewer.id)).filter(({ titleId }) => !asked.has(titleId));
  const waiting = [...old, ...maybeFalse];
  if (!waiting.length) return [];
  const weight = await shapesOfRows(db, viewer, today);
  return waiting.toSorted((a, b) => (weight.get(b.titleId) ?? 0) - (weight.get(a.titleId) ?? 0));
}

/**
 * The same of what they said about people, concepts, universes, studios and channels, by card id: the loved ones first,
 * since _fine_ shapes nothing, and among each those of most titles in their rows.
 */
export async function tastesToLookAt(db: HouseholdDb, viewer: { id: number; slug: string }) {
  const waiting = await readTastesToLookAt(db, viewer.id);
  if (!waiting.length) return [];
  const { titleIds } = await shownTo(db, viewer);
  const shown = new Set(titleIds);
  const ofPeople = new Map(
    [...Map.groupBy((await readCredits(titleIds)).filter((credit) => !isGuest(credit)), ({ personId }) => `p${personId}`)].map(
      ([id, credits]) => [id, new Set(credits.map(({ titleId }) => titleId)).size],
    ),
  );
  const ofConcepts = await readSubjectTitles(db, new Set(waiting.flatMap(({ id }) => (id.startsWith('c:') ? [id.slice(2)] : []))));
  const count = (id: string) =>
    ofPeople.get(id) ?? [...(ofConcepts.get(id.slice(2)) ?? [])].filter((titleId) => shown.has(titleId)).length;
  return waiting
    .map((one) => ({ ...one, count: count(one.id) }))
    .sort((a, b) => Number(b.answer === 'love') - Number(a.answer === 'love') || b.count - a.count);
}
