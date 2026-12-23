import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { pickQuestions, type Answered, type PoolTitle, type QuestionInputs } from './questions.js';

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
const groupOf = (titleId: string) => Number(titleId.slice(4)) % groups;
const typeOf = (titleId: string) => pool.find((title) => title.titleId === titleId)!.type;

const ask = (changes: Partial<QuestionInputs> = {}) =>
  pickQuestions({ pool, answers: [], viewerId: alex, count: params.question_spread_count, ...changes });
const answers = (viewerId: number, titleIds: string[], opinion: Answered['opinion'] = 'liked'): Answered[] =>
  titleIds.map((titleId) => ({ titleId, viewerId, opinion }));

describe('pickQuestions', () => {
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

  it('keeps most of the opening when the most voted title leaves the pool', () => {
    // Scattered vectors, so that the regions hang on where the first centre is
    const scattered = pool.map((title, n) => ({
      ...title,
      vector: Array.from({ length: 16 }, (_, k) => Math.sin((n + 1) * (k + 1) * 12.9898) * 43758.5453 % 1),
    }));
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

  it('asks series as well as films', () => {
    const later = ask({ count: 100, answers: answers(alex, ask()) });
    expect(ask().some((titleId) => typeOf(titleId) === 'series')).toBe(true);
    expect(later.filter((titleId) => typeOf(titleId) === 'series').length).toBeGreaterThanOrEqual(20);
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
    const block = ask();
    const favourite = block.find((titleId) => groupOf(titleId) === 1)!;
    const given: Answered[] = [...answers(alex, block.filter((one) => one !== favourite)), ...answers(alex, [favourite], 'favourite')];
    const close = (titleIds: string[]) => titleIds.filter((titleId) => groupOf(titleId) === 1).length;
    const next = ask({ answers: given, count: 50 });
    expect(close(next)).toBeGreaterThanOrEqual(close(ask({ answers: answers(alex, block), count: 50 })) + 5);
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

  it('asks nothing of an empty pool', () => {
    expect(ask({ pool: [] })).toEqual([]);
  });
});
