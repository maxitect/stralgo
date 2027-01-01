// SPEC §10.3: two households on one instance. Every route and every job, run for one, tells and changes nothing of the
// other. The one test that goes over all of them: a new route or job fails here until it is in its table
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { householdDb, instanceDb } from '../db/index.js';
import * as schema from '../db/schema/index.js';
import { loadSettings } from '../db/settings.js';
import { saveConnection } from '../db/stremio-connection.js';
import { databaseName, withDatabase } from '../db/test-databases.js';
import { useTestDb } from '../db/test-db.js';
import { dropOldKeys, everythingOf, first, second, seedEverything, seedShared, SHARED_TITLES } from '../db/test-households.js';
import { jobs } from '../jobs/registry.js';
import { sync } from '../jobs/sync.js';
import { libraryItemSchema } from '../sources/stremio.js';
import { rules } from './access.js';
import { authSecret, password, sessionCookie } from './test-session.js';

// A database of its own, whose old keys go as T144 will drop them everywhere
const shared = process.env.DATABASE_URL!;
process.env.DATABASE_URL = withDatabase(shared, databaseName(shared).replace(/_(\d+)$/, '_92$1'));

useTestDb();
beforeAll(dropOldKeys);

const token = 'a'.repeat(64);
const [WATCHED, , PLACED] = SHARED_TITLES;
const NAMES = ['alpha', 'omega'] as const;
type Seeded = Awaited<ReturnType<typeof seedEverything>>;

const directory = mkdtempSync(join(tmpdir(), 'stralgo-two-households-'));
afterAll(() => rmSync(directory, { recursive: true }));

const mute = () => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
};
const said = () => (['log', 'warn', 'error'] as const).flatMap((level) => vi.mocked(console[level]).mock.calls.flat()).join('\n');

/** `people`: how many viewers the first household has, and the second. */
async function seed(people: readonly [1 | 2, 1 | 2]) {
  await seedShared();
  const seeded: [Seeded, Seeded] = [await seedEverything(first(), NAMES[0], people[0]), await seedEverything(second(), NAMES[1], people[1])];
  // `config.json` is the first household's
  const config = { viewers: seeded[0].slugs.map((slug) => ({ slug, name: slug })), region: 'GB', language: 'en-GB' };
  const path = join(directory, 'config.json');
  writeFileSync(path, JSON.stringify(config));
  vi.stubEnv('CONFIG_PATH', path);
  return { seeded, app: createApp({ token, config: configSchema.parse(config), authSecret }) };
}

/** Titles that rows can hold, and the vectors that place them. */
async function seedCatalogue() {
  const shared = instanceDb();
  const ids = Array.from({ length: 60 }, (_, i) => `tt87${String(i).padStart(5, '0')}`);
  await shared.insert(schema.titles).values(ids.map((imdbId, i) => ({ imdbId, name: `Film ${i}`, type: i % 2 ? ('movie' as const) : ('series' as const), releaseDate: '2015-01-01' })));
  const all = [...ids, ...SHARED_TITLES];
  await shared.insert(schema.imdbRatings).values(all.map((imdbId) => ({ imdbId, averageRating: 8, voteCount: 50_000 })));
  const vectorAt = (angle: number) => Array.from({ length: schema.currentModel.dimension }, (_, i) => [Math.cos(angle), Math.sin(angle)][i] ?? 0);
  await shared
    .insert(schema.titleEmbeddings)
    .values(all.map((titleId, i) => ({ titleId, modelId: schema.currentModel.id, documentHash: titleId, embedding: vectorAt(i / 50) })));
}

beforeEach(() => {
  mute();
  vi.stubEnv('ADDON_TOKEN', token);
  // No service answers
  vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 404 })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Call = [route: string, path: string, body: unknown, status: number];

/**
 * A request for each route, by the admin of `me`, with the status it gets. Where a route takes an id, there is one with
 * the id of a row of `them`, which has to be as if there were none.
 */
