import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { anchorAudience, anchorNeighbours, pickAnchor } from './because.js';
import { params } from './params.js';
import type { ProfileInputs } from './profile.js';

type Title = ProfileInputs['titles'][number];
type Item = NonNullable<Title['item']>;

const DAY_MS = 86_400_000;
const today = new Date('2026-12-01T09:00:00Z');
const later = (days: number) => new Date(today.getTime() + days * DAY_MS);
const daysAgo = (days: number) => later(-days);
const id = (n: number) => `tt99${String(n).padStart(5, '0')}`;

const alex = { id: 1, slug: 'alex', name: 'Alex' };
const sam = { id: 2, slug: 'sam', name: 'Sam' };

const title = (n: number, changes: Partial<Item> = {}, rest: Partial<Title> = {}): Title => ({
  titleId: id(n),
  item: {
    titleId: id(n),
    stremioType: 'movie',
    removed: false,
    ctime: daysAgo(400),
    mtime: daysAgo(10),
    lastWatched: daysAgo(10),
    timeWatched: 1000,
    timeOffset: 0,
    duration: 1000,
    overallTimeWatched: 0,
    timesWatched: 1,
    flaggedWatched: 1,
    videoId: null,
    watched: null,
    ...changes,
  },
  snapshots: [],
  episodes: [],
  seen: [],
  ...rest,
});

const ago = (days: number, changes: Partial<Item> = {}) => ({
  lastWatched: daysAgo(days),
  mtime: daysAgo(days),
  ...changes,
});
const unfinished = (days: number) => ago(days, { flaggedWatched: 0, timesWatched: 0, timeOffset: 300 });

/** A series with its first ten episodes watched, caught up until the eleventh airs on `nextAir`. */
const airing = (n: number, nextAir: Date) =>
  title(
    n,
    ago(5, {
      stremioType: 'series',
      videoId: `${id(n)}:1:10`,
      flaggedWatched: 0,
      // Anchored on the tenth episode, ten bits set
      watched: `${id(n)}:1:10:10:${deflateSync(Buffer.from([0xff, 0x03])).toString('base64')}`,
    }),
    {
      episodes: Array.from({ length: 12 }, (_, index) => ({
        titleId: id(n),
        seasonNumber: 1,
        episodeNumber: index + 1,
        airDate: index < 10 ? '2020-01-01' : index === 10 ? nextAir.toISOString().slice(0, 10) : '2030-01-01',
      })),
    },
  );

const anchorId = (titles: Title[], date = today) => pickAnchor(titles, date)?.titleId;

