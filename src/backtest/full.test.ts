import { describe, expect, it } from 'vitest';
import { params } from '../engine/params.js';
import type { RankerInput } from './baselines.js';
import {
  baselines,
  causes,
  type FullData,
  hiddenRanks,
  noAnswers,
  orderRanks,
  parts,
  stored,
  type Variant,
  variantInput,
  wrongLabels,
} from './full.js';
import { fullReport } from './full-report.js';
import { rowCounts, variantRows, withoutQuarter } from './full-rows.js';
import { foldOf } from './opinion-order.js';
import { answersHidden, isReserved, phaseData, sealAnswers, windows, withVectors } from './splits.js';
import { answer, day, inputs, viewers } from './test-history.js';

const date = day(70);
const candidates = Array.from({ length: 120 }, (_, index) => `c${index}`);
const answered = candidates.slice(0, 80);
const sealed = answered.filter((id) => foldOf(id) === 1);
const reserved = answered.filter(isReserved);
/** One answer on a film of the latest window, one on a film that stays visible. */
const onFilms = ['f60', 'f02'];

/** 60 finished films and 80 answered candidates of the catalogue. */
function data(viewerCount: number, opinion: (titleId: string, index: number) => 'liked' | 'disliked'): FullData {
  const history = inputs(60, viewerCount);
  const given = (titleId: string, index: number) =>
    viewers.slice(0, viewerCount).map((viewer) => answer(viewer.id, opinion(titleId, index)));
  const films = history.titles.map((title, index) => ({
    ...title,
    opinions: onFilms.includes(title.titleId) ? given(title.titleId, index) : [],
  }));
  const titles = [
    ...films,
    ...answered.map((titleId, index) => ({ titleId, snapshots: [], episodes: [], seen: [], opinions: given(titleId, index) })),
  ];
  const all = [...history.titles.map((title) => title.titleId), ...candidates];
  const vector = (index: number) => Float32Array.of(1, (index % 7) / 7, (index % 5) / 5);
  return {
    inputs: {
      ...history,
      titles: titles.map((title) => ({ ...title, vector: Array.from(vector(all.indexOf(title.titleId))) })),
    },
    vectors: new Map(all.map((titleId, index) => [titleId, vector(index)])),
    ratings: new Map(all.map((titleId, index) => [titleId, { averageRating: 7 + (index % 3) / 10, voteCount: 5000 + index }])),
    means: { movie: 7, series: 7 },
    links: [],
    credits: [],
    titles: all.map((imdbId) => ({
      imdbId,
      type: 'movie' as const,
      name: `Name of ${imdbId}`,
      releaseDate: '2015-01-01',
      homeReleaseDate: null,
    })),
    byConcept: new Map(),
    dismissals: [],
    never: new Map(),
  };
}

const plain = (_: string, index: number) => (index % 3 ? ('liked' as const) : ('disliked' as const));
const flipped = (matches: (titleId: string) => boolean) => (titleId: string, index: number) =>
  matches(titleId) ? (plain(titleId, index) === 'liked' ? ('disliked' as const) : ('liked' as const)) : plain(titleId, index);

/** A baseline that records what it is given. */
function spy() {
  const seen: RankerInput[] = [];
  const variant: Variant = { name: 'spy', baseline: (input) => (seen.push(input), [...input.pool]) };
  return { seen, variant };
}

const read = ({ profile }: RankerInput) => [...profile.exemplars, ...profile.antiExemplars].map((entry) => entry.titleId);

