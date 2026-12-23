import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { params } from '../engine/params.js';
import { buildBrief, type BriefInput, parseBriefArgs } from './curator-brief.js';

type ProfileTitle = BriefInput['profiles']['titles'][number];
type Item = NonNullable<ProfileTitle['item']>;

const DAY_MS = 86_400_000;
const today = new Date('2027-01-03T23:59:59.999Z');
const daysAgo = (days: number) => new Date(Date.parse('2027-01-03T12:00:00Z') - days * DAY_MS);
const id = (n: number) => `tt99${String(n).padStart(5, '0')}`;

const alex = { id: 1, slug: 'alex', name: 'Alex' };
const sam = { id: 2, slug: 'sam', name: 'Sam' };

const item = (titleId: string, changes: Partial<Item>): Item => ({
  titleId,
  stremioType: 'movie',
  removed: false,
  ctime: daysAgo(400),
  mtime: daysAgo(100),
  lastWatched: daysAgo(100),
  timeWatched: 0,
  timeOffset: 0,
  duration: 1000,
  overallTimeWatched: 0,
  timesWatched: 0,
  flaggedWatched: 0,
  videoId: null,
  watched: null,
  ...changes,
});

const finished = (days: number): Partial<Item> => ({
  flaggedWatched: 1,
  timesWatched: 1,
  timeWatched: 1000,
  mtime: daysAgo(days),
  lastWatched: daysAgo(days),
});
const abandoned = (days: number): Partial<Item> => ({
  timeOffset: 200,
  timeWatched: 200,
  mtime: daysAgo(days),
  lastWatched: daysAgo(days),
});
const manual = (...viewerIds: number[]) => ({ viewerIds, source: 'manual' as const });

const watch = (n: number, changes: Partial<Item>, audience?: ProfileTitle['audience']): ProfileTitle => ({
  titleId: id(n),
  item: item(id(n), changes),
  snapshots: [],
  episodes: [],
  audience,
  seen: [],
});

const names = [
  'The Harbour Line',
  'Glass Orchard',
  'Nine Winters',
  'Paper Comet',
  'The Quiet Ledger',
  'Salt Road',
  'Lantern Field',
  'Copper Sky',
];
const title = (n: number): BriefInput['titles'][number] => ({
  imdbId: id(n),
  name: names[n - 1] ?? `Title ${n}`,
  type: n === 3 ? 'series' : 'movie',
  releaseDate: n === 8 ? null : '2024-05-01',
});

const library = [
  watch(1, finished(2), manual(1, 2)),
  watch(2, finished(30), manual(1)),
  watch(3, abandoned(20), { viewerIds: [2], source: 'guess' }),
  watch(4, finished(31), manual(1, 2)),
  watch(5, abandoned(5)),
  watch(6, { mtime: daysAgo(1), lastWatched: daysAgo(1) }, manual(1)),
];

const input = (changes: Partial<BriefInput> = {}): BriefInput => ({
  config: { region: 'GB', language: 'en-GB' },
  profiles: { viewers: [alex, sam], titles: library },
  titles: [1, 2, 3, 4, 5, 6, 7, 8].map(title),
  dossiers: [
    { viewerId: null, body: 'Alex and Sam agree on slow mysteries.' },
    { viewerId: 2, body: 'Sam likes dry comedies.' },
    { viewerId: 1, body: 'Alex likes long documentaries.' },
  ],
  run: [
    { rowId: 'for-us-movie', rank: 2, titleId: id(8) },
    { rowId: 'for-us-movie', rank: 1, titleId: id(7) },
    { rowId: 'for-alex-movie', rank: 1, titleId: id(4) },
  ],
  picks: [{ titleId: id(7), date: daysAgo(14) }],
  dismissals: [{ titleId: id(8), date: daysAgo(3) }],
  ...changes,
});

const single = () =>
  input({
    profiles: { viewers: [alex], titles: library.map((one) => ({ ...one, audience: manual(1) })) },
    dossiers: input().dossiers.filter(({ viewerId }) => viewerId !== 2),
    run: [{ rowId: 'for-alex-movie', rank: 1, titleId: id(7) }],
  });

const golden = (name: string) => readFileSync(new URL(`../../fixtures/curator/${name}`, import.meta.url), 'utf8');

/** The lines of one section, by the start of its heading. */
const linesOf = (markdown: string, heading: string) =>
  markdown
    .split('\n## ')
    .find((part) => part.startsWith(heading))!
    .split('\n')
    .filter((line) => line.startsWith('- '));

