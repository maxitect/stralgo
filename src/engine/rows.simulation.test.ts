import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { assembleRows, type Row, type RowsInput } from './rows.js';

// The date simulation of SPEC §9.4 check 3 on the whole assembly: diversity, exploration and Because You Watched on

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
const at = (n: number) => new Date(`${day(n)}T00:00:00Z`);
const id = (n: number) => `tt${String(n).padStart(7, '0')}`;

// More than a day's rows and everything that can be cooling at once
const POOL = 2000;
const ANCHOR = id(POOL + 1);
// Few enough to stay at the top of their rows until they cool
const FAVOURITES = 5;
const AXES = 4;
const DIMENSIONS = 16;

/** Loosely grouped about an axis, and unlike enough within the group for the re-rank to choose among them. */
const vector = (n: number) =>
  Array.from({ length: DIMENSIONS }, (_, i) => (i === n % AXES ? 1 : 0) + Math.sin(n * (i + 1) * 12.9898));
const clusters = Array.from({ length: AXES }, (_, axis) => ({
  centroid: Array.from({ length: DIMENSIONS }, (_, i) => (i === axis ? 1 : 0)),
}));

const ids = Array.from({ length: POOL }, (_, i) => id(i + 1));
const taste = new Map(
  ids.map((titleId, i) => [titleId, { taste: i < FAVOURITES ? 1 : 0.4 * (1 - i / POOL), exemplars: [] }]),
);
const vectors = new Map([...ids, ANCHOR].map((titleId, i) => [titleId, vector(i + 1)]));
// The titles closest to the anchor lead its row until they cool
const watchedAt = (n: number) => ({
  titleId: ANCHOR,
  item: {
    titleId: ANCHOR,
    stremioType: 'movie',
    removed: false,
    ctime: at(n - 400),
    mtime: at(n - 2),
    lastWatched: at(n - 2),
    timeWatched: 1000,
    timeOffset: 0,
    duration: 1000,
    overallTimeWatched: 1000,
    timesWatched: 1,
    flaggedWatched: 1,
    videoId: null,
    watched: null,
  },
  snapshots: [],
  episodes: [],
  seen: [],
  vector: vector(POOL + 1),
});

const input = (slugs: string[], n: number, impressions: RowsInput['impressions']): RowsInput => ({
  viewers: slugs.map((slug, index) => ({
    id: index + 1,
    slug,
    taste,
    clusters: { movie: clusters, series: clusters, mixed: clusters },
    people: new Map(),
  })),
  // Watched again as the days pass, so that the row is there on every one of them
  titles: [watchedAt(n)],
  vectors,
  candidates: ids.map((imdbId, i) => ({
    imdbId,
    type: i % 2 ? ('series' as const) : ('movie' as const),
    releaseDate: '2015-01-01',
    homeReleaseDate: null,
    rating: { averageRating: 8, voteCount: 50_000 },
  })),
  library: new Map([[ANCHOR, 'watched' as const]]),
  dismissals: [],
  seenElsewhere: [],
  never: new Map(),
  opinions: [],
  picks: [],
  recentPicks: [],
  poolMeans: { movie: 6.3, series: 7 },
  impressions,
});

const top = ({ items }: Row) => items.slice(0, params.impression_depth);

/** One row set a day, each row's top logged as the catalog route logs it, and nothing ever opened. */
function simulate(slugs: string[], length: number) {
  const impressions: { titleId: string; shownOn: string }[] = [];
  return Array.from({ length }, (_, n) => {
    const rows = assembleRows(input(slugs, n, [...impressions]), at(n));
    for (const row of rows) for (const { titleId } of top(row)) impressions.push({ titleId, shownOn: day(n) });
    return {
      rows,
      placed: rows.flatMap((row) => row.items.map((item) => item.titleId)),
      shown: new Set(rows.flatMap((row) => top(row).map((item) => item.titleId))),
    };
  });
}

describe.each([[['alex']], [['alex', 'sam']]])('the rows of %j over many days (SPEC §9.4 check 3)', (slugs) => {
  const length = params.cooldown_after_days + params.cooldown_days + 25;
  const days = simulate(slugs, length);
  /** The titles with a tenth shown day early enough to see the whole cooldown, and that day. */
  const cooled = [...ids].flatMap((titleId) => {
    const last = days.flatMap(({ shown }, n) => (shown.has(titleId) ? [n] : []))[params.cooldown_after_days - 1];
    return last !== undefined && last + params.cooldown_days < length ? [{ titleId, last }] : [];
  });

  it('removes a title shown ten days and never opened, for at least the cooldown', () => {
    expect(cooled.length).toBeGreaterThan(0);
    for (const { titleId, last } of cooled) {
      const away = days.slice(last + 1, last + params.cooldown_days + 1);
      expect(away.filter(({ placed }) => placed.includes(titleId))).toEqual([]);
    }
  });

  it('brings a favourite back once it has cooled', () => {
    const { titleId, last } = cooled.find((one) => one.titleId === id(1))!;
    expect(days.slice(last + params.cooldown_days + 1).some(({ placed }) => placed.includes(titleId))).toBe(true);
  });

  it('keeps every row full, with no title twice', () => {
    for (const { rows, placed } of days) {
      // No curator here, so the picks row has nothing to hold
      expect(rows.map((row) => row.items.length)).toEqual(rows.map((row) => (row.rowId === 'picks' ? 0 : params.row_size)));
      expect(rows.at(-1)!.rowId).toBe('because');
      expect(new Set(placed).size).toBe(placed.length);
    }
  });
});
