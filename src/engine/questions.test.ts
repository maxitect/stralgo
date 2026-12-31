import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { neverTitles } from './tastes.js';
import { pickQuestions, questionRegions, type Answered, type PoolTitle, type QuestionInputs } from './questions.js';

const alex = 1;
const sam = 2;
const groups = 6;
const id = (n: number) => `tt99${String(n).padStart(5, '0')}`;

/** Synthetic vectors in `groups` tight groups. Every seventh title is a series. */
const pool: PoolTitle[] = Array.from({ length: 600 }, (_, n) => {
  const vector = Array<number>(groups).fill(0);
  vector[n % groups] = 1;
  vector[(n + 1) % groups] = (n % 97) / 1000;
  return { titleId: id(n), type: n % 7 === 3 ? 'series' : 'movie', vector };
});
/** The same titles far apart, so that the regions hang on where the first centre is. */
const scattered = pool.map((title, n) => ({
  ...title,
  vector: Array.from({ length: 16 }, (_, k) => Math.sin((n + 1) * (k + 1) * 12.9898) * 43758.5453 % 1),
}));
const groupOf = (titleId: string) => Number(titleId.slice(4)) % groups;
const typeOf = (titleId: string) => pool.find((title) => title.titleId === titleId)!.type;

const ask = (changes: Partial<QuestionInputs> = {}) =>
  pickQuestions({ pool, answers: [], viewerId: alex, count: params.question_spread_count, ...changes });
const answers = (viewerId: number, titleIds: string[], opinion: Answered['opinion'] = 'liked'): Answered[] =>
  titleIds.map((titleId) => ({ titleId, viewerId, opinion }));

