import { seeded } from '../engine/clusters.js';
import { concepts as conceptList } from '../engine/concepts.js';
import type { Context } from '../engine/eligibility.js';
import { learnedPeople } from '../engine/people.js';
import { answer, buildProfile, type ProfileInputs } from '../engine/profile.js';
import type { Version } from '../engine/scales.js';
import type { ViewerTaste } from '../engine/score.js';
import { hash } from '../engine/rotation.js';
import type { RankerInput } from './baselines.js';
import { imdbVotes, imdbWeightedRating, tmdbRecommendations } from './baselines.js';
import { cell, estimate, type Figure, type Settings, withSettings } from './compare.js';
import { medianRank } from './metrics.js';
import { type Held, holdOut, MIN_PAIRS, orderedPairs, pairScore, voteBands } from './opinion-order.js';
import { type Data, eligibility, eligibilityContext, positions, rankerInput, ranking, RECALL_K, totalsOf } from './run.js';
import { type Phase, scoredFolds, windows } from './splits.js';

export type FullData = Data & {
  /** The titles of every concept, for the tastes that are sampled. */
  byConcept: ReadonlyMap<string, ReadonlySet<string>>;
  dismissals: Context['dismissals'];
  never: Context['never'];
};

export type Viewer = ProfileInputs['viewers'][number];
type Type = Data['titles'][number]['type'];
type Tastes = NonNullable<RankerInput['tastes']>;

const TYPES = ['movie', 'series'] as const;

/** Another way of building one viewer's taste for the candidates, in place of the engine's (SPEC §9.2). */
export type TasteBuilder = (
  given: Pick<RankerInput, 'visible' | 'profile' | 'vectors' | 'today'> & { viewer: Viewer },
  candidateIds: Iterable<string>,
) => ViewerTaste;

/** One way of running the engine. All but the profile and the settings is the same for every variant. */
export type Variant = {
  name: string;
  settings?: Settings;
  /** `false` leaves the diversity re-rank out. */
  rerank?: boolean;
  /** What the profile is built from, out of the visible history. */
  profile?: (visible: ProfileInputs, viewer: Viewer, date: Date) => ProfileInputs;
  /** Which draw of the sampled tastes the engine reads. Without one, those stored. */
  draw?: number;
  /** Changes what the viewer stated. `judged` are the titles the variant is scored on. */
  tastes?: (stated: Tastes, judged: ReadonlySet<string>, data: FullData) => Tastes;
  /** `false` lets the rows hold what a viewer refused. */
  never?: false;
  /** A second profile: each candidate scores the mean of its score under it and under the variant's own. */
  blend?: Variant['profile'];
  /** Another taste, from the variant's own profile. */
  taste?: TasteBuilder;
  /** Another learner of the `learned` part, called where `w_learned` is above 0. */
  learned?: Version['learned'];
  /** A baseline in place of the engine. */
  baseline?: (input: RankerInput) => string[];
};

// Tastes sampled from the history, as no export of them exists (SPEC §9.2)
const SAMPLE_PICKS = 3;
const SAMPLE_POOL = 6;
const MIN_LIKED_OF_CONCEPT = 5;
const MIN_POOL_OF_CONCEPT = 200;

function pick<T>(likeliest: readonly T[], draw: number, seed: string): T[] {
  if (draw === 1) return likeliest.slice(0, SAMPLE_PICKS);
  const random = seeded(hash(`${seed}:${draw}`));
  const left = likeliest.slice(0, SAMPLE_POOL);
  return Array.from({ length: Math.min(SAMPLE_PICKS, left.length) }, () => left.splice(Math.floor(random() * left.length), 1)[0]!);
}

