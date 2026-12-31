import type { readStandingVerdicts } from '../db/verdicts.js';
import type { Ranker } from './baselines.js';
import { MIN_PAIRS, pairOrder } from './opinion-order.js';
import { type Data, positions, rankerInput, rankers } from './run.js';

type Verdict = Pick<
  Awaited<ReturnType<typeof readStandingVerdicts>>[number],
  'viewerId' | 'titleId' | 'verdict' | 'answeredAt'
>;

// SPEC §9.2: neither "don't know it" nor "I've seen it" says anything about the order
type Judged = Exclude<Verdict['verdict'], 'unknown' | 'seen'>;

const judged = (verdict: Verdict['verdict']): verdict is Judged => verdict !== 'unknown' && verdict !== 'seen';

/** Each title's latest verdict of the viewer across runs, "don't know it" and "seen" apart. */
export function latestVerdicts(verdicts: readonly Verdict[], viewerId: number) {
  const own = verdicts
    .filter((one) => one.viewerId === viewerId)
    .toSorted((a, b) => a.answeredAt.getTime() - b.answeredAt.getTime());
  const latest = new Map(own.map(({ titleId, verdict }) => [titleId, verdict]));
  return new Map([...latest].flatMap(([titleId, verdict]) => (judged(verdict) ? [[titleId, verdict] as const] : [])));
}

/** How well the ranker orders the viewer's verdicts: the judged titles leave the history whole first (SPEC §9.2). */
export function verdictOrderOf(
  data: Data,
  viewer: Data['inputs']['viewers'][number],
  verdicts: readonly Verdict[],
  date: Date,
  ranker: Ranker = rankers[0]!,
) {
  const held = latestVerdicts(verdicts, viewer.id);
  const visible = { ...data.inputs, titles: data.inputs.titles.filter((title) => !held.has(title.titleId)) };
  const input = rankerInput(data, viewer, visible, date);
  const placeable = [...held].filter(([titleId]) => input.pool.has(titleId));
  const position = positions(ranker.rank!, input);
  const pairs = (above: Judged[], below: Judged[]) =>
    placeable.flatMap(([first, one]) =>
      above.includes(one) ? placeable.flatMap(([second, other]) => (below.includes(other) ? [[first, second] as const] : [])) : [],
    );
  const yesNo = pairs(['yes'], ['no']);
  const all = [...yesNo, ...pairs(['yes'], ['maybe']), ...pairs(['maybe'], ['no'])];
  const counts = { yes: 0, maybe: 0, no: 0 };
  for (const [, verdict] of placeable) counts[verdict]++;
  return {
    counts,
    yesNo: { share: pairOrder(yesNo, position), pairs: yesNo.length },
    all: { share: pairOrder(all, position), pairs: all.length },
  };
}

/** The printed figures, which name no title. Information only: nothing is tuned on them. */
export function verdictReport(
  data: Data,
  verdicts: readonly Verdict[],
  { anonymise = false, date }: { anonymise?: boolean; date: Date },
): string {
  if (!verdicts.length) return 'Verdicts on the rows: no data';
  const figure = ({ share, pairs }: { share: number | undefined; pairs: number }) =>
    share === undefined ? `no data (${pairs} pairs, ${MIN_PAIRS} needed)` : `${share.toFixed(3)} of ${pairs} pairs`;
  const lines = data.inputs.viewers.map((viewer, index) => {
    const label = anonymise ? `viewer-${index + 1}` : viewer.slug;
    const { counts, yesNo, all } = verdictOrderOf(data, viewer, verdicts, date);
    return (
      `${label}: ${counts.yes} yes, ${counts.maybe} maybe, ${counts.no} no; ` +
      `yes over no ${figure(yesNo)}; yes over maybe over no ${figure(all)}`
    );
  });
  return ['Verdicts on the rows, in the right order (0.5 is chance; information only)', ...lines].join('\n');
}
