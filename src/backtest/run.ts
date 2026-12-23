import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
  { name: 'engine' },
  { name: 'imdb_votes', rank: imdbVotes },
  { name: 'imdb_weighted_rating', rank: imdbWeightedRating },
  { name: 'tmdb_recommendations', rank: tmdbRecommendations },
];

export type Data = {
  inputs: ProfileInputs;
  /** Of every embedded title, by IMDb id */
  vectors: RankerInput['vectors'];
  ratings: RankerInput['ratings'];
  means: RankerInput['means'];
  links: RankerInput['links'];
  titles: RankerInput['titles'];
};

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

  const results = list.map(({ name, rank }) => {
    if (!rank) return { name };
    const ranked = rank(input).filter((titleId) => pool.has(titleId));
    const position = new Map(ranked.map((titleId, index) => [titleId, index + 1]));
    return { name, ranks: hidden.map((titleId) => position.get(titleId)) };
  });
  return { label, hidden, poolSize: pool.size, missing: hidden.filter((id) => !pool.has(id)).length, results };
}

type Report = ReturnType<typeof backtestViewer>;

const line = (name: string, recall: string, median: string) => `${name.padEnd(28)}${recall.padEnd(16)}${median}`;

function table({ label, hidden, poolSize, missing, results }: Report): string {
  const rows = results.map(({ name, ranks }) => {
    if (!ranks) return line(name, 'n/a', 'n/a');
    const { hits, total, recall } = recallAtK(ranks, RECALL_K);
    return line(name, `${hits}/${total} ${recall.toFixed(3)}`, String(medianRank(ranks, poolSize)));
  });
  return [
    `${label}: hidden ${hidden.length}, pool ${poolSize}, hidden outside the pool ${missing}`,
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
