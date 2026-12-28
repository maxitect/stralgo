import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentViewer, openedForAnother, type Session, switchTo } from './session';

const session: Session = {
  username: 'boss',
  isAdmin: true,
  viewer: 'alex',
  viewers: [
    { slug: 'alex', name: 'Alex', colour: 1 },
    { slug: 'sam', name: 'Sam', colour: 2 },
  ],
  labelled: true,
};

describe('switching viewers', () => {
  it('goes to the same page for them, or to Rate where the page has no other', () => {
    for (const [from, to] of [
      ['/', '/'],
      ['/watch', '/watch'],
      ['/title/tt9900001', '/title/tt9900001'],
      ['/category/drama', '/category/drama'],
      ['/rate/alex', '/rate/sam'],
      ['/tastes/alex', '/tastes/sam'],
      ['/verdicts/alex', '/verdicts/sam'],
      ['/more', '/rate/sam'],
      ['/settings', '/rate/sam'],
      ['/rows', '/rate/sam'],
    ] as const) {
      expect(switchTo(session, 'sam', from)).toBe(to);
    }
  });
});

/** A tab's storage and the history's current entry, as far as the two are read and written. */
function tab() {
  const kept = new Map<string, string>();
  const history = {
    state: null as unknown,
    replaceState(state: unknown) {
      this.state = state;
    },
  };
  vi.stubGlobal('history', history);
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
  return history;
}

describe.each(['/title/tt9900001', '/category/drama'])('whose answers %s holds', (page) => {
  afterEach(() => void vi.unstubAllGlobals());
  const whose = (of = session) => currentViewer(of, page)?.slug;

  it('stays with the one it was first shown for, whoever is answered for later', () => {
    const history = tab();
    currentViewer(session, '/rate/sam');
    expect(whose()).toBe('sam');
    currentViewer(session, '/rate/alex');
    expect(whose()).toBe('sam');
    // A new entry is of whoever is answered for by then
    history.state = null;
    expect(whose()).toBe('alex');
  });

  it('is the one its entry names, such as the caller’s own from the notification centre', () => {
    const history = tab();
    currentViewer(session, '/rate/sam');
    history.state = { viewer: 'alex', tab: 'more' };
    expect(whose()).toBe('alex');
    expect(openedForAnother(session, page)).toBe(false);
  });

  it('is of nobody else once the leave is taken back', () => {
    const history = tab();
    history.state = { viewer: 'sam' };
    const alone = { ...session, viewers: session.viewers.slice(0, 1) };
    expect(openedForAnother(alone, page)).toBe(true);
    expect(whose(alone)).toBe('alex');
    expect(history.state).toEqual({ viewer: 'sam' });
  });

  it('changes with a switch on the page itself', () => {
    tab();
    expect(whose()).toBe('alex');
    switchTo(session, 'sam', page);
    expect(whose()).toBe('sam');
  });
});
