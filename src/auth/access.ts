import { isIP } from 'node:net';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { matchedRoutes } from 'hono/route';
import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { claimedViewerIds, closedViewerIds, hasAccounts, hasSystemAdmin, hasSystemLink } from '../db/accounts.js';
import { activeViewers } from '../db/labels.js';
import { SYSTEM, type viewers } from '../db/schema/index.js';
import { type AuthFor, CLIENT_IP_HEADER, type Kind } from './auth.js';
import { ANSWERED_BY, MAX_BODY } from './limits.js';
import { severalHouseholds } from '../env.js';
import { FIRST_HOUSEHOLD, householdDb, type HouseholdDb } from '../db/index.js';

/** Who is signed in. `viewerId` is whose pages are theirs, if anyone's. */
export type Principal = { userId: string; sessionId: string; username: string; isAdmin: boolean; viewerId: number | null; household: number; told: boolean };

type Viewer = typeof viewers.$inferSelect;

export type AccessEnv = {
  Variables: {
    /** Set on every page but a public one. */
    principal: Principal;
    /** With `principal`: the connection of their household. */
    db: HouseholdDb;
    /** With `principal`, under `/api`: their household's settings as they are now. */
    config: z.infer<typeof configSchema>;
    /** Set on the pages of one viewer. */
    viewer: Viewer;
    /** With `viewer`: who answers for somebody else there, which is stored with each answer. Null on one's own. */
    givenBy: string | null;
    /** On the system admin's pages alone, which have none of the above: who is signed in there. */
    system: Pick<Principal, 'userId' | 'username'>;
    /** On the addon's routes: the household's token, for the log to leave out. */
    token: string;
  };
};

type Rule = {
  /**
   * `viewer`: of the viewer named by the path's `:viewer` segment. `sharer`: the admin, and every member while there is a
   * system admin, whom the results of their tests go to. The last two are the system admin's: its pages, and with no
   * session the page of the link that makes the account. Where one is not the caller's it answers 404, and a
   * page leads a browser with no session at all to sign in. `joining`: open to all, and there only while there is a system
   * admin. None of these three is there where `SEVERAL_HOUSEHOLDS` is off.
   */
  access: 'public' | 'joining' | 'signedIn' | 'viewer' | 'admin' | 'sharer' | 'system' | 'systemLink';
  /** Read by a script: a missing session is answered 401, or 404 for the system admin's, not with the sign-in page. */
  data?: true;
  /** Also for somebody of an invited household who was not told yet what is kept and who can read it. */
  untold?: true;
};

const open: Rule = { access: 'public' };
const signedIn: Rule = { access: 'signedIn' };
const adminOnly: Rule = { access: 'admin' };
const viewer: Rule = { access: 'viewer' };
const signedInData: Rule = { access: 'signedIn', data: true };
const adminData: Rule = { access: 'admin', data: true };
const viewerData: Rule = { access: 'viewer', data: true };
const system: Rule = { access: 'system' };
const systemData: Rule = { access: 'system', data: true };

/**
 * Who may call each route that is not the addon's or `/health` (SPEC §8.3). A route that is not here answers 404
 * to everyone.
 */
