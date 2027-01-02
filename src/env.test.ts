import { expect, it } from 'vitest';
import { severalHouseholds } from './env.js';

it.each([
  [undefined, false],
  ['', false],
  ['false', false],
  ['true', true],
])('SEVERAL_HOUSEHOLDS set to %j means %s', (SEVERAL_HOUSEHOLDS, expected) => {
  expect(severalHouseholds({ SEVERAL_HOUSEHOLDS })).toBe(expected);
});

it.each(['yes', '1', 'TRUE', 'true '])('SEVERAL_HOUSEHOLDS set to %j is refused', (SEVERAL_HOUSEHOLDS) => {
  expect(() => severalHouseholds({ SEVERAL_HOUSEHOLDS })).toThrow('must be true or false');
});