/** Loved and `less` concepts and people a viewer with this history might have answered. */
export function sampleTastes(
  data: FullData,
  profile: ReturnType<typeof buildProfile>,
  draw: number,
  seed: string,
): Tastes {
  const liked = profile.exemplars.map((entry) => entry.titleId);
  const lifts = conceptList.map(({ slug }) => {
    const members = data.byConcept.get(slug) ?? new Set<string>();
    const count = liked.filter((titleId) => members.has(titleId)).length;
    return { slug, count, size: members.size, lift: members.size ? count / liked.length / (members.size / data.vectors.size) : 0 };
  });
  const loved = lifts.filter((one) => one.count >= MIN_LIKED_OF_CONCEPT).sort((a, b) => b.lift - a.lift);
  const less = lifts.filter((one) => one.size >= MIN_POOL_OF_CONCEPT).sort((a, b) => a.lift - b.lift);
  const favourite = learnedPeople(profile, data.credits).map((person) => ({ personId: person.personId, answer: 'love' as const }));
  const disliked = new Set(profile.antiExemplars.map((entry) => entry.titleId));
  const inLiked = new Set(liked);
  const unwanted = [...Map.groupBy(data.credits.filter((c) => disliked.has(c.titleId)), (c) => c.personId)]
    .filter(([, credits]) => !credits.some((c) => inLiked.has(c.titleId)))
    .sort(([a, one], [b, other]) => other.length - one.length || a - b)
    .map(([personId]) => ({ personId }));
  return {
    loved: pick(favourite, draw, `${seed}:loved`),
    less: pick(unwanted, draw, `${seed}:less`),
    concepts: [
      ...pick(loved, draw, `${seed}:love`).map(({ slug }) => ({ concept: slug, answer: 'love' as const })),
      ...pick(less, draw, `${seed}:less-concept`).map(({ slug }) => ({ concept: slug, answer: 'less' as const })),
    ],
    byConcept: data.byConcept,
  };
}

/** What a variant ranks from: the pool of the visible history, the profile of what the variant reads. */
export function variantInput(
  data: FullData,
  viewer: Viewer,
  visible: ProfileInputs,
  variant: Variant,
  date: Date,
  judged: readonly string[],
) {
  const input = rankerInput(data, viewer, visible, date);
  const history = variant.profile?.(visible, viewer, date) ?? visible;
  const profile = history === visible ? input.profile : buildProfile(viewer, history, date);
  const stated = variant.draw ? sampleTastes(data, profile, variant.draw, `${viewer.id}`) : input.tastes;
  const tastes = stated && variant.tastes ? variant.tastes(stated, new Set(judged), data) : stated;
  const second = variant.blend && buildProfile(viewer, variant.blend(visible, viewer, date), date);
  return { ...input, viewer, profile, tastes, second };
}

/** The whole ranking of the pool, and that of each type on its own. */
function rankings(input: RankerInput & { viewer: Viewer; second?: RankerInput['profile'] }, variant: Variant, pool: readonly string[]) {
  const types = new Map(input.titles.map((title) => [title.imdbId, title.type]));
  const place = (ids: readonly string[]) => new Map(ids.map((titleId, index) => [titleId, index + 1]));
  if (variant.baseline) {
    const set = new Set(pool);
    const ranked = variant.baseline({ ...input, pool: set }).filter((titleId) => set.has(titleId));
    return { all: place(ranked), typed: TYPES.map((type) => place(ranked.filter((id) => types.get(id) === type))) };
  }
  let totals = totalsOf({ ...input, pool: new Set(pool) }, undefined, variant.taste?.(input, pool), variant.learned);
  if (input.second) {
    const other = totalsOf({ ...input, pool: new Set(pool), profile: input.second }, undefined, undefined, variant.learned);
    totals = new Map([...totals].map(([titleId, total]) => [titleId, (total + other.get(titleId)!) / 2]));
  }
  const of = (ids: readonly string[]) => place(ranking(input, ids, totals, variant.rerank));
  return { all: of(pool), typed: TYPES.map((type) => of(pool.filter((id) => types.get(id) === type))) };
}

export type Hidden = { titleId: string; type: Type; rank?: number; typeRank?: number; poolSize: number };

