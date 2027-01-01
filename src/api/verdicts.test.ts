import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import {
  imdbRatings,
  recommendationItems,
  recommendationRuns,
  titles,
  verdicts,
  versionVerdicts,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { addVersionRun } from '../db/versions.js';
import { ensureViewers } from '../db/viewers.js';

const db = useTestDb();

const token = 'c'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const id = (n: number) => `tt${9900000 + n}`;
// 2 March 2026 is a Monday
const NOW = new Date('2026-03-04T12:00:00Z');

type Card = { id: string; name: string; type: string; year?: string; reason: string; poster: string };
type Row = { rowId: string; name: string; verdicts: number; yes: number; unknown: number; seen: number; share: number | null };
type Stats = { weeks: { week: string; rows: Row[] }[] };

async function app(configured = [alex, sam], timezone = 'UTC') {
  const config = configSchema.parse({ viewers: configured, region: 'GB', timezone });
  await ensureViewers(db, config);
  const hono = signedInApp({ token, config });
  return {
    request: (path: string) => hono.request(path),
    cards: async (slug: string, held: string[] = []) => {
      const response = await hono.request(`/api/verdicts/${slug}/questions?list=today&held=${held.join()}`);
      return (await response.json()) as { answered: number; questions: Card[] };
    },
    post: (slug: string, card: string, verdict: string | null, at = Date.now()) =>
      hono.request(`/api/verdicts/${slug}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ card, verdict, at }),
      }),
    stats: async () => (await (await hono.request('/api/verdict-stats')).json()) as Stats,
  };
}

/** A run of the given rows, a title a number. */
async function run(rows: Record<string, number[]>, createdAt = new Date(NOW.getTime() - 3_600_000)) {
  const [made] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded', createdAt }).returning();
  await db.insert(recommendationItems).values(
    Object.entries(rows).flatMap(([rowId, numbers]) =>
      numbers.map((n, index) => ({ runId: made!.id, rowId, rank: index + 1, titleId: id(n), reason: `Reason ${n}` })),
    ),
  );
  return made!.id;
}

const household = {
  'for-us-movie': [1, 2],
  'for-us-series': [3],
  picks: [4],
  'for-alex-movie': [5],
  'for-sam-movie': [6],
  because: [7],
};
const stored = async () => db.select().from(verdicts).orderBy(asc(verdicts.id));
const numbers = (cards: Card[]) => cards.map((card) => Number(card.id.split(':')[1]!.slice(2)) - 9900000).toSorted((a, b) => a - b);

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  await db.insert(titles).values(
    Array.from({ length: 30 }, (_, index) => ({ imdbId: id(index + 1), name: `Film ${index + 1}`, type: 'movie' as const, releaseDate: '2001-02-03' })),
  );
  await db.insert(imdbRatings).values({ imdbId: id(1), averageRating: 7.44, voteCount: 100 });
});
afterEach(() => void vi.useRealTimers());

describe('the cards', () => {
  it('are the latest successful run’s titles in the rows that serve the viewer, as Stremio shows them', async () => {
    const hono = await app();
    await run({ 'for-us-movie': [20] }, new Date('2026-03-01T06:00:00Z'));
    const runId = await run(household);
    await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'failed', createdAt: NOW });

    const mine = await hono.cards('alex');
    expect(numbers(mine.questions)).toEqual([1, 2, 3, 4, 5, 7]);
    expect(numbers((await hono.cards('sam')).questions)).toEqual([1, 2, 3, 4, 6, 7]);
    expect(mine.questions.find((card) => card.id === `${runId}:${id(1)}`)).toEqual({
      id: `${runId}:${id(1)}`,
      name: 'Film 1',
      type: 'movie',
      year: '2001',
      genres: [],
      facts: { rating: 7.44, votes: 100, makers: [], cast: [] },
      reason: 'Reason 1',
      poster: `https://images.metahub.space/poster/medium/${id(1)}/img`,
      art: `https://images.metahub.space/background/small/${id(1)}/img`,
    });
  });

  it('serve one viewer their own rows', async () => {
    const hono = await app([alex]);
    await run({ 'for-alex-movie': [1], picks: [2], because: [3] });
    expect(numbers((await hono.cards('alex')).questions)).toEqual([1, 2, 3]);
  });

  it('come a screen at a time, without those the page holds', async () => {
    const hono = await app();
    await run({ 'for-us-movie': Array.from({ length: 30 }, (_, index) => index + 1) });
    const first = (await hono.cards('alex')).questions;
    expect(first).toHaveLength(20);
    const rest = (await hono.cards('alex', first.map((card) => card.id))).questions;
    expect(rest).toHaveLength(10);
    expect(new Set([...first, ...rest].map((card) => card.id)).size).toBe(30);
    // Steady for the viewer and the day
    expect((await hono.cards('alex')).questions).toEqual(first);
  });

  it('leave out a title the phone still holds from an earlier run', async () => {
    const hono = await app();
    const earlier = await run(household, new Date('2026-03-03T06:00:00Z'));
    await run(household);
    expect(numbers((await hono.cards('alex', [`${earlier}:${id(1)}`])).questions)).toEqual([2, 3, 4, 5, 7]);
  });

  it('are none before the first run', async () => {
    const hono = await app();
    expect((await hono.cards('alex')).questions).toEqual([]);
  });

  it('leave out what the viewer judged in this run, and earlier today', async () => {
    const hono = await app();
    const first = await run(household, new Date('2026-03-03T06:00:00Z'));
    await hono.post('alex', `${first}:${id(1)}`, 'yes', new Date('2026-03-03T20:00:00Z').getTime());
    await hono.post('alex', `${first}:${id(2)}`, 'no');
    await hono.post('alex', `${first}:${id(3)}`, 'unknown');
    expect(numbers((await hono.cards('alex')).questions)).toEqual([4, 5, 7]);
    // Sam's are their own
    expect(numbers((await hono.cards('sam')).questions)).toEqual([1, 2, 3, 4, 6, 7]);

    // A new run the same day: yesterday's verdict is asked again, today's are not
    await run(household);
    const after = await hono.cards('alex');
    expect(numbers(after.questions)).toEqual([1, 4, 5, 7]);
    expect(after.answered).toBe(2);
  });

  it('ask again about one whose verdict was taken back', async () => {
    const hono = await app();
    const runId = await run(household);
    await hono.post('alex', `${runId}:${id(1)}`, 'yes', NOW.getTime() - 1000);
    await hono.post('alex', `${runId}:${id(1)}`, null);
    expect(numbers((await hono.cards('alex')).questions)).toContain(1);
    // Undoing adds to the history
    expect((await stored()).map((row) => row.verdict)).toEqual(['yes', null]);
  });
});

