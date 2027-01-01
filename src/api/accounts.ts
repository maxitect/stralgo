import { createHash, randomBytes } from 'node:crypto';
import { APIError } from 'better-auth/api';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { matchesToken } from '../addon/token.js';
import { type AccessEnv, appendCookies, clientIp, isSecure, safeNext, sessionHeaders } from '../auth/access.js';
import { type AuthFor, CLIENT_IP_HEADER } from '../auth/auth.js';
import { MAX_SIGNING_IN, MIN_PASSWORD } from '../auth/limits.js';
import {
  claimedViewerIds,
  closedViewerIds,
  dropInvite,
  hasAccounts,
  isAccountOf,
  isUsernameTaken,
  listAccounts,
  pendingInvites,
  restoreInvite,
  saveInvite,
  setAccountViewer,
  takeInvite,
} from '../db/accounts.js';
import { activeViewers } from '../db/labels.js';
import {
  type accountsSchema,
  type errorSchema,
  type inviteLinkSchema,
  inviteAcceptSchema,
  newPasswordSchema,
  newUserSchema,
  type nextSchema,
  removeAccountSchema,
  setupSchema,
  signInSchema,
  viewerChoiceSchema,
} from './schema/accounts.js';
import { FIRST_HOUSEHOLD, householdDb, type HouseholdDb } from '../db/index.js';

const INVITE_DAYS = 7;

const RULES = `A user name is 3 to 30 letters, digits, underscores or single full stops between them, and a password ${MIN_PASSWORD} characters or more.`;

/** 64 random bits, in groups that can be typed on a phone. */
export const newSetupCode = () => randomBytes(8).toString('hex').match(/.{4}/g)!.join('-');

const bare = (code: string) => code.toLowerCase().replace(/[^0-9a-f]/g, '');
const hashed = (code: string) => createHash('sha256').update(code).digest('hex');

const body = async (c: Context): Promise<unknown> => c.req.json().catch(() => null);

