import { writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie, signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { activeViewers } from '../db/labels.js';
import { loadOpinion } from '../db/opinions.js';
import { traktApplication } from '../db/settings.js';
import { householdSettings, jobRequests, outsideSources, titleOpinions, titles, traktConnections, users } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { outside } from '../jobs/outside.js';
import { SECRETS, standInTrakt } from '../sources/test-trakt.js';
import type { outsidePageSchema } from './schema/outside.js';
import type { settingsPageSchema } from './schema/settings.js';
import { instanceDb } from '../db/index.js';

const db = useTestDb();

const viewers = [
  { slug: 'alex', name: 'Alex' },
  { slug: 'sam', name: 'Sam' },
];
let trakt: ReturnType<typeof standInTrakt>;
let said: string[];

beforeEach(async () => {
  said = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.join(' ')));
  }
  const path = join(await mkdtemp(join(tmpdir(), 'stralgo-trakt-')), 'config.json');
  writeFileSync(path, JSON.stringify({ viewers, region: 'GB' }));
  vi.stubEnv('CONFIG_PATH', path);
  vi.stubEnv('AUTH_SECRET', authSecret);
  vi.stubEnv('TRAKT_CLIENT_ID', 'client-id');
  vi.stubEnv('TRAKT_CLIENT_SECRET', SECRETS.clientSecret);
  trakt = standInTrakt();
  vi.stubGlobal('fetch', trakt.fetch);
  await ensureViewers(db, { viewers });
});

