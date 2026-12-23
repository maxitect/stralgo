import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Context, eligible, ruleNames } from '../engine/eligibility.js';
import { engagement } from '../engine/engagement.js';
import { buildProfile, type ProfileInputs } from '../engine/profile.js';
import {
  imdbVotes,
  imdbWeightedRating,
  tmdbRecommendations,
  type Ranker,
  type RankerInput,
} from './baselines.js';
import { medianRank, recallAtK } from './metrics.js';
import { HIDDEN_COUNT, splitHistory } from './split.js';

const RECALL_K = 100;

export const rankers: Ranker[] = [
  { name: 'engine', engine: true },
  { name: 'imdb_votes', rank: imdbVotes },
  { name: 'imdb_weighted_rating', rank: imdbWeightedRating },
  { name: 'tmdb_recommendations', rank: tmdbRecommendations },
];

export type Data = Pick<RankerInput, 'vectors' | 'ratings' | 'means' | 'links' | 'titles'> & { inputs: ProfileInputs };

/** What the viewer's row knows on the cutoff date (SPEC §6.1). Dismissals and curator picks do not exist yet. */
function eligibilityContext(data: Data, viewerId: number, visible: ProfileInputs, cutoff: Date): Context {
  return {
    viewerIds: [viewerId],
    library: new Map(
      visible.titles.flatMap(({ titleId, item, snapshots, episodes }) =>
        item ? [[titleId, engagement(item, snapshots, episodes, cutoff).kind] as const] : [],
      ),
    ),
    dismissals: [],
    seenElsewhere: visible.titles.filter((title) => title.seen.length),
    curatorPicks: new Set(),
    poolMeans: data.means,
  };
}

/** The first rule that removes each title on the cutoff date, if any. */
function eligibility(data: Data, context: Context, cutoff: Date) {
  const known = new Map(data.titles.map((title) => [title.imdbId, title]));
  return (titleId: string) =>
    eligible({ ...known.get(titleId)!, rating: data.ratings.get(titleId) }, context, cutoff).rule;
}

function backtestViewer(data: Data, viewer: ProfileInputs['viewers'][number], label: string, list: Ranker[]) {
  const { finished, split } = splitHistory(data.inputs, viewer);
  if (!split) throw new Error(`${label} has ${finished} finished titles: the backtest needs ${HIDDEN_COUNT}`);
  const { hidden, cutoff, visible } = split;

  // Everything still visible is known to the viewer: in the library, or marked as seen
  const known = new Set(visible.titles.map((title) => title.titleId));
  const inLibrary = new Set(visible.titles.flatMap(({ item }) => item?.titleId ?? []));
  // In id order, so that a ranker's ties do not depend on the order rows were read in
  const pool = new Set([...data.vectors.keys()].filter((titleId) => data.ratings.has(titleId) && !known.has(titleId)).sort());
  const input: RankerInput = {
    visible,
    profile: buildProfile(viewer, visible, cutoff),
    pool,
    vectors: data.vectors,
    ratings: data.ratings,
    means: data.means,
    links: data.links.filter((link) => inLibrary.has(link.seedTitleId)),
    titles: data.titles,
    today: cutoff,
  };

  const removedBy = eligibility(data, eligibilityContext(data, viewer.id, visible, cutoff), cutoff);
  const eligiblePool = new Set([...pool].filter((titleId) => !removedBy(titleId)));
  const hiddenRules = hidden.map(removedBy);
  const removed = ruleNames.map((name) => `${name} ${hiddenRules.filter((rule) => rule === name).length}`);

  const results = list.map(({ name, engine, rank }) => {
    if (!rank) return { name };
    const candidates = engine ? eligiblePool : pool;
    const ranked = rank({ ...input, pool: candidates }).filter((titleId) => candidates.has(titleId));
    const position = new Map(ranked.map((titleId, index) => [titleId, index + 1]));
    return { name, ranks: hidden.map((titleId) => position.get(titleId)) };
  });
  const missing = hidden.filter((id) => !pool.has(id)).length;
  return { label, hidden, poolSize: pool.size, missing, removed, results };
}

type Report = ReturnType<typeof backtestViewer>;

const line = (name: string, recall: string, median: string) => `${name.padEnd(28)}${recall.padEnd(16)}${median}`;

function table({ label, hidden, poolSize, missing, removed, results }: Report): string {
  const rows = results.map(({ name, ranks }) => {
    if (!ranks) return line(name, 'n/a', 'n/a');
    const { hits, total, recall } = recallAtK(ranks, RECALL_K);
    return line(name, `${hits}/${total} ${recall.toFixed(3)}`, String(medianRank(ranks, poolSize)));
  });
  return [
    `${label}: hidden ${hidden.length}, pool ${poolSize}, hidden outside the pool ${missing}, ` +
      `hidden removed by ${removed.join(', ')}`,
    line('ranker', `recall@${RECALL_K}`, 'median rank'),
    ...rows,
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
    backtestViewer(data, viewer, anonymise ? `viewer-${index + 1}` : viewer.slug, list),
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
