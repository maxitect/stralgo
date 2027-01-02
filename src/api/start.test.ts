import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie, signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { addDossierVersion } from '../db/dossiers.js';
import { claimRequest, rebuildAfterAnswers } from '../db/job-requests.js';
import {
  currentModel,
  embeddingModels,
  jobRequests,
  jobRuns,
  recommendationItems,
  recommendationRuns,
  titleEmbeddings,
  titleOpinions,
  titles,
  users,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { saveSettings } from '../db/settings.js';
import { announce, startSending } from '../db/stremio-likes.js';
import { params } from '../engine/params.js';
import { startSchema } from './schema/start.js';
import { addonSchema } from './schema/welcome.js';

const db = useTestDb();

const token = 'a'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  // `useTestDb` reads the `.env` of the machine, which may hold a key
  vi.stubEnv('STREMIO_AUTH_KEY', undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function app(configured = [alex, sam], file: object = {}) {
  const config = configSchema.parse({ viewers: configured, region: 'GB', ...file });
  await ensureViewers(db, config);
  const hono = signedInApp({ token, config });
  const send = (path: string, body?: unknown) =>
    hono.request(`/api/start${path}`, {
      ...(body !== undefined && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  const read = async () => startSchema.parse(await (await send('')).json());
  return { config, send, read };
}

const states = (steps: { id: string; state: string }[]) => steps.map(({ id, state }) => `${id} ${state}`);
const requested = async () =>
  (await db.select().from(jobRequests).orderBy(jobRequests.id)).map(({ jobName, argument }) => `${jobName} ${argument}`.trim());

const run = (jobName: string, outcome: 'succeeded' | 'failed', error: string | null = null) =>
  db.insert(jobRuns).values({ jobName, outcome, error, finishedAt: new Date() });

describe('on a new instance', () => {
  it('lists every step, none done, and each job as waiting', async () => {
    const { read } = await app();
    const data = await read();

    expect(states(data.household)).toEqual(['account done', 'stremio todo', 'people todo', 'household done', 'labels later']);
    expect(data.viewers.map(({ slug, mine, steps }) => [slug, mine, states(steps)])).toEqual([
      ['alex', true, ['rate:alex later', 'tastes:alex todo', 'dossier:alex todo']],
      ['sam', true, ['rate:sam later', 'tastes:sam todo', 'dossier:sam todo']],
    ]);
    expect(data.jobs.map(({ state }) => state)).toEqual(Array(5).fill('waiting'));
    expect(data).toMatchObject({ titles: 0, retry: false, putAway: false, apply: { waiting: false, running: false } });
  });

  it('has no step about other people or labels with one viewer', async () => {
    const { read } = await app([alex]);
    const data = await read();

    expect(states(data.household)).toEqual(['account done', 'stremio todo', 'household done']);
    expect(data.viewers).toHaveLength(1);
  });

  it('says what failed without the error, to the admin and to a viewer', async () => {
    const { config, send, read } = await app();
    await run('sync', 'failed', 'connect ECONNREFUSED 10.9.8.7:443 key=abc');
    const data = await read();
    expect(data.jobs[0]).toMatchObject({ state: 'failed', help: expect.stringContaining('Stremio key') });
    expect(await (await send('')).text()).not.toMatch(/10\.9\.8\.7|key=abc/);
    expect(data.retry).toBe(true);

    const [viewer] = await db.select().from(viewers).where(eq(viewers.slug, 'sam'));
    await createAccount('sam', 'user', viewer!.id);
    const hono = createApp({ token, config, authSecret });
    const response = await hono.request('/api/start', { headers: { cookie: await sessionCookie('sam') } });
    const text = await response.text();
    const theirs = startSchema.parse(JSON.parse(text));
    expect(text).not.toMatch(/10\.9\.8\.7|key=abc|deploy\/.env/);
    expect(theirs.jobs[0]!.help).toBe('Ask whoever runs this to look.');
    expect(theirs.household).toEqual([]);
    expect(theirs.viewers.map(({ slug }) => slug)).toEqual(['sam']);
  });

  it('asks for the first jobs again in their order, while there are no rows', async () => {
    const { send } = await app();
    expect((await send('/retry', {})).status).toBe(204);
    expect(await requested()).toEqual(['sync', 'enrich', 'expand tmdb_related', 'embed', 'ratings', 'rebuild']);
  });

  it('makes the rows last, also when answers had already asked for them', async () => {
    const { send } = await app();
    await rebuildAfterAnswers(db);
    await send('/retry', {});
    const claimed: string[] = [];
    for (let request = await claimRequest(); request; request = await claimRequest()) claimed.push(request.jobName);
    expect(claimed).toEqual(['sync', 'enrich', 'expand', 'embed', 'ratings', 'rebuild']);
  });
});

describe('what the step about Stremio says of the writing', () => {
  const said = async (read: Awaited<ReturnType<typeof app>>['read']) => (await read()).household.find(({ id }) => id === 'stremio')!.why;
  const day = 'from a day after your notifications say so';
  const marked = 'films you answer as seen are marked as watched';

  it.each([
    [true, true, `It also writes there: ${marked}. Likes and loves are sent too.`],
    [true, false, `It also writes there: ${marked}. Likes are off.`],
    [false, true, 'It also writes there: likes and loves are sent. Films are not marked as watched.'],
    [false, false, 'It writes nothing there: marks and likes are both off.'],
  ])('follows the switches set in the app: marks %s, likes %s', async (marks, likes, words) => {
    const { config, read } = await app([alex, sam], { stremioMarks: { enabled: !marks }, stremioLikes: { enabled: !likes } });
    await saveSettings(db, { stremio: { marks, likes } }, config, {});
    expect(await said(read)).toBe(`So that it sees what is watched. ${words} The switches are under More, Settings.`);
  });

  it('names the day that marks wait for until it is over', async () => {
    const { read } = await app();
    expect(await said(read)).toContain(`${marked}, ${day}. Likes are off.`);
    await announce(db, new Date());
    expect(await said(read)).toContain(`${marked}, ${day}.`);
    await startSending(db, new Date());
    expect(await said(read)).toContain(`${marked}. Likes are off.`);
  });

  it('says that only the earlier answers wait where the file has marks on', async () => {
    const { read } = await app([alex, sam], { stremioMarks: { enabled: true } });
    expect(await said(read)).toContain(`${marked}, and those answered before ${day}.`);
  });
});

describe('Apply now', () => {
  it('can bring forward the rebuild that answers asked for', async () => {
    const { send, read } = await app();
    await rebuildAfterAnswers(db);
    expect((await read()).apply.waiting).toBe(false);
    await send('/apply', {});
    expect((await read()).apply.waiting).toBe(true);
    expect(await requested()).toEqual(['rebuild', 'mark-watched']);
  });

  it('can be asked for beside a run, such as one that a killed scheduler left as running', async () => {
    const { send, read } = await app();
    await db.insert(jobRuns).values({ jobName: 'rebuild', startedAt: new Date(Date.now() - 3_600_000) });
    expect((await read()).apply).toMatchObject({ running: true, waiting: false });
    expect((await send('/apply', {})).status).toBe(204);
    expect((await read()).apply).toMatchObject({ waiting: true });
  });

  it('is refused just after the rows were made, by whoever asks, and not after a run that failed', async () => {
    const { send } = await app();
    const made = (minutes: number, outcome: 'succeeded' | 'failed') =>
      db.insert(recommendationRuns).values({ engine: 'hybrid', outcome, createdAt: new Date(Date.now() - minutes * 60_000) });
    await made(params.apply_gap_minutes + 1, 'succeeded');
    await made(0, 'failed');
    expect((await send('/apply', {})).status).toBe(204);
    await db.delete(jobRequests);
    await made(params.apply_gap_minutes - 1, 'succeeded');
    const refused = await send('/apply', {});
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: expect.stringContaining('just been made') });
    expect(await requested()).toEqual([]);
  });

  it('makes one request of two', async () => {
    const { send, read } = await app();
    expect((await send('/apply', {})).status).toBe(204);
    await send('/apply', {});

    expect(await requested()).toEqual(['rebuild']);
    expect((await read()).apply.waiting).toBe(true);
  });
});

describe('a household that has done it all', () => {
  it('has every step done', async () => {
    const { read, send } = await app();
    const ids = (await db.select().from(viewers)).map(({ id }) => id);
    await db.insert(titles).values(
      Array.from({ length: params.setup_ratings_enough }, (_, n) => ({
        imdbId: `tt99000${n + 10}`,
        name: `Film ${n}`,
        type: 'movie' as const,
      })),
    );
    await db.insert(embeddingModels).values(currentModel).onConflictDoNothing();
    await db.insert(titleEmbeddings).values({
      titleId: 'tt9900010',
      modelId: currentModel.id,
      embedding: Array(currentModel.dimension).fill(0.1),
      documentHash: 'x',
    });
    const all = await db.select().from(titles);
    for (const viewerId of ids) {
      await db
        .insert(titleOpinions)
        .values(all.map(({ imdbId }) => ({ titleId: imdbId, viewerId, opinion: 'liked' as const })));
      await addDossierVersion(db, { viewerId, body: 'Likes films.', note: '', source: 'manual' });
    }
    const [made] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    await db.insert(recommendationItems).values({ runId: made!.id, rowId: 'because', rank: 1, titleId: 'tt9900010', reason: 'x' });

    const data = await read();
    for (const { steps } of data.viewers) {
      expect(steps.filter(({ state }) => state !== 'done').map(({ id }) => id.split(':')[0])).toEqual(['tastes']);
    }
    expect(data.titles).toBe(1);
    expect((await send('/retry', {})).status).toBe(409);
  });
});

describe('putting setup away', () => {
  it('is kept for the account, can be taken back, and goes with the account', async () => {
    const { send, read } = await app();
    await send('/put-away', { away: true });
    await send('/put-away', { away: true });
    expect((await read()).putAway).toBe(true);
    await send('/put-away', { away: false });
    expect((await read()).putAway).toBe(false);
    await send('/put-away', { away: true });
    await db.delete(users);
    const { rows } = await db.execute('select count(*)::int as n from setup_put_away');
    expect(rows[0]).toEqual({ n: 0 });
  });
});

describe('the address of the first household’s addon', () => {
  const logged = () => (['log', 'warn', 'error'] as const).flatMap((level) => vi.mocked(console[level]).mock.calls.flat()).join('\n');
  beforeEach(() => {
    for (const level of ['warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  });

  it('is told to its admin each time, the same, and serves the addon', async () => {
    const { config, send } = await app();
    for (const again of [false, false, true]) {
      const response = await send('/addon', { again });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(addonSchema.parse(await response.json())).toEqual({ url: `http://localhost/${token}/manifest.json` });
    }
    expect((await createApp({ token, config, authSecret }).request(`/${token}/manifest.json`)).status).toBe(200);
    expect((await send('/addon', {})).status).toBe(400);
  });

  it('is the one the browser has, behind a proxy', async () => {
    const { config } = await app();
    await createAccount('boss', 'admin');
    const response = await createApp({ token, config, authSecret }).request('/api/start/addon', {
      method: 'POST',
      headers: { cookie: await sessionCookie('boss'), 'sec-fetch-site': 'same-origin', origin: 'https://addon.example', 'content-type': 'application/json' },
      body: '{"again":false}',
    });
    expect(await response.json()).toEqual({ url: `https://addon.example/${token}/manifest.json` });
  });

  it('is refused to a member and to a caller with no session', async () => {
    const { config } = await app();
    const [viewer] = await db.select().from(viewers).where(eq(viewers.slug, 'sam'));
    await createAccount('sam', 'user', viewer!.id);
    const hono = createApp({ token, config, authSecret });
    for (const [cookie, status] of [['', 401], [await sessionCookie('sam'), 403]] as const) {
      const response = await hono.request('/api/start/addon', {
        method: 'POST',
        headers: { cookie, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
        body: '{"again":false}',
      });
      expect(response.status).toBe(status);
      expect(await response.text()).not.toContain(token);
    }
  });

  it('leaves the token out of the page’s data and of the log', async () => {
    const { send } = await app();
    expect((await send('/addon', { again: false })).status).toBe(200);
    expect(await (await send('')).text()).not.toContain(token);
    expect(logged()).toMatch(/^POST \/api\/start\/addon 200 \d+ms$/m);
    expect(logged()).not.toContain(token);
  });

  it('leaves the token out of the log and of the reply when the route fails', async () => {
    const { send } = await app();
    const { stringify } = JSON;
    // As the reply is written, the one moment when the route holds the address
    const failure = vi.spyOn(JSON, 'stringify').mockImplementation((value, ...rest) => {
      if (addonSchema.safeParse(value).success) throw new Error(`failed for ${value.url}`);
      return stringify(value, ...(rest as []));
    });
    const response = await send('/addon', { again: false });
    failure.mockRestore();
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
    expect(logged()).toContain('Request failed: failed for http://localhost/<redacted>/manifest.json');
    expect(logged()).toMatch(/^POST \/api\/start\/addon 500 \d+ms$/m);
    expect(logged()).not.toContain(token);
  });
});
