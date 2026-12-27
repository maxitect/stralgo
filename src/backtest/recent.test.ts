import { describe, expect, it } from 'vitest';
import { params } from '../engine/params.js';
import { buildProfile, type ProfileInputs } from '../engine/profile.js';
import { viewerTaste } from '../engine/score.js';
import type { Hidden, TasteBuilder } from './full.js';
import { candidates, kernelScale, mechanism, placesOfRecent, RECENT_COUNT, recentWatches, signTest, watchFigures, withPlaces } from './recent.js';
import { answer, audience, day, entry, film, viewers } from './test-history.js';

const alex = viewers[0]!;
const today = day(200);

/** A unit vector at an angle, so that closeness is the difference of two angles. */
const at = (degrees: number) => Float32Array.of(Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180));

type Title = ProfileInputs['titles'][number];
const rated = (titleId: string, opinion: 'liked' | 'disliked'): Title => ({
  titleId,
  snapshots: [],
  episodes: [],
  seen: [],
  opinions: [answer(alex.id, opinion)],
});

/** 25 films watched around 60 degrees, 40 rated likes around 0, and 5 dislikes around 120. */
function given(viewerCount = 1, turned = false): Parameters<TasteBuilder>[0] {
  const watched = Array.from({ length: 25 }, (_, i) => entry(film(`w${i}`, i + 1), viewerCount > 1 ? { audience: audience(alex.id) } : {}));
  const likes = Array.from({ length: 40 }, (_, i) => rated(`l${i}`, 'liked'));
  const dislikes = Array.from({ length: 5 }, (_, i) => rated(`d${i}`, 'disliked'));
  const titles = [...watched, ...likes, ...dislikes];
  const visible = { viewers: viewers.slice(0, viewerCount), titles: turned ? titles.toReversed() : titles };
  const angle = (titleId: string) => {
    const number = Number(titleId.slice(1));
    return { w: 60 + number / 5, l: number / 5, d: 120 + number, c: number }[titleId[0]!]!;
  };
  const ids = [...titles.map((title) => title.titleId), ...pool];
  return {
    visible,
    viewer: alex,
    today,
    profile: buildProfile(alex, visible, today),
    vectors: new Map(ids.map((titleId) => [titleId, at(angle(titleId))])),
  };
}

const pool = Array.from({ length: 141 }, (_, i) => `c${i}`);
const named = (name: string) => candidates.find((one) => one.name === name)!.taste!;
const values = (taste: ReturnType<TasteBuilder>) => [...taste].map(([titleId, one]) => [titleId, one.taste] as const);

describe('recent watches', () => {
  it.each([1, 2])('are the latest plays of the viewer, with %i viewers', (viewerCount) => {
    const found = recentWatches(given(viewerCount));
    expect(found.size).toBe(RECENT_COUNT);
    expect(found.has('w24')).toBe(true);
    expect(found.has('w4')).toBe(false);
  });

  it('are dated by the play when the title was rated later, and leave out what was not liked', () => {
    const base = given();
    const titles = base.visible.titles.map((title) =>
      title.titleId === 'w0' ? { ...title, opinions: [answer(alex.id, 'liked')] } : title.titleId === 'w24' ? { ...title, opinions: [answer(alex.id, 'disliked')] } : title,
    );
    const visible = { ...base.visible, titles };
    const found = recentWatches({ ...base, visible, profile: buildProfile(alex, visible, today) });
    expect(found.has('w0')).toBe(false);
    expect(found.has('w24')).toBe(false);
    expect(found.has('w4')).toBe(true);
  });

  it('leave out what only another viewer watched, though this one rated it', () => {
    const base = given(2);
    const titles = base.visible.titles.map((title) =>
      title.titleId === 'w24' ? { ...title, audience: audience(2), opinions: [answer(alex.id, 'liked')] } : title,
    );
    const visible = { ...base.visible, titles };
    expect(recentWatches({ ...base, visible, profile: buildProfile(alex, visible, today) }).has('w24')).toBe(false);
  });
});

