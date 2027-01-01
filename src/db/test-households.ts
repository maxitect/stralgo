// For tests alone: two households with a row in every table, which share some titles. The build leaves this file out
import { sql } from 'drizzle-orm';
import { createAccount } from '../auth/test-session.js';
import { FIRST_HOUSEHOLD, type HouseholdDb, householdDb, instanceDb } from './index.js';
import * as schema from './schema/index.js';
import { proposeAudience } from './test-db.js';

export const SECOND_HOUSEHOLD = 2;

/** The titles in both libraries, and the facts that both households' tastes name. */
export const SHARED_TITLES = ['tt8800001', 'tt8800002', 'tt8800003', 'tt8800004'] as const;

/**
 * The keys and checks from before there were households, which stand until T144 drops them. While they do, no second
 * household can hold a title of the first, an admin, or a row in the tables of one row.
 */
const OLD_CONSTRAINTS: [table: string, constraint: string][] = [
  ['title_audiences', 'title_audiences_pkey'],
  ['dismissals', 'dismissals_pkey'],
  ['picked_titles', 'picked_titles_pkey'],
  ['home_rows', 'home_rows_pkey'],
  ['installed_rows', 'installed_rows_pkey'],
  ['installed_rows', 'installed_rows_position_unique'],
  ['impressions', 'impressions_title_id_row_id_shown_on_pk'],
  ['player_event_counts', 'player_event_counts_day_action_pk'],
  ['category_corrections', 'category_corrections_title_id_category_pk'],
  ['ai_choices', 'ai_choices_pkey'],
  ['learner_choices', 'learner_choices_pkey'],
  ['job_times', 'job_times_pkey'],
  ['release_regions', 'release_regions_pkey'],
  ['release_regions', 'release_regions_region_unique'],
  ['stremio_decisions', 'stremio_decisions_title_id_kind_pk'],
  ['viewers', 'viewers_slug_unique'],
  ['tvs', 'tvs_address_unique'],
  ['taste_dossiers', 'taste_dossiers_viewer_id_version_unique'],
  ...['household_settings', 'stremio_connection', 'stremio_marking', 'stremio_replacement', 'stremio_announcement'].flatMap(
    (table): [string, string][] => [
      [table, `${table}_pkey`],
      [table, `${table}_one_row`],
    ],
  ),
];
const OLD_INDEXES = [
  'users_one_admin',
  'learner_tests_unfinished_unique',
  'stremio_marks_standing_unique',
  'stremio_likes_standing_unique',
  'job_requests_waiting_unique',
];

/** Does to a test's own database what T144 will do to every one. */
export async function dropOldKeys() {
  for (const [table, constraint] of OLD_CONSTRAINTS) {
    await instanceDb().execute(sql`alter table ${sql.identifier(table)} drop constraint if exists ${sql.identifier(constraint)}`);
  }
  for (const index of OLD_INDEXES) await instanceDb().execute(sql`drop index if exists ${sql.identifier(index)}`);
}

/** The old keys that are there. */
export async function oldKeysLeft() {
  const { rows } = await instanceDb().execute<{ name: string }>(sql`
    select conname as name from pg_constraint where connamespace = 'public'::regnamespace
    union select indexname from pg_indexes where schemaname = 'public'`);
  const there = new Set(rows.map(({ name }) => name));
  return [...OLD_CONSTRAINTS.map(([, name]) => name), ...OLD_INDEXES].filter((name) => there.has(name));
}

const at = (day: number) => new Date(Date.UTC(2026, 0, day, 12));
const secret = { nonce: Buffer.alloc(12, 1), ciphertext: Buffer.alloc(8, 2), authTag: Buffer.alloc(16, 3) };

