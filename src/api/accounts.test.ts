import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { createAuth } from '../auth/auth.js';
import { authSecret, createAccount, password, sessionCookie } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { listAccounts, saveInvite } from '../db/accounts.js';
import { activeViewers } from '../db/labels.js';
import { credentials, invites, sessions, users } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { adminPassword } from '../jobs/admin-password.js';
import { newSetupCode } from './accounts.js';
import { accountsSchema } from './schema/accounts.js';
import { instanceDb } from '../db/index.js';

const db = useTestDb();

const token = 'a'.repeat(64);
const viewers = [
  { slug: 'alex', name: 'Alex' },
  { slug: 'sam', name: 'Sam' },
];
const config = configSchema.parse({ viewers, region: 'GB' });
let lines: string[];
let ids: Map<string, number>;
let address = 0;
/** A caller of its own for the limit. */
const caller = () => `192.0.2.${++address}`;

const appWith = (setupCode?: string) => createApp({ token, config, authSecret, setupCode });
type App = ReturnType<typeof createApp>;

const post = (app: App, path: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  app.request(`/api${path}`, {
    method: 'POST',
    headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(fields),
  });
/** Where a form that worked says to go. */
const to = async (response: Response) => `${response.status} ${((await response.json()) as { next: string }).next}`;

const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';', 1)[0])
    .join('; ');

const signIn = (app: App, username: string, secret = password, headers: Record<string, string> = {}, next = '/') =>
  post(app, '/sign-in', { username, password: secret, next }, headers);

beforeEach(async () => {
  lines = [];
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...said) => void lines.push(said.join(' ')));
  }
  await ensureViewers(db, config);
  ids = new Map((await activeViewers(db)).map(({ slug, id }) => [slug, id]));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('the first account (AC1)', () => {
  const code = newSetupCode();
  const first = { username: 'boss', password, code };

  it('sends a first visitor to the form, which names no viewer', async () => {
    const app = appWith(code);
    for (const path of ['/', '/rows', '/rate/alex', '/sign-in']) {
      const response = await app.request(path);
      expect(`${response.status} ${response.headers.get('location')}`).toBe('303 /setup');
    }
    const html = await (await app.request('/setup')).text();
    expect(html).not.toContain('Alex');
    expect(html).not.toContain(code);
  });

  it('refuses a wrong code and makes nothing', async () => {
    const app = appWith(code);
    for (const wrong of ['', 'nonsense', newSetupCode()]) {
      expect((await post(app, '/setup', { ...first, code: wrong })).status).toBe(403);
    }
    expect(await listAccounts(db)).toEqual([]);
  });

  it('refuses every code when the app made none', async () => {
    expect((await post(appWith(), '/setup', { ...first, code: '' })).status).toBe(403);
    expect(await listAccounts(db)).toEqual([]);
  });

  it('takes the code, typed without its dashes, and signs the admin in', async () => {
    const app = appWith(code);
    const response = await post(app, '/setup', { ...first, code: code.replaceAll('-', '').toUpperCase() });

    expect(await to(response)).toBe('200 /start');
    expect((await app.request('/stats', { headers: { cookie: cookieOf(response) } })).status).toBe(200);
    expect(await listAccounts(db)).toMatchObject([{ username: 'boss', role: 'admin', viewerId: null }]);
  });

  it('is gone for good once an account exists: the used code and the form are refused', async () => {
    const app = appWith(code);
    await post(app, '/setup', first);

    expect((await app.request('/setup')).status).toBe(404);
    expect((await post(app, '/setup', { ...first, username: 'other' })).status).toBe(404);
    expect((await post(appWith(newSetupCode()), '/setup', first)).status).toBe(404);
    expect(await listAccounts(db)).toHaveLength(1);
  });

  it('makes one admin of two requests at the same moment', async () => {
    const app = appWith(code);
    const responses = await Promise.all(['one', 'two'].map((username) => post(app, '/setup', { ...first, username })));

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 404]);
    expect(await listAccounts(db)).toHaveLength(1);
    expect(await db.select().from(credentials)).toHaveLength(1);
  });

  it('keeps the way open over a restart, with the new code', async () => {
    const [before, after] = [newSetupCode(), newSetupCode()];
    appWith(before);
    const app = appWith(after);

    expect((await post(app, '/setup', { ...first, code: before })).status).toBe(403);
    expect((await post(app, '/setup', { ...first, code: after })).status).toBe(200);
  });

  it('shows what a user name and a password need', async () => {
    const app = appWith(code);
    for (const bad of [{ username: 'a' }, { username: 'two words' }, { username: '.boss' }, { username: 'boss.' }, { username: 'bo..ss' }, { password: 'short' }]) {
      expect((await post(app, '/setup', { ...first, ...bad })).status).toBe(400);
    }
    expect(await listAccounts(db)).toEqual([]);
  });
});

