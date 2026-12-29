import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { diversify } from '../engine/diversity.js';
import { type Context, eligible, ruleNames } from '../engine/eligibility.js';
import { params } from '../engine/params.js';
import { type LearnedOf, viewerLearned } from '../engine/learned.js';
import { peopleAffinity, viewerPeople } from '../engine/people.js';
import { buildProfile, type ProfileInputs, titleEngagement } from '../engine/profile.js';
import { score, viewerTaste } from '../engine/score.js';
import { viewerConcepts } from '../engine/tastes.js';
import {
  imdbVotes,
  imdbWeightedRating,
  tmdbRecommendations,
  type Ranker,
  type RankerInput,
} from './baselines.js';
import { meanSimilarity, medianRank, recallAtK } from './metrics.js';
import { holdOut, orderedPairs, pairOrder, voteBands } from './opinion-order.js';
import { HIDDEN_COUNT, splitHistory } from './split.js';

export const RECALL_K = 100;

// SPEC §6.4, with no curator pick and no decay
/** The scores of the pool from all that no weight and no learner changes, for a caller that tries several. */
export function scorer(
  { profile, pool, ratings, means, titles, credits, library, tastes, today }: RankerInput,
  taste: ReturnType<typeof viewerTaste>,
) {
  // People are learned from the history before the cutoff alone. What the viewer said of people and concepts is
  // a stated wish, so it holds whenever it was said
  const { loved = [], less = [], concepts = [], byConcept = new Map() } = tastes ?? {};
  const viewer = {
    taste,
    people: viewerPeople(peopleAffinity(profile, credits, loved, less), credits),
    concepts: viewerConcepts(concepts, byConcept),
  };
  const known = new Map(titles.map((title) => [title.imdbId, title]));
  const candidates = [...pool].map((titleId) => [titleId, { ...known.get(titleId)!, rating: ratings.get(titleId) }] as const);
  return (learned?: ReadonlyMap<string, number>): Map<string, number> => {
    const scored = { ...viewer, learned };
    return new Map(
      candidates.map(([titleId, candidate]) => [titleId, score(scored, candidate, { library, poolMeans: means }, today).total]),
    );
  };
}

export function totalsOf(
  input: RankerInput,
  likeNeighbours?: number,
  taste = viewerTaste(input.profile, input.vectors, input.pool, likeNeighbours),
  learnedOf: LearnedOf = viewerLearned,
): Map<string, number> {
  return scorer(input, taste)(params.w_learned === 0 ? undefined : learnedOf(input.profile, input.vectors, input.pool));
}

/** The ids best first, the head re-ranked as a row is (SPEC §6.7) unless `rerank` is off. */
export function ranking(input: RankerInput, ids: Iterable<string>, totals: ReadonlyMap<string, number>, rerank = true) {
  const ranked = [...ids].sort((a, b) => totals.get(b)! - totals.get(a)!);
  if (!rerank) return ranked;
  const head = diversify(
    ranked.slice(0, params.mmr_window).map((titleId) => ({ titleId, total: totals.get(titleId)! })),
    input.vectors,
    input.profile.clusters,
    // A row holds one type, so no type floor applies
    () => 'movie',
    params.mmr_window,
  );
  return [...head.map(({ titleId }) => titleId), ...ranked.slice(head.length)];
}

export const byScore =
  (likeNeighbours?: number, rerank = true) =>
  (input: RankerInput) =>
    ranking(input, input.pool, totalsOf(input, likeNeighbours), rerank);

export const rankers: Ranker[] = [
  { name: 'engine', engine: true, rank: byScore() },
  // The same before the re-rank
  { name: 'engine_score_order', engine: true, rank: byScore(undefined, false) },
  // The same with more of the history behind each score (SPEC §6.2)
  { name: 'engine_like_5', engine: true, rank: byScore(5) },
  { name: 'engine_like_20', engine: true, rank: byScore(20) },
  { name: 'engine_like_all', engine: true, rank: byScore(Infinity) },
  { name: 'imdb_votes', rank: imdbVotes },
  { name: 'imdb_weighted_rating', rank: imdbWeightedRating },
  { name: 'tmdb_recommendations', rank: tmdbRecommendations },
];

export type Data = Pick<RankerInput, 'vectors' | 'ratings' | 'means' | 'links' | 'titles' | 'credits'> & {
  inputs: ProfileInputs;
  /** What each viewer said of people and concepts, by viewer id. */
  tastes?: ReadonlyMap<number, NonNullable<RankerInput['tastes']>>;
};

