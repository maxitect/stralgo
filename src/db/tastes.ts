import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, not, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { ownWord } from './given.js';
import type { Undo } from './who.js';
import { categoryTitles, imdbTitles, type Sayer, whoSays } from '../engine/categories.js';
import { conceptNames, type EntityKind, entityKey, imdbCounterparts, listed, parseEntityKey, retired } from '../engine/concepts.js';
import {
  type Halves,
  isPlaced,
  isSpoken,
  narrowSlugs,
  placed,
  type Placed,
  placedHalves,
  placedTitles,
  type Spoken,
  type SpokenTitle,
  spokenTitles,
  tellsOrigin,
} from '../engine/placed.js';
import { conceptTitles, neverGroups, personKey, personOf } from '../engine/tastes.js';
import { isWikidataGenre, isWikipediaCategory, wikiMarks } from '../engine/wiki-names.js';
import { params } from '../engine/params.js';
import { readCorrections, readJudged } from './categories.js';
import { readWikidataGenres, readWikipediaCategories } from './wiki.js';
import { getDb, type HouseholdDb } from './index.js';
import {
  companies,
  currentModel,
  companyTastes,
  conceptTastes,
  imdbRatings,
  keywords,
  keywordTastes,
  networks,
  networkTastes,
  neverCandidates,
  neverChecks,
  people,
  personTastes,
  tasteOffers,
  tastesAskedAgain,
  titleCompanies,
  titleCountries,
  titleGenres,
  titleImdbGenres,
  titleKeywords,
  titleEmbeddings,
  titleNetworks,
  titlePeople,
  titles,
  viewers,
} from './schema/index.js';

type PersonTaste = Omit<typeof personTastes.$inferSelect, 'householdId'>;
type ConceptTaste = Omit<typeof conceptTastes.$inferSelect, 'householdId'>;

type Taste = PersonTaste['answer'];

const STATED = ['favourite', 'love', 'less', 'never'] as const;

type SubjectTable = typeof conceptTastes | typeof companyTastes | typeof networkTastes | typeof keywordTastes;
type TasteTable = typeof personTastes | SubjectTable;

const toLookAt = (table: TasteTable) => and(isNull(table.confirmedAt), inArray(table.answer, [...tastesAskedAgain]))!;
// When the viewer last had a say, which decides between two answers. The date of one may be from earlier
const saidAt = (table: TasteTable) => sql`coalesce(${table.confirmedAt}, ${table.answeredAt})`;

const own = (table: TasteTable) => ownWord(table, sql`${table.answer} = 'skip'`);
const givenNow = sql`excluded.given_by`;

// An older answer than is stored is left out: it was queued. One that is asked about again keeps its date. One given
// for the viewer never replaces their own word, and their own replaces one given for them (SPEC §8.3)
const replacing = (table: TasteTable) => ({
  set: {
    answer: sql`excluded.answer`,
    answeredAt: sql`case when ${toLookAt(table)} and excluded.confirmed_at is not null then ${table.answeredAt} else excluded.answered_at end`,
    confirmedAt: sql`excluded.confirmed_at`,
    givenBy: givenNow,
  },
  setWhere: or(
    and(lte(saidAt(table), sql`coalesce(excluded.confirmed_at, excluded.answered_at)`), or(sql`${givenNow} is null`, not(own(table)))),
    and(sql`${givenNow} is null`, isNotNull(table.givenBy)),
  ),
});

/** `confirmedAt` is null for an answer of a page that did not offer every level. */
type Written<Row extends { confirmedAt: Date | null; givenBy: string | null }> = Omit<Row, 'confirmedAt' | 'givenBy'> &
  Partial<Pick<Row, 'confirmedAt' | 'givenBy'>>;

const confirmed = ({ answeredAt, confirmedAt }: Written<Pick<PersonTaste, 'answeredAt' | 'confirmedAt' | 'givenBy'>>) =>
  confirmedAt === undefined ? answeredAt : confirmedAt;

/** What an answer wrote over. `same`: the answer and its date are as they were. */
type Previous = { answer: Taste | null; same: boolean } | undefined;

const previousOf = (table: TasteTable) => ({
  answer: sql`old.answer`.mapWith(table.answer),
  same: sql<boolean>`coalesce(old.answer = new.answer and old.answered_at = new.answered_at, false)`,
});

/** Stores a viewer's answer about a person. Returns what it wrote over, or nothing when a newer one stands. */
export async function writePersonTaste(db: HouseholdDb, taste: Written<PersonTaste>): Promise<Previous> {
  const [previous] = await db
    .insert(personTastes)
    .values({ ...taste, confirmedAt: confirmed(taste) })
    .onConflictDoUpdate({ target: [personTastes.viewerId, personTastes.personId], ...replacing(personTastes) })
    .returning(previousOf(personTastes));
  return previous;
}

