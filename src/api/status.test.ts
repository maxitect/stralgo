import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, password, sessionCookie, signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { openCall, startRun, versionId } from '../db/categories.js';
import { rebuildAfterAnswers } from '../db/job-requests.js';
import { withJobRun } from '../db/job-run.js';
import { countPlayerEvent } from '../db/player-events.js';
import { categoryCallTitles, dossierRefreshes, jobRequests, jobRuns, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { params } from '../engine/params.js';
import { activeViewers } from '../db/labels.js';
import { ensureViewers } from '../db/viewers.js';
import { sync } from '../jobs/sync.js';
import { statusAlertSchema, statusSchema } from './schema/status.js';

const db = useTestDb();

const token = 'a'.repeat(64);
const config = configSchema.parse({
  viewers: [
    { slug: 'alex', name: 'Alex' },
    { slug: 'sam', name: 'Sam' },
  ],
  region: 'GB',
  curator: { enabled: true },
  dossierRefresh: { enabled: true },
  categories: { enabled: true, maxPerRunUsd: 1, maxPerMonthUsd: 2 },
});
const app = () => signedInApp({ token, config });

const DAY = 24 * 60 * 60_000;
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'stralgo-status-'));
  vi.stubEnv('BACKUP_DIR', directory);
  vi.stubEnv('ANTHROPIC_API_KEY', 'dummy-key');
  vi.stubEnv('STREMIO_AUTH_KEY', 'dummy-stremio-key');
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  await ensureViewers(db, config);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

const failRun = (jobName: string, ago = 0, error = 'boom at https://example.invalid/secret') => {
  const at = new Date(Date.now() - ago);
  return db.insert(jobRuns).values({ jobName, startedAt: at, finishedAt: at, outcome: 'failed', error });
};
const requests = async () => (await db.select().from(jobRequests)).map(({ jobName, argument }) => `${jobName} ${argument}`.trim());

const read = async (client: ReturnType<typeof app>) => statusSchema.parse(await (await client.request('/api/status')).json());
const alert = async (client: ReturnType<typeof app>) =>
  statusAlertSchema.parse(await (await client.request('/api/status/alert')).json());
