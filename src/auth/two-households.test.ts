// SPEC §10.3: two households on one instance. Every route and every job, run for one, tells and changes nothing of the
// other. The one test that goes over all of them: a new route or job fails here until it is in its table
import { isUtf8 } from 'node:buffer';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { householdDb, type HouseholdDb, instanceDb } from '../db/index.js';
import { requestJob, SYNC_FINISHED } from '../db/job-requests.js';
import { createAddition, createLookup } from '../db/lookups.js';
import { writeOpinion } from '../db/opinions.js';
import { addPick } from '../db/picks.js';
import { writeConceptTaste } from '../db/tastes.js';
import { addFeed } from '../db/outside.js';
import * as schema from '../db/schema/index.js';
import { loadSettings, saveLearnerChoice } from '../db/settings.js';
import { saveConnection } from '../db/stremio-connection.js';
import { useTestDb } from '../db/test-db.js';
import { everythingOf, first, REGIONS, second, seedEverything, seedShared, SHARED_TITLES } from '../db/test-households.js';
import { curatorIngest } from '../jobs/curator-ingest.js';
import { dossierRefresh } from '../jobs/dossier-refresh.js';
import { push } from '../jobs/push.js';
import { rebuild } from '../jobs/rebuild.js';
import { jobs } from '../jobs/registry.js';
import { sync } from '../jobs/sync.js';
import { libraryItemSchema } from '../sources/stremio.js';
import { externalIdsSchema, moviePageSchema, movieSchema, seriesPageSchema, seriesSchema } from '../sources/tmdb.js';
import { unzip } from '../test-zip.js';
import { rules } from './access.js';
import { authSecret, password, sessionCookie } from './test-session.js';

useTestDb();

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

const recorded = (name: string): unknown => JSON.parse(readFileSync(`fixtures/${name}.json`, 'utf8'));
const FILM = movieSchema.parse(recorded('tmdb/movie-116149'));

/** Services that answer: an account at Stremio for each key, TMDB with one film, and a feed of Letterboxd. */
function services() {
  const accounts = new Map<string, Map<string, { _id: string }>>();
  const wrote: string[] = [];
  const page = (results: unknown[]) => Response.json({ page: 1, total_pages: 1, total_results: results.length, results });
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: { body?: string }) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = url.pathname.split('/').at(-1)!;
    if (method.startsWith('datastore')) {
      const body = JSON.parse(init!.body!) as { authKey: string; all?: boolean; ids?: string[]; changes?: { _id: string }[] };
      const items = accounts.get(body.authKey);
      if (!items) return Response.json({ error: { message: 'Session does not exist' } });
      if (method === 'datastoreGet') return Response.json({ result: [...items.values()].filter(({ _id }) => body.all || body.ids!.includes(_id)) });
      for (const item of body.changes!) {
        items.set(item._id, item);
        wrote.push(body.authKey);
      }
      return Response.json({ result: { success: true } });
    }
    if (url.hostname === 'letterboxd.com') return new Response(readFileSync('fixtures/letterboxd/feed.xml'));
    if (method === 'external_ids') return Response.json({ id: FILM.id, imdb_id: FILM.external_ids.imdb_id });
    if (url.pathname.endsWith('/search/movie')) return Response.json(recorded('tmdb/search-movie'));
    if (url.pathname.includes('/search/')) return page([]);
    if (/\/movie\/\d+$/.test(url.pathname)) return Response.json(recorded('tmdb/movie-116149'));
    return new Response('no', { status: 404 });
  });
  return { accounts, wrote };
}

