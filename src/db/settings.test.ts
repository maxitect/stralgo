import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from '../config.js';
import { saveChoice } from './ai-settings.js';
import { householdSettings, jobTimes, releaseRegions, viewers } from './schema/index.js';
import { clockChanges, currentSettings, dayTaken, savedSettings, saveSettings, stremioSwitches } from './settings.js';
import { useTestDb } from './test-db.js';
import { ensureViewers } from './viewers.js';

const db = useTestDb();
const example = configSchema.parse(JSON.parse(readFileSync('config.example.json', 'utf8')));
const alone = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' });
const times = { curator: '06:30', rebuild: '06:15' };

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const names = () => db.select({ slug: viewers.slug, name: viewers.name }).from(viewers).orderBy(viewers.position);

describe('an instance that saved nothing', () => {
  it.each([
    ['one viewer', alone],
    ['two viewers', example],
  ])('with %s has the settings of its file', async (_case, config) => {
    await ensureViewers(db, config);
    expect(await currentSettings(db, config)).toEqual(config);
    expect(await savedSettings(db)).toEqual([]);
    expect(await clockChanges(db)).toEqual({ timezone: undefined, times: new Map() });
  });
});

describe('what is saved', () => {
  beforeEach(() => ensureViewers(db, example));

  it('is only what differs, and wins over the file from then on', async () => {
    await saveSettings(
      db,
      { rows: { ...example.rows, picks: 'Fresh picks' }, region: example.region, timezone: 'Asia/Tokyo', times: { curator: '07:45', rebuild: '06:15' } },
      example,
      times,
    );
    expect(await savedSettings(db)).toEqual(['timezone', 'rows.picks', 'times.curator']);
    // The file is edited afterwards: it still counts for all that was not saved here
    const edited = { ...example, region: 'FR', timezone: 'UTC', rows: { ...example.rows, picks: 'From the file', shared: 'Both' } };
    expect(await currentSettings(db, edited)).toEqual({
      ...edited,
      timezone: 'Asia/Tokyo',
      schedule: { curator: '07:45' },
      rows: { ...edited.rows, picks: 'Fresh picks' },
    });
  });

  it('holds the release regions in their order, and the limits', async () => {
    const limits = { maxPerRunUsd: 2.5, maxPerMonthUsd: 4 };
    await saveSettings(db, { region: 'FR', releaseRegions: ['FR', 'BE'], language: 'fr-FR', limits }, example, times);
    const now = await currentSettings(db, example);
    expect(now).toMatchObject({ region: 'FR', releaseRegions: ['FR', 'BE'], language: 'fr-FR', categories: limits });
  });

  it('keeps a viewer’s name through a start of the server, and no other', async () => {
    await saveSettings(db, { viewers: [{ slug: 'alex', name: 'Ash' }, { slug: 'sam', name: 'Sam' }] }, example, times);
    const renamed = { ...example, viewers: example.viewers.map(({ slug }) => ({ slug, name: `${slug} in the file` })) };
    await ensureViewers(db, renamed);
    expect(await names()).toEqual([
      { slug: 'alex', name: 'Ash' },
      { slug: 'sam', name: 'sam in the file' },
    ]);
    expect((await currentSettings(db, renamed)).viewers.map(({ name }) => name)).toEqual(['Ash', 'sam in the file']);
  });

  it('keeps the choice of who runs a feature beside the rest', async () => {
    await saveChoice(db, { feature: 'categories', enabled: true, provider: 'host' });
    await saveSettings(db, { limits: { maxPerRunUsd: 1, maxPerMonthUsd: 2 } }, example, times);
    expect((await currentSettings(db, example)).categories).toEqual({ enabled: true, runtime: 'host', maxPerRunUsd: 1, maxPerMonthUsd: 2 });
  });

  it('that no longer passes its check is left out, so that nothing stops', async () => {
    await db.insert(householdSettings).values({ language: 'not a language', timezone: 'Europe/Atlantis', timezoneChosenAt: new Date() });
    expect(await currentSettings(db, example)).toEqual(example);
  });

  it('and was then edited by hand costs only itself, whatever it is', async () => {
    await saveSettings(db, { region: 'FR', releaseRegions: ['FR'], times: { rebuild: '09:15' } }, example, times);
    await db.update(viewers).set({ name: '', nameChosen: true }).where(eq(viewers.slug, 'alex'));
    // Node knows this zone and PostgreSQL does not, so that a query with it would fail
    await db.update(householdSettings).set({ timezone: 'US/Pacific-New', timezoneChosenAt: new Date() });
    const now = await currentSettings(db, example);
    expect(now).toEqual({ ...example, region: 'FR', releaseRegions: ['FR'], schedule: { ...example.schedule, rebuild: '09:15' } });
    expect(await savedSettings(db)).toEqual(['region', 'releaseRegions', 'times.rebuild']);
  });

  it('by two admins at once is saved whole, and neither undoes the other', async () => {
    await Promise.all([
      ...[['FR', 'BE'], ['DE', 'AT'], ['ES', 'PT']].map((releaseRegions) => saveSettings(db, { releaseRegions }, example, times)),
      saveSettings(db, { rows: { picks: 'Fresh picks' } }, example, times),
      saveSettings(db, { rows: { because: 'Since you saw' } }, example, times),
    ]);
    const now = await currentSettings(db, example);
    expect(['FR,BE', 'DE,AT', 'ES,PT']).toContain(now.releaseRegions.join());
    expect(now.rows).toEqual({ ...example.rows, picks: 'Fresh picks', because: 'Since you saw' });
  });

  it('is told from what holds at that moment, not from what the caller last read', async () => {
    await saveSettings(db, { timezone: 'Asia/Tokyo', language: 'fr-FR' }, example, times);
    // Back to the value of the file, by a request that still held it
    await saveSettings(db, { language: example.language }, example, times);
    expect(await currentSettings(db, example)).toEqual({ ...example, timezone: 'Asia/Tokyo' });
  });

  it('as a region alone takes the release regions with it, where they were that region alone', async () => {
    await saveSettings(db, { region: 'FR' }, alone, times);
    expect(await currentSettings(db, alone)).toMatchObject({ region: 'FR', releaseRegions: ['FR'] });
    await saveSettings(db, { region: 'DE', releaseRegions: ['FR'] }, alone, times);
    expect(await currentSettings(db, alone)).toMatchObject({ region: 'DE', releaseRegions: ['FR'] });
    await saveSettings(db, { region: 'ES' }, alone, times);
    expect(await currentSettings(db, alone)).toMatchObject({ region: 'ES', releaseRegions: ['FR'] });
  });

  it('dates a change of the clock, for what may be done once a day', async () => {
    const then = new Date('2026-12-23T23:50:00Z');
    const now = new Date('2026-12-24T00:10:00Z');
    expect((await dayTaken(db, 'UTC'))(then, now)).toBe(false);
    await saveSettings(db, { timezone: 'UTC' }, example, times, new Date('2026-12-23T23:55:00Z'));
    expect((await dayTaken(db, 'UTC'))(then, now)).toBe(true);
    // Long after the change, a new day is a new day
    expect((await dayTaken(db, 'UTC'))(new Date('2026-12-28T23:50:00Z'), new Date('2026-12-29T00:10:00Z'))).toBe(false);
  });
});