/** Signing in and out, the first account, invites and the admin's accounts (SPEC §8.3), under `/api`. */
export function accountsApi(authFor: AuthFor, setupCode: string | undefined) {
  const library = (c: Context) => authFor(isSecure(c)).auth;
  let signingIn = 0;

  const createUser = (
    c: Context,
    { username, password }: z.infer<typeof newUserSchema>,
    role: 'admin' | 'user',
    householdId: number,
    viewerId?: number,
  ) =>
    library(c).api.createUser({
      // The library wants an address. Nothing is ever sent to it
      body: { email: `${username}@stralgo.invalid`, password, name: username, role, data: { username, viewerId, householdId } },
    });

  const startSession = async (c: Context, { username, password }: z.infer<typeof newUserSchema>) => {
    const { headers } = await library(c).api.signInUsername({ body: { username, password }, returnHeaders: true });
    appendCookies(c, headers);
  };

  /** An active viewer with no account, by slug. */
  const freeViewer = async (db: HouseholdDb, slug: unknown) => {
    const claimed = new Set((await listAccounts(db)).map(({ viewerId }) => viewerId));
    return (await activeViewers(db)).find((viewer) => viewer.slug === slug && !claimed.has(viewer.id));
  };

  const refuse = (c: Context, error: string, status: ContentfulStatusCode = 400) => c.json({ error } satisfies z.infer<typeof errorSchema>, status);
  const go = (c: Context, next: string) => c.json({ next } satisfies z.infer<typeof nextSchema>);
  const done = (c: Context) => c.body(null, 204);

  return new Hono<AccessEnv>()
    .post('/setup', async (c) => {
      if (await hasAccounts()) return c.body(null, 404);
      const sent = await body(c);
      const given = setupSchema.pick({ code: true }).safeParse(sent);
      const code = given.success ? bare(given.data.code) : '';
      if (!setupCode || !matchesToken(code, bare(setupCode))) return refuse(c, 'That is not the code in the log.', 403);
      const user = setupSchema.safeParse(sent);
      if (!user.success) return refuse(c, RULES);
      try {
        await createUser(c, user.data, 'admin', FIRST_HOUSEHOLD);
      } catch (error) {
        // Of two at once, the database lets one be the admin
        if (await hasAccounts()) return c.body(null, 404);
        throw error;
      }
      await startSession(c, user.data);
      return go(c, '/start');
    })
    .post('/sign-in', async (c) => {
      const parsed = signInSchema.safeParse(await body(c));
      const wrong = () => refuse(c, 'Wrong user name or password.', 401);
      if (!parsed.success) return wrong();
      const next = safeNext(parsed.data.next);
      const tooMany = () => refuse(c, 'Too many attempts. Wait a minute and try again.', 429);
      // From any number of addresses, a flood of attempts must not hold up the addon
      if (signingIn >= MAX_SIGNING_IN) return tooMany();
      const { auth, origin } = authFor(isSecure(c));
      signingIn += 1;
      // Through the library's own handler, which is where it limits the attempts
      const response = await auth.handler(
        new Request(`${origin}/api/auth/sign-in/username`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin, [CLIENT_IP_HEADER]: clientIp(c) },
          body: JSON.stringify({ username: parsed.data.username, password: parsed.data.password }),
        }),
      ).finally(() => (signingIn -= 1));
      if (response.status === 429) return tooMany();
      if (response.status >= 500) throw new Error(`Sign-in failed with status ${response.status}`);
      if (!response.ok) return wrong();
      appendCookies(c, response.headers);
      return go(c, next);
    })
    .post('/invite', async (c) => {
      const sent = await body(c);
      const gone = () => refuse(c, 'This link has been used or has expired. Ask for a new one.');
      const user = inviteAcceptSchema.safeParse(sent);
      if (!user.success) return refuse(c, RULES);
      const invite = await takeInvite(hashed(user.data.code), new Date());
      if (!invite) return gone();
      // Only for the holder of a live invite: nobody else learns which user names exist
      if (await isUsernameTaken(user.data.username)) {
        await restoreInvite(invite);
        return refuse(c, 'That user name is taken.');
      }
      try {
        await createUser(c, user.data, 'user', invite.householdId, invite.viewerId);
      } catch (error) {
        await restoreInvite(invite);
        // The user name or the viewer went to another account meanwhile
        if (error instanceof APIError || (await claimedViewerIds(householdDb(invite.householdId))).has(invite.viewerId)) {
          return gone();
        }
        throw error;
      }
      await startSession(c, user.data);
      return go(c, '/');
    })
    .post('/sign-out', async (c) => {
      const { headers } = await library(c).api.signOut({ headers: sessionHeaders(c), returnHeaders: true });
      appendCookies(c, headers);
      return go(c, '/sign-in');
    })
    .post('/sign-out-everywhere', async (c) => {
      const headers = sessionHeaders(c);
      await library(c).api.revokeSessions({ headers });
      appendCookies(c, (await library(c).api.signOut({ headers, returnHeaders: true })).headers);
      return go(c, '/sign-in');
    })
    .get('/accounts', async (c) => {
      const accounts = await listAccounts(c.var.db);
      const viewers = await activeViewers(c.var.db);
      const invited = new Set((await pendingInvites(c.var.db, new Date())).map(({ viewerId }) => viewerId));
      const closed = await closedViewerIds(c.var.db);
      const slugOf = (viewerId: number | null) => viewers.find((viewer) => viewer.id === viewerId)?.slug ?? null;
      return c.json({
        accounts: accounts.map((account) => ({
          id: account.id,
          username: account.username ?? '',
          isAdmin: account.role === 'admin',
          viewer: slugOf(account.viewerId),
          you: account.id === c.var.principal.userId,
          letsAnswer:
            account.id !== c.var.principal.userId && slugOf(account.viewerId) !== null && !closed.has(account.viewerId!) ? true : undefined,
        })),
        viewers: viewers.map(({ id, slug, name }) => ({
          slug,
          name,
          hasAccount: accounts.some(({ viewerId }) => viewerId === id),
          invited: invited.has(id),
        })),
      } satisfies z.infer<typeof accountsSchema>);
    })
    .post('/accounts', async (c) => {
      const sent = await body(c);
      const user = newUserSchema.safeParse(sent);
      if (!user.success) return refuse(c, RULES);
      const viewer = await freeViewer(c.var.db, viewerChoiceSchema.safeParse(sent).data?.viewer);
      if (!viewer) return refuse(c, 'That viewer has an account.');
      if (await isUsernameTaken(user.data.username)) return refuse(c, 'That user name is taken.');
      await createUser(c, user.data, 'user', c.var.db.household, viewer.id);
      await dropInvite(c.var.db, viewer.id);
      return done(c);
    })
    .post('/accounts/invite', async (c) => {
      const viewer = await freeViewer(c.var.db, viewerChoiceSchema.safeParse(await body(c)).data?.viewer);
      if (!viewer) return refuse(c, 'That viewer has an account.');
      const code = randomBytes(32).toString('base64url');
      await saveInvite(c.var.db, hashed(code), viewer.id, new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000));
      // The address the admin is on is the one the link is for
      const origin = URL.parse(c.req.header('origin') ?? '')?.origin ?? new URL(c.req.url).origin;
      return c.json({ viewer: viewer.name, url: `${origin}/invite#${code}` } satisfies z.infer<typeof inviteLinkSchema>);
    })
    .post('/accounts/password', async (c) => {
      const parsed = newPasswordSchema.safeParse(await body(c));
      // The admin's own is changed by a command on the server
      if (!parsed.success || parsed.data.id === c.var.principal.userId) return refuse(c, RULES);
      const { id: userId, password } = parsed.data;
      // The library knows no household
      if (!(await isAccountOf(c.var.db, userId))) return refuse(c, 'There is no such account.');
      const headers = sessionHeaders(c);
      await library(c).api.setUserPassword({ body: { userId, newPassword: password }, headers });
      await library(c).api.revokeUserSessions({ body: { userId }, headers });
      return done(c);
    })
    .post('/accounts/remove', async (c) => {
      const parsed = removeAccountSchema.safeParse(await body(c));
      if (!parsed.success || parsed.data.id === c.var.principal.userId || !(await isAccountOf(c.var.db, parsed.data.id))) {
        return refuse(c, 'That account cannot be removed.');
      }
      await library(c).api.removeUser({ body: { userId: parsed.data.id }, headers: sessionHeaders(c) });
      return done(c);
    })
    .post('/accounts/viewer', async (c) => {
      const slug = viewerChoiceSchema.safeParse(await body(c)).data?.viewer;
      const viewer = (await activeViewers(c.var.db)).find((one) => one.slug === slug);
      if (slug !== '' && !viewer) return refuse(c, 'No such viewer.');
      const { userId, viewerId } = c.var.principal;
      if (viewer && viewer.id !== viewerId && !(await setAccountViewer(c.var.db, userId, viewer.id))) {
        return refuse(c, 'That viewer has an account.');
      }
      if (viewer) await dropInvite(c.var.db, viewer.id);
      else await setAccountViewer(c.var.db, userId, null);
      return done(c);
    });
}
