import type { systemResultsSchema } from '@schema/system';
import type { z } from 'zod';

type Strategy = z.infer<typeof systemResultsSchema>['strategies'][number];
export type Figure = Strategy['versions'][number]['households'][number]['results'][number]['people'][number]['figures'][number];
type Measured = Pick<Figure, 'engine' | 'strategy' | 'share' | 'lower' | 'low' | 'high'>;

export const usd = (amount: number) => `$${amount.toFixed(2)}`;

/** How full the bar of a limit is, in percent. None where there is no limit, or one of 0. */
export const fullness = (spent: number, limit: number | null) => (limit ? Math.min(100, (100 * spent) / limit) : null);

const difference = ({ engine, strategy }: Measured) => strategy - engine;

/** What the chart's side reaches to: the furthest that any of these figures is, or may be, from the engine. */
export const reachOf = (figures: Measured[]) =>
  Math.max(...figures.flatMap((figure) => [difference(figure), figure.low ?? 0, figure.high ?? 0].map(Math.abs))) * 1.05 || 1;

/** Where a figure stands on a line whose middle is the engine and whose right is better, in percent. */
export function placeOf(figure: Measured, reach: number) {
  const at = (value: number) => 50 + (50 * (figure.lower ? -value : value)) / reach;
  const ends = figure.low === null || figure.high === null ? null : [at(figure.low), at(figure.high)].sort((a, b) => a - b);
  return { dot: at(difference(figure)), from: ends?.[0], to: ends?.[1] };
}

const signed = (value: number, digits: number) => {
  const text = Math.abs(value).toFixed(digits);
  return `${Number(text) === 0 ? '' : value < 0 ? '−' : '+'}${text}`;
};

/** The chart in words: the difference, and between what it lies. */
export function differenceOf(figure: Measured): string {
  const say = (value: number) => (figure.share ? signed(100 * value, 1) : signed(value, 2));
  const own = `${say(difference(figure))}${figure.share ? ' points' : ''}`;
  return figure.low === null || figure.high === null ? own : `${own}, between ${say(figure.low)} and ${say(figure.high)}`;
}

/** What is said at once. The rest is behind a tap. */
export const FIRST: Figure['measure'][] = ['order', 'order_alone', 'recall_5', 'recall_15', 'yes_share'];

const WORDS = {
  better: 'does better than the engine for somebody, and worse for nobody',
  mixed: 'does better than the engine on some figures, and worse on others',
  worse: 'does worse than the engine for somebody, and better for nobody',
  unclear: 'shows no clear difference from the engine',
};

/** What the page is there to answer: of each way that was measured, how its latest version did. Nothing is added up (SPEC §9.8). */
export function answerOf(strategies: Strategy[]): string {
  const ways = strategies.flatMap(({ name, versions }) => {
    const results = versions[0]?.households.flatMap((household) => household.results) ?? [];
    const found = results.flatMap(({ people }) => people.flatMap(({ figures }) => figures.filter(({ measure }) => FIRST.includes(measure)).map(({ verdict }) => verdict)));
    if (!found.some((verdict) => verdict !== null)) return [];
    const [up, down] = [found.includes('better'), found.includes('worse')];
    return [`${name} ${WORDS[up && down ? 'mixed' : up ? 'better' : down ? 'worse' : 'unclear']}.`];
  });
  return ways.join(' ') || 'Nothing is measured yet.';
}
