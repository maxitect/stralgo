import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { impressions, jobRuns, librarySnapshots, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { hasPlayed } from '../engine/engagement.js';
import { conversionStats, reachesTarget } from './stats.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
// A Friday: its week starts on Monday 2026-07-13
const now = new Date('2026-07-17T12:00:00Z');
const week = '2026-07-13';

const unplayed = {
  timeWatched: 0,
  timeOffset: 0,
  duration: 0,
  overallTimeWatched: 0,
  timesWatched: 0,
  flaggedWatched: 0,
};

async function addTitle(titleId: string) {
  await db.insert(titles).values({ imdbId: titleId, name: titleId, type: 'movie' }).onConflictDoNothing();
}

async function snapshot(titleId: string, lastWatched: string, values: Partial<typeof librarySnapshots.$inferInsert> = {}) {
  await addTitle(titleId);
  await db.insert(librarySnapshots).values({
    titleId,
    name: titleId,
    stremioType: 'movie',
    removed: false,
    temp: false,
    mtime: new Date(lastWatched),
    lastWatched: new Date(lastWatched),
    ...unplayed,
    timeWatched: 1000,
    ...values,
  });
}

async function show(titleId: string, rowId: string, at: string, shownOn = at.slice(0, 10)) {
  await addTitle(titleId);
  await db.insert(impressions).values({ titleId, rowId, position: 1, shownOn, createdAt: new Date(at) });
}

const stats = (timeZone = 'UTC') => conversionStats(timeZone, now);
const rowsOf = async (timeZone?: string) =>
  Object.fromEntries((await stats(timeZone)).byRow.map((row) => [`${row.week} ${row.rowId}`, [row.shown, row.opened]]));
const weekOf = async (start: string, timeZone?: string) => (await stats(timeZone)).measure.find((one) => one.week === start);

describe('conversions by row', () => {
  it('counts a title shown on Monday and played on Wednesday as opened for that row', async () => {
    await show('tt9900001', 'for-us-movie', '2026-07-13T19:00:00Z');
    await snapshot('tt9900001', '2026-07-15T20:00:00Z');
    expect(await rowsOf()).toEqual({ [`${week} for-us-movie`]: [1, 1] });
  });

  it('counts a title shown and never played as shown only', async () => {
    await show('tt9900001', 'for-us-movie', '2026-07-13T19:00:00Z');
    // Stremio sets `lastWatched` on a title only added to the library
    await snapshot('tt9900001', '2026-07-15T20:00:00Z', { timeWatched: 0 });
    expect(await rowsOf()).toEqual({ [`${week} for-us-movie`]: [1, 0] });
  });

  it('counts no conversion for a title played before its first impression, even if played again', async () => {
    await snapshot('tt9900001', '2026-07-06T20:00:00Z');
    await show('tt9900001', 'for-us-movie', '2026-07-13T19:00:00Z');
    await snapshot('tt9900001', '2026-07-15T20:00:00Z', { timesWatched: 2 });
    expect(await rowsOf()).toEqual({ [`${week} for-us-movie`]: [1, 0] });
    expect(await weekOf(week)).toMatchObject({ started: 0 });
  });

  it('credits the row of the last impression before the first play', async () => {
    await show('tt9900001', 'for-alex-movie', '2026-07-13T19:00:00Z');
    await show('tt9900001', 'for-us-movie', '2026-07-14T19:00:00Z');
    await snapshot('tt9900001', '2026-07-15T20:00:00Z');
    await show('tt9900001', 'for-sam-movie', '2026-07-16T19:00:00Z');
    expect(await rowsOf()).toEqual({
      [`${week} for-alex-movie`]: [1, 0],
      [`${week} for-us-movie`]: [1, 1],
      [`${week} for-sam-movie`]: [1, 0],
    });
  });

  it('orders an impression and a play of the same day by their times', async () => {
    await show('tt9900001', 'for-us-movie', '2026-07-15T18:00:00Z');
    await snapshot('tt9900001', '2026-07-15T20:00:00Z');
    await snapshot('tt9900002', '2026-07-15T12:00:00Z');
    await show('tt9900002', 'for-us-movie', '2026-07-15T18:00:00Z');
    expect(await rowsOf()).toEqual({ [`${week} for-us-movie`]: [2, 1] });
  });

  it('counts a title once a week however many days it was shown', async () => {
    await show('tt9900001', 'for-us-movie', '2026-07-07T19:00:00Z');
    await show('tt9900001', 'for-us-movie', '2026-07-13T19:00:00Z');
    await show('tt9900001', 'for-us-movie', '2026-07-14T19:00:00Z');
    await snapshot('tt9900001', '2026-07-15T20:00:00Z');
    expect(await rowsOf()).toEqual({ '2026-07-06 for-us-movie': [1, 0], [`${week} for-us-movie`]: [1, 1] });
  });

  it('takes the first play from the first snapshot that has one, not a later one', async () => {
    await show('tt9900001', 'for-us-movie', '2026-07-13T19:00:00Z');
    await snapshot('tt9900001', '2026-07-01T20:00:00Z', { timeWatched: 0 });
    await snapshot('tt9900001', '2026-07-15T20:00:00Z');
    await snapshot('tt9900001', '2026-07-16T20:00:00Z', { timesWatched: 1 });
    expect(await weekOf(week)).toMatchObject({ started: 1, shownFirst: 1 });
  });

  it('covers twelve weeks, newest first', async () => {
    const { weeks } = await stats();
    expect(weeks).toHaveLength(12);
    expect(weeks[0]).toBe(week);
    expect(weeks[11]).toBe('2026-04-27');
  });
});

describe('the live measure', () => {
  const start = async (count: number) => {
    for (let n = 1; n <= count; n++) await snapshot(`tt990000${n}`, '2026-07-15T20:00:00Z');
  };

  it('marks one in three, leaving out a rewatch', async () => {
    await show('tt9900001', 'for-us-movie', '2026-07-13T19:00:00Z');
    await start(3);
    await snapshot('tt9900009', '2026-03-02T20:00:00Z');
    await snapshot('tt9900009', '2026-07-15T20:00:00Z', { timesWatched: 2 });
    const measure = await weekOf(week);
    expect(measure).toEqual({ week, started: 3, shownFirst: 1 });
    expect(reachesTarget(measure!)).toBe(true);
  });

  it('does not mark one in four', async () => {
    await show('tt9900001', 'for-us-movie', '2026-07-13T19:00:00Z');
    await start(4);
    const measure = await weekOf(week);
    expect(measure).toEqual({ week, started: 4, shownFirst: 1 });
    expect(reachesTarget(measure!)).toBe(false);
  });

  it('does not mark a week with nothing started', () => {
    expect(reachesTarget({ started: 0, shownFirst: 0 })).toBe(false);
  });

  it('adds up the trailing four weeks', async () => {
    await show('tt9900001', 'for-us-movie', '2026-06-20T19:00:00Z');
    await snapshot('tt9900001', '2026-06-22T20:00:00Z');
    await snapshot('tt9900002', '2026-07-15T20:00:00Z');
    // Five weeks back
    await snapshot('tt9900003', '2026-06-21T20:00:00Z');
    expect((await stats()).trailing).toEqual({ started: 2, shownFirst: 1 });
  });

  // The query states in SQL the rule `hasPlayed` states for the rest of the app
  it('counts as played what the rest of the app counts as played', async () => {
    const counters = ['timeWatched', 'timeOffset', 'overallTimeWatched', 'timesWatched', 'flaggedWatched'] as const;
    const items = Array.from({ length: 2 ** counters.length }, (_, mask) => ({
      ...unplayed,
      duration: 5000,
      ...Object.fromEntries(counters.map((counter, bit) => [counter, (mask >> bit) & 1])),
    }));
    for (const [index, item] of items.entries()) {
      await snapshot(`tt99001${String(index).padStart(2, '0')}`, '2026-07-15T20:00:00Z', item);
    }
    const stored = await db.select().from(librarySnapshots);
    const played = stored.filter((row) => hasPlayed({ ...row, videoId: row.videoId, watched: row.watched }));
    expect(played).toHaveLength(31);
    expect(await weekOf(week)).toMatchObject({ started: played.length });
  });
});

describe('weeks in the configured timezone', () => {
  // 23:30 UTC on Sunday 12 July is 00:30 on Monday in London
  beforeEach(async () => {
    await snapshot('tt9900001', '2026-07-12T23:30:00Z');
  });

  it('puts a late Sunday play in the next week in London', async () => {
    expect(await weekOf(week, 'Europe/London')).toMatchObject({ started: 1 });
    expect(await weekOf('2026-07-06', 'Europe/London')).toMatchObject({ started: 0 });
  });

  it('keeps it in the week ending that Sunday in UTC', async () => {
    expect(await weekOf(week, 'UTC')).toMatchObject({ started: 0 });
    expect(await weekOf('2026-07-06', 'UTC')).toMatchObject({ started: 1 });
  });
});

describe('the Stats page', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  async function page(viewers: (typeof alex)[], path = `/${token}/admin/stats`) {
    const config = configSchema.parse({ viewers, region: 'GB' });
    await ensureViewers(config);
    return createApp({ token, config }).request(path);
  }

  const lines = (html: string) => [...html.matchAll(/<th scope="row">([^<]+)<\/th>/g)].map(([, name]) => name);

  it('shows the headline and a line per served row, naming the type of a split one', async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    await show('tt9900001', 'for-us-movie', at);
    await snapshot('tt9900001', new Date().toISOString());
    const response = await page([alex, sam]);
    expect(response.status).toBe(200);
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const html = await response.text();
    expect(html).not.toContain(token);
    expect(html).toContain('1 of 1 (100%)');
    expect(html).toContain('Target of one in three reached.');
    expect(lines(html)).toEqual(expect.arrayContaining(['For Us (films)', 'For Us (series)']));
  });

  it('shows For You and no For Us for one viewer', async () => {
    const names = lines(await (await page([alex])).text());
    expect(names).toEqual(['Shown first', 'For You (films)', 'For You (series)']);
  });

  it('answers a wrong token with an empty 404', async () => {
    const response = await page([alex, sam], `/${'c'.repeat(64)}/admin/stats`);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('');
  });

  it('writes nothing', async () => {
    await show('tt9900001', 'for-us-movie', '2026-07-13T19:00:00Z');
    await snapshot('tt9900001', '2026-07-15T20:00:00Z');
    const counts = () => Promise.all([impressions, librarySnapshots, jobRuns].map((table) => db.$count(table)));
    await page([alex, sam]);
    const before = await counts();
    for (let load = 0; load < 10; load++) await page([alex, sam]);
    expect(await counts()).toEqual(before);
  });
});
