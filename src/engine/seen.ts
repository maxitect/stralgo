import type { titleOpinions, viewers } from '../db/schema/index.js';
import { hasPlayed } from './engagement.js';
import type { ProfileInputs } from './profile.js';

type ViewerId = (typeof viewers.$inferSelect)['id'];
type Opinion = (typeof titleOpinions.$inferSelect)['opinion'];
type Title = Pick<ProfileInputs['titles'][number], 'item' | 'audience' | 'seen' | 'opinions'>;

/** The answers that say the title was seen. */
export const SEEN_ANSWERS = ['favourite', 'loved', 'liked', 'fine', 'disliked'] as const satisfies readonly Opinion[];
export const isSeenAnswer = (opinion: Opinion): opinion is (typeof SEEN_ANSWERS)[number] =>
  (SEEN_ANSWERS as readonly Opinion[]).includes(opinion);

/** Whether somebody of the household watched it. What counts as a play is said here alone. */
const played = ({ item }: Title) => !!item && hasPlayed(item);

/** Who the household says watched it. A guess says nothing. */
const confirmed = ({ audience }: Title) =>
  audience && audience.source !== 'guess' && audience.source !== 'auto' ? audience.viewerIds : undefined;

const marked = ({ seen }: Title, viewerId: ViewerId) => seen.some((mark) => mark.viewerId === viewerId);
const answerOf = ({ opinions }: Title, viewerId: ViewerId) => opinions?.find((one) => one.viewerId === viewerId)?.opinion;

/** It was watched, and the household says who: not this viewer. */
export const playedByOthers = (title: Title, viewerId: ViewerId) => {
  const audience = confirmed(title);
  return played(title) && !!audience && !audience.includes(viewerId);
};

/**
 * "This viewer has seen it" (SPEC §5.4): it was played and they are in its audience, or they marked it as seen before,
 * or they rated it as seen. With one viewer every audience is theirs.
 */
export function hasSeen(title: Title, viewerId: ViewerId): boolean {
  const own = answerOf(title, viewerId);
  return (
    (played(title) && !!confirmed(title)?.includes(viewerId)) ||
    marked(title, viewerId) ||
    (!!own && isSeenAnswer(own))
  );
}

/** Whose play it was: empty where nobody has said, and undefined where it was not played or was theirs (SPEC §8.3). */
export function watchedByOthers(title: Title, viewerId: ViewerId): ViewerId[] | undefined {
  const audience = confirmed(title);
  if (!played(title) || audience?.includes(viewerId)) return undefined;
  return [...(audience ?? [])];
}

/**
 * A seen answer of somebody outside the audience that they have not looked at since (SPEC §8.3). It may be true, or
 * given when no other answer was on offer. A look, or an answer given with every one on offer, dates `confirmedAt`
 * after the answer.
 */
export function isDoubtful(
  title: Title,
  viewerId: ViewerId,
  answer: Pick<typeof titleOpinions.$inferSelect, 'opinion' | 'updatedAt' | 'confirmedAt'>,
): boolean {
  return (
    isSeenAnswer(answer.opinion) &&
    playedByOthers(title, viewerId) &&
    !marked(title, viewerId) &&
    !(answer.confirmedAt && answer.confirmedAt > answer.updatedAt)
  );
}

/**
 * The viewers who said they would watch a title that only others have, by title (SPEC §6.1). Where nobody has said who
 * watched, the answer has to be newer than the last play.
 */
export function wantedUnseen({ viewers: household, titles }: ProfileInputs): Map<string, Set<ViewerId>> {
  return new Map(
    titles.flatMap((title) => {
      if (!played(title)) return [];
      const wanting = household.flatMap(({ id }) => {
        const own = title.opinions?.find((one) => one.viewerId === id);
        if (own?.opinion !== 'interested' || hasSeen(title, id)) return [];
        const after = own.updatedAt > (title.item!.lastWatched ?? title.item!.mtime);
        return confirmed(title) || after ? [id] : [];
      });
      return wanting.length ? [[title.titleId, new Set(wanting)] as const] : [];
    }),
  );
}
