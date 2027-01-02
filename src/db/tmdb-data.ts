import { and, eq, gte, inArray, isNotNull, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import { params } from '../engine/params.js';
import { instanceDb } from './index.js';
import {
  collections,
  companies,
  companyTastes,
  curatorPicks,
  genres,
  keywords,
  keywordTastes,
  libraryItems,
  lookups,
  networks,
  networkTastes,
  neverChecks,
  outsideItems,
  people,
  personRoleTallies,
  personTastes,
  seriesEpisodes,
  tasteOffers,
  titleCompanies,
  titleCountries,
  titleEmbeddings,
  titleGenres,
  titleHomeReleases,
  titleKeywords,
  titleNetworks,
  titlePeople,
  titleRelated,
  titles,
  titleSources,
  titleType,
} from './schema/index.js';

/** SPEC §4.1: what TMDB no longer has goes this much before the limit, so that a week without runs does not pass it. */
const tooOld = () => sql`now() - make_interval(days => ${params.tmdb_max_age_days - params.tmdb_catch_up_days})`;

/** When TMDB was last read about a title. One with an id of TMDB's and no details has had it since it came in. */
const titleReadAt = sql`coalesce(${titles.enrichedAt}, (select min(${titleSources.firstSeenAt}) from ${titleSources} where ${titleSources.titleId} = ${titles.imdbId}))`;

/** Not said to be gone from TMDB in the last week: such a title or person is asked about weekly. */
export const notLatelyGone = (goneAt: typeof titles.enrichFailedAt | typeof people.goneAt) =>
  or(isNull(goneAt), lt(goneAt, sql`now() - interval '7 days'`));

/** Said so in the last week. What TMDB said before a long break counts for nothing until it has been asked again. */
const latelyGone = (goneAt: Parameters<typeof notLatelyGone>[0]) => gte(goneAt, sql`now() - interval '7 days'`);

/**
 * Takes from each title that TMDB says it no longer has all that TMDB gave, once that is too old. What others gave and
 * what people said stays (SPEC §4.1). Only a 404 of the last week marks such a title, never a
 * request without an answer.
 */
export async function forgetGoneTitles(): Promise<number> {
  const db = instanceDb();
  const gone = await db
    .select({ imdbId: titles.imdbId })
    .from(titles)
    .where(
      and(
        isNotNull(titles.tmdbId),
        latelyGone(titles.enrichFailedAt),
        lt(titleReadAt, tooOld()),
      ),
    );
  for (const { imdbId } of gone) {
    await db.transaction(async (tx) => {
      const [item] = await tx.select().from(libraryItems).where(eq(libraryItems.titleId, imdbId)).limit(1);
      const [outside] = await tx.select().from(outsideItems).where(eq(outsideItems.titleId, imdbId)).limit(1);
      const [pick] = await tx.select().from(curatorPicks).where(eq(curatorPicks.titleId, imdbId)).limit(1);
      const type = titleType.enumValues.find((one) => one === item?.stremioType);
      await tx
        .update(titles)
        .set({
          // A title must have a name: with nobody else's, its id
          name: item?.name ?? outside?.name ?? pick?.title ?? imdbId,
          ...(type && { type }),
          tmdbId: null,
          originalLanguage: null,
          releaseDate: null,
          runtime: null,
          overview: null,
          tagline: null,
          tmdbVoteAverage: null,
          popularity: null,
          homeReleaseDate: null,
          homeReleaseCheckedAt: null,
          homeReleasesReadAt: null,
          collectionId: null,
          productionFetchedAt: null,
          expandedAt: null,
          enrichedAt: null,
        })
        .where(eq(titles.imdbId, imdbId));
      // The vector is made of TMDB's words
      for (const table of [titleGenres, titleKeywords, titlePeople, titleNetworks, titleCompanies, titleCountries, titleHomeReleases, seriesEpisodes, titleEmbeddings]) {
        await tx.delete(table).where(eq(table.titleId, imdbId));
      }
      await tx.delete(titleRelated).where(or(eq(titleRelated.seedTitleId, imdbId), eq(titleRelated.titleId, imdbId)));
    });
  }
  return gone.length;
}

/** The same for people. The name stays as long as a title or an answer names the person. */
export async function forgetGonePeople(): Promise<number> {
  return instanceDb().transaction(async (tx) => {
    const gone = await tx
      .update(people)
      .set({ profilePath: null, profileFetchedAt: null, imdbId: null, knownFor: null, factsFetchedAt: null })
      .where(and(latelyGone(people.goneAt), or(lt(people.factsFetchedAt, tooOld()), lt(people.profileFetchedAt, tooOld()))))
      .returning({ id: people.id });
    await tx.delete(personRoleTallies).where(inArray(personRoleTallies.personId, gone.map(({ id }) => id)));
    return gone.length;
  });
}

/** Drops the episodes that the lists of their series, read since, no longer hold. */
export async function forgetDroppedEpisodes(): Promise<number> {
  const { rowCount } = await instanceDb()
    .delete(seriesEpisodes)
    .where(
      and(
        lt(seriesEpisodes.readAt, tooOld()),
        sql`exists (select 1 from ${seriesEpisodes} as later where later.title_id = ${seriesEpisodes.titleId}
          and later.read_at > now() - make_interval(days => ${2 * params.tmdb_recent_refresh_days}))`,
      ),
    );
  return rowCount ?? 0;
}

type Names = typeof people | typeof companies | typeof keywords | typeof networks | typeof collections | typeof genres;

/** Who or what no title names any more goes, unless an answer, or a question about one, does (SPEC §4.1). */
export async function dropUnusedNames(): Promise<number> {
  const answers = [tasteOffers, neverChecks];
  const unused: [Names, SQL[]][] = [
    [
      people,
      [
        sql`not exists (select 1 from ${titlePeople} where ${titlePeople.personId} = ${people.id})`,
        sql`not exists (select 1 from ${personTastes} where ${personTastes.personId} = ${people.id})`,
        ...answers.map((table) => sql`not exists (select 1 from ${table} where ${table.personId} = ${people.id})`),
        // One a viewer is adding is stored just before their answer is
        sql`coalesce(${people.profileFetchedAt} < now() - interval '1 day', true)`,
      ],
    ],
    [
      companies,
      [
        sql`not exists (select 1 from ${titleCompanies} where ${titleCompanies.companyId} = ${companies.id})`,
        sql`not exists (select 1 from ${companyTastes} where ${companyTastes.companyId} = ${companies.id})`,
        ...answers.map((table) => sql`not exists (select 1 from ${table} where ${table.companyId} = ${companies.id})`),
      ],
    ],
    [
      networks,
      [
        sql`not exists (select 1 from ${titleNetworks} where ${titleNetworks.networkId} = ${networks.id})`,
        sql`not exists (select 1 from ${networkTastes} where ${networkTastes.networkId} = ${networks.id})`,
        ...answers.map((table) => sql`not exists (select 1 from ${table} where ${table.networkId} = ${networks.id})`),
      ],
    ],
    [
      keywords,
      [
        sql`not exists (select 1 from ${titleKeywords} where ${titleKeywords.keywordId} = ${keywords.id})`,
        sql`not exists (select 1 from ${keywordTastes} where ${keywordTastes.keywordId} = ${keywords.id})`,
        ...answers.map((table) => sql`not exists (select 1 from ${table} where ${table.keywordId} = ${keywords.id})`),
      ],
    ],
    [collections, [sql`not exists (select 1 from ${titles} where ${titles.collectionId} = ${collections.id})`]],
    [genres, [sql`not exists (select 1 from ${titleGenres} where ${titleGenres.genreId} = ${genres.id})`]],
  ];
  let dropped = 0;
  for (const [table, conditions] of unused) {
    dropped += await instanceDb().transaction(async (tx) => {
      // Held first and looked at again, since a title may have taken the name up in between
      const held = await tx
        .select({ id: table.id })
        .from(table)
        .where(and(...conditions))
        .for('update', { skipLocked: true });
      const ids = held.map(({ id }) => id);
      if (!ids.length) return 0;
      if (table === people) await tx.delete(personRoleTallies).where(inArray(personRoleTallies.personId, ids));
      const { rowCount } = await tx.delete(table).where(and(inArray(table.id, ids), ...conditions));
      return rowCount ?? 0;
    });
  }
  return dropped;
}

/** Makes the words that a search forgives typos by those of the names there are (SPEC §10.3). */
export async function pruneVocabulary(): Promise<number> {
  const { rowCount } = await instanceDb().execute(sql`
    with held as materialized (
      select unnest(public.search_terms(name)) as word from titles
      union select unnest(public.search_terms(name)) from people
      union select unnest(public.search_terms(name)) from companies
      union select unnest(public.search_terms(name)) from networks
    )
    delete from search_vocabulary where not exists (select 1 from held where held.word = search_vocabulary.word)`);
  return rowCount ?? 0;
}

/**
 * When the oldest thing of TMDB's was read. All that is stored of a title is read with its details or after them, but for
 * the links from its recommendations and its episodes, and a name without a day is read with each title that names it.
 */
export async function oldestTmdbRead(): Promise<Date | undefined> {
  const { rows } = await instanceDb().execute<{ oldest: Date | null }>(sql`
    select least(
      (select min(${titleReadAt}) from ${titles} where ${titles.tmdbId} is not null),
      (select min(${titles.expandedAt}) from ${titles}),
      (select min(least(${people.profileFetchedAt}, ${people.factsFetchedAt})) from ${people}),
      (select min(${seriesEpisodes.readAt}) from ${seriesEpisodes}),
      (select min(${lookups.requestedAt}) from ${lookups})
    ) as oldest`);
  const oldest = rows[0]?.oldest;
  return oldest ? new Date(oldest) : undefined;
}

/** The age in days of the oldest thing of TMDB's, and whether it has passed the limit. Undefined with nothing stored. */
export async function tmdbAge(now = new Date()) {
  const oldest = await oldestTmdbRead();
  if (!oldest) return undefined;
  const days = Math.floor((now.getTime() - oldest.getTime()) / 86_400_000);
  return { oldest, days, late: days >= params.tmdb_max_age_days };
}
