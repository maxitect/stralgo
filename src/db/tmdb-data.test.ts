import { eq, getTableColumns, getTableName, is, sql } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it } from 'vitest';
import { configSchema } from '../config.js';
import { params } from '../engine/params.js';
import * as schema from './schema/index.js';
import { useTestDb } from './test-db.js';
import { dropUnusedNames, forgetDroppedEpisodes, pruneVocabulary, tmdbAge } from './tmdb-data.js';
import { ensureViewers } from './viewers.js';

const {
  collections, companies, companyTastes, genres, keywords, keywordTastes, networks, people, personRoleTallies, personTastes,
  seriesEpisodes, titleCompanies, titleGenres, titleKeywords, titleNetworks, titlePeople, titles, titleSources, viewers,
} = schema;

const db = useTestDb();

/**
 * SPEC §4.1: every table that holds something of TMDB's, with what reads it again or removes it, and by which day its
 * age is known. `columns`: those of TMDB's, where the table holds something else too.
 */
const inventory: Record<string, { rule: string; day: string; columns?: string[] }> = {
  titles: {
    rule: 'enrich reads it again, and empties one TMDB no longer has',
    day: 'titles.enriched_at',
    columns: [
      'tmdbId', 'type', 'name', 'originalLanguage', 'releaseDate', 'runtime', 'overview', 'tagline', 'tmdbVoteAverage', 'popularity',
      'homeReleaseDate', 'collectionId',
    ],
  },
  ...Object.fromEntries(
    ['title_genres', 'title_keywords', 'title_people', 'title_networks', 'title_companies', 'title_countries', 'title_home_releases'].map((name) => [
      name,
      { rule: 'replaced whole with the title', day: 'titles.enriched_at' },
    ]),
  ),
  ...Object.fromEntries(
    ['genres', 'keywords', 'networks', 'companies', 'collections'].map((name) => [
      name,
      { rule: 'read with each title that names it, and dropped with the last, unless an answer names it', day: 'titles.enriched_at' },
    ]),
  ),
  title_embeddings: { rule: 'made anew when the document changes, and removed with an emptied title', day: 'titles.enriched_at' },
  title_related: { rule: 'expand reads the lists of a seed again', day: 'titles.expanded_at' },
  series_episodes: { rule: 'enrich reads the lists daily, and drops what they no longer hold', day: 'series_episodes.read_at' },
  people: {
    rule: 'backfill reads each again, empties one TMDB no longer has, and drops one that nothing names',
    day: 'people.facts_fetched_at, people.profile_fetched_at',
    columns: ['id', 'name', 'profilePath', 'imdbId', 'knownFor'],
  },
  person_role_tallies: { rule: 'replaced whole with the person', day: 'people.facts_fetched_at' },
  search_vocabulary: { rule: 'backfill drops the words of no name', day: 'those of the names' },
  lookups: { rule: 'prune-lookups drops it after a day, or a week', day: 'lookups.requested_at', columns: [] },
  lookup_results: { rule: 'goes with the lookup', day: 'lookups.requested_at' },
  lookup_result_titles: { rule: 'goes with the lookup', day: 'lookups.requested_at' },
};

/** The other columns of the tables that hold both: ours, or a day. */
const ours: Record<string, string[]> = {
  titles: ['imdbId', 'enrichedAt', 'enrichFailedAt', 'expandedAt', 'homeReleaseCheckedAt', 'homeReleasesReadAt', 'productionFetchedAt'],
  people: ['profileFetchedAt', 'factsFetchedAt', 'goneAt'],
  lookups: ['id', 'userId', 'viewerId', 'subject', 'query', 'requestedAt', 'startedAt', 'finishedAt', 'failed', 'householdId'],
};

/** Records of what was shown or said, in which a name may stand that TMDB gave (SPEC §4.1). */
const records = [
  'recommendation_items', 'favourite_row_items', 'title_categories', 'taste_dossiers',
  'curator_runs', 'curator_picks', 'curator_traces', 'curator_trace_calls', 'curator_trace_searches', 'curator_trace_results',
];

