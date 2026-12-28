import { assembleRows, type Row, type RowItem, splitRowId } from '../engine/rows.js';
import { type Breakdown, score } from '../engine/score.js';
import { withSettings } from './compare.js';
import type { FullData, Variant } from './full.js';
import { rowsInput } from './full-rows.js';

// SPEC §9.2: the places whose order is explained, and the titles they are chosen from
export const TOP = 20;
export const POOL = 100;

export type Part = keyof Breakdown;
type Scored = Pick<RowItem, 'titleId' | 'total' | 'breakdown'>;

// Score order: no re-rank, no caps, no exploration and no surprise
const PLAIN = { mmr_lambda: 1, cluster_cap: POOL, explore_slots: 0, surprise_days: 0, row_size: POOL, mmr_window: POOL };

const TYPES = ['movie', 'series'] as const;

/** Each film and series row as it is finished, and its first 100 titles by score, without those an earlier row holds. */
export function rowTops(data: FullData, variant: Variant, date: Date) {
  return withSettings(variant.settings ?? {}, () => {
    const input = rowsInput(data, data.inputs, variant, date);
    const rows = assembleRows(input, date);
    const placed = new Set<string>();
    const tops: { rowId: string; finished: Row['items']; ranked: RowItem[]; totals: number[][] }[] = [];
    const known = new Map(input.candidates.map((candidate) => [candidate.imdbId, candidate]));
    for (const { rowId, items } of rows) {
      const own = input.viewers.filter(({ slug }) => TYPES.some((type) => rowId === splitRowId(`for-${slug}`, type)));
      const viewers = own.length ? own : input.viewers;
      if (rowId !== 'because' && rowId !== 'picks') {
        const candidates = input.candidates.filter(({ imdbId }) => !placed.has(imdbId));
        const plain = withSettings(PLAIN, () => assembleRows({ ...input, viewers, candidates }, date));
        const ranked = plain.find((row) => row.rowId === rowId)!.items;
        const totals = ranked.map(({ titleId }) => viewers.map((viewer) => score(viewer, known.get(titleId)!, input, date).total));
        tops.push({ rowId, finished: items, ranked, totals });
      }
      for (const { titleId } of items) placed.add(titleId);
    }
    return tops;
  });
}

/**
 * What each part of the score decides among titles in score order: `order`, its share of the differences in score
 * between the first 20, and `choice`, how many of them leave when it is taken from the first 100 (SPEC §9.2).
 */
export function partShares(ranked: readonly Scored[]): Record<Part, { order: number; choice: number }> {
  const top = ranked.slice(0, TOP);
  // `learned` is left out while it weighs nothing, so that it does not count against what comes first
  const parts = (Object.keys(ranked[0]!.breakdown) as Part[]).filter(
    (part) => part !== 'learned' || ranked.some((item) => item.breakdown.learned !== 0),
  );
  const pairs = top.flatMap((one, index) => top.slice(index + 1).map((other) => [one, other] as const));
  const squares = pairs.reduce((sum, [one, other]) => sum + (one.total - other.total) ** 2, 0);
  const inTop = new Set(top.map(({ titleId }) => titleId));
  return Object.fromEntries(
    parts.map((part) => {
      const shared = pairs.reduce((sum, [a, b]) => sum + (a.breakdown[part] - b.breakdown[part]) * (a.total - b.total), 0);
      // Rounded, so that titles alike in every other part stay in their order
      const rest = new Map(ranked.map((item) => [item, Number((item.total - item.breakdown[part]).toFixed(12))]));
      const without = ranked.toSorted((a, b) => rest.get(b)! - rest.get(a)!);
      const stay = without.slice(0, TOP).filter(({ titleId }) => inTop.has(titleId)).length;
      return [part, { order: squares ? shared / squares : 0, choice: top.length - stay }];
    }),
  ) as Record<Part, { order: number; choice: number }>;
}

/** Whether taste comes first by both measures. A tie is not first. */
export function tasteLeads(shares: ReturnType<typeof partShares>): boolean {
  const { taste, ...others } = shares;
  return Object.values(others).every(({ order, choice }) => taste.order > order && taste.choice > choice);
}

/** How many of the titles each viewer scores lowest, by the viewers' order. */
export const lowestCounts = (totals: readonly (readonly number[])[]): number[] =>
  (totals[0] ?? []).map((_, viewer) => totals.filter((of) => of.every((total, other) => other === viewer || of[viewer]! < total)).length);
