import { describe, expect, it } from 'vitest';
import { audienceChoices, audienceNames, hasCombinations, isCombination, sameAudience } from './who';

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const jo = { slug: 'jo', name: 'Jo' };

describe('who watched', () => {
  it('has a button per viewer and Everyone', () => {
    expect(audienceChoices([alex, sam]).map(({ label }) => label)).toEqual(['Alex', 'Sam', 'Everyone']);
    expect(hasCombinations([alex, sam])).toBe(false);
  });

  it('adds ticks for a third viewer', () => {
    expect(audienceChoices([alex, sam, jo]).map(({ label }) => label)).toEqual(['Alex', 'Sam', 'Jo', 'Everyone']);
    expect(hasCombinations([alex, sam, jo])).toBe(true);
    expect(isCombination([alex, sam, jo], ['alex', 'jo'])).toBe(true);
    expect(isCombination([alex, sam, jo], ['alex'])).toBe(false);
    expect(isCombination([alex, sam, jo], ['alex', 'sam', 'jo'])).toBe(false);
  });

  it('names an audience, and marks the button that says it', () => {
    expect(audienceNames([alex, sam, jo], ['jo', 'alex'])).toBe('Alex, Jo');
    expect(audienceNames([alex, sam], ['sam', 'alex'])).toBe('Everyone');
    expect(audienceNames([alex], ['alex'])).toBe('Alex');
    expect(audienceNames([alex, sam], [])).toBe('Nobody');
    expect(sameAudience(['sam', 'alex'], ['alex', 'sam'])).toBe(true);
    expect(sameAudience(['sam'], ['alex', 'sam'])).toBe(false);
  });
});
