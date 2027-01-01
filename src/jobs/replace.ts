import type { stremioDecisions, stremioReplacement } from '../db/schema/index.js';
import { readHouseholdAnswers } from '../db/stremio-replacement.js';
import { readStoredItems } from '../db/stremio-marks.js';
import { wasWatched } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { isSeenAnswer } from '../engine/seen.js';
import { hasWatchedBit } from '../engine/watched.js';
import { isImdbId, type LibraryRow } from './library-row.js';
import { hasProgress, withoutOwnMarks, withoutRewrites } from './own-marks.js';
import type { Replaced } from './send-likes.js';
import type { HouseholdDb } from '../db/index.js';

type Decision = typeof stremioDecisions.$inferSelect;
type Wanted = Decision['wanted'];
export type MarkWanted = Extract<Wanted, 'watched' | 'unwatched'>;

/** The kinds that are replaced now: switched on, confirmed, and counted before the _yes_. */
export function replacedKinds(
  row: typeof stremioReplacement.$inferSelect | undefined,
  switches: { marks: { on: boolean }; likes: { on: boolean } },
) {
  return {
    marks: !!row?.confirmedAt && row.marks && switches.marks.on,
    likes: !!row?.confirmedAt && row.likes && switches.likes.on,
  };
}

/** What a film is to become, and whose word that is. */
type Wish = {
  wanted: MarkWanted;
  /** When it was said: a play since then has the last word. */
  saidAt: Date;
  /** Nobody was named, and a viewer has said nothing: what was played may be theirs. */
  unsure: boolean;
};
type Played = Parameters<typeof hasProgress>[0];

/** Whether a play may be that of a viewer who has said nothing. */
export const mayBeAnothers = (unsure: boolean, item: Played | undefined) =>
  unsure && !!item && (hasProgress(item) || hasWatchedBit(item.watched ?? ''));

/**
 * Whether the film stays as it is for now (SPEC §4.4), by the item as the household left it: it was played since the
 * answer or in the last `film_stale_days`, or its mark was set by hand since the answer or may be another viewer's.
 */
export function staysInStremio(item: Played, { wanted, saidAt, unsure }: Wish, now: Date) {
  const handMark = wanted === 'unwatched' && item.timesWatched > 0;
  if (!hasProgress(item)) return handMark && !!item.lastWatched && item.lastWatched > saidAt;
  const at = item.lastWatched ?? item.mtime;
  return at > saidAt || now.getTime() - at.getTime() <= params.film_stale_days * 86_400_000 || (handMark && unsure);
}

/** Whether a count of the household's has a play behind it. With no duration known, any play time may be the whole film. */
const playedThrough = (row: LibraryRow) =>
  row.flaggedWatched > 0 ||
  Math.max(row.timeWatched, row.overallTimeWatched) >= Math.max(1, row.duration * params.film_watched_ratio);

/**
 * What a film's count and position are to become, or nothing where they say so already. Only a count that no play stands
 * behind is taken away: what was played is never erased. `household` is the item without what stralgo changed.
 */
function markChange(row: LibraryRow, household: LibraryRow, wanted: MarkWanted) {
  // A title can be a film here and a series there: TMDB's type wins (SPEC §4.1)
  if (row.stremioType !== 'movie') return undefined;
  if (wanted === 'watched') return row.timesWatched ? undefined : { timesWatched: 1, timeOffset: 0 };
  const kept = household.timesWatched > 0 && playedThrough(household);
  return row.timesWatched && !kept ? { timesWatched: 0, timeOffset: row.timeOffset } : undefined;
}

/** What the item is to become, `wait` where it stays for now, and nothing where there is nothing to change. */
export function changeOf(
  row: LibraryRow,
  wish: Wish,
  marks: Parameters<typeof withoutOwnMarks>[1],
  rewrites: Parameters<typeof withoutRewrites>[1],
  now: Date,
) {
  if (!row.ctime) return undefined;
  const household = withoutOwnMarks(row, marks, rewrites).row;
  if (staysInStremio(household, wish, now)) return 'wait' as const;
  const change = markChange(row, household, wish.wanted);
  return change && { change, own: withoutRewrites(row, rewrites) };
}

const saysNotSeen = (opinion: string) => opinion === 'interested' || opinion === 'not_interested';
const times = (said: readonly { at: Date }[]) => said.map(({ at }) => at.getTime());

