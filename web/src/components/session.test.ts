import { describe, expect, it } from 'vitest';
import { type Session, switchTo } from './session';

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
