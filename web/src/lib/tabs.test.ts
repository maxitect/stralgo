import { afterEach, describe, expect, it, vi } from 'vitest';
import { tabOf, tabToCarry, takeTab, withTab } from './tabs';

describe('the marked tab', () => {
  it('is the page’s own', () => {
    expect(['/', '/rate/alex', '/start', '/watch', '/tastes/alex', '/more', '/stats', '/verdicts/alex', '/category/crime'].map((path) => tabOf(path))).toEqual(
      ['home', 'rate', 'more', 'watch', 'tastes', 'more', 'more', 'watch', 'tastes'],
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

describe('a link to a category’s page', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Follows the link from a page, and gives the address and the tab it ends with. */
  const follow = (from: string, state: unknown = null) => {
    vi.stubGlobal('location', { pathname: from });
    vi.stubGlobal('history', { state });
    const { pathname, search, hash } = new URL(withTab('/category/crime'), 'http://localhost');
    const entry = { state: null as unknown, address: pathname + hash };
    vi.stubGlobal('location', { pathname, search, hash });
    vi.stubGlobal('history', { state: null, replaceState: (now: unknown, _: string, address: string) => Object.assign(entry, { state: now, address }) });
    takeTab();
    return [entry.address, tabOf(pathname, entry.state)];
  };

  it('keeps the tab marked, and the address the same', () => {
    expect(follow('/rate/alex')).toEqual(['/category/crime', 'rate']);
    expect(follow('/title/tt1', { tab: 'home' })).toEqual(['/category/crime', 'home']);
    expect(follow('/category/drama', { tab: 'watch' })).toEqual(['/category/crime', 'watch']);
  });

  it('marks Tastes where no tab led to it', () => {
    expect(follow('/search')).toEqual(['/category/crime', 'tastes']);
    expect(tabOf('/category/crime', { tab: 'nonsense' })).toBe('tastes');
  });
});
