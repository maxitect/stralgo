import { describe, expect, it } from 'vitest';
import { localDate } from './day.js';

describe('localDate', () => {
  it.each([
    ['UTC', '2026-06-15T23:30:00.000Z'],
    ['Pacific/Auckland', '2026-06-16T23:30:00.000Z'],
    ['America/Los_Angeles', '2026-06-15T23:30:00.000Z'],
  ])('reads as the day in %s', (timezone, expected) => {
    expect(localDate(timezone, new Date('2026-06-15T23:30:00Z')).toISOString()).toBe(expected);
  });
});