describe('registration (AC2)', () => {
  const invite = async (app: App, viewer = 'alex') => {
    const cookie = await sessionCookie('boss');
    const response = await post(app, '/accounts/invite', { viewer }, { cookie, origin: 'https://home.example' });
    expect(response.status).toBe(200);
    const { url } = (await response.json()) as { url: string };
    return /^https:\/\/home\.example\/invite#([\w-]+)$/.exec(url)![1]!;
  };
  const accept = (app: App, code: string, username: string, more: Record<string, string> = {}) =>
    post(app, '/invite', { code, username, password, ...more });

  beforeEach(async () => {
    await createAccount('boss', 'admin');
  });

  it('is refused by the library’s own sign-up route, which the app does not serve either', async () => {
    const { auth, origin } = createAuth(authSecret)(false);
    const body = JSON.stringify({ email: 'x@example.com', password, name: 'x', username: 'stranger' });
    const direct = await auth.handler(
      new Request(`${origin}/api/auth/sign-up/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body }),
    );
    expect(direct.status).toBe(400);
    expect(await direct.text()).toContain('EMAIL_PASSWORD_SIGN_UP_DISABLED');
    await expect(auth.api.signUpEmail({ body: JSON.parse(body) })).rejects.toThrow('sign up is not enabled');

    const app = appWith();
    for (const path of ['/api/auth/sign-up/email', '/api/auth/admin/create-user', '/api/auth/sign-in/username', '/sign-up']) {
      const response = await app.request(path, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' }, body });
      expect(response.status, path).toBe(404);
    }
    expect(await listAccounts(db)).toHaveLength(1);
  });

  it('lets an invite make one account, for the viewer it names, once', async () => {
    const app = appWith();
    const code = await invite(app, 'alex');
    // What the form sends beyond its fields changes nothing
    const response = await accept(app, code, 'Alex', { viewer: 'sam', viewerId: String(ids.get('sam')), role: 'admin' });

    expect(await to(response)).toBe('200 /');
    expect((await app.request('/rate/alex', { headers: { cookie: cookieOf(response) } })).status).toBe(200);
    expect((await app.request('/rate/sam', { headers: { cookie: cookieOf(response) } })).status).toBe(403);
    expect((await listAccounts(db))[1]).toMatchObject({ username: 'alex', role: 'user', viewerId: ids.get('alex') });

    const again = await accept(app, code, 'second');
    expect(again.status).toBe(400);
    expect(await again.text()).toContain('has been used or has expired');
    expect(await listAccounts(db)).toHaveLength(2);
  });

  it('gives one account to two who use it at once', async () => {
    const app = appWith();
    const code = await invite(app);
    const responses = await Promise.all(['one', 'two'].map((username) => accept(app, code, username)));

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 400]);
    expect(await listAccounts(db)).toHaveLength(2);
  });

  it('refuses an invite after it expired, a made-up one and one replaced by a newer', async () => {
    const app = appWith();
    const old = await invite(app);
    const code = await invite(app);
    expect((await accept(app, old, 'late')).status).toBe(400);
    expect((await accept(app, 'made-up', 'late')).status).toBe(400);
    await db.update(invites).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await accept(app, code, 'late')).status).toBe(400);
    expect(await listAccounts(db)).toHaveLength(1);
  });

  it('keeps the invite when the user name is taken', async () => {
    const app = appWith();
    const code = await invite(app);
    expect(await (await accept(app, code, 'boss')).text()).toContain('That user name is taken');
    expect((await accept(app, code, 'alex')).status).toBe(200);
  });

  it('tells nobody without an invite which user names exist', async () => {
    const app = appWith();
    const [known, unknown] = await Promise.all(['boss', 'nobody'].map(async (name) => (await accept(app, 'made-up', name)).text()));
    expect(known).toBe(unknown);
  });

  it('makes no invite or account for a viewer who has one', async () => {
    const app = appWith();
    await createAccount('alex', 'user', ids.get('alex'));
    const cookie = await sessionCookie('boss');

    expect((await post(app, '/accounts/invite', { viewer: 'alex' }, { cookie })).status).toBe(400);
    expect((await post(app, '/accounts', { viewer: 'alex', username: 'again', password }, { cookie })).status).toBe(400);
    expect(await listAccounts(db)).toHaveLength(2);
  });

  it('keeps a hash of the code alone', async () => {
    const code = await invite(appWith());
    const [row] = await db.select().from(invites);
    expect(row!.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(code);
    expect(lines.join('\n')).not.toContain(code);
  });
});

describe('the admin’s page of accounts', () => {
  let app: App;
  let cookie: string;
  beforeEach(async () => {
    await createAccount('boss', 'admin');
    app = appWith();
    cookie = await sessionCookie('boss');
  });
  const asAdmin = (path: string, fields: Record<string, string>) => post(app, path, fields, { cookie });
  const idOf = async (username: string) => (await listAccounts(db)).find((account) => account.username === username)!.id;

  it('creates an account for a viewer, drops their invite, sets a new password and removes it', async () => {
    await saveInvite(db, '0'.repeat(64), ids.get('sam')!, new Date(Date.now() + 1000));
    expect((await asAdmin('/accounts', { viewer: 'sam', username: 'Sam', password })).status).toBe(204);
    expect(await db.select().from(invites)).toEqual([]);
    const theirs = await sessionCookie('sam');

    expect((await asAdmin('/accounts/password', { id: await idOf('sam'), password: 'another long one' })).status).toBe(204);
    expect((await app.request('/', { headers: { cookie: theirs } })).status).toBe(303);
    expect((await signIn(app, 'sam', password, { 'x-forwarded-for': caller() })).status).toBe(401);
    expect((await signIn(app, 'sam', 'another long one', { 'x-forwarded-for': caller() })).status).toBe(200);

    expect((await asAdmin('/accounts/remove', { id: await idOf('sam') })).status).toBe(204);
    expect((await listAccounts(db)).map(({ username }) => username)).toEqual(['boss']);
    expect(await db.select().from(sessions)).toHaveLength(1);
  });

  it('says who lets the admin answer for them', async () => {
    await createAccount('sam', 'user', ids.get('sam'));
    const read = async () => {
      const found = accountsSchema.parse(await (await app.request('/api/accounts', { headers: { cookie } })).json());
      return found.accounts.map(({ username, letsAnswer }) => [username, letsAnswer]);
    };
    expect(await read()).toEqual([['boss', undefined], ['sam', undefined]]);
    await db.update(users).set({ adminMayAnswer: true }).where(eq(users.username, 'sam'));
    expect(await read()).toEqual([['boss', undefined], ['sam', true]]);
  });

  it('does not change or remove the admin’s own account', async () => {
    const id = await idOf('boss');
    expect((await asAdmin('/accounts/password', { id, password: 'another long one' })).status).toBe(400);
    expect((await asAdmin('/accounts/remove', { id })).status).toBe(400);
    expect(await listAccounts(db)).toHaveLength(1);
  });

  it('sets which viewer the admin is, if no account has them', async () => {
    await createAccount('sam', 'user', ids.get('sam'));
    expect((await asAdmin('/accounts/viewer', { viewer: 'sam' })).status).toBe(400);
    expect((await asAdmin('/accounts/viewer', { viewer: 'alex' })).status).toBe(204);
    expect((await asAdmin('/accounts/viewer', { viewer: 'alex' })).status).toBe(204);
    expect((await listAccounts(db))[0]!.viewerId).toBe(ids.get('alex'));
    expect((await asAdmin('/accounts/viewer', { viewer: '' })).status).toBe(204);
    expect((await listAccounts(db))[0]!.viewerId).toBeNull();
  });

  it('has a command for its own lost password, which signs it out everywhere', async () => {
    vi.stubEnv('AUTH_SECRET', authSecret);
    await expect(adminPassword(db, async () => 'short')).rejects.toThrow('Nothing was changed');
    await adminPassword(db, async () => 'a brand new password');

    expect((await app.request('/', { headers: { cookie } })).status).toBe(303);
    expect((await signIn(app, 'boss', password, { 'x-forwarded-for': caller() })).status).toBe(401);
    expect((await signIn(app, 'boss', 'a brand new password', { 'x-forwarded-for': caller() })).status).toBe(200);
    expect(lines.join('\n')).not.toContain('a brand new password');
  });
});

describe('the usual attacks (AC6)', () => {
  let app: App;
  beforeEach(async () => {
    await createAccount('boss', 'admin');
    app = appWith();
  });

  it('refuses a write from another site, whatever the session', async () => {
    // Off, the writes of several households are not there to refuse one
    vi.stubEnv('SEVERAL_HOUSEHOLDS', 'true');
    const cookie = await sessionCookie('boss');
    const writes = app.routes.filter(({ method }) => method === 'POST').map(({ path }) => path.replace(':viewer', 'alex'));
    expect(writes.length).toBeGreaterThan(10);
    const foreign: Record<string, string>[] = [
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-site' },
      { origin: 'https://evil.example' },
      { origin: 'null' },
      {},
    ];
    for (const path of writes) {
      for (const headers of foreign) {
        for (const type of ['application/x-www-form-urlencoded', 'application/json', 'text/plain']) {
          const response = await app.request(path, {
            method: 'POST',
            headers: { cookie, 'content-type': type, ...headers },
            body: 'viewer=alex',
          });
          expect(response.status, `${path} ${JSON.stringify(headers)}`).toBe(403);
        }
      }
    }
    // A browser with no `Sec-Fetch-Site` says where it is from
    const own = await app.request('/api/sign-out', { method: 'POST', headers: { cookie, origin: 'http://localhost' } });
    expect(own.status).toBe(200);
  });

  it('limits sign-in attempts, whatever a caller puts in front of the proxy’s address', async () => {
    const proxy = caller();
    const attempt = (n: number, secret: string) => signIn(app, 'boss', secret, { 'x-forwarded-for': `198.51.100.${n}, ${proxy}` });
    for (let n = 1; n <= 5; n++) expect((await attempt(n, 'wrong password')).status).toBe(401);
    // The right password too: nothing tells a guess that was right
    for (const secret of ['wrong password', password]) {
      const refused = await attempt(9, secret);
      expect(refused.status).toBe(429);
      expect(refused.headers.getSetCookie()).toEqual([]);
    }
    expect((await signIn(app, 'boss', password, { 'x-forwarded-for': caller() })).status).toBe(200);
  });

  it('checks few passwords at once, from however many addresses', async () => {
    const answers = await Promise.all(Array.from({ length: 20 }, () => signIn(app, 'boss', 'wrong password', { 'x-forwarded-for': caller() })));
    expect(answers.filter(({ status }) => status === 401)).toHaveLength(3);
    expect(answers.filter(({ status }) => status === 429)).toHaveLength(17);
    expect((await signIn(app, 'boss', password, { 'x-forwarded-for': caller() })).status).toBe(200);
  });

  it('reads no large body, with a length or without one', async () => {
    const large = 'x'.repeat(300 * 1024);
    for (const path of ['/api/sign-in', '/api/invite']) {
      const send = (body: string | ReadableStream, headers: Record<string, string>) =>
        app.request(path, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin', ...headers }, body, duplex: 'half' } as RequestInit);
      expect((await send(large, { 'content-length': String(large.length) })).status).toBe(413);
      expect((await send(new Blob([large]).stream(), { 'transfer-encoding': 'chunked' })).status).toBe(413);
    }
  });

  it('keeps a session and a password out of the log when the database fails', async () => {
    const cookie = await sessionCookie('boss');
    await instanceDb().execute(sql`alter table sessions rename to sessions_gone`);
    try {
      expect((await app.request('/', { headers: { cookie } })).status).toBe(500);
      expect((await signIn(app, 'boss', password, { 'x-forwarded-for': caller() })).status).toBe(500);
    } finally {
      await instanceDb().execute(sql`alter table sessions_gone rename to sessions`);
    }
    const log = lines.join('\n');
    expect(log).toContain('Request failed');
    expect(log).not.toContain('params');
    expect(log).not.toContain(cookie.split('=')[1]!.split('.')[0]);
    expect(log).not.toContain(password);
  });

  it('says the same of a wrong user name and a wrong password', async () => {
    const answers = [];
    for (const [username, secret] of [
      ['boss', 'wrong password'],
      ['nobody', 'wrong password'],
      ['no', 'wrong password'],
      ['b o s s', password],
    ] as const) {
      const response = await signIn(app, username, secret, { 'x-forwarded-for': caller() });
      answers.push(`${response.status} ${await response.text()}`);
    }
    expect(new Set(answers).size).toBe(1);
  });

  it('refuses a session after signing out', async () => {
    const cookie = await sessionCookie('boss');
    const other = await sessionCookie('boss');
    const out = await post(app, '/sign-out', {}, { cookie });

    expect(out.headers.getSetCookie().join()).toContain('stralgo.session_token=; Max-Age=0');
    expect((await app.request('/', { headers: { cookie } })).status).toBe(303);
    expect((await app.request('/', { headers: { cookie: other } })).status).toBe(200);
  });

  it('refuses every session after signing out everywhere', async () => {
    const cookie = await sessionCookie('boss');
    const other = await sessionCookie('boss');
    await post(app, '/sign-out-everywhere', {}, { cookie });

    for (const stale of [cookie, other]) expect((await app.request('/', { headers: { cookie: stale } })).status).toBe(303);
    expect(await db.select().from(sessions)).toEqual([]);
  });

  it('refuses an expired session and a forged cookie', async () => {
    const cookie = await sessionCookie('boss');
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await app.request('/', { headers: { cookie } })).status).toBe(303);
    for (const forged of ['stralgo.session_token=abc', 'stralgo.session_token=abc.def']) {
      expect((await app.request('/', { headers: { cookie: forged } })).status).toBe(303);
    }
  });

  it.each(['//evil.example', 'https://evil.example', '/\\evil.example', `/\t/evil.example`])('goes home, not to %j', async (next) => {
    const response = await signIn(app, 'boss', password, { 'x-forwarded-for': caller() }, next);
    expect(await to(response)).toBe('200 /');
  });

  it('goes to the page that was asked for', async () => {
    const response = await signIn(app, 'boss', password, { 'x-forwarded-for': caller() }, '/rows');
    expect(await to(response)).toBe('200 /rows');
  });

  it('keeps a long session, renewed by use, in a cookie no script and no other site can use', async () => {
    const flags = async (url: string) => {
      const response = await app.request(url, {
        method: 'POST',
        headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-forwarded-for': caller() },
        body: JSON.stringify({ username: 'boss', password }),
      });
      return response.headers.get('set-cookie')!.replace(/=[^;]+;/, '=<value>;');
    };
    expect(await flags('https://home.example/api/sign-in')).toBe(
      '__Secure-stralgo.session_token=<value>; Max-Age=7776000; Path=/; HttpOnly; Secure; SameSite=Lax',
    );
    // Behind a proxy that asks the app as localhost, too
    expect(await flags('http://localhost/api/sign-in')).toContain('Secure');

    const local = await post(app, '/sign-in', { username: 'boss', password });
    expect(local.headers.get('set-cookie')).not.toContain('Secure');
    expect(local.headers.get('set-cookie')).toContain('HttpOnly');

    await db.update(sessions).set({ updatedAt: new Date(0), expiresAt: new Date(Date.now() + 60_000) });
    const renewed = await app.request('/', { headers: { cookie: cookieOf(local) } });
    expect(renewed.headers.get('set-cookie')).toContain('Max-Age=7776000');
  });

  it('logs no password, session, invite or token', async () => {
    const response = await signIn(app, 'boss', password, { 'x-forwarded-for': caller() });
    await signIn(app, 'boss', 'a wrong guess here', { 'x-forwarded-for': caller() });
    await app.request(`/${token}/admin/rate/alex?x=${token}`);
    await app.request(`/sign-in?next=/${token}`);
    await app.request(`/invite/secret-code-in-a-path`);
    const [{ token: session } = { token: '' }] = await db.select().from(sessions).where(eq(sessions.userId, (await db.select().from(users))[0]!.id));
    const log = lines.join('\n');

    expect(response.status).toBe(200);
    expect(log).toContain('POST /api/sign-in 200');
    expect(log).toContain('GET /<token>/admin/rate/alex 303');
    for (const secret of [password, 'a wrong guess here', session, token, 'secret-code', cookieOf(response)]) {
      expect(log).not.toContain(secret);
    }
  });
});

describe('an old page address (AC5)', () => {
  const old = 'f'.repeat(64);
  const open = async (path: string) => {
    const response = await appWith().request(path);
    return { response, to: `${response.status} ${response.headers.get('location')}` };
  };

  it.each([
    [`/${token}/admin`, '/'],
    [`/${token}/admin/`, '/'],
    [`/${token}/admin/rate/alex`, '/rate/alex'],
    [`/${token}/admin/dismiss?q=first+film`, '/dismiss?q=first+film'],
    // A link saved before the token was changed still works
    [`/${old}/admin/tastes/sam`, '/tastes/sam'],
    [`/${token}/admin//evil.example`, '/'],
    [`/${token}/admin/%2F%2Fevil.example`, '/%2F%2Fevil.example'],
    [`/${token}/admin/rate/alex?next=${token}`, '/'],
    [`/${old}/admin/rate/${old}`, '/'],
  ])('%s leads to %s, without the token and without a referrer', async (path, to) => {
    const { response, to: went } = await open(path);
    expect(went).toBe(`303 ${to}`);
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(went).not.toContain(token);
  });

  it('is not one without a token’s shape', async () => {
    for (const path of ['/short/admin/rate/alex', `/${'g'.repeat(64)}/admin/`]) {
      expect((await open(path)).response.status).toBe(404);
    }
  });

  it('takes no write', async () => {
    const app = appWith();
    for (const path of [`/${token}/admin/rate/alex`, `/${token}/admin/dismiss`]) {
      expect((await post(app, path, {})).status).toBe(404);
    }
  });

  it('asks who is there, then goes on to the page it named', async () => {
    await createAccount('boss', 'admin');
    const app = appWith();
    const first = await app.request(`/${token}/admin/rate/alex`);
    const second = await app.request(first.headers.get('location')!);
    expect(second.headers.get('location')).toBe('/sign-in?next=%2Frate%2Falex');
    const proxied = { 'x-forwarded-for': caller() };
    const signed = await signIn(app, 'boss', password, proxied, '/rate/alex');
    expect(await to(signed)).toBe('200 /rate/alex');
    expect((await app.request('/rate/alex', { headers: { ...proxied, cookie: cookieOf(signed) } })).status).toBe(200);
  });
});

describe('the database', () => {
  it('holds one admin, one account to a viewer and one invite to a viewer', async () => {
    await createAccount('boss', 'admin');
    await createAccount('alex', 'user', ids.get('alex'));
    const row = (over: Partial<typeof users.$inferInsert>) => ({ id: 'x', name: 'x', email: 'x@x', username: 'x', ...over });

    await expect(db.insert(users).values(row({ role: 'admin' }))).rejects.toMatchObject({ cause: { constraint: 'users_one_admin_of_household' } });
    await expect(db.insert(users).values(row({ viewerId: ids.get('alex') }))).rejects.toMatchObject({
      cause: { constraint: 'users_viewer_id_unique' },
    });
    await expect(db.insert(users).values(row({ username: 'boss' }))).rejects.toMatchObject({
      cause: { constraint: 'users_username_unique' },
    });
    await db.insert(users).values(row({ viewerId: ids.get('sam') }));
    const invite = { viewerId: ids.get('sam')!, expiresAt: new Date() };
    await db.insert(invites).values({ ...invite, codeHash: 'one' });
    await expect(db.insert(invites).values({ ...invite, codeHash: 'two' })).rejects.toMatchObject({
      cause: { constraint: 'invites_viewer_id_unique' },
    });
  });
});