/** What the viewer's row knows on the cutoff date (SPEC §6.1). "Not for us" never holds for one viewer's row; curator picks are not read. */
export function eligibilityContext(data: Data, viewerId: number, visible: ProfileInputs, cutoff: Date): Context {
  return {
    viewerIds: [viewerId],
    library: new Map(
      visible.titles.flatMap(({ item, ...title }) =>
        item ? [[title.titleId, titleEngagement({ ...title, item }, cutoff).kind] as const] : [],
      ),
    ),
    dismissals: [],
    // No taste is read: the backtest ranks from the history alone
    never: new Map(),
    seenElsewhere: visible.titles.filter((title) => title.seen.length),
    opinions: visible.titles.flatMap(({ titleId, opinions = [] }) => opinions.map((one) => ({ ...one, titleId }))),
    curatorPicks: new Set(),
    cooling: new Set(),
    poolMeans: data.means,
  };
}

/** The first rule that removes each title on the cutoff date, if any. */
export function eligibility(data: Data, context: Context, cutoff: Date) {
  const known = new Map(data.titles.map((title) => [title.imdbId, title]));
  return (titleId: string) =>
    eligible({ ...known.get(titleId)!, rating: data.ratings.get(titleId) }, context, cutoff).rule;
}

type Viewer = ProfileInputs['viewers'][number];

/** What a ranker is given for the viewer: the visible history, and every candidate it does not hold. */
export function rankerInput(data: Data, viewer: Viewer, visible: ProfileInputs, today: Date): RankerInput {
  // Everything still visible is known to the viewer: in the library, marked as seen, or answered
  const known = new Set(visible.titles.map((title) => title.titleId));
  const inLibrary = new Set(visible.titles.flatMap(({ item }) => item?.titleId ?? []));
  // In id order, so that a ranker's ties do not depend on the order rows were read in
  const pool = new Set([...data.vectors.keys()].filter((titleId) => data.ratings.has(titleId) && !known.has(titleId)).sort());
  return {
    library: eligibilityContext(data, viewer.id, visible, today).library,
    visible,
    profile: buildProfile(viewer, visible, today),
    pool,
    vectors: data.vectors,
    ratings: data.ratings,
    means: data.means,
    links: data.links.filter((link) => inLibrary.has(link.seedTitleId)),
    titles: data.titles,
    credits: data.credits,
    tastes: data.tastes?.get(viewer.id),
    today,
  };
}

/** The place of each candidate the ranker lists, 1 first. */
export function positions(rank: NonNullable<Ranker['rank']>, input: RankerInput) {
  const ranked = rank(input).filter((titleId) => input.pool.has(titleId));
  return new Map(ranked.map((titleId, index) => [titleId, index + 1]));
}

/** SPEC §9.2: how well each ranker orders the answers the profile was built without. */
function opinionOrder(data: Data, viewer: Viewer, list: Ranker[], today: Date) {
  const { answered, held, visible } = holdOut(data.inputs, viewer.id);
  const input = rankerInput(data, viewer, visible, today);
  // No ranker can place a title outside the pool, so it makes no pair
  const placeable = held.filter(({ titleId }) => input.pool.has(titleId));
  const pairs = orderedPairs(placeable);
  const bands = voteBands(
    placeable.map(({ titleId }) => titleId),
    data.ratings,
  );
  const results = list.map(({ name, rank }) => {
    // With no pair there is nothing to order, and the ranker is not run
    const ranked = rank && pairs.liked.length + pairs.favourite.length ? positions(rank, input) : undefined;
    return {
      name,
      liked: ranked && pairOrder(pairs.liked, ranked),
      favourite: ranked && pairOrder(pairs.favourite, ranked),
      likedAlike: ranked && pairOrder(pairs.liked.filter(bands.alike), ranked),
      favouriteAlike: ranked && pairOrder(pairs.favourite.filter(bands.alike), ranked),
    };
  });
  return { answered, held: held.length, outside: held.length - placeable.length, pairs, results };
}

