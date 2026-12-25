import { createHash, randomBytes } from 'node:crypto';
import { APIError } from 'better-auth/api';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { matchesToken } from '../addon/token.js';
import { type AccessEnv, appendCookies, clientIp, isSecure, safeNext, sessionHeaders } from '../auth/access.js';
import { type AuthFor, CLIENT_IP_HEADER } from '../auth/auth.js';
import { MAX_PASSWORD, MAX_SIGNING_IN, MIN_PASSWORD, USERNAME } from '../auth/limits.js';
import {
  dropInvite,
  hasAccounts,
  listAccounts,
  pendingInvites,
  restoreInvite,
  saveInvite,
  setAccountViewer,
  takeInvite,
} from '../db/accounts.js';
import { activeViewers } from '../db/labels.js';
import { InvitePage, NewPassword, SetupPage, SignInPage } from './account-pages.js';

const INVITE_DAYS = 7;

const newUser = z.object({
  username: z.string().regex(USERNAME).toLowerCase(),
  password: z.string().min(MIN_PASSWORD).max(MAX_PASSWORD),
});
const signIn = z.object({ username: z.string().max(100), password: z.string().max(MAX_PASSWORD), next: z.string().default('/') });
const id = z.object({ id: z.string().min(1) });
const RULES = `A user name is 3 to 30 letters, digits, underscores or single full stops between them, and a password ${MIN_PASSWORD} characters or more.`;

/** 64 random bits, in groups that can be typed on a phone. */
export const newSetupCode = () => randomBytes(8).toString('hex').match(/.{4}/g)!.join('-');

const bare = (code: string) => code.toLowerCase().replace(/[^0-9a-f]/g, '');
const hashed = (code: string) => createHash('sha256').update(code).digest('hex');

const form = async (c: Context) => c.req.parseBody();