/** The facts of the shared catalogue that the rows below name, and the second household itself. */
export async function seedShared() {
  const db = instanceDb();
  await db.insert(schema.households).values({ id: SECOND_HOUSEHOLD, name: 'Second household' });
  await db.insert(schema.embeddingModels).values(schema.currentModel).onConflictDoNothing();
  await db.insert(schema.titles).values(SHARED_TITLES.map((imdbId, i) => ({ imdbId, name: `Shared ${i}`, type: 'movie' as const, tmdbId: 880_001 + i })));
  await db.insert(schema.people).values({ id: 881, name: 'Shared Person' });
  await db.insert(schema.companies).values({ id: 882, name: 'Shared Studio' });
  await db.insert(schema.networks).values({ id: 883, name: 'Shared Channel' });
  await db.insert(schema.keywords).values({ id: 884, name: 'shared keyword' });
}

/**
 * A row of the household in every table that holds one, with `mark` in each text that is free, so that a leak shows.
 * `viewers`: one or two. Returns the ids that a request can name.
 */
export async function seedEverything(db: HouseholdDb, mark: string, count: 1 | 2) {
  const { household } = db;
  const [first, second, third] = SHARED_TITLES;
  const own = `tt88${household}0001`;
  await db.insert(schema.titles).values({ imdbId: own, name: `Own of ${household}`, type: 'movie' });

  const people = Array.from({ length: count }, (_, position) => ({ slug: `${mark}-${position}`, name: `${mark} ${position}`, position, active: true }));
  const viewerIds = (await db.insert(schema.viewers).values(people).returning({ id: schema.viewers.id })).map(({ id }) => id);
  const viewerId = viewerIds[0]!;
  const userId = await createAccount(`${mark}_admin`, 'admin', viewerId, household);
  const memberId = await createAccount(`${mark}_member`, 'user', undefined, household);
  const sessionId = `${mark}-session`;
  await instanceDb().insert(schema.sessions).values({ id: sessionId, token: `${mark}-token`, userId: memberId, expiresAt: at(3650) });
  await db.insert(schema.invites).values({ codeHash: `${mark}-invite`, viewerId, expiresAt: at(3650) });
  await db.insert(schema.pushSubscriptions).values({ sessionId, endpoint: `https://push.invalid/${mark}`, p256dh: mark, auth: mark });
  await db.insert(schema.setupPutAway).values({ userId });

  // What the household chose
  await db.insert(schema.householdSettings).values({ region: 'GB', timezone: 'Europe/London', timezoneChosenAt: at(1), rowShared: `${mark} row` });
  await db.insert(schema.releaseRegions).values({ position: 0, region: 'GB' });
  await db.insert(schema.jobTimes).values({ job: 'rebuild', at: `0${household}:17` });
  await db.insert(schema.aiChoices).values({ feature: 'curator', enabled: false, provider: 'api' });
  await db.insert(schema.homeRows).values({ rowId: 'picks', shown: true, position: 0 });
  await db.insert(schema.installedRows).values({ rowId: 'picks', name: `${mark} installed`, position: 0 });
  await db.insert(schema.tvs).values({ name: `${mark} TV`, address: '192.168.1.20', ...secret });

  // What was watched, by Stremio and elsewhere
  await db.insert(schema.librarySnapshots).values(
    [first, second, own].map((titleId) => ({
      titleId,
      name: `${mark} library`,
      stremioType: 'movie',
      removed: false,
      temp: false,
      mtime: at(2),
      lastWatched: at(2),
      timeWatched: 6_000_000,
      timeOffset: 0,
      duration: 6_000_000,
      overallTimeWatched: 6_000_000,
      timesWatched: 1,
      flaggedWatched: 1,
      videoId: titleId,
      capturedAt: at(2),
    })),
  );
  await proposeAudience(db, first, [viewerId], 'auto', 1);
  const [source] = await db
    .insert(schema.outsideSources)
    .values({ kind: 'trakt', viewerId, name: `${mark} source`, addedBy: userId })
    .returning({ id: schema.outsideSources.id });
  const items = await db
    .insert(schema.outsideItems)
    .values([1, 2].map((n) => ({ sourceId: source!.id, name: `${mark} item ${n}`, imdbId: `tt887000${n}` })))
    .returning({ id: schema.outsideItems.id });
  const itemId = items[0]!.id;
  await db.insert(schema.outsidePlays).values({ itemId, watchedAt: at(1) });
  await db.insert(schema.outsideRatings).values({ itemId, rating: 9, ratedAt: at(1), appliedAt: at(1) });
  await db.insert(schema.outsideMarks).values({ itemId });
  await db
    .insert(schema.outsideReplacedOpinions)
    .values([
      { itemId, opinion: 'liked', createdAt: at(1), updatedAt: at(1), fromItemId: items[1]!.id },
      { itemId: items[1]!.id, opinion: 'liked', createdAt: at(1), updatedAt: at(1), givenBy: userId },
    ]);
  await db.insert(schema.traktConnections).values({
    sourceId: source!.id,
    accessNonce: secret.nonce,
    accessCiphertext: secret.ciphertext,
    accessAuthTag: secret.authTag,
    refreshNonce: secret.nonce,
    refreshCiphertext: secret.ciphertext,
    refreshAuthTag: secret.authTag,
    expiresAt: at(3650),
  });
  await db.insert(schema.externalWatches).values({ titleId: second, viewerId, outsideSourceId: source!.id });

  // What people said
  const given = { viewerId, givenBy: userId, answeredAt: at(3), confirmedAt: at(3) };
  const saidAt = { createdAt: at(3), updatedAt: at(3), confirmedAt: at(3) };
  await db.insert(schema.titleOpinions).values({ titleId: first, viewerId, opinion: 'loved', givenBy: userId, ...saidAt });
  await db.insert(schema.personTastes).values({ ...given, personId: 881, answer: 'favourite' });
  await db.insert(schema.companyTastes).values({ ...given, companyId: 882, answer: 'love' });
  await db.insert(schema.networkTastes).values({ ...given, networkId: 883, answer: 'love' });
  await db.insert(schema.keywordTastes).values({ ...given, keywordId: 884, answer: 'never' });
  await db.insert(schema.conceptTastes).values({ ...given, concept: 'horror', answer: 'love' });
  await db.insert(schema.tasteOffers).values({ viewerId, offeredOn: '2026-01-04', concept: 'war' });
  await db.insert(schema.neverChecks).values({ viewerId, titleId: third, concept: 'keyword-884', checkedAt: at(4) });
  await db.insert(schema.neverCandidates).values({ viewerId, titleId: third });
  await db.insert(schema.dismissals).values({ titleId: third });
  await db
    .insert(schema.opinionDismissals)
    .values({ titleId: third, viewerId, createdAt: at(4), previousOpinion: 'liked', previousUpdatedAt: at(3), previousGivenBy: userId });
  await db.insert(schema.categoryCorrections).values({ titleId: first, category: 'horror', belongs: household === FIRST_HOUSEHOLD, userId });
  await db.insert(schema.pickedTitles).values({ titleId: second, addedBy: userId });

  // What was shown
  const [run] = await db
    .insert(schema.recommendationRuns)
    .values({ engine: mark, outcome: 'succeeded', createdAt: at(5) })
    .returning({ id: schema.recommendationRuns.id });
  const runId = run!.id;
  await db.insert(schema.recommendationItems).values({ runId, rowId: 'for-us-movie', rank: 1, titleId: third, reason: `${mark} reason` });
  await db.insert(schema.favouriteRowItems).values({ runId, rowId: 'fav-person-881', rank: 1, titleId: third, reason: `${mark} reason` });
  await db.insert(schema.recommendationOffTastePicks).values({ runId, titleId: second });
  await db.insert(schema.impressions).values({ titleId: third, rowId: 'for-us-movie', position: 1, shownOn: '2026-01-06' });
  await db.insert(schema.playerEventCounts).values({ day: '2026-01-06', action: 'start', events: 1 });
  await db.insert(schema.verdicts).values({ viewerId, titleId: third, runId, verdict: 'yes', answeredAt: at(6), givenBy: userId });
  await db.insert(schema.seenRatings).values({ titleId: first, viewerId, saidAt: at(3), previousGivenBy: userId });
  const [version] = await db.insert(schema.versionRuns).values({ version: 'engine' }).returning({ id: schema.versionRuns.id });
  const key = { versionRunId: version!.id, viewerId, titleId: third };
  await db.insert(schema.versionTitles).values({ ...key, side: 'version' });
  await db.insert(schema.versionVerdicts).values({ ...key, verdict: 'yes', answeredAt: at(6), givenBy: userId });

  // The curator, the dossiers and the learners
  const [curated] = await db
    .insert(schema.curatorRuns)
    .values({ startedAt: at(4), finishedAt: at(4), status: 'succeeded', raw: mark })
    .returning({ id: schema.curatorRuns.id });
  const curatorRunId = curated!.id;
  const pick = { runId: curatorRunId, position: 1 };
  await db.insert(schema.curatorPicks).values({ ...pick, title: mark, year: 2020, type: 'movie', viewerId, reason: `${mark} pick`, titleId: third, outcome: 'valid' });
  await db.insert(schema.curatorPickSources).values({ ...pick, url: `https://${mark}.invalid/` });
  const [trace] = await db
    .insert(schema.curatorTraces)
    .values({ runtime: 'api', promptVersion: '1', brief: `${mark} brief`, runId: curatorRunId })
    .returning({ id: schema.curatorTraces.id });
  const call = { traceId: trace!.id, round: 1 };
  await db.insert(schema.curatorTraceCalls).values({ ...call, reply: `${mark} reply`, startedAt: at(4), finishedAt: at(4), inputTokens: 1, outputTokens: 1, costUsd: 1.25 });
  await db.insert(schema.curatorTraceSearches).values({ ...call, position: 1, query: `${mark} query` });
  await db.insert(schema.curatorTraceResults).values({ ...call, search: 1, position: 1, url: `https://${mark}.invalid/`, title: mark });
  await db.insert(schema.tasteDossiers).values([
    { viewerId, version: 1, body: `${mark} dossier`, note: mark, source: 'curator', curatorRunId },
    ...viewerIds.slice(1).map((other) => ({ viewerId: other, version: 1, body: `${mark} second dossier`, note: mark, source: 'manual' as const })),
    { viewerId: null, version: 1, body: `${mark} shared dossier`, note: mark, source: 'manual' },
  ]);
  await db.insert(schema.dossierRefreshes).values({ viewerId, startedAt: at(4), finishedAt: at(4), error: `${mark} error` });
  await db.insert(schema.learnerChoices).values({ learner: 'linear', asking: false });
  const [test] = await db.insert(schema.learnerTests).values({ learner: 'linear', kind: 'test' }).returning({ id: schema.learnerTests.id });
  const testId = test!.id;
  await db.insert(schema.learnerTestParts).values({ testId, section: 'order', viewerId });
  await db.insert(schema.learnerTestFigures).values({ testId, viewerId, measure: 'order', engine: 0.5, learner: 0.6 });
  await db.insert(schema.learnerTestPoints).values({ testId, point: 1, passed: true });
  await db.insert(schema.learnerReadAnswers).values({ viewerId, titleId: first, testId });

  // What an account read and asked
  await db.insert(schema.titleNotices).values({ userId, titleId: first, question: 'how' });
  await db.insert(schema.picksNotices).values({ userId, runId: curatorRunId });
  await db.insert(schema.tasteNotices).values({ userId, changedOn: '2026-01-01' });
  await db.insert(schema.stremioNotices).values({ userId });
  await db.insert(schema.titlePushes).values({ userId, titleId: first, question: 'how' });
  await db.insert(schema.picksPushes).values({ userId, runId: curatorRunId });
  await db.insert(schema.tastePushes).values({ userId, changedOn: '2026-01-01' });
  const [lookup] = await db
    .insert(schema.lookups)
    .values({ userId, viewerId, subject: 'title', query: `${mark} words`, startedAt: new Date(), finishedAt: new Date() })
    .returning({ id: schema.lookups.id });
  const result = { lookupId: lookup!.id, position: 1 };
  await db.insert(schema.lookupResults).values({ ...result, tmdbId: 1, type: 'movie', name: `${mark} result`, popularity: 1 });
  await db.insert(schema.lookupResultTitles).values({ ...result, rank: 1, name: `${mark} known` });
  const [addition] = await db
    .insert(schema.additions)
    .values({ ...result, opinion: 'liked', answeredAt: new Date(), finishedAt: new Date(), outcome: 'added', titleId: first })
    .returning({ id: schema.additions.id });
  await db.insert(schema.descriptionSearches).values({ userId, wordsHash: mark });

  // What went to Stremio
  await db.insert(schema.stremioConnection).values(secret);
  await db.insert(schema.stremioMarking).values({ since: at(1) });
  await db.insert(schema.stremioMarks).values({ titleId: first, itemCtime: at(1), created: false, markedAt: at(3), sentAt: at(3) });
  await db.insert(schema.stremioReplacement).values({ askedAt: at(1) });
  await db.insert(schema.stremioDecisions).values({ titleId: first, kind: 'mark', wanted: 'watched', answeredAt: at(3) });
  await db
    .insert(schema.stremioRewrites)
    .values({ titleId: first, itemCtime: at(1), timesWatched: 1, timeOffset: 0, ownTimesWatched: 0, ownTimeOffset: 0 });
  await db.insert(schema.stremioLikes).values({ titleId: first, status: 'loved', sentStatus: 'loved' });
  await db.insert(schema.stremioAnnouncement).values({ announcedAt: at(1) });

  // What was run and asked for
  const [jobRun] = await db
    .insert(schema.jobRuns)
    .values({ jobName: 'sync', outcome: 'failed', finishedAt: at(6), startedAt: at(6), error: `${mark} error` })
    .returning({ id: schema.jobRuns.id });
  await db.insert(schema.jobRunCounts).values({ jobRunId: jobRun!.id, counter: 'episodes_added', value: household });
  await db.insert(schema.jobRequests).values({ jobName: 'bring', argument: `${mark}-argument`, notBefore: at(3650) });

  return {
    viewerIds,
    viewerId,
    slugs: people.map(({ slug }) => slug),
    userId,
    memberId,
    admin: `${mark}_admin`,
    sourceId: source!.id,
    lookupId: lookup!.id,
    additionId: addition!.id,
    traceId: trace!.id,
    testId,
    runId,
    versionRunId: version!.id,
    tvId: (await db.select({ id: schema.tvs.id }).from(schema.tvs))[0]!.id,
  };
}

