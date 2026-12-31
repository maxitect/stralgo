import { readViewerOpinions } from '../db/opinions.js';
import {
  readKeywordsOf,
  readListedTitles,
  readNeverTitles,
  readSubjectTitles,
  readTasteOffers,
  readTitleStanding,
  readViewerConceptTastes,
} from '../db/tastes.js';
import { entityKey, listed } from '../engine/concepts.js';
import { tellsStory } from '../engine/keywords.js';
import { params } from '../engine/params.js';
import { placed } from '../engine/placed.js';
import { offerFor, refusedGroups } from '../engine/refusals.js';

/** What one page tells the viewer that they keep turning down, if anything (SPEC §8.3). `today`: in the configured timezone. */
export async function readOffer(viewerId: number, page: 'rate' | 'tastes', today: string) {
  const offers = await readTasteOffers(viewerId);
  const told = offers.find(({ offeredOn }) => offeredOn === today);
  if (told && (told.keptAt || (page === 'rate' ? told.rateAt : told.tastesAt))) return undefined;
  const answers = await readViewerOpinions(viewerId);
  const refused = answers.filter(({ opinion }) => opinion === 'not_interested' || opinion === 'disliked').map(({ titleId }) => titleId);
  const least = Math.ceil(params.refused_min_titles * params.refused_min_share);
  if (refused.length < least) return undefined;
  const found = await readKeywordsOf(refused, { min: least, size: params.taste_placed_min_titles });
  const keywords = found.filter(({ name }) => tellsStory(name)).map(({ id }) => entityKey('keyword', id));
  const fitting = refusedGroups({
    answers,
    groups: new Map([...(await readListedTitles([...listed, ...placed])), ...(await readSubjectTitles(new Set(keywords)))]),
    said: await readViewerConceptTastes(viewerId),
    never: await readNeverTitles(viewerId),
    offers,
    ...(await readTitleStanding()),
  });
  return offerFor(page, today, offers, fitting);
}