/** TMDB and the vectors for the curator's made-up picks, each with an id of its own. */
function curatorClients(picks: string) {
  const names = [...picks.matchAll(/"title": "([^"]+)"/g)].map(([, name]) => name!);
  const page = (results: object[]) => ({ page: 1, total_pages: 1, total_results: results.length, results });
  const series = seriesSchema.parse(recorded('tmdb/tv-68595'));
  const idOf = (name: string) => 7000 + names.indexOf(name);
  const clients: Parameters<typeof curatorIngest>[2] = {
    tmdb: {
      searchMovies: async (title) => moviePageSchema.parse(page([{ id: idOf(title), title, release_date: '2025-03-01', popularity: 1 }])),
      searchSeries: async (name) => seriesPageSchema.parse(page([{ id: idOf(name), name, first_air_date: '2025-03-01', popularity: 1 }])),
      fetchExternalIds: async (_, id) => externalIdsSchema.parse({ id, imdb_id: `tt990${id}` }),
      fetchMovie: async (id) => ({ ...FILM, id, title: names[id - 7000]! }),
      fetchSeries: async (id) => ({ ...series, id, name: names[id - 7000]! }),
      fetchSeasonList: async () => ({ seasons: [] }),
      fetchSeasons: async () => [],
      fetchSeriesMeta: async () => ({ videos: [] }),
    },
    embed: async (documents) => ({
      vectors: documents.map(() => Array.from({ length: schema.currentModel.dimension }, (_, i) => (i ? 0 : 1))),
      tokens: documents.length,
    }),
  };
  return clients;
}

/** A film watched to its end, as Stremio tells of it. */
const watchedFilm = (id: string, at: string) => ({
  _id: id, name: id, type: 'movie', removed: false, temp: false, _ctime: at, _mtime: at,
  state: { lastWatched: at, timeWatched: 950, timeOffset: 950, overallTimeWatched: 950, timesWatched: 1, flaggedWatched: 1, duration: 1000, video_id: id, watched: null },
});

/** How many rows the household has in each of the tables. */
const rowsIn = async (db: HouseholdDb, tables: Parameters<HouseholdDb['$count']>[0][]) => Promise.all(tables.map((table) => db.$count(table)));

