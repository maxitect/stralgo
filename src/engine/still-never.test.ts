import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { checkCandidates, checkFor, doubtedNevers, type Never, type StillInputs } from './still-never.js';

const DAY_MS = 86_400_000;
const day = (count: number) => new Date(Date.UTC(2026, 0, 1) + count * DAY_MS);
const ids = (from: string, count: number) => Array.from({ length: count }, (_, i) => `${from}${i}`);
const never = (key: string, titleIds: string[], since = 0): Never => ({ key, since: day(since), titleIds: new Set(titleIds) });
type Answer = StillInputs['answers'][number];
const say = (titleIds: string[], opinion: Answer['opinion'], on = 1): Answer[] =>
  titleIds.map((titleId) => ({ titleId, opinion, updatedAt: day(on) }));
const nothing = { answers: [], checks: [], kept: [] };

describe('the check of a never', () => {
  /** Rate opened every day, and what is asked behind a never refused at once in one of the ways there are. */
  function live(nevers: Never[], days: number, refuse: 'not_interested' | 'disliked' | 'still', candidates = nevers.flatMap(({ titleIds }) => [...titleIds])) {
    const inputs = { nevers, answers: [] as Answer[], checks: [] as StillInputs['checks'][number][], kept: [] };
    // `wait`: the days until that never could be asked about again, if no other had a turn
    const asked: { key: string; on: number; wait: number }[] = [];
    for (let on = 0; on < days; on++) {
      const found = checkFor(inputs, candidates, day(on));
      if (!found) continue;
      inputs.checks.push({ ...found, checkedAt: day(on), stillAt: refuse === 'still' ? day(on) : null });
      if (refuse !== 'still') inputs.answers.push(...say([found.titleId], refuse, on));
      const alone = { ...inputs, nevers: nevers.filter(({ key }) => key === found.key) };
      let wait = 1;
      while (!checkFor(alone, candidates, day(on + wait))) wait++;
      asked.push({ key: found.key, on, wait });
    }
    return asked;
  }
  const gaps = (days: number[]) => days.slice(1).map((on, i) => on - days[i]!);

  it.each(['not_interested', 'disliked', 'still'] as const)('is rare over a year of five nevers, each refused with %s', (refuse) => {
    const keys = ['bollywood', 'horror', 'star-wars', 'studio-3', 'p7'];
    const nevers = keys.map((key) => never(key, ids(`${key}-`, 40)));
    const asked = live(nevers, 365, refuse);
    expect(asked[0]!.on).toBe(params.never_check_days);
    expect(asked.length).toBeLessThanOrEqual(12);
    expect(Math.min(...gaps(asked.map(({ on }) => on)))).toBeGreaterThanOrEqual(30);
    // Every refusal of the year makes the wait of its never twice as long. The gaps cannot show it for all five: that
    // takes three checks of each, and a year has room for twelve
    for (const key of keys) {
      const own = asked.filter((one) => one.key === key);
      expect(own.length).toBeGreaterThanOrEqual(2);
      expect(own.map(({ wait }) => wait)).toEqual([60, 120, 240].slice(0, own.length));
      expect(gaps(own.map(({ on }) => on)).every((gap) => gap === 150)).toBe(true);
    }
    // They do where the others have no title to ask about
    const one = live(nevers, 365, refuse, [...nevers[0]!.titleIds]);
    expect(one.map(({ on }) => on)).toEqual([30, 90, 210]);

    const longer = live(nevers, 6 * 365, refuse);
    for (const key of keys) {
      const own = gaps(longer.flatMap((one) => (one.key === key ? [one.on] : [])));
      // Each took its turn, and waited at least twice as long after each refusal
      expect(own.length).toBeGreaterThan(2);
      own.forEach((gap, i) => expect(gap).toBeGreaterThanOrEqual(Math.min(30 * 2 ** (i + 1), params.never_check_max_days)));
      expect(own).toEqual(own.toSorted((a, b) => a - b));
    }
    const inYear = (year: number) => longer.filter(({ on }) => Math.floor(on / 365) === year).length;
    expect(inYear(1)).toBeLessThan(inYear(0));
    expect(inYear(2)).toBeLessThan(inYear(1));
  });

  it('waits twice as long after each refusal of the one never there is, and never more than a year', () => {
    const asked = live([never('horror', ids('h', 40))], 2000, 'not_interested').map(({ on }) => on);
    expect(asked).toEqual([30, 90, 210, 450, 815, 1180, 1545, 1910]);
  });

  it('asks as often as before after a good answer', () => {
    const horror = never('horror', ids('h', 9));
    const checks = [{ key: 'horror', titleId: 'h0', checkedAt: day(30), stillAt: null }];
    for (const opinion of ['interested', 'liked', 'skip'] as const) {
      const inputs = { ...nothing, nevers: [horror], checks, answers: say(['h0'], opinion, 30) };
      expect(checkFor(inputs, ids('h', 9), day(59))).toBeUndefined();
      expect(checkFor(inputs, ids('h', 9), day(60))).toEqual({ key: 'horror', titleId: 'h1' });
    }
  });

  it('stands until it is answered, and goes with its never', () => {
    const horror = never('horror', ids('h', 9));
    const checks = [{ key: 'horror', titleId: 'h0', checkedAt: day(30), stillAt: null }];
    const inputs = { ...nothing, nevers: [horror], checks };
    expect(checkFor(inputs, [], day(31))).toEqual({ key: 'horror', titleId: 'h0' });
    expect(checkFor({ ...inputs, nevers: [] }, ['h1'], day(31))).toBeUndefined();
    // Another never has come to hold it
    expect(checkFor({ ...inputs, nevers: [horror, never('p7', ['h0'])] }, ['h1'], day(31))).toBeUndefined();
  });

  it('stands no more once another was asked, or it is in the library', () => {
    const horror = never('horror', ids('h', 9));
    const checks = [30, 60].map((on, i) => ({ key: 'horror', titleId: `h${i}`, checkedAt: day(on), stillAt: null }));
    // The answer to the first was removed after the second was given
    const inputs = { ...nothing, nevers: [horror], checks, answers: say(['h1'], 'interested', 60) };
    expect(checkFor(inputs, ids('h', 9), day(70))).toBeUndefined();
    expect(checkFor(inputs, ids('h', 9), day(90))?.titleId).toBe('h2');
    const open = { ...inputs, answers: [] };
    expect(checkFor(open, ids('h', 9), day(70))?.titleId).toBe('h1');
    expect(checkFor(open, ids('h', 9), day(70), new Set(['h1']))).toBeUndefined();
    expect(checkFor(open, ids('h', 9), day(90), new Set(['h1', 'h2']))?.titleId).toBe('h3');
  });

  it('asks nothing behind two nevers, of a title that was answered or checked, or with no title', () => {
    const nevers = [never('horror', ['h0', 'h1']), never('p7', ['h1'])];
    expect(checkFor({ ...nothing, nevers }, ['h1'], day(40))).toBeUndefined();
    expect(checkFor({ ...nothing, nevers }, ['h0', 'h1'], day(40))).toEqual({ key: 'horror', titleId: 'h0' });
    expect(checkFor({ ...nothing, nevers, answers: say(['h0'], 'skip') }, ['h0'], day(40))).toBeUndefined();
    const checks = [{ key: 'horror', titleId: 'h0', checkedAt: day(1), stillAt: day(1) }];
    expect(checkFor({ ...nothing, nevers, checks }, ['h0'], day(400))).toBeUndefined();
    expect(checkFor({ ...nothing, nevers }, [], day(40))).toBeUndefined();
  });

  it('starts over with a never given anew, 30 days after any other check', () => {
    const checks = ids('h', 3).map((titleId, i) => ({ key: 'horror', titleId, checkedAt: day(i * 100), stillAt: day(i * 100) }));
    const asked = (since: number, on: number) => checkFor({ ...nothing, nevers: [never('horror', ids('h', 9), since)], checks }, ids('h', 9), day(on));
    expect(asked(-1, 300)).toBeUndefined();
    expect(asked(210, 239)).toBeUndefined();
    expect(asked(210, 240)?.titleId).toBe('h3');
  });

  it('waits longer too after "Still never" to an offer', () => {
    const inputs = { ...nothing, nevers: [never('horror', ['h0'])], kept: [{ key: 'horror', keptAt: day(40) }] };
    expect(checkFor(inputs, ['h0'], day(99))).toBeUndefined();
    expect(checkFor(inputs, ['h0'], day(100))?.titleId).toBe('h0');
  });
});