export const rules: Record<string, Rule> = {
  'GET /assets/*': open,
  'GET /icons/*': open,
  'GET /manifest.webmanifest': open,
  // The service worker of the notifications. It holds no data, and a browser may ask for it with no session
  'GET /sw.js': open,
  'GET /setup': open,
  'GET /sign-in': open,
  'GET /invite': open,
  'GET /join': { access: 'joining' },
  'POST /api/join': { access: 'joining' },
  // What is kept of an invited household and who can read it: its people see this before any other page
  'GET /welcome': { access: 'signedIn', untold: true },
  'GET /api/welcome': { access: 'signedIn', data: true, untold: true },
  'POST /api/welcome': { access: 'signedIn', data: true, untold: true },
  // Back from Trakt. A browser with no session is told so there, and nothing is written
  'GET /trakt/return': open,
  'GET /': signedIn,
  'GET /more': signedIn,
  'GET /about': signedIn,
  'GET /start': signedIn,
  'GET /notifications': signedIn,
  'GET /rate': signedIn,
  'GET /tastes': signedIn,
  'GET /rate/:viewer': viewer,
  'GET /tastes/:viewer': viewer,
  'GET /accounts': adminOnly,
  'GET /people': adminOnly,
  'GET /verdicts': signedIn,
  'GET /verdicts/:viewer': viewer,
  'GET /outside': signedIn,
  'GET /outside/:viewer': viewer,

  'GET /dossier': signedIn,
  'GET /dismiss': signedIn,
  'GET /watch': signedIn,
  'GET /search': signedIn,
  'GET /rows': signedIn,
  'GET /arrange': adminOnly,
  'GET /stats': adminOnly,
  'GET /status': adminOnly,
  'GET /ai': adminOnly,
  // A member finds there whether results are shared, once there is somebody to share them with
  'GET /settings': { access: 'sharer' },
  'GET /title/:id': signedIn,
  'GET /category/:subject': signedIn,
  'GET /in-common': signedIn,
  'GET /label': adminOnly,

  'POST /api/setup': open,
  'POST /api/sign-in': open,
  'POST /api/invite': open,
  'POST /api/sign-out': { access: 'signedIn', data: true, untold: true },
  'POST /api/sign-out-everywhere': { access: 'signedIn', data: true, untold: true },
  // The caller's own switch: no body names another account
  'POST /api/let-admin': signedInData,
  'GET /api/session': signedInData,
  'GET /api/summary/:viewer': viewerData,
  'GET /api/household': adminData,
  'GET /api/people': adminData,
  // What a member gets of the rows is theirs and the shared ones: the route sees to it
  'GET /api/rows': signedInData,
  'GET /api/rows/title/:id': signedInData,
  'GET /api/rows/:viewer': viewerData,
  // The household's own row: every member puts titles there and takes them off
  'GET /api/picked': signedInData,
  'POST /api/picked': signedInData,
  // Every member may open a title on a TV. Which TVs there are, and calling a new address, is the admin's
  'GET /api/tv': signedInData,
  'POST /api/tv/open': signedInData,
  'POST /api/tv/pair': adminData,
  'POST /api/tv/pair/check': adminData,
  'POST /api/tv/rename': adminData,
  'POST /api/tv/remove': adminData,
  'POST /api/tv/try': adminData,
  'POST /api/tv/saw': adminData,
  'GET /api/home-rows': adminData,
  'POST /api/home-rows': adminData,
  'GET /api/stats': adminData,
  'GET /api/curator-traces': adminData,
  'GET /api/curator-traces/:id': adminData,
  'GET /api/status': adminData,
  'GET /api/status/alert': adminData,
  'POST /api/status/run': adminData,
  'POST /api/status/download': adminData,
  'GET /api/stremio': adminData,
  'POST /api/stremio/connect': adminData,
  'POST /api/stremio/check': adminData,
  'POST /api/stremio/confirm': adminData,
  'POST /api/stremio/cancel': adminData,
  'POST /api/stremio/disconnect': adminData,
  'GET /api/ai': adminData,
  'POST /api/ai': adminData,
  'GET /api/settings': adminData,
  'POST /api/settings': adminData,
  'POST /api/settings/stremio/start': adminData,
  'POST /api/settings/stremio/replace': adminData,
  // An invited household's own: who is in it, its addon's address, a copy of its data, and its end. The routes see to it
  'POST /api/viewers': adminData,
  'POST /api/start/addon': adminData,
  'POST /api/leave': adminData,
  'POST /api/leave/export': adminData,
  'GET /api/experiments': adminData,
  'POST /api/experiments/asking': adminData,
  'POST /api/experiments/test': adminData,
  'POST /api/experiments/stop': adminData,
  'POST /api/experiments/check': adminData,
  // Any member may say no, and the admin alone yes: the route sees to it
  'GET /api/sharing': { access: 'sharer', data: true },
  'POST /api/sharing': { access: 'sharer', data: true },
  'GET /api/about': signedInData,
  'GET /api/label': adminData,
  'GET /api/start': signedInData,
  'POST /api/start/put-away': signedInData,
  'POST /api/start/apply': signedInData,
  'POST /api/start/retry': adminData,
  'GET /api/dossier': signedInData,
  'POST /api/dossier/draft': signedInData,
  'POST /api/dossier': signedInData,
  'POST /api/dossier/refresh': signedInData,
  'GET /api/dismiss': signedInData,
  'POST /api/dismiss': signedInData,
  'POST /api/label': adminData,
  'GET /api/rate/:viewer/questions': viewerData,
  'GET /api/rate/:viewer/answers': viewerData,
  'GET /api/rate/:viewer/search': viewerData,
  'GET /api/rate/:viewer/describe': viewerData,
  'POST /api/rate/:viewer/describe': viewerData,
  'GET /api/rate/:viewer/title/:id': viewerData,
  'GET /api/title/:id': signedInData,
  'GET /api/title/:id/categories': signedInData,
  'GET /api/category/:subject': signedInData,
  'GET /api/category/:subject/search': signedInData,
  // Every member may put a title right. Who may undo what is the route's to say
  'POST /api/category/:subject': signedInData,
  'GET /api/in-common': signedInData,
  // What is found names no viewer. With one in the address it holds their answers
  'GET /api/search': signedInData,
  'GET /api/search/:viewer': viewerData,
  'GET /api/search/:viewer/card': viewerData,
  'POST /api/lookup/:viewer': viewerData,
  'GET /api/lookup/:viewer/:id': viewerData,
  'POST /api/lookup/:viewer/additions': viewerData,
  'GET /api/lookup/:viewer/additions/:id': viewerData,
  'POST /api/rate/:viewer': viewerData,
  'GET /api/tastes/:viewer/questions': viewerData,
  'GET /api/tastes/:viewer/answers': viewerData,
  'GET /api/tastes/:viewer/search': viewerData,
  'POST /api/tastes/:viewer': viewerData,
  'GET /api/tastes/:viewer/offer': viewerData,
  'POST /api/tastes/:viewer/offer': viewerData,
  'POST /api/tastes/:viewer/never': viewerData,
  'POST /api/tastes/:viewer/never/undo': viewerData,
  // The caller's own list: no address names another's
  'GET /api/notifications': signedInData,
  'GET /api/notifications/unread': signedInData,
  'POST /api/notifications/read': signedInData,
  'POST /api/notifications/clear': signedInData,
  // The caller's own device, known by its sign-in
  'GET /api/notifications/push': signedInData,
  'POST /api/notifications/push': signedInData,
  'POST /api/notifications/push/off': signedInData,
  'POST /api/notifications/push/when': signedInData,
  'GET /api/who': signedInData,
  'GET /api/who/:viewer': viewerData,
  'POST /api/who': signedInData,
  'POST /api/who/undo': signedInData,
  'POST /api/rate/:viewer/check': viewerData,
  'POST /api/rate/:viewer/not-watched': viewerData,
  'POST /api/rate/:viewer/not-watched/undo': viewerData,
  'GET /api/outside/:viewer': viewerData,
  'POST /api/outside/:viewer/file': viewerData,
  'POST /api/outside/:viewer/letterboxd': viewerData,
  'POST /api/outside/:viewer/sources/:id/remove': viewerData,
  'POST /api/outside/:viewer/trakt/connect': viewerData,
  'POST /api/outside/:viewer/trakt/authorize': viewerData,
  // The viewer is the one the sign-in began for: the route sees to it
  'POST /api/outside/trakt/return': signedInData,
  'POST /api/outside/:viewer/trakt/check': viewerData,
  'POST /api/outside/:viewer/trakt/cancel': viewerData,
  'POST /api/outside/:viewer/trakt/disconnect': viewerData,
  'GET /api/verdicts/:viewer/questions': viewerData,
  'GET /api/verdicts/:viewer/left': viewerData,
  'POST /api/verdicts/:viewer': viewerData,
  'GET /api/verdict-stats': adminData,
  'GET /api/accounts': adminData,
  'POST /api/accounts': adminData,
  'POST /api/accounts/invite': adminData,
  'POST /api/accounts/password': adminData,
  'POST /api/accounts/remove': adminData,
  'POST /api/accounts/viewer': adminData,

  // The system admin's, with a cookie of their own. They reach no household's connection
  'GET /system/join': { access: 'systemLink' },
  'POST /api/system/join': { access: 'systemLink' },
  // Where it signed in before: an old bookmark is led to `/sign-in`
  'GET /system/sign-in': { access: 'joining' },
  'GET /system': system,
  'GET /system/households': system,
  'GET /system/results': system,
  'GET /system/jobs': system,
  'GET /system/backups': system,
  'GET /system/settings': system,
  'GET /api/system': systemData,
  'GET /api/system/results': systemData,
  'POST /api/system/sign-out': systemData,
  'POST /api/system/limit': systemData,
  'POST /api/system/invite': systemData,
  'POST /api/system/invite/back': systemData,
  'POST /api/system/remove': systemData,
  'POST /api/system/settings': systemData,
  'POST /api/system/categories': systemData,
  'POST /api/system/run': systemData,
  'POST /api/system/download': systemData,
  'POST /api/system/learners/check': systemData,
  'POST /api/system/learners/test': systemData,
  'POST /api/system/learners/offer': systemData,
};