describe('the database refuses', () => {
  it.each([
    ['a second row', () => db.insert(householdSettings).values([{ region: 'GB' }, { region: 'GB' }])],
    ['a region that is no code', () => db.insert(householdSettings).values({ region: 'gbr' })],
    ['an empty row name', () => db.insert(householdSettings).values({ rowPicks: '' })],
    ['a time zone with no date', () => db.insert(householdSettings).values({ timezone: 'UTC' })],
    ['a limit of nothing', () => db.insert(householdSettings).values({ categoryRunUsd: 0 })],
    ['a release region that is no code', () => db.insert(releaseRegions).values({ position: 0, region: 'uk' })],
    ['a time that is no time', () => db.insert(jobTimes).values({ job: 'curator', at: '24:00' })],
    ['a job that starts no chain', () => db.insert(jobTimes).values({ job: 'enrich' as never, at: '06:00' })],
  ])('%s', async (_case, insert) => {
    await expect(insert()).rejects.toThrow();
  });
});

it('saves many changes at once without one waiting for a connection that the others hold', async () => {
  const change = { stremio: { marks: false } };
  await Promise.all(Array.from({ length: 8 }, () => saveSettings(db, change, example, times)));
  expect((await stremioSwitches(db, example)).marks).toEqual({ on: false, by: 'app' });
});
