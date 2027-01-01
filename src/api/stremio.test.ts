import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, password, sessionCookie } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { withJobRun } from '../db/job-run.js';
import { jobRequests, jobRuns, librarySnapshots, recommendationRuns, sessions, stremioConnection } from '../db/schema/index.js';
import { forgetConnection, readConnection, saveConnection } from '../db/stremio-connection.js';
import { useTestDb } from '../db/test-db.js';
import { activeViewers } from '../db/labels.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import { sync } from '../jobs/sync.js';
import { libraryItemSchema } from '../sources/stremio.js';
import { startSchema } from './schema/start.js';
import { statusSchema } from './schema/status.js';
import { stremioSchema } from './schema/stremio.js';

const db = useTestDb();

const token = 'a'.repeat(64);
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' });

const CODE = 'Q7WK';
const KEY = 'stand-in-auth-key-1234567890';

const item = (number: number) => ({
  _id: `tt99000${String(number).padStart(2, '0')}`,
  name: `Film ${number}`,
  type: 'movie',
  removed: false,
  temp: false,
  _ctime: '2026-01-01T00:00:00.000Z',
  _mtime: '2026-01-02T00:00:00.000Z',
  state: {
    lastWatched: '2026-01-02T00:00:00.000Z',
    timeWatched: 0,
    timeOffset: 0,
    overallTimeWatched: 0,
    timesWatched: 0,
    flaggedWatched: 0,
    duration: 0,
    video_id: '',
    watched: '',
  },
});
const library = (from: number, count: number) => Array.from({ length: count }, (_, index) => item(from + index));

/** What stands for link.stremio.com and api.strem.io, after `stremio-core`: an unapproved code answers error 101. */
const stremio = {
  link: 'waiting' as 'waiting' | 'approved' | 'refused' | 'down',
  data: 'library' as 'library' | 'ended' | 'down' | 'echo',
  items: library(1, 4),
  codes: 0,
  reads: 0,
  libraryReads: [] as string[],
};

function standIn(input: string | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  // The code or the key would go along to wherever the reply leads
  expect(init?.redirect).toBe('error');
  if (url.origin === 'https://link.stremio.com' && url.pathname === '/api/v2/create') {
    stremio.codes += 1;
    return Promise.resolve(Response.json({ result: { success: true, code: CODE, link: `https://link.stremio.com/${CODE}`, qrcode: 'https://link.stremio.com/qr' } }));
  }
  if (url.origin === 'https://link.stremio.com' && url.pathname === '/api/v2/read') {
    stremio.reads += 1;
    if (stremio.link === 'down') return Promise.reject(new TypeError(`fetch failed for ${url}`));
    if (stremio.link === 'approved') return Promise.resolve(Response.json({ result: { success: true, authKey: KEY } }));
    const code = stremio.link === 'waiting' ? 101 : 2;
    return Promise.resolve(Response.json({ error: { code, message: 'Invalid or expired token' } }));
  }
  if (url.href === 'https://api.strem.io/api/datastoreGet') {
    const { authKey } = JSON.parse(String(init?.body)) as { authKey: string };
    stremio.libraryReads.push(authKey);
    if (stremio.data === 'echo') return Promise.resolve(new Response(authKey));
    if (stremio.data === 'down') return Promise.resolve(new Response('', { status: 503 }));
    if (stremio.data === 'ended') return Promise.resolve(Response.json({ error: { code: 1, message: 'Session does not exist' } }));
    return Promise.resolve(Response.json({ result: stremio.items }));
  }
  throw new Error('an address the stand-in does not have');
}

let app: ReturnType<typeof createApp>;
let admin: string;
const replies: string[] = [];
const logged: unknown[] = [];
// Each test is two minutes after the last, so that the limit on password attempts starts again
let clock = Date.now();

