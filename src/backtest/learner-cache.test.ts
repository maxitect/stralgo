import { createServer } from 'node:http';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { learnedWith, type RawLearner } from '../engine/learned.js';
import { learnerRequestSchema, type LearnerRequest } from '../sources/learner.js';
import { type FullData, hiddenRanks, orderRanks, type Variant } from './full.js';
import { learnerCache } from './learner-cache.js';
import { holdOut } from './opinion-order.js';
import { scoredFolds, windows } from './splits.js';
import { answer, day, inputs, viewers } from './test-history.js';

const settings = { model: 'stand-in' as const, dimensions: 0, embeddingModel: 'invented' };
const version = 'one';

/** 60 finished films, 40 titles with a watchlist mark's worth of answers, and 80 more in the pool. */
function data(viewerCount: number): FullData {
  const history = inputs(60, viewerCount);
  const answered = Array.from({ length: 80 }, (_, index) => `c${index}`);
  const others = Array.from({ length: 40 }, (_, index) => `d${index}`);
  const given = (index: number) =>
    viewers.slice(0, viewerCount).map((viewer) => answer(viewer.id, index % 3 ? 'liked' : 'disliked'));
  const all = [...history.titles.map((title) => title.titleId), ...answered, ...others];
  const vector = (index: number) => Float32Array.of(1, (index % 7) / 7, (index % 5) / 5);
  const vectors = new Map(all.map((titleId, index) => [titleId, vector(index)]));
  const titles = [
    ...history.titles.map((title, index) => ({ ...title, opinions: title.titleId === 'f60' ? given(index) : [] })),
    ...answered.map((titleId, index) => ({ titleId, snapshots: [], episodes: [], seen: [], opinions: given(index) })),
  ];
  return {
    inputs: {
      ...history,
      titles: titles.map((title) => ({ ...title, vector: Array.from(vectors.get(title.titleId)!) })),
    },
    vectors,
    ratings: new Map(all.map((titleId, index) => [titleId, { averageRating: 7 + (index % 3) / 10, voteCount: 5000 + index }])),
    means: { movie: 7, series: 7 },
    links: [],
    credits: [],
    titles: all.map((imdbId) => ({
      imdbId,
      type: 'movie' as const,
      name: `Name of ${imdbId}`,
      releaseDate: '2015-01-01',
      homeReleaseDate: null,
    })),
    byConcept: new Map(),
    dismissals: [],
    never: new Map(),
  };
}

const posted: LearnerRequest[] = [];
let broken = false;
let fault: 'cut' | 'short' | undefined;
const server = createServer((request, response) => {
  void text(request).then((body) => {
    const asked = learnerRequestSchema.parse(JSON.parse(body));
    posted.push(asked);
    if (broken) return response.writeHead(400).end(JSON.stringify({ error: 'a sentence saying why' }));
    const values = asked.candidates.map((titleId, index) => ({ titleId, value: index }));
    const reply = JSON.stringify({ values: fault === 'short' ? values.slice(1) : values });
    if (fault !== 'cut') return response.end(reply);
    response.writeHead(200, { 'content-length': reply.length });
    response.write(reply.slice(0, 10), () => response.destroy());
  });
});
let url: string;
let dir: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  url = `http://127.0.0.1:${typeof address === 'object' ? address!.port : ''}`;
});
afterAll(() => {
  server.close();
});
beforeEach(async () => {
  posted.length = 0;
  broken = false;
  fault = undefined;
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = await mkdtemp(join(tmpdir(), 'learner-cache-'));
});

const rows = (weight = 1) =>
  ['b', 'a'].map((titleId) => ({ titleId, liked: titleId === 'a', weight, vector: Float32Array.of(1) }));
const ask = (raw: RawLearner, weight = 1, candidates = ['y', 'x']) => [...raw(rows(weight), candidates, new Map())];