function app() {
  const hono = signedInApp({ token: 'c'.repeat(64), config: configSchema.parse({ viewers, region: 'GB' }) });
  // Every reply is kept, to be searched for secrets
  const request = async (path: string, init?: RequestInit) => {
    const response = await hono.request(path, init);
    said.push(await response.clone().text());
    return response;
  };
  const send = async (name: string, slug = 'alex') => {
    const response = await request(`/api/outside/${slug}/trakt/${name}`, { method: 'POST' });
    return [response.status, response.status === 204 ? null : await response.json().catch(() => null)];
  };
  const post = async (path: string, body: unknown = {}, origin = ORIGIN) => {
    const response = await request(path, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return [response.status, await response.json().catch(() => null)] as [number, { url: string; error: string; slug: string }];
  };
  return {
    send,
    save: (body: unknown) => post('/api/settings', body),
    held: async () => (await (await request('/api/settings')).json()) as z.infer<typeof settingsPageSchema>,
    authorize: (slug = 'alex', origin = ORIGIN) => post(`/api/outside/${slug}/trakt/authorize`, {}, origin),
    back: (body: unknown) => post('/api/outside/trakt/return', body),
    page: async (slug = 'alex') => (await (await request(`/api/outside/${slug}`)).json()) as z.infer<typeof outsidePageSchema>,
  };
}

const stored = async () => [await db.$count(outsideSources), await db.$count(traktConnections)];
const noSecrets = () => {
  for (const secret of [SECRETS.device, SECRETS.clientSecret, ...trakt.given]) expect(said.join('\n')).not.toContain(secret);
};
const ORIGIN = 'https://stralgo.example';
const gone = [409, { error: 'This sign-in has run out. Start again.' }];
const stateOf = (url: string) => new URL(url).searchParams.get('state')!;
const code = { code: 'ABCD1234', url: 'https://auth.trakt.tv/activate', every: 1 };

describe('connecting Trakt', () => {
  it('gives a code, waits, and then makes the source and its connection', async () => {
    const { send, page } = app();
    expect(await send('connect')).toEqual([200, code]);
    expect((await page()).trakt).toEqual({ setUp: true, account: null, attempt: code });
    expect((await page('sam')).trakt.attempt).toBeNull();
    expect(await send('check')).toEqual([200, { state: 'waiting' }]);
    expect(await stored()).toEqual([0, 0]);
    trakt.device = 'done';
    expect(await send('check')).toEqual([200, { state: 'connected' }]);
    // Sent twice, answered twice
    expect(await send('check')).toEqual([200, { state: 'connected' }]);
    expect(await stored()).toEqual([1, 1]);
    expect((await db.select().from(jobRequests)).map((row) => row.jobName)).toEqual(['outside']);
    const after = await page();
    expect(after.trakt).toEqual({ setUp: true, account: { sourceId: after.sources[0]!.id, name: 'alex-at-trakt', signInAgain: false }, attempt: null });
    expect(await send('connect')).toEqual([409, { error: 'Trakt is connected already.' }]);
    noSecrets();
  });

  it.each([
    ['refused', 'Trakt was told no. Nothing was connected.'],
    ['expired', 'The code has run out. Start again.'],
  ] as const)('says so when the code is %s, and stores nothing', async (state, error) => {
    const { send, page } = app();
    await send('connect');
    trakt.device = state;
    expect(await send('check')).toEqual([409, { error }]);
    expect(await stored()).toEqual([0, 0]);
    expect((await page()).trakt.attempt).toBeNull();
    noSecrets();
  });

  it('asks Trakt no more often than it says, however often the page asks', async () => {
    trakt.interval = 5;
    const { send } = app();
    expect(await send('connect')).toEqual([200, { ...code, every: 5 }]);
    trakt.device = 'done';
    expect(await send('check')).toEqual([200, { state: 'waiting' }]);
    expect(trakt.paths()).toEqual(['/oauth/device/code']);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 5000);
    expect(await Promise.all([send('check'), send('check')])).toEqual([
      [200, { state: 'connected' }],
      [200, { state: 'connected' }],
    ]);
    expect(trakt.paths().filter((path) => path === '/oauth/device/token')).toHaveLength(1);
  });

  it('gives a second connect the same code, and says after a restart that it has run out', async () => {
    const { send } = app();
    expect(await Promise.all([send('connect'), send('connect')])).toEqual([[200, code], [200, code]]);
    expect(trakt.calls).toHaveLength(1);
    const restarted = app();
    expect(await restarted.send('check')).toEqual([409, { error: 'The code has run out. Start again.' }]);
    expect((await restarted.page()).trakt.attempt).toBeNull();
  });

  it('connects two viewers at once, each to their own account', async () => {
    const { send } = app();
    trakt.add('sam-at-trakt');
    await Promise.all([send('connect', 'alex'), send('connect', 'sam')]);
    trakt.device = 'done';
    expect(await send('check', 'alex')).toEqual([200, { state: 'connected' }]);
    trakt.signsIn = 'sam-at-trakt';
    expect(await send('check', 'sam')).toEqual([200, { state: 'connected' }]);
    expect((await db.select().from(outsideSources)).map(({ name }) => name).sort()).toEqual(['alex-at-trakt', 'sam-at-trakt']);
  });

  it('shows no secret of a reply it cannot read, or of a write that is refused', async () => {
    const { send } = app();
    await send('connect');
    vi.stubGlobal('fetch', async () => Response.json({ access_token: 'access-unread', refresh_token: ['refresh-unread'], expires_in: 'soon' }));
    expect((await send('check'))[0]).toBe(500);
    expect(said.join('\n')).toMatch('answered in another shape');
    expect(said.join('\n')).not.toMatch('unread');

    vi.stubGlobal('fetch', trakt.fetch);
    trakt.device = 'done';
    await instanceDb().execute(sql`alter table trakt_connections add constraint refuses_all check (false)`);
    try {
      expect((await send('check'))[0]).toBe(500);
    } finally {
      await instanceDb().execute(sql`alter table trakt_connections drop constraint refuses_all`);
    }
    expect(said.join('\n')).toMatch('refuses_all');
    expect(await stored()).toEqual([0, 0]);
    // The tokens are given once, and were kept: the next check stores them
    expect(await send('check')).toEqual([200, { state: 'connected' }]);
    expect(trakt.paths().filter((path) => path === '/oauth/device/token')).toHaveLength(1);
    noSecrets();
  });

  it('forgets a cancelled code', async () => {
    const { send } = app();
    await send('connect');
    expect(await send('cancel')).toEqual([204, null]);
    trakt.device = 'done';
    expect((await send('check'))[0]).toBe(409);
    expect(await stored()).toEqual([0, 0]);
  });

  it('signs the same account in again, and refuses another', async () => {
    const { send } = app();
    trakt.device = 'done';
    await send('connect');
    await send('check');
    await db.update(traktConnections).set({ signInAgainSince: new Date() });
    trakt.add('someone-else');
    trakt.signsIn = 'someone-else';
    await send('connect');
    expect(await send('check')).toEqual([409, { error: 'Another Trakt account is connected here. Disconnect it first.' }]);
    trakt.signsIn = 'alex-at-trakt';
    await send('connect');
    expect(await send('check')).toEqual([200, { state: 'connected' }]);
    expect((await db.select().from(traktConnections))[0]!.signInAgainSince).toBeNull();
    expect(await stored()).toEqual([1, 1]);
    noSecrets();
  });

  it('disconnects: the source and its connection go', async () => {
    const { send } = app();
    expect((await send('disconnect'))[0]).toBe(404);
    trakt.device = 'done';
    await send('connect');
    await send('check');
    expect((await send('disconnect', 'sam'))[0]).toBe(404);
    expect(await send('disconnect')).toEqual([204, null]);
    expect(await stored()).toEqual([0, 0]);
  });

  it('brings back on disconnecting the answer a Trakt rating replaced', async () => {
    const titleId = 'tt9900001';
    const viewerId = (await activeViewers(db))[0]!.id;
    await db.insert(titles).values({ imdbId: titleId, name: 'A Film', type: 'movie' });
    const at = new Date('2024-05-01T00:00:00Z');
    await db.transaction((tx) =>
      loadOpinion(tx, { titleId, viewerId, opinion: 'disliked', createdAt: at, updatedAt: at, confirmedAt: at, givenBy: null }),
    );
    const movie = { title: 'A Film', ids: { imdb: titleId } };
    const held = trakt.accounts.get('alex-at-trakt')!;
    held.movieRatings.push({ rated_at: '2025-01-06T20:00:00.000Z', rating: 9, movie });
    const { send } = app();
    trakt.device = 'done';
    await send('connect');
    await send('check');
    const answer = async () => (await db.select().from(titleOpinions)).map(({ opinion, updatedAt }) => [opinion, updatedAt]);
    await outside(db);
    expect(await answer()).toEqual([['loved', new Date('2025-01-06T20:00:00Z')]]);

    // The same date with another value changes the answer this account wrote, and what it replaced stays kept
    held.movieRatings[0] = { ...held.movieRatings[0]!, rating: 7 };
    held.activity = new Date(Date.now() + 1000).toISOString();
    await outside(db);
    expect(await answer()).toEqual([['liked', new Date('2025-01-06T20:00:00Z')]]);

    expect(await send('disconnect')).toEqual([204, null]);
    expect(await answer()).toEqual([['disliked', at]]);
  });

  it('offers nothing without the client id', async () => {
    vi.stubEnv('TRAKT_CLIENT_ID', '');
    const { send, page } = app();
    expect((await page()).trakt).toEqual({ setUp: false, account: null, attempt: null });
    expect((await send('connect'))[0]).toBe(404);
    expect((await send('check'))[0]).toBe(404);
    expect(trakt.calls).toHaveLength(0);
  });
});

