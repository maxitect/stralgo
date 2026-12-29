import { writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { authSecret, signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { getDb } from '../db/index.js';
import { activeViewers } from '../db/labels.js';
import { loadOpinion } from '../db/opinions.js';
import { jobRequests, outsideSources, titleOpinions, titles, traktConnections } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { outside } from '../jobs/outside.js';
import { SECRETS, standInTrakt } from '../sources/test-trakt.js';
import type { outsidePageSchema } from './schema/outside.js';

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
  await ensureViewers({ viewers });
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
  return {
    send,
    page: async (slug = 'alex') => (await (await request(`/api/outside/${slug}`)).json()) as z.infer<typeof outsidePageSchema>,
  };
}

const stored = async () => [await db.$count(outsideSources), await db.$count(traktConnections)];
const noSecrets = () => {
  for (const secret of [SECRETS.device, SECRETS.clientSecret, ...trakt.given]) expect(said.join('\n')).not.toContain(secret);
};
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
    await db.execute(sql`alter table trakt_connections add constraint refuses_all check (false)`);
    try {
      expect((await send('check'))[0]).toBe(500);
    } finally {
      await db.execute(sql`alter table trakt_connections drop constraint refuses_all`);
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
    const viewerId = (await activeViewers())[0]!.id;
    await db.insert(titles).values({ imdbId: titleId, name: 'A Film', type: 'movie' });
    const at = new Date('2024-05-01T00:00:00Z');
    await getDb().transaction((tx) =>
      loadOpinion({ titleId, viewerId, opinion: 'disliked', createdAt: at, updatedAt: at, confirmedAt: at, givenBy: null }, tx),
    );
    const movie = { title: 'A Film', ids: { imdb: titleId } };
    const held = trakt.accounts.get('alex-at-trakt')!;
    held.movieRatings.push({ rated_at: '2025-01-06T20:00:00.000Z', rating: 9, movie });
    const { send } = app();
    trakt.device = 'done';
    await send('connect');
    await send('check');
    const answer = async () => (await db.select().from(titleOpinions)).map(({ opinion, updatedAt }) => [opinion, updatedAt]);
    await outside();
    expect(await answer()).toEqual([['loved', new Date('2025-01-06T20:00:00Z')]]);

    // The same date with another value changes the answer this account wrote, and what it replaced stays kept
    held.movieRatings[0] = { ...held.movieRatings[0]!, rating: 7 };
    held.activity = new Date(Date.now() + 1000).toISOString();
    await outside();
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