/** Every window's hidden titles with their places among the eligible candidates. */
export function hiddenRanks(data: FullData, viewer: Viewer, variant: Variant, splits = windows(data.inputs, viewer)): Hidden[] {
  const types = new Map(data.titles.map((title) => [title.imdbId, title.type]));
  return splits.flatMap(({ hidden, cutoff, visible }) =>
    withSettings(variant.settings ?? {}, () => {
      const input = variantInput(data, viewer, visible, variant, cutoff, hidden);
      const removedBy = eligibility(data, eligibilityContext(data, viewer.id, visible, cutoff), cutoff);
      const pool = [...input.pool].filter((titleId) => !removedBy(titleId));
      const { all, typed } = rankings(input, variant, pool);
      return hidden.map((titleId) => {
        const type = types.get(titleId)!;
        return { titleId, type, rank: all.get(titleId), typeRank: typed[TYPES.indexOf(type)]!.get(titleId), poolSize: input.pool.size };
      });
    }),
  );
}

type Placed = { titleId: string; kind: 'liked' | 'favourite'; pair: readonly [string, string] };

/**
 * The pairs of the held out answers of the phase's quarters and each variant's places for them, over the whole pool,
 * as opinion order reads it. `found` is the held out liked titles in the first 100.
 */
export function orderRanks(
  data: FullData,
  viewer: Viewer,
  variants: readonly Variant[],
  phase: Phase,
  date: Date,
  parts: readonly Held[] = scoredFolds(phase),
) {
  const pairs: (Placed & { scores: number[] })[] = [];
  const titles: string[] = [];
  const found: boolean[][] = variants.map(() => []);
  for (const part of parts) {
    const { held, visible } = holdOut(data.inputs, viewer.id, part);
    const { pool } = rankerInput(data, viewer, visible, date);
    const placeable = held.filter(({ titleId }) => pool.has(titleId));
    const judged = placeable.map(({ titleId }) => titleId);
    titles.push(...judged);
    const placed = variants.map((variant) =>
      withSettings(variant.settings ?? {}, () => {
        const input = variantInput(data, viewer, visible, variant, date, judged);
        return positions(({ pool }) => [...rankings(input, variant, [...pool]).all.keys()], input);
      }),
    );
    for (const { titleId, opinion } of placeable) {
      if (opinion !== 'favourite' && opinion !== 'loved' && opinion !== 'liked') continue;
      placed.forEach((one, index) => found[index]!.push((one.get(titleId) ?? Infinity) <= RECALL_K));
    }
    for (const [kind, list] of Object.entries(orderedPairs(placeable))) {
      for (const pair of list) {
        pairs.push({ titleId: pair[0], kind: kind as Placed['kind'], pair, scores: placed.map((one) => pairScore(pair, one)) });
      }
    }
  }
  return { pairs, titles, found };
}

type Order = ReturnType<typeof orderRanks>;

/** The share of the pairs in order, of one variant against the first. */
function orderFigure(name: string, titles: string[], pairs: Order['pairs'], index: number): Figure {
  if (pairs.length < MIN_PAIRS) return { name };
  const at = new Map(titles.map((titleId, i) => [titleId, i]));
  const rows = pairs.map(({ pair: [above, below], scores }) => ({ a: at.get(above)!, b: at.get(below)!, scores }));
  return estimate(name, titles.length, (drawn) => {
    let [total, base, other] = [0, 0, 0];
    for (const { a, b, scores } of rows) {
      const weight = drawn[a]! * drawn[b]!;
      total += weight;
      base += weight * scores[0]!;
      other += weight * scores[index]!;
    }
    return [base / total, other / total];
  });
}

export function orderFigures(data: FullData, order: Order, index: number): Figure[] {
  const types = new Map(data.titles.map((title) => [title.imdbId, title.type]));
  const bands = voteBands(order.titles, data.ratings);
  const kind = (wanted: Placed['kind']) => order.pairs.filter((one) => one.kind === wanted);
  const ofType = (type: Type) => kind('liked').filter(({ pair }) => pair.every((id) => types.get(id) === type));
  const figure = (name: string, pairs: Order['pairs']) => orderFigure(name, order.titles, pairs, index);
  return [
    figure('liked/disliked', kind('liked')),
    figure('liked/disliked films', ofType('movie')),
    figure('liked/disliked series', ofType('series')),
    figure('liked/disliked, like votes', kind('liked').filter(({ pair }) => bands.alike(pair))),
    figure('favourite/liked', kind('favourite')),
  ];
}

