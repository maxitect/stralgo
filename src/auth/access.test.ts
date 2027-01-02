import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { dismissPageSchema } from '../api/schema/dismiss.js';
import { dossierPageSchema } from '../api/schema/dossier.js';
import { configSchema } from '../config.js';
import { addDossierVersion } from '../db/dossiers.js';
import { activeViewers } from '../db/labels.js';
import { writeOpinion } from '../db/opinions.js';
import { librarySnapshots, recommendationItems, recommendationRuns, titleOpinions, titles, users } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { rules, safeNext } from './access.js';
import { authSecret, createAccount, sessionCookie } from './test-session.js';

const db = useTestDb();

const token = 'a'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const title = 'tt9900001';

async function household(configured: (typeof alex)[]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB' });
  await ensureViewers(db, config);
  const ids = new Map((await activeViewers(db)).map(({ slug, id }) => [slug, id]));
  return { app: createApp({ token, config, authSecret }), ids };
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await db.insert(titles).values({ imdbId: title, name: 'First Film', type: 'movie' });
  await db.insert(librarySnapshots).values({
    titleId: title,
    name: title,
    stremioType: 'movie',
    removed: false,
    temp: false,
    mtime: new Date(Date.UTC(2026, 0, 1)),
    timeWatched: 0,
    timeOffset: 0,
    duration: 0,
    overallTimeWatched: 0,
    timesWatched: 0,
    flaggedWatched: 0,
  });
});

type Who = 'nobody' | 'alex' | 'sam' | 'admin';
const people = ['nobody', 'alex', 'sam', 'admin'] as const;
// Anonymous, the viewer the path names, another viewer, the admin
type Expected = readonly [string, string, string, string];
type Case = { route: string; path: string; body?: Record<string, string> | { json: unknown }; expected: Expected };

const signIn = (next: string) => `303 /sign-in?${new URLSearchParams({ next })}`;
const all = (status: string): Expected => [status, status, status, status];
const signedIn = (next: string, status: string): Expected => [signIn(next), status, status, status];
const household_ = (next: string, status: string): Expected => [signIn(next), '403', '403', status];
/** A viewer's page or data, where the admin may or may not stand in for them. */
const theirs = (anonymous: string, admin: string, ok = '200'): Expected => [anonymous, ok, '403', admin === '200' ? ok : admin];

const at = Date.now();

/** An answer of the Rate or Tastes page, which the admin's may not be where alex has given their own. */
const written = (admin: string): Expected => ['401', '200', '403', admin];

/**
 * What alex's pages answer: `admin` is what the admin gets, `200` or `403`. `over` is what the admin's answer gets
 * after alex has given their own.
 */