const post = (client: ReturnType<typeof app>, path: string, body: unknown) =>
  client.request(`/api/status/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const run = (client: ReturnType<typeof app>, job: string, paid?: boolean) => post(client, 'run', { job, paid });

describe('the age of TMDB’s data', () => {
  it('is shown, and called out to the admin once it reaches the limit', async () => {
    const admin = app();
    expect((await read(admin)).tmdb).toBeNull();
    const at = (days: number) => new Date(Date.now() - days * 86_400_000);
    const film = { imdbId: 'tt9900001', tmdbId: 1, name: 'A Film', type: 'movie' as const };
    await db.insert(titles).values({ ...film, enrichedAt: at(params.tmdb_max_age_days - 1) });
    expect((await read(admin)).tmdb).toMatchObject({ days: params.tmdb_max_age_days - 1, limit: params.tmdb_max_age_days, late: false });
    expect((await alert(admin)).tmdbLate).toBe(false);
    await db.update(titles).set({ enrichedAt: at(params.tmdb_max_age_days) });
    expect((await read(admin)).tmdb).toMatchObject({ late: true });
    expect((await alert(admin)).tmdbLate).toBe(true);
  });
});

describe('a failed job', () => {
  it('is named to the admin, runs again and is no longer named once it succeeds', async () => {
    const admin = app();
    await failRun('ratings');
    expect(await alert(admin)).toEqual({ failed: ['Fetch ratings'], stremio: null, tmdbLate: false });
    const job = (await read(admin)).jobs.find(({ id }) => id === 'ratings')!;
    expect(job).toMatchObject({ failed: true, asked: false, last: { outcome: 'failed' }, run: { cost: null, blocked: null } });
    // The error's own text stays on the server
    expect(JSON.stringify(await read(admin))).not.toContain('example.invalid');

    expect((await run(admin, 'ratings')).status).toBe(204);
    expect(await requests()).toEqual(['ratings']);
    expect((await read(admin)).jobs.find(({ id }) => id === 'ratings')!.asked).toBe(true);

    // Under way it says nothing yet: the line stays until a run succeeds
    await db.insert(jobRuns).values({ jobName: 'ratings' });
    expect((await alert(admin)).failed).toEqual(['Fetch ratings']);
    await withJobRun(db, 'ratings', async () => {});
    expect((await alert(admin)).failed).toEqual([]);
    expect((await run(admin, 'ratings')).status).toBe(409);
  });

  it.each([
    ['embed added', 'Prepare added titles', 'embed'],
    ['push right after', 'Notify right after', 'push'],
  ])('is no longer named once the job that stands in for it succeeds: %s', async (id, name, daily) => {
    const admin = app();
    await failRun(id, 1000);
    expect((await alert(admin)).failed).toEqual([name]);
    await withJobRun(db, daily, async () => {});
    expect((await alert(admin)).failed).toEqual([]);
  });

  it('is named when it marks films in Stremio, unless that is switched off', async () => {
    await failRun('mark-watched');
    const off = signedInApp({ token, config: { ...config, stremioMarks: { enabled: false } } });
    expect((await alert(off)).failed).toEqual([]);
    const on = app();
    expect((await alert(on)).failed).toEqual(['Tell Stremio what you watched and liked']);
    expect((await run(on, 'mark-watched')).status).toBeLessThan(300);
    expect(await requests()).toEqual(['mark-watched']);
  });

  it('is not said to be asked for by a rebuild that waits for the answers to stop', async () => {
    const admin = app();
    await failRun('rebuild');
    await rebuildAfterAnswers(db);
    const asked = async () => (await read(admin)).jobs.find(({ id }) => id === 'rebuild')!.asked;
    expect(await asked()).toBe(false);
    expect((await run(admin, 'rebuild')).status).toBe(204);
    expect(await asked()).toBe(true);
    expect((await requests()).sort()).toEqual(['mark-watched', 'rebuild']);
  });

  it('asks for the weekly expansion with all its sources', async () => {
    await failRun('expand tmdb_discover tmdb_trending people');
    expect((await run(app(), 'expand tmdb_discover tmdb_trending people')).status).toBe(204);
    expect(await requests()).toEqual(['expand tmdb_discover tmdb_trending people']);
  });
});

describe('the Stremio connection', () => {
  const syncAgainst = async (reply: () => Response | Promise<Response>) => {
    await db.delete(jobRuns);
    vi.stubGlobal('fetch', async () => reply());
    await expect(withJobRun(db, 'sync', () => sync(db))).rejects.toThrow();
    vi.unstubAllGlobals();
  };

  it('asks for a new key only when the key is refused, not when Stremio is out', async () => {
    const admin = app();
    // What the API answers to a key it does not know
    await syncAgainst(() => Response.json({ error: { code: 1, message: 'Session does not exist' } }));
    expect((await read(admin)).stremio.problem).toBe('key');
    expect((await alert(admin)).stremio).toBe('key');

    const outages = [
      () => new Response('', { status: 503 }),
      () => new Response('<html>Down</html>'),
      () => Promise.reject(new TypeError('fetch failed')),
    ];
    for (const outage of outages) {
      await syncAgainst(outage);
      expect((await read(admin)).stremio.problem).toBe('unreachable');
    }
    await syncAgainst(() => Response.json({ error: { message: 'Something else' } }));
    expect((await read(admin)).stremio.problem).toBe('other');
  });
});

describe('what the players tell', () => {
  it('is counted for the admin by day and kind', async () => {
    const admin = app();
    expect((await read(admin)).playerEvents).toEqual([]);
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone }).format(new Date());
    for (const action of ['start', 'start', 'stop'] as const) await countPlayerEvent(db, { day, action });
    expect((await read(admin)).playerEvents).toEqual([{ day: expect.any(String), start: 2, pause: 0, stop: 1 }]);
  });
});

describe('a paid job', () => {
  const paid = ['curator', 'dossier-refresh', 'categories', 'embed'];
  // Eight days ago: before the curator's last time, and before today
  const failAll = () => Promise.all(paid.map((name) => failRun(name, 8 * DAY)));

  it('does not start without the question', async () => {
    const admin = app();
    await failAll();
    const jobs = (await read(admin)).jobs;
    for (const id of paid) {
      expect(jobs.find((job) => job.id === id)!.run!.cost).toBeTruthy();
      expect((await run(admin, id)).status).toBe(409);
    }
    expect(await requests()).toEqual([]);
    // The curator's own rule refuses it even then: see below
    const agreed = paid.filter((id) => id !== 'curator');
    for (const id of agreed) expect((await run(admin, id, true)).status).toBe(204);
    expect((await requests()).sort()).toEqual([...agreed].sort());
  });

  it('is not run again by the curator’s once-a-week rule', async () => {
    const admin = app();
    await failRun('curator');
    expect((await run(admin, 'curator', true)).status).toBe(409);

    // Nor when this week's is still to start, behind another chain: both would be paid for
    await db.delete(jobRuns);
    await failRun('curator', 8 * DAY);
    expect((await run(admin, 'curator', true)).status).toBe(409);
    expect(await requests()).toEqual([]);
  });

  it('is not asked for twice, before its run or during it', async () => {
    const admin = app();
    await failRun('embed');
    const statuses = (await Promise.all([run(admin, 'embed', true), run(admin, 'embed', true)])).map(({ status }) => status);
    expect(statuses).toEqual([204, 204]);
    expect(await requests()).toEqual(['embed']);

    await db.update(jobRequests).set({ startedAt: new Date() });
    await db.insert(jobRuns).values({ jobName: 'embed' });
    expect((await run(admin, 'embed', true)).status).toBe(409);
    expect(await requests()).toEqual(['embed']);
  });

  it('asks for no second dossier in a day', async () => {
    await failRun('dossier-refresh');
    const [alex] = await activeViewers(db);
    await db.insert(dossierRefreshes).values({ viewerId: alex!.id });
    expect((await run(app(), 'dossier-refresh', true)).status).toBe(409);
    expect(await requests()).toEqual([]);
  });

  it('asks for no category run once the month’s limit is spent', async () => {
    await failRun('categories --all');
    await db.insert(titles).values({ imdbId: 'tt9900001', name: 'First Film', type: 'movie' });
    const version = await versionId('a-hash', { drama: 'A definition' });
    const { id } = await startRun({ kind: 'all', versionId: version, model: 'a-model', startedAt: new Date() });
    await openCall(
      { runId: id, batched: true, reservedUsd: 2 },
      [[{ titleId: 'tt9900001', inputHash: 'x' }]],
      { perRun: 9, perMonth: 9 },
      'UTC',
      new Date(),
    );
    const admin = app();
    expect((await run(admin, 'categories', true)).status).toBe(409);
    expect(await requests()).toEqual([]);
  });

  it('shows every category run that is not over', async () => {
    const version = await versionId('a-hash', { drama: 'A definition' });
    const runs = { versionId: version, model: 'a-model' };
    await startRun({ ...runs, kind: 'all', startedAt: new Date(Date.now() - DAY) });
    await startRun({ ...runs, kind: 'new', startedAt: new Date() });
    expect((await read(app())).categoryRuns.map(({ about }) => about.split(',')[0])).toEqual([
      'The run over the catalogue',
      'A run for new titles',
    ]);
    expect(await db.select().from(categoryCallTitles)).toEqual([]);

    // Switched off with a batch under way: what was paid for is still taken in, and nothing more is asked for
    await failRun('categories --all');
    const off = signedInApp({ token, config: { ...config, categories: { ...config.categories, enabled: false } } });
    const page = await read(off);
    expect(page.categoryRuns).toHaveLength(2);
    expect(page.jobs.map(({ id }) => id)).toContain('categories');
    expect((await run(off, 'categories', true)).status).toBe(409);
  });
});

describe('a backup', () => {
  const name = 'stralgo-2026-01-04.sql.gz';

  it('is downloaded by the admin alone, with the password again, and never cached', async () => {
    await writeFile(join(directory, 'stralgo-2025-12-28.sql.gz'), 'older');
    await writeFile(join(directory, name), 'the newest dump');
    const application = createApp({ token, config, authSecret });
    await createAccount('boss', 'admin');
    await createAccount('member', 'user', (await activeViewers(db))[0]!.id);
    const download = async (username: string | undefined, secret: string) =>
      application.request('/api/status/download', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'sec-fetch-site': 'same-origin',
          ...(username && { cookie: await sessionCookie(username) }),
        },
        body: JSON.stringify({ password: secret }),
      });

    expect((await download(undefined, password)).status).toBe(401);
    expect((await download('member', password)).status).toBe(403);
    const wrong = await download('boss', 'not the password');
    expect(wrong.status).toBe(403);
    expect(await wrong.text()).not.toContain('dump');

    const right = await download('boss', password);
    expect(right.status).toBe(200);
    expect(right.headers.get('cache-control')).toBe('no-store');
    expect(right.headers.get('content-disposition')).toBe(`attachment; filename="${name}"`);
    expect(await right.text()).toBe('the newest dump');

    // Guessing is limited, as signing in is
    const statuses = [];
    for (let attempt = 0; attempt < 6; attempt += 1) statuses.push((await download('boss', 'not the password')).status);
    expect(statuses.at(-1)).toBe(429);
  });

  it('is described by what the directory holds, and offered for now', async () => {
    const admin = app();
    expect((await read(admin)).backups).toEqual({ visible: true, last: null });
    await writeFile(join(directory, name), 'x'.repeat(2048));
    expect((await read(admin)).backups!.last!.size).toBe('2 KB');
    // No failure is needed for _Back up now_
    expect((await run(admin, 'backup')).status).toBe(204);
    expect(await requests()).toEqual(['backup']);

    // One was made, and not where this process looks: an override moved the directory for the scheduler alone
    await rm(join(directory, name));
    await withJobRun(db, 'backup', async () => {});
    expect((await read(admin)).backups).toEqual({ visible: false, last: null });

    vi.stubEnv('BACKUP_DIR', join(directory, 'absent'));
    expect((await read(admin)).backups).toEqual({ visible: false, last: null });
  });
});
