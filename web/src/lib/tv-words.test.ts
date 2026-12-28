import { describe, expect, it } from 'vitest';
import { openedWords, trialSteps } from './tv-words';

describe('what is said of a TV', () => {
  it('is that the title opened only where that is known', () => {
    expect(openedWords({ state: 'title', sure: true }, 'Kitchen')).toEqual({ text: 'Opened on Kitchen. Choose there what to play.' });
    const unsure = openedWords({ state: 'title', sure: false, row: 'Picked by us' }, 'Kitchen').text;
    expect(unsure).toBe('Sent to Kitchen. Stremio may show its home instead. The title was put first in “Picked by us” there.');
    expect(openedWords({ state: 'app', sure: false, row: 'Picked by us' }, 'Kitchen').text).toBe(
      'Stremio is open on Kitchen, but not at the title. The title was put first in “Picked by us” there.',
    );
    expect(openedWords({ state: 'app', sure: false }, 'Kitchen').text).toContain('Look for the title there');
    expect(openedWords({ state: 'unreached', sure: false }, 'Kitchen')).toMatchObject({ bad: true });
  });

  it('at a trial, is every step up to the first that failed', () => {
    const worked = (state: Parameters<typeof trialSteps>[0]['state']) => trialSteps({ state, title: 'A film' }).map((step) => step.worked);
    expect(worked('unreached')).toEqual([false]);
    expect(worked('unpaired')).toEqual([true, false]);
    expect(worked('missing')).toEqual([true, true, false]);
    expect(worked('app')).toEqual([true, true, true, false]);
    expect(worked('title')).toEqual([true, true, true, true]);
  });
});