const viewerCases = (admin: string, over = admin): Case[] => {
  const page = (route: string, path: string): Case => ({ route, path, expected: theirs(signIn(path), admin) });
  const data = (route: string, path: string): Case => ({ route, path, expected: theirs('401', admin) });
  return [
    page('GET /rate/:viewer', '/rate/alex'),
    page('GET /tastes/:viewer', '/tastes/alex'),
    page('GET /verdicts/:viewer', '/verdicts/alex'),
    data('GET /api/verdicts/:viewer/questions', '/api/verdicts/alex/questions'),
    data('GET /api/verdicts/:viewer/left', '/api/verdicts/alex/left'),
    // No run holds the card: a 400 is the route's own answer, so the caller got that far
    {
      route: 'POST /api/verdicts/:viewer',
      path: '/api/verdicts/alex',
      body: { json: { card: `1:${title}`, verdict: 'yes', at } },
      expected: theirs('401', admin, '400'),
    },
    data('GET /api/summary/:viewer', '/api/summary/alex'),
    data('GET /api/search/:viewer', '/api/search/alex?q=a'),
    // A card nothing has: the route's own answer, so the caller got that far
    { ...data('GET /api/search/:viewer/card', '/api/search/alex/card?subject=p999999999'), expected: theirs('401', admin, '404') },
    data('GET /api/rate/:viewer/questions', '/api/rate/alex/questions?list=discover'),
    data('GET /api/rate/:viewer/answers', '/api/rate/alex/answers'),
    data('GET /api/rate/:viewer/search', '/api/rate/alex/search?q=a'),
    data('GET /api/rate/:viewer/describe', '/api/rate/alex/describe'),
    // No key here: the route's own answer, so the caller got that far
    { ...data('POST /api/rate/:viewer/describe', '/api/rate/alex/describe'), body: { json: {} }, expected: theirs('401', admin, '404') },
    { ...data('GET /api/rate/:viewer/title/:id', '/api/rate/alex/title/tt0'), expected: theirs('401', admin, '404') },
    // Empty forms and ids nothing has: these are the routes' own answers, so the caller got that far
    ...(
      [
        ['POST /api/lookup/:viewer', '/api/lookup/alex', '400'],
        ['POST /api/lookup/:viewer/additions', '/api/lookup/alex/additions', '400'],
      ] as const
    ).map(([route, path, ok]): Case => ({ route, path, body: { json: {} }, expected: theirs('401', admin, ok) })),
    { ...data('GET /api/lookup/:viewer/:id', '/api/lookup/alex/1'), expected: theirs('401', admin, '404') },
    { ...data('GET /api/lookup/:viewer/additions/:id', '/api/lookup/alex/additions/1'), expected: theirs('401', admin, '404') },
    { ...data('POST /api/rate/:viewer', '/api/rate/alex'), body: { json: { title, opinion: 'liked', at } }, expected: written(over) },
    data('GET /api/tastes/:viewer/questions', '/api/tastes/alex/questions?list=concepts'),
    data('GET /api/tastes/:viewer/answers', '/api/tastes/alex/answers'),
    data('GET /api/tastes/:viewer/search', '/api/tastes/alex/search?q=a'),
    { ...data('POST /api/tastes/:viewer', '/api/tastes/alex'), body: { json: { subject: 'c:drama', answer: 'love', at } }, expected: written(over) },
    data('GET /api/tastes/:viewer/offer', '/api/tastes/alex/offer'),
    // Empty forms: these are the routes' own answers, so the caller got that far
    ...(['tastes/:viewer/offer', 'tastes/:viewer/never', 'tastes/:viewer/never/undo', 'rate/:viewer/check'] as const).map((path): Case => ({
      ...data(`POST /api/${path}`, `/api/${path.replace(':viewer', 'alex')}`),
      body: { json: {} },
      expected: theirs('401', admin, '400'),
    })),
    data('GET /api/who/:viewer', '/api/who/alex'),
    page('GET /outside/:viewer', '/outside/alex'),
    data('GET /api/outside/:viewer', '/api/outside/alex'),
    // No file and no source of that id: these are the routes' own answers, so the caller got that far
    { route: 'POST /api/outside/:viewer/letterboxd', path: '/api/outside/alex/letterboxd', body: { json: {} }, expected: theirs('401', admin, '400') },
    { route: 'POST /api/outside/:viewer/file', path: '/api/outside/alex/file', body: { json: {} }, expected: theirs('401', admin, '400') },
    { route: 'POST /api/outside/:viewer/sources/:id/remove', path: '/api/outside/alex/sources/999/remove', body: { json: {} }, expected: theirs('401', admin, '404') },
    // With no client id there is nothing to connect, and nothing is connected: the routes' own answers
    ...(['connect', 'authorize', 'check', 'disconnect', 'cancel'] as const).map((name): Case => ({
      route: `POST /api/outside/:viewer/trakt/${name}`,
      path: `/api/outside/alex/trakt/${name}`,
      body: { json: {} },
      expected: theirs('401', admin, name === 'cancel' ? '204' : '404'),
    })),
    data('GET /api/rows/:viewer', '/api/rows/alex'),
    // An empty form and nothing to undo: these are the routes' own answers, so the caller got that far
    ...(['', '/undo'] as const).map((path): Case => ({
      route: `POST /api/rate/:viewer/not-watched${path}`,
      path: `/api/rate/alex/not-watched${path}`,
      body: { json: {} },
      expected: ['401', '400', '403', admin === '200' ? '400' : admin],
    })),
  ];
};

/** A write of the API that only the admin may send, answered with `status` for an empty form. */
const accounts = (path: string, status: string): Case => ({
  route: `POST /api/accounts${path}`,
  path: `/api/accounts${path}`,
  body: { json: path === '/viewer' ? { viewer: '' } : {} },
  expected: ['401', '403', '403', status],
});