/**
 * What the household's answers ask of Stremio, by title (SPEC §4.4). A title is seen while anybody has seen it: by an
 * answer, or by being marked as seen or named in the audience without having answered since that they have not.
 */
export async function householdWishes(db: HouseholdDb) {
  const { answers, named, marked, active, nobody } = await readHouseholdAnswers(db);
  const stored = await readStoredItems(db, [...new Set(answers.map(({ titleId }) => titleId))]);
  const namedOf = Map.groupBy(named, ({ titleId }) => titleId);
  const markedOf = Map.groupBy(marked, ({ titleId }) => titleId);

  return [...Map.groupBy(answers, ({ titleId }) => titleId)].map(([titleId, ofTitle]) => {
    const { name, type } = ofTitle[0]!;
    const item = stored.get(titleId);
    const notSeen = ofTitle.filter((one) => one.active && saysNotSeen(one.opinion));
    // An answer given for somebody is a guess, and takes back nothing that was said of them
    const stands = (say: { viewerId: number; at: Date }) =>
      !notSeen.some((one) => one.viewerId === say.viewerId && !one.givenBy && one.at > say.at);
    const answeredSeen = ofTitle.filter((one) => isSeenAnswer(one.opinion));
    const markedSeen = (markedOf.get(titleId) ?? []).filter(stands);
    const namedSeen = (namedOf.get(titleId) ?? []).filter(stands);
    const watched = [...answeredSeen, ...markedSeen, ...(item && wasWatched(item) ? namedSeen : [])];
    const unseen = !answeredSeen.length && !markedSeen.length && !namedSeen.length && notSeen.length > 0;
    // Where the household says nobody watched it, what was played is not the silent viewer's
    const unsure = unseen && !namedOf.has(titleId) && !nobody.has(titleId) && active.some((id) => !ofTitle.some(({ viewerId }) => viewerId === id));

    // A film is unmarked by what every one of them said, so the earliest counts
    const mark: Wish | undefined =
      type !== 'movie'
        ? undefined
        : watched.length
          ? { wanted: 'watched', saidAt: new Date(Math.max(...times(watched))), unsure }
          : unseen
            ? { wanted: 'unwatched', saidAt: new Date(Math.min(...times(notSeen))), unsure }
            : undefined;
    const has = (...opinions: string[]) => ofTitle.some((one) => opinions.includes(one.opinion));
    const like = has('loved', 'favourite')
      ? ('loved' as const)
      : has('liked')
        ? ('liked' as const)
        : has('fine', 'disliked') || (unseen && !mayBeAnothers(unsure, item))
          ? ('none' as const)
          : undefined;
    const answeredAt = new Date(Math.max(...ofTitle.map((one) => one.updatedAt.getTime())));
    return { titleId, name, type, mark, like, unsure, answeredAt, item };
  });
}

/**
 * The wishes that have not been settled for the latest answer: the films to look at, those that stay as they are for now,
 * and the likes.
 */
export async function planReplacement(
  db: HouseholdDb,
  kinds: { marks: boolean; likes: boolean },
  decisions: readonly Decision[],
  now: Date,
) {
  const marks: (Wish & { titleId: string; name: string; answeredAt: Date })[] = [];
  const waiting: typeof marks = [];
  const likes = new Map<string, Replaced>();
  if (!kinds.marks && !kinds.likes) return { marks, waiting, likes };
  const settled = new Map(decisions.map((one) => [`${one.kind} ${one.titleId}`, one]));
  // An answer that was undone leaves an earlier one as the latest, which is no new word
  const open = (kind: Decision['kind'], titleId: string, wanted: Wanted, answeredAt: Date) => {
    const done = settled.get(`${kind} ${titleId}`);
    return !done || done.wanted !== wanted || answeredAt > done.answeredAt;
  };

  for (const { titleId, name, type, mark, like, unsure, answeredAt, item } of await householdWishes(db)) {
    if (!isImdbId(titleId)) continue;
    if (kinds.marks && mark && open('mark', titleId, mark.wanted, answeredAt)) {
      (item && staysInStremio(item, mark, now) ? waiting : marks).push({ titleId, name, ...mark, answeredAt });
    }
    if (kinds.likes && like && open('like', titleId, like, answeredAt)) {
      likes.set(titleId, { name, type, wanted: like === 'none' ? null : like, replace: answeredAt, unsure });
    }
  }
  return { marks, waiting, likes };
}
