import type { titleOpinions, viewers } from '../db/schema/index.js';
import { hasPlayed, lastPlayed } from './engagement.js';
import type { ProfileInputs } from './profile.js';

type ViewerId = (typeof viewers.$inferSelect)['id'];
type Opinion = (typeof titleOpinions.$inferSelect)['opinion'];
type Title = Pick<ProfileInputs['titles'][number], 'item' | 'audience' | 'seen' | 'opinions'>;

/** The answers that say the title was seen. */
export const SEEN_ANSWERS = ['favourite', 'loved', 'liked', 'fine', 'disliked'] as const satisfies readonly Opinion[];
export const isSeenAnswer = (opinion: Opinion): opinion is (typeof SEEN_ANSWERS)[number] =>
  (SEEN_ANSWERS as readonly Opinion[]).includes(opinion);

/** Whether somebody of the household watched it. What counts as a play is said here alone. */
export const isPlayed = ({ item }: Pick<Title, 'item'>) => !!item && hasPlayed(item);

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
 * "This viewer has seen it" (SPEC §5.4): it was played and they are in its audience, or they marked it as seen before,
 * or they rated it as seen. With one viewer every audience is theirs.
 */
export function hasSeen(title: Title, viewerId: ViewerId): boolean {
  const own = answerOf(title, viewerId);
  return (
    (isPlayed(title) && !!confirmed(title)?.includes(viewerId)) ||
    marked(title, viewerId) ||
    (!!own && isSeenAnswer(own.opinion))
  );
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
