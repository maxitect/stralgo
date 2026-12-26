import { and, asc, count, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { categoryTitles } from '../engine/categories.js';
import { conceptNames, entityKey, listed, parseEntityKey, retired } from '../engine/concepts.js';
import { conceptTitles } from '../engine/tastes.js';
import { readJudged } from './categories.js';
import { getDb } from './index.js';
import {
  companies,
  currentModel,
  companyTastes,
  conceptTastes,
  imdbRatings,
  keywords,
  networks,
  networkTastes,
  people,
  personTastes,
  titleCompanies,
  titleGenres,
  titleImdbGenres,
  titleKeywords,
  titleEmbeddings,
  titleNetworks,
  titles,
  viewers,
} from './schema/index.js';

type PersonTaste = typeof personTastes.$inferSelect;
type ConceptTaste = typeof conceptTastes.$inferSelect;

const STATED = ['love', 'less', 'never'] as const;

/** Stores a viewer's answer about a person. An older one than is stored is left out: it was queued. */
export async function writePersonTaste(taste: PersonTaste) {
  await getDb()
    .insert(personTastes)
    .values(taste)
    .onConflictDoUpdate({
      target: [personTastes.viewerId, personTastes.personId],
      set: { answer: taste.answer, answeredAt: taste.answeredAt },
      setWhere: lte(personTastes.answeredAt, taste.answeredAt),
    });
}

/** `concept` is the slug of a concept or universe, or the key of a studio or channel. */
export async function writeConceptTaste({ concept, ...taste }: ConceptTaste) {
  const entity = parseEntityKey(concept);
  const set = { answer: taste.answer, answeredAt: taste.answeredAt };
  if (!entity) {
    await getDb()
      .insert(conceptTastes)
      .values({ concept, ...taste })
      .onConflictDoUpdate({
        target: [conceptTastes.viewerId, conceptTastes.concept],
        set,
        setWhere: lte(conceptTastes.answeredAt, taste.answeredAt),
      });
  } else if (entity.kind === 'studio') {
    await getDb()
      .insert(companyTastes)
      .values({ companyId: entity.id, ...taste })
      .onConflictDoUpdate({
        target: [companyTastes.viewerId, companyTastes.companyId],
        set,
        setWhere: lte(companyTastes.answeredAt, taste.answeredAt),
      });
  } else {
    await getDb()
      .insert(networkTastes)
      .values({ networkId: entity.id, ...taste })
      .onConflictDoUpdate({
        target: [networkTastes.viewerId, networkTastes.networkId],
        set,
        setWhere: lte(networkTastes.answeredAt, taste.answeredAt),
      });
  }
}

/** Takes an answer back, unless a later one has replaced it. */
export async function deletePersonTaste({ viewerId, personId }: Pick<PersonTaste, 'viewerId' | 'personId'>, at: Date) {
  await getDb()
    .delete(personTastes)
    .where(and(eq(personTastes.viewerId, viewerId), eq(personTastes.personId, personId), lte(personTastes.answeredAt, at)));
}

export async function deleteConceptTaste({ viewerId, concept }: Pick<ConceptTaste, 'viewerId' | 'concept'>, at: Date) {
  const entity = parseEntityKey(concept);
  const db = getDb();
  if (!entity) {
    await db
      .delete(conceptTastes)
      .where(and(eq(conceptTastes.viewerId, viewerId), eq(conceptTastes.concept, concept), lte(conceptTastes.answeredAt, at)));
  } else if (entity.kind === 'studio') {
    await db
      .delete(companyTastes)
      .where(and(eq(companyTastes.viewerId, viewerId), eq(companyTastes.companyId, entity.id), lte(companyTastes.answeredAt, at)));
  } else {
    await db
      .delete(networkTastes)
      .where(and(eq(networkTastes.viewerId, viewerId), eq(networkTastes.networkId, entity.id), lte(networkTastes.answeredAt, at)));
  }
}

export async function isKnownEntity({ kind, id }: NonNullable<ReturnType<typeof parseEntityKey>>): Promise<boolean> {
  const table = kind === 'studio' ? companies : networks;
  return (await getDb().$count(table, eq(table.id, id))) > 0;
}

export async function countTastes(viewerId: number): Promise<number> {
  const db = getDb();
  const counts = await Promise.all(
    [personTastes, conceptTastes, companyTastes, networkTastes].map((table) => db.$count(table, eq(table.viewerId, viewerId))),
  );
  return counts.reduce((total, one) => total + one, 0);
}

export const readViewerPersonTastes = (viewerId: number) =>
  getDb()
    .select()
    .from(personTastes)
    .where(eq(personTastes.viewerId, viewerId))
    .orderBy(desc(personTastes.answeredAt), asc(personTastes.personId));

/**
 * Every answer about a concept, universe, studio or channel in the one shape, with its name, of the viewers `where`
 * picks. A concept or universe that has left its list is named no more, and left out. The latest first.
 */
async function readSubjectTastes(where: { viewerId: number } | { stated: true }) {
  const db = getDb();
  const picked = (table: typeof conceptTastes | typeof companyTastes | typeof networkTastes) =>
    'viewerId' in where
      ? eq(table.viewerId, where.viewerId)
      : and(eq(viewers.active, true), inArray(table.answer, [...STATED]));
  const columns = (table: typeof conceptTastes | typeof companyTastes | typeof networkTastes) => ({
    viewerId: table.viewerId,
    answer: table.answer,
    answeredAt: table.answeredAt,
  });
  const ofConcepts = await db
    .select({ ...columns(conceptTastes), concept: conceptTastes.concept })
    .from(conceptTastes)
    .innerJoin(viewers, eq(viewers.id, conceptTastes.viewerId))
    .where(picked(conceptTastes));
  const ofStudios = await db
    .select({ ...columns(companyTastes), id: companies.id, name: companies.name })
    .from(companyTastes)
    .innerJoin(companies, eq(companies.id, companyTastes.companyId))
    .innerJoin(viewers, eq(viewers.id, companyTastes.viewerId))
    .where(picked(companyTastes));
  const ofChannels = await db
    .select({ ...columns(networkTastes), id: networks.id, name: networks.name })
    .from(networkTastes)
    .innerJoin(networks, eq(networks.id, networkTastes.networkId))
    .innerJoin(viewers, eq(viewers.id, networkTastes.viewerId))
    .where(picked(networkTastes));
  return [
    ...ofConcepts.flatMap((one) => {
      const name = conceptNames.get(one.concept);
      return name ? [{ ...one, name }] : [];
    }),
    ...ofStudios.map(({ id, ...one }) => ({ ...one, concept: entityKey('studio', id) })),
    ...ofChannels.map(({ id, ...one }) => ({ ...one, concept: entityKey('channel', id) })),
  ].sort((a, b) => b.answeredAt.getTime() - a.answeredAt.getTime() || a.concept.localeCompare(b.concept));
}

export const readViewerConceptTastes = (viewerId: number) => readSubjectTastes({ viewerId });

const retiredSlugs = retired.flatMap(({ from }) => Object.keys(from));

/** The viewer's answers about concepts that have left the list, and about those that came in their place. */
export const readRetiredTastes = (viewerId: number) =>
  getDb()
    .select({ concept: conceptTastes.concept, answer: conceptTastes.answer })
    .from(conceptTastes)
    .where(
      and(eq(conceptTastes.viewerId, viewerId), inArray(conceptTastes.concept, [...retiredSlugs, ...retired.flatMap(({ to }) => to)])),
    );

/** Drops answers about concepts that have left the list, which do nothing. */
export async function deleteRetiredTastes(viewerId: number, slugs: string[]) {
  const gone = retiredSlugs.filter((slug) => slugs.includes(slug));
  if (!gone.length) return;
  await getDb()
    .delete(conceptTastes)
    .where(and(eq(conceptTastes.viewerId, viewerId), inArray(conceptTastes.concept, gone)));
}

/** The answers of the active viewers that act beyond their own page: every one but `fine` and `skip`. */
export async function readStatedTastes() {
  return {
    people: await getDb()
      .select({
        viewerId: personTastes.viewerId,
        personId: personTastes.personId,
        name: people.name,
        answer: personTastes.answer,
        answeredAt: personTastes.answeredAt,
      })
      .from(personTastes)
      .innerJoin(people, eq(people.id, personTastes.personId))
      .innerJoin(viewers, eq(viewers.id, personTastes.viewerId))
      .where(and(eq(viewers.active, true), inArray(personTastes.answer, [...STATED])))
      .orderBy(desc(personTastes.answeredAt), asc(people.name), asc(people.id)),
    concepts: await readSubjectTastes({ stated: true }),
  };
}

/** What the catalogue's titles carry of what the concepts and universes name (SPEC §8.3). */
export async function readConceptTags(named: readonly (typeof listed)[number][]) {
  const db = getDb();
  const all = <T>(pick: (one: (typeof listed)[number]) => readonly T[]) => [...new Set(named.flatMap(pick))];
  const loose = all((one) => one.loose);
  const looseImdb = all((one) => one.looseImdb);
  return {
    genres: await db
      .select()
      .from(titleGenres)
      .where(
        inArray(
          titleGenres.genreId,
          all((one) => [
            ...one.genres,
            ...one.together.flatMap(({ genres, without = [] }) => [...genres, ...without]),
            ...(one.within?.genres ?? []),
            ...(one.without?.genres ?? []),
          ]),
        ),
      ),
    imdbGenres: await db
      .select()
      .from(titleImdbGenres)
      .where(
        inArray(
          titleImdbGenres.genre,
          all((one) => [
            ...one.imdb,
            ...one.together.flatMap(({ imdb }) => imdb),
            ...one.looseImdb,
            ...one.besideImdb,
            ...(one.within?.imdb ?? []),
          ]),
        ),
      ),
    keywords: await db
      .select({ titleId: titleKeywords.titleId, keywordId: titleKeywords.keywordId, name: keywords.name })
      .from(titleKeywords)
      .innerJoin(keywords, eq(keywords.id, titleKeywords.keywordId))
      .where(
        or(
          inArray(keywords.name, all((one) => [...one.keywords, ...one.loose, ...(one.without?.keywords ?? [])])),
          inArray(titleKeywords.keywordId, all((one) => one.keywordIds)),
        ),
      ),
    collections: await db
      .select({ titleId: titles.imdbId, collectionId: titles.collectionId })
      .from(titles)
      .where(inArray(titles.collectionId, all((one) => one.collections))),
    // Only a title with a loose mark is judged by its name and overview
    texts: await db
      .select({ titleId: titles.imdbId, name: titles.name, overview: titles.overview })
      .from(titles)
      .where(
        or(
          inArray(
            titles.imdbId,
            db
              .select({ id: titleKeywords.titleId })
              .from(titleKeywords)
              .innerJoin(keywords, eq(keywords.id, titleKeywords.keywordId))
              .where(inArray(keywords.name, loose)),
          ),
          inArray(
            titles.imdbId,
            db.select({ id: titleImdbGenres.titleId }).from(titleImdbGenres).where(inArray(titleImdbGenres.genre, looseImdb)),
          ),
        ),
      ),
  };
}

/**
 * The titles of each concept and universe: corrected, judged, or found by the rules (SPEC §8.3). `uncorrected` leaves
 * out what people put right.
 */
export async function readListedTitles(
  named: readonly (typeof listed)[number][],
  uncorrected = false,
): Promise<Map<string, Set<string>>> {
  if (!named.length) return new Map();
  const judged = await readJudged(named.map(({ slug }) => slug));
  const byRules = conceptTitles(named, await readConceptTags(named));
  return categoryTitles(byRules, uncorrected ? { ...judged, corrections: [] } : judged);
}

/** The titles known so far of each concept, universe, studio and channel among `keys`. */
export async function readSubjectTitles(keys: ReadonlySet<string>): Promise<Map<string, Set<string>>> {
  const found = await readListedTitles(listed.filter(({ slug }) => keys.has(slug)));
  const entities = [...keys].flatMap((key) => parseEntityKey(key) ?? []);
  const idsOf = (kind: 'studio' | 'channel') => entities.flatMap((one) => (one.kind === kind ? [one.id] : []));
  const db = getDb();
  const links = [
    ...(await db
      .select({ titleId: titleCompanies.titleId, id: titleCompanies.companyId })
      .from(titleCompanies)
      .where(inArray(titleCompanies.companyId, idsOf('studio'))))
      .map((link) => ({ ...link, key: entityKey('studio', link.id) })),
    ...(await db
      .select({ titleId: titleNetworks.titleId, id: titleNetworks.networkId })
      .from(titleNetworks)
      .where(inArray(titleNetworks.networkId, idsOf('channel'))))
      .map((link) => ({ ...link, key: entityKey('channel', link.id) })),
  ];
  for (const [key, linked] of Map.groupBy(links, (link) => link.key)) {
    found.set(key, new Set(linked.map((link) => link.titleId)));
  }
  return found;
}

/**
 * Of the studios or channels in `among`, those with at least `min` titles known: those of most of the titles in
 * `rated` first, then the largest.
 */
export async function readAskedEntities(
  kind: 'studio' | 'channel',
  { among, min, rated, limit }: { among: number[]; min: number; rated: string[]; limit: number },
) {
  const [links, id] =
    kind === 'studio'
      ? ([titleCompanies, titleCompanies.companyId] as const)
      : ([titleNetworks, titleNetworks.networkId] as const);
  const mine = sql<number>`count(*) filter (where ${inArray(links.titleId, rated)})`.mapWith(Number);
  return getDb()
    .select({ id, rated: mine })
    .from(links)
    .where(inArray(id, among))
    .groupBy(id)
    .having(gte(count(), min))
    .orderBy(desc(mine), desc(count()), asc(id))
    .limit(limit);
}

export async function readEntityNames(kind: 'studio' | 'channel', ids: number[]) {
  const table = kind === 'studio' ? companies : networks;
  const found = await getDb().select().from(table).where(inArray(table.id, ids));
  return new Map(found.map((one) => [one.id, one.name]));
}

/**
 * Up to `limit` of the `candidates` most like the whole of `members`: those nearest to the mean of its vectors
 * (SPEC §8.3). One with no vector is left out.
 */
export async function readTypical(members: string[], candidates: string[], limit: number): Promise<string[]> {
  if (!candidates.length) return [];
  const ofModel = eq(titleEmbeddings.modelId, currentModel.id);
  const mean = sql`(select avg(${titleEmbeddings.embedding}) from ${titleEmbeddings}
    where ${ofModel} and ${inArray(titleEmbeddings.titleId, members)})`;
  const found = await getDb()
    .select({ titleId: titleEmbeddings.titleId })
    .from(titleEmbeddings)
    .where(and(ofModel, inArray(titleEmbeddings.titleId, candidates)))
    .orderBy(sql`${titleEmbeddings.embedding} <=> ${mean}`, asc(titleEmbeddings.titleId))
    .limit(limit);
  return found.map((one) => one.titleId);
}

/** Each title's name, type, IMDb votes and how many companies made it. */
export async function readTitleSizes() {
  const found = await getDb()
    .select({
      titleId: titles.imdbId,
      name: titles.name,
      type: titles.type,
      votes: imdbRatings.voteCount,
      companies: sql<number>`(select count(*) from ${titleCompanies} where ${titleCompanies.titleId} = ${titles.imdbId})`.mapWith(Number),
    })
    .from(titles)
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId));
  return new Map(found.map(({ titleId, votes, ...one }) => [titleId, { ...one, votes: votes ?? 0 }]));
}