/** Their own viewer, and for the admin one that is not among `closed`. */
const canActFor = (principal: Principal, viewerId: number, closed: Set<number>) =>
  principal.viewerId === viewerId || (principal.isAdmin && !closed.has(viewerId));

const among = async (db: HouseholdDb, principal: Principal, closed: Set<number>) =>
  (await activeViewers(db)).filter(({ id }) => canActFor(principal, id, closed));

/** The active viewers who are the caller's to look after, in configuration order: their own, and those with no account. */
export const viewersFor = async (db: HouseholdDb, principal: Principal): Promise<Viewer[]> => among(db, principal, await claimedViewerIds(db));

/**
 * The active viewers the caller may answer for, on _Rate_, _Tastes_ and the other pages of one viewer: those of
 * `viewersFor`, and for the admin those whose account allows it (SPEC §8.3).
 */
export const answerableBy = async (db: HouseholdDb, principal: Principal): Promise<Viewer[]> => among(db, principal, await closedViewerIds(db));

/** A path on this server to go to after signing in: anything else is `/`. */
export const safeNext = (value: unknown): string =>
  // One leading slash, and no character a browser would drop or turn into a second one
  typeof value === 'string' && /^\/(?!\/)[\w\-.~%/?=&+]*$/.test(value) ? value : '/';