/** `editor`: what saving alex's dossier and "Not for Alex" answer the admin. */
const cases = (editor: string, adminOwnPages = '200'): Case[] => [
  ...['rate', 'tastes', 'verdicts', 'outside'].map((base): Case => ({
    route: `GET /${base}`,
    path: `/${base}`,
    // Each viewer is sent to their own page; the admin picks, unless they are a viewer too
    expected: [signIn(`/${base}`), `303 /${base}/alex`, `303 /${base}/sam`, adminOwnPages === '200' ? '200' : `303 /${base}/${adminOwnPages}`],
  })),
  { route: 'GET /assets/*', path: '/assets/none.js', expected: all('404') },
  { route: 'GET /trakt/return', path: '/trakt/return', expected: all('200') },
  // No sign-in was begun: the route's own answer, so the caller got that far
  { route: 'POST /api/outside/trakt/return', path: '/api/outside/trakt/return', body: { json: {} }, expected: ['401', '409', '409', '409'] },
  { route: 'GET /title/:id', path: '/title/tt0', expected: signedIn('/title/tt0', '200') },
  // An id nothing has: the route's own answer, so the caller got that far
  { route: 'GET /api/title/:id', path: '/api/title/tt0', expected: ['401', '404', '404', '404'] },
  { route: 'GET /api/title/:id/categories', path: '/api/title/tt0/categories', expected: ['401', '404', '404', '404'] },
  { route: 'GET /category/:subject', path: '/category/drama', expected: signedIn('/category/drama', '200') },
  { route: 'GET /api/category/:subject', path: '/api/category/drama', expected: ['401', '200', '200', '200'] },
  { route: 'GET /api/category/:subject/search', path: '/api/category/drama/search?q=a', expected: ['401', '200', '200', '200'] },
  { route: 'POST /api/category/:subject', path: '/api/category/drama', body: { json: { title, belongs: null } }, expected: ['401', '200', '200', '200'] },
  { route: 'GET /icons/*', path: '/icons/none.png', expected: all('404') },
  { route: 'GET /manifest.webmanifest', path: '/manifest.webmanifest', expected: all('200') },
  { route: 'GET /sw.js', path: '/sw.js', expected: all('200') },
  { route: 'GET /setup', path: '/setup', expected: all('404') },
  { route: 'GET /sign-in', path: '/sign-in', expected: all('200') },
  { route: 'GET /invite', path: '/invite', expected: all('200') },
  // With no system admin there are no invitations, and the first household has neither the page on what is kept nor an end
  { route: 'GET /join', path: '/join', expected: all('404') },
  { route: 'POST /api/join', path: '/api/join', body: { json: { code: 'x' } }, expected: all('404') },
  { route: 'GET /welcome', path: '/welcome', expected: signedIn('/welcome', '404') },
  { route: 'GET /api/welcome', path: '/api/welcome', expected: ['401', '404', '404', '404'] },
  { route: 'POST /api/welcome', path: '/api/welcome', body: { json: {} }, expected: ['401', '404', '404', '404'] },
  { route: 'POST /api/viewers', path: '/api/viewers', body: { json: { change: 'add', name: 'Kim' } }, expected: ['401', '403', '403', '409'] },
  { route: 'POST /api/leave', path: '/api/leave', body: { json: { name: 'First household', password: 'x' } }, expected: ['401', '403', '403', '404'] },
  { route: 'POST /api/leave/export', path: '/api/leave/export', body: { json: { password: 'x' } }, expected: ['401', '403', '403', '404'] },
  { route: 'POST /api/start/addon', path: '/api/start/addon', body: { json: { again: true } }, expected: ['401', '403', '403', '404'] },
  { route: 'POST /api/setup', path: '/api/setup', body: { json: { code: 'x' } }, expected: all('404') },
  { route: 'POST /api/sign-in', path: '/api/sign-in', body: { json: { username: 'alex', password: 'wrong password' } }, expected: all('401') },
  { route: 'POST /api/invite', path: '/api/invite', body: { json: { code: 'x' } }, expected: all('400') },
  { route: 'POST /api/sign-out', path: '/api/sign-out', body: { json: {} }, expected: ['401', '200', '200', '200'] },
  { route: 'POST /api/sign-out-everywhere', path: '/api/sign-out-everywhere', body: { json: {} }, expected: ['401', '200', '200', '200'] },
  { route: 'GET /api/session', path: '/api/session', expected: ['401', '200', '200', '200'] },
  // An empty form is the route's own 400: the caller's own switch, which names nobody else's
  { route: 'POST /api/let-admin', path: '/api/let-admin', body: { json: {} }, expected: ['401', '400', '400', '400'] },
  { route: 'GET /api/verdict-stats', path: '/api/verdict-stats', expected: ['401', '403', '403', '200'] },
  { route: 'GET /api/household', path: '/api/household', expected: ['401', '403', '403', '200'] },
  // Everyone's own list
  { route: 'GET /notifications', path: '/notifications', expected: signedIn('/notifications', '200') },
  { route: 'GET /api/notifications', path: '/api/notifications', expected: ['401', '200', '200', '200'] },
  { route: 'GET /api/notifications/unread', path: '/api/notifications/unread', expected: ['401', '200', '200', '200'] },
  { route: 'POST /api/notifications/read', path: '/api/notifications/read', body: { json: { ids: ['who:tt1'] } }, expected: ['401', '204', '204', '204'] },
  { route: 'POST /api/notifications/clear', path: '/api/notifications/clear', body: { json: { ids: ['who:tt1'] } }, expected: ['401', '204', '204', '204'] },
  // The household's question: anyone signed in. An empty form is the route's own 400
  { route: 'GET /api/notifications/push', path: '/api/notifications/push', expected: ['401', '200', '200', '200'] },
  // This app has no notification keys, so there is nothing to switch on. An empty form changes no choice
  { route: 'POST /api/notifications/push', path: '/api/notifications/push', body: { json: {} }, expected: ['401', '404', '404', '404'] },
  { route: 'POST /api/notifications/push/off', path: '/api/notifications/push/off', body: { json: {} }, expected: ['401', '204', '204', '204'] },
  { route: 'POST /api/notifications/push/when', path: '/api/notifications/push/when', body: { json: {} }, expected: ['401', '400', '400', '400'] },
  { route: 'GET /api/who', path: '/api/who', expected: ['401', '200', '200', '200'] },
  { route: 'POST /api/who', path: '/api/who', body: { json: {} }, expected: ['401', '400', '400', '400'] },
  { route: 'POST /api/who/undo', path: '/api/who/undo', body: { json: {} }, expected: ['401', '400', '400', '400'] },
  // Everyone's own: what a member gets of them is tested below
  { route: 'GET /api/picked', path: '/api/picked', expected: ['401', '200', '200', '200'] },
  { route: 'GET /api/tv', path: '/api/tv', expected: ['401', '200', '200', '200'] },
  { route: 'POST /api/tv/open', path: '/api/tv/open', body: { json: {} }, expected: ['401', '400', '400', '400'] },
  ...['pair', 'rename', 'remove', 'try', 'saw'].map((name): Case => ({
    route: `POST /api/tv/${name}`,
    path: `/api/tv/${name}`,
    body: { json: {} },
    expected: ['401', '403', '403', '400'],
  })),
  { route: 'POST /api/tv/pair/check', path: '/api/tv/pair/check', body: { json: {} }, expected: ['401', '403', '403', '409'] },
  { route: 'POST /api/picked', path: '/api/picked', expected: ['401', '400', '400', '400'] },
  { route: 'GET /api/rows', path: '/api/rows', expected: ['401', '200', '200', '200'] },
  { route: 'GET /api/rows/title/:id', path: '/api/rows/title/tt0', expected: ['401', '200', '200', '200'] },
  { route: 'GET /api/home-rows', path: '/api/home-rows', expected: ['401', '403', '403', '200'] },
  { route: 'POST /api/home-rows', path: '/api/home-rows', body: { json: {} }, expected: ['401', '403', '403', '400'] },
  { route: 'GET /api/stats', path: '/api/stats', expected: ['401', '403', '403', '200'] },
  { route: 'GET /api/curator-traces', path: '/api/curator-traces', expected: ['401', '403', '403', '200'] },
  // No trace has the id: the route's own answer, so the caller got that far
  { route: 'GET /api/curator-traces/:id', path: '/api/curator-traces/1', expected: ['401', '403', '403', '404'] },
  { route: 'GET /api/people', path: '/api/people', expected: ['401', '403', '403', '200'] },
  { route: 'GET /api/accounts', path: '/api/accounts', expected: ['401', '403', '403', '200'] },
  // Empty forms: a 400 is the form's own answer, so the caller got that far
  accounts('', '400'),
  accounts('/invite', '400'),
  accounts('/password', '400'),
  accounts('/remove', '400'),
  accounts('/viewer', '204'),
  { route: 'GET /', path: '/', expected: signedIn('/', '200') },
  { route: 'GET /more', path: '/more', expected: signedIn('/more', '200') },
  { route: 'GET /about', path: '/about', expected: signedIn('/about', '200') },
  { route: 'GET /accounts', path: '/accounts', expected: household_('/accounts', '200') },
  { route: 'GET /dossier', path: '/dossier', expected: signedIn('/dossier', '200') },
  { route: 'GET /dismiss', path: '/dismiss', expected: signedIn('/dismiss', '200') },
  { route: 'GET /api/dossier', path: '/api/dossier', expected: ['401', '200', '200', '200'] },
  {
    route: 'POST /api/dossier',
    path: '/api/dossier',
    body: { json: { viewer: 'alex', base: 1, body: 'Likes films.' } },
    expected: ['401', '200', '403', editor === '303' ? '200' : editor],
  },
  {
    route: 'POST /api/dossier/refresh',
    path: '/api/dossier/refresh',
    // The refresh is off in this configuration, so nothing is asked for
    body: { json: { viewer: 'alex' } },
    expected: ['401', '204', '403', editor === '303' ? '204' : editor],
  },
  { route: 'GET /start', path: '/start', expected: signedIn('/start', '200') },
  { route: 'GET /api/start', path: '/api/start', expected: ['401', '200', '200', '200'] },
  { route: 'POST /api/start/put-away', path: '/api/start/put-away', body: { json: { away: true } }, expected: ['401', '204', '204', '204'] },
  { route: 'POST /api/start/apply', path: '/api/start/apply', expected: ['401', '204', '204', '204'] },
  { route: 'POST /api/start/retry', path: '/api/start/retry', expected: ['401', '403', '403', '204'] },
  {
    route: 'POST /api/dossier/draft',
    path: '/api/dossier/draft',
    body: { json: { viewer: 'alex' } },
    expected: ['401', '204', '403', editor === '303' ? '204' : editor],
  },
  { route: 'GET /api/dismiss', path: '/api/dismiss', expected: ['401', '200', '200', '200'] },
  {
    route: 'POST /api/dismiss',
    path: '/api/dismiss',
    body: { json: { title, not: 'alex' } },
    expected: ['401', '204', '403', editor === '303' ? '204' : editor],
  },
  { route: 'GET /watch', path: '/watch', expected: signedIn('/watch', '200') },
  { route: 'GET /search', path: '/search', expected: signedIn('/search', '200') },
  { route: 'GET /api/search', path: '/api/search?q=a', expected: ['401', '200', '200', '200'] },
  { route: 'GET /rows', path: '/rows', expected: signedIn('/rows', '303 /watch') },
  { route: 'GET /arrange', path: '/arrange', expected: household_('/arrange', '200') },
  { route: 'GET /stats', path: '/stats', expected: household_('/stats', '200') },
  { route: 'GET /people', path: '/people', expected: household_('/people', '200') },
  { route: 'GET /status', path: '/status', expected: household_('/status', '200') },
  { route: 'GET /ai', path: '/ai', expected: household_('/ai', '200') },
  { route: 'GET /api/ai', path: '/api/ai', expected: ['401', '403', '403', '200'] },
  { route: 'POST /api/ai', path: '/api/ai', body: { json: {} }, expected: ['401', '403', '403', '400'] },
  { route: 'GET /settings', path: '/settings', expected: household_('/settings', '200') },
  { route: 'GET /api/settings', path: '/api/settings', expected: ['401', '403', '403', '200'] },
  { route: 'POST /api/settings', path: '/api/settings', body: { json: {} }, expected: ['401', '403', '403', '400'] },
  { route: 'POST /api/settings/recheck', path: '/api/settings/recheck', body: { json: {} }, expected: ['401', '403', '403', '204'] },
  { route: 'POST /api/settings/stremio/start', path: '/api/settings/stremio/start', body: { json: {} }, expected: ['401', '403', '403', '204'] },
  { route: 'POST /api/settings/stremio/replace', path: '/api/settings/stremio/replace', body: { json: { step: 'off' } }, expected: ['401', '403', '403', '204'] },
  // With no system admin there is nobody to share with: the route's own answer, and a member is refused as before
  { route: 'GET /api/sharing', path: '/api/sharing', expected: ['401', '403', '403', '404'] },
  { route: 'POST /api/sharing', path: '/api/sharing', body: { json: { on: false } }, expected: ['401', '403', '403', '404'] },
  { route: 'GET /api/about', path: '/api/about', expected: ['401', '200', '200', '200'] },
  { route: 'GET /api/experiments', path: '/api/experiments', expected: ['401', '403', '403', '200'] },
  ...(['asking', 'test', 'stop', 'check'] as const).map(
    (name): Case => ({ route: `POST /api/experiments/${name}`, path: `/api/experiments/${name}`, body: { json: {} }, expected: ['401', '403', '403', '400'] }),
  ),
  { route: 'GET /api/status', path: '/api/status', expected: ['401', '403', '403', '200'] },
  { route: 'GET /api/stremio', path: '/api/stremio', expected: ['401', '403', '403', '200'] },
  // No password, and nothing begun: the routes' own answers
  ...(['connect', 'disconnect'] as const).map(
    (name): Case => ({ route: `POST /api/stremio/${name}`, path: `/api/stremio/${name}`, body: { json: {} }, expected: ['401', '403', '403', '400'] }),
  ),
  ...(
    [
      ['check', '409'],
      ['confirm', '409'],
      ['cancel', '204'],
    ] as const
  ).map(([name, status]): Case => ({ route: `POST /api/stremio/${name}`, path: `/api/stremio/${name}`, body: { json: {} }, expected: ['401', '403', '403', status] })),
  { route: 'GET /api/status/alert', path: '/api/status/alert', expected: ['401', '403', '403', '200'] },
  // An empty form is the route's own 400
  { route: 'POST /api/status/run', path: '/api/status/run', body: { json: {} }, expected: ['401', '403', '403', '400'] },
  { route: 'POST /api/status/download', path: '/api/status/download', body: { json: {} }, expected: ['401', '403', '403', '400'] },
  { route: 'GET /label', path: '/label', expected: household_('/label', '200') },
  { route: 'GET /api/label', path: '/api/label', expected: ['401', '403', '403', '200'] },
  { route: 'GET /in-common', path: '/in-common', expected: signedIn('/in-common', '200') },
  { route: 'GET /api/in-common', path: '/api/in-common', expected: ['401', '200', '200', '200'] },
  { route: 'POST /api/label', path: '/api/label', body: { json: { title, viewers: ['alex'] } }, expected: ['401', '403', '403', '204'] },
];