describe('a verdict', () => {
  it('is kept with its viewer, title, run, row and time', async () => {
    const hono = await app();
    const runId = await run(household);
    const [viewer] = await db.select().from(viewers).where(eq(viewers.slug, 'alex'));
    const response = await hono.post('alex', `${runId}:${id(4)}`, 'maybe', NOW.getTime() - 500);
    expect(await response.json()).toEqual({ answered: 1 });
    expect(await stored()).toMatchObject([
      {
        viewerId: viewer!.id,
        titleId: id(4),
        runId,
        rowId: 'picks',
        verdict: 'maybe',
        runAt: new Date(NOW.getTime() - 3_600_000),
        answeredAt: new Date(NOW.getTime() - 500),
      },
    ]);
  });

  it('sent twice is kept once, and a phone ahead of time is cut to the server’s', async () => {
    const hono = await app();
    const runId = await run(household);
    await hono.post('alex', `${runId}:${id(1)}`, 'yes', NOW.getTime() - 500);
    await hono.post('alex', `${runId}:${id(1)}`, 'yes', NOW.getTime() - 500);
    await hono.post('alex', `${runId}:${id(2)}`, 'yes', NOW.getTime() + 60_000);
    expect((await stored()).map((row) => row.answeredAt.getTime())).toEqual([NOW.getTime() - 500, NOW.getTime()]);
  });

  it('for an earlier run, kept on the phone meanwhile, is still taken', async () => {
    const hono = await app();
    const earlier = await run(household, new Date('2026-03-01T06:00:00Z'));
    await run({ 'for-us-movie': [20] });
    expect((await hono.post('alex', `${earlier}:${id(1)}`, 'yes')).status).toBe(200);
    expect(await stored()).toMatchObject([{ runId: earlier, rowId: 'for-us-movie' }]);
  });

  it('is refused for a title the run did not show the viewer, and for a malformed one', async () => {
    const hono = await app();
    const runId = await run(household);
    for (const [card, verdict] of [
      [`${runId}:${id(6)}`, 'yes'],
      [`${runId}:${id(30)}`, 'yes'],
      [`${runId + 1}:${id(1)}`, 'yes'],
      [id(1), 'yes'],
      [`${runId}:${id(1)}`, 'liked'],
    ] as const) {
      expect((await hono.post('alex', card, verdict)).status, card).toBe(400);
    }
    expect(await stored()).toEqual([]);
  });
});

