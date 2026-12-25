import { describe, expect, it } from 'vitest';
import { verdictOrder } from './verdict-order.js';

const rows = ['for-us-movie', 'picks', 'for-alex-movie', 'because'];
// Ten titles a row, named by row and rank
const items = rows.flatMap((rowId) => Array.from({ length: 10 }, (_, rank) => ({ rowId, titleId: `${rowId}#${rank}` })));
const order = (day = '2026-03-02', viewerId = 1) => verdictOrder(items, day, viewerId).map((item) => item.titleId);
const rowOf = (titleId: string) => titleId.split('#')[0]!;

describe('the order of the cards', () => {
  it('holds every title once', () => {
    expect(order().toSorted()).toEqual(items.map((item) => item.titleId).toSorted());
    expect(verdictOrder([], '2026-03-02', 1)).toEqual([]);
  });

  it('gives every row one of each four cards, so that none is favoured', () => {
    const found = order();
    for (let turn = 0; turn < 10; turn++) {
      expect(found.slice(turn * 4, turn * 4 + 4).map(rowOf).toSorted()).toEqual(rows.toSorted());
    }
  });

  it('mixes the places and the rows’ turns', () => {
    const days = Array.from({ length: 20 }, (_, day) => order(`2026-03-${String(day + 1).padStart(2, '0')}`));
    expect(new Set(days.map((found) => rowOf(found[0]!))).size).toBeGreaterThan(1);
    expect(new Set(days.map((found) => found[0]!.split('#')[1])).size).toBeGreaterThan(3);
  });

  it('is steady for a viewer and a day, and differs for another of either', () => {
    expect(order()).toEqual(order());
    expect(verdictOrder(items.toReversed(), '2026-03-02', 1).map((item) => item.titleId)).toEqual(order());
    expect(order('2026-03-03')).not.toEqual(order());
    expect(order('2026-03-02', 2)).not.toEqual(order());
  });

  it('goes on with the rows that have titles left', () => {
    const uneven = [...items.filter((item) => item.rowId === 'picks').slice(0, 2), ...items.filter((item) => item.rowId === 'because')];
    const found = verdictOrder(uneven, '2026-03-02', 1);
    expect(found).toHaveLength(12);
    expect(found.slice(0, 4).filter((item) => item.rowId === 'picks')).toHaveLength(2);
  });
});
