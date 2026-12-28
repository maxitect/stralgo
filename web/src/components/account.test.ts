import { describe, expect, it } from 'vitest';
import { notYet, switchable } from './account';
import type { Session } from './session';

const session = (viewers: [string, string][], closed?: string[]): Session => ({
  username: 'alex',
  isAdmin: closed !== undefined,
  viewer: 'alex',
  viewers: viewers.map(([slug, name], i) => ({ slug, name, colour: i + 1 })),
  closed,
  labelled: true,
});

describe('whom the menu offers', () => {
  it('is one who allows it or has no account, and it names one who does not allow it, and how that changes', () => {
    const admin = session([['alex', 'Alex'], ['sam', 'Sam']], ['Jo']);
    expect(switchable(admin).map(({ name }) => name)).toEqual(['Alex', 'Sam']);
    expect(notYet(admin.closed!)).toBe(
      'You can’t answer for Jo yet. Jo has to tap their own name at the top and turn on “Let the admin answer for me”.',
    );
    expect(notYet(['Jo', 'Sam'])).toBe(
      'You can’t answer for Jo and Sam yet. Each has to tap their own name at the top and turn on “Let the admin answer for me”.',
    );
  });

  it('is nobody, with no word, where everybody is there or the caller is no admin', () => {
    expect(notYet(session([['alex', 'Alex']], []).closed!)).toBeUndefined();
    expect(switchable(session([['alex', 'Alex']]))).toEqual([]);
  });
});
