import type { conceptTastes, personTastes, titleGenres, titleKeywords, titlePeople, keywords, titles } from '../db/schema/index.js';
import type { concepts } from './concepts.js';
import type { universes } from './universes.js';
import { params } from './params.js';
import { isGuest } from './people.js';

type ViewerId = (typeof personTastes.$inferSelect)['viewerId'];
type PersonId = (typeof personTastes.$inferSelect)['personId'];
type Slug = (typeof conceptTastes.$inferSelect)['concept'];
type Concept = (typeof concepts)[number] | (typeof universes)[number];
type Credit = Pick<typeof titlePeople.$inferSelect, 'titleId' | 'personId' | 'role' | 'billingOrder'>;

/** The genres, keywords and film series the titles carry, of those a concept or universe names. */
export type ConceptTags = {
  genres: readonly (typeof titleGenres.$inferSelect)[];
  keywords: readonly (typeof titleKeywords.$inferSelect & Pick<typeof keywords.$inferSelect, 'name'>)[];
  collections: readonly (Pick<typeof titles.$inferSelect, 'collectionId'> & { titleId: string })[];
};

/** The titles of each concept and universe, by slug. */
export function conceptTitles(list: readonly Concept[], tags: ConceptTags): Map<Slug, Set<string>> {
  const byGenre = Map.groupBy(tags.genres, ({ genreId }) => genreId);
  const byKeyword = Map.groupBy(tags.keywords, ({ name }) => name);
  const byKeywordId = Map.groupBy(tags.keywords, ({ keywordId }) => keywordId);
  const byCollection = Map.groupBy(tags.collections, ({ collectionId }) => collectionId);
  return new Map(
    list.map((concept) => [
      concept.slug,
      new Set(
        [
          ...concept.genres.flatMap((id) => byGenre.get(id) ?? []),
          ...concept.keywords.flatMap((name) => byKeyword.get(name) ?? []),
          ...concept.keywordIds.flatMap((id) => byKeywordId.get(id) ?? []),
          ...concept.collections.flatMap((id) => byCollection.get(id) ?? []),
        ].map(({ titleId }) => titleId),
      ),
    ]),
  );
}

/**
 * The titles each viewer's `never` answers name (SPEC §6.1): those of a concept, and those a person is in the stored
 * cast of, as more than a guest, or directed or created.
 */
export function neverTitles(
  people: readonly Pick<typeof personTastes.$inferSelect, 'viewerId' | 'personId'>[],
  refused: readonly Pick<typeof conceptTastes.$inferSelect, 'viewerId' | 'concept'>[],
  credits: readonly Credit[],
  byConcept: ReadonlyMap<Slug, ReadonlySet<string>>,
): Map<ViewerId, Set<string>> {
  const found = new Map<ViewerId, Set<string>>();
  const add = (viewerId: ViewerId, titleId: string) => {
    let held = found.get(viewerId);
    if (!held) found.set(viewerId, (held = new Set()));
    held.add(titleId);
  };
  const byPerson = Map.groupBy(
    credits.filter((credit) => !isGuest(credit)),
    ({ personId }) => personId,
  );
  for (const { viewerId, personId } of people) {
    for (const { titleId } of byPerson.get(personId) ?? []) add(viewerId, titleId);
  }
  for (const { viewerId, concept } of refused) {
    for (const titleId of byConcept.get(concept) ?? []) add(viewerId, titleId);
  }
  return found;
}

type ConceptAnswer = Pick<typeof conceptTastes.$inferSelect, 'concept' | 'answer'>;

/**
 * The `concept` component of each title one viewer's `love` or `less` answers name (SPEC §6.3):
 * `loved_concept_value` with any loved concept, less 1 with any `less` one, so that further matches add nothing.
 * `loved` is the first loved one in the order of the answers, and `less` lists those that count against the title.
 */
export function viewerConcepts(answers: readonly ConceptAnswer[], byConcept: ReadonlyMap<Slug, ReadonlySet<string>>) {
  const found = new Map<string, { value: number; loved?: Slug; less: Slug[] }>();
  for (const { concept, answer } of answers) {
    if (answer !== 'love' && answer !== 'less') continue;
    for (const titleId of byConcept.get(concept) ?? []) {
      let part = found.get(titleId);
      if (!part) found.set(titleId, (part = { value: 0, less: [] }));
      if (answer === 'love') part.loved ??= concept;
      else part.less.push(concept);
      part.value = (part.loved ? params.loved_concept_value : 0) - (part.less.length ? 1 : 0);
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
