import { randomBytes } from 'node:crypto';
import { APIError } from 'better-auth/api';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { matchesToken } from '../addon/token.js';
import { type AccessEnv, appendCookies, isSecure, safeNext, sessionHeaders } from '../auth/access.js';
import type { AuthFor } from '../auth/auth.js';
import type { configSchema } from '../config.js';
import { MIN_PASSWORD } from '../auth/limits.js';
import { hashOfCode, linkExpiry, newLinkCode } from '../auth/link-code.js';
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
import { joinHousehold, ONE_COUNTRY } from '../db/households.js';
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
import type { passwordSignIn } from './password-sign-in.js';

export const RULES = `A user name is 3 to 30 letters, digits, underscores or single full stops between them, and a password ${MIN_PASSWORD} characters or more.`;

/** 64 random bits, in groups that can be typed on a phone. */
export const newSetupCode = () => randomBytes(8).toString('hex').match(/.{4}/g)!.join('-');

const bare = (code: string) => code.toLowerCase().replace(/[^0-9a-f]/g, '');

const body = async (c: Context): Promise<unknown> => c.req.json().catch(() => null);

/** An address of this server, as whoever asks has it: the one a link is for. */
export const addressOf = (c: Context, path: string) => `${URL.parse(c.req.header('origin') ?? '')?.origin ?? new URL(c.req.url).origin}${path}`;

/**
 * Signing in and out, the first account, invites, joining with a household of one's own, and the admin's accounts (SPEC
 * §8.3), under `/api`. `file` is `config.json`.
 */
export function accountsApi(authFor: AuthFor, file: z.infer<typeof configSchema>, setupCode: string | undefined, signIn: ReturnType<typeof passwordSignIn>) {
  const library = (c: Context) => authFor(isSecure(c)).auth;

  const createUser = (
    c: Context,
    { username, password }: z.infer<typeof newUserSchema>,
    role: 'admin' | 'user',
    householdId: number,
    viewerId?: number,
    on = library(c),
  ) =>
    on.api.createUser({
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
      const sent = await body(c);
      const refused = await signIn(c, 'household', sent);
      return refused ?? go(c, safeNext(signInSchema.parse(sent).next));
    })
    .post('/invite', async (c) => {
      const sent = await body(c);
      const gone = () => refuse(c, 'This link has been used or has expired. Ask for a new one.');
      const user = inviteAcceptSchema.safeParse(sent);
      if (!user.success) return refuse(c, RULES);
      const invite = await takeInvite(hashOfCode(user.data.code), new Date());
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
    .post('/join', async (c) => {
      const gone = () => refuse(c, 'This link has been used or has expired. Ask for a new one.');
      const user = inviteAcceptSchema.safeParse(await body(c));
      if (!user.success) return refuse(c, RULES);
      const made = await joinHousehold(hashOfCode(user.data.code), file, async (tx, household) => {
        // Only for the holder of a live link: nobody else learns which user names exist
        if (await isUsernameTaken(user.data.username, tx)) return false;
        await createUser(c, user.data, 'admin', household, undefined, authFor(isSecure(c), 'household', tx).auth);
        return true;
      }).catch((error: unknown) => {
        // The user name went to another account meanwhile. The link stays
        if (error instanceof APIError) return 'taken' as const;
        throw error;
      });
      if (made === 'gone') return gone();
      if (made === 'taken') return refuse(c, 'That user name is taken.');
      if (made === 'another country') return refuse(c, `${ONE_COUNTRY} Ask whoever invited you.`);
      await startSession(c, user.data);
      return go(c, '/welcome');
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
      const code = newLinkCode();
      await saveInvite(c.var.db, hashOfCode(code), viewer.id, linkExpiry(new Date()));
      return c.json({ viewer: viewer.name, url: addressOf(c, `/invite#${code}`) } satisfies z.infer<typeof inviteLinkSchema>);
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