let attempts = 0;

// A sign-in is slow by design, and there is a request for every route and caller. Reads share one
const cookies = new WeakMap<ReturnType<typeof createApp>, Map<string, string>>();
async function cookieOf(app: ReturnType<typeof createApp>, username: string, reads: boolean) {
  // A write may end a session
  if (!reads) cookies.delete(app);
  const known = cookies.get(app)?.get(username);
  if (known) return known;
  const cookie = await sessionCookie(username);
  if (reads) cookies.set(app, (cookies.get(app) ?? new Map<string, string>()).set(username, cookie));
  return cookie;
}

async function answer(app: ReturnType<typeof createApp>, who: Who, { route, path, body }: Case, headers: Record<string, string> = {}) {
  const username = who === 'admin' ? 'boss' : who;
  const json = body && 'json' in body;
  const response = await app.request(path, {
    method: route.split(' ')[0]!,
    headers: {
      'sec-fetch-site': 'same-origin',
      // Each attempt from its own address, so that the sign-in limit plays no part
      ...(route === 'POST /api/sign-in' && { 'x-forwarded-for': `10.0.0.${++attempts}` }),
      ...(who !== 'nobody' && { cookie: await cookieOf(app, username, route.startsWith('GET ')) }),
      ...(json && { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body && (json ? JSON.stringify(body.json) : new URLSearchParams(body as Record<string, string>)),
  });
  const location = response.headers.get('location');
  return location ? `${response.status} ${location}` : String(response.status);
}

async function check(app: ReturnType<typeof createApp>, table: Case[], columns: readonly Who[] = people) {
  const actual: string[] = [];
  const expected: string[] = [];
  for (const one of table) {
    for (const who of columns) {
      actual.push(`${one.route} [${who}] ${await answer(app, who, one)}`);
      expected.push(`${one.route} [${who}] ${one.expected[people.indexOf(who)]}`);
    }
  }
  expect(actual).toEqual(expected);
}

/** The whole table in quarters, each a test of its own: on a slow machine all of it at once came close to the limit. */
const QUARTERS = [1, 2, 3, 4];
const quarter = (table: Case[], of: number) => table.slice(Math.ceil((table.length * (of - 1)) / 4), Math.ceil((table.length * of) / 4));

const seedDossiers = async (ids: Map<string, number>) => {
  for (const viewerId of ids.values()) await addDossierVersion(db, { viewerId, body: 'Likes films.', note: '', source: 'manual' });
};

/** The system admin's pages have a table of their own, in `system-access.test.ts`. */
const ofSystem = (route: string) => /^\w+ (?:\/api)?\/system(?:\/|$)/.test(route);

describe('every route', { timeout: 60_000 }, () => {
  it('is in the table: a route with no rule, or no expectation, fails here', async () => {
    const { app } = await household([alex, sam]);
    const registered = new Set(app.routes.flatMap(({ method, path }) => (method === 'ALL' || ofSystem(`${method} ${path}`) ? [] : [`${method} ${path}`])));
    const elsewhere = [
      'GET /health',
      'GET /:old/admin',
      'GET /:old/admin/*',
      'GET /:token/manifest.json',
      'GET /:token/catalog/:type/:file{[^/]+\\.json}',
      'GET /:token/catalog/:type/:id/:extra{skip=\\d+\\.json}',
      'GET /:token/player/:type/:id/:extra{[^/]+\\.json}',
    ];
    const expected = [...viewerCases('200'), ...cases('303')].map(({ route }) => route);

    expect([...registered].sort()).toEqual([...new Set(expected), ...elsewhere].sort());
    expect(expected).toHaveLength(new Set(expected).size);
    expect(Object.keys(rules).filter((route) => !ofSystem(route)).sort()).toEqual(expected.sort());
  });

  it.each(QUARTERS)('answers each caller, with two viewers who both have accounts (%i of 4)', async (of) => {
    const { app, ids } = await household([alex, sam]);
    await seedDossiers(ids);
    await createAccount('boss', 'admin');
    await createAccount('alex', 'user', ids.get('alex'));
    await createAccount('sam', 'user', ids.get('sam'));

    await check(app, quarter([...viewerCases('403'), ...cases('403')], of));
  });

  it.each(QUARTERS)('lets the admin stand in for a viewer who has no account (%i of 4)', async (of) => {
    const { app, ids } = await household([alex, sam]);
    await seedDossiers(ids);
    await createAccount('boss', 'admin');

    await check(app, quarter([...viewerCases('200'), ...cases('303')], of), ['nobody', 'admin']);
  });

  async function withSwitch() {
    const { app, ids } = await household([alex, sam]);
    await seedDossiers(ids);
    await createAccount('boss', 'admin');
    await createAccount('alex', 'user', ids.get('alex'));
    await createAccount('sam', 'user', ids.get('sam'));
    const allow = async (value: boolean) =>
      expect(await answer(app, 'alex', { route: 'POST /api/let-admin', path: '/api/let-admin', body: { json: { allow: value } }, expected: all('204') })).toBe('204');
    return { app, allow };
  }

  it.each(QUARTERS)('lets the admin answer for a viewer who allows it (%i of 4)', async (of) => {
    const { app, allow } = await withSwitch();

    await check(app, quarter(viewerCases('403'), of), ['admin']);
    await allow(true);
    // The pages of one viewer open to the admin. Their dossier, "Not for Alex" and the rest stay refused
    await check(app, quarter([...viewerCases('200', '409'), ...cases('403', 'alex')], of));
  });

  it.each(QUARTERS)('refuses the admin again once the viewer takes it back (%i of 4)', async (of) => {
    const { app, allow } = await withSwitch();

    await allow(true);
    expect(await answer(app, 'admin', { route: 'GET /rate/:viewer', path: '/rate/alex', expected: all('200') })).toBe('200');
    await allow(false);
    await check(app, quarter([...viewerCases('403'), ...cases('403')], of));
  });

  it('keeps the switch for the person alone', async () => {
    const { app, ids } = await household([alex, sam]);
    await createAccount('boss', 'admin');
    await createAccount('alex', 'user', ids.get('alex'));
    await createAccount('sam', 'user', ids.get('sam'));
    const userId = (await db.select().from(users).where(eq(users.username, 'alex')))[0]!.id;
    const ask = (who: Who, json: unknown) => answer(app, who, { route: 'POST /api/let-admin', path: '/api/let-admin', body: { json }, expected: all('204') });

    // Naming another account changes nothing but the caller's own
    expect(await ask('admin', { allow: true, userId })).toBe('400');
    expect(await ask('sam', { allow: true, userId })).toBe('204');
    const allowed = await db.select().from(users).where(eq(users.adminMayAnswer, true));
    expect(allowed.map(({ username }) => username)).toEqual(['sam']);
    expect(await answer(app, 'admin', { route: 'GET /rate/:viewer', path: '/rate/alex', expected: all('403') })).toBe('403');
    // No member ever answers for another
    expect(await answer(app, 'alex', { route: 'GET /rate/:viewer', path: '/rate/sam', expected: all('403') })).toBe('403');
  });

  it.each(QUARTERS)('answers each caller with one viewer, where the label page does not exist (%i of 4)', async (of) => {
    const { app, ids } = await household([alex]);
    await seedDossiers(ids);
    await createAccount('boss', 'admin');
    await createAccount('alex', 'user', ids.get('alex'));
    const labelling = (route: string) => route.endsWith('/label') || route.endsWith('/in-common');

    await check(app, quarter([...viewerCases('403'), ...cases('403')].filter(({ route }) => !labelling(route)), of), ['nobody', 'alex', 'admin']);
    for (const path of ['/label', '/api/label', '/in-common', '/api/in-common']) expect(await answer(app, 'admin', { route: `GET ${path}`, path, expected: all('404') })).toBe('404');
  });

  it.each(QUARTERS)('opens the admin’s own viewer to them (%i of 4)', async (of) => {
    const { app, ids } = await household([alex, sam]);
    await seedDossiers(ids);
    await createAccount('boss', 'admin', ids.get('alex'));
    await createAccount('sam', 'user', ids.get('sam'));

    await check(app, quarter([...viewerCases('200'), ...cases('303', 'alex')], of), ['admin']);
  });

  it.each(QUARTERS)('refuses the addon token on every page and write (%i of 4)', async (of) => {
    const { app, ids } = await household([alex, sam]);
    await seedDossiers(ids);
    await createAccount('boss', 'admin');
    for (const one of quarter([...viewerCases('200'), ...cases('303')], of)) {
      const withToken = { ...one, path: `/${token}${one.path}` };
      expect(await answer(app, 'nobody', withToken), one.route).toBe('404');
      expect(await answer(app, 'nobody', { ...one, path: `/${token}/admin${one.path}` }), one.route).toMatch(
        one.route.startsWith('GET') ? /^303 \// : /^404$/,
      );
      // Nor as a header or a cookie
      const [status, location = ''] = (await answer(app, 'nobody', one, { authorization: `Bearer ${token}`, cookie: `stralgo.session_token=${token}` })).split(' ');
      expect(`${status} ${location}`.trim(), one.route).toBe(one.expected[0]);
    }
  });
});

describe('what a page shows', () => {
  async function two() {
    const { app, ids } = await household([alex, sam]);
    await seedDossiers(ids);
    await addDossierVersion(db, { viewerId: null, body: 'Together: films.', note: '', source: 'manual' });
    await createAccount('boss', 'admin');
    await createAccount('alex', 'user', ids.get('alex'));
    await writeOpinion(db, { titleId: title, viewerId: ids.get('sam')!, opinion: 'favourite', updatedAt: new Date() });
    const page = async (username: string, path: string) =>
      (await app.request(path, { headers: { cookie: await sessionCookie(username) } })).text();
    return { app, ids, page };
  }

  it('is the app itself for someone it refuses, with the reason, so that there is a way on', async () => {
    const { app, page } = await two();
    for (const [path, status, reason] of [
      ['/accounts', 403, 'Only the admin can open this.'],
      ['/rate/sam', 403, 'These are another viewer’s pages.'],
      ['/rate/nobody', 404, 'Nobody here has that page.'],
    ] as const) {
      expect((await app.request(path, { headers: { cookie: await sessionCookie('alex') } })).status).toBe(status);
      const refused = await page('alex', path);
      expect(refused).toContain(`<meta name="refused" content="${reason}" />`);
      expect(refused).toContain('<div id="root"></div>');
      expect(refused).not.toMatch(/sam\b/i);
    }
    expect(await page('alex', '/rate/alex')).not.toContain('name="refused"');
    // A script gets the status alone
    expect(await page('alex', '/api/accounts')).toBe('');
  });

  it('holds no row, reason or score of another viewer', async () => {
    const { page } = await two();
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    await db.insert(recommendationItems).values({
      runId: run!.id,
      rowId: 'for-sam-movie',
      rank: 1,
      titleId: title,
      reason: 'Because you liked Second Film',
      score: 0.4321,
    });
    expect(JSON.parse(await page('alex', '/api/rows')).run.rows).toEqual([]);
    expect(await page('alex', `/api/rows/title/${title}`)).toBe('{"place":null}');
    for (const path of ['/api/rows', `/api/rows/title/${title}`]) {
      expect(await page('alex', path)).not.toMatch(/First Film|Second Film|0\.4321|for-sam|for sam/i);
      // The admin has it all
      expect(await page('boss', path)).toMatch(/For Sam/);
    }
    // Answering for Alex, who lets them, the admin sees what Alex does
    await db.update(users).set({ adminMayAnswer: true }).where(eq(users.username, 'alex'));
    expect(JSON.parse(await page('boss', '/api/rows/alex')).run.rows).toEqual([]);
    expect(JSON.parse(await page('boss', '/api/rows/sam')).run.rows).toHaveLength(1);
  });

  it('is a viewer’s own alone', async () => {
    const { page } = await two();
    // The front end learns whose pages are the caller's from here alone
    const session = JSON.parse(await page('alex', '/api/session'));
    expect(session).toEqual({
      username: 'alex',
      isAdmin: false,
      viewer: 'alex',
      viewers: [{ slug: 'alex', name: 'Alex', colour: 1 }],
      labelled: true,
      letsAdmin: false,
    });

    const dossier = await page('alex', '/api/dossier');
    expect(dossierPageSchema.parse(JSON.parse(dossier)).subjects.map(({ slug }) => slug)).toEqual(['alex']);
    expect(dossier).not.toContain('Sam');
    expect(dossier).not.toContain('Together');

    const dismiss = dismissPageSchema.parse(JSON.parse(await page('alex', '/api/dismiss?q=First')));
    expect(dismiss.household).toBe(false);
    expect(dismiss.sections[0]!.entries[0]).toMatchObject({ notFor: [alex], said: [], seenBy: [], forUs: false });
  });

  it('keeps from the admin what a viewer with an account has said', async () => {
    const { page } = await two();
    const dismiss = dismissPageSchema.parse(JSON.parse(await page('boss', '/api/dismiss?q=First')));
    // Sam has no account, so the admin answers for them, and for nobody else
    expect(dismiss.household).toBe(true);
    expect(dismiss.sections[0]!.entries[0]).toMatchObject({ said: ['Sam: all-time favourite'], notFor: [] });
    const dossier = dossierPageSchema.parse(JSON.parse(await page('boss', '/api/dossier')));
    // Sam's, and the shared one. Alex's is Alex's
    expect(dossier.subjects.map(({ slug }) => slug)).toEqual(['sam', '']);
  });

  it('writes nothing of another viewer’s on a refused request', async () => {
    const { app } = await two();
    const cookie = await sessionCookie('alex');
    const before = await db.select().from(titleOpinions);
    for (const [path, body] of [
      ['/api/dismiss', { title, not: 'sam' }],
      ['/api/dismiss', { title, seen: ['alex', 'sam'] }],
      ['/api/dismiss', { title, us: true }],
    ] as const) {
      const response = await app.request(path, {
        method: 'POST',
        headers: { cookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(403);
    }
    expect(await db.select().from(titleOpinions)).toEqual(before);
  });
});

describe('where to go after signing in', () => {
  it.each(['/', '/rate/alex', '/dismiss?q=first+film', '/dossier?viewer=alex&missed=2', '/tastes/sam-2'])('keeps %s', (path) => {
    expect(safeNext(path)).toBe(path);
  });

  it.each([
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    'https://evil.example',
    'javascript:alert(1)',
    'evil.example',
    '',
    undefined,
    ['/rows'],
  ])('refuses %j', (value) => {
    expect(safeNext(value)).toBe('/');
  });
});
