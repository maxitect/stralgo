import { describe, expect, it } from 'vitest';
import { buildProfile, type ProfileInputs } from '../engine/profile.js';
import { splitHistory } from './split.js';
import { answer, audience, day, entry, film, filmId, inputs, mark } from './test-history.js';

const alex = { id: 1 };
const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => filmId(from + index));
const add = (to: ProfileInputs, ...titles: ProfileInputs['titles']) => ({ ...to, titles: [...to.titles, ...titles] });
const change = (of: ProfileInputs, titleId: string, extra: Partial<ProfileInputs['titles'][number]>) => ({
  ...of,
  titles: of.titles.map((title) => (title.titleId === titleId ? { ...title, ...extra } : title)),
});

const split = (history: ProfileInputs) => {
  const result = splitHistory(history, alex).split;
  if (!result) throw new Error('No split');
  return { ...result, visibleIds: result.visible.titles.map((title) => title.titleId).sort() };
};
const touched = (history: ProfileInputs) =>
  history.titles.flatMap(({ item, snapshots }) => [...(item ? [item] : []), ...snapshots]);

describe('splitHistory', () => {
  it('hides the 15 latest finished titles and shows only what was touched before the first of them', () => {
    // Later than every finished title, and none of them finished
    const unfinished = { flaggedWatched: 0, timesWatched: 0 };
    const history = add(
      inputs(20),
      entry(film('list', 25, { ...unfinished, timeWatched: 0, overallTimeWatched: 0 }), { audience: audience(1) }),
      entry(film('half', 26, { ...unfinished, timeOffset: 30 }), { audience: audience(1) }),
      entry(film('never', 27, { lastWatched: null }), { audience: audience(1) }),
    );

    const { hidden, cutoff, visible, visibleIds } = split(history);

    expect([...hidden].sort()).toEqual(ids(6, 20));
    expect(cutoff).toEqual(day(6));
    expect(visibleIds).toEqual(ids(1, 5));
    expect(touched(visible).every((item) => item.lastWatched! < cutoff)).toBe(true);
  });

  it('never hides a title marked as watched by hand, whose day is not that of a watch', () => {
    const marked = { flaggedWatched: 0, timesWatched: 1, timeOffset: 0, timeWatched: 0, overallTimeWatched: 0 };
    const history = add(inputs(20), entry(film('marked', 25, marked), { audience: audience(1) }));

    const { hidden, visibleIds } = split(history);

    expect([...hidden].sort()).toEqual(ids(6, 20));
    expect(visibleIds).not.toContain('marked');
  });

  it('never hides a title labelled for another viewer alone', () => {
    const history = add(
      inputs(20, 2, [1]),
      entry(film('sam', 25), { audience: audience(2) }),
      entry(film('old-sam', 3), { audience: audience(2) }),
    );

    const { hidden, visibleIds } = split(history);

    expect([...hidden].sort()).toEqual(ids(6, 20));
    expect(visibleIds).toContain('old-sam');
    expect(visibleIds).not.toContain('sam');
  });

  it('never hides a title the viewer marked as seen before, and keeps it in the profile', () => {
    let history = change(inputs(20), 'f20', { seen: [mark(1)] });
    history = change(history, 'f02', { seen: [mark(1)] });
    history = change(history, 'f19', { seen: [mark(2)] });
    history = add(history, { titleId: 'elsewhere', snapshots: [], episodes: [], seen: [mark(1)] });

    const { hidden, cutoff, visible, visibleIds } = split(history);

    expect([...hidden].sort()).toEqual(ids(5, 19));
    expect(visibleIds).toEqual(['elsewhere', ...ids(1, 4), 'f20']);
    // Watched after the cutoff, so only the mark stays
    const f20 = visible.titles.find((title) => title.titleId === 'f20');
    expect(f20).toMatchObject({ item: undefined, snapshots: [], episodes: [] });
    const profile = buildProfile(alex, visible, cutoff);
    expect(profile.exemplars.map((exemplar) => exemplar.titleId).sort()).toEqual(visibleIds);
  });

  it('never hides a title the viewer turned down, and keeps it as an anti-exemplar', () => {
    let history = change(inputs(20), 'f20', { opinions: [answer(1, 'disliked')] });
    history = change(history, 'f19', { opinions: [answer(1, 'not_interested')] });
    // Neither the other viewer's answer nor a good one keeps a title from being hidden
    history = change(history, 'f18', { opinions: [answer(2, 'disliked')] });
    history = change(history, 'f17', { opinions: [answer(1, 'favourite')] });

    const { hidden, cutoff, visible, visibleIds } = split(history);

    expect([...hidden].sort()).toEqual(ids(4, 18));
    expect(visibleIds).toEqual([...ids(1, 3), 'f19', 'f20']);
    // Watched after the cutoff, so only the answer stays
    expect(visible.titles.find((title) => title.titleId === 'f20')).toMatchObject({ item: undefined, snapshots: [] });
    expect(buildProfile(alex, visible, cutoff).antiExemplars.map(({ titleId }) => titleId)).toEqual(['f20', 'f19']);
  });

  it('leaves no snapshot from the cutoff on, and no trace of a hidden title', () => {
    const history = change(inputs(20), 'f01', { snapshots: [film('f01', 1), film('f01', 22)] });

    const { hidden, cutoff, visible, visibleIds } = split(history);

    expect(touched(visible).every((item) => item.lastWatched! < cutoff)).toBe(true);
    expect(visibleIds.filter((titleId) => hidden.includes(titleId))).toEqual([]);
  });

  it('gives a visible series the same engagement whatever airs after the cutoff', () => {
    const episode = (episodeNumber: number, airDay: number) => ({
      titleId: 'show',
      seasonNumber: 1,
      episodeNumber,
      airDate: day(airDay).toISOString().slice(0, 10),
    });
    const show = film('show', 2, {
      stremioType: 'series',
      flaggedWatched: 0,
      videoId: 'show:1:2',
      duration: 0,
      // Episodes 1 and 2 of the two that had aired
      watched: 'show:1:2:2:eJxjBgAABAAE',
    });
    const history = (episodes: ReturnType<typeof episode>[]) =>
      add(inputs(20), entry(show, { episodes, audience: audience(1) }));
    const profileOf = (of: ProfileInputs) => {
      const { visible, cutoff } = split(of);
      return buildProfile(alex, visible, cutoff).exemplars.find((exemplar) => exemplar.titleId === 'show');
    };

    const aired = [episode(1, 1), episode(2, 2)];
    expect(profileOf(history(aired))).toMatchObject({ kind: 'completed' });
    expect(profileOf(history([...aired, episode(3, 28)]))).toEqual(
      profileOf(history([...aired, episode(3, 29), episode(4, 30)])),
    );
  });

  it('counts a series caught up when it was watched, whatever has aired since', () => {
    const show = film('show', 20, {
      stremioType: 'series',
      flaggedWatched: 0,
      videoId: 'show:1:2',
      duration: 0,
      watched: 'show:1:2:2:eJxjBgAABAAE',
    });
    const episodes = [1, 2, 28, 29].map((airDay, index) => ({
      titleId: 'show',
      seasonNumber: 1,
      episodeNumber: index + 1,
      airDate: day(airDay).toISOString().slice(0, 10),
    }));

    expect(split(add(inputs(14, 2, [1]), entry(show, { episodes, audience: audience(1) }))).hidden[0]).toBe('show');
  });

  it('draws from the whole library with one viewer and no labels', () => {
    expect([...split(inputs(20, 1)).hidden].sort()).toEqual(ids(6, 20));
  });

  it('hides nothing when too few titles qualify, and says how many did', () => {
    expect(splitHistory(inputs(14), alex)).toEqual({ finished: 14 });
  });
});
