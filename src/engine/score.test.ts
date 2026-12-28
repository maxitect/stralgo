import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { peopleAffinity, viewerPeople } from './people.js';
import { buildProfile, type ProfileInputs } from './profile.js';
import {
  dislikeThreshold,
  freshness,
  intent,
  quality,
  rescaleTaste,
  score,
  scoreUs,
  tasteMatcher,
  viewerTaste,
  watchableDate,
  weightedRating,
} from './score.js';
import { viewerConcepts } from './tastes.js';

const types = ['movie', 'series'] as const;

/** A repeatable stream of numbers in [0, 1). */
function* random(seed: number): Generator<number, never> {
  for (let state = seed; ; ) {
    state = (state * 48_271) % 2_147_483_647;
    yield state / 2_147_483_647;
  }
}

describe('weightedRating', () => {
  it.each(types)('is the pool mean for a %s with no votes', (type) => {
    expect(weightedRating(9.4, 0, 6.3, type)).toBe(6.3);
  });

  it.each(types)('is the own rating of a %s with very many votes', (type) => {
    expect(weightedRating(9.4, 1e9, 6.3, type)).toBeCloseTo(9.4, 2);
    expect(weightedRating(2.1, 1e9, 6.3, type)).toBeCloseTo(2.1, 2);
  });

  it.each(types)('lies between the rating and the pool mean for a %s', (type) => {
    const numbers = random(1);
    const next = () => numbers.next().value;
    for (let i = 0; i < 10_000; i++) {
      const [R, C, n] = [1 + 9 * next(), 1 + 9 * next(), Math.floor(10 ** (7 * next()))];
      const wr = weightedRating(R, n, C, type);
      expect(wr).toBeGreaterThanOrEqual(Math.min(R, C) - 1e-9);
      expect(wr).toBeLessThanOrEqual(Math.max(R, C) + 1e-9);
    }
  });

  it('weighs films and series with their own m', () => {
    // At m votes the result is halfway
    expect(weightedRating(8, params.quality_m_film, 6, 'movie')).toBeCloseTo(7);
    expect(weightedRating(8, params.quality_m_series, 6, 'series')).toBeCloseTo(7);
    expect(weightedRating(8, 2000, 6, 'movie')).toBeCloseTo(6 + 4 / 7);
    expect(weightedRating(8, 2000, 6, 'series')).toBeCloseTo(7);
  });
});

describe('quality', () => {
  it.each(types)('lies in [0, 1] and never falls as the rating of a %s rises', (type) => {
    const numbers = random(2);
    const next = () => numbers.next().value;
    for (let i = 0; i < 1000; i++) {
      const [C, voteCount] = [1 + 9 * next(), Math.floor(10 ** (7 * next()))];
      let previous = 0;
      for (let averageRating = 1; averageRating <= 10; averageRating += 0.1) {
        const value = quality({ averageRating, voteCount }, C, type);
        expect(value).toBeGreaterThanOrEqual(previous);
        expect(value).toBeLessThanOrEqual(1);
        previous = value;
      }
    }
  });

  it('runs from 0 at a weighted rating of 5 to 1 at 9', () => {
    expect(quality({ averageRating: 7, voteCount: 1e9 }, 7, 'movie')).toBeCloseTo(0.5);
    expect(quality({ averageRating: 10, voteCount: 1e9 }, 7, 'movie')).toBe(1);
    expect(quality({ averageRating: 2, voteCount: 1e9 }, 7, 'movie')).toBe(0);
    expect(quality(undefined, 7, 'movie')).toBe(0);
  });
});

const today = new Date('2026-06-15T23:00:00Z');
const daysAgo = (days: number) => new Date(today.getTime() - days * 86_400_000).toISOString().slice(0, 10);
const show = (releaseDate: string | null) => ({ type: 'series' as const, releaseDate, homeReleaseDate: null });