/** The tables that have a household, by the database's own catalogue. */
export async function householdTables() {
  const { rows } = await instanceDb().execute<{ name: string }>(sql`
    select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'household_id'
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1`);
  return rows.map(({ name }) => name);
}

/** Every row of the household in every table, as text by table, whatever a connection may see. */
export async function everythingOf(household: number) {
  const parts = [
    ...(await householdTables()).map((name) => sql`select ${name} as name, t::text as held from ${sql.identifier(name)} t where household_id = ${household}`),
    ...['sessions', 'credentials'].map(
      (name) => sql`select ${name}, t.id || t.user_id from ${sql.identifier(name)} t join users u on u.id = t.user_id where u.household_id = ${household}`,
    ),
    sql`select 'job_run_counts', t::text from job_run_counts t join job_runs r on r.id = t.job_run_id where r.household_id = ${household}`,
  ];
  const { rows } = await instanceDb().execute<{ name: string; held: string }>(
    sql`select name, string_agg(held, e'\n' order by held) as held from (${sql.join(parts, sql` union all `)}) every group by name order by name`,
  );
  return Object.fromEntries(rows.map(({ name, held }) => [name, held]));
}

export const first = () => householdDb(FIRST_HOUSEHOLD);
export const second = () => householdDb(SECOND_HOUSEHOLD);
