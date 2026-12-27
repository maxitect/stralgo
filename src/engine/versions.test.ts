import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import type { Row } from './rows.js';
import { onlyOneSide } from './versions.js';

const row = (rowId: string, titleIds: string[]) => ({ rowId, items: titleIds.map((titleId) => ({ titleId })) }) as Row;
const numbered = (from: number, count: number) => Array.from({ length: count }, (_, i) => `t${from + i}`);
const names = (found: ReturnType<typeof onlyOneSide>, side: string) =>
  found.flatMap((one) => (one.side === side ? [one.titleId] : []));

describe('the titles of one side alone', () => {
  it('are none for the same rows', () => {
    const rows = [row('picks', numbered(0, 30))];
    expect(onlyOneSide(rows, rows, ['picks'])).toEqual([]);
  });

  it('are read from the first places of the viewer’s rows, a title held in any of them counting for that side', () => {
    const present = [row('for-alex-movie', ['a', 'b']), row('because', ['c']), row('for-sam-movie', ['x'])];
    const version = [row('for-alex-movie', ['a', 'c']), row('because', ['d']), row('for-sam-movie', ['y'])];
    const found = onlyOneSide(present, version, ['for-alex-movie', 'because']);
    expect([names(found, 'present'), names(found, 'version')]).toEqual([['b'], ['d']]);
  });

  it('leave out what stands below the depth', () => {
    const present = [row('picks', numbered(0, params.version_depth + 5))];
    const version = [row('picks', [...numbered(0, params.version_depth), 'z'])];
    expect(onlyOneSide(present, version, ['picks'])).toEqual([]);
  });
});