describe('connecting Trakt by redirect', () => {
  const begin = async (hono: ReturnType<typeof app>, slug = 'alex') => {
    const [status, { url }] = await hono.authorize(slug);
    expect(status).toBe(200);
    return { url, state: stateOf(url), code: trakt.approve(url) };
  };

  it('sends to Trakt with PKCE, exchanges with the verifier and no secret, and stores both in one', async () => {
    const hono = app();
    const { url, state, code } = await begin(hono);
    const sent = new URL(url);
    expect(sent.origin + sent.pathname).toBe('https://auth.trakt.tv/oauth/authorize');
    expect(Object.fromEntries(sent.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'client-id',
      redirect_uri: `${ORIGIN}/trakt/return`,
      state,
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: 'S256',
    });
    expect(await hono.back({ state, code })).toEqual([200, { slug: 'alex' }]);
    const [exchange] = trakt.exchanges;
    expect(exchange).toEqual({
      grant_type: 'authorization_code',
      code,
      code_verifier: expect.stringMatching(/^[\w-]{43}$/),
      redirect_uri: `${ORIGIN}/trakt/return`,
      client_id: 'client-id',
    });
    expect(await stored()).toEqual([1, 1]);
    expect((await db.select().from(traktConnections))[0]!.redirectUri).toBe(`${ORIGIN}/trakt/return`);
    expect((await db.select().from(jobRequests)).map((row) => row.jobName)).toEqual(['outside']);
    // No code was asked for
    expect(trakt.paths()).not.toContain('/oauth/device/code');
    for (const secret of [code, exchange!.code_verifier!, ...trakt.given]) expect(said.join('\n')).not.toContain(secret);

    // The renewal names the address the sign-in used, and a sign-in by code takes it away again
    await db.update(traktConnections).set({ expiresAt: new Date() });
    await outside(db);
    expect(trakt.exchanges.at(-1)).toMatchObject({ grant_type: 'refresh_token', redirect_uri: `${ORIGIN}/trakt/return` });
    await db.update(traktConnections).set({ signInAgainSince: new Date() });
    trakt.device = 'done';
    await hono.send('connect');
    await hono.send('check');
    await db.update(traktConnections).set({ expiresAt: new Date() });
    await outside(db);
    expect(trakt.exchanges.at(-1)).toMatchObject({ redirect_uri: 'urn:ietf:wg:oauth:2.0:oob' });
  });

  it('is finished by the session that began it alone, once, with its state, within ten minutes', async () => {
    const hono = app();
    const other = app();
    const { state, code } = await begin(hono);
    // Another session, then a wrong state: both store nothing and take nothing from the one that began
    expect(await other.back({ state, code })).toEqual(gone);
    expect(await hono.back({ state: `${state}x`, code })).toEqual(gone);
    expect(await hono.back({ code })).toEqual(gone);
    expect(await stored()).toEqual([0, 0]);
    expect(await hono.back({ state, code })).toEqual([200, { slug: 'alex' }]);
    expect(await hono.back({ state, code })).toEqual(gone);
    expect(await stored()).toEqual([1, 1]);
    expect(trakt.exchanges).toHaveLength(1);

    const late = await begin(hono, 'sam');
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000);
    expect(await hono.back(late)).toEqual(gone);
    expect(await stored()).toEqual([1, 1]);
  });

  it('connects the viewer it began for, and no other', async () => {
    trakt.add('sam-at-trakt');
    const hono = app();
    const alex = await begin(hono, 'alex');
    trakt.signsIn = 'sam-at-trakt';
    const sam = await begin(hono, 'sam');
    // A viewer named in the body counts for nothing
    expect(await hono.back({ ...sam, viewer: 'alex', slug: 'alex' })).toEqual([200, { slug: 'sam' }]);
    expect(await hono.back(alex)).toEqual([200, { slug: 'alex' }]);
    const sources = await db.select().from(outsideSources);
    const ids = new Map((await activeViewers(db)).map(({ id, slug }) => [id, slug]));
    expect(sources.map(({ viewerId, name }) => `${ids.get(viewerId)} ${name}`).sort()).toEqual(['alex alex-at-trakt', 'sam sam-at-trakt']);
  });

  it('is no other session’s to finish on the same server, nor anyone’s who may no longer answer for the viewer', async () => {
    const config = configSchema.parse({ viewers, region: 'GB' });
    const server = createApp({ token: 'c'.repeat(64), config, authSecret });
    const post = async (cookie: string, path: string, body: unknown = {}) => {
      const headers = { cookie, origin: ORIGIN, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
      const response = await server.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
      return [response.status, await response.json().catch(() => null)] as [number, { url: string }];
    };
    const sam = (await activeViewers(db)).find(({ slug }) => slug === 'sam')!;
    await createAccount('boss', 'admin');
    await createAccount('sam', 'user', sam.id);
    const mayAnswer = (allowed: boolean) => db.update(users).set({ adminMayAnswer: allowed }).where(eq(users.username, 'sam'));
    await mayAnswer(true);
    const [boss, bossElsewhere, member] = [await sessionCookie('boss'), await sessionCookie('boss'), await sessionCookie('sam')];
    const start = async () => {
      const [, { url }] = await post(boss, '/api/outside/sam/trakt/authorize');
      return { state: stateOf(url), code: trakt.approve(url) };
    };

    const begun = await start();
    // The viewer's own account, and the same admin in another browser
    expect(await post(member, '/api/outside/trakt/return', begun)).toEqual(gone);
    expect(await post(bossElsewhere, '/api/outside/trakt/return', begun)).toEqual(gone);
    await mayAnswer(false);
    expect(await post(boss, '/api/outside/trakt/return', begun)).toEqual(gone);
    expect(trakt.exchanges).toHaveLength(0);
    expect(await stored()).toEqual([0, 0]);

    // Sent twice at once by the one who began, it is good once
    await mayAnswer(true);
    const again = await start();
    const both = await Promise.all([1, 2].map(() => post(boss, '/api/outside/trakt/return', again)));
    expect(both.map(([status]) => status).sort()).toEqual([200, 409]);
    expect(trakt.exchanges).toHaveLength(1);
    expect(await stored()).toEqual([1, 1]);
  });

  it('forgets the first of two taps, a restart, and what was disconnected', async () => {
    const hono = app();
    const first = await begin(hono);
    const second = await begin(hono);
    expect(await hono.back(first)).toEqual(gone);
    expect(await app().back(second)).toEqual(gone);
    expect(await hono.back(second)).toEqual([200, { slug: 'alex' }]);
    expect(await hono.authorize()).toEqual([409, { error: 'Trakt is connected already.' }]);
    await db.update(traktConnections).set({ signInAgainSince: new Date() });
    const third = await begin(hono);
    expect((await hono.send('disconnect'))[0]).toBe(204);
    expect(await hono.back(third)).toEqual(gone);
    expect(await stored()).toEqual([0, 0]);
  });

  it('says so when Trakt is told no, or gives no tokens, and stores nothing', async () => {
    const hono = app();
    const refused = await begin(hono);
    expect(await hono.back({ state: refused.state })).toEqual([409, { error: 'Trakt was told no. Nothing was connected.', slug: 'alex' }]);
    expect(await hono.back(refused)).toEqual(gone);
    const failed = await begin(hono);
    expect(await hono.back({ state: failed.state, code: 'a-code-nobody-gave' })).toEqual([
      409,
      { error: 'Trakt did not finish the sign-in. Nothing was connected.', slug: 'alex' },
    ]);
    expect(await stored()).toEqual([0, 0]);
    const verifier = trakt.exchanges[0]!.code_verifier!;
    expect(said.join('\n')).toMatch('/oauth/token returned HTTP 400');
    for (const secret of ['a-code-nobody-gave', verifier, failed.state]) expect(said.join('\n').replace(failed.url, '')).not.toContain(secret);
    // Nothing is in any table either
    const rows = await db.execute(sql`select 1 from job_requests union all select 1 from job_runs`);
    expect(rows.rows).toEqual([]);
  });

  it('keeps the redirect to https and to this machine', async () => {
    const hono = app();
    const no = [409, { error: 'Trakt cannot send you back to this address. Use a code instead.' }];
    expect(await hono.authorize('alex', 'http://stralgo.example')).toEqual(no);
    const [status, { url }] = await hono.authorize('alex', 'http://localhost:5141');
    expect(status).toBe(200);
    expect(new URL(url).searchParams.get('redirect_uri')).toBe('http://localhost:5141/trakt/return');
    vi.stubEnv('TRAKT_CLIENT_ID', '');
    expect((await hono.authorize())[0]).toBe(404);
  });
});

