import type { Candidate, Context } from './eligibility.js';
import { params } from './params.js';
import { hash } from './rotation.js';
import type { RowsInput, RowViewer, Scored } from './rows.js';
import { weightedRating } from './score.js';

const DAY_MS = 86_400_000;
const dayOf = (instant: number) => new Date(instant).toISOString().slice(0, 10);

/** Whether a `less` of one of the viewers counts against the title, more than what they love in it does. */
export const heldBack = (viewers: readonly RowViewer[], titleId: string) =>
  viewers.some(
    ({ concepts, people }) => (concepts?.get(titleId)?.value ?? 0) < 0 || (people.get(titleId)?.value ?? 0) < 0,
  );

/** The first day of the audience's current spell, or nothing between spells. */
export function surpriseSpell(audienceId: string, date: Date): string | undefined {
  const day = Math.floor(date.getTime() / DAY_MS);
  // Each audience has its own turn, so that the rows do not all surprise at once
  const into = (day + hash(audienceId)) % params.surprise_period_days;
  return into < params.surprise_days ? dayOf((day - into) * DAY_MS) : undefined;
}

// What the `less` answers that count against a title are about: a concept, or a person
const against = ({ concepts, people }: RowViewer, titleId: string) => [
  ...(concepts?.get(titleId)?.less ?? []),
  ...(people.get(titleId)?.less ?? []),
];

type Audience = Pick<RowsInput, 'impressions'> &
  Pick<Context, 'library' | 'curatorPicks' | 'poolMeans'> & { id: string; serves: readonly RowViewer[] };

type Ranking = { rowId: string; ranking: readonly Scored[]; line: { inLine: ReadonlySet<string>; cutoff?: number } };

/**
 * The one title a `less` holds back that the audience's rows take on the date, and the liked title it is close to
 * (SPEC §6.6), or nothing. `rankings` are the audience's rows before the re-rank. A title qualifies if, with no
 * `less`, it would be in its row, it is among the closest of every holder's pool, and it is well rated.
 */
export function pickSurprise(
  { id, serves, impressions, library, curatorPicks, poolMeans }: Audience,
  rankings: readonly Ranking[],
  ratings: ReadonlyMap<string, Pick<Candidate, 'type' | 'rating'>>,
  date: Date,
) {
  const since = surpriseSpell(id, date);
  if (since === undefined) return undefined;

  const today = dayOf(date.getTime());
  const rowIds = new Set(rankings.map(({ rowId }) => rowId));
  const ranked = new Set(rankings.flatMap(({ ranking }) => ranking.map(({ titleId }) => titleId)));
  const before = new Set<string>();
  // What these rows have shown of the held titles since the spell began: once there is one, no other takes its turn
  const during = new Set<string>();
  for (const { titleId, rowId, shownOn } of impressions) {
    if (shownOn < since) before.add(titleId);
    // Today counts once its title has left the rows: one opened or answered today is not replaced by a later rebuild
    else if ((shownOn < today || !ranked.has(titleId)) && rowId && rowIds.has(rowId) && heldBack(serves, titleId)) {
      during.add(titleId);
    }
  }

  const wellRated = (titleId: string) => {
    const { type, rating } = ratings.get(titleId)!;
    return (
      rating !== undefined &&
      weightedRating(rating.averageRating, rating.voteCount, poolMeans[type]!, type) >= params.surprise_min_rating
    );
  };

  const found = rankings.flatMap(({ rowId, ranking, line: { inLine, cutoff } }) =>
    cutoff === undefined
      ? []
      : ranking.flatMap((item) => {
          const { titleId, without } = item;
          if (inLine.has(titleId) || without.less < cutoff) return [];
          const holders = serves.filter((viewer) => heldBack([viewer], titleId));
          // Close to what they liked themselves: in a shared row the other viewers' titles say nothing of the exception
          const exemplars = holders.flatMap((viewer) => viewer.taste.get(titleId)?.exemplars ?? []);
          if (
            !exemplars.length ||
            before.has(titleId) ||
            (during.size > 0 && !during.has(titleId)) ||
            curatorPicks.has(titleId) ||
            library.get(titleId) === 'watchlist' ||
            !wellRated(titleId) ||
            holders.some((viewer) => {
              const match = viewer.taste.get(titleId);
              // A rank, whatever scale the score takes the taste on
              return (match?.rank ?? match?.taste ?? 0) < params.surprise_min_taste;
            })
          ) {
            return [];
          }
          // Best of all close to a liked title of the same concept or person
          const same = exemplars.find((exemplar) =>
            holders.some((viewer) => {
              const held = new Set(against(viewer, titleId));
              return against(viewer, exemplar.titleId).some((key) => held.has(key));
            }),
          );
          return [{ rowId, item, close: (same ?? exemplars[0]!).titleId, same: same !== undefined }];
        }),
  );
  return found.sort(
    (a, b) =>
      Number(b.same) - Number(a.same) || b.item.without.less - a.item.without.less || a.item.titleId.localeCompare(b.item.titleId),
  )[0];
}