/** A seeded generator, so that a failing library can be rebuilt. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}

describe('pickAnchor', () => {
  it('chooses the one qualifying title', () => {
    expect(anchorId([title(1), title(2, unfinished(2))])).toBe(id(1));
  });

  it('takes a title finished 60 days before the date, and not one finished 61 days before', () => {
    expect(anchorId([title(1, ago(params.because_window_days))])).toBe(id(1));
    expect(anchorId([title(1, ago(params.because_window_days + 1))])).toBeUndefined();
  });

  it('never takes a dropped, in-progress, watchlisted or unwatched title', () => {
    const titles = [
      title(1, unfinished(40)),
      title(2, unfinished(2)),
      title(3, ago(5, { flaggedWatched: 0, timesWatched: 0, timeWatched: 0 })),
      title(4, {}, { item: undefined }),
    ];

    for (let day = 0; day < 4; day++) expect(anchorId(titles, later(day))).toBeUndefined();
  });

  it('rotates through the three best engaged, then last watched', () => {
    const titles = [
      title(1, ago(20, { timesWatched: 2 })),
      title(2, ago(5)),
      title(3, ago(8)),
      title(4, ago(30)),
      title(5, unfinished(3)),
    ];
    const anchors = [0, 1, 2, 3, 4, 5].map((day) => anchorId(titles, later(day)));

    expect(new Set(anchors)).toEqual(new Set([id(1), id(2), id(3)]));
  });

  it('gives consecutive days different anchors, and one date one anchor, for any library', () => {
    const dayOf = (date: Date) => Math.floor(date.getTime() / DAY_MS);
    for (let seed = 1; seed <= 100; seed++) {
      const next = random(seed);
      // Finishes from 85 days back to 14 ahead, so that titles enter and leave the window
      const titles = Array.from({ length: 2 + next(8) }, (_, n) =>
        title(n, ago(next(100) - 14, { timesWatched: 1 + next(2) })),
      );
      for (let day = 0; day < 30; day++) {
        const anchor = anchorId(titles, later(day));
        const qualifying = titles.filter(({ item }) => {
          const age = dayOf(later(day + 1)) - dayOf(item!.lastWatched!);
          return age >= 0 && age <= params.because_window_days;
        });

        expect(anchorId([...titles].reverse(), later(day))).toBe(anchor);
        if (qualifying.length >= 2) {
          expect(anchorId(titles, later(day + 1)), `seed ${seed}, day ${day}`).not.toBe(anchor);
        }
      }
    }
  });

  it('does not repeat when a title leaves or enters the window overnight', () => {
    for (let offset = 0; offset < 6; offset++) {
      const leaving = title(1, ago(params.because_window_days - offset, { timesWatched: 2 }));
      const entering = title(2, ago(-offset - 1, { timesWatched: 2 }));
      const titles = [leaving, entering, title(3, ago(2)), title(4, ago(3))];

      expect(anchorId(titles, later(offset + 1))).not.toBe(anchorId(titles, later(offset)));
    }
  });

  it('does not repeat when a new episode unfinishes a series overnight', () => {
    for (let offset = 1; offset < 7; offset++) {
      const series = airing(1, later(offset + 1));
      const titles = [series, title(2, ago(2)), title(3, ago(3))];

      expect(anchorId([series], later(offset))).toBe(id(1));
      expect(anchorId([series], later(offset + 1))).toBeUndefined();
      expect(anchorId(titles, later(offset + 1))).not.toBe(anchorId(titles, later(offset)));
    }
  });

  it('repeats a lone qualifying title', () => {
    expect([0, 1].map((day) => anchorId([title(1)], later(day)))).toEqual([id(1), id(1)]);
  });
});

describe('anchorAudience', () => {
  const served = (rest: Partial<Title>, viewers = [alex, sam]) => anchorAudience(title(1, {}, rest), viewers);

  it('is the labelled audience', () => {
    expect(served({ audience: { viewerIds: [alex.id], source: 'manual' } })).toEqual([alex.id]);
    expect(served({ audience: { viewerIds: [sam.id], source: 'auto' } })).toEqual([sam.id]);
  });

  it('is every viewer for an unlabelled or guessed title, as in the profiles', () => {
    expect(served({})).toEqual([alex.id, sam.id]);
    expect(served({ audience: { viewerIds: [alex.id], source: 'guess' } })).toEqual([alex.id, sam.id]);
  });

  it('adds a viewer who marked the title as seen', () => {
    const audience = { viewerIds: [alex.id], source: 'manual' as const };

    expect(served({ audience, seen: [{ viewerId: sam.id, createdAt: today }] })).toEqual([alex.id, sam.id]);
  });

  it('is the only viewer of a household of one', () => {
    expect(served({}, [alex])).toEqual([alex.id]);
  });
});

describe('anchorNeighbours', () => {
  const anchor = { titleId: id(1), vector: [1, 0] };
  const candidate = (n: number, x: number, y: number) => ({ titleId: id(n), vector: [x, y] });
  const pool = [candidate(4, 0, 1), candidate(3, 1, 1), candidate(1, 1, 0), candidate(2, 5, 1), candidate(5, 1, 1)];

  it('lists the closest first, with the similarity, without the anchor', () => {
    const found = anchorNeighbours(anchor, pool, 40);

    expect(found.map(({ titleId }) => titleId)).toEqual([id(2), id(3), id(5), id(4)]);
    expect(found[1]!.similarity).toBeCloseTo(Math.SQRT1_2);
  });

  it('keeps at most the size asked for', () => {
    expect(anchorNeighbours(anchor, pool, 2)).toHaveLength(2);
  });
});