describe('watchableDate', () => {
  it('is the earlier of a film home release and the end of its window', () => {
    const film = (homeReleaseDate: string | null) =>
      watchableDate({ type: 'movie', releaseDate: '2020-01-01', homeReleaseDate });
    expect(film(null)).toBe('2020-05-01');
    expect(film('2020-03-01')).toBe('2020-03-01');
    expect(film('2024-01-01')).toBe('2020-05-01');
  });

  it('is the first air date of a series', () => {
    expect(watchableDate(show('2020-01-01'))).toBe('2020-01-01');
    expect(watchableDate(show(null))).toBeNull();
  });
});

describe('freshness', () => {
  const at = (age: number) => freshness(show(daysAgo(age)), today);

  it('is 1 inside the full days and 0 from the zero age', () => {
    for (let age = 0; age <= params.fresh_full_days; age++) expect(at(age)).toBe(1);
    for (let age = params.fresh_zero_days; age < params.fresh_zero_days + 500; age++) expect(at(age)).toBe(0);
    expect(at((params.fresh_full_days + params.fresh_zero_days) / 2 - 0.5)).toBeCloseTo(0.5, 2);
  });

  it('never rises with age', () => {
    for (let age = -30; age < 2000; age++) expect(at(age + 1)).toBeLessThanOrEqual(at(age));
  });

  it('counts a film from its home release, and an undated title not at all', () => {
    const film = { type: 'movie' as const, releaseDate: daysAgo(100), homeReleaseDate: daysAgo(10) };
    expect(freshness(film, today)).toBe(1);
    expect(freshness(show(null), today)).toBe(0);
  });
});

describe('intent', () => {
  it('is 1 for a watchlist title and 0 otherwise', () => {
    const library = new Map([
      ['tt0000001', 'watchlist' as const],
      ['tt0000002', 'watched' as const],
    ]);
    expect(['tt0000001', 'tt0000002', 'tt0000003'].map((id) => intent(id, library))).toEqual([1, 0, 0]);
  });
});

type Profile = Parameters<typeof tasteMatcher>[0];

/** A profile and the vectors behind it, from `[titleId, weight, vector]` rows. */
function viewerOf(liked: [string, number, number[]][], disliked: [string, number, number[]][] = []) {
  const entries = (rows: typeof liked) => rows.map(([titleId, weight]) => ({ titleId, weight, kind: 'watched' as const }));
  const profile: Profile = { exemplars: entries(liked), antiExemplars: entries(disliked) };
  return { profile, vectors: new Map([...liked, ...disliked].map(([titleId, , vector]) => [titleId, vector])) };
}

const at = (degrees: number) => [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];

