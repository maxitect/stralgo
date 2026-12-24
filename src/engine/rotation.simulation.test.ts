import { describe, expect, it } from 'vitest';
import { diversify, placeDraw } from './diversity.js';
import { params } from './params.js';
import { decay, explore, rotationState } from './rotation.js';
import { assembleRows, type Row, type RowsInput } from './rows.js';

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
const at = (n: number) => new Date(`${day(n)}T12:00:00Z`);
const id = (n: number) => `tt${String(n).padStart(7, '0')}`;

const POOL = 500;
// Taste falls with the id, so a title's rank is its number. The first few stay in the top until they cool
const FAVOURITES = 5;
const taste = new Map(
  Array.from({ length: POOL }, (_, i) => [
    id(i + 1),
    { taste: i < FAVOURITES ? 1 : 0.4 * (1 - i / POOL), exemplars: [] },
  ]),
);

const input = (slugs: string[], impressions: RowsInput['impressions'] = []): RowsInput => ({
  viewers: slugs.map((slug, index) => ({ id: index + 1, slug, taste, clusters: { movie: [], series: [], mixed: [] }, people: new Map() })),
  titles: [],
  vectors: new Map(),
  candidates: Array.from({ length: POOL }, (_, i) => ({
    imdbId: id(i + 1),
    type: 'movie' as const,
    releaseDate: '2015-01-01',
    homeReleaseDate: null,
    rating: { averageRating: 8, voteCount: 50_000 },
  })),
  library: new Map(),
  dismissals: [],
  seenElsewhere: [],
  never: new Map(),
  opinions: [],
  picks: [],
  recentPicks: [],
  poolMeans: { movie: 6.3 },
  impressions,
});

const top = ({ items }: Row) => items.slice(0, params.explore_top_n);

/** One row set a day, each row's top logged as the catalog route logs it. */
function simulate(slugs: string[], length: number) {
  const impressions: { titleId: string; shownOn: string }[] = [];
  return Array.from({ length }, (_, n) => {
    const rows = assembleRows(input(slugs, [...impressions]), at(n));
    for (const row of rows) for (const { titleId } of top(row)) impressions.push({ titleId, shownOn: day(n) });
    return {
      titles: new Set(rows.flatMap((row) => row.items.map((item) => item.titleId))),
      shown: new Set(rows.flatMap((row) => top(row).map((item) => item.titleId))),
      impressions: [...impressions],
    };
  });
}

describe.each([[['alex']], [['alex', 'sam']]])('the rotation of the rows of %j (SPEC §9.4 check 3)', (slugs) => {
  const length = params.cooldown_after_days + params.cooldown_days + 40;
  const days = simulate(slugs, length);
  /** Each title's tenth shown day, for those that have one early enough to see it return. */
  const tenth = [...taste.keys()].flatMap((titleId) => {
    const shownOn = days.flatMap(({ shown }, n) => (shown.has(titleId) ? [n] : []));
    const last = shownOn[params.cooldown_after_days - 1];
    return last !== undefined && last + params.cooldown_days + 1 < length ? [{ titleId, last }] : [];
  });

  it('removes a title from every row for the cooldown after its tenth shown day, and no longer', () => {
    expect(tenth.map(({ titleId }) => titleId)).toEqual(expect.arrayContaining([id(1), id(FAVOURITES)]));
    for (const { titleId, last } of tenth) {
      const back = last + params.cooldown_days + 1;
      expect(days.slice(last + 1, back).filter(({ titles }) => titles.has(titleId))).toEqual([]);
      const shown = [...new Set(days[back - 1]!.impressions.filter((i) => i.titleId === titleId).map((i) => i.shownOn))];
      expect(rotationState(shown, at(back))).toEqual({ d: 5 });
    }
    // A favourite is back on the first day it may be
    expect(days[tenth[0]!.last + params.cooldown_days + 1]!.titles.has(tenth[0]!.titleId)).toBe(true);
  });
});

describe('the rows of a date (SPEC §6.6)', () => {
  const films = (n: number) => assembleRows(input(['alex']), at(n)).find((row) => row.rowId === 'for-alex-movie')!;
  const first = films(0);
  const rank = (titleId: string) => Number(titleId.slice(2));
  const explored = (n: number) =>
    top(films(n))
      .map((item) => rank(item.titleId))
      .filter((value) => value >= params.explore_rank_min);

  it('are the same however often they are assembled', () => {
    expect(films(0)).toEqual(first);
  });

  it('take exactly the slots of each top from the band', () => {
    for (let n = 0; n < 30; n++) {
      const found = explored(n);
      expect(found).toHaveLength(params.explore_slots);
      expect(Math.max(...found)).toBeLessThanOrEqual(params.explore_rank_max);
    }
  });

  it('do not explore the same titles every day', () => {
    const seen = new Set(Array.from({ length: 30 }, (_, n) => explored(n)).flat());
    expect(seen.size).toBeGreaterThan(params.explore_slots);
  });
});

