import type { Finding } from '../db/strategies.js';
import type { compareAll } from './compare.js';
import type { Data } from './run.js';

const MEASURES: Record<string, Finding['figures'][number]['measure']> = {
  'recall@100': 'recall_15',
  'mean log2 rank': 'log_rank_15',
  'liked/disliked': 'order',
  'liked/disliked, like votes': 'order_like_votes',
};

/** What the comparison of the backtest hands to the system admin (SPEC §9.8): its first side stands for the engine. */
export const handedIn = (data: Pick<Data, 'inputs'>, compared: ReturnType<typeof compareAll>): Finding[] =>
  compared.map(({ viewer, hidden, figures }) => ({
    viewerId: viewer.id,
    answers: data.inputs.titles.flatMap(({ opinions }) => (opinions ?? []).filter((one) => one.viewerId === viewer.id && one.opinion !== 'skip')).length,
    watches: hidden,
    figures: figures.flatMap(({ name, base, other, difference }) => {
      const measure = MEASURES[name];
      return measure && base && other && difference
        ? [{ measure, engine: base.value, strategy: other.value, low: difference.low, high: difference.high }]
        : [];
    }),
  }));