describe('tasteMatcher', () => {
  // Two groups of exemplars, a right angle apart. The series is the odd one out in a group of films
  const { profile, vectors } = viewerOf([
    ['film-1', 1, at(0)],
    ['film-2', 1, at(4)],
    ['series-1', 1, at(8)],
    ['film-3', 1, at(12)],
    ['film-4', 1, at(16)],
    ['other-1', 0.2, at(90)],
    ['other-2', 0.2, at(94)],
  ]);

  it('scores a near candidate over a far one, with the exemplars behind it in order of share', () => {
    const match = tasteMatcher(profile, vectors);
    const [near, far] = [match(at(9)), match(at(180))];

    expect(near.taste).toBeGreaterThan(far.taste);
    expect(near.exemplars).toHaveLength(Math.min(params.like_neighbours, profile.exemplars.length));
    expect(near.exemplars[0]!.titleId).toBe('series-1');
    expect(near.exemplars.map((exemplar) => exemplar.share)).toEqual(
      near.exemplars.map((exemplar) => exemplar.share).sort((a, b) => b - a),
    );
    expect(near.exemplars.reduce((sum, exemplar) => sum + exemplar.share, 0)).toBeCloseTo(near.taste);
  });

  it('weighs the neighbours by their exemplar weights', () => {
    const made = viewerOf([
      ['a', 3, at(0)],
      ['b', 1, at(90)],
    ]);
    expect(tasteMatcher(made.profile, made.vectors)(at(0)).taste).toBeCloseTo(0.75);
  });

  it('takes as many neighbours as asked, up to every exemplar', () => {
    expect(tasteMatcher(profile, vectors, 2)(at(9)).exemplars).toHaveLength(2);
    expect(tasteMatcher(profile, vectors, Infinity)(at(9)).exemplars).toHaveLength(7);
  });

  it('leaves out an exemplar with no vector', () => {
    const fewer = new Map(vectors);
    fewer.delete('series-1');
    const found = tasteMatcher(profile, fewer)(at(9)).exemplars.map((exemplar) => exemplar.titleId);
    expect(found).not.toContain('series-1');
  });

  it('is 0, with no exemplar behind it, for a profile with none', () => {
    const made = viewerOf([], [['a', 1, at(0)]]);
    expect(tasteMatcher(made.profile, made.vectors)(at(0))).toEqual({ taste: 0, exemplars: [] });
  });

  const cos = (degrees: number) => at(degrees)[0]!;

  it('weighs the 3 nearest anti-exemplars, over the 90th percentile of the pairs', () => {
    const liked: [string, number, number[]][] = [0, 10, 20].map((angle) => [`e${angle}`, 1, at(angle)]);
    const made = viewerOf(liked, [
      ['x60', 1, at(60)],
      ['x80', 2, at(80)],
      ['x100', 3, at(100)],
      ['x120', 10, at(120)],
    ]);
    // 12 pairs, 40 to 120 degrees apart. The 11th lowest similarity is that of the pair 50 degrees apart
    expect(dislikeThreshold(made.profile, made.vectors)).toBeCloseTo(cos(50), 6);

    const like = (cos(70) + cos(60) + cos(50)) / 3;
    const dislike = (1 * cos(10) + 2 * cos(10) + 3 * cos(30)) / 6;
    const found = tasteMatcher(made.profile, made.vectors)(at(70));
    expect(found.taste).toBeCloseTo(like - params.anti_weight * (dislike - cos(50)), 6);
  });

  it('counts nothing for a dislike exactly at the threshold', () => {
    const liked: [string, number, number[]][] = Array.from({ length: 10 }, (_, i) => [`e${i}`, 1, at(2 * i)]);
    const made = viewerOf(liked, [['x', 1, at(60)]]);
    const plain = viewerOf(liked);
    const match = tasteMatcher(made.profile, made.vectors);
    const like = tasteMatcher(plain.profile, plain.vectors);
    // 10 pairs, so the 9th lowest similarity: that of the second nearest exemplar, at 16 degrees
    expect(dislikeThreshold(made.profile, made.vectors)).toBeCloseTo(cos(44), 6);
    expect(match(at(16)).taste).toBe(like(at(16)).taste);
    expect(match(at(18)).taste).toBeLessThan(like(at(18)).taste);
  });

  it('puts a heavier exemplar before a nearer one', () => {
    const made = viewerOf([
      ['near', 0.2, at(0)],
      ['far', 2, at(40)],
    ]);
    const found = tasteMatcher(made.profile, made.vectors)(at(0));
    expect(found.exemplars.map((exemplar) => exemplar.titleId)).toEqual(['far', 'near']);
  });

  it('is the same however long the vectors are', () => {
    const scaled = (length: number, angle: number) => at(angle).map((value) => value * length);
    const made = viewerOf(
      [
        ['a', 1, at(0)],
        ['b', 1, at(20)],
      ],
      [['x', 1, at(60)]],
    );
    const long = viewerOf(
      [
        ['a', 1, scaled(3, 0)],
        ['b', 1, scaled(0.5, 20)],
      ],
      [['x', 1, scaled(9, 60)]],
    );
    const expected = tasteMatcher(made.profile, made.vectors)(at(50)).taste;
    expect(tasteMatcher(long.profile, long.vectors)(scaled(7, 50)).taste).toBeCloseTo(expected, 6);
  });

  it('counts an anti-exemplar only above the threshold', () => {
    const liked: [string, number, number[]][] = [
      ['a', 1, at(0)],
      ['b', 1, at(20)],
    ];
    const made = viewerOf(liked, [['x', 1, at(60)]]);
    const plain = viewerOf(liked);
    const threshold = dislikeThreshold(made.profile, made.vectors);
    // The nearer of the two pairs, b and x, 40 degrees apart
    expect(threshold).toBeCloseTo(Math.cos((40 * Math.PI) / 180));

    const match = tasteMatcher(made.profile, made.vectors);
    const like = tasteMatcher(plain.profile, plain.vectors);
    expect(match(at(10)).taste).toBeCloseTo(like(at(10)).taste, 10);
    const dislike = Math.cos((10 * Math.PI) / 180);
    expect(match(at(50)).taste).toBeCloseTo(like(at(50)).taste - params.anti_weight * (dislike - threshold));
  });
});