describe('the title a never is checked by', () => {
  // Raw taste 0 to 0.99 over a hundred titles, so 0.94 is the 95th of them
  const taste = new Map(ids('r', 100).map((titleId, i) => [titleId, { taste: i / 99, raw: i / 100, exemplars: [] }]));
  const film = (imdbId: string, averageRating = 8) => ({ imdbId, type: 'movie' as const, rating: { averageRating, voteCount: 1_000_000 } });
  const find = (given: Partial<Parameters<typeof checkCandidates>[0]>, raw: Record<string, number> = { h0: 0.95 }) =>
    checkCandidates({
      nevers: [{ key: 'horror', titleIds: new Set(['h0', 'h1', 'h2']) }],
      pool: [film('h0')],
      taste,
      match: (titleId) => raw[titleId],
      poolMeans: { movie: 7 },
      taken: new Set(),
      ...given,
    });

  it('is as much to their taste as a surprise has to be, and as well rated', () => {
    expect(find({})).toEqual(['h0']);
    expect(find({}, { h0: 0.94 })).toEqual([]);
    expect(find({}, { h0: 0.9401 })).toEqual(['h0']);
    expect(find({ pool: [film('h0', 6.99)] })).toEqual([]);
    expect(find({ pool: [film('h0', 7.01)] })).toEqual(['h0']);
    expect(find({ pool: [{ imdbId: 'h0', type: 'movie' }] })).toEqual([]);
    expect(find({}, {})).toEqual([]);
    expect(find({ taste: new Map() })).toEqual([]);
  });

  it('is kept out by that never alone, and was not answered or asked about', () => {
    const horror = { key: 'horror', titleIds: new Set(['h0']) };
    expect(find({ nevers: [horror, { key: 'p7', titleIds: new Set(['h0']) }] })).toEqual([]);
    expect(find({ nevers: [] })).toEqual([]);
    expect(find({ taken: new Set(['h0']) })).toEqual([]);
  });

  it('is the best of each never', () => {
    const nevers = [{ key: 'horror', titleIds: new Set(['h0', 'h1']) }, { key: 'p7', titleIds: new Set(['p0']) }];
    const pool = ['h1', 'h0', 'p0'].map((id) => film(id));
    expect(find({ nevers, pool }, { h0: 0.97, h1: 0.99, p0: 0.96 })).toEqual(['h1', 'p0']);
    expect(find({ nevers, pool }, { h0: 0.97, h1: 0.97, p0: 0.5 })).toEqual(['h0']);
  });
});