describe('exploration of a diversified row (SPEC §6.7)', () => {
  // A few taste directions, the first taking most of the best titles, so that the top of a row sits at the cap
  const AXES = 4;
  const axis = (n: number) => Array.from({ length: AXES }, (_, i) => (i === n ? 1 : 0));
  const clusters = Array.from({ length: AXES }, (_, n) => ({ centroid: axis(n) }));
  const axisOf = (i: number) => (i % 3 ? 0 : (i / 3) % AXES);
  const ranking = Array.from({ length: POOL }, (_, i) => ({ titleId: id(i + 1), total: 1 - i / POOL }));
  const vectors = new Map(ranking.map(({ titleId }, i) => [titleId, axis(axisOf(i))]));
  const row = diversify(ranking, vectors, clusters, () => 'movie', params.row_size);

  // Enough dates that the generator picks every place, and pairs of them on both sides of the top ten
  const days = Array.from({ length: 1000 }, (_, n) => {
    const draws: string[] = [];
    const places: number[] = [];
    const given: number[] = [];
    const explored = explore(row, ranking, at(n), 'for-alex-movie', (current, draw, position, drawn) => {
      draws.push(draw.titleId);
      places.push(position);
      given.push(current.length);
      return placeDraw(current, draw, position, vectors, clusters, () => 'movie', drawn);
    });
    return { draws, places, given, ids: explored.map((item) => item.titleId) };
  });

  it('draws in ascending order of place, so that exactly the slots are in the top whatever the places', () => {
    expect(new Set(days.flatMap(({ places }) => places)).size).toBe(params.explore_top_n);
    for (const { draws, places, ids } of days) {
      expect(places).toEqual(places.toSorted((a, b) => a - b));
      const top = ids.slice(0, params.explore_top_n);
      expect(top.filter((titleId) => draws.includes(titleId))).toHaveLength(params.explore_slots);
    }
  });

  it('cuts the row to its size after each draw', () => {
    expect(days.flatMap(({ given }) => given).every((length) => length === params.row_size)).toBe(true);
  });

  it('puts every draw in the top, those of the top ten included, within the cluster cap', () => {
    for (const { draws, ids } of days) {
      expect(draws).toHaveLength(params.explore_slots);
      for (const draw of draws) expect(ids.indexOf(draw)).toBeLessThan(params.explore_top_n);
      const sizes = clusters.map((_, n) =>
        ids.slice(0, params.cap_top_n).filter((titleId) => vectors.get(titleId)![n] === 1).length,
      );
      expect(Math.max(...sizes)).toBeLessThanOrEqual(params.cluster_cap);
    }
    expect(days.some(({ draws, ids }) => draws.some((draw) => ids.indexOf(draw) < params.cap_top_n))).toBe(true);
  });

  it('places no title twice and loses only those that fall off the end', () => {
    for (const { ids } of days) {
      expect(new Set(ids).size).toBe(params.row_size);
      const kept = row.slice(0, params.row_size - params.explore_slots).map((item) => item.titleId);
      expect(kept.filter((titleId) => !ids.includes(titleId))).toEqual([]);
    }
  });
});