/** Nothing of TMDB's: what people said and did, what others gave, settings, accounts and the jobs' own records. */
const notTmdb = [
  'additions', 'ai_choices', 'ai_host_reports', 'category_call_titles', 'category_calls', 'category_corrections',
  'category_definitions', 'category_run_changes', 'category_runs', 'category_versions', 'company_tastes', 'concept_tastes',
  'credentials', 'curator_pick_sources', 'description_searches', 'dismissals', 'dossier_refreshes', 'embedding_models',
  'external_watches', 'home_rows', 'household_costs', 'household_invitations', 'household_settings', 'households', 'imdb_ratings', 'impressions', 'installed_rows', 'invites',
  'job_requests', 'job_run_counts', 'job_runs', 'job_times', 'keyword_tastes', 'learner_choices', 'learner_read_answers',
  'learner_service', 'learner_test_figures', 'learner_test_parts', 'learner_test_points', 'learner_tests', 'library_snapshots',
  'network_tastes', 'never_candidates', 'never_checks', 'opinion_dismissals', 'outside_items', 'outside_marks', 'outside_plays',
  'outside_ratings', 'outside_replaced_opinions', 'outside_sources', 'person_tastes', 'picked_titles', 'picks_notices',
  'picks_pushes', 'player_event_counts', 'push_subscriptions', 'recommendation_off_taste_picks', 'recommendation_runs',
  'release_regions', 'seen_ratings', 'sessions', 'setup_put_away', 'stremio_announcement', 'stremio_connection',
  'stremio_decisions', 'stremio_likes', 'stremio_marking', 'stremio_marks', 'stremio_notices', 'stremio_replacement',
  'stremio_rewrites', 'strategy_offers', 'strategy_result_figures', 'strategy_result_people', 'strategy_result_points',
  'strategy_results', 'system_admin_link', 'taste_notices', 'taste_offers', 'taste_pushes', 'title_audience_viewers', 'title_audiences',
  'title_imdb_genres', 'title_judgements', 'title_notices', 'title_opinions', 'title_probabilities', 'title_pushes',
  'title_sources', 'title_wiki_reads', 'title_wikidata_genres', 'title_wikipedia_categories', 'title_years', 'trakt_connections',
  'tvs', 'users', 'verdicts', 'verifications', 'version_runs', 'version_titles', 'version_verdicts', 'viewers',
  'wikidata_genres', 'wikipedia_categories',
];

const tables = (Object.values(schema) as unknown[]).filter((value) => is(value, PgTable));

describe('the inventory of what TMDB gave', () => {
  it('names every table of the schema once, so that a new one needs a rule', () => {
    const named = [...Object.keys(inventory), ...records, ...notTmdb];
    expect(named.toSorted()).toEqual([...new Set(tables.map((table) => getTableName(table)))].toSorted());
  });

  it('says of each column of a table that holds both whose it is', () => {
    for (const [name, mine] of Object.entries(ours)) {
      const table = tables.find((one) => getTableName(one) === name)!;
      expect([...inventory[name]!.columns!, ...mine].toSorted()).toEqual(Object.keys(getTableColumns(table)).toSorted());
    }
  });
});

const FILM = 'tt9900001';
const SERIES = 'tt9900002';
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
const { tmdb_max_age_days: LIMIT } = params;

describe('the age of the oldest', () => {
  const add = (values: Partial<typeof titles.$inferInsert>) =>
    db.insert(titles).values({ imdbId: FILM, tmdbId: 1, name: 'First Film', type: 'movie', enrichedAt: ago(1), ...values });

  it('is that of whatever was read longest ago, by each of the days', async () => {
    expect(await tmdbAge()).toBeUndefined();
    await add({});
    expect(await tmdbAge()).toMatchObject({ days: 1, late: false });
    await db.insert(people).values({ id: 1, name: 'Ann Other', profileFetchedAt: ago(1), factsFetchedAt: ago(2) });
    expect(await tmdbAge()).toMatchObject({ days: 2 });
    await db.insert(people).values({ id: 2, name: 'Ben Other', profilePath: '/2.jpg', profileFetchedAt: ago(3) });
    expect(await tmdbAge()).toMatchObject({ days: 3 });
    await db.insert(seriesEpisodes).values({ titleId: FILM, seasonNumber: 1, episodeNumber: 1, readAt: ago(4) });
    expect(await tmdbAge()).toMatchObject({ days: 4 });
    await db.update(titles).set({ expandedAt: ago(5) });
    expect(await tmdbAge()).toMatchObject({ days: 5, late: false });
    await db.update(titles).set({ enrichedAt: ago(LIMIT) });
    expect(await tmdbAge()).toMatchObject({ days: LIMIT, late: true });
  });

  it('counts a title with an id of TMDB’s and no details from the day it came in, and one without an id not at all', async () => {
    await add({ enrichedAt: null });
    await db.insert(titleSources).values({ titleId: FILM, source: 'library', firstSeenAt: ago(9) });
    expect(await tmdbAge()).toMatchObject({ days: 9 });
    await db.update(titles).set({ tmdbId: null });
    expect(await tmdbAge()).toBeUndefined();
  });
});