describe('rescaleTaste', () => {
  it('ranks by percentile, with equal values sharing one', () => {
    const raw = new Map([
      ['a', 0.2],
      ['b', 0.9],
      ['c', 0.2],
      ['d', 0.5],
      ['e', -1],
    ]);
    expect(Object.fromEntries(rescaleTaste(raw))).toEqual({ a: 0.25, b: 1, c: 0.25, d: 0.75, e: 0 });
    expect(rescaleTaste(new Map([['a', 0.3]])).get('a')).toBe(1);
    expect(rescaleTaste(new Map()).size).toBe(0);
  });
});

describe('viewerTaste', () => {
  const made = viewerOf([['liked', 1, at(0)]]);
  const vectors = new Map([...made.vectors, ['near', at(10)], ['middle', at(90)], ['far', at(170)]]);

  it('rescales the raw taste over the candidates, keeps the exemplars and leaves out a title with no vector', () => {
    const found = viewerTaste(made.profile, vectors, ['far', 'near', 'unembedded', 'middle']);

    expect([...found].map(([titleId, { taste }]) => [titleId, taste])).toEqual([
      ['far', 0],
      ['near', 1],
      ['middle', 0.5],
    ]);
    expect(found.get('near')!.exemplars.map((exemplar) => exemplar.titleId)).toEqual(['liked']);
  });

  // A watchlist title, or one a viewer is interested in, is an exemplar and a candidate at once
  it.each([
    ['a watchlist title', 'watchlist' as const],
    ['an interested one', 'opinion' as const],
  ])('leaves %s out of its own exemplars and anti-exemplars, so the next nearest take its place', (_, kind) => {
    const liked: [string, number, number[]][] = [0, 10, 20, 30, 40, 50].map((degrees) => [`l${degrees}`, 1, at(degrees)]);
    const made = viewerOf(liked, [['x', 1, at(90)], ['l0', 1, at(0)]]);
    const exemplars = made.profile.exemplars.map((entry) =>
      entry.titleId === 'l0' ? { ...entry, kind } : entry,
    );
    const own = { ...made, profile: { ...made.profile, exemplars } };
    const found = viewerTaste(own.profile, own.vectors, ['l0']).get('l0')!;

    expect(found.exemplars.map((exemplar) => exemplar.titleId)).toEqual(['l10', 'l20', 'l30', 'l40', 'l50']);
    const match = tasteMatcher(own.profile, own.vectors);
    const others = viewerOf(liked.slice(1), [['x', 1, at(90)]]);
    const expected = tasteMatcher(others.profile, others.vectors)(at(0));
    expect(match(at(0), 'l0')).toEqual(expected);
    expect(match(at(0)).exemplars[0]!.titleId).toBe('l0');
  });

  it('does not count a candidate against itself as its own anti-exemplar', () => {
    // The one pair, 60 degrees apart, sets the threshold well under the candidate's similarity to itself
    const made = viewerOf([['a', 1, at(60)]], [['own', 1, at(0)]]);
    const match = tasteMatcher(made.profile, made.vectors);
    const like = Math.cos((60 * Math.PI) / 180);

    expect(match(at(0), 'own').taste).toBeCloseTo(like);
    expect(match(at(0)).taste).toBeCloseTo(like - params.anti_weight * (1 - like));
  });

  it('gives a candidate that is the only exemplar no taste and no reason', () => {
    const only = viewerOf([['a', 1, at(0)]], [['a', 1, at(0)]]);
    expect(tasteMatcher(only.profile, only.vectors)(at(0), 'a')).toEqual({ taste: 0, exemplars: [] });
  });

  it('is 0 everywhere for a viewer with no exemplar', () => {
    const found = viewerTaste(viewerOf([]).profile, vectors, ['near', 'far']);
    expect([...found.values()].map(({ taste }) => taste)).toEqual([0, 0]);
  });
});

