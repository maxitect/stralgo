import { describe, expect, it } from 'vitest';
import { stremioWords } from './stremio-words';

const day = '1 Jan 2030, 09:00';
const now = 'Your ratings now go to Stremio';

describe('the announcement about Stremio (SPEC §4.4)', () => {
  it('says that nothing is written where both are off', () => {
    for (const startsAt of [day, null]) {
      expect(stremioWords({ marksOn: false, likesOn: false, startsAt, newAtOnce: false })).toEqual({ heading: 'Nothing is written to Stremio' });
    }
  });

  it('names no day once sending has started, nor for likes alone', () => {
    for (const [marksOn, likesOn, newAtOnce] of [
      [true, false, false],
      [true, true, false],
      [true, false, true],
      [false, true, false],
    ] as const) {
      expect(stremioWords({ marksOn, likesOn, startsAt: null, newAtOnce })).toEqual({ heading: now });
    }
  });

  it('says that nothing has been sent only where nothing goes before the day', () => {
    expect(stremioWords({ marksOn: true, likesOn: false, startsAt: day, newAtOnce: false })).toEqual({
      heading: 'Your ratings will go to Stremio',
      wait: `Nothing has been sent yet. It starts on ${day}.`,
    });
  });

  it('says that likes wait for no day', () => {
    expect(stremioWords({ marksOn: true, likesOn: true, startsAt: day, newAtOnce: false })).toEqual({
      heading: now,
      wait: `No film has been marked yet: that starts on ${day}. Likes and loves wait for no day.`,
    });
  });

  it('says that the day holds back only what was answered before, where the configuration switches the marks on', () => {
    expect(stremioWords({ marksOn: true, likesOn: false, startsAt: day, newAtOnce: true })).toEqual({
      heading: now,
      wait: `Films answered from now on are marked at once. Those answered before are marked from ${day}.`,
    });
    expect(stremioWords({ marksOn: true, likesOn: true, startsAt: day, newAtOnce: true }).wait).toBe(
      `Films answered from now on are marked at once, and so are likes and loves. Those answered before are marked from ${day}.`,
    );
  });
});
