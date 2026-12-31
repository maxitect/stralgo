// SPEC §8.3, "Is it still never?": what may show that a `never` was too broad, or that a taste has changed.

import type { neverChecks, titleOpinions, titles } from '../db/schema/index.js';
import type { Candidate } from './eligibility.js';
import { params } from './params.js';
import { against } from './refusals.js';
import { type ViewerTaste, weightedRating } from './score.js';
import { isSeenAnswer } from './seen.js';

const DAY_MS = 86_400_000;

/** The key of a concept, universe, studio, channel or keyword, or `p` and a person's id. */
type Key = string;
type Answer = Pick<typeof titleOpinions.$inferSelect, 'titleId' | 'opinion' | 'updatedAt'>;
/** `since`: when it was given. `titleIds`: those it keeps out, whether or not another does too. */
export type Never = { key: Key; since: Date; titleIds: ReadonlySet<string> };
type Check = Pick<typeof neverChecks.$inferSelect, 'titleId' | 'checkedAt' | 'stillAt'> & { key: Key };

export type StillInputs = {
  /** One viewer's. */
  nevers: readonly Never[];
  /** What they said of titles, whenever they did. */
  answers: readonly Answer[];
  /** Every title they were asked about behind a `never`. */
  checks: readonly Check[];
  /** When they said _Still never_ to an offer. */
  kept: readonly { key: Key; keptAt: Date }[];
};

const latest = (times: readonly Date[]) => times.reduce<Date | undefined>((last, one) => (last && last > one ? last : one), undefined);

/** Which `never` keeps each title out, for those that one alone does. */
export function heldByOne(nevers: readonly Pick<Never, 'key' | 'titleIds'>[]): Map<string, Key> {
  const times = new Map<string, number>();
  for (const { titleIds } of nevers) for (const id of titleIds) times.set(id, (times.get(id) ?? 0) + 1);
  return new Map(nevers.flatMap(({ key, titleIds }) => [...titleIds].flatMap((id) => (times.get(id) === 1 ? [[id, key] as const] : []))));
}

/** What happened to one `never` since it was given: one given anew starts over. */
function historyOf({ key, since }: Never, { checks, kept }: StillInputs) {
  const mine = checks.filter((check) => check.key === key && check.checkedAt > since);
  const offered = kept.flatMap((one) => (one.key === key && one.keptAt > since ? [one.keptAt] : []));
  const said = mine.flatMap(({ stillAt }) => stillAt ?? []);
  return { mine, offered, still: latest([...offered, ...said]) };
}

/** When a `never` may be checked again, and when it last was, or was given. */
function turnOf(never: Never, inputs: StillInputs, opinions: ReadonlyMap<string, Answer>) {
  const { mine, offered } = historyOf(never, inputs);
  const refused = mine.filter(({ titleId, stillAt }) => {
    const answer = opinions.get(titleId);
    return stillAt || (answer && against(answer));
  });
  const last = latest([never.since, ...offered, ...mine.map(({ checkedAt }) => checkedAt)])!;
  const wait = Math.min(params.never_check_days * 2 ** (refused.length + offered.length), params.never_check_max_days);
  return { never, last, due: last.getTime() + wait * DAY_MS };
}

/**
 * The one title behind a `never` that the viewer is asked about now, if any: the last one asked while it waits for their
 * answer, or among the `candidates` that `rebuild` left, one of the `never` whose turn it is. `out`: titles that
 * _Discover_ asks about no more, such as those since put in the library.
 */
export function checkFor(inputs: StillInputs, candidates: readonly string[], now: Date, out: ReadonlySet<string> = new Set()) {
  const { nevers, checks } = inputs;
  const opinions = new Map(inputs.answers.map((one) => [one.titleId, one]));
  const held = heldByOne(nevers);
  const last = latest(checks.map(({ checkedAt }) => checkedAt));
  const waiting = nevers
    .flatMap((never) => historyOf(never, inputs).mine)
    .find(({ titleId, key, checkedAt, stillAt }) => checkedAt.getTime() === last?.getTime() && !stillAt && !opinions.has(titleId) && !out.has(titleId) && held.get(titleId) === key);
  if (waiting) return { key: waiting.key, titleId: waiting.titleId };

  if (last && now.getTime() - last.getTime() < params.never_check_days * DAY_MS) return undefined;
  const checked = new Set(checks.map(({ titleId }) => titleId));
  const open = candidates.filter((titleId) => !opinions.has(titleId) && !checked.has(titleId) && !out.has(titleId));
  return nevers
    .map((never) => turnOf(never, inputs, opinions))
    .filter(({ due }) => due <= now.getTime())
    .sort((a, b) => a.last.getTime() - b.last.getTime() || a.never.key.localeCompare(b.never.key))
    .flatMap(({ never: { key } }) => {
      const titleId = open.find((one) => held.get(one) === key);
      return titleId ? [{ key, titleId }] : [];
    })[0];
}