describe('the offer to think again', () => {
  const horror = never('horror', ids('h', 20));
  const find = (given: Partial<Parameters<typeof doubtedNevers>[0]>, on = 100) =>
    doubtedNevers({ nevers: [horror], ...nothing, franchises: new Map(), ...given }, day(on));

  it('comes with three liked titles, whenever they were liked, and not with two', () => {
    const three = [...say(['h0'], 'liked', -500), ...say(['h1'], 'loved'), ...say(['h2'], 'favourite', 50)];
    expect(find({ answers: [...three, ...say(['h3', 'h4'], 'fine'), ...say(['h5'], 'not_interested')] })).toEqual([
      { key: 'horror', liked: 3, seen: 5, wanted: 0, titleIds: ['h2', 'h1', 'h0'] },
    ]);
    expect(find({ answers: three.slice(1) })).toEqual([]);
    expect(find({ answers: [...three.slice(1), ...say(['h3'], 'fine'), ...say(['x1', 'x2'], 'loved')] })).toEqual([]);
  });

  it('counts a franchise once', () => {
    const franchises = new Map([['h0', 5], ['h1', 5], ['h2', 5]]);
    expect(find({ answers: say(['h0', 'h1', 'h2'], 'liked'), franchises })).toEqual([]);
    expect(find({ answers: say(['h0', 'h1', 'h2', 'h3', 'h4'], 'liked'), franchises })).toHaveLength(1);
  });

  it('does not come in the first 30 days', () => {
    const answers = say(['h0', 'h1', 'h2'], 'liked');
    expect(find({ answers }, 29)).toEqual([]);
    expect(find({ answers }, 30)).toHaveLength(1);
  });

  it.each([
    ['the offer', { kept: [{ key: 'horror', keptAt: day(40) }] }],
    ['a check', { checks: [{ key: 'horror', titleId: 'h9', checkedAt: day(39), stillAt: day(40) }] }],
  ])('does not come again after "Still never" to %s until three more', (_, said) => {
    const before = say(['h0', 'h1', 'h2'], 'liked');
    expect(find({ ...said, answers: before })).toEqual([]);
    expect(find({ ...said, answers: [...before, ...say(['h3', 'h4'], 'liked', 50)] })).toEqual([]);
    expect(find({ ...said, answers: [...before, ...say(['h3', 'h4', 'h5'], 'liked', 50)] })).toMatchObject([{ liked: 6 }]);
    // Another of a franchise that counted before is nothing new
    const franchises = new Map([['h0', 5], ['h5', 5]]);
    expect(find({ ...said, answers: [...before, ...say(['h3', 'h4', 'h5'], 'liked', 50)], franchises })).toEqual([]);
    // Given anew it starts over
    expect(find({ ...said, nevers: [never('horror', ids('h', 20), 41)], answers: before })).toHaveLength(1);
  });

  it('counts "I’d watch it" of a title that was a check, and of no other', () => {
    const answers = [...say(['h0', 'h1'], 'liked'), ...say(['h2'], 'interested', 31)];
    expect(find({ answers })).toEqual([]);
    const checks = [{ key: 'horror', titleId: 'h2', checkedAt: day(31), stillAt: null }];
    expect(find({ answers, checks })).toEqual([{ key: 'horror', liked: 2, seen: 2, wanted: 1, titleIds: ['h2', 'h0', 'h1'] }]);
  });
});