/** `concept` is the slug of a concept or universe, or the key of a studio, channel or keyword. */
export async function writeConceptTaste(db: HouseholdDb, { concept, ...given }: Written<ConceptTaste>): Promise<Previous> {
  const entity = parseEntityKey(concept);
  const taste = { ...given, confirmedAt: confirmed(given) };
  if (!entity) {
    const [previous] = await db
      .insert(conceptTastes)
      .values({ concept, ...taste })
      .onConflictDoUpdate({ target: [conceptTastes.viewerId, conceptTastes.concept], ...replacing(conceptTastes) })
      .returning(previousOf(conceptTastes));
    return previous;
  }
  if (entity.kind === 'studio') {
    const [previous] = await db
      .insert(companyTastes)
      .values({ companyId: entity.id, ...taste })
      .onConflictDoUpdate({ target: [companyTastes.viewerId, companyTastes.companyId], ...replacing(companyTastes) })
      .returning(previousOf(companyTastes));
    return previous;
  }
  if (entity.kind === 'keyword') {
    const [previous] = await db
      .insert(keywordTastes)
      .values({ keywordId: entity.id, ...taste })
      .onConflictDoUpdate({ target: [keywordTastes.viewerId, keywordTastes.keywordId], ...replacing(keywordTastes) })
      .returning(previousOf(keywordTastes));
    return previous;
  }
  const [previous] = await db
    .insert(networkTastes)
    .values({ networkId: entity.id, ...taste })
    .onConflictDoUpdate({ target: [networkTastes.viewerId, networkTastes.networkId], ...replacing(networkTastes) })
    .returning(previousOf(networkTastes));
  return previous;
}

/** The stored answer about a person, unless it was given after `at`. */
const personTasteBy = ({ viewerId, personId }: Pick<PersonTaste, 'viewerId' | 'personId'>, at?: Date) => ({
  table: personTastes,
  where: and(eq(personTastes.viewerId, viewerId), eq(personTastes.personId, personId), beforeOrAt(personTastes, at)),
});

const beforeOrAt = (table: TasteTable, at: Date | undefined) => at && lte(saidAt(table), sql.param(at, table.answeredAt));

function conceptTasteBy({ viewerId, concept }: Pick<ConceptTaste, 'viewerId' | 'concept'>, at?: Date) {
  const entity = parseEntityKey(concept);
  const [table, subject] = !entity
    ? ([conceptTastes, eq(conceptTastes.concept, concept)] as const)
    : entity.kind === 'studio'
      ? ([companyTastes, eq(companyTastes.companyId, entity.id)] as const)
      : entity.kind === 'channel'
        ? ([networkTastes, eq(networkTastes.networkId, entity.id)] as const)
        : ([keywordTastes, eq(keywordTastes.keywordId, entity.id)] as const);
  return { table, where: and(eq(table.viewerId, viewerId), subject, beforeOrAt(table, at)) };
}

/** Whether the viewer has said something of the person or subject themselves, so that no one else may. */
export async function hasOwnTaste(db: HouseholdDb, key: Pick<PersonTaste, 'viewerId' | 'personId'> | Pick<ConceptTaste, 'viewerId' | 'concept'>) {
  const { table, where } = 'personId' in key ? personTasteBy(key) : conceptTasteBy(key);
  return (await db.$count(table, and(where, own(table)))) > 0;
}

/** Takes an answer back, unless a later one has replaced it. `givenBy`: someone else is taking it back. */
export async function deletePersonTaste(db: HouseholdDb, key: Pick<PersonTaste, 'viewerId' | 'personId'>, at: Date, givenBy: string | null = null) {
  const { table, where } = personTasteBy(key, at);
  await db.delete(table).where(and(where, givenBy ? not(own(table)) : undefined));
}

export async function deleteConceptTaste(db: HouseholdDb, key: Pick<ConceptTaste, 'viewerId' | 'concept'>, at: Date, givenBy: string | null = null) {
  const { table, where } = conceptTasteBy(key, at);
  await db.delete(table).where(and(where, givenBy ? not(own(table)) : undefined));
}

/** A look at an old answer leaves its date before the look, where one given since has a date of its own. */
const lookedAt = (table: TasteTable) => gt(table.confirmedAt, table.answeredAt);

/** Puts back an answer that was asked about again, as if it had not been. One given since stays. */
export async function restorePersonTaste(
  db: HouseholdDb,
  { answer, ...key }: Pick<PersonTaste, 'viewerId' | 'personId' | 'answer'>,
  at: Date,
  givenBy: string | null = null,
) {
  const { table, where } = personTasteBy(key, at);
  await db.update(table).set({ answer, confirmedAt: null }).where(and(where, lookedAt(table), givenBy ? not(own(table)) : undefined));
}