describe('pickQuestions', () => {
  const series = (titleIds: string[]) => titleIds.filter((titleId) => typeOf(titleId) === 'series').length;
  it('gives the same list for the same input', () => {
    const inputs = { answers: answers(alex, ask().slice(0, 30)), count: 100 };
    expect(ask(inputs)).toEqual(ask(inputs));
  });

  it('opens with the same titles for both viewers, covering every group', () => {
    const block = ask();
    expect(ask({ viewerId: sam })).toEqual(block);
    expect(new Set(block.map(groupOf)).size).toBe(groups);
    expect(block).toHaveLength(params.question_spread_count);
    // What one viewer answers does not change the other's opening
    expect(ask({ viewerId: sam, answers: answers(alex, block, 'disliked') })).toEqual(block);
  });

  it('opens with about half series, the same for a viewer whatever the other has answered', () => {
    const block = ask({ pool: scattered });
    expect(series(block)).toBeGreaterThanOrEqual(18);
    expect(series(block)).toBeLessThanOrEqual(22);
    expect(ask({ pool: scattered, viewerId: sam, answers: answers(alex, block, 'disliked') })).toEqual(block);
  });

  it('takes a series from every region that has one, when they are too few for half', () => {
    // One series in each of 15 regions, the least voted title there
    const films = pool.map((title) => ({ ...title, type: 'movie' as const }));
    const { region } = questionRegions(films);
    const rare = new Set(Array.from({ length: 15 }, (_, r) => region.lastIndexOf(r)));
    const patchy = films.map((title, i) => (rare.has(i) ? { ...title, type: 'series' as const } : title));
    const block = ask({ pool: patchy });
    expect(block.filter((titleId) => rare.has(Number(titleId.slice(4))))).toHaveLength(rare.size);
  });

  it('opens with no more than half series when some regions hold nothing else', () => {
    const { region } = questionRegions(scattered);
    // Ten regions of series alone, ten of films alone, and both in the rest
    const mixed = scattered.map((title, i) => {
      const r = region[i]!;
      const type = r < 20 ? (r % 2 ? 'movie' : 'series') : title.type;
      return { ...title, type: type as PoolTitle['type'] };
    });
    const types = new Map(mixed.map(({ titleId, type }) => [titleId, type]));
    const block = ask({ pool: mixed });
    expect(block.filter((titleId) => types.get(titleId) === 'series').length).toBeLessThanOrEqual(20);
    expect(new Set(block.map((titleId) => region[Number(titleId.slice(4))])).size).toBe(params.question_spread_count);
  });

  it('keeps most of the opening when the most voted title leaves the pool', () => {
    const before = ask({ pool: scattered });
    const after = ask({ pool: scattered.slice(1) });
    expect(after.filter((titleId) => before.includes(titleId)).length).toBeGreaterThanOrEqual(34);
  });

  it('never repeats a title that was answered, skipped or held', () => {
    const first = ask({ count: 50 });
    const next = ask({ count: 200, answers: answers(alex, first.slice(0, 20), 'skip'), held: first.slice(20) });
    expect(next.filter((titleId) => first.includes(titleId))).toEqual([]);
    expect(new Set(next).size).toBe(200);
  });

  it('asks only what is in the pool, which leaves the library out', () => {
    const without = pool.filter((_, n) => n % 2);
    const picked = ask({ pool: without, count: 1000, answers: answers(alex, [id(2)]) });
    expect(picked.sort()).toEqual(without.map((title) => title.titleId).sort());
  });

  it('goes on until the pool is used up', () => {
    let asked: string[] = [];
    for (;;) {
      const next = ask({ answers: answers(alex, asked), count: 24 });
      if (!next.length) break;
      asked = [...asked, ...next];
    }
    expect(asked).toHaveLength(pool.length);
    expect(new Set(asked).size).toBe(pool.length);
  });

  it('counts held titles as it counts answered ones, so that a batch follows on', () => {
    const all = ask({ count: 80 });
    expect(ask({ count: 40, held: all.slice(0, 40) })).toEqual(all.slice(40));
  });

  /** The fewest and the most series of any 20 questions in a row. */
  const windows = (titleIds: string[]) => {
    const counts = titleIds.slice(19).map((_, i) => series(titleIds.slice(i, i + 20)));
    return [Math.min(...counts), Math.max(...counts)];
  };

  it.each(['liked', 'favourite'] as const)('gives films and series half each, after answers that are all %s', (opinion) => {
    let asked: string[] = [];
    while (asked.length < 100) asked = [...asked, ...ask({ answers: answers(alex, asked, opinion), count: 10 })];
    expect(series(asked)).toBeGreaterThanOrEqual(45);
    expect(series(asked)).toBeLessThanOrEqual(55);
    const [fewest, most] = windows(asked);
    expect(fewest).toBeGreaterThanOrEqual(8);
    expect(most).toBeLessThanOrEqual(12);
  });

  it('gives a viewer who answered the old opening their share of series, and the new block', () => {
    // What was asked before series had every second turn: mostly films, much of the block among them
    const before = pool.filter((title, n) => title.type === 'movie' && n < 100).map(({ titleId }) => titleId);
    const given = answers(alex, [...before, ...ask().slice(0, 4)]);
    const next = ask({ answers: given, count: 40 });
    expect(series(next)).toBeGreaterThanOrEqual(18);
    expect(series(next)).toBeLessThanOrEqual(22);
    const seen = new Set([...given.map(({ titleId }) => titleId), ...next]);
    expect(ask().filter((titleId) => !seen.has(titleId))).toEqual([]);
  });

  it('fills the turns with films when series run out, and asks nothing twice', () => {
    const few = pool.filter((title, n) => title.type === 'movie' || n < 40);
    const left = series(few.map(({ titleId }) => titleId));
    let asked: string[] = [];
    for (;;) {
      const next = ask({ pool: few, answers: answers(alex, asked), count: 24 });
      if (!next.length) break;
      asked = [...asked, ...next];
    }
    expect(asked).toHaveLength(few.length);
    expect(new Set(asked).size).toBe(few.length);
    expect(series(asked.slice(0, 30))).toBe(left);
    expect(ask({ pool: few, answers: answers(alex, asked.slice(0, 60)), count: 20 })).toHaveLength(20);
  });

  it('favours a region where the viewers disagree', () => {
    const block = ask();
    const agreed = [...answers(alex, block), ...answers(sam, block)];
    const split = [...answers(alex, block), ...answers(sam, block).map((one) => ({ ...one, opinion: groupOf(one.titleId) === 2 ? ('disliked' as const) : one.opinion }))];
    const share = (given: Answered[]) => ask({ answers: given, count: 60 }).filter((titleId) => groupOf(titleId) === 2).length;
    expect(share(split)).toBeGreaterThan(share(agreed));
  });

  it('favours a region this viewer has answered little in', () => {
    const block = ask();
    const elsewhere = ask({ count: 300 }).filter((titleId) => groupOf(titleId) !== 4);
    const next = ask({ answers: answers(alex, [...new Set([...block, ...elsewhere])]), count: 10 });
    expect(next.filter((titleId) => groupOf(titleId) === 4).length).toBeGreaterThanOrEqual(6);
  });

  it('every few questions takes the closest title to a favourite', () => {
    // Series take every second turn, so a group needs enough of them not to run out
    const plenty = pool.map((title, n) => ({ ...title, type: n % 7 < 3 ? ('series' as const) : ('movie' as const) }));
    const block = ask({ pool: plenty });
    const favourite = block.find((titleId) => groupOf(titleId) === 1)!;
    const given: Answered[] = [...answers(alex, block.filter((one) => one !== favourite)), ...answers(alex, [favourite], 'favourite')];
    const close = (titleIds: string[]) => titleIds.filter((titleId) => groupOf(titleId) === 1).length;
    const next = ask({ pool: plenty, answers: given, count: 50 });
    expect(close(next)).toBeGreaterThanOrEqual(close(ask({ pool: plenty, answers: answers(alex, block), count: 50 })) + 5);
  });

  it('asks films and series close to each of two favourites', () => {
    const block = ask();
    const favourites = [1, 4].map((group) => block.find((titleId) => groupOf(titleId) === group)!);
    const given = [...answers(alex, block.filter((one) => !favourites.includes(one))), ...answers(alex, favourites, 'favourite')];
    const next = ask({ answers: given, count: 20 });
    // Turns 45, 50, 55 and 60: a film and a series for one favourite, then for the other
    const close = [4, 9, 14, 19].map((i) => `${groupOf(next[i]!)} ${typeOf(next[i]!)}`);
    expect(close.sort()).toEqual(['1 movie', '1 series', '4 movie', '4 series']);
  });

  it('places an answered title that has left the pool by its vector', () => {
    const block = ask();
    const gone = pool.filter((title) => groupOf(title.titleId) === 0).slice(0, 50);
    const left = pool.filter((title) => !gone.includes(title));
    const given = answers(alex, block);
    const share = (more: Answered[]) =>
      ask({ pool: left, answers: [...given, ...more], count: 30 }).filter((titleId) => groupOf(titleId) === 0).length;
    expect(share(gone.map(({ titleId, vector }) => ({ titleId, viewerId: alex, opinion: 'liked', vector })))).toBeLessThan(share([]));
  });

  describe('with something the viewer never wants', () => {
    const person = 7;
    const some = (n: number) => new Set(pool.filter((_, at) => at % 9 === n).map(({ titleId }) => titleId));
    // A whole region, so that its turn stays the first for want of answers
    const region = new Set(pool.flatMap(({ titleId }) => (groupOf(titleId) === 2 ? [titleId] : [])));
    const byConcept = new Map([['horror', region], ['star-wars', some(1)], ['studio-3', some(2)], ['channel-4', some(3)]]);
    const credits = [...some(4)].map((titleId) => ({ titleId, personId: person, role: 'director' as const, billingOrder: null }));
    const refused = (concept?: string) =>
      neverTitles(concept ? [] : [{ viewerId: alex, personId: person }], concept ? [{ viewerId: alex, concept }] : [], credits, byConcept).get(alex)!;
    // Enough titles for 500 questions without any of them
    const large = [...pool, ...pool.map((title, n) => ({ ...title, titleId: id(n + 600) }))];

    /** 500 questions in batches, each answered, every fifth with a favourite. */
    const asked500 = (never?: ReadonlySet<string>) => {
      let given: Answered[] = [];
      while (given.length < 500) {
        const next = ask({ pool: large, answers: given, count: 20, never });
        if (!next.length) break;
        given = [...given, ...next.map((titleId, i) => ({ titleId, viewerId: alex, opinion: i % 5 ? ('not_interested' as const) : ('favourite' as const) }))];
      }
      return given.map(({ titleId }) => titleId);
    };

    it.each([['person', undefined], ['genre', 'horror'], ['universe', 'star-wars'], ['studio', 'studio-3'], ['channel', 'channel-4']])(
      'asks 500 questions with none of a %s, and some again once that is taken back',
      (_, concept) => {
        const never = refused(concept);
        expect(never.size).toBeGreaterThan(50);
        const found = asked500(never);
        expect(new Set(found).size).toBe(500);
        expect(found.filter((titleId) => never.has(titleId))).toEqual([]);
        expect(asked500().some((titleId) => never.has(titleId))).toBe(true);
      },
    );

    it('opens with another title of the same region, and with those of before in the others', () => {
      const block = ask({ pool: scattered });
      const { region: regions } = questionRegions(scattered);
      const regionOf = (titleId: string) => regions[Number(titleId.slice(4))];
      const never = new Set(block.slice(0, 3));
      const next = ask({ pool: scattered, never });
      expect(next.filter((titleId) => never.has(titleId))).toEqual([]);
      expect(new Set(next.map(regionOf)).size).toBe(params.question_spread_count);
      // What another viewer is asked does not hang on it
      expect(ask({ pool: scattered, viewerId: sam })).toEqual(block);
    });

    it('asks for no second title of a region whose opening one was answered before', () => {
      const block = ask({ pool: scattered });
      const inputs = { pool: scattered, answers: answers(alex, block), count: 10 };
      expect(ask({ ...inputs, never: new Set(block.slice(0, 10)) })).toEqual(ask(inputs));
    });

    it('asks nothing where nothing else is left', () => {
      expect(ask({ never: new Set(pool.map(({ titleId }) => titleId)) })).toEqual([]);
    });

    it('changes nothing where there is none, or none of it is in the pool', () => {
      for (const viewerId of [alex, sam]) {
        const inputs = { viewerId, answers: answers(sam, ask().slice(0, 30), 'favourite'), count: 100 };
        expect(ask({ ...inputs, never: new Set() })).toEqual(ask(inputs));
        expect(ask({ ...inputs, never: new Set(['tt1']) })).toEqual(ask(inputs));
      }
    });
  });

  it('asks nothing of an empty pool', () => {
    expect(ask({ pool: [] })).toEqual([]);
  });
});