describe('names that no title uses', () => {
  let viewerId: number;
  beforeEach(async () => {
    await ensureViewers(db, configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' }));
    viewerId = (await db.select().from(viewers))[0]!.id;
    await db.insert(titles).values({ imdbId: FILM, name: 'First Film', type: 'movie' });
  });
  /** One that a title names, one that an answer does, and one that nothing does. */
  const three = [1, 2, 3].map((id) => ({ id, name: `Name${id}` }));
  const ids = async (table: typeof people | typeof companies | typeof keywords | typeof networks | typeof collections | typeof genres) =>
    (await db.select({ id: table.id }).from(table).orderBy(table.id)).map(({ id }) => id);

  it('are dropped, unless an answer names them', async () => {
    for (const table of [people, companies, keywords, networks, collections, genres]) await db.insert(table).values(three);
    await db.insert(personRoleTallies).values({ personId: 3, role: 'actor', titles: 1, weight: 1 });
    await db.insert(titlePeople).values({ titleId: FILM, personId: 1, role: 'cast', billingOrder: 0 });
    await db.insert(titleCompanies).values({ titleId: FILM, companyId: 1 });
    await db.insert(titleKeywords).values({ titleId: FILM, keywordId: 1 });
    await db.insert(titleNetworks).values({ titleId: FILM, networkId: 1 });
    await db.insert(titleGenres).values({ titleId: FILM, genreId: 1 });
    await db.update(titles).set({ collectionId: 1 });
    await db.insert(personTastes).values({ viewerId, personId: 2, answer: 'love' });
    await db.insert(companyTastes).values({ viewerId, companyId: 2, answer: 'love' });
    await db.insert(keywordTastes).values({ viewerId, keywordId: 2, answer: 'never' });
    await db.insert(schema.networkTastes).values({ viewerId, networkId: 2, answer: 'less' });

    await dropUnusedNames();
    for (const table of [people, companies, keywords, networks]) expect(await ids(table)).toEqual([1, 2]);
    for (const table of [collections, genres]) expect(await ids(table)).toEqual([1]);
    expect(await dropUnusedNames()).toBe(0);
  });

  it('keep a person who was stored a moment ago, for the answer that follows', async () => {
    await db.insert(people).values({ id: 1, name: 'Ann Other', profileFetchedAt: new Date() });
    expect(await dropUnusedNames()).toBe(0);
    await db.update(people).set({ profileFetchedAt: ago(2) });
    expect(await dropUnusedNames()).toBe(1);
  });

  it('take their words out of the search with them', async () => {
    await db.insert(companies).values({ id: 1, name: 'Quillfeather' });
    await dropUnusedNames();
    const words = async () => (await db.select().from(schema.searchVocabulary)).map(({ word }) => word);
    expect(await words()).toContain('quillfeather');
    await pruneVocabulary();
    expect((await words()).toSorted()).toEqual(['film', 'first', 'firstfilm']);
  });
});

describe('episodes', () => {
  it('go once their list, read since, has long been without them, and never because none was read', async () => {
    await db.insert(titles).values([
      { imdbId: FILM, name: 'First Series', type: 'series' },
      { imdbId: SERIES, name: 'Second Series', type: 'series' },
    ]);
    const episode = (titleId: string, episodeNumber: number, readAt: Date) => ({ titleId, seasonNumber: 1, episodeNumber, readAt });
    await db.insert(seriesEpisodes).values([
      episode(FILM, 1, ago(1)),
      episode(FILM, 2, ago(LIMIT)),
      episode(FILM, 3, ago(LIMIT / 2)),
      episode(SERIES, 1, ago(LIMIT)),
      episode(SERIES, 2, ago(LIMIT)),
    ]);
    expect(await forgetDroppedEpisodes()).toBe(1);
    const left = await db.select().from(seriesEpisodes).where(eq(seriesEpisodes.titleId, FILM)).orderBy(sql`episode_number`);
    expect(left.map((one) => one.episodeNumber)).toEqual([1, 3]);
    expect(await db.$count(seriesEpisodes)).toBe(4);
  });
});
