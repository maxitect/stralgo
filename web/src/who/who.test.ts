import { describe, expect, it } from 'vitest';
import { bringBack, isPutOff, putOff } from './later';
import { answered, ratingsStay, whoQuestion, withGuess } from './options';

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const kim = { slug: 'kim', name: 'Kim' };
const offered = (question: ReturnType<typeof whoQuestion>) => question.options.map(({ label, viewers }) => `${label}: ${viewers.join(' ')}`);

describe('the question', () => {
  it('offers each viewer and both', () => {
    expect(offered(whoQuestion('X', { viewers: [alex, sam], known: [], me: 'alex' }))).toEqual([
      'Alex and Sam: alex sam',
      'Alex: alex',
      'Sam: sam',
    ]);
  });

  it('asks about the other alone once one has rated it as seen', () => {
    const question = whoQuestion('X', { viewers: [alex, sam], known: ['sam'], me: 'alex' });
    expect(question.heading).toBe('Did you watch X with Sam?');
    expect(question.why).toBe('Sam rated it as seen, so we only ask about you.');
    expect(offered(question)).toEqual(['Yes, both of us: alex sam', 'No, only Sam: sam']);
    const mine = whoQuestion('X', { viewers: [alex, sam], known: ['alex'], me: 'alex' });
    expect(mine.heading).toBe('Did Sam watch X with you?');
    expect(offered(mine)).toEqual(['Yes, both of us: alex sam', 'No, only me: alex']);
  });

  it('keeps the one who rated it in every answer of a larger household', () => {
    const question = whoQuestion('X', { viewers: [alex, sam, kim], known: ['sam'] });
    expect(offered(question)).toEqual(['Nobody else: sam', 'Alex: alex sam', 'Kim: sam kim', 'Everyone: alex sam kim']);
    expect(question.combine).toEqual([alex, kim]);
  });

  it('lets three give any combination', () => {
    const question = whoQuestion('X', { viewers: [alex, sam, kim], known: [] });
    expect(question.options[0]!.label).toBe('Everyone');
    expect(question.combine).toEqual([alex, sam, kim]);
  });

  it('puts the highlighted answer apart, one that was not offered included', () => {
    const { options } = whoQuestion('X', { viewers: [alex, sam, kim], known: [] });
    expect(withGuess(options, ['sam'], [alex, sam, kim]).rest.map(({ label }) => label)).toEqual(['Everyone', 'Alex', 'Kim']);
    expect(withGuess(options, ['alex', 'kim'], [alex, sam, kim]).guess.label).toBe('Alex and Kim');
  });
});

describe('ask me later', () => {
  it('holds a title back for a day, on this phone', () => {
    const held = new Map<string, string>();
    const storage = () =>
      ({ getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value) }) as Storage;
    putOff(storage, 'tt1', 0);
    expect(isPutOff(storage, 'tt1', 1000)).toBe(true);
    expect(isPutOff(storage, 'tt1', 25 * 3_600_000)).toBe(false);
    bringBack(storage, 'tt1', 1000);
    expect(isPutOff(storage, 'tt1', 1000)).toBe(false);
  });

  it('does nothing without storage', () => {
    const storage = () => {
      throw new Error('blocked');
    };
    putOff(storage, 'tt1');
    expect(isPutOff(storage, 'tt1')).toBe(false);
  });
});

describe('nobody', () => {
  it('is sent for no viewer, and says whose rating stays', () => {
    expect(answered([])).toBe('nobody');
    expect(answered(['sam'])).toEqual(['sam']);
    expect(ratingsStay([alex, sam], [])).toBe('');
    expect(ratingsStay([alex, sam], ['sam'])).toBe('Sam’s rating stays.');
    expect(ratingsStay([alex, sam, kim], ['kim', 'alex'])).toBe('Alex’s and Kim’s ratings stay.');
  });
});
