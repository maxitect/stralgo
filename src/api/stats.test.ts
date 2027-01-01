import { deflateSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { impressions, jobRuns, librarySnapshots, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { engagement } from '../engine/engagement.js';
import { conversionStats, reachesTarget } from './conversions.js';
import { statsPageSchema } from './schema/stats.js';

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

/** A `state.watched` marking one episode, anchored on it. */
const bitfield = (season: number, episode: number) =>
  `tt9900001:${season}:${episode}:1:${deflateSync(Buffer.from([1])).toString('base64')}`;

const series = (watched: string | null) => ({ stremioType: 'series', timeWatched: 0, watched });

async function show(titleId: string, rowId: string, at: string, shownOn = at.slice(0, 10)) {
  await addTitle(titleId);
  await db.insert(impressions).values({ titleId, rowId, position: 1, shownOn, createdAt: new Date(at) });
}

const stats = (timeZone = 'UTC') => conversionStats(db, timeZone, now);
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

  it('credits the main row before a favourite’s that the home board loaded a moment later', async () => {
    await show('tt1', 'for-alex-movie', '2026-07-13T19:00:00.000Z');
    await show('tt1', 'fav-comedy', '2026-07-13T19:00:00.200Z');
    await show('tt2', 'for-alex-movie', '2026-07-13T19:00:00.000Z');
    await show('tt2', 'fav-comedy', '2026-07-14T19:00:00.000Z');
    await snapshot('tt1', '2026-07-15T21:00:00Z');
    await snapshot('tt2', '2026-07-15T21:00:00Z');
    const { byRow } = await conversionStats(db, 'Europe/London', now);
    expect(byRow.toSorted((a, b) => a.rowId.localeCompare(b.rowId))).toEqual([
      { week, rowId: 'fav-comedy', shown: 2, opened: 1 },
      { week, rowId: 'for-alex-movie', shown: 2, opened: 1 },
    ]);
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

  it('counts a series marked watched in its bitfield alone, and not again when played later', async () => {
    await snapshot('tt9900001', '2026-07-07T20:00:00Z', series(bitfield(1, 1)));
    await snapshot('tt9900001', '2026-07-15T20:00:00Z', { stremioType: 'series', watched: bitfield(1, 2) });
    expect(await weekOf('2026-07-06')).toMatchObject({ started: 1 });
    expect(await weekOf(week)).toMatchObject({ started: 0 });
  });

  it('counts a series shown, then marked through the bitfield the next day', async () => {
    await show('tt9900001', 'for-us-series', '2026-07-14T19:00:00Z');
    await snapshot('tt9900001', '2026-07-15T20:00:00Z', series(bitfield(1, 1)));
    expect(await rowsOf()).toEqual({ [`${week} for-us-series`]: [1, 1] });
    expect(await weekOf(week)).toMatchObject({ started: 1, shownFirst: 1 });
  });

  it('counts no play for a title only marked as watched by hand, and counts its later play', async () => {
    await show('tt9900001', 'for-us-movie', '2026-07-13T19:00:00Z');
    await snapshot('tt9900001', '2026-07-14T20:00:00Z', { timeWatched: 0, timesWatched: 1 });
    expect(await weekOf(week)).toMatchObject({ started: 0 });
    await snapshot('tt9900001', '2026-07-15T20:00:00Z', { timesWatched: 1 });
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

  // The query states in SQL the rule the rest of the app applies to decide that a title was played
  it('counts as played what the rest of the app counts as played', async () => {
    const counters = ['timeWatched', 'timeOffset', 'overallTimeWatched', 'timesWatched', 'flaggedWatched'] as const;
    const combinations = Array.from({ length: 2 ** counters.length }, (_, mask) => ({
      ...unplayed,
      // Of unknown length, so that no play is a mere look
      duration: 0,
      ...Object.fromEntries(counters.map((counter, bit) => [counter, (mask >> bit) & 1])),
    }));
    const items = [
      ...combinations.flatMap((item) => [
        { ...item, stremioType: 'movie' },
        { ...item, stremioType: 'series' },
      ]),
      series(bitfield(1, 1)),
      series(bitfield(2, 1)),
      // Only a special marked, and no anchor at all
      series(bitfield(0, 1)),
      series(`undefined:1:${deflateSync(Buffer.from([0])).toString('base64')}`),
      series(''),
      // A film's bitfield marks no episode
      { stremioType: 'movie', timeWatched: 0, watched: bitfield(1, 1) },
    ];
    for (const [index, item] of items.entries()) {
      await snapshot(`tt99001${String(index).padStart(2, '0')}`, '2026-07-15T20:00:00Z', item);
    }
    const episodes = [
      [0, 1],
      [1, 1],
      [2, 1],
    ].map(([seasonNumber, episodeNumber]) => ({
      titleId: 'tt9900001',
      seasonNumber: seasonNumber!,
      episodeNumber: episodeNumber!,
      airDate: '2026-01-01',
    }));
    // A title never played, and not removed, is a watchlist title. A count alone is a mark by hand, which is no play
    const played = (await db.select().from(librarySnapshots)).filter((row) => {
      const own = episodes.map((episode) => ({ ...episode, titleId: row.titleId }));
      const watched = row.watched?.replace('tt9900001', row.titleId) ?? null;
      return engagement({ ...row, watched, timesWatched: 0 }, [], own, now).kind !== 'watchlist';
    });
    expect(played).toHaveLength(2 * 30 + 2);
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

describe('weeks across a clock change', () => {
  // London goes forward on Sunday 29 March 2026 and back on Sunday 25 October 2026
  it.each([
    ['2026-04-10T12:00:00Z', '2026-03-22T23:30:00Z', '2026-03-16'],
    ['2026-04-10T12:00:00Z', '2026-03-29T23:30:00Z', '2026-03-30'],
    ['2026-11-06T12:00:00Z', '2026-10-18T23:30:00Z', '2026-10-19'],
    ['2026-11-06T12:00:00Z', '2026-10-25T23:30:00Z', '2026-10-19'],
  ])('on %s puts a play at %s in the week of %s', async (today, playedAt, start) => {
    await snapshot('tt9900001', playedAt);
    const { measure } = await conversionStats(db, 'Europe/London', new Date(today));
    expect(measure.filter((one) => one.started > 0)).toEqual([{ week: start, started: 1, shownFirst: 0 }]);
  });
});

describe('the Stats page', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  async function page(viewers: (typeof alex)[], curator = {}) {
    const config = configSchema.parse({ viewers, region: 'GB', curator });
    await ensureViewers(db, config);
    const hono = signedInApp({ token, config });
    expect((await hono.request('/stats')).status).toBe(200);
    const response = await hono.request('/api/stats');
    expect(response.status).toBe(200);
    expect(response.headers.get('referrer-policy')).toBe('same-origin');
    const text = await response.text();
    expect(text).not.toContain(token);
    return statsPageSchema.parse(JSON.parse(text));
  }

  const lines = ({ rows }: Awaited<ReturnType<typeof page>>) => rows.map(({ name }) => name);

  it('shows the headline and a line per served row, naming the type of a split one', async () => {
    const at = new Date(Date.now() - 60_000).toISOString();
    await show('tt9900001', 'for-us-movie', at);
    await snapshot('tt9900001', new Date().toISOString());
    const found = await page([alex, sam]);
    expect(found.trailing).toEqual({ started: 1, shownFirst: 1, reached: true });
    expect(found.weeks).toHaveLength(12);
    expect(lines(found)).toEqual([
      'For Us (films)',
      'For Us (series)',
      'For Alex (films)',
      'For Alex (series)',
      'For Sam (films)',
      'For Sam (series)',
      'Because You Watched',
    ]);
  });

  it('marks no target when nothing was started', async () => {
    expect((await page([alex])).trailing).toEqual({ started: 0, shownFirst: 0, reached: false });
  });

  it('shows For You and no For Us for one viewer', async () => {
    expect(lines(await page([alex]))).toEqual(['For You (films)', 'For You (series)', 'Because You Watched']);
  });

  it('counts the picks row after the shared rows with the curator enabled', async () => {
    await show('tt9900001', 'picks', new Date(Date.now() - 60_000).toISOString());
    const found = await page([alex, sam], { enabled: true });
    expect(lines(found).slice(1, 4)).toEqual(['For Us (series)', 'This Week\'s Picks', 'For Alex (films)']);
    expect(found.rows[2]!.cells[0]).toEqual({ shown: 1, opened: 0 });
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