describe('the figures', () => {
  it('are the share of yes by row and week, a count alone under ten, and the latest verdict', async () => {
    const hono = await app();
    const tenth = Array.from({ length: 12 }, (_, index) => index + 1);
    const earlier = await run({ picks: [13, 14] }, new Date('2026-02-25T06:00:00Z'));
    const runId = await run({ 'for-us-movie': tenth, picks: [15], 'for-alex-movie': [16] });
    await hono.post('alex', `${earlier}:${id(13)}`, 'yes');
    await hono.post('sam', `${earlier}:${id(14)}`, 'no');
    // 12 verdicts: 6 yes, 3 no, 2 maybe, 1 don't know
    for (const n of tenth) {
      await hono.post('alex', `${runId}:${id(n)}`, n <= 6 ? 'yes' : n <= 9 ? 'no' : n <= 11 ? 'maybe' : 'unknown', NOW.getTime() - 1000);
    }
    // Changed: the second replaces the first
    await hono.post('alex', `${runId}:${id(1)}`, 'no', NOW.getTime() - 500);
    // Taken back: counts nowhere
    await hono.post('alex', `${runId}:${id(16)}`, 'yes', NOW.getTime() - 1000);
    await hono.post('alex', `${runId}:${id(16)}`, null, NOW.getTime() - 500);
    await hono.post('sam', `${runId}:${id(1)}`, 'yes');
    await hono.post('alex', `${runId}:${id(15)}`, 'yes');

    // By hand: alex's twelve with one changed to no (5 yes, 4 no, 2 maybe, 1 don't know) and sam's one yes
    expect(await hono.stats()).toEqual({
      weeks: [
        {
          week: 'Mar 2',
          rows: [
            { rowId: 'for-us-movie', name: 'For Us (films)', verdicts: 13, yes: 6, unknown: 1, seen: 0, share: 6 / 13 },
            { rowId: 'picks', name: "This Week's Picks", verdicts: 1, yes: 1, unknown: 0, seen: 0, share: null },
          ],
        },
        { week: 'Feb 23', rows: [{ rowId: 'picks', name: "This Week's Picks", verdicts: 2, yes: 1, unknown: 0, seen: 0, share: null }] },
      ],
    });
  });

  it('give a share from the tenth verdict on', async () => {
    const hono = await app([alex]);
    const runId = await run({ 'for-alex-movie': Array.from({ length: 10 }, (_, index) => index + 1) });
    for (let n = 1; n <= 9; n++) await hono.post('alex', `${runId}:${id(n)}`, n <= 7 ? 'yes' : 'no');
    expect((await hono.stats()).weeks[0]!.rows).toMatchObject([{ name: 'For You (films)', verdicts: 9, share: null }]);
    await hono.post('alex', `${runId}:${id(10)}`, 'no');
    expect((await hono.stats()).weeks[0]!.rows).toMatchObject([{ verdicts: 10, share: 0.7 }]);
  });

  it('start a week on Monday in the configured time zone, and go back twelve', async () => {
    const hono = await app([alex], 'Asia/Tokyo');
    // 15:00 on Sunday in UTC is midnight on Monday in Tokyo. This week and the eleven before start on 15 December
    const weeks: [string, string | undefined][] = [
      ['2026-03-01T15:00:00Z', 'Mar 2'],
      ['2026-03-01T14:59:59Z', 'Feb 23'],
      ['2025-12-14T15:00:00Z', 'Dec 15'],
      ['2025-12-14T14:59:59Z', undefined],
    ];
    for (const [at] of weeks) await hono.post('alex', `${await run({ picks: [1] }, new Date(at))}:${id(1)}`, 'yes');
    expect((await hono.stats()).weeks.map(({ week }) => week)).toEqual(weeks.flatMap(([, week]) => week ?? []));
  });

  it('put the row of a viewer no longer configured last', async () => {
    const both = await app();
    const runId = await run(household);
    await both.post('sam', `${runId}:${id(6)}`, 'yes');
    await both.post('sam', `${runId}:${id(4)}`, 'yes');
    const one = await app([alex]);
    expect((await one.stats()).weeks[0]!.rows.map(({ rowId }) => rowId)).toEqual(['picks', 'for-sam-movie']);
  });

  it('are empty with no verdict', async () => {
    const hono = await app([alex]);
    expect(await hono.stats()).toEqual({ weeks: [] });
  });
});