describe.each([1, 2])('the full test with %i viewers', (viewerCount) => {
  const open = phaseData(data(viewerCount, plain), 'open');
  const viewer = open.inputs.viewers[0]!;

  it('has sealed and reserved answers to hide', () => {
    expect(sealed.length).toBeGreaterThan(5);
    expect(reserved.length).toBeGreaterThan(1);
  });

  it('reads no sealed or reserved answer: changing them changes no profile, pool or row', () => {
    const changed = phaseData(data(viewerCount, flipped(answersHidden('open'))), 'open');
    expect(changed.inputs).toEqual(open.inputs);
  });

  it('reads no reserved answer in the sealed run either', () => {
    const made = phaseData(data(viewerCount, plain), 'sealed');
    expect(phaseData(data(viewerCount, flipped(isReserved)), 'sealed').inputs).toEqual(made.inputs);
    expect(made.inputs.titles.some((title) => sealed.includes(title.titleId) && title.opinions?.length)).toBe(true);
  });

  it('keeps every hidden title and its answer out of the profile of its window', () => {
    const found = windows(open.inputs, viewer);
    expect(found).toHaveLength(3);
    const { seen, variant } = spy();
    hiddenRanks(open, viewer, variant);
    found.forEach(({ hidden }, index) => {
      expect(read(seen[index]!).filter((id) => hidden.includes(id))).toEqual([]);
      expect(seen[index]!.visible.titles.map((t) => t.titleId).filter((id) => hidden.includes(id))).toEqual([]);
    });
    // Each window sees nothing that a later one hid
    const later = found.slice(0, 2).flatMap((one) => one.hidden);
    expect(read(seen[2]!).filter((id) => later.includes(id))).toEqual([]);
  });

  it('gives every ranker and variant the same hidden titles and pool', () => {
    const variants = [noAnswers, ...causes(open), ...parts.plain, wrongLabels(0.5, 1), ...baselines];
    const hidden = windows(open.inputs, viewer).flatMap((one) => one.hidden);
    for (const variant of variants) {
      const ranks = hiddenRanks(open, viewer, variant);
      expect(ranks.map((one) => one.titleId)).toEqual(hidden);
    }
    const pools = [noAnswers, ...causes(open)].map((variant) => {
      const { seen, variant: watcher } = spy();
      hiddenRanks(open, viewer, { ...variant, baseline: watcher.baseline });
      return seen.map((input) => [...input.pool]);
    });
    for (const pool of pools) expect(pool).toEqual(pools[0]);
  });

  it('keeps each held out answer from the profile that orders it', () => {
    const { seen, variant } = spy();
    const { pairs, titles } = orderRanks(open, viewer, [variant, variant], 'open', date);
    expect(pairs.length).toBeGreaterThan(0);
    expect(titles.some((id) => answersHidden('open')(id))).toBe(false);
    [0, 2, 3].forEach((fold, index) => {
      for (const input of seen.slice(index * 2, index * 2 + 2)) {
        expect(read(input).filter((id) => answered.includes(id) && foldOf(id) === fold)).toEqual([]);
        expect([...input.pool].some((id) => foldOf(id) === fold)).toBe(true);
      }
    });
    for (const pair of pairs) expect(pair.scores[0]).toBe(pair.scores[1]);
  });

  it('keeps each held out answer from the rows that are judged by it', () => {
    for (const fold of [0, 2, 3]) {
      const rows = (made: FullData) => variantRows(made, withoutQuarter(made.inputs, fold), { name: 'engine' }, date, 2);
      const changed = phaseData(data(viewerCount, flipped((id) => foldOf(id) === fold || answersHidden('open')(id))), 'open');
      expect(rows(changed)).toEqual(rows(open));
      expect(rows(open)[0]!.flatMap((row) => row.items).length).toBeGreaterThan(0);
    }
    const { held, counts } = rowCounts(open, [{ name: 'engine' }, ...baselines.slice(0, 1)], viewer, 'open', date);
    expect(held.length).toBeGreaterThan(0);
    expect(counts[0]!.own.places).toBeGreaterThan(0);
    expect(counts[1]!.own.places).toBeGreaterThan(0);
  });
});

it('scores the reserved half alone in the run kept for the embeddings', () => {
  const made = phaseData(data(2, plain), 'reserve');
  const { titles } = orderRanks(made, made.inputs.viewers[0]!, [{ name: 'engine' }], 'reserve', date);
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.every(isReserved)).toBe(true);
});

it('puts other vectors behind the pool and the profile alike', () => {
  const made = data(2, plain);
  const other = withVectors(made, new Map([['f01', Float32Array.of(0, 1, 0)]]));
  expect(other.inputs.titles.find((title) => title.titleId === 'f01')!.vector).toEqual([0, 1, 0]);
  expect(other.inputs.titles.find((title) => title.titleId === 'f02')!.vector).toBeUndefined();
  expect(made.inputs.titles.find((title) => title.titleId === 'f02')!.vector).toBeDefined();
});

