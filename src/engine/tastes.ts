import type {
  conceptTastes,
  keywords,
  personTastes,
  titleGenres,
  titleImdbGenres,
  titleKeywords,
  titlePeople,
  titles,
} from '../db/schema/index.js';
import type { Listed } from './listed.js';
import { params } from './params.js';
import { isGuest } from './people.js';
import { narrowed } from './placed.js';
import { type WikiName, wikiTitles } from './wiki-names.js';

type ViewerId = (typeof personTastes.$inferSelect)['viewerId'];
type PersonId = (typeof personTastes.$inferSelect)['personId'];
type Slug = (typeof conceptTastes.$inferSelect)['concept'];
type Credit = Pick<typeof titlePeople.$inferSelect, 'titleId' | 'personId' | 'role' | 'billingOrder'>;

/** What the titles carry of what the concepts and universes name. Texts are needed only where `loose` marks are. */
export type ConceptTags = {
  genres: readonly (typeof titleGenres.$inferSelect)[];
  imdbGenres: readonly (typeof titleImdbGenres.$inferSelect)[];
  keywords: readonly (typeof titleKeywords.$inferSelect & Pick<typeof keywords.$inferSelect, 'name'>)[];
  collections: readonly (Pick<typeof titles.$inferSelect, 'collectionId'> & { titleId: string })[];
  texts: readonly (Pick<typeof titles.$inferSelect, 'name' | 'overview'> & { titleId: string })[];
  wikidataGenres: readonly WikiName[];
  wikipediaCategories: readonly WikiName[];
};

/**
 * The titles about each concept and universe, by slug (SPEC §8.3). A title is a member through a telling mark, or
 * through enough loose ones.
 */
export function conceptTitles(list: readonly Listed[], tags: ConceptTags): Map<Slug, Set<string>> {
  const titlesBy = <T extends { titleId: string }, K>(rows: readonly T[], key: (row: T) => K) => {
    const groups = Map.groupBy(rows, key);
    return (keys: readonly NonNullable<K>[]) =>
      new Set(keys.flatMap((one) => groups.get(one) ?? []).map(({ titleId }) => titleId));
  };
  const ofGenres = titlesBy(tags.genres, ({ genreId }) => genreId);
  const ofImdb = titlesBy(tags.imdbGenres, ({ genre }) => genre);
  const ofKeywords = titlesBy(tags.keywords, ({ name }) => name);
  const ofKeywordIds = titlesBy(tags.keywords, ({ keywordId }) => keywordId);
  const ofCollections = titlesBy(tags.collections, ({ collectionId }) => collectionId);
  const texts = new Map(tags.texts.map(({ titleId, name, overview }) => [titleId, `${name}\n${overview ?? ''}`]));

  const members = (concept: Listed) => {
    const found = new Set([
      ...ofGenres(concept.genres),
      ...ofImdb(concept.imdb),
      ...ofKeywords(concept.keywords),
      ...ofKeywordIds(concept.keywordIds),
      ...ofCollections(concept.collections),
      ...wikiTitles(concept.slug, tags.wikidataGenres, tags.wikipediaCategories),
    ]);
    for (const { genres, imdb, without = [] } of concept.together) {
      const barred = ofGenres(without);
      const [first, ...others] = [...genres.map((genre) => ofGenres([genre])), ...imdb.map((genre) => ofImdb([genre]))];
      for (const titleId of first ?? []) {
        if (!barred.has(titleId) && others.every((one) => one.has(titleId))) found.add(titleId);
      }
    }

    const evidence = new Map<string, number>();
    const count = (titleId: string) => evidence.set(titleId, (evidence.get(titleId) ?? 0) + 1);
    for (const name of concept.loose) ofKeywords([name]).forEach(count);
    for (const titleId of ofImdb(concept.besideImdb)) if (evidence.has(titleId)) count(titleId);
    for (const genre of concept.looseImdb) ofImdb([genre]).forEach(count);
    const needed = concept.strict ? params.concept_min_evidence_strict : params.concept_min_evidence;
    for (const [titleId, marks] of evidence) {
      const borneOut = concept.about?.test(texts.get(titleId) ?? '') ? 1 : 0;
      if (marks + borneOut >= needed) found.add(titleId);
    }

    if (concept.within) {
      const within = new Set([...ofGenres(concept.within.genres ?? []), ...ofImdb(concept.within.imdb ?? [])]);
      for (const titleId of found) if (!within.has(titleId)) found.delete(titleId);
    }
    if (concept.without) {
      const without = [...ofGenres(concept.without.genres ?? []), ...ofKeywords(concept.without.keywords ?? [])];
      for (const titleId of without) found.delete(titleId);
    }
    return found;
  };
  return new Map(list.map((concept) => [concept.slug, members(concept)]));
}

/**
 * The titles that each `never` of each viewer keeps out (SPEC §6.1), by the key of the concept or by `p` and the
 * person's id: those of a concept, and those a person is in the stored cast of, as more than a guest, or directed or
 * created. `answered` holds every answer about a concept that says something: one about a narrower concept goes before
 * a `never` about a wider one. A title that two of them keep out is under both.
 */
