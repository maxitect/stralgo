import { activeViewers } from '../db/labels.js';
import { loadTastes } from '../db/rows-inputs.js';
import { entityKey, listed } from '../engine/concepts.js';
import { placed, placedTitles, spokenTitles } from '../engine/placed.js';
import { conceptTitles, neverTitles } from '../engine/tastes.js';
import type { Checked } from './curator-check.js';
import type { HouseholdDb } from '../db/index.js';

type Details = NonNullable<Checked['details']>;

/**
 * The titles of each concept, universe, studio, channel and keyword among those the catalogue has no details of, by what
 * TMDB says of them. IMDb's genres, the judgements and the corrections come once a title is held.
 */
function subjectsOf(found: readonly { titleId: string; type: Checked['pick']['type']; details: Details }[]) {
  const genres = found.flatMap(({ titleId, details }) => details.shared.genres.map(({ id }) => ({ titleId, genreId: id })));
  const keywords = found.flatMap(({ titleId, details }) => details.keywords.map(({ id, name }) => ({ titleId, keywordId: id, name })));
  const texts = found.map(({ titleId, type, details }) => ({
    titleId,
    type,
    name: details.scalars.name,
    overview: details.shared.overview || null,
  }));
  const countries = found.flatMap(({ titleId, details }) =>
    [...new Set(details.shared.origin_country)].map((countryCode) => ({ titleId, countryCode })),
  );
  const nothing = { imdbGenres: [], wikipediaCategories: [], wikidataGenres: [] };
  const collections = found.map(({ titleId, details }) => ({ titleId, collectionId: details.production.collection?.id ?? null }));
  const wider = conceptTitles(listed, { ...nothing, genres, keywords, texts, collections });
  const links = found.flatMap(({ titleId, details }) => [
    ...details.production.companies.map(({ id }) => ({ titleId, key: entityKey('studio', id) })),
    ...details.networks.map(({ id }) => ({ titleId, key: entityKey('channel', id) })),
    ...details.keywords.map(({ id }) => ({ titleId, key: entityKey('keyword', id) })),
  ]);
  return new Map<string, ReadonlySet<string>>([
    ...wider,
    ...placedTitles(placed.filter((one) => 'country' in one), wider, { ...nothing, titles: texts, countries, genres, keywords }, []),
    ...spokenTitles(
      placed.filter((one) => 'languages' in one),
      found.map(({ titleId, type, details }) => ({
        titleId,
        type,
        originalLanguage: details.shared.original_language,
        countries: details.shared.origin_country,
      })),
      [],
    ),
    ...[...Map.groupBy(links, ({ key }) => key)].map(([key, of]) => [key, new Set(of.map(({ titleId }) => titleId))] as const),
  ]);
}

/**
 * The picks, each valid one that a viewer's `never` keeps out of the shared row marked (SPEC §7.2 step 4). With one
 * viewer no row is shared, and none is.
 */
export async function withNevers(db: HouseholdDb, checked: Checked[]): Promise<Checked[]> {
  if ((await activeViewers(db)).length < 2) return checked;
  const { never, byConcept, concepts } = await loadTastes(db);
  const unheld = checked.flatMap(({ outcome, found, pick: { type }, details }) =>
    outcome === 'valid' && details ? [{ titleId: found!.imdbId, type, details }] : [],
  );
  const ofUnheld = subjectsOf(unheld);
  const all = new Map([...byConcept.keys(), ...concepts.map(({ concept }) => concept)].map((key) => [
    key,
    new Set([...(byConcept.get(key) ?? []), ...(ofUnheld.get(key) ?? [])]),
  ]));
  const credits = unheld.flatMap(({ titleId, details }) =>
    details.people.map(({ id, role, billingOrder }) => ({ titleId, personId: id, role, billingOrder })),
  );
  const refused = neverTitles(never.people, never.concepts, [...never.credits, ...credits], all, concepts);
  return checked.map((one) =>
    one.outcome === 'valid' && [...refused.values()].some((titleIds) => titleIds.has(one.found!.imdbId)) ? { ...one, against: true } : one,
  );
}