describe('the stored tastes', () => {
  const plainData = data(2, plain);
  const alex = plainData.inputs.viewers[0]!;
  const judged = windows(plainData.inputs, alex)[0]!.hidden[0]!;
  const credit = (titleId: string, personId: number) => ({ titleId, personId, role: 'director' as const, billingOrder: null });
  const byConcept = new Map([['heist', new Set(candidates.slice(80, 90))]]);
  const made: FullData = {
    ...plainData,
    byConcept,
    credits: [credit(judged, 1), credit('c100', 2), credit('c101', 3)],
    tastes: new Map([
      [alex.id, { loved: [{ personId: 1 }, { personId: 2 }], less: [{ personId: 3 }], concepts: [{ concept: 'heist', answer: 'less' }], byConcept }],
      [plainData.inputs.viewers[1]!.id, { loved: [], less: [], concepts: [], byConcept }],
    ]),
    never: new Map([[alex.id, new Set(['c110'])]]),
  };
  const named = (name: string) => [...stored.recall, ...stored.both, ...stored.rows].find((one) => one.name === name)!;
  const read = (name: string) =>
    variantInput(made, alex, made.inputs, named(name), date, [judged]).tastes!;

  it('leaves out the loved people of the titles a variant is judged on, and them alone', () => {
    expect(read('no loved person of a judged title').loved).toEqual([{ personId: 2 }]);
    expect(read('no loved person of a judged title').less).toEqual([{ personId: 3 }]);
    expect(read('no people').loved).toHaveLength(2);
  });

  it('takes away the less answers, or every answer', () => {
    expect(read('no less')).toMatchObject({ loved: [{ personId: 1 }, { personId: 2 }], less: [], concepts: [] });
    expect(read('no tastes')).toMatchObject({ loved: [], less: [], concepts: [] });
  });

  it('keeps a refused title out of the rows that serve the viewer, unless the refusals are taken away', () => {
    const shown = (variant: Variant) =>
      variantRows(made, made.inputs, variant, date, 1)[0]!
        .filter((row) => !row.rowId.startsWith(`for-${plainData.inputs.viewers[1]!.slug}-`))
        .flatMap((row) => row.items.map((item) => item.titleId));
    expect(shown({ name: 'engine' })).not.toContain('c110');
    expect(shown(named('no never'))).toContain('c110');
  });

  it('is reported only where tastes are stored', () => {
    const report = (given: FullData) => fullReport(phaseData(given, 'open'), { phase: 'open', date, sections: ['tastes'] });
    expect(report(plainData)).toContain('none stored');
    expect(report(made)).toContain('people loved 2, less 1');
    expect(report(made)).not.toMatch(/Name of|alex|sam\b|\b[cf]\d+\b/i);
  }, 60_000);
});

it('leaves the parameters as they were', () => {
  const before = { ...params };
  hiddenRanks(data(1, plain), viewers[0]!, { name: 'x', settings: { w_taste: 0 } });
  expect(params).toEqual(before);
});

it.each(['open', 'sealed'] as const)(
  'prints the tables of the %s phase and names no title or viewer',
  (phase) => {
    const report = fullReport(phaseData(data(2, plain), phase), { phase, date, sections: ['whole'] });
    expect(report).toContain('viewer-2');
    expect(report).not.toMatch(/Name of|alex|sam\b|\b[cf]\d+\b/i);
  },
  60_000,
);

describe('answers sealed by a list', () => {
  const made = data(2, plain);
  const [alex, sam] = made.inputs.viewers;
  const hidden = new Set(['c1', 'c2', 'f02']);
  const isSealed = (titleId: string, viewerId: number) => hidden.has(titleId) && viewerId === alex!.id;
  const opinionsOn = (given: FullData['inputs'], titleId: string) =>
    given.titles.find((title) => title.titleId === titleId)?.opinions?.map((one) => one.viewerId);

  it('leave for the viewer who gave them alone', () => {
    const inputs = sealAnswers(made.inputs, isSealed);
    expect(opinionsOn(inputs, 'c1')).toEqual([sam!.id]);
    expect(opinionsOn(inputs, 'f02')).toEqual([sam!.id]);
    expect(opinionsOn(inputs, 'c3')).toEqual([alex!.id, sam!.id]);
  });

  it('take a title known by nothing else with them', () => {
    const inputs = sealAnswers(made.inputs, (titleId) => hidden.has(titleId));
    expect(inputs.titles.some((title) => title.titleId === 'c1')).toBe(false);
    expect(opinionsOn(inputs, 'f02')).toEqual([]);
  });

  it('change no order of the others, and are scored alone at the end', () => {
    const changed = data(2, flipped((titleId) => hidden.has(titleId)));
    const order = (given: FullData) =>
      orderRanks({ ...given, inputs: sealAnswers(given.inputs, (titleId) => hidden.has(titleId)) }, alex!, [{ name: 'engine' }], 'all', date);
    expect(order(changed)).toEqual(order(made));
    const last = orderRanks(made, alex!, [{ name: 'engine' }], 'all', date, [(titleId) => isSealed(titleId, alex!.id)]);
    expect([...last.titles].sort()).toEqual(['c1', 'c2', 'f02']);
  });
});

it('steps back in smaller windows while enough is left behind', () => {
  const history = inputs(26, 1);
  const found = windows(history, viewers[0]!, { size: 5, behind: 10, most: Infinity });
  expect(found.map((one) => one.hidden.length)).toEqual([5, 5, 5]);
  expect(new Set(found.flatMap((one) => one.hidden)).size).toBe(15);
});
