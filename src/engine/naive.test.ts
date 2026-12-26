import { describe, expect, it } from 'vitest';
import { isWatched, rankNaive } from './naive.js';

const title = (imdbId: string, name: string, popularity: number | null = 1) => ({ imdbId, name, popularity });
const watched = (titleId: string, day: number) => ({ titleId, lastWatched: new Date(Date.UTC(2026, 0, day)) });
const from = (titleId: string, ...seeds: string[]) => seeds.map((seedTitleId) => ({ seedTitleId, titleId }));

const seeds = [watched('s1', 3), watched('s2', 9), watched('s3', 5)];
const titles = [title('s1', 'First'), title('s2', 'Second'), title('s3', 'Third')];

describe('rankNaive', () => {
  it('ranks a title reached from three watched titles above a more popular one reached from one', () => {
    const ranked = rankNaive({
      watched: seeds,
      library: seeds,
      links: [...from('one', 's1'), ...from('three', 's1', 's2', 's3')],
      titles: [...titles, title('one', 'One', 100), title('three', 'Three', 1)],
    });
    expect(ranked.map((item) => item.titleId)).toEqual(['three', 'one']);
  });

  it('breaks a tie by popularity, an unknown one last', () => {
    const ranked = rankNaive({
      watched: seeds,
      library: seeds,
      links: [...from('a', 's1'), ...from('b', 's1'), ...from('c', 's1')],
      titles: [...titles, title('a', 'A', null), title('b', 'B', 2), title('c', 'C', 7)],
    });
    expect(ranked.map((item) => item.titleId)).toEqual(['c', 'b', 'a']);
  });

  it('leaves out every library title, watched or not', () => {
    const ranked = rankNaive({
      watched: seeds,
      library: [...seeds, { titleId: 'unwatched' }],
      links: [...from('s2', 's1'), ...from('unwatched', 's1'), ...from('new', 's1')],
      titles: [...titles, title('unwatched', 'Unwatched'), title('new', 'New')],
    });
    expect(ranked.map((item) => item.titleId)).toEqual(['new']);
  });

  it('ignores a link from a title that is not watched', () => {
    const ranked = rankNaive({ watched: seeds, library: seeds, links: from('new', 'other'), titles });
    expect(ranked).toEqual([]);
  });

  it('names the seed watched most recently', () => {
    const [item] = rankNaive({
      watched: seeds,
      library: seeds,
      links: from('new', 's1', 's2', 's3'),
      titles: [...titles, title('new', 'New')],
    });
    expect(item?.reason).toBe('Because you watched Second');
  });
});

describe('isWatched', () => {
  const item = (flaggedWatched: number, stremioType: string, videoId: string | null, timesWatched = 0) => ({
    flaggedWatched,
    stremioType,
    videoId,
    timesWatched,
    timeOffset: 0,
    timeWatched: 0,
    overallTimeWatched: 0,
    watched: null,
  });

  it.each([
    ['a flagged film', item(1, 'movie', 'tt1'), true],
    ['an unflagged film', item(0, 'movie', 'tt1'), false],
    ['a series at S1E3', item(0, 'series', 'tt1:1:3'), false],
    ['a series at S1E4', item(0, 'series', 'tt1:1:4'), true],
    ['a series at S2E1', item(0, 'series', 'tt1:2:1'), true],
    ['a series on a special', item(0, 'series', 'tt1:0:9'), false],
    ['a flagged series at S1E1', item(1, 'series', 'tt1:1:1'), true],
    ['a series never played', item(0, 'series', null), false],
    ['a film marked by hand', item(0, 'movie', null, 1), true],
    ['a series marked by hand', item(0, 'series', null, 1), true],
  ])('%s', (_, input, expected) => {
    expect(isWatched(input)).toBe(expected);
  });
});
