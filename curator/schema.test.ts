import { describe, expect, it } from 'vitest';
import { curatorOutputSchema } from './schema.js';

const household = curatorOutputSchema([{ slug: 'alex' }, { slug: 'sam' }]);
const single = curatorOutputSchema([{ slug: 'alex' }]);

const pick = {
  title: 'The Invented Harbour',
  year: 2026,
  type: 'series',
  audience: 'alex',
  reason: 'A slow mystery with a dry sense of humour, like the ones you finish.',
  sources: ['https://example.com/review'],
};

const output = (change: Partial<Record<keyof typeof pick, unknown>> = {}) => ({
  picks: [{ ...pick, ...change }, ...Array.from({ length: 11 }, () => pick)],
});

describe('curatorOutputSchema', () => {
  it('parses a valid output, with and without dossier updates', () => {
    expect(household.safeParse(output()).success).toBe(true);
    expect(
      household.safeParse({
        ...output(),
        dossier_updates: [{ subject: 'us', body: 'Enjoys mysteries.', note: 'Added mysteries.' }],
      }).success,
    ).toBe(true);
  });

  it('accepts us and each configured slug as the audience', () => {
    for (const audience of ['us', 'alex', 'sam']) {
      expect(household.safeParse(output({ audience })).success).toBe(true);
    }
  });

  it('rejects a reason of 200 characters', () => {
    expect(household.safeParse(output({ reason: 'a'.repeat(200) })).success).toBe(false);
  });

  it('rejects an audience that is not us or a configured slug', () => {
    expect(household.safeParse(output({ audience: 'everyone' })).success).toBe(false);
  });

  it('accepts only the viewer in a household of one', () => {
    expect(single.safeParse(output()).success).toBe(true);
    expect(single.safeParse(output({ audience: 'us' })).success).toBe(false);
    expect(single.safeParse(output({ audience: 'sam' })).success).toBe(false);
  });

  it('rejects a source that is not http or https', () => {
    expect(household.safeParse(output({ sources: ['javascript:alert(1)'] })).success).toBe(false);
  });

  it('rejects an unknown key and too few or too many picks', () => {
    expect(household.safeParse({ ...output(), extra: true }).success).toBe(false);
    expect(household.safeParse({ picks: output().picks.slice(1) }).success).toBe(false);
    expect(household.safeParse({ picks: Array.from({ length: 19 }, () => pick) }).success).toBe(false);
  });
});