// What assembleRows joins: the decay to each score, the cooling titles to Because You Watched, and the clusters and
// draws to each placing
describe('the joins of assembleRows', () => {
  it.each([[['alex']], [['alex', 'sam']]])('takes the decay of a shown title off its score, for %j', (slugs) => {
    const shown = 5;
    const impressions = Array.from({ length: shown }, (_, n) => ({ titleId: id(1), shownOn: day(n) }));
    const itemOf = (given: RowsInput) =>
      assembleRows(given, at(shown))
        .flatMap((row) => row.items)
        .find((item) => item.titleId === id(1))!;
    const before = itemOf(input(slugs));
    const after = itemOf(input(slugs, impressions));
    // The shared score adds the bonus on the viewers' mean (SPEC §6.5)
    const lost = decay(shown) * (slugs.length > 1 ? 1 + params.shared_bonus : 1);
    expect(after.breakdown.decay).toBeCloseTo(-lost, 10);
    expect(after.total).toBeCloseTo(before.total - lost, 10);
  });

  it('keeps a cooling title out of Because You Watched', () => {
    const anchor = id(9000);
    const finished = new Date(Date.UTC(2025, 11, 31));
    const given = (impressions: RowsInput['impressions']): RowsInput => ({
      ...input(['alex'], impressions),
      titles: [
        {
          titleId: anchor,
          item: {
            titleId: anchor,
            stremioType: 'movie',
            removed: false,
            ctime: finished,
            mtime: finished,
            lastWatched: finished,
            timeWatched: 1000,
            timeOffset: 0,
            duration: 1000,
            overallTimeWatched: 0,
            timesWatched: 1,
            flaggedWatched: 1,
            videoId: null,
            watched: null,
          },
          snapshots: [],
          episodes: [],
          seen: [],
          vector: [1, 0],
        },
      ],
      library: new Map([[anchor, 'watched']]),
      // The higher a title ranks, the closer it is to the anchor
      vectors: new Map([
        [anchor, [1, 0]],
        ...Array.from({ length: POOL }, (_, i) => [id(i + 1), [1, i / POOL]] as const),
      ]),
    });
    const impressions: { titleId: string; shownOn: string }[] = [];
    const cooled = new Set<string>();
    // As long as the anchor stays in its window
    for (let n = 0; n < params.because_window_days - 1; n++) {
      const rows = assembleRows(given([...impressions]), at(n));
      const because = rows.at(-1)!;
      expect(because.rowId).toBe('because');
      expect(because.items).not.toHaveLength(0);
      for (const titleId of new Set(impressions.map((one) => one.titleId))) {
        const shown = impressions.filter((one) => one.titleId === titleId).map((one) => one.shownOn);
        if (rotationState([...new Set(shown)], at(n)).coolingUntil !== undefined) cooled.add(titleId);
      }
      const cooling = because.items.filter(({ titleId }) => {
        const shown = impressions.filter((one) => one.titleId === titleId).map((one) => one.shownOn);
        return rotationState([...new Set(shown)], at(n)).coolingUntil !== undefined;
      });
      expect(cooling).toEqual([]);
      for (const row of rows) for (const { titleId } of top(row)) impressions.push({ titleId, shownOn: day(n) });
    }
    expect(cooled.size).toBeGreaterThan(0);
  });

  it('holds the cluster cap and keeps both draws of a row', () => {
    const axis = (n: number) => Array.from({ length: 4 }, (_, i) => (i === n ? 1 : 0));
    const clusters = Array.from({ length: 4 }, (_, n) => ({ centroid: axis(n) }));
    // The first cluster takes most of the best titles, so that the top of the row sits at the cap
    const vectors = new Map(Array.from({ length: POOL }, (_, i) => [id(i + 1), axis(i % 3 ? 0 : (i / 3) % 4)]));
    const base = input(['alex']);
    const given = {
      ...base,
      vectors,
      viewers: base.viewers.map((viewer) => ({ ...viewer, clusters: { movie: clusters, series: [], mixed: [] } })),
    };
    const ranking = [...vectors.keys()].map((titleId) => ({ titleId }));
    /** How many of the date's places are in the top of the hard caps: the date and the row id alone choose them. */
    const capped = (n: number) => {
      const places: number[] = [];
      explore(ranking.slice(0, params.row_size), ranking, at(n), 'for-alex-movie', (row, _, position) => {
        places.push(position);
        return [...row];
      });
      return places.filter((place) => place < params.cap_top_n).length;
    };
    for (let n = 0; n < 200; n++) {
      const found = assembleRows(given, at(n)).find((row) => row.rowId === 'for-alex-movie')!;
      const ids = found.items.map((item) => item.titleId);
      const ranks = ids.slice(0, params.explore_top_n).map((titleId) => Number(titleId.slice(2)));
      const draws = (found: number[]) => found.filter((rank) => rank >= params.explore_rank_min);
      expect(draws(ranks)).toHaveLength(params.explore_slots);
      // A draw put in the top stays there: the second does not take its place
      expect(draws(ranks.slice(0, params.cap_top_n))).toHaveLength(capped(n));
      const sizes = clusters.map(
        (_, cluster) => ids.slice(0, params.cap_top_n).filter((titleId) => vectors.get(titleId)![cluster] === 1).length,
      );
      expect(Math.max(...sizes)).toBeLessThanOrEqual(params.cluster_cap);
    }
  });
});