const inTop = (rank: number | undefined) => rank !== undefined && rank <= RECALL_K;

/** recall@100 and median rank of a variant against the base, over the same hidden titles. */
export function recallFigures(base: readonly Hidden[], other: readonly Hidden[]) {
  const figure = (name: string, chosen: number[], of: (hidden: Hidden[]) => number): Figure =>
    chosen.length
      ? estimate(name, chosen.length, (drawn) => {
          const [a, b] = [base, other].map((side) =>
            of(chosen.flatMap((index, at) => Array<Hidden>(drawn[at]!).fill(side[index]!))),
          );
          return [a!, b!];
        })
      : { name };
  const share = (ranks: (number | undefined)[]) => ranks.filter(inTop).length / ranks.length;
  const median = (ranks: (number | undefined)[]) => medianRank(ranks, base[0]!.poolSize);
  const all = base.map((_, index) => index);
  const figures = [
    figure('recall@100', all, (side) => share(side.map((one) => one.rank))),
    figure('median rank', all, (side) => median(side.map((one) => one.rank))),
    ...TYPES.flatMap((type) => {
      const chosen = all.filter((index) => base[index]!.type === type);
      const label = type === 'movie' ? 'films' : 'series';
      return [
        figure(`recall@100 ${label}`, chosen, (side) => share(side.map((one) => one.typeRank))),
        figure(`median rank ${label}`, chosen, (side) => median(side.map((one) => one.typeRank))),
      ];
    }),
  ];
  const moved = (key: 'rank' | 'typeRank') => ({
    gained: all.filter((i) => inTop(other[i]![key]) && !inTop(base[i]![key])).length,
    lost: all.filter((i) => inTop(base[i]![key]) && !inTop(other[i]![key])).length,
  });
  const hits = (side: readonly Hidden[]) => side.filter((one) => inTop(one.rank)).length;
  return { figures, ...moved('rank'), typed: moved('typeRank'), hits: [hits(base), hits(other)] as const, hidden: base.length };
}

const line = (name: string, ...cells: string[]) => name.padEnd(30) + cells.map((one) => one.padEnd(26)).join('').trimEnd();

const figureLine = ({ name, base, other, difference }: Figure) => {
  const digits = name.startsWith('median') ? 0 : 3;
  return line(name, cell(base, digits), cell(other, digits), cell(difference, digits, true));
};

/** Every variant against the first, for each viewer. */
export function compareTable(
  data: FullData,
  title: string,
  variants: readonly Variant[],
  { phase, date, order = true }: { phase: Phase; date: Date; order?: boolean },
): string {
  const [base, ...others] = variants;
  const blocks = data.inputs.viewers.map((viewer, i) => {
    // The sealed quarter is of the answers alone: the hidden titles have been looked at already
    const recall = phase === 'open' ? variants.map((variant) => hiddenRanks(data, viewer, variant)) : undefined;
    const ordered = order ? orderRanks(data, viewer, variants, phase, date) : undefined;
    return others.map((other, at) => {
      const lines = [`viewer-${i + 1}: ${other.name} against ${base!.name}`];
      if (recall) {
        const { figures, gained, lost, typed, hits, hidden } = recallFigures(recall[0]!, recall[at + 1]!);
        lines.push(
          `hits ${hits[0]} and ${hits[1]} of ${hidden}; top 100: ${gained} gained, ${lost} lost; by type: ${typed.gained} gained, ${typed.lost} lost`,
          ...figures.map(figureLine),
        );
      }
      if (ordered) {
        const count = (found: boolean[]) => found.filter(Boolean).length;
        lines.push(
          `held out: ${ordered.titles.length} answers; liked found in the top 100: ${count(ordered.found[0]!)} and ` +
            `${count(ordered.found[at + 1]!)} of ${ordered.found[0]!.length}`,
          ...orderFigures(data, ordered, at + 1).map(figureLine),
        );
      }
      return lines.join('\n');
    });
  });
  return [`### ${title}`, line('figure', base!.name, 'other', 'difference'), ...blocks.flat()].join('\n\n');
}

