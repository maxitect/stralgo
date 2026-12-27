import { posterUrl } from '../addon/catalog.js';
import { readAudiences } from '../db/audiences.js';
import { activeViewers, readLibrary } from '../db/labels.js';
import { readOpinions, readTitleCards } from '../db/opinions.js';
import { hasPlayed, isMarked, lastPlayed } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { likeliestAudience, playedAt } from '../engine/who.js';
import { isImdbId } from '../jobs/library-row.js';
import type { Household } from './who.js';

// More than a visit shows, so that the ones put off can be left out
const HELD = 30;
const SEEN = new Set(['favourite', 'loved', 'liked', 'fine', 'disliked']);

/** Every played library title, the latest first. */
export const playedTitles = async () =>
  (await readLibrary())
    .filter(({ item }) => isImdbId(item.titleId) && hasPlayed(item))
    .map(({ item }) => item)
    .sort((a, b) => lastPlayed(b).getTime() - lastPlayed(a).getTime() || a.titleId.localeCompare(b.titleId));

/**
 * What the home page asks (SPEC §5.4): who watched each played title nobody has answered for, and, for a
 * viewer, how they liked each recent one they watched.
 */
export async function whoQuestions({ timezone, language }: Household, viewerId: number | undefined, today: Date) {
  const active = await activeViewers();
  const ids = active.map(({ id }) => id);
  const slug = new Map(active.map((viewer) => [viewer.id, viewer.slug]));
  const slugs = (found: number[]) => found.map((id) => slug.get(id)!);

  const played = await playedTitles();
  const audiences = await readAudiences(played.map(({ titleId }) => titleId));
  const answers = Map.groupBy(await readOpinions(), ({ titleId }) => titleId);
  // With one viewer every title is theirs, with no source
  const confirmed = (titleId: string) => {
    const found = audiences.get(titleId);
    return found && found.source !== 'guess' && found.source !== 'auto' ? found.viewerIds : undefined;
  };
  const labelled = played.flatMap((item) => {
    const viewerIds = confirmed(item.titleId);
    return viewerIds ? [{ at: playedAt(item), viewerIds }] : [];
  });
  const recent = today.getTime() - params.who_rating_days * 86_400_000;

  const questions = played.flatMap((item) => {
    const given = answers.get(item.titleId) ?? [];
    const audience = confirmed(item.titleId);
    const mine = given.find((one) => one.viewerId === viewerId);
    const rated = !!mine && (SEEN.has(mine.opinion) || mine.opinion === 'skip');
    let ask: 'who' | 'how';
    if (!audience) ask = 'who';
    else if (viewerId !== undefined && audience.includes(viewerId) && !rated && !isMarked(item) && lastPlayed(item).getTime() >= recent)
      ask = 'how';
    else return [];
    const seen = ids.filter((id) => given.some((one) => one.viewerId === id && SEEN.has(one.opinion)));
    // A rating may be from before Stremio: when all have one, nothing is left to ask about but everything
    const known = ask === 'who' && seen.length < ids.length ? seen : [];
    return [{ item, ask, rated, known }];
  });

  const shown = questions.slice(0, HELD);
  const cards = await readTitleCards(shown.map(({ item }) => item.titleId));
  const day = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: timezone });
  return {
    perVisit: params.who_questions_per_visit,
    viewers: active.map((viewer) => ({ slug: viewer.slug, name: viewer.name })),
    questions: shown.map(({ item, ask, rated, known }) => {
      const { name, type, year } = cards.get(item.titleId)!;
      const at = playedAt(item);
      const guess = likeliestAudience(at, labelled, ids, timezone);
      return {
        id: item.titleId,
        name,
        type,
        year,
        poster: posterUrl(item.titleId),
        played: at && day.format(at),
        ask,
        known: slugs(known),
        rated,
        guess: { viewers: slugs(guess.viewerIds), when: guess.when },
      };
    }),
  };
}