function backtestViewer(data: Data, viewer: Viewer, label: string, list: Ranker[], today: Date) {
  const { finished, split } = splitHistory(data.inputs, viewer);
  if (!split) throw new Error(`${label} has ${finished} finished titles: the backtest needs ${HIDDEN_COUNT}`);
  const { hidden, cutoff, visible } = split;
  const input = rankerInput(data, viewer, visible, cutoff);
  const { pool } = input;

  const removedBy = eligibility(data, eligibilityContext(data, viewer.id, visible, cutoff), cutoff);
  const eligiblePool = new Set([...pool].filter((titleId) => !removedBy(titleId)));
  const hiddenRules = hidden.map(removedBy);
  const removed = ruleNames.map((name) => `${name} ${hiddenRules.filter((rule) => rule === name).length}`);

  const results = list.map(({ name, engine, rank }) => {
    if (!rank) return { name };
    const candidates = engine ? eligiblePool : pool;
    const position = positions(rank, { ...input, pool: candidates });
    // `position` lists the candidates in rank order
    const top = [...position.keys()].slice(0, params.cap_top_n).map((titleId) => data.vectors.get(titleId)!);
    return { name, ranks: hidden.map((titleId) => position.get(titleId)), similarity: meanSimilarity(top) };
  });
  const missing = hidden.filter((id) => !pool.has(id)).length;
  const order = opinionOrder(data, viewer, list, today);
  return { label, hidden, poolSize: pool.size, missing, removed, results, order };
}

type Report = ReturnType<typeof backtestViewer>;

const line = (name: string, recall: string, median: string) => `${name.padEnd(28)}${recall.padEnd(16)}${median}`;

function orderTable({ answered, held, outside, pairs, results }: Report['order']): string[] {
  const share = (value: number | undefined) => value?.toFixed(3) ?? 'n/a';
  return [
    `opinion order: ${held} of ${answered} answers held out, ${outside} of them outside the pool; pairs: ` +
      `liked over disliked ${pairs.liked.length}, favourite over liked ${pairs.favourite.length}`,
    'pairs of two titles with similar votes only',
    line('ranker', 'liked/disliked', 'favourite/liked'),
    ...results.map(({ name, likedAlike, favouriteAlike }) => line(name, share(likedAlike), share(favouriteAlike))),
    'all pairs',
    line('ranker', 'liked/disliked', 'favourite/liked'),
    ...results.map(({ name, liked, favourite }) => line(name, share(liked), share(favourite))),
  ];
}

function table({ label, hidden, poolSize, missing, removed, results, order }: Report): string {
  const rows = results.map(({ name, ranks }) => {
    if (!ranks) return line(name, 'n/a', 'n/a');
    const { hits, total, recall } = recallAtK(ranks, RECALL_K);
    return line(name, `${hits}/${total} ${recall.toFixed(3)}`, String(medianRank(ranks, poolSize)));
  });
  const similarity = (name: string) =>
    results.find((result) => result.name === name)?.similarity?.toFixed(3);
  const [before, after] = [similarity('engine_score_order'), similarity('engine')];
  return [
    `${label}: hidden ${hidden.length}, pool ${poolSize}, hidden outside the pool ${missing}, ` +
      `hidden removed by ${removed.join(', ')}`,
    line('ranker', `recall@${RECALL_K}`, 'median rank'),
    ...rows,
    ...(before && after ? [`engine top 10, mean pairwise cosine: ${before} before the re-rank, ${after} after`] : []),
    ...orderTable(order),
  ].join('\n');
}

function detail({ label, hidden, results }: Report, names: Map<string, string>): string {
  const row = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return [
    `## ${label}`,
    '',
    row(['title', ...results.map((result) => result.name)]),
    row(['---', ...results.map(() => '---')]),
    ...hidden.map((titleId, index) =>
      row([
        (names.get(titleId) ?? titleId).replaceAll('|', '\\|'),
        ...results.map(({ ranks }) => (ranks ? String(ranks[index] ?? 'unranked') : 'n/a')),
      ]),
    ),
  ].join('\n');
}

/**
 * Runs every ranker for every viewer and returns the printed report, which names no title. With `detailDir`, also
 * writes each hidden title's rank per ranker to `<detailDir>/<date>.md`.
 */
export function backtest(
  data: Data,
  {
    anonymise = false,
    detailDir,
    date,
    rankers: list = rankers,
  }: { anonymise?: boolean; detailDir?: string; date: Date; rankers?: Ranker[] },
): string {
  const reports = data.inputs.viewers.map((viewer, index) =>
    backtestViewer(data, viewer, anonymise ? `viewer-${index + 1}` : viewer.slug, list, date),
  );
  if (detailDir) {
    const names = new Map(data.titles.map((title) => [title.imdbId, title.name]));
    mkdirSync(detailDir, { recursive: true });
    writeFileSync(
      join(detailDir, `${date.toISOString().slice(0, 10)}.md`),
      `${reports.map((report) => detail(report, names)).join('\n\n')}\n`,
    );
  }
  return reports.map(table).join('\n\n');
}