export function neverGroups(
  people: readonly Pick<typeof personTastes.$inferSelect, 'viewerId' | 'personId'>[],
  refused: readonly Pick<typeof conceptTastes.$inferSelect, 'viewerId' | 'concept'>[],
  credits: readonly Credit[],
  byConcept: ReadonlyMap<Slug, ReadonlySet<string>>,
  answered: readonly Pick<typeof conceptTastes.$inferSelect, 'viewerId' | 'concept'>[] = refused,
) {
  const byPerson = Map.groupBy(
    credits.filter((credit) => !isGuest(credit)),
    ({ personId }) => personId,
  );
  const ofPeople = people.map(({ viewerId, personId }) => ({
    viewerId,
    key: personKey(personId),
    titleIds: new Set(byPerson.get(personId)?.map(({ titleId }) => titleId)),
  }));
  const ofConcepts = [...Map.groupBy(refused, (one) => one.viewerId)].flatMap(([viewerId, mine]) => {
    const never = new Set(mine.map(({ concept }) => concept));
    const others = answered.flatMap((one) => (one.viewerId === viewerId && !never.has(one.concept) ? [one.concept] : []));
    const left = narrowed(new Set(others), byConcept);
    return [...never].map((key) => ({ viewerId, key, titleIds: left.get(key) ?? new Set<string>() }));
  });
  return Map.groupBy([...ofPeople, ...ofConcepts], ({ viewerId }) => viewerId);
}

/** The key of a person among those of the concepts, studios and the rest. */
export const personKey = (personId: PersonId) => `p${personId}`;
export const personOf = (key: string): PersonId | undefined => {
  const id = /^p(\d+)$/.exec(key)?.[1];
  return id === undefined ? undefined : Number(id);
};

/** The titles that each viewer's `never` answers keep out together, by `neverGroups`. */
export const neverTitles = (...given: Parameters<typeof neverGroups>): Map<ViewerId, Set<string>> =>
  new Map(
    [...neverGroups(...given)].flatMap(([viewerId, groups]) => {
      const titleIds = new Set(groups.flatMap((group) => [...group.titleIds]));
      return titleIds.size ? [[viewerId, titleIds] as const] : [];
    }),
  );

type ConceptAnswer = Pick<typeof conceptTastes.$inferSelect, 'concept' | 'answer'>;

/**
 * The `concept` component of each title one viewer's `favourite`, `love` or `less` answers name (SPEC §6.3):
 * `favourite_concept_value` with any favourite, else `loved_concept_value` with any loved concept, less 1 with any
 * `less` one, so that further matches add nothing. `loved` is the first favourite in the order of the answers, else the
 * first loved one, and `less` lists those that count against the title. An answer about a narrower concept, `never` and
 * `fine` too, takes its titles out of the wider ones first.
 */
export function viewerConcepts(answers: readonly ConceptAnswer[], byConcept: ReadonlyMap<Slug, ReadonlySet<string>>) {
  const found = new Map<string, { value: number; loved?: Slug; less: Slug[] }>();
  const worth = { favourite: params.favourite_concept_value, love: params.loved_concept_value } as const;
  const said = answers.flatMap(({ concept, answer }) => (answer === 'skip' ? [] : [concept]));
  const left = narrowed(new Set(said), byConcept);
  const of = (wanted: ConceptAnswer['answer']) => answers.filter(({ answer }) => answer === wanted);
  // The favourites first, so that a title takes the most it is worth
  for (const { concept, answer } of [...of('favourite'), ...of('love'), ...of('less')]) {
    for (const titleId of left.get(concept) ?? []) {
      let part = found.get(titleId);
      if (!part) found.set(titleId, (part = { value: 0, less: [] }));
      if (answer === 'favourite' || answer === 'love') {
        if (!part.loved) Object.assign(part, { loved: concept, value: worth[answer] });
      } else {
        if (!part.less.length) part.value -= 1;
        part.less.push(concept);
      }
    }
  }
  return found;
}

export type ViewerConcepts = ReturnType<typeof viewerConcepts>;

/**
 * The people in the order they are asked about (SPEC §8.3): those who recur in what the viewer liked, then those
 * with most titles, every `taste_comedy_every`th of them a performer known for comedy.
 */
export function orderPeople(recurring: readonly PersonId[], most: readonly PersonId[], comedians: readonly PersonId[]) {
  const found = new Set(recurring);
  const queues = [most, comedians].map((ids) => ids.values());
  const next = (queue: IteratorObject<PersonId>) => {
    for (let step = queue.next(); !step.done; step = queue.next()) {
      if (!found.has(step.value)) return step.value;
    }
    return undefined;
  };
  for (let place = 1; ; place++) {
    const turn = place % params.taste_comedy_every === 0 ? [1, 0] : [0, 1];
    const id = next(queues[turn[0]!]!) ?? next(queues[turn[1]!]!);
    if (id === undefined) return [...found];
    found.add(id);
  }
}

/** The concepts in the order they are asked about: those of most of the titles the viewer rated, then the largest. */
export function orderConcepts(byConcept: ReadonlyMap<Slug, ReadonlySet<string>>, rated: ReadonlySet<string>) {
  return [...byConcept]
    .map(([slug, titles]) => ({ slug, size: titles.size, rated: [...rated].filter((id) => titles.has(id)).length }))
    .filter(({ size }) => size > 0)
    .sort((a, b) => b.rated - a.rated || b.size - a.size || a.slug.localeCompare(b.slug));
}

/**
 * Whether a person is known by face rather than by name (SPEC §8.3): in more of their titles in front of the camera
 * than behind it, or billed high in enough of them.
 */
export const knownByFace = ({ titles, cast, behind, topBilled }: { titles: number; cast: number; behind: number; topBilled: number }) =>
  cast > behind || (titles > 0 && topBilled >= titles * params.taste_face_share);