describe('the client id saved on Settings', () => {
  const saved = 'saved-client-id-0123456789';
  const settings = async (hono: ReturnType<typeof app>, traktClientId: string) =>
    hono.save({ group: 'trakt', traktClientId });

  it('wins over the environment at once, goes without its secret, and can be taken away', async () => {
    const hono = app();
    expect((await settings(hono, saved))[0]).toBe(204);
    const [, { url }] = await hono.authorize();
    expect(new URL(url).searchParams.get('client_id')).toBe(saved);
    await hono.send('connect');
    expect(trakt.calls.at(-1)!.pathname).toBe('/oauth/device/code');
    expect(await traktApplication(db)).toEqual({ clientId: saved, clientSecret: undefined });
    expect((await hono.held()).trakt).toEqual({ clientId: saved, connected: 0 });
    expect((await hono.held()).saved).toContain('trakt.clientId');

    expect((await settings(hono, ''))[0]).toBe(204);
    expect(await traktApplication(db)).toEqual({ clientId: 'client-id', clientSecret: SECRETS.clientSecret });
    expect((await hono.held()).saved).not.toContain('trakt.clientId');
  });

  it('sets Trakt up with nothing in the environment', async () => {
    vi.stubEnv('TRAKT_CLIENT_ID', '');
    vi.stubEnv('TRAKT_CLIENT_SECRET', '');
    const hono = app();
    expect((await hono.page()).trakt.setUp).toBe(false);
    await settings(hono, saved);
    expect((await hono.page()).trakt.setUp).toBe(true);
    expect((await hono.authorize())[0]).toBe(200);
  });

  it('drops a sign-in begun under another id', async () => {
    const hono = app();
    const [, { url }] = await hono.authorize();
    await settings(hono, saved);
    expect(await hono.back({ state: stateOf(url), code: trakt.approve(url) })).toMatchObject([409, { slug: 'alex' }]);
    expect(trakt.exchanges).toHaveLength(0);
  });

  it.each(['short', 'has a space in it, which no id has', 'https://app.trakt.tv/settings/apps'])(
    'refuses %s at its field, and saves nothing',
    async (id) => {
      const [status, reply] = await settings(app(), id);
      expect([status, reply]).toEqual([
        400,
        { error: 'Not saved. See the marked fields.', errors: { traktClientId: expect.stringContaining('client id as Trakt shows it') } },
      ]);
      expect(await db.$count(householdSettings)).toBe(0);
    },
  );

  it('is held to its shape by the database too', async () => {
    await expect(db.insert(householdSettings).values({ traktClientId: 'no good' })).rejects.toMatchObject({
      cause: { constraint: 'household_settings_trakt_client_id' },
    });
    await db.insert(householdSettings).values({ traktClientId: saved });
  });
});