export async function restoreConceptTaste(
  db: HouseholdDb,
  { answer, ...key }: Pick<ConceptTaste, 'viewerId' | 'concept' | 'answer'>,
  at: Date,
  givenBy: string | null = null,
) {
  const { table, where } = conceptTasteBy(key, at);
  await db.update(table).set({ answer, confirmedAt: null }).where(and(where, lookedAt(table), givenBy ? not(own(table)) : undefined));
}

const namesOf = { studio: companies, channel: networks, keyword: keywords };

export async function isKnownEntity({ kind, id }: NonNullable<ReturnType<typeof parseEntityKey>>): Promise<boolean> {
  const table = namesOf[kind];
  return (await getDb().$count(table, eq(table.id, id))) > 0;
}

export async function countTastes(db: HouseholdDb, viewerId: number): Promise<number> {
  const counts = await Promise.all(
    [personTastes, conceptTastes, companyTastes, networkTastes, keywordTastes].map((table) => db.$count(table, eq(table.viewerId, viewerId))),
  );
  return counts.reduce((total, one) => total + one, 0);
}

export const readViewerPersonTastes = (db: HouseholdDb, viewerId: number) =>
  db
    .select()
    .from(personTastes)
    .where(eq(personTastes.viewerId, viewerId))
    .orderBy(desc(personTastes.answeredAt), asc(personTastes.personId));

/**
 * Every answer about a concept, universe, studio, channel or keyword in the one shape, with its name, of the viewers `where`
 * picks. A concept or universe that has left its list is named no more, and left out. The latest first.
 */