beforeEach(() => {
  vi.stubEnv('SEVERAL_HOUSEHOLDS', 'true');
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

/** Whether a text names the region of the household `at`, by its code or in words. A nonce may hold any two letters. */
const tellsRegion = (text: string, at: number) => new RegExp(`\\b${REGIONS[at]!}\\b|${new Intl.DisplayNames(['en'], { type: 'region' }).of(REGIONS[at]!)}`).test(text.replaceAll(NONCE, ''));
const NONCE = /nonce(-|=")[\w+/=]+/g;

type Call = [route: string, path: string, body: unknown, status: number];

/**
 * A request for each route, by the admin of `me`, with the status it gets. Where a route takes an id, there is one with
 * the id of a row of `them`, which has to be as if there were none.
 */
function calls(me: Seeded, them: Seeded): Call[] {
  const slug = me.slugs[0]!;
  const at = Date.now();
  const several = me.slugs.length > 1;
  const isFirst = me.tvId !== undefined;
  const title = WATCHED;
  const pages = Object.keys(rules).filter((route) => /^GET \/(?!api\/)/.test(route));
  return [
    ...pages.map((route): Call => {
      const path = route.slice(4).replace(':viewer', slug).replace(':subject', 'horror').replace(':id', title).replace('*', 'none');
      if (['/rate', '/tastes', '/verdicts', '/outside', '/rows'].includes(path)) return [route, path, undefined, 303];
      // There is no system admin, so neither their pages nor invitations, and the first household has no page on what is kept
      const missing = [...(isFirst ? ['/welcome'] : []), '/join', '/assets/none', '/icons/none', '/setup', ...(several ? [] : ['/label', '/in-common'])].includes(path) || /^\/system(\/|$)/.test(path);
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
    ['POST /api/join', '/api/join', { code: 'x', username: 'another', password }, 404],
    ['GET /api/welcome', '/api/welcome', undefined, isFirst ? 404 : 200],
    ['POST /api/welcome', '/api/welcome', {}, isFirst ? 404 : 204],
    ['POST /api/start/addon', '/api/start/addon', { again: false }, 200],
    ['POST /api/start/addon', '/api/start/addon', { again: true }, 200],
    ['POST /api/leave/export', '/api/leave/export', { password }, isFirst ? 404 : 200],
    // By the name of the other
    ['POST /api/leave', '/api/leave', { name: isFirst ? 'Second household' : 'First household', password }, isFirst ? 404 : 409],
    ['POST /api/let-admin', '/api/let-admin', { allow: true }, 400],
    ['POST /api/picked', '/api/picked', { title, on: true }, 204],
    ['POST /api/picked', '/api/picked', { title: SHARED_TITLES[1], on: false }, 204],
    // The TVs are the first household's alone, and every other is refused whatever it names
    ...(
      [
        ['open', { tv: 99, title }, 404],
        ['try', { tv: 99 }, 404],
        ['saw', { tv: 99, title: true }, 404],
        ['rename', { tv: 99, name: 'Mine now' }, 404],
        ['rename', { tv: me.tvId ?? them.tvId, name: 'Mine' }, 204],
        ['remove', { tv: me.tvId ?? them.tvId }, 204],
        ['pair', { address: '8.8.8.8', name: 'x' }, 400],
        ['pair/check', {}, 409],
      ] as const
    ).map(([what, body, status]): Call => [`POST /api/tv/${what}`, `/api/tv/${what}`, body, isFirst ? status : 403]),
    ['POST /api/home-rows', '/api/home-rows', { change: 'move', id: 'picked', by: 1 }, 200],
    ['POST /api/home-rows', '/api/home-rows', { change: 'installed' }, 200],
    ['POST /api/status/run', '/api/status/run', { job: 'sync' }, 204],
    ['POST /api/status/download', '/api/status/download', { password }, 404],
    ['POST /api/stremio/connect', '/api/stremio/connect', { password }, 409],
    ['POST /api/stremio/check', '/api/stremio/check', {}, 409],
    ['POST /api/stremio/confirm', '/api/stremio/confirm', {}, 409],
    ['POST /api/stremio/cancel', '/api/stremio/cancel', {}, 204],
    ['POST /api/start/apply', '/api/start/apply', {}, 204],
    ['POST /api/stremio/disconnect', '/api/stremio/disconnect', { password }, 204],
    ['POST /api/ai', '/api/ai', { feature: 'dossier_refresh', on: true, provider: 'api', agreed: true }, 204],
    // What holds for the whole instance is the first household's to change
    ['POST /api/ai', '/api/ai', { feature: 'categories', on: true, provider: 'api', agreed: true }, isFirst ? 204 : 409],
    ['POST /api/ai', '/api/ai', { feature: 'curator', on: true, provider: 'host' }, 409],
    ['POST /api/settings', '/api/settings', { group: 'place', language: 'fr-FR' }, isFirst ? 204 : 400],
    ['POST /api/settings', '/api/settings', { group: 'limits', limits: { maxPerRunUsd: 4 } }, isFirst ? 204 : 400],
    ['POST /api/settings', '/api/settings', { group: 'times', times: { ratings: '04:44' } }, isFirst ? 204 : 400],
    // Its region is the household's own
    ['POST /api/settings', '/api/settings', { group: 'place', region: 'FR' }, 204],
    ['POST /api/settings', '/api/settings', { group: 'place', releaseRegions: ['GB', 'FR'] }, 204],
    ['POST /api/settings', '/api/settings', { group: 'timezone', timezone: 'Europe/Paris' }, 204],
    ['POST /api/settings', '/api/settings', { group: 'viewers', viewers: [{ slug, name: 'Renamed' }] }, 204],
    ['POST /api/settings', '/api/settings', { group: 'viewers', viewers: [{ slug: them.slugs[0], name: 'Renamed' }] }, 400],
    ['POST /api/settings', '/api/settings', { group: 'times', times: { rebuild: '05:55' } }, 204],
    ['POST /api/settings/stremio/start', '/api/settings/stremio/start', {}, 204],
    ['POST /api/settings/stremio/replace', '/api/settings/stremio/replace', { step: 'off' }, 204],
    ['POST /api/experiments/asking', '/api/experiments/asking', { learner: 'linear', asking: true }, 204],
    ['POST /api/experiments/stop', '/api/experiments/stop', { learner: 'linear' }, 204],
    ['POST /api/experiments/test', '/api/experiments/test', { learner: 'linear' }, 204],
    ['POST /api/experiments/check', '/api/experiments/check', { learner: 'tabpfn' }, isFirst ? 204 : 403],
    // Nobody is there to share with, and none of the system admin's routes is for a household
    ['GET /api/sharing', '/api/sharing', undefined, 404],
    ['POST /api/sharing', '/api/sharing', { on: false }, 404],
    ...Object.keys(rules).flatMap((route): Call[] => (/ \/api\/system(\/|$)/.test(route) ? [[route, route.split(' ')[1]!, {}, 404]] : [])),
    ['POST /api/start/put-away', '/api/start/put-away', { away: false }, 204],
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
    ['POST /api/viewers', '/api/viewers', { change: 'remove', slug: them.slugs[0] }, 409],
    ['POST /api/viewers', '/api/viewers', { change: 'add', name: 'Somebody' }, isFirst ? 409 : 204],
    ['POST /api/sign-out-everywhere', '/api/sign-out-everywhere', {}, 200],
    ['POST /api/sign-out', '/api/sign-out', {}, 401],
  ];
}

/** What a reply says: of a ZIP, the names and texts of its files. Any other has to be text, or a search would miss what it holds. */
function textOf(route: string, type: string | null, body: Buffer) {
  if (type === 'application/zip') return [...unzip(body)].flat().join('\n');
  expect(isUtf8(body), `${route} replies with text`).toBe(true);
  return body.toString();
}

async function ask(app: ReturnType<typeof createApp>, cookie: string, [route, path, body]: Call) {
  const response = await app.request(path, {
    method: route.split(' ')[0],
    headers: { cookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
    body: route.startsWith('POST') ? JSON.stringify(body) : undefined,
  });
  const text = textOf(route, response.headers.get('content-type'), Buffer.from(await response.arrayBuffer()));
  return { status: response.status, reply: `${[...response.headers].join()} ${text}` };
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
    for (const call of table) {
      const [route, path, , status] = call;
      const { status: got, reply } = await ask(app, cookie, call);
      if (got !== status) wrong.push([route, path, status, got, reply.slice(-200)]);
      if (reply.includes(theirs)) wrong.push([route, path, 'tells of the other']);
      if (tellsRegion(reply, other)) wrong.push([route, path, 'names the region of the other']);
      // The export holds all there is, so it would prove nothing of the other routes
      if (route !== 'POST /api/leave/export') replies += reply;
    }
    expect(wrong).toEqual([]);
    expect(await everythingOf(other + 1)).toEqual(before);
    // What it asked for it was told
    expect(tellsRegion(replies, asked)).toBe(true);
    for (const own of ['dossier', 'source', 'brief', 'query', 'reason', 'result', ...(asked ? [] : ['TV'])]) expect(replies).toContain(`${mine} ${own}`);
  });

  it('a member gets nothing of the other, and what it has is answered as what nobody has', { timeout: 60_000 }, async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + (4 + people[1] * 2 + asked) * 120_000 });
    const { seeded, app } = await seed(people);
    const [me, them] = [seeded[asked]!, seeded[other]!];
    // The same requests with the ids of no household
    const nobody: Seeded = { ...them, slugs: ['nobody-0'], memberId: 'nobody', admin: 'nobody', sourceId: 99_001, lookupId: 99_002, additionId: 99_003, traceId: 99_004, runId: 99_005, versionRunId: 99_006, tvId: me.tvId === undefined ? 99_007 : undefined };
    const [table, made] = [calls(me, them), calls(me, nobody)];
    const before = await everythingOf(other + 1);
    const wrong: unknown[] = [];
    let compared = 0;
    const plain = (reply: string, [, path]: Call) => reply.replaceAll(path, '').replaceAll(NONCE, '');
    for (const who of [`${mine}_member`, me.admin]) {
      const cookie = await sessionCookie(who);
      for (const [at, call] of table.entries()) {
        const [route, path, body] = call;
        const same = JSON.stringify([path, body]) === JSON.stringify([made[at]![1], made[at]![2]]);
        // The admin's other requests are in the test above. That a user name is taken cannot be hidden (SPEC §8.3)
        if ((who === me.admin && same) || route === 'POST /api/accounts' || / \/api\/sign-/.test(route)) continue;
        const { status, reply } = await ask(app, cookie, call);
        if (reply.includes(theirs)) wrong.push([who, route, path, 'tells of the other']);
        if (tellsRegion(reply, other)) wrong.push([who, route, path, 'names the region of the other']);
        if (same) continue;
        const another = await ask(app, cookie, made[at]!);
        compared += 1;
        if (status !== another.status || plain(reply, call) !== plain(another.reply, made[at]!)) wrong.push([who, route, path, status, another.status, reply.slice(-200), another.reply.slice(-200)]);
      }
    }
    expect(wrong).toEqual([]);
    expect(compared).toBeGreaterThan(60);
    expect(await everythingOf(other + 1)).toEqual(before);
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
      'comparison-ended': ['linear'],
      'learner-for-all': ['test linear'],
      'curator-brief': ['--date', '2026-01-08'],
    };
    // What reads from a terminal or from the host's script, compares two files of prompts, or is of the whole instance
    const byHand = ['curator-ingest', 'curator-check', 'curator-trace', 'dossier-refresh:take', 'categories:take', 'admin-password', 'curator-compare', 'backup', 'migrate', 'household', 'system-admin'];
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
    const told = said() + printed.mock.calls.join('\n') + JSON.stringify(outcomes);
    expect(told).not.toContain(theirs);
    expect(tellsRegion(told, other)).toBe(false);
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

  // The test above runs with a network that answers nothing, where most jobs end before they write
  it('the jobs whose services answer write for their own household alone, and do write', { timeout: 60_000 }, async () => {
    const { seeded } = await seed(people);
    await seedCatalogue();
    for (const key of ['TMDB_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY']) vi.stubEnv(key, 'a-key');
    vi.stubEnv('AUTH_SECRET', authSecret);
    const me = seeded[asked]!;
    const [db, otherDb] = [householdDb(asked + 1), householdDb(other + 1)];
    const [slug] = me.slugs;
    const now = new Date().toISOString();
    const { accounts, wrote } = services();
    // Both are connected, and work of both waits
    for (const [on, name] of [[db, mine], [otherDb, theirs]] as const) {
      await saveConnection(on, `${name} key`);
      accounts.set(`${name} key`, new Map(SHARED_TITLES.slice(0, 3).map((id) => [id, watchedFilm(id, now)])));
      await saveLearnerChoice(on, 'linear', true);
    }
    await requestJob(otherDb, SYNC_FINISHED, 'tt8900001');
    const before = await everythingOf(other + 1);

    const idle: string[] = [];
    /** Runs the job, and notes which of the tables it wrote nothing in. */
    const run = async (name: string, tables: Parameters<typeof rowsIn>[1], job: () => Promise<unknown>) => {
      const counts = await rowsIn(db, tables);
      await job();
      (await rowsIn(db, tables)).forEach((count, i) => count > counts[i]! || idle.push(`${name}: table ${i}`));
      expect([name, await everythingOf(other + 1)]).toEqual([name, before]);
    };

    await requestJob(db, SYNC_FINISHED, PLACED);
    await run('sync-finished', [schema.librarySnapshots], () => jobs[SYNC_FINISHED]!([], db));
    expect(await db.$count(schema.jobRequests, eq(schema.jobRequests.jobName, SYNC_FINISHED))).toBe(0);

    for (const titleId of ['tt8700001', 'tt8700003', 'tt8700005']) {
      await writeOpinion(db, { titleId, viewerId: me.viewerId, opinion: 'liked', updatedAt: new Date() });
    }
    await run('mark-watched', [schema.stremioMarks], () => jobs['mark-watched']!(['--earlier'], db));
    expect(new Set(wrote)).toEqual(new Set([`${mine} key`]));

    const searched = (await createLookup(db, { userId: me.userId, viewerId: me.viewerId, subject: 'title', query: 'a film' })) as number;
    await run('lookup', [schema.lookupResults], () => jobs.lookup!([String(searched)], db));
    const added = (await createAddition(db, me.userId, me.viewerId, { lookupId: searched, position: 1, answeredAt: new Date(), answer: 'liked' })) as number;
    await run('add', [schema.titleOpinions], () => jobs.add!([String(added)], db));

    await addFeed(db, { viewerId: me.viewerId, name: 'somebody' });
    await run('outside', [schema.outsideItems, schema.outsidePlays], () => jobs.outside!([], db));

    const picks = readFileSync('fixtures/curator/output-valid.json', 'utf8').replaceAll(/"(alex|sam)"/g, `"${slug}"`).replaceAll('"us"', me.slugs.length > 1 ? '"us"' : `"${slug}"`);
    await run('curator-ingest', [schema.curatorRuns, schema.curatorPicks, schema.curatorPickSources], () => curatorIngest(db, picks, curatorClients(picks)));

    const agent = async () =>
      JSON.stringify({ basis: 'A handful of answers.', works: [{ point: 'Slow stories', titles: ['t1', 't2'] }], fails: [], exceptions: [], guesses: [], change: 'Written anew.' });
    await run('dossier-refresh', [schema.tasteDossiers, schema.dossierRefreshes], () => dossierRefresh(db, slug, { agent }));

    await run('experiments', [schema.versionRuns], () => jobs.experiments!([], db));
    await run('rebuild', [schema.recommendationRuns, schema.recommendationItems], () => jobs.rebuild!([], db));
    await run('push', [schema.jobRuns], () => push(db, 'UTC', { publicKey: 'public', privateKey: 'private' }));
    expect(idle).toEqual([]);
    expect(said()).not.toContain(theirs);
    expect(tellsRegion(said(), other)).toBe(false);
  });
});

it('a watch, an answer, a never, a title in the own row and a rebuild of one leave the other’s rows where they were', async () => {
  const { seeded } = await seed([2, 1]);
  await seedCatalogue();
  vi.stubEnv('AUTH_SECRET', authSecret);
  const now = new Date('2099-01-10T09:00:00Z');
  const placed = async (db: HouseholdDb) => {
    await rebuild(db, { now });
    const { rows } = await db.execute<{ places: string; count: number }>(sql`
      select string_agg(concat_ws(' ', row_id, rank, title_id, reason), e'\n' order by row_id, rank) as places, count(*)::int as count
      from recommendation_items where run_id = (select max(id) from recommendation_runs)`);
    return rows[0]!;
  };
  for (const [db, { viewerId }] of [[first(), seeded[0]], [second(), seeded[1]]] as const) {
    for (const titleId of ['tt8700001', 'tt8700002']) await writeOpinion(db, { titleId, viewerId, opinion: 'loved', updatedAt: new Date(now.getTime() - 86_400_000) });
  }
  for (const [db, other, { viewerId, userId }] of [[second(), first(), seeded[1]], [first(), second(), seeded[0]]] as const) {
    const before = await placed(other);
    expect(before.count).toBeGreaterThan(10);
    const own = await placed(db);
    const tables = await everythingOf(other.household);

    await saveConnection(db, 'a key');
    await sync(db, async () => [...SHARED_TITLES, 'tt8700005', 'tt8700007'].map((id) => libraryItemSchema.parse(watchedFilm(id, '2099-01-09T20:00:00Z'))));
    for (const titleId of ['tt8700011', 'tt8700012', 'tt8700013']) await writeOpinion(db, { titleId, viewerId, opinion: 'disliked', updatedAt: now });
    await writeConceptTaste(db, { viewerId, concept: 'comedy', answer: 'never', answeredAt: now });
    await addPick(db, 'tt8700021', userId);
    expect((await placed(db)).places).not.toBe(own.places);

    expect(await everythingOf(other.household)).toEqual(tables);
    expect(await placed(other)).toEqual(before);
  }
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
  expect(await loadSettings(first())).toMatchObject({ language: 'de-DE', region: 'DK', timezone: 'Europe/London', rows: { shared: 'alpha row' } });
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
