import { writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { signedInApp } from '../auth/test-session.js';
import { MAX_OUTSIDE_FILE, MAX_OUTSIDE_LINES } from '../auth/limits.js';
import { configSchema } from '../config.js';
import { applyRatings, readWaitingItems, settleItem } from '../db/outside.js';
import { jobRequests, outsideItems, outsideRatings, outsideSources, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import type { outsidePageSchema } from './schema/outside.js';

const db = useTestDb();

const token = 'c'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };

const HEADER = 'Const,Your Rating,Date Rated,Title,Title Type,Year';
const GOOD = [HEADER, 'tt9900001,9,2025-01-02,A Film,Movie,2001', 'tt9900002,4,2025-01-03,Nowhere,Movie,1999', 'tt9900003,7,2025-01-04,An Episode,TV Episode,2002'].join('\n');

async function app(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB' });
  const path = join(await mkdtemp(join(tmpdir(), 'stralgo-outside-')), 'config.json');
  writeFileSync(path, JSON.stringify({ viewers: configured, region: 'GB' }));
  vi.stubEnv('CONFIG_PATH', path);
  await ensureViewers(config);
  const hono = signedInApp({ token, config });
  const post = (path: string, body?: FormData | string) => hono.request(path, { method: 'POST', body });
  return {
    page: async (slug = 'alex') => (await (await hono.request(`/api/outside/${slug}`)).json()) as z.infer<typeof outsidePageSchema>,
    add: (text: string, { slug = 'alex', ratings = true, kind = 'imdb_file' } = {}) => {
      const form = new FormData();
      form.set('kind', kind);
      if (ratings) form.set('ratings', 'on');
      form.set('file', new File([text], 'ratings.csv', { type: 'text/csv' }));
      return post(`/api/outside/${slug}/file`, form);
    },
    post,
  };
}

const stored = async () => [await db.$count(outsideSources), await db.$count(outsideItems), await db.$count(outsideRatings)];
const refusal = async (response: Response) => [response.status, ((await response.json()) as { error: string }).error];

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('a file', () => {
  it('becomes a source, its items as waiting and their ratings, and the job is asked for', async () => {
    const { add, page } = await app();
    const response = await add(GOOD);
    expect([response.status, await response.json()]).toEqual([200, { items: 2, leftOut: 1 }]);
    expect(await stored()).toEqual([1, 2, 2]);
    expect((await db.select().from(outsideItems).orderBy(asc(outsideItems.id))).map(({ outcome }) => outcome)).toEqual(['waiting', 'waiting']);
    expect((await db.select().from(jobRequests)).map((row) => row.jobName)).toEqual(['outside']);
    expect((await page()).sources).toMatchObject([
      { kind: 'imdb_file', name: 'ratings.csv', waiting: 2, matched: 0, ratingsTaken: 0, elsewhere: 0 },
    ]);
    expect((await page('sam')).sources).toEqual([]);
  });

  it('keeps that its ratings are not wanted', async () => {
    const { add } = await app();
    await add(GOOD, { ratings: false });
    expect((await db.select().from(outsideSources))[0]!.ratings).toBe(false);
  });

  it.each([
    ['without Const', GOOD.replace('Const', 'Id'), 400, 'The file has no column “Const”, so it is not an export of IMDb ratings.'],
    ['over the size', `${HEADER}\n${'x'.repeat(MAX_OUTSIDE_FILE)}`, 413, 'The file is larger than 2 MB.'],
    ['over the lines', `${HEADER}\n${'x\n'.repeat(MAX_OUTSIDE_LINES)}`, 400, 'The file has more than 20,000 lines.'],
    ['with a zero byte', GOOD.replace('A Film', 'A\0Film'), 400, 'The file is not text in UTF-8.'],
    ['with a day before IMDb', GOOD.replace('2025-01-02', '0000-01-02'), 400, 'Row 2 of the file has no valid “Date Rated”.'],
    ['with no title', HEADER, 400, 'The file names no film or series.'],
  ])('%s is refused, and nothing is stored', async (_, text, status, error) => {
    const { add } = await app();
    expect(await refusal(await add(text))).toEqual([status, error]);
    expect(await stored()).toEqual([0, 0, 0]);
    expect((await add(GOOD)).status).toBe(200);
  });

  it('of the most lines there may be is stored', async () => {
    const { add } = await app();
    const lines = Array.from({ length: MAX_OUTSIDE_LINES - 1 }, (_, n) => `tt${1_000_000 + n},5,2025-01-01,T,Movie,2000`);
    expect((await add([HEADER, ...lines].join('\n'))).status).toBe(200);
    expect(await stored()).toEqual([1, MAX_OUTSIDE_LINES - 1, MAX_OUTSIDE_LINES - 1]);
  });

  it('of no kind the page reads, or no file, is refused', async () => {
    const { add, post } = await app();
    expect((await add(GOOD, { kind: 'netflix_file' })).status).toBe(400);
    expect((await post('/api/outside/alex/file', new FormData())).status).toBe(400);
    expect(await stored()).toEqual([0, 0, 0]);
  });

  it('leaves every other route its own limit', async () => {
    const { post } = await app();
    expect((await post('/api/outside/alex/sources/1/remove', 'x'.repeat(300 * 1024))).status).toBe(413);
  });
});

describe('removing', () => {
  it('answers 404 for another viewer’s source and for no id, and asks for the job after one', async () => {
    const { add, page, post } = await app();
    await add(GOOD, { slug: 'sam' });
    const { id } = (await page('sam')).sources[0]!;
    await db.delete(jobRequests);
    for (const wrong of [id, 99_999_999_999, 0, 'x']) {
      expect((await post(`/api/outside/alex/sources/${wrong}/remove`)).status).toBe(404);
    }
    expect(await stored()).toEqual([1, 2, 2]);
    expect(await db.$count(jobRequests)).toBe(0);
    expect((await post(`/api/outside/sam/sources/${id}/remove`)).status).toBe(204);
    expect((await db.select().from(jobRequests)).map((row) => row.jobName)).toContain('outside');
  });
});

describe.each([
  ['one viewer', [alex]],
  ['two viewers', [alex, sam]],
])('the page with %s', (_, configured) => {
  it('lists the sources, their counts and what was not matched, and removes one', async () => {
    const { add, page, post } = await app(configured);
    await db.insert(titles).values({ imdbId: 'tt9900001', name: 'A Film', type: 'movie' });
    await add(GOOD);
    for (const item of await readWaitingItems()) await settleItem(item.id, item.imdbId === 'tt9900001' ? item.imdbId : null);
    await applyRatings();

    const found = await page();
    expect(found.sources).toMatchObject([{ matched: 1, unmatched: 1, waiting: 0, marks: 0, ratingsTaken: 1 }]);
    expect(found.unmatched).toEqual([{ name: 'Nowhere', year: 1999 }]);

    expect((await post(`/api/outside/alex/sources/${found.sources[0]!.id}/remove`)).status).toBe(204);
    expect(await page()).toEqual({ sources: [], unmatched: [] });
    expect(await stored()).toEqual([0, 0, 0]);
  });
});