describe('buildBrief', () => {
  it('matches the golden file for two viewers', () => {
    expect(buildBrief(input(), today)).toBe(golden('brief.md'));
  });

  it('matches the golden file for one viewer, with no shared dossier and no us', () => {
    const brief = buildBrief(single(), today);
    expect(brief).toBe(golden('brief-single.md'));
    expect(brief).toContain('\nAudiences: alex\n');
    expect(brief).not.toContain('Taste dossier: us');
  });

  it('gives the same bytes whatever order its lists come in', () => {
    const whole = input();
    const reversed = input({
      profiles: { ...whole.profiles, titles: [...library].reverse() },
      titles: [...whole.titles].reverse(),
      dossiers: [...whole.dossiers].reverse(),
      run: [...whole.run].reverse(),
    });
    expect(buildBrief(reversed, today)).toBe(buildBrief(whole, today));
  });

  it('keeps a watch 30 days old and leaves out one 31 days old', () => {
    const watched = linesOf(buildBrief(input(), today), 'Watched and dropped').join('\n');
    expect(watched).toContain(id(2));
    expect(watched).not.toContain(id(4));
  });

  it(`lists ${params.curator_brief_exemplars} exemplars at most`, () => {
    const count = params.curator_brief_exemplars + 1;
    const titles = Array.from({ length: count }, (_, index) => watch(index + 1, finished(index + 40), manual(1)));
    const brief = buildBrief(
      input({
        profiles: { viewers: [alex], titles },
        titles: Array.from({ length: count }, (_, index) => title(index + 1)),
        run: [],
        picks: [],
        dismissals: [],
      }),
      today,
    );
    const exemplars = linesOf(brief, 'Top 20 exemplars');
    expect(exemplars).toHaveLength(20);
    expect(exemplars.join('\n')).not.toContain(id(21));
  });

  it('keeps picks and dismissals of 11 and 12 weeks and leaves out 13', () => {
    const weeks = (n: number, count: number) => [{ titleId: id(n), date: daysAgo(count * 7) }];
    const brief = buildBrief(
      input({ picks: [...weeks(1, 11), ...weeks(2, 13)], dismissals: [...weeks(3, 12), ...weeks(4, 13)] }),
      today,
    );
    const recent = linesOf(brief, 'Picked or dismissed').join('\n');
    expect(recent).toContain(id(1));
    expect(recent).toContain(id(3));
    expect(recent).not.toContain(id(2));
    expect(recent).not.toContain(id(4));
  });

  it('differs only in the header between two regions', () => {
    const at = (region: string) => buildBrief(input({ config: { region, language: 'en-GB' } }), today).split('\n');
    const de = at('DE');
    const changed = at('GB').flatMap((line, index) => (line === de[index] ? [] : [[line, de[index]]]));
    expect(changed).toEqual([['Region: GB', 'Region: DE']]);
  });

  it('cuts the rows from the bottom to stay within the size, and leaves the other sections whole', () => {
    const run = Array.from({ length: 400 }, (_, index) => ({ rowId: 'for-us-movie', rank: index + 1, titleId: id(index + 100) }));
    const long = input({ run, titles: [...input().titles, ...run.map((_, index) => title(index + 100))] });
    const brief = buildBrief(long, today);
    expect(brief.length).toBeLessThanOrEqual(params.curator_brief_max_chars);
    expect(brief).toContain(id(100));
    expect(brief).not.toContain(id(499));
    expect(brief).toMatch(/The first \d+ of each row\./);
    const others = (markdown: string) => markdown.split('\n## ').filter((part) => !part.startsWith('Titles already in the rows'));
    expect(others(brief)).toEqual(others(buildBrief(input(), today)));
  });

  it('fails on a viewer with no dossier, naming them', () => {
    expect(() => buildBrief(input({ dossiers: [] }), today)).toThrow('No taste dossier for alex');
    expect(() => buildBrief(input({ dossiers: [{ viewerId: 1, body: 'x' }] }), today)).toThrow('No taste dossier for sam');
  });

  it('prints no shared section when there is no shared dossier', () => {
    const brief = buildBrief(input({ dossiers: input().dossiers.filter(({ viewerId }) => viewerId !== null) }), today);
    expect(brief).not.toContain('Taste dossier: us');
  });
});

describe('parseBriefArgs', () => {
  it('takes a date or nothing', () => {
    expect(parseBriefArgs([])).toBeUndefined();
    expect(parseBriefArgs(['--date', '2027-01-03'])).toBe('2027-01-03');
    expect(() => parseBriefArgs(['--date', '3 January'])).toThrow();
    expect(() => parseBriefArgs(['--until', '2027-01-03'])).toThrow();
  });
});