describe('the cache of a learner', () => {
  it('fetches each request once, sorted by title', async () => {
    const first = learnerCache(dir, settings, version);
    expect(ask(first.record)).toEqual([['y', 0], ['x', 0]]);
    ask(first.record, 1, ['x', 'y']);
    expect(await first.fetch(url)).toMatchObject({ cached: 0, fetched: [{ rows: 2, candidates: 2 }] });
    expect(posted).toHaveLength(1);
    expect(posted[0]!.rows.map((row) => row.titleId)).toEqual(['a', 'b']);
    expect(posted[0]!.candidates).toEqual(['x', 'y']);
    expect(ask(first.read)).toEqual([['x', 0], ['y', 1]]);

    const second = learnerCache(dir, settings, version);
    ask(second.record);
    expect(await second.fetch(url)).toEqual({ cached: 1, fetched: [] });
    expect(posted).toHaveLength(1);
  });

  it('fetches one request more for a changed weight or setting', async () => {
    const first = learnerCache(dir, settings, version);
    ask(first.record);
    await first.fetch(url);

    const second = learnerCache(dir, settings, version);
    ask(second.record);
    ask(second.record, 2);
    expect(await second.fetch(url)).toMatchObject({ cached: 1, fetched: [expect.anything()] });

    const third = learnerCache(dir, { ...settings, dimensions: 64 }, version);
    ask(third.record);
    expect(await third.fetch(url)).toMatchObject({ cached: 0, fetched: [expect.anything()] });
    expect(await readdir(dir)).toHaveLength(3);
  });

  it('fetches again for another version of the service or of the vectors', async () => {
    const first = learnerCache(dir, settings, version);
    ask(first.record);
    await first.fetch(url);

    const second = learnerCache(dir, settings, 'two');
    ask(second.record);
    expect(() => ask(second.read)).toThrow(/--cache/);
    expect(await second.fetch(url)).toMatchObject({ cached: 0, fetched: [expect.anything()] });
  });

  it('throws on a miss, naming --cache', () => {
    expect(() => ask(learnerCache(dir, settings, version).read)).toThrow(/--cache/);
  });

  it('writes nothing for a request that failed', async () => {
    broken = true;
    const cache = learnerCache(dir, settings, version);
    ask(cache.record);
    await expect(cache.fetch(url)).rejects.toThrow('The learner answered 400: a sentence saying why');
    expect(await readdir(dir)).toEqual([]);
  });

  it.each(['cut', 'short'] as const)('writes nothing for a reply that is %s', async (how) => {
    fault = how;
    const cache = learnerCache(dir, settings, version);
    ask(cache.record);
    await expect(cache.fetch(url)).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
  });

  it('needs a URL only where an answer is missing', async () => {
    const cache = learnerCache(dir, settings, version);
    ask(cache.record);
    await expect(cache.fetch(undefined)).rejects.toThrow('LEARNER_URL');
    await cache.fetch(url);
    await expect(cache.fetch(undefined)).resolves.toEqual({ cached: 1, fetched: [] });
  });
});

describe.each([1, 2])('what a backtest with %i viewers records', (viewerCount) => {
  const made = data(viewerCount);
  const viewer = made.inputs.viewers[0]!;
  const date = day(70);

  /** The titles of every request a variant makes. */
  function spy() {
    const asked: { rows: string[]; candidates: string[] }[] = [];
    const { record } = learnerCache(dir, settings, version);
    const variant: Variant = {
      name: 'learned',
      settings: { w_learned: 1 },
      learned: learnedWith((found, candidates, vectors) => {
        asked.push({ rows: found.map((row) => row.titleId), candidates: [...candidates] });
        return record(found, candidates, vectors);
      }),
    };
    return { asked, variant };
  }

  function expectNone(asked: ReturnType<typeof spy>['asked'], hidden: string[]) {
    expect(asked.length).toBeGreaterThan(0);
    for (const { rows: taught, candidates } of asked) {
      expect(taught.filter((titleId) => hidden.includes(titleId))).toEqual([]);
      expect(taught.filter((titleId) => candidates.includes(titleId))).toEqual([]);
    }
  }

  it('holds no held out answer among its rows, and no title as a row and a candidate', () => {
    for (const part of scoredFolds('open')) {
      const held = holdOut(made.inputs, viewer.id, part).held.map(({ titleId }) => titleId);
      expect(held.length).toBeGreaterThan(5);
      const { asked, variant } = spy();
      orderRanks(made, viewer, [variant], 'open', date, [part]);
      expectNone(asked, held);
    }
  });

  it('holds no hidden title of its window among its rows', () => {
    const found = windows(made.inputs, viewer);
    expect(found).toHaveLength(3);
    for (const split of found) {
      const { asked, variant } = spy();
      hiddenRanks(made, viewer, variant, [split]);
      expectNone(asked, split.hidden);
    }
  });
});
