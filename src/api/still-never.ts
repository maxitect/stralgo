import { readViewerOpinions } from '../db/opinions.js';
import { hasOwnTaste, readNeverCandidates, readNeverChecks, readNevers, readTasteOffers, showNeverCheck } from '../db/tastes.js';
import { readWatches } from '../db/watches.js';
import { inLibrary } from '../engine/seen.js';
import { checkFor, heldByOne } from '../engine/still-never.js';
import { personKey, personOf } from '../engine/tastes.js';
import type { HouseholdDb } from '../db/index.js';

/** What a taste is about: by its key, by the id of its card, and as the tables name it. */
export const cardIdOf = (key: string) => (personOf(key) === undefined ? `c:${key}` : key);
export const keyOfSubject = (subject: { personId: number } | { concept: string }) =>
  'personId' in subject ? personKey(subject.personId) : subject.concept;
export const tasteOfKey = (viewerId: number, key: string) => {
  const personId = personOf(key);
  return personId === undefined ? { viewerId, concept: key } : { viewerId, personId };
};

/** What a viewer's `never`s are judged by (SPEC §8.3). */
export async function readStillInputs(db: HouseholdDb, viewerId: number, nevers: Awaited<ReturnType<typeof readNevers>>, offers: Awaited<ReturnType<typeof readTasteOffers>>) {
  return {
    nevers,
    answers: await readViewerOpinions(db, viewerId),
    checks: await readNeverChecks(db, viewerId),
    kept: offers.flatMap(({ kind, concept, keptAt }) => (kind === 'doubted' && keptAt ? [{ key: concept, keptAt }] : [])),
  };
}

/**
 * The one title behind a `never` that _Discover_ asks the viewer about now, if any, and that `never` (SPEC §8.3).
 * `forThem`: somebody else answers for them, who may not touch what they said themselves.
 */
export async function readCheck(db: HouseholdDb, viewerId: number, nevers: Awaited<ReturnType<typeof readNevers>>, now: Date, forThem: boolean) {
  if (!nevers.length) return undefined;
  const inputs = await readStillInputs(db, viewerId, nevers, await readTasteOffers(db, viewerId));
  const candidates = await readNeverCandidates(db, viewerId);
  const watches = await readWatches(db, [...candidates, ...inputs.checks.slice(0, 1).map(({ titleId }) => titleId)]);
  const out = new Set([...watches].flatMap(([titleId, watch]) => (inLibrary(watch) ? [titleId] : [])));
  const found = checkFor(inputs, candidates, now, out);
  if (!found || (forThem && (await hasOwnTaste(db, tasteOfKey(viewerId, found.key))))) return undefined;
  return { ...found, name: nevers.find(({ key }) => key === found.key)!.name };
}

/** The answer to a check says that it was asked, which the page could not where it was offline then. */
export async function noteCheck(db: HouseholdDb, viewerId: number, titleId: string, at: Date, forThem: boolean) {
  const key = heldByOne(await readNevers(db, viewerId)).get(titleId);
  if (key === undefined || (await readNeverChecks(db, viewerId)).some((one) => one.titleId === titleId)) return;
  if (forThem && (await hasOwnTaste(db, tasteOfKey(viewerId, key)))) return;
  await showNeverCheck(db, { viewerId, titleId, key }, at);
}