const LIKED = new Set<Answer['opinion']>(['liked', 'loved', 'favourite']);

/**
 * `liked` of the `seen` titles were liked or better, and they would watch `wanted` more that they were asked about.
 * `titleIds` are both, the latest answer first.
 */
export type Doubted = { key: Key; liked: number; seen: number; wanted: number; titleIds: string[] };

/** The `never`s that the viewer's own answers speak against, the most first. */
export function doubtedNevers(
  inputs: StillInputs & { franchises: ReadonlyMap<string, NonNullable<(typeof titles.$inferSelect)['collectionId']>> },
  now: Date,
): Doubted[] {
  const { nevers, answers, franchises } = inputs;
  return nevers
    .flatMap((never) => {
      if (now.getTime() - never.since.getTime() < params.never_rest_days * DAY_MS) return [];
      const { mine, still } = historyOf(never, inputs);
      const checked = new Set(mine.map(({ titleId }) => titleId));
      const given = answers.filter(({ titleId }) => never.titleIds.has(titleId));
      const liked = given.filter(({ opinion }) => LIKED.has(opinion));
      const wanted = given.filter(({ titleId, opinion }) => opinion === 'interested' && checked.has(titleId));
      // A franchise counts once, and one that counted before "Still never" is not new
      const good = [...liked, ...wanted];
      const units = Map.groupBy(good, ({ titleId }) => franchises.get(titleId) ?? titleId);
      const fresh = [...units.values()].filter((unit) => !still || unit.every(({ updatedAt }) => updatedAt > still));
      if (fresh.length < params.never_doubt_titles) return [];
      const seen = given.filter(({ opinion }) => isSeenAnswer(opinion)).length;
      const titleIds = good.toSorted((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).map(({ titleId }) => titleId);
      return [{ key: never.key, liked: liked.length, seen, wanted: wanted.length, titleIds }];
    })
    .sort((a, b) => b.liked + b.wanted - (a.liked + a.wanted) || a.key.localeCompare(b.key));
}

type CandidateInputs = {
  nevers: readonly Pick<Never, 'key' | 'titleIds'>[];
  /** The titles the viewer's own rows could hold if no `never` were there. */
  pool: readonly Pick<Candidate, 'imdbId' | 'type' | 'rating'>[];
  /** Their taste for the titles that their rows may hold now. */
  taste: ViewerTaste;
  /** Their raw taste for any title, on the scale of `raw` there. */
  match: (titleId: string) => number | undefined;
  poolMeans: Partial<Record<Candidate['type'], number>>;
  /** Answered, asked about before, or in the library. */
  taken: ReadonlySet<string>;
};

/** For each `never`, the title kept out by it alone that would stand highest without it, where one stands high enough. */
export function checkCandidates({ nevers, pool, taste, match, poolMeans, taken }: CandidateInputs): string[] {
  const ordered = Float64Array.from([...taste.values()].flatMap(({ raw }) => raw ?? [])).sort();
  if (!ordered.length) return [];
  // The share of the titles in the rows' pool that are less to their taste (SPEC §6.2)
  const above = ordered[Math.ceil(params.surprise_min_taste * ordered.length) - 1]!;
  const held = heldByOne(nevers);
  const best = new Map<Key, { titleId: string; raw: number }>();
  for (const { imdbId: titleId, type, rating } of pool) {
    const key = held.get(titleId);
    if (key === undefined || taken.has(titleId) || !rating) continue;
    if (weightedRating(rating.averageRating, rating.voteCount, poolMeans[type]!, type) < params.surprise_min_rating) continue;
    const raw = match(titleId);
    if (raw === undefined || raw <= above) continue;
    const other = best.get(key);
    if (!other || raw > other.raw || (raw === other.raw && titleId < other.titleId)) best.set(key, { titleId, raw });
  }
  return [...best.values()].map(({ titleId }) => titleId).sort();
}