/** Where an account of this kind goes after signing in: `next`, if it may open that page, or its first page (SPEC §8.3). */
export function nextFor(kind: Kind, value: unknown): string {
  const next = safeNext(value);
  if (!severalHouseholds()) return next;
  const { pathname } = new URL(next, 'http://localhost');
  if (kind === SYSTEM) {
    const rule = rules[`GET ${pathname}`];
    return rule?.access === 'system' && !rule.data ? next : '/system';
  }
  try {
    // As the router reads it: an address may hide a letter behind a `%`. Nor back to the form that was just sent
    return /^\/(?:(?:api\/)?system|sign-in)(?:\/|$)/.test(decodeURIComponent(pathname)) ? '/' : next;
  } catch {
    return '/';
  }
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-proto', 'cf-connecting-ip'];

/** Whether cookies must be `Secure`: always, but for `localhost` reached with no proxy in between. */
export const isSecure = (c: Context) =>
  !LOCAL_HOSTS.includes(new URL(c.req.url).hostname) || PROXY_HEADERS.some((name) => c.req.header(name) !== undefined);

/** The address the sign-in limit counts by. The last forwarded one is the proxy's own word; earlier ones are the caller's. */
export function clientIp(c: Context): string {
  const forwarded = c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim();
  if (forwarded && isIP(forwarded)) return forwarded;
  try {
    return getConnInfo(c).remote.address ?? '0.0.0.0';
  } catch {
    // A request made in a test has no socket
    return '0.0.0.0';
  }
}

/** A write must come from a page of this server. A browser says so itself, and another site cannot make it lie. */
function fromThisSite(c: Context): boolean {
  const site = c.req.header('sec-fetch-site');
  if (site !== undefined) return site === 'same-origin';
  const origin = c.req.header('origin');
  return origin !== undefined && URL.parse(origin)?.host === new URL(c.req.url).host;
}

/** The request's cookies and no other header of its: what the library needs to know the session. */
export const sessionHeaders = (c: Context) =>
  new Headers({ cookie: c.req.header('cookie') ?? '', [CLIENT_IP_HEADER]: clientIp(c) });

export const appendCookies = (c: Context, headers: Headers) => {
  for (const cookie of headers.getSetCookie()) c.header('Set-Cookie', cookie, { append: true });
};

/** The account that the request's cookie of this kind signs in, whichever kind of account it is. */
async function readUser(c: Context, authFor: AuthFor, kind: Kind) {
  if (!c.req.header('cookie')) return undefined;
  const { auth } = authFor(isSecure(c), kind);
  const { response, headers } = await auth.api.getSession({ headers: sessionHeaders(c), returnHeaders: true });
  // Also the cookie's renewal, or its removal once the session is over
  appendCookies(c, headers);
  return response ?? undefined;
}

type Found = NonNullable<Awaited<ReturnType<typeof readUser>>>;

function principalOf({ user, session }: Found): Principal | undefined {
  const { id, username, role, viewerId, householdId: household, toldAt } = user;
  if (role === SYSTEM || household == null) return undefined;
  return { userId: id, sessionId: session.id, username: username ?? '', isAdmin: role === 'admin', viewerId: viewerId ?? null, household, told: household === FIRST_HOUSEHOLD || !!toldAt };
}

/**
 * Whether the system admin's route is the caller's. Its own cookie alone opens one, and the account has to be that one. Who
 * is signed in to a household finds no page there, and who has no session at all is led to sign in.
 */
async function admitsToSystem(c: Context<AccessEnv>, authFor: AuthFor, { access: to, data }: Rule): Promise<'yes' | 'no' | 'sign in'> {
  if (to === 'systemLink') return (await hasSystemAdmin()) || (await hasSystemLink(new Date())) ? 'yes' : 'no';
  const user = (await readUser(c, authFor, SYSTEM))?.user;
  if (user?.role === SYSTEM) {
    c.set('system', { userId: user.id, username: user.username ?? '' });
    return 'yes';
  }
  if (data || user || (await readUser(c, authFor, 'household'))) return 'no';
  return (await hasSystemAdmin()) ? 'sign in' : 'no';
}

const signInPage = (c: Context) => {
  const { pathname, search } = new URL(c.req.url);
  return c.redirect(`/sign-in?${new URLSearchParams({ next: safeNext(`${pathname}${search}`) })}`, 303);
};

export const limitBody = bodyLimit({ maxSize: MAX_BODY, onError: (c) => c.body(null, 413) });

/** What is there only on a server that may take in several households. */
const OF_SEVERAL: Rule['access'][] = ['joining', 'system', 'systemLink'];

/** The one place that decides who may call a route. Register it before every route. `refuse` draws a page's refusal. */
export const access =
  (authFor: AuthFor, refuse: (c: Context, reason: string, status: 403 | 404) => Response | Promise<Response>): MiddlewareHandler<AccessEnv> =>
  async (c, next) => {
    const route = matchedRoutes(c).find(({ method }) => method !== 'ALL');
    // The addon's routes, the old page addresses and `/health` have rules of their own
    if (!route || route.path.startsWith('/:') || route.path === '/health') return next();

    const rule = rules[`${route.method} ${route.path}`];
    // As an address that does not exist, to the last header: also for a body that is too large, or from another site
    if (rule && OF_SEVERAL.includes(rule.access) && !severalHouseholds()) {
      return limitBody(c, async () => {
        c.res = await c.notFound();
      });
    }

    c.header('Cache-Control', 'no-store');
    // No address leaves for another host, and a form of this site still says where it is from
    c.header('Referrer-Policy', 'same-origin');
    c.header('X-Frame-Options', 'DENY');
    c.header('X-Content-Type-Options', 'nosniff');
    const reading = route.method === 'GET';
    if (!reading && !fromThisSite(c)) return c.text('Refused: the request came from another site.', 403);

    if (!rule) return c.body(null, 404);
    if (rule.access === 'public') return next();
    if (rule.access === 'joining') return (await hasSystemAdmin()) ? next() : c.body(null, 404);

    if (rule.access === 'system' || rule.access === 'systemLink') {
      const admitted = await admitsToSystem(c, authFor, rule);
      if (admitted === 'sign in') return signInPage(c);
      return admitted === 'yes' ? next() : c.body(null, 404);
    }

    const found = await readUser(c, authFor, 'household');
    const signedInAs = found && principalOf(found);
    // The system admin has no page of a household, by whichever cookie the session came
    if (found && !signedInAs) return c.body(null, 404);
    // An answer that waited on a phone is its giver's to send: under another account it waits, as with no session
    const giver = c.req.header(ANSWERED_BY);
    const principal = giver === undefined || giver === signedInAs?.username ? signedInAs : undefined;
    if (!principal) {
      if (rule.data) return c.body(null, 401);
      if (!(await hasAccounts())) return c.redirect('/setup', 303);
      return signInPage(c);
    }
    // Before anything is asked of them, or connected. An answer that waits on a phone goes on waiting, as with no session
    if (!principal.told && !rule.untold) {
      if (rule.data) return c.body(null, 401);
      const { pathname, search } = new URL(c.req.url);
      return c.redirect(`/welcome?${new URLSearchParams({ next: safeNext(`${pathname}${search}`) })}`, 303);
    }
    c.set('principal', principal);
    c.set('db', householdDb(principal.household));
    if ((rule.access === 'admin' || (rule.access === 'sharer' && !(await hasSystemAdmin()))) && !principal.isAdmin) {
      return rule.data ? c.body(null, 403) : refuse(c, 'Only the admin can open this.', 403);
    }
    if (rule.access === 'viewer') {
      // Not a route parameter yet: no handler of the route has been reached
      const slug = c.req.path.split('/')[route.path.split('/').indexOf(':viewer')];
      const found = (await activeViewers(c.var.db)).find((one) => one.slug === slug);
      if (!found) return rule.data ? c.body(null, 404) : refuse(c, 'Nobody here has that page.', 404);
      // Read with each request, so that a leave taken back ends with the next one
      if (!canActFor(principal, found.id, await closedViewerIds(c.var.db))) {
        return rule.data ? c.body(null, 403) : refuse(c, 'These are another viewer’s pages.', 403);
      }
      c.set('viewer', found);
      c.set('givenBy', principal.viewerId === found.id ? null : principal.userId);
    }
    await next();
  };