describe('the cards of a comparison of versions', () => {
  const viewerId = async (slug: string) => (await db.select().from(viewers).where(eq(viewers.slug, slug)))[0]!.id;
  /** Titles 11 to 14 for Alex, the first two on one side and the others on the other. */
  const compare = async (first: 'present' | 'version', version: 'standard' | 'chance' | 'engine' = 'standard') => {
    const alexId = await viewerId('alex');
    const other = first === 'present' ? 'version' : 'present';
    await addVersionRun(
      db,
      version,
      version === 'engine' ? [] : [11, 12, 13, 14].map((n) => ({ viewerId: alexId, titleId: id(n), side: n < 13 ? first : other })),
    );
  };

  it('come first, mixed with nothing that says which side held one', async () => {
    const hono = await app();
    await run(household);
    await compare('present');
    const asked = (await hono.cards('alex')).questions.slice(0, 4);
    expect(numbers(asked)).toEqual([11, 12, 13, 14]);
    for (const card of asked) {
      expect(Object.keys(card).toSorted()).toEqual(['art', 'facts', 'genres', 'id', 'name', 'poster', 'type', 'year'].filter((key) => key in card));
      expect(card.id).toMatch(/^v\d+:tt\d+$/);
      expect(card.poster).toContain('/poster/medium/');
    }
    expect(JSON.stringify(await hono.cards('alex'))).not.toMatch(/present|version|standard|side/);
  });

  it('are the same, in the same order, whichever side held which', async () => {
    const hono = await app();
    const replies = [];
    for (const first of ['present', 'version'] as const) {
      await compare(first);
      const { questions, answered } = await hono.cards('alex');
      replies.push({ answered, cards: questions.map(({ id: card, ...rest }) => ({ ...rest, title: card.split(':')[1] })) });
    }
    expect(replies[1]).toEqual(replies[0]);
  });

  it('keep their verdicts apart from those on served rows, and are asked once', async () => {
    const hono = await app();
    const runId = await run(household);
    await compare('present');
    const [first] = (await hono.cards('alex')).questions;
    expect(await (await hono.post('alex', first!.id, 'yes')).json()).toEqual({ answered: 1 });
    expect(await stored()).toEqual([]);
    expect(await db.select().from(versionVerdicts)).toMatchObject([{ verdict: 'yes' }]);
    expect((await hono.cards('alex')).questions.map((card) => card.id)).not.toContain(first!.id);
    expect((await hono.stats()).weeks).toEqual([]);

    // A new comparison of the same version does not ask again, one of another does
    await compare('version');
    expect((await hono.cards('alex')).questions.filter((card) => card.id.startsWith('v'))).toHaveLength(3);
    await compare('present', 'chance');
    expect((await hono.cards('alex')).questions.filter((card) => card.id.startsWith('v'))).toHaveLength(4);
    // The served run's cards are answered as before
    expect((await hono.post('alex', `${runId}:${id(1)}`, 'no')).status).toBe(200);
  });

  it('are refused to a viewer who is not asked about the title', async () => {
    const hono = await app();
    await run(household);
    await compare('present');
    const [card] = (await hono.cards('alex')).questions;
    expect((await hono.post('sam', card!.id, 'yes')).status).toBe(400);
    expect((await hono.post('alex', `${card!.id.split(':')[0]}:${id(1)}`, 'yes')).status).toBe(400);
    expect((await hono.cards('sam')).questions.filter((one) => one.id.startsWith('v'))).toEqual([]);
  });

  it('end with a comparison of the engine with itself', async () => {
    const hono = await app();
    await run(household);
    await compare('present');
    await compare('present', 'engine');
    expect((await hono.cards('alex')).questions.filter((card) => card.id.startsWith('v'))).toEqual([]);
  });

  it('change nothing the addon serves', async () => {
    const hono = await app();
    await run(household);
    const catalog = async () => (await hono.request(`/${token}/catalog/movie/for-us-movie.json`)).json();
    const before = await catalog();
    expect(before).toMatchObject({ metas: [{ id: id(1) }, { id: id(2) }] });
    await compare('present');
    for (const card of (await hono.cards('alex')).questions) await hono.post('alex', card.id, 'no');
    expect(await catalog()).toEqual(before);
  });
});