describe.each([1, 2])('taste properties with %i viewers', (viewerCount) => {
  const today = new Date('2026-06-15T00:00:00Z');
  const people = [
    { id: 1, slug: 'alex', name: 'Alex' },
    { id: 2, slug: 'sam', name: 'Sam' },
  ];

  /** Twelve liked and eight disliked films of each viewer, the same for Alex however many viewers there are. */
  function history(count: number) {
    const vectors = new Map<string, number[]>();
    const viewers = people.slice(0, count);
    const titles = viewers.flatMap((viewer) => {
      const numbers = random(viewer.id * 100);
      return Array.from({ length: 20 }, (_, i) => {
        const titleId = `${viewer.slug}-${i}`;
        const vector = Array.from({ length: 6 }, () => numbers.next().value - 0.3);
        vectors.set(titleId, vector);
        const liked = i < 12;
        return {
          titleId,
          item: {
            titleId,
            stremioType: 'movie' as const,
            removed: false,
            ctime: new Date('2025-01-01'),
            mtime: new Date('2026-01-01'),
            lastWatched: new Date('2026-01-01'),
            timeWatched: liked ? 1000 : 200,
            timeOffset: liked ? 0 : 200,
            duration: 1000,
            overallTimeWatched: 0,
            timesWatched: liked ? 1 : 0,
            flaggedWatched: liked ? 1 : 0,
            videoId: null,
            watched: null,
          },
          snapshots: [],
          episodes: [],
          audience: { viewerIds: [viewer.id], source: 'manual' as const },
          seen: [],
          vector,
        };
      });
    });
    const inputs: ProfileInputs = { viewers, titles };
    return { vectors, profiles: viewers.map((viewer) => buildProfile(viewer, inputs, today)) };
  }

  const numbers = random(7);
  const candidates = new Map(
    Array.from({ length: 200 }, (_, i) => [`c${i}`, Array.from({ length: 6 }, () => numbers.next().value - 0.3)]),
  );
  const { vectors, profiles } = history(viewerCount);
  const raw = (profile: Profile) => {
    const match = tasteMatcher(profile, vectors);
    return new Map([...candidates].map(([titleId, vector]) => [titleId, match(vector).taste]));
  };

  it('has a history that disliked titles can lower', () => {
    for (const profile of profiles) {
      expect(profile.exemplars).toHaveLength(12);
      expect(profile.antiExemplars).toHaveLength(8);
      const like = raw({ ...profile, antiExemplars: [] });
      expect([...raw(profile)].some(([titleId, taste]) => taste < like.get(titleId)!)).toBe(true);
    }
  });

  it('never gives a taste above like, which is the taste of a profile with no anti-exemplar', () => {
    for (const profile of profiles) {
      const like = tasteMatcher({ ...profile, antiExemplars: [] }, vectors);
      const match = tasteMatcher(profile, vectors);
      for (const vector of candidates.values()) {
        const found = match(vector);
        const behind = found.exemplars.reduce((sum, exemplar) => sum + exemplar.share, 0);
        expect(found.taste).toBeLessThanOrEqual(behind + 1e-9);
        expect(behind).toBeCloseTo(like(vector).taste, 10);
      }
    }
  });

  it('never raises taste with a first anti-exemplar', () => {
    for (const profile of profiles) {
      const before = raw({ ...profile, antiExemplars: [] });
      for (const anti of profile.antiExemplars) {
        for (const [titleId, taste] of raw({ ...profile, antiExemplars: [anti] })) {
          expect(taste).toBeLessThanOrEqual(before.get(titleId)! + 1e-9);
        }
      }
    }
  });

  it('rescales into [0, 1], never lowering a higher raw taste, the same way every time', () => {
    for (const profile of profiles) {
      const values = raw(profile);
      const scaled = rescaleTaste(values);
      const ordered = [...values].sort((a, b) => a[1] - b[1]).map(([titleId]) => scaled.get(titleId)!);
      expect(ordered).toEqual([...ordered].sort((a, b) => a - b));
      expect([ordered[0], ordered.at(-1)]).toEqual([0, 1]);
      expect(rescaleTaste(raw(profile))).toEqual(scaled);
    }
  });

  it('gives Alex the values they have when they are the only viewer', () => {
    const alone = history(1);
    const match = tasteMatcher(alone.profiles[0]!, alone.vectors);
    const expected = new Map([...candidates].map(([titleId, vector]) => [titleId, match(vector).taste]));
    expect(rescaleTaste(raw(profiles[0]!))).toEqual(rescaleTaste(expected));
  });
});