beforeEach(async () => {
  clock += 120_000;
  vi.useFakeTimers({ toFake: ['Date'], now: clock });
  vi.stubEnv('AUTH_SECRET', authSecret);
  vi.stubEnv('STREMIO_AUTH_KEY', undefined);
  vi.stubGlobal('fetch', vi.fn(standIn));
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...line) => void logged.push(...line));
  }
  Object.assign(stremio, { link: 'waiting', data: 'library', items: library(1, 4), codes: 0, reads: 0, libraryReads: [] });
  await ensureViewers(db, config);
  await createAccount('boss', 'admin');
  admin = await sessionCookie('boss');
  app = createApp({ token, config, authSecret });
});
afterEach(() => {
  // Whatever a test did, no reply held the key, and no log the key or the code
  expect(replies.join('\n')).not.toContain(KEY);
  expect(logged.map(String).join('\n')).not.toContain(KEY);
  expect(logged.map(String).join('\n')).not.toContain(CODE);
  replies.length = 0;
  logged.length = 0;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function send(path: string, body?: unknown, cookie = admin) {
  const response = await app.request(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  replies.push(text, JSON.stringify([...response.headers]));
  return { status: response.status, json: (text ? JSON.parse(text) : null) as { state?: string; error?: string } };
}
const read = async (cookie = admin) => stremioSchema.parse((await send('/api/stremio', undefined, cookie)).json);
const connect = (cookie = admin, given = password) => send('/api/stremio/connect', { password: given }, cookie);
const check = (cookie = admin) => send('/api/stremio/check', {}, cookie);
const stored = () => db.$count(stremioConnection);
const asked = async () => (await db.select().from(jobRequests).orderBy(asc(jobRequests.id))).map(({ jobName }) => jobName);

async function connected() {
  stremio.link = 'approved';
  await connect();
  expect((await check()).json).toEqual({ state: 'connected' });
}

describe('connecting with a code', () => {
  it('shows the code and its link, waits, and connects once it is approved', async () => {
    expect((await read()).connected).toBeNull();
    expect((await connect()).status).toBe(204);
    expect((await read()).attempt).toEqual({ state: 'waiting', code: CODE, link: `https://link.stremio.com/${CODE}` });

    expect((await check()).json).toEqual({ state: 'waiting' });
    expect(await stored()).toBe(0);
    stremio.link = 'approved';
    expect((await check()).json).toEqual({ state: 'connected' });

    expect(await read()).toMatchObject({ attempt: null, unreadable: false, connected: expect.any(String) });
    expect((await readConnection(db))!.key).toBe(KEY);
    // Tried before it was stored
    expect(stremio.libraryReads).toEqual([KEY]);
    // No rows yet, so every first job is asked for again, `sync` first
    expect((await asked())[0]).toBe('sync');
    expect(await asked()).toContain('rebuild');
  });

  it('says so when the code is refused, and stores nothing', async () => {
    await connect();
    stremio.link = 'refused';
    expect(await check()).toEqual({ status: 409, json: { error: 'Stremio refused the code. Start again.' } });
    expect((await read()).attempt).toBeNull();
    expect(await stored()).toBe(0);
  });

  it('forgets a code that was left to end', async () => {
    await connect();
    vi.setSystemTime(clock + params.stremio_code_minutes * 60_000);
    stremio.link = 'approved';
    expect((await check()).status).toBe(409);
    expect((await read()).attempt).toBeNull();
    expect(stremio.reads).toBe(0);
    expect(await stored()).toBe(0);
  });

  it('gives the same code when asked for twice, and reads once for two checks at once', async () => {
    await Promise.all([connect(), connect()]);
    await connect();
    expect(stremio.codes).toBe(1);

    stremio.link = 'approved';
    const both = await Promise.all([check(), check()]);
    expect(both.map(({ json }) => json)).toEqual([{ state: 'connected' }, { state: 'connected' }]);
    expect([stremio.reads, stremio.libraryReads.length, await stored()]).toEqual([1, 1, 1]);
  });

  it('waits out an outage, and reads an approved code once', async () => {
    await connect();
    stremio.link = 'down';
    expect((await check()).json).toEqual({ state: 'waiting' });
    stremio.link = 'approved';
    stremio.data = 'down';
    expect((await check()).json).toEqual({ state: 'waiting' });
    expect(await stored()).toBe(0);
    stremio.data = 'library';
    expect((await check()).json).toEqual({ state: 'connected' });
    expect(stremio.reads).toBe(2);
  });

  it('stores no key that reads no library', async () => {
    await connect();
    stremio.link = 'approved';
    stremio.data = 'ended';
    expect((await check()).status).toBe(409);
    expect(await stored()).toBe(0);
  });

  it('says what the first jobs cost, until there are rows', async () => {
    expect((await read()).firstJobsCost).toContain('about $1');
    await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' });
    expect((await read()).firstJobsCost).toBeNull();
  });

  it('asks for the library alone where there are rows already', async () => {
    await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' });
    await connected();
    expect(await asked()).toEqual(['sync', 'mark-watched']);
  });

  it('is cancelled, and stores nothing that comes after', async () => {
    await connect();
    expect((await send('/api/stremio/cancel', {})).status).toBe(204);
    stremio.link = 'approved';
    expect((await check()).status).toBe(409);
    expect(await stored()).toBe(0);
  });
});

describe('who may connect', () => {
  it('is the admin, with the password again', async () => {
    await createAccount('alex', 'user', (await activeViewers(db))[0]!.id);
    const member = await sessionCookie('alex');
    for (const path of ['connect', 'check', 'confirm', 'cancel', 'disconnect']) {
      expect((await send(`/api/stremio/${path}`, { password }, member)).status).toBe(403);
    }
    expect((await send('/api/stremio', undefined, member)).status).toBe(403);

    expect(await connect(admin, 'not the password')).toEqual({ status: 403, json: { error: 'That is not your password.' } });
    expect((await send('/api/stremio/disconnect', { password: 'not the password' })).status).toBe(403);
    expect((await send('/api/stremio/connect', {})).status).toBe(400);
    expect(stremio.codes).toBe(0);

    await db.delete(sessions);
    expect((await connect()).status).toBe(401);
    expect((await check()).status).toBe(401);
  });

  it('limits the attempts at the password', async () => {
    const tries: number[] = [];
    for (let i = 0; i < 6; i += 1) tries.push((await connect(admin, 'not the password')).status);
    expect(tries.at(-1)).toBe(429);
  });

  it('lets no other session finish what one began', async () => {
    await connect();
    stremio.link = 'approved';
    const other = await sessionCookie('boss');
    expect((await read(other)).attempt).toBeNull();
    expect((await check(other)).status).toBe(409);
    expect((await send('/api/stremio/confirm', {}, other)).status).toBe(409);
    expect((await send('/api/stremio/cancel', {}, other)).status).toBe(204);
    expect(stremio.reads).toBe(0);
    expect((await check()).json).toEqual({ state: 'connected' });
  });
});

describe('another account', () => {
  beforeEach(async () => {
    await saveConnection(db, 'the-key-of-the-first-account');
    await sync(db);
    await db.delete(stremioConnection);
    stremio.libraryReads = [];
  });

  it('is named, and nothing is stored until it is confirmed', async () => {
    stremio.items = library(4, 6);
    await connect();
    stremio.link = 'approved';
    expect((await check()).json).toEqual({ state: 'another' });
    expect((await read()).attempt).toEqual({ state: 'another', shared: 1, stored: 4 });
    expect((await check()).json).toEqual({ state: 'another' });
    expect(await stored()).toBe(0);
    expect(await asked()).toEqual([]);

    expect((await send('/api/stremio/confirm', {})).status).toBe(204);
    expect((await readConnection(db))!.key).toBe(KEY);
    expect((await read()).attempt).toBeNull();
  });

  it('is known by when each title was added, though it holds every title stored here', async () => {
    stremio.items = library(1, 9).map((one) => ({ ...one, _ctime: '2026-01-01T12:00:00.000Z' }));
    await connect();
    stremio.link = 'approved';
    expect((await check()).json).toEqual({ state: 'another' });
    expect((await read()).attempt).toEqual({ state: 'another', shared: 0, stored: 4 });
    expect(await stored()).toBe(0);
  });

  it('is confirmed twice by a double tap, and stored once', async () => {
    stremio.items = library(4, 6);
    await connect();
    stremio.link = 'approved';
    await check();
    expect((await send('/api/stremio/confirm', {})).status).toBe(204);
    expect((await send('/api/stremio/confirm', {})).status).toBe(204);
    expect(await stored()).toBe(1);
  });

  it('is not asked about for the same account, grown since', async () => {
    stremio.items = library(1, 9);
    await connected();
  });

  it('is refused when `sync` would not read it', async () => {
    stremio.items = library(20, 1);
    await connect();
    stremio.link = 'approved';
    expect((await check()).json.error).toContain('1 titles, and 4 are stored');
    expect((await send('/api/stremio/confirm', {})).status).toBe(409);
    expect(await stored()).toBe(0);
  });
});

describe('the key that is used', () => {
  const lastSync = async () => (await db.select().from(jobRuns).orderBy(asc(jobRuns.id))).at(-1)!;
  const run = () => withJobRun(db, 'sync', () => sync(db)).catch(() => {});

  it('is the one of the server until one is connected here, and again once it is forgotten', async () => {
    vi.stubEnv('STREMIO_AUTH_KEY', 'key-from-the-server');
    expect(await read()).toMatchObject({ connected: null, environment: true });
    await run();
    await connected();
    await run();
    expect((await send('/api/stremio/disconnect', { password })).status).toBe(204);
    expect(await stored()).toBe(0);
    await run();
    expect(stremio.libraryReads).toEqual(['key-from-the-server', KEY, KEY, 'key-from-the-server']);
  });

  it('cannot be read under another AUTH_SECRET, and the app says to connect again', async () => {
    vi.stubEnv('STREMIO_AUTH_KEY', 'key-from-the-server');
    await connected();
    stremio.libraryReads = [];
    vi.stubEnv('AUTH_SECRET', 'another-secret-for-tests-0123456789abcdef');

    expect(await read()).toMatchObject({ unreadable: true, connected: expect.any(String) });
    await run();
    // The server's key may be another account's
    expect(stremio.libraryReads).toEqual([]);
    expect((await lastSync()).error).toBe('The stored Stremio key cannot be read: connect Stremio again');
    const status = statusSchema.parse((await send('/api/status')).json);
    expect(status.stremio.problem).toBe('unreadable');
    // Reconnecting mends it
    await connected();
    expect((await read()).unreadable).toBe(false);
  });

  it('is no longer called unreadable once it is forgotten', async () => {
    const problem = async () => statusSchema.parse((await send('/api/status')).json).stremio.problem;
    await connected();
    vi.stubEnv('AUTH_SECRET', 'another-secret-for-tests-0123456789abcdef');
    await run();
    expect(await problem()).toBe('unreadable');
    await send('/api/stremio/disconnect', { password });
    expect(await problem()).toBe('no key');
    vi.stubEnv('STREMIO_AUTH_KEY', 'key-from-the-server');
    expect(await problem()).toBeNull();
  });

  it('writes nothing that was read with a key replaced or forgotten meanwhile', async () => {
    await saveConnection(db, 'the-key-of-the-first-account');
    const reading = (change: () => Promise<void>) =>
      sync(db, async () => {
        await change();
        return library(1, 4).map((one) => libraryItemSchema.parse(one));
      });
    await expect(reading(() => saveConnection(db, KEY))).rejects.toThrow('nothing written');
    await expect(reading(() => forgetConnection(db))).rejects.toThrow('nothing written');
    expect(await db.$count(librarySnapshots)).toBe(0);
  });

  it('is in no run when a reply that is no JSON holds it', async () => {
    await connected();
    stremio.data = 'echo';
    await run();
    expect((await lastSync()).error).toMatch(/^Stremio did not answer/);
    // Nor the part of it that a JSON error quotes
    expect((await lastSync()).error).not.toContain(KEY.slice(0, 10));
  });

  it('says that a refused key was refused until a new one is connected', async () => {
    const problem = async () => statusSchema.parse((await send('/api/status')).json).stremio.problem;
    const step = async () =>
      startSchema.parse((await send('/api/start')).json).household.find(({ id }) => id === 'stremio')!.state;
    expect(await step()).toBe('todo');
    await connected();
    expect(await step()).toBe('done');

    await db.insert(jobRuns).values({ jobName: 'sync', startedAt: new Date(clock + 1000), finishedAt: new Date(clock + 1000), outcome: 'failed', error: 'Stremio refused the key: Session does not exist' });
    expect(await problem()).toBe('key');
    expect(await step()).toBe('todo');

    vi.setSystemTime(clock + 5000);
    await connected();
    expect(await problem()).toBeNull();
    expect(await step()).toBe('done');
  });

  it('is named in no run, though Stremio refuses it', async () => {
    await connected();
    stremio.data = 'ended';
    await run();
    expect((await lastSync()).error).toContain('Stremio refused the key');
    expect(JSON.stringify(await db.select().from(jobRuns))).not.toContain(KEY);
    expect(JSON.stringify(await db.select().from(jobRequests))).not.toMatch(new RegExp(`${KEY}|${CODE}`));
  });
});
