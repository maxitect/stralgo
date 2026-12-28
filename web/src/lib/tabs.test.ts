import { describe, expect, it } from 'vitest';
import { tabOf, tabToCarry } from './tabs';

describe('the marked tab', () => {
  it('is the page’s own', () => {
    expect(['/', '/rate/alex', '/start', '/watch', '/tastes/alex', '/more', '/stats', '/verdicts/alex', '/category/crime'].map((path) => tabOf(path))).toEqual(
      ['home', 'rate', 'more', 'watch', 'tastes', 'more', 'more', 'more', 'tastes'],
    );
  });

  it('is, on a title’s page, the one that the title was opened from', () => {
    for (const [from, tab] of [['/', 'home'], ['/rate/alex', 'rate'], ['/watch', 'watch'], ['/tastes/alex', 'tastes'], ['/label', 'more']]) {
      expect(tabOf('/title/tt1', { tab: tabToCarry(from!, null) })).toBe(tab);
    }
  });

  it('is Watch for a title opened from a notification or a link', () => {
    expect(tabOf('/title/tt1', { tab: tabToCarry('/notifications', null) })).toBe('watch');
    for (const state of [null, undefined, {}, { tab: 'nonsense' }]) expect(tabOf('/title/tt1', state)).toBe('watch');
  });

  it('is kept by a title opened from a title’s page', () => {
    expect(tabToCarry('/title/tt1', { tab: 'rate' })).toBe('rate');
  });
});