function calls(me: Seeded, them: Seeded): Call[] {
  const slug = me.slugs[0]!;
  const at = Date.now();
  const several = me.slugs.length > 1;
  const title = WATCHED;
  const pages = Object.keys(rules).filter((route) => /^GET \/(?!api\/)/.test(route));
  return [
    ...pages.map((route): Call => {
      const path = route.slice(4).replace(':viewer', slug).replace(':subject', 'horror').replace(':id', title).replace('*', 'none');
      if (['/rate', '/tastes', '/verdicts', '/outside', '/rows'].includes(path)) return [route, path, undefined, 303];
      const missing = ['/assets/none', '/icons/none', '/setup', ...(several ? [] : ['/label', '/in-common'])].includes(path);
      return [route, path, undefined, missing ? 404 : 200];
    }),
    ...['/rate', '/tastes', '/verdicts', '/outside'].map((base): Call => [`GET ${base}/:viewer`, `${base}/${them.slugs[0]}`, undefined, 404]),
    ...[
      '/session', '/household', '/picked', '/tv', '/home-rows', '/rows', '/stats', '/curator-traces', '/status', '/status/alert', '/stremio', '/ai',
      '/settings', '/experiments', '/about', '/start', '/dossier', '/dismiss', '/notifications', '/notifications/unread', '/notifications/push',
      '/who', '/people', '/verdict-stats', '/accounts',
    ].map((path): Call => [`GET /api${path}`, `/api${path}`, undefined, 200]),
    ['GET /api/label', '/api/label', undefined, several ? 200 : 404],
    ['GET /api/in-common', '/api/in-common', undefined, several ? 200 : 404],
    ...(
      [
        ['GET /api/summary/:viewer', '/api/summary/:viewer'],
        ['GET /api/rows/:viewer', '/api/rows/:viewer'],
        ['GET /api/rate/:viewer/questions', '/api/rate/:viewer/questions?list=library'],
        ['GET /api/rate/:viewer/answers', '/api/rate/:viewer/answers'],
        ['GET /api/rate/:viewer/search', '/api/rate/:viewer/search?q=shared'],
        ['GET /api/rate/:viewer/describe', '/api/rate/:viewer/describe'],
        ['GET /api/rate/:viewer/title/:id', `/api/rate/:viewer/title/${title}`],
        ['GET /api/search/:viewer', '/api/search/:viewer?q=shared'],
        ['GET /api/search/:viewer/card', '/api/search/:viewer/card?subject=p881'],
        ['GET /api/tastes/:viewer/questions', '/api/tastes/:viewer/questions?list=people'],
        ['GET /api/tastes/:viewer/answers', '/api/tastes/:viewer/answers'],
        ['GET /api/tastes/:viewer/search', '/api/tastes/:viewer/search?q=shared'],
        ['GET /api/tastes/:viewer/offer', '/api/tastes/:viewer/offer'],
        ['GET /api/who/:viewer', '/api/who/:viewer'],
        ['GET /api/outside/:viewer', '/api/outside/:viewer'],
        ['GET /api/verdicts/:viewer/questions', '/api/verdicts/:viewer/questions'],
        ['GET /api/verdicts/:viewer/left', '/api/verdicts/:viewer/left'],
      ] as const
    ).flatMap(([route, path]): Call[] => [
      [route, path.replace(':viewer', slug), undefined, 200],
      [route, path.replace(':viewer', them.slugs[0]!), undefined, 404],
    ]),
    ['GET /api/rows/title/:id', `/api/rows/title/${PLACED}`, undefined, 200],
    ['GET /api/title/:id', `/api/title/${title}`, undefined, 200],
    ['GET /api/title/:id/categories', `/api/title/${title}/categories`, undefined, 200],
    ['GET /api/category/:subject', '/api/category/horror', undefined, 200],
    ['GET /api/category/:subject/search', '/api/category/horror/search?q=shared', undefined, 200],
    ['GET /api/search', '/api/search?q=shared', undefined, 200],
    ['GET /api/curator-traces/:id', `/api/curator-traces/${me.traceId}`, undefined, 200],
    ['GET /api/curator-traces/:id', `/api/curator-traces/${them.traceId}`, undefined, 404],
    ['GET /api/lookup/:viewer/:id', `/api/lookup/${slug}/${me.lookupId}`, undefined, 200],
    ['GET /api/lookup/:viewer/:id', `/api/lookup/${slug}/${them.lookupId}`, undefined, 404],
    ['GET /api/lookup/:viewer/additions/:id', `/api/lookup/${slug}/additions/${me.additionId}`, undefined, 200],
    ['GET /api/lookup/:viewer/additions/:id', `/api/lookup/${slug}/additions/${them.additionId}`, undefined, 404],

    ['POST /api/setup', '/api/setup', { code: 'x', username: 'another', password }, 404],
    ['POST /api/sign-in', '/api/sign-in', { username: them.admin, password: 'wrong password' }, 401],
    ['POST /api/invite', '/api/invite', { code: 'x', username: 'another', password }, 400],
    ['POST /api/let-admin', '/api/let-admin', { allow: true }, 400],
    ['POST /api/picked', '/api/picked', { title, on: true }, 204],
    ['POST /api/picked', '/api/picked', { title: SHARED_TITLES[1], on: false }, 204],
    ['POST /api/tv/open', '/api/tv/open', { tv: them.tvId, title }, 404],
    ['POST /api/tv/try', '/api/tv/try', { tv: them.tvId }, 404],
    ['POST /api/tv/saw', '/api/tv/saw', { tv: them.tvId, title: true }, 404],
    ['POST /api/tv/rename', '/api/tv/rename', { tv: them.tvId, name: 'Mine now' }, 404],
    ['POST /api/tv/rename', '/api/tv/rename', { tv: me.tvId, name: 'Mine' }, 204],
    // Answered as one that is gone already, and it is not
    ['POST /api/tv/remove', '/api/tv/remove', { tv: them.tvId }, 204],
    ['POST /api/tv/remove', '/api/tv/remove', { tv: me.tvId }, 204],
    ['POST /api/tv/pair', '/api/tv/pair', { address: '8.8.8.8', name: 'x' }, 400],
    ['POST /api/tv/pair/check', '/api/tv/pair/check', {}, 409],
    ['POST /api/home-rows', '/api/home-rows', { change: 'move', id: 'picked', by: 1 }, 200],
    ['POST /api/home-rows', '/api/home-rows', { change: 'installed' }, 200],
    ['POST /api/status/run', '/api/status/run', { job: 'sync' }, 204],
    ['POST /api/status/download', '/api/status/download', { password }, 404],
    ['POST /api/stremio/connect', '/api/stremio/connect', { password }, 409],
    ['POST /api/stremio/check', '/api/stremio/check', {}, 409],
    ['POST /api/stremio/confirm', '/api/stremio/confirm', {}, 409],
    ['POST /api/stremio/cancel', '/api/stremio/cancel', {}, 204],
    ['POST /api/stremio/disconnect', '/api/stremio/disconnect', { password }, 204],
    ['POST /api/ai', '/api/ai', { feature: 'dossier_refresh', on: true, provider: 'api', agreed: true }, 204],
    ['POST /api/settings', '/api/settings', { group: 'timezone', timezone: 'Europe/Paris' }, 204],
    ['POST /api/settings', '/api/settings', { group: 'viewers', viewers: [{ slug, name: 'Renamed' }] }, 204],
    ['POST /api/settings', '/api/settings', { group: 'viewers', viewers: [{ slug: them.slugs[0], name: 'Renamed' }] }, 400],
    ['POST /api/settings', '/api/settings', { group: 'times', times: { rebuild: '05:55' } }, 204],
    ['POST /api/settings/recheck', '/api/settings/recheck', {}, 204],
    ['POST /api/settings/stremio/start', '/api/settings/stremio/start', {}, 204],
    ['POST /api/settings/stremio/replace', '/api/settings/stremio/replace', { step: 'off' }, 204],
    ['POST /api/experiments/asking', '/api/experiments/asking', { learner: 'linear', asking: true }, 204],
    ['POST /api/experiments/stop', '/api/experiments/stop', { learner: 'linear' }, 204],
    ['POST /api/experiments/test', '/api/experiments/test', { learner: 'linear' }, 204],
    ['POST /api/experiments/check', '/api/experiments/check', { learner: 'tabpfn' }, 204],
    ['POST /api/start/put-away', '/api/start/put-away', { away: false }, 204],
    ['POST /api/start/apply', '/api/start/apply', {}, 204],
    ['POST /api/start/retry', '/api/start/retry', {}, 409],
    ['POST /api/dossier/draft', '/api/dossier/draft', { viewer: slug }, 204],
    ['POST /api/dossier', '/api/dossier', { viewer: slug, base: 1, body: 'Likes films.' }, 200],
    ['POST /api/dossier', '/api/dossier', { viewer: them.slugs[0], base: 1, body: 'Likes films.' }, 400],
    ['POST /api/dossier/refresh', '/api/dossier/refresh', { viewer: slug }, 204],
    ['POST /api/dismiss', '/api/dismiss', { title, us: true }, several ? 204 : 400],
    ['POST /api/dismiss', '/api/dismiss', { title, not: slug }, 204],
    ['POST /api/dismiss', '/api/dismiss', { title, not: them.slugs[0] }, 400],
    ['POST /api/label', '/api/label', { title, viewers: [slug] }, several ? 204 : 404],
    ['POST /api/category/:subject', '/api/category/horror', { title, belongs: null }, 200],
    ['POST /api/lookup/:viewer', `/api/lookup/${slug}`, { subject: 'title', query: 'a film' }, 202],
    ['POST /api/lookup/:viewer/additions', `/api/lookup/${slug}/additions`, { lookup: them.lookupId, position: 1, answer: 'liked', at }, 400],
    ['POST /api/lookup/:viewer/additions', `/api/lookup/${slug}/additions`, { lookup: me.lookupId, position: 1, answer: 'liked', at }, 202],
    ['POST /api/rate/:viewer', `/api/rate/${slug}`, { title, opinion: 'disliked', at, everyLevel: true }, 200],
    ['POST /api/rate/:viewer/describe', `/api/rate/${slug}/describe`, { q: 'a film' }, 503],
    ['POST /api/rate/:viewer/check', `/api/rate/${slug}/check`, { title }, 204],
    ['POST /api/rate/:viewer/not-watched', `/api/rate/${slug}/not-watched`, { title, viewers: 'nobody' }, 200],
    ['POST /api/rate/:viewer/not-watched/undo', `/api/rate/${slug}/not-watched/undo`, { title }, 204],
    ['POST /api/tastes/:viewer', `/api/tastes/${slug}`, { subject: 'c:horror', answer: 'less', at }, 200],
    ['POST /api/tastes/:viewer/offer', `/api/tastes/${slug}/offer`, { subject: 'c:war', page: 'tastes' }, 204],
    ['POST /api/tastes/:viewer/never', `/api/tastes/${slug}/never`, { subject: 'c:keyword-884', answer: 'less' }, 204],
    ['POST /api/tastes/:viewer/never/undo', `/api/tastes/${slug}/never/undo`, { subject: 'c:keyword-884' }, 204],
    ['POST /api/notifications/read', '/api/notifications/read', { ids: [`how:${title}`] }, 204],
    ['POST /api/notifications/clear', '/api/notifications/clear', { ids: [`how:${title}`] }, 204],
    ['POST /api/notifications/push', '/api/notifications/push', {}, 404],
    ['POST /api/notifications/push/off', '/api/notifications/push/off', {}, 204],
    ['POST /api/notifications/push/when', '/api/notifications/push/when', { when: 'right_after' }, 204],
    ['POST /api/who', '/api/who', { title: SHARED_TITLES[1], viewers: [slug] }, several ? 200 : 400],
    ['POST /api/who/undo', '/api/who/undo', { title: SHARED_TITLES[1] }, several ? 204 : 409],
    ['POST /api/outside/:viewer/file', `/api/outside/${slug}/file`, {}, 400],
    ['POST /api/outside/:viewer/letterboxd', `/api/outside/${slug}/letterboxd`, { name: 'somebody', ratings: true }, 204],
    ['POST /api/outside/:viewer/sources/:id/remove', `/api/outside/${slug}/sources/${them.sourceId}/remove`, {}, 404],
    ['POST /api/outside/:viewer/trakt/connect', `/api/outside/${slug}/trakt/connect`, {}, 404],
    ['POST /api/outside/:viewer/trakt/authorize', `/api/outside/${slug}/trakt/authorize`, {}, 404],
    ['POST /api/outside/trakt/return', '/api/outside/trakt/return', { state: 'x', code: 'x' }, 409],
    ['POST /api/outside/:viewer/trakt/check', `/api/outside/${slug}/trakt/check`, {}, 404],
    ['POST /api/outside/:viewer/trakt/cancel', `/api/outside/${slug}/trakt/cancel`, {}, 204],
    ['POST /api/outside/:viewer/trakt/disconnect', `/api/outside/${slug}/trakt/disconnect`, {}, 204],
    ['POST /api/outside/:viewer/sources/:id/remove', `/api/outside/${slug}/sources/${me.sourceId}/remove`, {}, 404],
    ['POST /api/verdicts/:viewer', `/api/verdicts/${slug}`, { card: `${them.runId}:${PLACED}`, verdict: 'yes', at }, 400],
    ['POST /api/verdicts/:viewer', `/api/verdicts/${slug}`, { card: `v${them.versionRunId}:${PLACED}`, verdict: 'yes', at }, 400],
    ['POST /api/verdicts/:viewer', `/api/verdicts/${slug}`, { card: `v${me.versionRunId}:${PLACED}`, verdict: 'no', at }, 200],
    ['POST /api/accounts', '/api/accounts', { username: them.admin, password, viewer: me.slugs[1] ?? '' }, 400],
    ['POST /api/accounts', '/api/accounts', { username: `${slug}_new`.replace('-', '_'), password, viewer: me.slugs[1] ?? '' }, several ? 204 : 400],
    ['POST /api/accounts/invite', '/api/accounts/invite', { viewer: them.slugs[0] }, 400],
    ['POST /api/accounts/password', '/api/accounts/password', { id: them.memberId, password: 'a stolen password' }, 400],
    ['POST /api/accounts/password', '/api/accounts/password', { id: me.memberId, password: 'a new password' }, 204],
    ['POST /api/accounts/remove', '/api/accounts/remove', { id: them.memberId }, 400],
    ['POST /api/accounts/remove', '/api/accounts/remove', { id: me.memberId }, 204],
    ['POST /api/accounts/viewer', '/api/accounts/viewer', { viewer: them.slugs[0] }, 400],
    ['POST /api/accounts/viewer', '/api/accounts/viewer', { viewer: '' }, 204],
    ['POST /api/sign-out-everywhere', '/api/sign-out-everywhere', {}, 200],
    ['POST /api/sign-out', '/api/sign-out', {}, 401],
  ];
}

