import { describe, expect, it } from 'vitest';
import { allowedTypos, distance, needed } from './spelling.js';

describe('typos', () => {
  it('counts a letter too many, too few, wrong or swapped as one each', () => {
    for (const [typed, name] of [['tarrantino', 'tarantino'], ['spielbrg', 'spielberg'], ['nolen', 'nolan'], ['inceptoin', 'inception']] as const) {
      expect(distance(typed, name), typed).toBe(1);
    }
    expect(distance('nolen', 'nowan')).toBe(2);
  });

  it('forgives less the shorter the word is, nothing under four letters and no number', () => {
    expect(['it', 'her', 'jaws', 'matrix', 'godfather', '1999'].map(allowedTypos)).toEqual([0, 0, 1, 1, 2, 0]);
  });

  it('needs the small words only where there is nothing else', () => {
    expect(needed(['fast', 'and', 'furious'])).toEqual([0, 2]);
    expect(needed(['the', 'a'])).toEqual([0, 1]);
  });
});
