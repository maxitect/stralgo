import type { categoryCorrections, titleCategories, titleImdbGenres } from '../db/schema/index.js';
import { imdbCounterparts } from './concepts.js';

type Slug = (typeof titleCategories.$inferSelect)['category'];
type Members = ReadonlyMap<Slug, ReadonlySet<string>>;

/** What the model has said, and people have put right. */
export type Judged = {
  /** The categories each judged title was judged for: all of the list as it was that day. */
  covers: ReadonlyMap<string, ReadonlySet<Slug>>;
  named: readonly Pick<typeof titleCategories.$inferSelect, 'titleId' | 'category' | 'verdict'>[];
  corrections: readonly Pick<typeof categoryCorrections.$inferSelect, 'titleId' | 'category' | 'belongs'>[];
};

/** The titles that IMDb's genres decide for (SPEC §8.3), by the categories with a counterpart among them. */
export function imdbTitles(rows: readonly (typeof titleImdbGenres.$inferSelect)[]): Members {
  const byGenre = Map.groupBy(rows, ({ genre }) => genre);
  return new Map([...imdbCounterparts].map(([slug, genre]) => [slug, new Set(byGenre.get(genre)?.map(({ titleId }) => titleId))]));
}

/**
 * The titles of each category (SPEC §8.3): a person's correction first, then IMDb's genre, then the stored judgement,
 * then the rules for a title that was not judged for the category. A genre that is missing decides nothing, since IMDb
 * names three at most.
 */
export function categoryTitles(
  byRules: Members,
  byImdb: Members,
  { covers, named, corrections }: Judged,
): Map<Slug, Set<string>> {
  const found = new Map(
    [...byRules].map(([slug, titleIds]) => [slug, new Set([...titleIds].filter((id) => !covers.get(id)?.has(slug)))]),
  );
  for (const { titleId, category, verdict } of named) if (verdict === 'about') found.get(category)?.add(titleId);
  for (const [slug, titleIds] of found) for (const titleId of byImdb.get(slug) ?? []) titleIds.add(titleId);
  for (const { titleId, category, belongs } of corrections) {
    if (belongs) found.get(category)?.add(titleId);
    else found.get(category)?.delete(titleId);
  }
  return found;
}

/** Who puts a title in a category or keeps it out (SPEC §8.3). `others`: it is worked out from other categories, or from its language. */
export type Sayer = 'person' | 'imdb' | 'model' | 'rules' | 'others';

/** For a title and a category, the one whose word `categoryTitles` goes by. */
export function whoSays(byRules: Members, byImdb: Members, { covers, named, corrections }: Judged) {
  const key = (titleId: string, category: Slug) => `${titleId} ${category}`;
  const corrected = new Map(corrections.map((one) => [key(one.titleId, one.category), one.belongs]));
  const about = new Set(named.flatMap((one) => (one.verdict === 'about' ? [key(one.titleId, one.category)] : [])));
  return (titleId: string, category: Slug): { by: Sayer; belongs: boolean } => {
    const said = corrected.get(key(titleId, category));
    if (said !== undefined) return { by: 'person', belongs: said };
    if (byImdb.get(category)?.has(titleId)) return { by: 'imdb', belongs: true };
    const named = about.has(key(titleId, category));
    if (named || covers.get(titleId)?.has(category)) return { by: 'model', belongs: named };
    return { by: 'rules', belongs: byRules.get(category)?.has(titleId) ?? false };
  };
}

/** The titles that are in a category after and not before, and the reverse, among `titleIds`. */
export function categoryChanges(before: Members, after: Members, titleIds: Iterable<string>) {
  const among = [...titleIds];
  return [...after].flatMap(([category, members]) =>
    among.flatMap((titleId) => {
      const joined = members.has(titleId);
      return joined === (before.get(category)?.has(titleId) ?? false) ? [] : [{ titleId, category, joined }];
    }),
  );
}

/** Titles that went wrong before, and where they must and must not be. Each run is checked against them, by name. */
export const namedCases: readonly { titleId: string; name: string; in: readonly Slug[]; out: readonly Slug[] }[] = [
  { titleId: 'tt0208092', name: 'Snatch', in: ['crime', 'gangsters'], out: ['sport'] },
  { titleId: 'tt1475582', name: 'Sherlock', in: ['whodunnit'], out: ['medical'] },
];

/** Where the judgement alone goes against a named case or a correction: one line for each, never a share. */
export function disagreements(
  { covers, named }: Pick<Judged, 'covers' | 'named'>,
  expected: readonly { titleId: string; name: string; category: Slug; belongs: boolean }[],
): string[] {
  const about = new Set(named.flatMap((one) => (one.verdict === 'about' ? [`${one.titleId} ${one.category}`] : [])));
  return expected.flatMap(({ titleId, name, category, belongs }) =>
    !covers.get(titleId)?.has(category) || about.has(`${titleId} ${category}`) === belongs
      ? []
      : [`${name} (${titleId}) is ${belongs ? 'not ' : ''}under ${category}`],
  );
}

export const expectedOfNamed = namedCases.flatMap((one) => [
  ...one.in.map((category) => ({ titleId: one.titleId, name: one.name, category, belongs: true })),
  ...one.out.map((category) => ({ titleId: one.titleId, name: one.name, category, belongs: false })),
]);