describe.each([
  { people: [2, 1] as const, asked: 0 },
  { people: [2, 1] as const, asked: 1 },
  { people: [1, 2] as const, asked: 0 },
  { people: [1, 2] as const, asked: 1 },
])('with $people viewers, for household $asked', ({ people, asked }) => {
  const other = 1 - asked;
  const [mine, theirs] = [NAMES[asked]!, NAMES[other]!];

  it('every route tells and changes nothing of the other', { timeout: 60_000 }, async () => {
    // The limit on passwords counts over every test: a minute passes between two
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + (people[1] * 2 + asked) * 120_000 });
    for (const key of ['TMDB_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY']) vi.stubEnv(key, 'a-key');
    const { seeded, app } = await seed(people);
    const [me, them] = [seeded[asked]!, seeded[other]!];
    const table = calls(me, them);
    expect([...new Set(table.map(([route]) => route))].toSorted()).toEqual(Object.keys(rules).toSorted());

    const cookie = await sessionCookie(me.admin);
    const before = await everythingOf(other + 1);
    const wrong: unknown[] = [];
    let replies = '';
    for (const [route, path, body, status] of table) {
      const response = await app.request(path, {
        method: route.split(' ')[0],
        headers: { cookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
        body: route.startsWith('POST') ? JSON.stringify(body) : undefined,
      });
      const reply = `${[...response.headers].join()} ${await response.text()}`;
      if (response.status !== status) wrong.push([route, path, status, response.status, reply.slice(-200)]);
      if (reply.includes(theirs)) wrong.push([route, path, 'tells of the other']);
      replies += reply;
    }
    expect(wrong).toEqual([]);
    expect(await everythingOf(other + 1)).toEqual(before);
    // What it asked for it was told
    for (const own of ['dossier', 'source', 'brief', 'query', 'reason', 'result', 'TV']) expect(replies).toContain(`${mine} ${own}`);
  });

  it('every job reads and changes nothing of the other', { timeout: 60_000 }, async () => {
    const { seeded } = await seed(people);
    await seedCatalogue();
    for (const key of ['TMDB_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY']) vi.stubEnv(key, 'a-key');
    const me = seeded[asked]!;
    const db = householdDb(asked + 1);
    const before = await everythingOf(other + 1);
    const printed = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const [slug] = me.slugs;
    const args: Record<string, string[]> = {
      lookup: [String(seeded[other]!.lookupId)],
      add: [String(seeded[other]!.additionId)],
      bring: ['881'],
      'embed-added': [WATCHED],
      'learner-test': [String(seeded[other]!.testId)],
      'dossier-draft': [slug!],
      versions: ['chance'],
      'curator-brief': ['--date', '2026-01-08'],
    };
    // What reads from a terminal or from the host's script, compares two files of prompts, or is of the whole instance
    const byHand = ['curator-ingest', 'curator-check', 'curator-trace', 'dossier-refresh:take', 'categories:take', 'admin-password', 'curator-compare', 'backup', 'migrate'];
    const home = process.cwd();
    const outcomes: Record<string, string> = {};
    for (const name of Object.keys(jobs)) {
      if (byHand.includes(name)) continue;
      // What a command writes goes below the working directory
      if (name.endsWith(':export')) process.chdir(directory);
      outcomes[name] = await jobs[name]!(args[name] ?? [], db)
        .then(
          () => 'ran',
          (error: unknown) => String(error instanceof Error ? error.message : error),
        )
        .finally(() => process.chdir(home));
      // What is exported is read in again
      const [kind, way] = name.split(':');
      const written = /written to (\S+)$/.exec(String(vi.mocked(console.log).mock.calls.at(-1)))?.[1];
      if (way === 'export' && outcomes[name] === 'ran') args[`${kind}:import`] = [join(directory, written!)];
    }
    expect(await everythingOf(other + 1)).toEqual(before);
    expect(said() + printed.mock.calls.join('\n') + JSON.stringify(outcomes)).not.toContain(theirs);
    // Those that need no service got to their end
    const several = me.slugs.length > 1;
    for (const name of [...(several ? ['labels:export', 'labels:import'] : []), 'rebuild', 'curator-brief', 'opinions:export', 'opinions:import', 'verdicts:export', 'verdicts:import', 'versions', 'versions:report', 'dossier-draft', 'prune-lookups', 'push', 'curator-score']) {
      expect([name, outcomes[name]]).toEqual([name, 'ran']);
    }
    expect(printed.mock.calls.join('\n') + said()).toContain(slug);
    // A reading of the account with another title than before
    vi.stubEnv('AUTH_SECRET', authSecret);
    await saveConnection(db, `${mine} key`);
    await sync(db, async () =>
      [...SHARED_TITLES, 'tt8899999'].map((id) =>
        libraryItemSchema.parse({
          _id: id, name: id, type: 'movie', removed: false, temp: false, _ctime: null, _mtime: '2026-01-10T00:00:00Z',
          state: { lastWatched: '2026-01-10T00:00:00Z', timeWatched: 1, timeOffset: 1, overallTimeWatched: 1, timesWatched: 1, flaggedWatched: 1, duration: 1, video_id: id, watched: null },
        }),
      ),
    );
    expect(await db.$count(schema.libraryItems)).toBe(6);
    expect(await everythingOf(other + 1)).toEqual(before);
  });
});

