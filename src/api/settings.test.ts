import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { manifestSchema } from '../addon/schemas.js';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { waitingRequests } from '../db/job-requests.js';
import { householdSettings, jobRuns, jobTimes, releaseRegions, stremioReplacement } from '../db/schema/index.js';
import { chainHead } from '../db/schema/settings.js';
import { announce, readAnnouncement } from '../db/stremio-likes.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { chainHeads } from '../schedule.js';
import { type settingsSaveSchema, settingsPageSchema, settingsRefusedSchema } from './schema/settings.js';
import { sessionSchema } from './schema/session.js';
import { statusSchema } from './schema/status.js';

const db = useTestDb();
const token = 'a'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const config = configSchema.parse({ viewers: [alex, sam], region: 'GB', timezone: 'Europe/London', language: 'en-GB' });
type App = ReturnType<typeof signedInApp>;
let app: App;

beforeEach(async () => {
  vi.stubEnv('ANTHROPIC_API_KEY', undefined);
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  await ensureViewers(db, config);
  app = signedInApp({ token, config });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const post = (path: string, body: unknown) =>
  app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const save = (body: z.input<typeof settingsSaveSchema>) => post('/api/settings', body);
const read = async () => settingsPageSchema.parse(await (await app.request('/api/settings')).json());
const rowNames = async () =>
  manifestSchema.parse(await (await app.request(`/${token}/manifest.json`)).json()).catalogs.map(({ name }) => name);

const rows = { shared: 'Both', viewer: '{name} alone', single: 'Yours', picks: 'Picked', because: 'Since you saw' };
const place = { group: 'place' as const, region: 'FR', releaseRegions: ['FR', 'BE'], language: 'fr-FR' };

describe('a change', () => {
  it('has a place in the database for the time of every chain', () => {
    expect([...chainHead.enumValues].sort()).toEqual(chainHeads().sort());
  });

  it('of the names shows at once, in the app and in the manifest', async () => {
    expect(await rowNames()).toContain('For Alex');
    expect((await save({ group: 'viewers', viewers: [{ slug: 'alex', name: 'Ash' }, sam] })).status).toBe(204);
    expect((await save({ group: 'rows', rows })).status).toBe(204);
    expect(await rowNames()).toEqual(['Picked by us', 'Both', 'Both', 'Ash alone', 'Ash alone', 'Sam alone', 'Sam alone', 'Since you saw']);
    const session = sessionSchema.parse(await (await app.request('/api/session')).json());
    expect(session.viewers.map(({ name }) => name)).toEqual(['Ash', 'Sam']);
  });

  it('of the region, time zone, times and limits is what every page shows next', async () => {
    expect((await save(place)).status).toBe(204);
    expect((await save({ group: 'timezone', timezone: 'Asia/Tokyo' })).status).toBe(204);
    expect((await save({ group: 'times', times: { rebuild: '21:40' } })).status).toBe(204);
    expect((await save({ group: 'limits', limits: { maxPerRunUsd: 1.5, maxPerMonthUsd: 3 } })).status).toBe(204);
    const page = await read();
    expect(page).toMatchObject({
      region: 'FR',
      releaseRegions: ['FR', 'BE'],
      language: 'fr-FR',
      timezone: 'Asia/Tokyo',
      limits: { maxPerRunUsd: 1.5, maxPerMonthUsd: 3 },
    });
    expect(page.times.find(({ job }) => job === 'rebuild')).toMatchObject({ at: '21:40', weekly: false });
    expect(page.saved).toEqual([
      'region', 'language', 'timezone', 'limits.maxPerRunUsd', 'limits.maxPerMonthUsd', 'releaseRegions', 'times.rebuild',
    ]);
    // In French, at 21:40 in Tokyo
    const status = statusSchema.parse(await (await app.request('/api/status')).json());
    expect(status.jobs.find(({ id }) => id === 'rebuild')!.due).toContain('21:40');
    const ai = (await (await app.request('/api/ai')).json()) as { features: { id: string; providers: { limits: string }[] }[] };
    expect(ai.features.find(({ id }) => id === 'categories')!.providers[0]!.limits).toContain('$1.50 a run and $3.00 a month');
  });

  it('that changes nothing saves nothing', async () => {
    const { rows, region, releaseRegions, language, timezone, times, limits, viewers } = await read();
    await save({ group: 'viewers', viewers });
    await save({ group: 'rows', rows });
    await save({ group: 'place', region, releaseRegions, language });
    await save({ group: 'timezone', timezone });
    await save({ group: 'times', times: Object.fromEntries(times.map(({ job, at }) => [job, at])) });
    await save({ group: 'limits', limits: limits! });
    expect((await read()).saved).toEqual([]);
    expect(await db.select().from(householdSettings)).toEqual([]);
  });

  it('of one field leaves the rest as another admin has saved it meanwhile', async () => {
    await save({ group: 'viewers', viewers: [{ slug: 'alex', name: 'Ash' }] });
    await save({ group: 'viewers', viewers: [{ slug: 'sam', name: 'Sandy' }] });
    await save({ group: 'rows', rows: { picks: 'Picked' } });
    await save({ group: 'place', region: 'FR' });
    const page = await read();
    expect(page.viewers.map(({ name }) => name)).toEqual(['Ash', 'Sandy']);
    expect(page.rows).toEqual({ ...config.rows, picks: 'Picked' });
    expect(page).toMatchObject({ region: 'FR', releaseRegions: ['FR'], language: 'en-GB' });
  });

  it('of the time zone is to one of the zones on offer', async () => {
    const { zones } = await read();
    expect(zones).toEqual(expect.arrayContaining(['UTC', 'Europe/London', 'Pacific/Kiritimati']));
    // Node knows it, PostgreSQL does not
    expect(zones).not.toContain('US/Pacific-New');
    expect((await save({ group: 'timezone', timezone: 'US/Pacific-New' })).status).toBe(400);
  });

  it('is possible beside a name in the file that is longer than the app takes', async () => {
    const long = 'x'.repeat(80);
    app = signedInApp({ token, config: { ...config, rows: { ...config.rows, shared: long } } });
    expect((await read()).rows.shared).toBe(long);
    expect((await save({ group: 'rows', rows: { picks: 'Picked' } })).status).toBe(204);
  });

  it('can ask for the home release dates again', async () => {
    expect((await post('/api/settings/recheck', {})).status).toBe(204);
    expect((await waitingRequests(db, 'enrich')).map(({ argument }) => argument)).toEqual(['--recheck-home-release']);
    expect((await read()).recheck).toEqual({ films: 0, minutes: 1, waiting: true });
  });
});

describe('a bad value', () => {
  const good = { region: 'GB', releaseRegions: ['GB'], language: 'en-GB' };
  it.each<[string, unknown, string]>([
    ['no viewer name', { group: 'viewers', viewers: [{ slug: 'alex', name: '' }] }, 'viewers.0.name'],
    ['a viewer who is not one', { group: 'viewers', viewers: [{ slug: 'kim', name: 'Kim' }] }, 'viewers.0.slug'],
    ['an empty row name', { group: 'rows', rows: { ...rows, picks: '' } }, 'rows.picks'],
    ['a row name PostgreSQL cannot store', { group: 'rows', rows: { ...rows, because: 'a\u0000b' } }, 'rows.because'],
    ['a region that is no code', { group: 'place', ...good, region: 'Britain' }, 'region'],
    ['a release region that is no code', { group: 'place', ...good, releaseRegions: ['GB', 'usa'] }, 'releaseRegions.1'],
    ['no release region', { group: 'place', ...good, releaseRegions: [] }, 'releaseRegions'],
    ['a release region twice', { group: 'place', ...good, releaseRegions: ['GB', 'GB'] }, 'releaseRegions'],
    ['a language that is no tag', { group: 'place', ...good, language: 'english please' }, 'language'],
    ['a time zone there is not', { group: 'timezone', timezone: 'Europe/Atlantis' }, 'timezone'],
    ['an offset for a zone', { group: 'timezone', timezone: '+01:00' }, 'timezone'],
    ['a time that is no time', { group: 'times', times: { rebuild: '7:00' } }, 'times.rebuild'],
    ['a limit of nothing', { group: 'limits', limits: { maxPerRunUsd: 0, maxPerMonthUsd: 1 } }, 'limits.maxPerRunUsd'],
    ['a limit that is no number', { group: 'limits', limits: { maxPerRunUsd: 1, maxPerMonthUsd: null } }, 'limits.maxPerMonthUsd'],
  ])('such as %s is refused at its field, and the last good settings stand', async (_case, body, field) => {
    await save({ group: 'rows', rows });
    const before = await read();
    const response = await post('/api/settings', body);
    expect(response.status).toBe(400);
    expect(Object.keys(settingsRefusedSchema.parse(await response.json()).errors)).toEqual([field]);
    expect(await read()).toEqual(before);
    expect(await db.select().from(jobTimes)).toEqual([]);
    expect(await db.select().from(releaseRegions)).toEqual([]);
  });

  it('under a job that starts no chain is refused', async () => {
    expect((await post('/api/settings', { group: 'times', times: { enrich: '07:00' } })).status).toBe(400);
  });

  it('for a key or the addon’s id has no place to go', async () => {
    for (const body of [{ group: 'addon', id: 'x' }, { group: 'rows', rows: { ...rows, id: 'x' } }]) {
      expect((await post('/api/settings', body)).status).toBe(400);
    }
  });
});

describe('stralgo’s answers replace what is in Stremio (SPEC §4.4)', () => {
  const step = (name: string, countedAt?: Date) => post('/api/settings/stremio/replace', { step: name, countedAt: countedAt?.toISOString() });
  const replace = async () => (await read()).stremio.replace;

  it('is off, counts first, and takes a yes only for numbers that were counted lately', async () => {
    expect(await replace()).toMatchObject({ state: 'off' });
    expect((await step('confirm')).status).toBe(400);
    expect((await step('confirm', new Date())).status).toBe(409);
    expect((await step('count')).status).toBe(204);
    expect(await replace()).toMatchObject({ state: 'counting', failed: false });
    expect(await waitingRequests(db, 'mark-watched')).toMatchObject([{ argument: '--count' }]);

    const old = new Date(Date.now() - 3_600_000);
    await db.update(stremioReplacement).set({ countedAt: old });
    expect(await replace()).toMatchObject({ state: 'off' });
    expect((await step('confirm', old)).status).toBe(409);

    await step('count');
    const countedAt = new Date();
    await db.update(stremioReplacement).set({ countedAt, marks: true, marksRemoved: 2 });
    expect(await replace()).toMatchObject({ state: 'counted', marksRemoved: 2, countedAt: countedAt.toISOString() });
    // Numbers that another page counted meanwhile are not the ones agreed to
    expect((await step('confirm', new Date(countedAt.getTime() - 1000))).status).toBe(409);
    expect((await step('confirm', countedAt)).status).toBe(204);
    expect(await replace()).toMatchObject({ state: 'on', marks: true, likes: false });
    // Tapped on again, what was agreed to stays
    await step('count');
    expect(await replace()).toMatchObject({ state: 'on' });
    expect((await step('off')).status).toBe(204);
    expect(await replace()).toMatchObject({ state: 'off', marksRemoved: 0 });
  });

  it('says that a count failed, or was cut off, and nothing of another run', async () => {
    await step('count');
    await db.insert(jobRuns).values({ jobName: 'mark-watched', outcome: 'failed', error: 'no', startedAt: new Date(Date.now() + 1000), finishedAt: new Date(Date.now() + 1000) });
    expect(await replace()).toMatchObject({ state: 'counting', failed: false });
    await db.update(stremioReplacement).set({ failedAt: new Date() });
    expect(await replace()).toMatchObject({ state: 'counting', failed: true });
    await step('count');
    expect(await replace()).toMatchObject({ state: 'counting', failed: false });
    await db.update(stremioReplacement).set({ askedAt: new Date(Date.now() - 3_600_000) });
    expect(await replace()).toMatchObject({ state: 'counting', failed: true });
  });

  it('refuses another step', async () => {
    expect((await step('yes')).status).toBe(400);
  });
});

describe('what is written to Stremio (SPEC §4.4)', () => {
  const later = () => waitingRequests(db, 'mark-watched');

  it('is switched on and off apart, and the next run is asked for', async () => {
    expect((await read()).stremio).toMatchObject({ marks: { on: true }, likes: { on: false }, startsAt: null });
    expect((await save({ group: 'stremio', stremio: { likes: true } })).status).toBe(204);
    expect((await save({ group: 'stremio', stremio: { marks: false } })).status).toBe(204);
    const page = await read();
    expect(page.stremio).toMatchObject({ marks: { on: false }, likes: { on: true } });
    expect(page.saved).toEqual(['stremio.marks', 'stremio.likes']);
    // Not at once, so that a tap can be taken back
    expect(await later()).toMatchObject([{ argument: '--later', notBefore: expect.any(Date) }]);

    expect((await save({ group: 'stremio', stremio: { marks: true, likes: false } })).status).toBe(204);
    expect((await read()).stremio).toMatchObject({ marks: { on: true }, likes: { on: false } });
  });

  it('keeps nothing for a switch that already is so', async () => {
    await save({ group: 'stremio', stremio: { marks: true, likes: false } });
    expect((await read()).saved).toEqual([]);
  });

  it('starts on Start now, and tells when the films would start by themselves', async () => {
    await announce(db, new Date());
    expect((await read()).stremio.startsAt).not.toBeNull();
    expect((await post('/api/settings/stremio/start', {})).status).toBe(204);
    expect((await read()).stremio.startsAt).toBeNull();
    expect((await readAnnouncement(db))!.startedAt).not.toBeNull();
    expect(await later()).toMatchObject([{ argument: '--later', notBefore: null }]);
  });
});
