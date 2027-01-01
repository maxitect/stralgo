import { readViewerOpinions } from '../db/opinions.js';
import {
  hasOwnTaste,
  readKeywordsOf,
  readListedTitles,
  readNevers,
  readSubjectTitles,
  readTasteOffers,
  readTitleStanding,
  readViewerConceptTastes,
} from '../db/tastes.js';
import { entityKey, listed } from '../engine/concepts.js';
import { tellsStory } from '../engine/keywords.js';
import { params } from '../engine/params.js';
import { placed } from '../engine/placed.js';
import { against, isTold, offerFor, refusedGroups } from '../engine/refusals.js';
import { doubtedNevers } from '../engine/still-never.js';
import { readStillInputs, tasteOfKey } from './still-never.js';
import type { HouseholdDb } from '../db/index.js';

type Offers = Awaited<ReturnType<typeof readTasteOffers>>;
type Nevers = Awaited<ReturnType<typeof readNevers>>;

/** The groups that the viewer keeps turning down. */
async function readRefused(db: HouseholdDb, viewerId: number, nevers: Nevers, offers: Offers) {
  const answers = await readViewerOpinions(db, viewerId);
  const refused = answers.filter(against).map(({ titleId }) => titleId);
  const least = Math.ceil(params.refused_min_titles * params.refused_min_share);
  if (refused.length < least) return [];
  const found = await readKeywordsOf(refused, { min: least, size: params.taste_placed_min_titles });
  const keywords = found.filter(({ name }) => tellsStory(name)).map(({ id }) => entityKey('keyword', id));
  return refusedGroups({
    answers,
    groups: new Map([...(await readListedTitles(db, [...listed, ...placed])), ...(await readSubjectTitles(db, new Set(keywords)))]),
    said: await readViewerConceptTastes(db, viewerId),
    never: new Set(nevers.flatMap(({ titleIds }) => [...titleIds])),
    offers: offers.filter(({ kind }) => kind === 'refused'),
    ...(await readTitleStanding()),
  });
}

/** The `never`s that the viewer's answers speak against. Somebody who answers for them is told of none they gave themselves. */
async function readDoubted(db: HouseholdDb, viewerId: number, nevers: Nevers, offers: Offers, now: Date, forThem: boolean) {
  const rested = nevers.some(({ since }) => now.getTime() - since.getTime() >= params.never_rest_days * 86_400_000);
  if (!rested) return [];
  const { franchises } = await readTitleStanding();
  const doubted = doubtedNevers({ ...(await readStillInputs(db, viewerId, nevers, offers)), franchises }, now);
  if (!forThem) return doubted;
  const theirs = await Promise.all(doubted.map(({ key }) => hasOwnTaste(db, tasteOfKey(viewerId, key))));
  return doubted.filter((_, i) => !theirs[i]);
}

/**
 * What one page offers the viewer about their tastes, if anything (SPEC §8.3): a `never` to think again about, or else
 * what they keep turning down, unless that is not wanted. `today`: in the configured timezone.
 */
export async function readOffer(db: HouseholdDb, viewerId: number, page: 'rate' | 'tastes', today: string, now: Date, { forThem = false, refused: wanted = true } = {}) {
  const offers = await readTasteOffers(db, viewerId);
  const told = offers.find(({ offeredOn }) => offeredOn === today);
  if (told && isTold(page, told)) return undefined;
  const nevers = await readNevers(db, viewerId);
  if (told?.kind !== 'refused') {
    const doubted = offerFor(page, today, offers, await readDoubted(db, viewerId, nevers, offers, now, forThem));
    if (doubted) return { kind: 'doubted' as const, ...doubted };
    if (told) return undefined;
  }
  if (!wanted) return undefined;
  const refused = offerFor(page, today, offers, await readRefused(db, viewerId, nevers, offers));
  return refused && { kind: 'refused' as const, ...refused };
}