describe('score', () => {
  const titleId = 'tt0000001';
  const candidate = {
    imdbId: titleId,
    type: 'series' as const,
    releaseDate: daysAgo(10),
    homeReleaseDate: null,
    // Very many votes, so the weighted rating is the rating itself
    rating: { averageRating: 8, voteCount: 1e12 },
  };
  const viewer = { taste: new Map([[titleId, { taste: 0.8, exemplars: [] }]]), people: new Map() };
  const context = { library: new Map([[titleId, 'watchlist' as const]]), poolMeans: { series: 7 } };

  it('is the weighted sum of the components, and the breakdown accounts for all of it', () => {
    const { total, breakdown } = score(viewer, candidate, context, today, { curator: 1, decay: 0.1 });
    // 0.55 × 0.8 + 0.20 × 0.75 + 0.10 × 1 + 0.10 × 1 + 0.05 × 1 − 0.1
    expect(total).toBeCloseTo(0.74, 9);
    expect(breakdown.taste).toBeCloseTo(0.44, 10);
    expect(breakdown.quality).toBeCloseTo(0.15, 9);
    expect(breakdown).toMatchObject({ freshness: 0.1, intent: 0.1, curator: 0.05, decay: -0.1 });
    expect(Object.values(breakdown).reduce((sum, value) => sum + value, 0)).toBeCloseTo(total, 10);
  });

  it('gives the same total with and without a learned part while `w_learned` is 0', () => {
    const without = score(viewer, candidate, context, today);
    const withPart = score({ ...viewer, learned: new Map([[titleId, 1]]) }, candidate, context, today);
    expect(withPart.total).toBe(without.total);
    expect(withPart.breakdown.learned).toBe(0);
  });

  it('adds the learned part times `w_learned`', () => {
    Object.assign(params, { w_learned: 0.2 });
    try {
      const { breakdown } = score({ ...viewer, learned: new Map([[titleId, 0.5]]) }, candidate, context, today);
      expect(breakdown.learned).toBeCloseTo(0.1, 10);
    } finally {
      Object.assign(params, { w_learned: 0 });
    }
  });

  it('takes no curator pick and no decay unless given, and no taste for a title without one', () => {
    const { breakdown } = score({ taste: new Map(), people: new Map() }, candidate, context, today);
    expect(breakdown).toMatchObject({ taste: 0, curator: 0, decay: 0 });
  });
});