async function readSubjectTastes(db: HouseholdDb, where: { viewerId: number } | { stated: true }) {
  const picked = (table: SubjectTable) =>
    'viewerId' in where
      ? eq(table.viewerId, where.viewerId)
      : and(eq(viewers.active, true), inArray(table.answer, [...STATED]));
  const columns = (table: SubjectTable) => ({
    viewerId: table.viewerId,
    answer: table.answer,
    answeredAt: table.answeredAt,
    confirmedAt: table.confirmedAt,
    givenBy: table.givenBy,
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
  const ofKeywords = await db
    .select({ ...columns(keywordTastes), id: keywords.id, name: keywords.name })
    .from(keywordTastes)
    .innerJoin(keywords, eq(keywords.id, keywordTastes.keywordId))
    .innerJoin(viewers, eq(viewers.id, keywordTastes.viewerId))
    .where(picked(keywordTastes));
  return [
    ...ofConcepts.flatMap((one) => {
      const name = conceptNames.get(one.concept);
      return name ? [{ ...one, name }] : [];
    }),
    ...ofStudios.map(({ id, ...one }) => ({ ...one, concept: entityKey('studio', id) })),
    ...ofChannels.map(({ id, ...one }) => ({ ...one, concept: entityKey('channel', id) })),
    ...ofKeywords.map(({ id, ...one }) => ({ ...one, concept: entityKey('keyword', id) })),
  ].sort((a, b) => b.answeredAt.getTime() - a.answeredAt.getTime() || a.concept.localeCompare(b.concept));
}

export const readViewerConceptTastes = (db: HouseholdDb, viewerId: number) => readSubjectTastes(db, { viewerId });

/**
 * The viewer's answers from before the present levels that they have not looked at again, by card id, the latest first.
 * One about a concept that has left its list is not among them.
 */
export async function readTastesToLookAt(db: HouseholdDb, viewerId: number) {
  const waits = ({ answer, confirmedAt }: Pick<PersonTaste, 'answer' | 'confirmedAt'>) =>
    !confirmedAt && tastesAskedAgain.some((one) => one === answer);
  return [
    ...(await readViewerPersonTastes(db, viewerId)).filter(waits).map((one) => ({ id: `p${one.personId}`, ...one })),
    ...(await readViewerConceptTastes(db, viewerId)).filter(waits).map((one) => ({ id: `c:${one.concept}`, ...one })),
  ].map(({ id, answer }) => ({ id, answer }));
}

const retiredSlugs = retired.flatMap(({ from }) => Object.keys(from));

/** The viewer's answers about concepts that have left the list, and about those that came in their place. */
export const readRetiredTastes = (db: HouseholdDb, viewerId: number) =>
  db
    .select({ concept: conceptTastes.concept, answer: conceptTastes.answer })
    .from(conceptTastes)
    .where(
      and(eq(conceptTastes.viewerId, viewerId), inArray(conceptTastes.concept, [...retiredSlugs, ...retired.flatMap(({ to }) => to)])),
    );

/** Drops answers about concepts that have left the list, which do nothing. */
export async function deleteRetiredTastes(db: HouseholdDb, viewerId: number, slugs: string[]) {
  const gone = retiredSlugs.filter((slug) => slugs.includes(slug));
  if (!gone.length) return;
  await db
    .delete(conceptTastes)
    .where(and(eq(conceptTastes.viewerId, viewerId), inArray(conceptTastes.concept, gone)));
}

/** The answers of the active viewers that act beyond their own page: every one but `fine` and `skip`. */
export async function readStatedTastes(db: HouseholdDb) {
  return {
    people: await db
      .select({
        viewerId: personTastes.viewerId,
        personId: personTastes.personId,
        name: people.name,
        answer: personTastes.answer,
        answeredAt: personTastes.answeredAt,
        confirmedAt: personTastes.confirmedAt,
      })
      .from(personTastes)
      .innerJoin(people, eq(people.id, personTastes.personId))
      .innerJoin(viewers, eq(viewers.id, personTastes.viewerId))
      .where(and(eq(viewers.active, true), inArray(personTastes.answer, [...STATED])))
      .orderBy(desc(personTastes.answeredAt), asc(people.name), asc(people.id)),
    concepts: await readSubjectTastes(db, { stated: true }),
  };
}

/**
 * The active viewers' `fine` answers about categories that are narrower than others. They lift and hold back nothing,
 * but they go before what was said of the wider ones (SPEC §8.3).
 */
export async function readNarrowFine(db: HouseholdDb) {
  const { viewerId, concept, answer } = conceptTastes;
  const found = await db
    .select({ viewerId, concept, answer })
    .from(conceptTastes)
    .innerJoin(viewers, eq(viewers.id, viewerId))
    .where(and(eq(viewers.active, true), eq(answer, 'fine'), inArray(concept, narrowSlugs)));
  return found.map((one) => ({ ...one, name: conceptNames.get(one.concept)! }));
}

/** What the catalogue's titles, or those `among` them, carry of what the concepts and universes name (SPEC §8.3). */
export async function readConceptTags(named: readonly (typeof listed)[number][], among?: string[]) {
  const db = getDb();
  const wanted = (titleId: PgColumn) => among && inArray(titleId, among);
  const all = <T>(pick: (one: (typeof listed)[number]) => readonly T[]) => [...new Set(named.flatMap(pick))];
  const loose = all((one) => one.loose);
  const looseImdb = all((one) => one.looseImdb);
  const marked = named.map(({ slug }) => slug).filter((slug) => wikiMarks.has(slug));
  return {
    wikidataGenres: await readWikidataGenres((name) => marked.some((slug) => isWikidataGenre(slug, name)), among),
    wikipediaCategories: await readWikipediaCategories((name) => marked.some((slug) => isWikipediaCategory(slug, name)), among),
    genres: await db
      .select()
      .from(titleGenres)
      .where(
        and(
          wanted(titleGenres.titleId),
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
      ),
    imdbGenres: await db
      .select()
      .from(titleImdbGenres)
      .where(
        and(
          wanted(titleImdbGenres.titleId),
          inArray(
            titleImdbGenres.genre,
            all((one) => [
              ...one.imdb,
              ...(imdbCounterparts.has(one.slug) ? [imdbCounterparts.get(one.slug)!] : []),
              ...one.together.flatMap(({ imdb }) => imdb),
              ...one.looseImdb,
              ...one.besideImdb,
              ...(one.within?.imdb ?? []),
            ]),
          ),
        ),
      ),
    keywords: await db
      .select({ titleId: titleKeywords.titleId, keywordId: titleKeywords.keywordId, name: keywords.name })
      .from(titleKeywords)
      .innerJoin(keywords, eq(keywords.id, titleKeywords.keywordId))
      .where(
        and(
          wanted(titleKeywords.titleId),
          or(
            inArray(keywords.name, all((one) => [...one.keywords, ...one.loose, ...(one.without?.keywords ?? [])])),
            inArray(titleKeywords.keywordId, all((one) => one.keywordIds)),
          ),
        ),
      ),
    collections: await db
      .select({ titleId: titles.imdbId, collectionId: titles.collectionId })
      .from(titles)
      .where(and(wanted(titles.imdbId), inArray(titles.collectionId, all((one) => one.collections)))),
    // Only a title with a loose mark is judged by its name and overview
    texts: await db
      .select({ titleId: titles.imdbId, name: titles.name, overview: titles.overview })
      .from(titles)
      .where(
        and(
          wanted(titles.imdbId),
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
      ),
  };
}

/** All that says whether the titles, or those `among` them, are in the categories. */
async function readSayers(db: HouseholdDb, named: readonly (typeof listed)[number][], among?: string[]) {
  const judged = await readJudged(db, named.map(({ slug }) => slug), among);
  const tags = await readConceptTags(named, among);
  return { tags, byRules: conceptTitles(named, tags), byImdb: imdbTitles(tags.imdbGenres), judged };
}

async function readJudgedTitles(db: HouseholdDb, named: readonly (typeof listed)[number][], uncorrected: boolean) {
  if (!named.length) return new Map<string, Set<string>>();
  const { byRules, byImdb, judged } = await readSayers(db, named);
  return categoryTitles(byRules, byImdb, uncorrected ? { ...judged, corrections: [] } : judged);
}

/** What the titles that may be of the country say of themselves: those it is named for, and those Wikipedia calls so. */
async function readPlacedTags(country: Placed['country'], among: ReadonlySet<string>) {
  const db = getDb();
  const wikipediaCategories = await readWikipediaCategories((name) => tellsOrigin(country, name));
  const ofCountry = await db
    .select({ titleId: titleCountries.titleId })
    .from(titleCountries)
    .where(eq(titleCountries.countryCode, country));
  const ids = [...new Set([...ofCountry, ...wikipediaCategories].map(({ titleId }) => titleId))].filter((id) => among.has(id));
  return {
    wikipediaCategories,
    titles: await db
      .select({ titleId: titles.imdbId, type: titles.type, name: titles.name, overview: titles.overview })
      .from(titles)
      .where(inArray(titles.imdbId, ids)),
    countries: await db.select().from(titleCountries).where(inArray(titleCountries.titleId, ids)),
    genres: await db.select().from(titleGenres).where(inArray(titleGenres.titleId, ids)),
    imdbGenres: await db.select().from(titleImdbGenres).where(inArray(titleImdbGenres.titleId, ids)),
    keywords: await db
      .select({ titleId: titleKeywords.titleId, name: keywords.name })
      .from(titleKeywords)
      .innerJoin(keywords, eq(keywords.id, titleKeywords.keywordId))
      .where(inArray(titleKeywords.titleId, ids)),
  };
}

/** Worked out from the wider categories as they stand, corrections included. */
async function readPlacedTitles(db: HouseholdDb, named: readonly Placed[], uncorrected: boolean) {
  const found = new Map<string, Set<string>>();
  if (!named.length) return found;
  const of = new Set(named.flatMap((one) => one.of));
  const wider = await readJudgedTitles(db, listed.filter(({ slug }) => of.has(slug)), false);
  const own = new Set(named.map(({ slug }) => slug));
  const corrections = (await readCorrections(db, [...of, ...own])).filter(({ category }) => !uncorrected || !own.has(category));
  const among = new Set([...wider.values()].flatMap((titleIds) => [...titleIds]));
  for (const [country, ofCountry] of Map.groupBy(named, (one) => one.country)) {
    for (const [slug, titleIds] of placedTitles(ofCountry, wider, await readPlacedTags(country, among), corrections)) {
      found.set(slug, titleIds);
    }
  }
  return found;
}

async function readSpoken(where: SQL | undefined): Promise<SpokenTitle[]> {
  const db = getDb();
  const found = await db
    .select({ titleId: titles.imdbId, type: titles.type, originalLanguage: titles.originalLanguage })
    .from(titles)
    .where(where);
  const made = await db
    .select({ titleId: titleCountries.titleId, countryCode: titleCountries.countryCode })
    .from(titleCountries)
    .innerJoin(titles, eq(titles.imdbId, titleCountries.titleId))
    .where(where);
  const countries = Map.groupBy(made, ({ titleId }) => titleId);
  return found.map((one) => ({ ...one, countries: countries.get(one.titleId)?.map(({ countryCode }) => countryCode) ?? [] }));
}

async function readSpokenTitles(db: HouseholdDb, named: readonly Spoken[], uncorrected: boolean) {
  if (!named.length) return new Map<string, Set<string>>();
  const spoken = await readSpoken(inArray(titles.originalLanguage, [...new Set(named.flatMap(({ languages }) => languages))]));
  return spokenTitles(named, spoken, uncorrected ? [] : await readCorrections(db, named.map(({ slug }) => slug)));
}

type Category = (typeof listed)[number] | (typeof placed)[number];

/** The categories by what says who is in them. */
const sortedOut = (named: readonly Category[]) => ({
  judged: named.filter((one): one is (typeof listed)[number] => !('country' in one || 'languages' in one)),
  ofCountry: named.filter((one): one is Placed => 'country' in one),
  ofLanguage: named.filter((one): one is Spoken => 'languages' in one),
});

/**
 * The titles of each concept and universe: corrected, given the genre by IMDb, judged, or found by the rules
 * (SPEC §8.3), or worked out from another and a country or from the original language. `uncorrected` leaves out what
 * people put right in the very ones that are `named`.
 */
export async function readListedTitles(
  db: HouseholdDb,
  named: readonly Category[],
  uncorrected = false,
): Promise<Map<string, Set<string>>> {
  const { judged, ofCountry, ofLanguage } = sortedOut(named);
  return new Map([
    ...(await readJudgedTitles(db, judged, uncorrected)),
    ...(await readPlacedTitles(db, ofCountry, uncorrected)),
    ...(await readSpokenTitles(db, ofLanguage, uncorrected)),
  ]);
}

/**
 * For each of the titles and categories, who says whether the one is in the other, and for a category worked out from
 * others, by which of its halves (SPEC §8.3), or what the title is, for one that goes by its language. `byName`: the
 * rules find it by a name of Wikidata or Wikipedia alone.
 */
export async function readWhoSays(db: HouseholdDb, named: readonly Category[], titleIds: string[]) {
  const { ofCountry: workedOut, ofLanguage } = sortedOut(named);
  const slugs = new Set([...named.map(({ slug }) => slug), ...workedOut.flatMap((one) => one.of)]);
  const judging = listed.filter(({ slug }) => slugs.has(slug));
  const { tags, byRules, byImdb, judged } = await readSayers(db, judging, titleIds);
  const unnamed = conceptTitles(judging, { ...tags, wikidataGenres: [], wikipediaCategories: [] });
  const says = whoSays(byRules, byImdb, judged);
  const corrections = [...judged.corrections, ...(await readCorrections(db, [...workedOut, ...ofLanguage].map(({ slug }) => slug)))];
  const corrected = new Map(corrections.map((one) => [`${one.titleId} ${one.category}`, one.belongs]));
  const wider = workedOut.length ? categoryTitles(byRules, byImdb, judged) : new Map<string, Set<string>>();
  const halvesOf = new Map<Placed['country'], ReturnType<typeof placedHalves>>();
  for (const { country } of workedOut) {
    if (!halvesOf.has(country)) halvesOf.set(country, placedHalves(wider, await readPlacedTags(country, new Set(titleIds)), corrections));
  }
  const spoken = new Map((ofLanguage.length ? await readSpoken(inArray(titles.imdbId, titleIds)) : []).map((one) => [one.titleId, one]));
  return (
    titleId: string,
    one: Category,
  ): { by: Sayer; belongs: boolean; halves?: Halves; spoken?: SpokenTitle; byName?: boolean } => {
    const said = corrected.get(`${titleId} ${one.slug}`);
    if ('languages' in one) {
      const title = spoken.get(titleId);
      return said === undefined
        ? { by: 'others', belongs: title !== undefined && isSpoken(one, title), spoken: title }
        : { by: 'person', belongs: said };
    }
    if (!('country' in one)) return { ...says(titleId, one.slug), byName: !unnamed.get(one.slug)?.has(titleId) };
    const halves = halvesOf.get(one.country)!(one, titleId);
    return said === undefined ? { by: 'others', belongs: isPlaced(halves), halves } : { by: 'person', belongs: said };
  };
}

/** The titles known so far of each concept, universe, studio, channel and keyword among `keys`. */
export async function readSubjectTitles(db: HouseholdDb, keys: ReadonlySet<string>): Promise<Map<string, Set<string>>> {
  const found = await readListedTitles(db, [...listed, ...placed].filter(({ slug }) => keys.has(slug)));
  const entities = [...keys].flatMap((key) => parseEntityKey(key) ?? []);
  const idsOf = (kind: EntityKind) => entities.flatMap((one) => (one.kind === kind ? [one.id] : []));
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
    ...(await db
      .select({ titleId: titleKeywords.titleId, id: titleKeywords.keywordId })
      .from(titleKeywords)
      .where(inArray(titleKeywords.keywordId, idsOf('keyword'))))
      .map((link) => ({ ...link, key: entityKey('keyword', link.id) })),
  ];
  for (const [key, linked] of Map.groupBy(links, (link) => link.key)) {
    found.set(key, new Set(linked.map((link) => link.titleId)));
  }
  return found;
}

/** One viewer's `never` answers, each with its name and the titles it keeps out, as the rows leave them out (SPEC §6.1). */
export async function readNevers(db: HouseholdDb, viewerId: number) {
  const ofPeople = await db
    .select({ viewerId: personTastes.viewerId, personId: people.id, name: people.name, since: personTastes.answeredAt })
    .from(personTastes)
    .innerJoin(people, eq(people.id, personTastes.personId))
    .where(and(eq(personTastes.viewerId, viewerId), eq(personTastes.answer, 'never')));
  const answers = (await readViewerConceptTastes(db, viewerId)).filter(({ answer }) => answer !== 'skip');
  const refused = answers.filter(({ answer }) => answer === 'never');
  if (!ofPeople.length && !refused.length) return [];
  const acting = [...refused, ...answers.filter(({ concept }) => narrowSlugs.includes(concept))];
  const byConcept = await readSubjectTitles(db, new Set(acting.map(({ concept }) => concept)));
  const credits = await db
    .select()
    .from(titlePeople)
    .where(inArray(titlePeople.personId, ofPeople.map(({ personId }) => personId)));
  const said = new Map([
    ...ofPeople.map(({ personId, name, since }) => [personKey(personId), { name, since }] as const),
    ...refused.map(({ concept, name, answeredAt }) => [concept, { name, since: answeredAt }] as const),
  ]);
  const groups = neverGroups(ofPeople, refused, credits, byConcept, answers).get(viewerId) ?? [];
  return groups.map(({ key, titleIds }) => ({ key, titleIds, ...said.get(key)! }));
}

export async function readNeverTitles(db: HouseholdDb, viewerId: number): Promise<ReadonlySet<string>> {
  return new Set((await readNevers(db, viewerId)).flatMap(({ titleIds }) => [...titleIds]));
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

export async function readEntityNames(kind: EntityKind, ids: number[]) {
  const table = namesOf[kind];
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

/**
 * The keywords that at least `min` of the titles `among` carry, and `size` of the catalogue's titles with `min_votes`.
 */
export async function readKeywordsOf(among: string[], { min, size }: { min: number; size: number }) {
  if (!among.length) return [];
  const db = getDb();
  const often = db
    .select({ id: titleKeywords.keywordId })
    .from(titleKeywords)
    .where(inArray(titleKeywords.titleId, among))
    .groupBy(titleKeywords.keywordId)
    .having(gte(count(), min));
  return db
    .select({ id: keywords.id, name: keywords.name })
    .from(titleKeywords)
    .innerJoin(keywords, eq(keywords.id, titleKeywords.keywordId))
    .innerJoin(imdbRatings, eq(imdbRatings.imdbId, titleKeywords.titleId))
    .where(and(inArray(keywords.id, often), gte(imdbRatings.voteCount, params.min_votes)))
    .groupBy(keywords.id)
    .having(gte(count(), size))
    .orderBy(asc(keywords.id));
}

/** The titles with `min_votes`, and which franchise each title is of, where it is of one. */
export async function readTitleStanding() {
  const found = await getDb()
    .select({ titleId: titles.imdbId, collectionId: titles.collectionId, votes: imdbRatings.voteCount })
    .from(titles)
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId));
  return {
    askable: new Set(found.flatMap(({ titleId, votes }) => ((votes ?? 0) >= params.min_votes ? [titleId] : []))),
    franchises: new Map(found.flatMap(({ titleId, collectionId }) => (collectionId === null ? [] : [[titleId, collectionId] as const]))),
  };
}

type Offer = typeof tasteOffers.$inferSelect;
/** `concept`: the key of any subject, `p` and an id for a person. */
type OfferKey = Pick<Offer, 'viewerId' | 'offeredOn'> & Partial<Pick<Offer, 'kind'>> & Pick<ConceptTaste, 'concept'>;

const NO_SUBJECT = { concept: null, keywordId: null, companyId: null, networkId: null, personId: null };
type Subject = Pick<Offer, keyof typeof NO_SUBJECT>;

function subjectOf(key: string): Subject {
  const personId = personOf(key);
  if (personId !== undefined) return { ...NO_SUBJECT, personId };
  const entity = parseEntityKey(key);
  if (!entity) return { ...NO_SUBJECT, concept: key };
  return { ...NO_SUBJECT, [({ keyword: 'keywordId', studio: 'companyId', channel: 'networkId' } as const)[entity.kind]]: entity.id };
}

const keyOf = ({ concept, keywordId, companyId, networkId, personId }: Subject) =>
  concept ??
  (keywordId !== null
    ? entityKey('keyword', keywordId)
    : companyId !== null
      ? entityKey('studio', companyId)
      : networkId !== null
        ? entityKey('channel', networkId)
        : personKey(personId!));

function isAbout(key: string) {
  const { concept, keywordId, companyId, networkId, personId } = subjectOf(key);
  if (concept !== null) return eq(tasteOffers.concept, concept);
  if (keywordId !== null) return eq(tasteOffers.keywordId, keywordId);
  if (companyId !== null) return eq(tasteOffers.companyId, companyId);
  return networkId !== null ? eq(tasteOffers.networkId, networkId) : eq(tasteOffers.personId, personId!);
}

/** What the viewer was offered about their tastes, the latest first. */
export async function readTasteOffers(db: HouseholdDb, viewerId: number) {
  const found = await db.select().from(tasteOffers).where(eq(tasteOffers.viewerId, viewerId)).orderBy(desc(tasteOffers.offeredOn));
  return found.map(({ offeredOn, kind, rateAt, tastesAt, keptAt, ...subject }) => ({ viewerId, offeredOn, kind, concept: keyOf(subject), rateAt, tastesAt, keptAt }));
}

/** One page showed the day's offer. Of two in one day, the first stands. */
export async function showTasteOffer(db: HouseholdDb, { viewerId, offeredOn, kind = 'refused', concept }: OfferKey, page: 'rate' | 'tastes', at: Date) {
  const shown = page === 'rate' ? { rateAt: at } : { tastesAt: at };
  await db
    .insert(tasteOffers)
    .values({ viewerId, offeredOn, kind, ...subjectOf(concept), ...shown })
    .onConflictDoUpdate({
      target: [tasteOffers.viewerId, tasteOffers.offeredOn],
      set: shown,
      setWhere: and(eq(tasteOffers.kind, kind), isAbout(concept)),
    });
}

/** The viewer left what was offered as it is: they go on being asked, or it is still a `never`. */
export async function keepTasteOffer(db: HouseholdDb, { viewerId, offeredOn, kind = 'refused', concept }: OfferKey, keptAt: Date) {
  const kept = { kind, ...subjectOf(concept), keptAt };
  await db
    .insert(tasteOffers)
    .values({ viewerId, offeredOn, ...kept })
    .onConflictDoUpdate({ target: [tasteOffers.viewerId, tasteOffers.offeredOn], set: kept });
}

/** Takes that back, where they said it that day or the one before, since midnight may lie between, and not after `at`. */
export async function unkeepTasteOffer(db: HouseholdDb, { viewerId, offeredOn, kind = 'refused', concept }: OfferKey, at: Date) {
  await db
    .update(tasteOffers)
    .set({ keptAt: null })
    .where(
      and(
        eq(tasteOffers.viewerId, viewerId),
        gte(tasteOffers.offeredOn, sql`${offeredOn}::date - 1`),
        eq(tasteOffers.kind, kind),
        isAbout(concept),
        lte(tasteOffers.keptAt, at),
      ),
    );
}

type TitleCheck = Pick<typeof neverChecks.$inferSelect, 'viewerId' | 'titleId'>;

/** The titles the viewer was asked about behind a `never`, the latest first. */
export async function readNeverChecks(db: HouseholdDb, viewerId: number) {
  const found = await db.select().from(neverChecks).where(eq(neverChecks.viewerId, viewerId)).orderBy(desc(neverChecks.checkedAt));
  return found.map(({ titleId, checkedAt, stillAt, ...subject }) => ({ titleId, checkedAt, stillAt, key: keyOf(subject) }));
}

/** A page asked about the title behind the `never` of that key. */
export async function showNeverCheck(db: HouseholdDb, { key, ...check }: TitleCheck & { key: string }, checkedAt: Date) {
  await db
    .insert(neverChecks)
    .values({ ...check, ...subjectOf(key), checkedAt })
    .onConflictDoUpdate({ target: [neverChecks.viewerId, neverChecks.titleId], set: { checkedAt }, setWhere: isNull(neverChecks.stillAt) });
}

/** The viewer said "Still never" to it, or (null) takes that back. */
export async function markNeverCheck(db: HouseholdDb, { viewerId, titleId }: TitleCheck, stillAt: Date | null) {
  const { rowCount } = await db
    .update(neverChecks)
    .set({ stillAt })
    .where(and(eq(neverChecks.viewerId, viewerId), eq(neverChecks.titleId, titleId)));
  return !!rowCount;
}

export async function readNeverCandidates(db: HouseholdDb, viewerId: number) {
  const found = await db.select().from(neverCandidates).where(eq(neverCandidates.viewerId, viewerId)).orderBy(asc(neverCandidates.titleId));
  return found.map(({ titleId }) => titleId);
}

/** Leaves these as the candidates of every viewer, and writes nothing where they are the same. */
export async function writeNeverCandidates(tx: HouseholdDb, found: (typeof neverCandidates.$inferInsert)[]) {
  const same = found.map(({ viewerId, titleId }) => and(eq(neverCandidates.viewerId, viewerId), eq(neverCandidates.titleId, titleId))!);
  await tx.delete(neverCandidates).where(same.length ? not(or(...same)!) : undefined);
  if (found.length) await tx.insert(neverCandidates).values(found).onConflictDoNothing();
}

/**
 * Puts _less_ in the place of a viewer's `never`, or (null) takes it back. Returns what undoes that, date and all, so
 * that the `never` is not one given anew. Nothing where there is no such `never`.
 */
export async function changeNever(db: HouseholdDb, viewerId: number, key: string, answer: 'less' | null, at: Date, givenBy: string | null): Promise<Undo | undefined> {
  const personId = personOf(key);
  const { table, where } = personId === undefined ? conceptTasteBy({ viewerId, concept: key }) : personTasteBy({ viewerId, personId });
  const [never] = await db
    .select({ answer: table.answer, answeredAt: table.answeredAt, confirmedAt: table.confirmedAt, givenBy: table.givenBy })
    .from(table)
    .where(and(where, eq(table.answer, 'never'), lte(table.answeredAt, at)));
  if (!never) return undefined;
  const write = (given: Omit<Written<ConceptTaste>, 'viewerId' | 'concept'>) =>
    personId === undefined ? writeConceptTaste(db, { viewerId, concept: key, ...given }) : writePersonTaste(db, { viewerId, personId, ...given });
  if (answer) {
    if (!(await write({ answer, answeredAt: at, givenBy }))) return undefined;
    return async () => {
      const { rowCount } = await db.update(table).set(never).where(and(where, eq(table.answer, answer), eq(table.answeredAt, at)));
      return !!rowCount;
    };
  }
  await db.delete(table).where(and(where, eq(table.answer, 'never'), eq(table.answeredAt, never.answeredAt)));
  return async () => !!(await write(never));
}
