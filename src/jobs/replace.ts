import type { stremioDecisions, stremioReplacement } from '../db/schema/index.js';
import { readHouseholdAnswers } from '../db/stremio-replacement.js';
import { readStoredItems } from '../db/stremio-marks.js';
import { wasWatched } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { isSeenAnswer } from '../engine/seen.js';
import { isImdbId, type LibraryRow } from './library-row.js';
import { hasProgress } from './own-marks.js';
import type { Replaced } from './send-likes.js';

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

/**
 * Whether a play has the last word (SPEC §4.4): one since the latest answer, or one in the last `film_stale_days`. A
 * count with no play behind it is a mark, and says nothing here.
 */
export function playHasTheWord(
  item: Parameters<typeof hasProgress>[0] & Pick<LibraryRow, 'lastWatched' | 'mtime'>,
  answeredAt: Date,
  now: Date,
) {
  if (!hasProgress(item)) return false;
  const at = item.lastWatched ?? item.mtime;
  return at > answeredAt || now.getTime() - at.getTime() <= params.film_stale_days * 86_400_000;
}

/**
 * What a film's count and position are to become, or nothing where they say so already. Only a count that no play stands
 * behind is taken away: what was played is never erased.
 */
export function markChange(row: LibraryRow, wanted: MarkWanted) {
  if (wanted === 'watched') return row.timesWatched ? undefined : { timesWatched: 1, timeOffset: 0 };
  const played =
    row.flaggedWatched > 0 ||
    (row.duration > 0 && Math.max(row.timeWatched, row.overallTimeWatched) >= row.duration * params.film_watched_ratio);
  return row.timesWatched && !played ? { timesWatched: 0, timeOffset: row.timeOffset } : undefined;
}

const NOT_SEEN = ['interested', 'not_interested'] as const;
const saysNotSeen = (opinion: string) => (NOT_SEEN as readonly string[]).includes(opinion);

/**
 * What the household's answers ask of Stremio, by title (SPEC §4.4). A title is seen while anybody has seen it: by an
 * answer, or by being marked as seen or named in the audience without having answered since that they have not.
 */
export async function householdWishes() {
  const { answers, named, marked } = await readHouseholdAnswers();
  const stored = await readStoredItems([...new Set(answers.map(({ titleId }) => titleId))]);
  const namedOf = Map.groupBy(named, ({ titleId }) => titleId);
  const markedOf = Map.groupBy(marked, ({ titleId }) => titleId);

  return [...Map.groupBy(answers, ({ titleId }) => titleId)].map(([titleId, ofTitle]) => {
    const { name, type } = ofTitle[0]!;
    const notSeen = new Set(ofTitle.filter((one) => saysNotSeen(one.opinion)).map((one) => one.viewerId));
    const stands = (by: { viewerId: number }[] | undefined) => !!by?.some(({ viewerId }) => !notSeen.has(viewerId));
    const answeredSeen = ofTitle.some((one) => isSeenAnswer(one.opinion));
    const seen = answeredSeen || stands(markedOf.get(titleId)) || stands(namedOf.get(titleId));
    const item = stored.get(titleId);
    const watched = answeredSeen || stands(markedOf.get(titleId)) || (stands(namedOf.get(titleId)) && !!item && wasWatched(item));
    const has = (...opinions: string[]) => ofTitle.some((one) => opinions.includes(one.opinion));
    const unseen = !seen && notSeen.size > 0;

    const mark: MarkWanted | undefined = type !== 'movie' ? undefined : watched ? 'watched' : unseen ? 'unwatched' : undefined;
    const like = has('loved', 'favourite')
      ? ('loved' as const)
      : has('liked')
        ? ('liked' as const)
        : has('fine', 'disliked') || unseen
          ? ('none' as const)
          : undefined;
    const answeredAt = new Date(Math.max(...ofTitle.map((one) => one.updatedAt.getTime())));
    return { titleId, name, type, mark, like, answeredAt, item };
  });
}

/** The wishes that have not been settled for the latest answer: the films to look at, and the likes. */
export async function planReplacement(
  kinds: { marks: boolean; likes: boolean },
  decisions: readonly Decision[],
  now: Date,
) {
  const marks: { titleId: string; name: string; wanted: MarkWanted; answeredAt: Date }[] = [];
  const likes = new Map<string, Replaced>();
  if (!kinds.marks && !kinds.likes) return { marks, likes };
  const settled = new Map(decisions.map((one) => [`${one.kind} ${one.titleId}`, one]));
  const open = (kind: Decision['kind'], titleId: string, wanted: Wanted, answeredAt: Date) => {
    const done = settled.get(`${kind} ${titleId}`);
    return !done || done.wanted !== wanted || done.answeredAt.getTime() !== answeredAt.getTime();
  };

  for (const { titleId, name, type, mark, like, answeredAt, item } of await householdWishes()) {
    if (!isImdbId(titleId)) continue;
    const blocked = item && playHasTheWord(item, answeredAt, now);
    if (kinds.marks && mark && !blocked && open('mark', titleId, mark, answeredAt)) {
      marks.push({ titleId, name, wanted: mark, answeredAt });
    }
    if (kinds.likes && like && open('like', titleId, like, answeredAt)) {
      likes.set(titleId, { name, type, wanted: like === 'none' ? null : like, replace: answeredAt });
    }
  }
  return { marks, likes };
}
