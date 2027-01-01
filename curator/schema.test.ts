import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { params } from '../src/engine/params.js';
import { curatorOutputSchema } from './schema.js';

const household = curatorOutputSchema([{ slug: 'alex' }, { slug: 'sam' }]);
const single = curatorOutputSchema([{ slug: 'alex' }]);

type Output = z.infer<typeof household>;
type CuratorPick = Output['picks'][number];

const fixture = (name: string): Output => JSON.parse(readFileSync(`fixtures/curator/${name}.json`, 'utf8'));
const valid = fixture('output-valid');
const [first, ...rest] = valid.picks as [CuratorPick, ...CuratorPick[]];
const withPick = (change: Partial<Record<keyof CuratorPick, unknown>>) => ({ picks: [{ ...first, ...change }, ...rest] });
const picks = (count: number) => ({ picks: Array.from({ length: count }, () => first) });
const accepts = (output: unknown, schema = household) => schema.safeParse(output).success;

describe('curatorOutputSchema', () => {
  it('parses the valid outputs, for two viewers and for one, with and without dossier updates', () => {
    expect(accepts(valid)).toBe(true);
    expect(accepts({ picks: valid.picks })).toBe(true);
    expect(accepts(fixture('output-seven-valid'))).toBe(true);
    expect(accepts(fixture('output-valid-single'), single)).toBe(true);
  });

  it('takes 12 to 18 picks, and beside them the most that may go against another viewer’s `never`', () => {
    const most = 18 + 2 * params.own_row_picks;
    expect([11, 12, 18, most, most + 1].map((count) => accepts(picks(count)))).toEqual([false, true, true, true, false]);
  });

  it('takes a reason of one line and at most 140 characters', () => {
    expect(accepts(withPick({ reason: 'a'.repeat(140) }))).toBe(true);
    expect(accepts(withPick({ reason: 'a'.repeat(141) }))).toBe(false);
    expect(accepts(withPick({ reason: 'Two\nlines.' }))).toBe(false);
  });

  it('accepts us and each configured slug as the audience, and no other', () => {
    for (const audience of ['us', 'alex', 'sam']) expect(accepts(withPick({ audience }))).toBe(true);
    expect(accepts(withPick({ audience: 'everyone' }))).toBe(false);
  });

  it('accepts only the viewer in a household of one', () => {
    const output = fixture('output-valid-single');
    const [pick, ...others] = output.picks;
    for (const audience of ['us', 'sam']) {
      expect(accepts({ picks: [{ ...pick, audience }, ...others] }, single)).toBe(false);
      expect(accepts({ ...output, dossier_updates: [{ subject: audience, body: 'Text.', note: 'Note.' }] }, single)).toBe(
        false,
      );
    }
  });

  it('rejects a source that is not http or https, and text the database cannot hold', () => {
    expect(accepts(withPick({ sources: ['javascript:alert(1)'] }))).toBe(false);
    expect(accepts(withPick({ sources: ['https://example.com/\0'] }))).toBe(false);
    expect(accepts(withPick({ title: 'Harbour\0' }))).toBe(false);
    expect(accepts(withPick({ year: 3_000_000_000 }))).toBe(false);
  });

  it('takes a title of at most 300 characters, and 1 to 10 sources of at most 2,000 bytes', () => {
    const url = (length: number, char = 'a') => `https://example.com/${char.repeat(length)}`;
    expect(accepts(withPick({ title: 'a'.repeat(300) }))).toBe(true);
    expect(accepts(withPick({ title: 'a'.repeat(301) }))).toBe(false);
    expect([0, 1, 10, 11].map((count) => accepts(withPick({ sources: Array(count).fill(url(1)) })))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(accepts(withPick({ sources: [url(1980)] }))).toBe(true);
    expect(accepts(withPick({ sources: [url(1981)] }))).toBe(false);
    expect(accepts(withPick({ sources: [url(700, '\u20ac')] }))).toBe(false);
  });

  it('rejects a source with a user name or password, and a title or reason a reader cannot see', () => {
    expect(accepts(withPick({ sources: ['https://user@example.com/'] }))).toBe(false);
    expect(accepts(withPick({ sources: ['https://user:secret@example.com/'] }))).toBe(false);
    for (const text of [' ', '\u200b', 'Harbour \u202e stored']) {
      expect(accepts(withPick({ title: text }))).toBe(false);
      expect(accepts(withPick({ reason: text }))).toBe(false);
    }
    const update = { subject: 'us', body: ' \n ', note: 'Changed.' };
    expect(accepts({ picks: valid.picks, dossier_updates: [update] })).toBe(false);
    expect(accepts({ picks: valid.picks, dossier_updates: [{ ...update, body: 'Text.', note: ' ' }] })).toBe(false);
  });

  it('holds a dossier update to the caps of its body and note, one per subject', () => {
    const update = { subject: 'us', body: 'A dossier.\nOn two lines.', note: 'Changed.' };
    const revised = (...updates: object[]) => ({ picks: valid.picks, dossier_updates: updates });
    expect(accepts(revised(update, { ...update, subject: 'alex' }))).toBe(true);
    expect(accepts(revised({ ...update, body: 'a'.repeat(8001) }))).toBe(false);
    expect(accepts(revised({ ...update, note: 'a'.repeat(201) }))).toBe(false);
    expect(accepts(revised(update, update))).toBe(false);
  });

  it('rejects an unknown key, at the top and in a pick', () => {
    expect(accepts({ ...valid, extra: true })).toBe(false);
    expect(accepts(withPick({ ...{ imdbId: 'tt9900001' } } as object))).toBe(false);
  });
});

describe('the prompt', () => {
  it('asks for the share and the days that the checks count by', () => {
    const prompt = readFileSync('curator/prompt.md', 'utf8');
    expect(params.curator_new_share).toBe(2 / 3);
    expect(prompt).toContain('At least two thirds of the picks are new titles');
    expect(prompt).toContain(`in the last ${params.curator_new_days} days before the date in the brief`);
  });

  it('allows as many picks against another’s `never` as one viewer’s two rows take, beside the others', () => {
    const prompt = readFileSync('curator/prompt.md', 'utf8');
    expect(prompt).toContain(`there are never more than ${2 * params.own_row_picks}`);
    expect(prompt).toContain('**does not count towards the 12 to 18**');
    expect(params.curator_correction_below).toBe(12);
  });
});
