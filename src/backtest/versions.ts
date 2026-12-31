import type { Side } from '../engine/versions.js';
import { params } from '../engine/params.js';
import type { readVersionAnswers } from '../db/versions.js';
import { cell, estimate } from './compare.js';

type Answer = Pick<
  Awaited<ReturnType<typeof readVersionAnswers>>[number],
  'viewerId' | 'version' | 'titleId' | 'side' | 'verdict'
>;

// The differences, in points of yes, the report gives the needed answers for
const POINTS = [10, 15, 20];

/**
 * The answers each side needs for a difference of so many points of yes to be two standard errors of it, with the share
 * of yes at its widest, a half (SPEC §9.7).
 */
export const answersNeeded = (points: number) => Math.ceil(20_000 / points ** 2);

/** The difference, in points of yes, that is two standard errors with these many answers on the two sides. */
export const seenFrom = (served: number, version: number) => 100 * Math.sqrt(1 / served + 1 / version);

/**
 * The share of yes of each side over the given answers, with 95% intervals. The titles are resampled, each with every
 * answer on it, since two viewers' answers on one title are not two answers on two titles.
 */
export function sharesOfYes(answers: readonly Answer[]) {
  const titles = [...new Set(answers.map(({ titleId }) => titleId))];
  const at = new Map(titles.map((titleId, index) => [titleId, index]));
  const count = (side: Side) => answers.filter((one) => one.side === side).length;
  const share = (side: Side, drawn: Uint32Array) => {
    let [yes, all] = [0, 0];
    for (const one of answers) {
      if (one.side !== side) continue;
      const weight = drawn[at.get(one.titleId)!]!;
      all += weight;
      if (one.verdict === 'yes') yes += weight;
    }
    return yes / all;
  };
  const [served, version] = [count('present'), count('version')];
  const each = (side: Side) =>
    count(side) ? estimate(side, titles.length, (drawn) => [share(side, drawn), share(side, drawn)]).base : undefined;
  const difference =
    served && version
      ? estimate('yes', titles.length, (drawn) => [share('present', drawn), share('version', drawn)]).difference
      : undefined;
  return { served, version, shares: { served: each('present'), version: each('version') }, difference };
}

/** Which side is ahead, if the answers say: enough on both, and an interval of the difference that leaves out zero. */
export function tell({ served, version, difference }: ReturnType<typeof sharesOfYes>) {
  if (Math.min(served, version) < params.version_min_answers) return 'too few answers';
  if (difference && difference.low > 0) return 'version';
  if (difference && difference.high < 0) return 'served';
  return 'no difference seen';
}

const line = (name: string, ...cells: string[]) => name.padEnd(16) + cells.map((one) => one.padEnd(30)).join('').trimEnd();

function block(label: string, version: string, given: readonly Answer[]) {
  // SPEC §9.7: one they had seen counts for neither side
  const answers = given.filter((one) => one.verdict !== 'seen');
  const seen = (side: Side) => given.filter((one) => one.side === side && one.verdict === 'seen').length;
  const found = sharesOfYes(answers);
  const unknown = answers.filter((one) => one.verdict === 'unknown').length;
  const side = (share: typeof found.difference, count: number) => `${cell(share, 2)} of ${count}`;
  const said = {
    'too few answers': `too few to tell: each side needs ${params.version_min_answers} answers`,
    'no difference seen': 'too few to tell: the interval of the difference holds zero',
    version: `${version} is ahead`,
    served: 'the served engine is ahead',
  }[tell(found)];
  return [
    line(
      label,
      side(found.shares.served, found.served),
      side(found.shares.version, found.version),
      cell(found.difference, 2, true),
    ),
    `  ${said}` +
      (found.served && found.version
        ? `; with these answers a difference under ${Math.round(seenFrom(found.served, found.version))} points is not seen`
        : '') +
      (unknown ? `; ${unknown} of them "don't know it", counted as not yes` : '') +
      (seen('present') || seen('version')
        ? `; already seen, counted for neither: ${seen('present')} served, ${seen('version')} ${version}`
        : ''),
  ].join('\n');
}

/** The printed report, by version and viewer. It names no title and no viewer. */
export function versionAnswers(viewers: readonly { id: number }[], answers: readonly Answer[]): string {
  const needed = POINTS.map((points) => `${points} points ${answersNeeded(points)}`).join(', ');
  const footer =
    `Answers each side needs for a difference of yes to be two standard errors: ${needed}. ` +
    'To see such a difference 8 times in 10 takes about twice as many.\n' +
    'Settle how many answers to wait for before you read this. Read every few answers, it calls a side ahead about ' +
    'one time in six where there is no difference, against about one in twenty for a single reading.';
  if (!answers.length) return `No answers on a version yet: too few to tell.\n${footer}`;
  const versions = [...Map.groupBy(answers, (one) => one.version)].map(([version, ofVersion]) => {
    const perViewer = viewers.map(({ id }, index) =>
      block(
        `viewer-${index + 1}`,
        version,
        ofVersion.filter((one) => one.viewerId === id),
      ),
    );
    return [
      `${version} against the served engine: share of yes on the titles one of the two alone put first (95% intervals)`,
      line('', 'served', version, `${version} less served`),
      ...perViewer,
      ...(viewers.length > 1 ? [block('all viewers', version, ofVersion)] : []),
    ].join('\n');
  });
  return [...versions, footer].join('\n\n');
}