it('runs the second household’s jobs in the instance’s language, and with its own viewers, clock and names', async () => {
  await seed([2, 1]);
  await first().execute(sql`update household_settings set language = 'de-DE', category_run_usd = 3`);
  await first().insert(schema.aiChoices).values({ feature: 'categories', enabled: true, provider: 'jev' });
  await first().insert(schema.jobTimes).values({ job: 'ratings', at: '03:33' });
  // What the second would say of it counts for nothing
  await second().execute(sql`update household_settings set language = 'fr-FR', timezone = 'Asia/Tokyo', region = 'IE'`);
  const settings = await loadSettings(second());
  expect(settings).toMatchObject({
    language: 'de-DE',
    categories: { enabled: true, runtime: 'jev', maxPerRunUsd: 3 },
    timezone: 'Asia/Tokyo',
    region: 'IE',
    viewers: [{ slug: 'omega-0', name: 'omega 0' }],
    rows: { shared: 'omega row', viewer: 'For {name}' },
    schedule: { ratings: '03:33', rebuild: '02:17' },
  });
  expect(await loadSettings(first())).toMatchObject({ language: 'de-DE', region: 'GB', timezone: 'Europe/London', rows: { shared: 'alpha row' } });
});

it('tells two viewers of one slug apart by the household of the session', async () => {
  const { seeded, app } = await seed([1, 1]);
  await second().execute(sql`update viewers set slug = ${seeded[0].slugs[0]}`);
  const read = async (admin: string) => {
    const response = await app.request(`/api/outside/${seeded[0].slugs[0]}`, { headers: { cookie: await sessionCookie(admin) } });
    return response.text();
  };
  expect(await read(seeded[0].admin)).toContain('alpha source');
  expect(await read(seeded[1].admin)).toContain('omega source');
});

it('serves the first household at the token, and counts nothing for another', async () => {
  const { app } = await seed([1, 2]);
  const before = await everythingOf(2);
  const manifest = await (await app.request(`/${token}/manifest.json`)).text();
  expect(manifest).toContain('alpha-0');
  expect(manifest).not.toContain('omega');
  const row = await (await app.request(`/${token}/catalog/movie/for-us-movie.json`)).text();
  expect(row).not.toContain('omega');
  await app.request(`/${token}/player/movie/${WATCHED}/action=stop&currentTime=95&duration=100.json`);
  await vi.waitFor(async () => expect(await first().$count(schema.playerEventCounts)).toBe(2));
  expect(await everythingOf(2)).toEqual(before);
});
