import type { titleOpinions, viewers } from '../db/schema/index.js';
import { hasPlayed, isLook, lastPlayed, wasWatched } from './engagement.js';
import type { ProfileInputs } from './profile.js';

type ViewerId = (typeof viewers.$inferSelect)['id'];
type Opinion = (typeof titleOpinions.$inferSelect)['opinion'];
type Title = Pick<ProfileInputs['titles'][number], 'item' | 'audience' | 'seen' | 'opinions'>;

/** The answers that say the title was seen. */
export const SEEN_ANSWERS = ['favourite', 'loved', 'liked', 'fine', 'disliked'] as const satisfies readonly Opinion[];
export const isSeenAnswer = (opinion: Opinion): opinion is (typeof SEEN_ANSWERS)[number] =>
  (SEEN_ANSWERS as readonly Opinion[]).includes(opinion);

/** The household's answer that nobody watched it: the one audience that names no viewer (SPEC §4.5). */
export const nobodyWatched = ({ audience }: Pick<Title, 'audience'>) => audience?.viewerIds.length === 0;

/** Whether the questions count it as in the library (SPEC §8.3): saved is enough, only looked at or nobody's is not. */
export const inLibrary = (title: Pick<Title, 'item' | 'audience'>) =>
  !!title.item && !isLook(title.item) && !nobodyWatched(title);

/** Whether somebody of the household watched it: a look is no watch, nor is a play that was nobody's. */
export const isPlayed = (title: Pick<Title, 'item' | 'audience'>) =>
  !!title.item && !nobodyWatched(title) && wasWatched(title.item);

/** Who the household says watched it. A guess says nothing. */
const confirmed = ({ audience }: Title) =>
  audience && audience.source !== 'guess' && audience.source !== 'auto' ? audience.viewerIds : undefined;

const marked = ({ seen }: Title, viewerId: ViewerId) => seen.some((mark) => mark.viewerId === viewerId);
const answerOf = ({ opinions }: Title, viewerId: ViewerId) => opinions?.find((one) => one.viewerId === viewerId);

/** It was watched, and the household says who: not this viewer. */
export const playedByOthers = (title: Title, viewerId: ViewerId) => {
  const audience = confirmed(title);
  return isPlayed(title) && !!audience && !audience.includes(viewerId);
};

/**
 * Whether something besides their own answer says the viewer has seen it: it was played and they are in its audience, or
 * they marked it as seen before. Only then are the unseen answers not on offer (SPEC §8.3). With one viewer every audience
 * is theirs.
 */
export const knownToHaveSeen = (title: Omit<Title, 'opinions'>, viewerId: ViewerId) =>
  (isPlayed(title) && !!confirmed(title)?.includes(viewerId)) || marked(title, viewerId);

/** "This viewer has seen it" (SPEC §5.4): it is known, or they rated it as seen. */
export function hasSeen(title: Title, viewerId: ViewerId): boolean {
  const own = answerOf(title, viewerId);
  return knownToHaveSeen(title, viewerId) || (!!own && isSeenAnswer(own.opinion));
}

/** Whose play it was: empty where nobody has said, and undefined where it was not played or was theirs (SPEC §8.3). */
export function watchedByOthers(title: Title, viewerId: ViewerId): ViewerId[] | undefined {
  const audience = confirmed(title);
  if (!isPlayed(title) || audience?.includes(viewerId)) return undefined;
  return [...(audience ?? [])];
}

type Looked = Omit<Title, 'opinions'> & {
  opinions: readonly Pick<typeof titleOpinions.$inferSelect, 'viewerId' | 'opinion' | 'updatedAt' | 'confirmedAt'>[];
};

/**
 * Whether the viewer's answer is a seen one from outside the audience that they have not looked at since (SPEC §8.3).
 * It may be true, or given when no other answer was on offer. A look, or an answer given with every one on offer, dates
 * `confirmedAt` after the answer.
 */
