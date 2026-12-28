import { describe, expect, it } from 'vitest';
import { togetherWords } from './together';

describe('the word after an answer', () => {
  it('says both where two agree, and the other’s where they do not', () => {
    expect(togetherWords('loved', [{ name: 'Sam', opinion: 'loved' }])).toBe('You both loved it.');
    expect(togetherWords('disliked', [{ name: 'Sam', opinion: 'disliked' }])).toBe('Neither of you liked it.');
    expect(togetherWords('interested', [{ name: 'Sam', opinion: 'loved' }])).toBe('Sam loved it.');
    expect(togetherWords('loved', [{ name: 'Sam', opinion: 'favourite' }])).toBe('It is an all-time favourite of Sam’s.');
  });

  it('names each where there are several others', () => {
    const others = [
      { name: 'Sam', opinion: 'liked' as const },
      { name: 'Robin', opinion: 'disliked' as const },
    ];
    expect(togetherWords('liked', others)).toBe('Sam liked it. Robin didn’t like it.');
  });
});