describe('the candidates', () => {
  it('start from the taste of the engine', () => {
    const input = given();
    const engine = viewerTaste(input.profile, input.vectors, pool);
    const same = withPlaces(() => (near) => near.slice(0, params.like_neighbours))(input, pool);
    expect([...same.keys()]).toEqual([...engine.keys()]);
    for (const [titleId, one] of same) expect(one.taste).toBeCloseTo(engine.get(titleId)!.taste, 10);
  });

  it('keep 3 of the 10 places for recent watches', () => {
    const near = named('places')(given(), ['c0']).get('c0')!.exemplars;
    expect(near).toHaveLength(params.like_neighbours);
    expect(near.filter((one) => one.titleId.startsWith('w'))).toHaveLength(3);
  });

  it('add the bonus to the 5% closest to a recent watch and to nothing else', () => {
    const input = given();
    const engine = new Map(values(viewerTaste(input.profile, input.vectors, pool)));
    const moved = values(named('bonus')(input, pool)).filter(([titleId, taste]) => taste - engine.get(titleId)! > 1e-9);
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.length).toBeLessThanOrEqual(pool.length * 0.05 + 1);
    for (const [titleId, taste] of moved) {
      expect(Math.abs(Number(titleId.slice(1)) - 62)).toBeLessThan(8);
      expect((taste - engine.get(titleId)!) * params.w_taste).toBeLessThanOrEqual(0.1 + 1e-9);
    }
  });

  it('place a disliked neighbourhood last and a far one in between, by the kernel', () => {
    const taste = named('kernel')(given(), pool);
    expect(taste.get('c2')!.taste).toBeGreaterThan(taste.get('c95')!.taste);
    expect(taste.get('c95')!.taste).toBeGreaterThan(taste.get('c122')!.taste);
  });

  it('do not depend on the order of the history', () => {
    for (const { taste } of candidates) {
      const [one, other] = [given(), given(1, true)].map((input) => new Map(values(taste!(input, pool))));
      for (const [titleId, value] of one!) expect(other!.get(titleId)).toBeCloseTo(value, 8);
    }
  });

  it('work without a dislike, a recent watch or any exemplar', () => {
    const input = given();
    const none = { ...input, profile: { ...input.profile, antiExemplars: [] } };
    const unplayed = { ...input, visible: { ...input.visible, titles: input.visible.titles.map((title) => ({ ...title, item: undefined })) } };
    const empty = { ...input, profile: { ...input.profile, exemplars: [], antiExemplars: [] } };
    for (const { taste } of candidates) {
      for (const one of [none, unplayed, empty]) {
        for (const [, value] of values(taste!(one, pool))) expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it('scale the kernel by the spread of the profile', () => {
    const vectors = [0, 10, 20, 40].map((degrees) => ({ vector: at(degrees) }));
    const { near, width } = kernelScale(vectors);
    expect(near).toBeCloseTo(Math.cos((10 * Math.PI) / 180), 5);
    expect(width).toBeGreaterThan(0);
    expect(kernelScale([]).width).toBe(1);
  });
});

it('picks from as many exemplars at random as the library holds', () => {
  const taste = mechanism.random[0]!.taste!(given(), pool);
  const used = new Set([...taste.values()].flatMap((one) => one.exemplars.map(({ titleId }) => titleId)));
  expect(used.size).toBeLessThanOrEqual(25);
  expect([...used].some((titleId) => titleId.startsWith('l'))).toBe(true);
  const library = mechanism.libraryPick.taste(given(), pool);
  expect([...library.values()].every((one) => one.exemplars.every(({ titleId }) => titleId.startsWith('w')))).toBe(true);
});

it('counts the recent watches among the nearest exemplars', () => {
  const [near, far] = placesOfRecent(given(), ['c62', 'c0'], pool);
  expect(near!.places).toBe(10);
  expect(far!.places).toBe(0);
  expect(near!.closeness).toBeGreaterThan(0.9);
});

describe('the figures of the next watches', () => {
  const hidden = (titleId: string, rank?: number): Hidden => ({ titleId, type: 'movie', rank, poolSize: 1000 });

  it('test a split by its sign, both ways', () => {
    expect(signTest(6, 0)).toBeCloseTo(0.03125);
    expect(signTest(8, 1)).toBeCloseTo(0.0390625);
    expect(signTest(1, 9)).toBeCloseTo(0.021484375);
    expect(signTest(0, 0)).toBe(1);
  });

  it('count a title hidden for two viewers once', () => {
    const base = [hidden('a', 200), hidden('b', 50), hidden('a', 300), hidden('c')];
    const other = [hidden('a', 20), hidden('b', 150), hidden('a', 30), hidden('c')];
    expect(watchFigures(base, other)).toMatchObject({ hidden: 4, titles: 3, hits: [1, 2], gained: 1, lost: 1, p: 1 });
  });

  it('read a better place as a lower log rank', () => {
    const { logRank } = watchFigures([hidden('a', 400), hidden('b', 800)], [hidden('a', 200), hidden('b', 400)]);
    expect(logRank.difference!.value).toBeCloseTo(-1);
  });
});