export const baselines: Variant[] = [
  { name: 'imdb_votes', baseline: imdbVotes },
  { name: 'imdb_weighted_rating', baseline: imdbWeightedRating },
  { name: 'tmdb_recommendations', baseline: tmdbRecommendations },
];

type Title = ProfileInputs['titles'][number];

type Opinion = NonNullable<Title['opinions']>[number];

/** The history with each of the viewer's answers changed or, where `change` returns nothing, left out. */
function answers(change: (title: Title, given: Opinion) => Opinion | undefined) {
  return (visible: ProfileInputs, viewer: Viewer): ProfileInputs => ({
    ...visible,
    titles: visible.titles.map((title) => ({
      ...title,
      opinions: title.opinions?.flatMap((one) => (one.viewerId === viewer.id ? (change(title, one) ?? []) : [one])),
    })),
  });
}

const NEGATIVE = new Set(['disliked', 'not_interested']);
const POSITIVE = new Set(['favourite', 'loved', 'liked', 'interested']);

export const noAnswers: Variant = { name: 'no answers', profile: answers(() => undefined) };

/** Takes away a part of the viewer's liked answers on titles that were never played. */
function without(name: string, data: FullData, chosen: (rank: number, count: number, titleId: string) => boolean): Variant {
  return {
    name,
    profile: (visible, viewer) => {
      const added = visible.titles
        .filter((title) => !title.item && POSITIVE.has(answer(title, viewer.id)?.opinion ?? ''))
        .map((title) => title.titleId)
        .sort((a, b) => (data.ratings.get(b)?.voteCount ?? 0) - (data.ratings.get(a)?.voteCount ?? 0) || a.localeCompare(b));
      const dropped = new Set(added.filter((titleId, rank) => chosen(rank, added.length, titleId)));
      return answers((title, given) => (dropped.has(title.titleId) ? undefined : given))(visible, viewer);
    },
  };
}

/** Each suspected cause of the lost recall, as all the answers with that one thing taken away (SPEC §9.2). */
export function causes(data: FullData): Variant[] {
  return [
    { name: 'no disliked answers', profile: answers((_, one) => (NEGATIVE.has(one.opinion) ? undefined : one)) },
    { name: 'no liked answers', profile: answers((_, one) => (POSITIVE.has(one.opinion) ? undefined : one)) },
    { name: 'anti_weight 0', settings: { anti_weight: 0 } },
    { name: 'library answers only', profile: answers((title, one) => (title.item ? one : undefined)) },
    { name: 'other answers only', profile: answers((title, one) => (title.item ? undefined : one)) },
    without('less the well known half', data, (rank, count) => rank < count / 2),
    without('less the lesser known half', data, (rank, count) => rank >= count / 2),
    without('less a random half', data, (_, __, titleId) => hash(`half:${titleId}`) % 2 === 0),
    { name: 'like_neighbours 40', settings: { like_neighbours: 40 } },
    { name: 'opinion_liked 0.25', settings: { opinion_liked: 0.25 } },
    { name: 'favourite weight 1', settings: { opinion_favourite_weight: 1 } },
    { name: 'opinion_interested 0', settings: { opinion_interested: 0 } },
    {
      name: 'answers dated at the watch',
      profile: answers((title, one) =>
        title.item ? { ...one, updatedAt: title.item.lastWatched ?? title.item.mtime } : one,
      ),
    },
  ];
}

const played: NonNullable<Variant['profile']> = answers((title, one) =>
  !title.item && POSITIVE.has(one.opinion) ? undefined : one,
);