describe('scoreUs', () => {
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

  it.each([2, 3, 4])('stays within the bonus of the lowest of %i viewers, in any order', (count) => {
    const numbers = random(count);
    for (let i = 0; i < 10_000; i++) {
      // Down to the lowest score a viewer can have, with full decay
      const totals = Array.from({ length: count }, () => numbers.next().value * 1.25 - 0.25);
      const us = scoreUs(totals);
      expect(us).toBeLessThanOrEqual(Math.min(...totals) + params.shared_bonus * mean(totals) + 1e-12);
      expect(scoreUs(totals.toReversed())).toBe(us);
      expect(scoreUs([...totals.slice(1), totals[0]!])).toBe(us);
    }
  });

  it('ranks a title both like above one that one of them dislikes', () => {
    expect(scoreUs([0.9, 0.1])).toBeLessThan(scoreUs([0.5, 0.5]));
    expect(scoreUs([0.9, 0.9, 0.1])).toBeLessThan(scoreUs([0.5, 0.5, 0.5]));
  });
});

describe('what a viewer says of people and concepts', () => {
  const [titleId, personId] = ['tt0000001', 1];
  const candidate = { imdbId: titleId, type: 'movie' as const, releaseDate: '2015-01-01', homeReleaseDate: null };
  const context = { library: new Map(), poolMeans: { movie: 6.3 } };
  const today = new Date('2026-06-15T00:00:00Z');
  const credits = [{ titleId, personId, role: 'director' as const, billingOrder: null }];
  const byConcept = new Map([['heist', new Set([titleId])]]);
  const profile = { exemplars: [], antiExemplars: [] };
  const taste = new Map([[titleId, { taste: 0.5, exemplars: [] }]]);
  const said = (kind: 'person' | 'concept', answer?: 'love' | 'less') => ({
    taste,
    people: viewerPeople(
      peopleAffinity(
        profile,
        credits,
        kind === 'person' && answer === 'love' ? [{ personId }] : [],
        kind === 'person' && answer === 'less' ? [{ personId }] : [],
      ),
      credits,
    ),
    concepts: viewerConcepts(kind === 'concept' && answer ? [{ concept: 'heist', answer }] : [], byConcept),
  });
  const total = (viewer: ReturnType<typeof said>) => score(viewer, candidate, context, today).total;

  it.each(['person', 'concept'] as const)('orders otherwise equal titles as love, no answer, less, for a %s', (kind) => {
    const [love, none, less] = [said(kind, 'love'), said(kind), said(kind, 'less')].map(total);

    expect(love).toBeGreaterThan(none!);
    expect(none).toBeGreaterThan(less!);
  });

  it('keeps each component in its range for any answers', () => {
    const numbers = random(7);
    const next = () => numbers.next().value;
    const slugs = ['heist', 'horror', 'western', 'comedy'];
    for (let round = 0; round < 500; round++) {
      const answers = slugs.flatMap((concept) =>
        next() < 0.5 ? [{ concept, answer: next() < 0.5 ? ('love' as const) : ('less' as const) }] : [],
      );
      const cast = Array.from({ length: 1 + Math.floor(next() * 8) }, (_, place) => ({
        titleId,
        personId: place,
        role: 'cast' as const,
        billingOrder: place,
      }));
      const loved = cast.filter(() => next() < 0.4);
      const less = cast.filter((one) => !loved.includes(one) && next() < 0.6);
      const viewer = {
        taste,
        people: viewerPeople(peopleAffinity(profile, cast, loved, less), cast),
        concepts: viewerConcepts(answers, new Map(slugs.map((slug) => [slug, new Set([titleId])]))),
      };
      const { breakdown } = score(viewer, candidate, context, today);

      for (const [part, weight] of [['people', params.w_people], ['concept', params.w_concept]] as const) {
        expect(Math.abs(breakdown[part])).toBeLessThanOrEqual(weight);
      }
    }
  });

  it('changes nothing for a viewer who has said nothing', () => {
    expect(total({ taste, people: new Map(), concepts: new Map() })).toBe(total(said('concept')));
  });
});