export function isDoubtful(title: Looked, viewerId: ViewerId): boolean {
  const own = title.opinions.find((one) => one.viewerId === viewerId);
  return (
    !!own &&
    isSeenAnswer(own.opinion) &&
    playedByOthers(title, viewerId) &&
    !marked(title, viewerId) &&
    !(own.confirmedAt && own.confirmedAt > own.updatedAt)
  );
}

/**
 * The viewer said they would watch a title that only others have (SPEC §6.1). Where nobody has said who watched, the
 * answer has to be newer than the last play.
 */
export function wantsUnseen(title: Title, viewerId: ViewerId): boolean {
  const own = answerOf(title, viewerId);
  if (!title.item || !isPlayed(title) || own?.opinion !== 'interested' || hasSeen(title, viewerId)) return false;
  return !!confirmed(title) || own.updatedAt > lastPlayed(title.item);
}

/** Who of the household wants such a title, by title. */
export const wantedUnseen = ({ viewers: household, titles }: ProfileInputs): Map<string, Set<ViewerId>> =>
  new Map(
    titles.flatMap((title) => {
      const wanting = household.flatMap(({ id }) => (wantsUnseen(title, id) ? [id] : []));
      return wanting.length ? [[title.titleId, new Set(wanting)] as const] : [];
    }),
  );

const LOVES = new Set<Opinion>(['favourite', 'loved']);
const AGAINST = new Set<Opinion>(['disliked', 'not_interested']);

/** Who loves it: nobody where anyone turned it down, or where it was taken out of the library without a play (SPEC §6.1). */
const lovedBy = (title: Title, ids: readonly ViewerId[]) => {
  const opinion = (viewerId: ViewerId) => answerOf(title, viewerId)?.opinion;
  const out = ids.some((id) => AGAINST.has(opinion(id)!)) || (title.item?.removed && !hasPlayed(title.item));
  return out ? [] : ids.filter((id) => LOVES.has(opinion(id)!));
};

/**
 * The titles that could be shown to another (SPEC §7.2): who loves each, and who has not seen it, as far as is known.
 * A play that nobody has said the watchers of may have been anybody's.
 */
export const worthShowing = ({
  viewers: household,
  titles,
}: {
  viewers: readonly Pick<typeof viewers.$inferSelect, 'id'>[];
  titles: readonly (Title & { titleId: string })[];
}): Map<string, { by: ViewerId[]; wanted: ViewerId[] }> =>
  new Map(
    titles.flatMap((title) => {
      const ids = household.map(({ id }) => id);
      const by = lovedBy(title, ids);
      const wanted = ids.filter((id) => !hasSeen(title, id) && (!isPlayed(title) || playedByOthers(title, id)));
      return by.length && wanted.length ? [[title.titleId, { by, wanted }] as const] : [];
    }),
  );

/**
 * The titles the shared rows may hold although somebody has seen them (SPEC §6.1): who of them loves each, and who has
 * not seen it, every one of whom said they would watch it.
 */
export const lovedByOne = ({
  viewers: household,
  titles,
}: {
  viewers: readonly Pick<typeof viewers.$inferSelect, 'id'>[];
  titles: readonly (Title & { titleId: string })[];
}): Map<string, { by: ViewerId[]; wanted: ViewerId[] }> =>
  new Map(
    titles.flatMap((title) => {
      const opinion = (viewerId: ViewerId) => answerOf(title, viewerId)?.opinion;
      const ids = household.map(({ id }) => id);
      const by = lovedBy(title, ids);
      const wanted = ids.filter((id) => !hasSeen(title, id));
      const fits =
        by.length > 0 &&
        wanted.length > 0 &&
        wanted.every((id) => opinion(id) === 'interested' && (!isPlayed(title) || wantsUnseen(title, id)));
      return fits ? [[title.titleId, { by, wanted }] as const] : [];
    }),
  );