/** The candidate fix of the lost recall (SPEC §9.2). */
export const fixes: Variant[] = [
  { name: 'played', profile: played },
  { name: 'blend', blend: played },
];

/** The causes that take answers away, by name, with which answers each takes. */
export const removals: Record<string, (title: Title, given: Opinion) => boolean> = {
  'no liked answers': (_, one) => POSITIVE.has(one.opinion),
  'library answers only': (title) => !title.item,
};

/** The control of a removal: as many of the viewer's answers, taken at random (SPEC §9.2). */
export function control(name: keyof typeof removals, draw: number): Variant {
  return {
    name: `as many as ${name}, at random, draw ${draw}`,
    profile: (visible, viewer) => {
      const own = visible.titles.flatMap((title) =>
        (title.opinions ?? []).filter((one) => one.viewerId === viewer.id && one.opinion !== 'skip').map((one) => ({ title, one })),
      );
      const count = own.filter(({ title, one }) => removals[name]!(title, one)).length;
      const dropped = new Set(
        own
          .map(({ title }) => title.titleId)
          .sort((a, b) => hash(`${draw}:${a}`) - hash(`${draw}:${b}`) || a.localeCompare(b))
          .slice(0, count),
      );
      return answers((title, one) => (dropped.has(title.titleId) ? undefined : one))(visible, viewer);
    },
  };
}

export const parts = {
  plain: [
    { name: 'no taste', settings: { w_taste: 0 } },
    { name: 'no dislikes', settings: { anti_weight: 0 } },
    { name: 'no quality', settings: { w_quality: 0 } },
    { name: 'no freshness', settings: { w_fresh: 0 } },
    { name: 'no diversity', rerank: false, settings: { mmr_lambda: 1, cluster_cap: 1000 } },
  ] satisfies Variant[],
  tasted: [
    { name: 'no people', draw: 1, settings: { w_people: 0 } },
    { name: 'no concepts', draw: 1, settings: { w_concept: 0 } },
  ] satisfies Variant[],
};

/** The stored tastes with a part taken away or weighed less (SPEC §9.2). */
export const stored = {
  recall: [
    { name: 'no tastes', tastes: (stated) => ({ ...stated, loved: [], less: [], concepts: [] }) },
    {
      name: 'no loved person of a judged title',
      tastes: (stated, judged, { credits }) => {
        const theirs = new Set(credits.filter((credit) => judged.has(credit.titleId)).map((credit) => credit.personId));
        return { ...stated, loved: stated.loved.filter((one) => !theirs.has(one.personId)) };
      },
    },
  ] as Variant[],
  both: [
    { name: 'no people', settings: { w_people: 0 } },
    { name: 'no concepts', settings: { w_concept: 0 } },
    {
      name: 'no less',
      tastes: (stated) => ({ ...stated, less: [], concepts: stated.concepts.filter((one) => one.answer !== 'less') }),
    },
    { name: 'w_people 0.05', settings: { w_people: 0.05 } },
    { name: 'w_people 0.1', settings: { w_people: 0.1 } },
  ] as Variant[],
  rows: [{ name: 'no never', never: false }] as Variant[],
};

/** The share of confirmed labels replaced by another audience, chosen by `draw`. */
export function wrongLabels(share: number, draw: number): Variant {
  return {
    name: `${share * 100}% wrong labels, draw ${draw}`,
    profile: (visible) => {
      const ids = visible.viewers.map((viewer) => viewer.id);
      const groups = ids.length > 1 ? [...ids.map((id) => [id]), ids] : [ids];
      return {
        ...visible,
        titles: visible.titles.map((title) => {
          const { audience, titleId } = title;
          if (!audience || audience.source === 'guess') return title;
          const random = seeded(hash(`${draw}:${titleId}`));
          if (random() >= share) return title;
          const others = groups.filter((group) => group.join() !== [...audience.viewerIds].join());
          const viewerIds = others[Math.floor(random() * others.length)] ?? ids;
          return { ...title, audience: { ...audience, viewerIds } };
        }),
      };
    },
  };
}