/** Signing in and out, the first account, invites and the admin's page of accounts (SPEC §8.3). */
export function accountRoutes(authFor: AuthFor, setupCode: string | undefined) {
  const library = (c: Context) => authFor(isSecure(c)).auth;
  let signingIn = 0;

  const createUser = (c: Context, { username, password }: z.infer<typeof newUser>, role: 'admin' | 'user', viewerId?: number) =>
    library(c).api.createUser({
      // The library wants an address. Nothing is ever sent to it
      body: { email: `${username}@stralgo.invalid`, password, name: username, role, data: { username, viewerId } },
    });

  const startSession = async (c: Context, { username, password }: z.infer<typeof newUser>) => {
    const { headers } = await library(c).api.signInUsername({ body: { username, password }, returnHeaders: true });
    appendCookies(c, headers);
  };

  const taken = async (username: string) => (await listAccounts()).some((account) => account.username === username);

  /** An active viewer with no account, by slug. */
  const freeViewer = async (slug: unknown) => {
    const claimed = new Set((await listAccounts()).map(({ viewerId }) => viewerId));
    return (await activeViewers()).find((viewer) => viewer.slug === slug && !claimed.has(viewer.id));
  };

  const accountsPage = async (c: Context<AccessEnv>, message?: string, link?: { viewer: string; url: string }) => {
    const accounts = await listAccounts();
    const viewers = await activeViewers();
    const free = viewers.filter((viewer) => !accounts.some(({ viewerId }) => viewerId === viewer.id));
    const invited = await pendingInvites(new Date());
    const me = c.var.principal;
    const nameOf = (viewerId: number | null) => viewers.find((viewer) => viewer.id === viewerId)?.name;
    const options = (list: typeof viewers) => list.map((viewer) => <option value={viewer.slug}>{viewer.name}</option>);
    if (message) c.status(400);
    return c.render(
      <>
        <h1>Accounts</h1>
        {message && <p role="alert">{message}</p>}
        {link && (
          <p role="status">
            Send this to {link.viewer}. It works once, for {INVITE_DAYS} days, and is not shown again:
            <br />
            <input readonly value={link.url} size={60} aria-label="Invite link" />
          </p>
        )}
        <ul>
          {accounts.map((account) => (
            <li>
              <strong>{account.username}</strong>
              {account.role === 'admin' && ' (admin)'}
              {nameOf(account.viewerId) ? `: ${nameOf(account.viewerId)}'s pages` : ''}
              {account.id !== me.userId && (
                <>
                  <form method="post" action="/accounts/password" autocomplete="off">
                    <input type="hidden" name="id" value={account.id} />
                    <NewPassword />
                    <button>Set a new password</button>
                  </form>
                  <form method="post" action="/accounts/remove">
                    <input type="hidden" name="id" value={account.id} />
                    <button>Remove {account.username}</button>
                  </form>
                </>
              )}
            </li>
          ))}
        </ul>
        <h2>Your own pages</h2>
        <p>
          You answer for {nameOf(me.viewerId) ?? 'no viewer'}. You can also open the pages of a viewer who has no
          account.
        </p>
        <form method="post" action="/accounts/viewer">
          <label>
            I am{' '}
            <select name="viewer">
              <option value="">none of the viewers</option>
              {options(viewers.filter((viewer) => free.includes(viewer) || viewer.id === me.viewerId))}
            </select>
          </label>{' '}
          <button>Save</button>
        </form>
        <h2>Add a person</h2>
        {!free.length && <p>Every viewer has an account.</p>}
        {free.length > 0 && (
          <>
            <h3>Send an invite link</h3>
            <form method="post" action="/accounts/invite">
              <select name="viewer" aria-label="Viewer">
                {options(free)}
              </select>{' '}
              <button>Make a link</button>
            </form>
            {invited.map(({ viewerId }) => nameOf(viewerId) && <p>{nameOf(viewerId)} has a link that is not used yet.</p>)}
            <h3>Or create the account yourself</h3>
            <form method="post" action="/accounts" autocomplete="off">
              <label>
                Viewer <select name="viewer">{options(free)}</select>
              </label>
              <label>
                User name <input name="username" autocapitalize="none" autocorrect="off" required minlength={3} maxlength={30} />
              </label>
              <NewPassword />
              <button>Create account</button>
            </form>
          </>
        )}
      </>,
    );
  };

  const done = (c: Context) => c.redirect('/accounts', 303);

  return new Hono<AccessEnv>()
    .get('/setup', async (c) => ((await hasAccounts()) ? c.body(null, 404) : c.html(<SetupPage />)))
    .post('/setup', async (c) => {
      if (await hasAccounts()) return c.body(null, 404);
      const body = await form(c);
      const code = typeof body.code === 'string' ? bare(body.code) : '';
      if (!setupCode || !matchesToken(code, bare(setupCode))) {
        return c.html(<SetupPage message="That is not the code in the log." />, 403);
      }
      const user = newUser.safeParse(body);
      if (!user.success) return c.html(<SetupPage message={RULES} />, 400);
      try {
        await createUser(c, user.data, 'admin');
      } catch (error) {
        // Of two at once, the database lets one be the admin
        if (await hasAccounts()) return c.body(null, 404);
        throw error;
      }
      await startSession(c, user.data);
      return done(c);
    })
    .get('/sign-in', async (c) => {
      if (!(await hasAccounts())) return c.redirect('/setup', 303);
      return c.html(<SignInPage next={safeNext(c.req.query('next'))} />);
    })
    .post('/sign-in', async (c) => {
      const parsed = signIn.safeParse(await form(c));
      const next = safeNext(parsed.data?.next);
      const wrong = () => c.html(<SignInPage next={next} message="Wrong user name or password." />, 401);
      if (!parsed.success) return wrong();
      const tooMany = () => c.html(<SignInPage next={next} message="Too many attempts. Wait a minute and try again." />, 429);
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
      return c.redirect(next, 303);
    })
    .get('/invite', (c) => c.html(<InvitePage />))
    .post('/invite', async (c) => {
      const body = await form(c);
      const code = typeof body.code === 'string' ? body.code : '';
      const again = (message: string) => c.html(<InvitePage code={code} message={message} />, 400);
      const gone = () => again('This link has been used or has expired. Ask for a new one.');
      const user = newUser.safeParse(body);
      if (!user.success) return again(RULES);
      const invite = await takeInvite(hashed(code), new Date());
      if (!invite) return gone();
      // Only for the holder of a live invite: nobody else learns which user names exist
      if (await taken(user.data.username)) {
        await restoreInvite(invite);
        return again('That user name is taken.');
      }
      try {
        await createUser(c, user.data, 'user', invite.viewerId);
      } catch (error) {
        await restoreInvite(invite);
        // The user name or the viewer went to another account meanwhile
        if (error instanceof APIError || (await listAccounts()).some(({ viewerId }) => viewerId === invite.viewerId)) {
          return gone();
        }
        throw error;
      }
      await startSession(c, user.data);
      return c.redirect('/', 303);
    })
    .post('/sign-out', async (c) => {
      const { headers } = await library(c).api.signOut({ headers: sessionHeaders(c), returnHeaders: true });
      appendCookies(c, headers);
      return c.redirect('/sign-in', 303);
    })
    .post('/sign-out-everywhere', async (c) => {
      const headers = sessionHeaders(c);
      await library(c).api.revokeSessions({ headers });
      appendCookies(c, (await library(c).api.signOut({ headers, returnHeaders: true })).headers);
      return c.redirect('/sign-in', 303);
    })
    .get('/accounts', (c) => accountsPage(c))
    .post('/accounts', async (c) => {
      const body = await form(c);
      const user = newUser.safeParse(body);
      if (!user.success) return accountsPage(c, RULES);
      const viewer = await freeViewer(body.viewer);
      if (!viewer) return accountsPage(c, 'That viewer has an account.');
      if (await taken(user.data.username)) return accountsPage(c, 'That user name is taken.');
      await createUser(c, user.data, 'user', viewer.id);
      await dropInvite(viewer.id);
      return done(c);
    })
    .post('/accounts/invite', async (c) => {
      const viewer = await freeViewer((await form(c)).viewer);
      if (!viewer) return accountsPage(c, 'That viewer has an account.');
      const code = randomBytes(32).toString('base64url');
      await saveInvite(hashed(code), viewer.id, new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000));
      // The address the admin is on is the one the link is for
      const origin = URL.parse(c.req.header('origin') ?? '')?.origin ?? new URL(c.req.url).origin;
      return accountsPage(c, undefined, { viewer: viewer.name, url: `${origin}/invite#${code}` });
    })
    .post('/accounts/password', async (c) => {
      const parsed = id.extend({ password: newUser.shape.password }).safeParse(await form(c));
      // The admin's own is changed by a command on the server
      if (!parsed.success || parsed.data.id === c.var.principal.userId) return accountsPage(c, RULES);
      const { id: userId, password } = parsed.data;
      const headers = sessionHeaders(c);
      await library(c).api.setUserPassword({ body: { userId, newPassword: password }, headers });
      await library(c).api.revokeUserSessions({ body: { userId }, headers });
      return done(c);
    })
    .post('/accounts/remove', async (c) => {
      const parsed = id.safeParse(await form(c));
      if (!parsed.success || parsed.data.id === c.var.principal.userId) return accountsPage(c, 'That account cannot be removed.');
      await library(c).api.removeUser({ body: { userId: parsed.data.id }, headers: sessionHeaders(c) });
      return done(c);
    })
    .post('/accounts/viewer', async (c) => {
      const slug = (await form(c)).viewer;
      const viewer = (await activeViewers()).find((one) => one.slug === slug);
      if (slug !== '' && !viewer) return accountsPage(c, 'No such viewer.');
      const { userId, viewerId } = c.var.principal;
      if (viewer && viewer.id !== viewerId && !(await setAccountViewer(userId, viewer.id))) {
        return accountsPage(c, 'That viewer has an account.');
      }
      if (viewer) await dropInvite(viewer.id);
      else await setAccountViewer(userId, null);
      return done(c);
    });
}
