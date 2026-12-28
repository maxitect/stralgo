import { posterUrl } from '../addon/catalog.js';
import { readAudiences } from '../db/audiences.js';
import { activeViewers, readLibrary } from '../db/labels.js';
import { readOpinions, readTitleCards } from '../db/opinions.js';
import { doneWatching, hasPlayed, lastPlayed } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { isSeenAnswer } from '../engine/seen.js';
import { likeliestAudience, markedSince, playedAt } from '../engine/who.js';
import { readTitleFacts } from '../db/title-facts.js';
import { isImdbId } from '../jobs/library-row.js';
import type { Household } from './who.js';

// More than a visit shows, so that the ones put off can be left out
const HELD = 30;
/** Whether an answer leaves nothing to ask its viewer about how the title was. */
export const isRated = (opinion: Parameters<typeof isSeenAnswer>[0]) => isSeenAnswer(opinion) || opinion === 'skip';

/** Every played library title, the latest first. */
const playedLibrary = async () =>
  (await readLibrary())
    .filter(({ item }) => isImdbId(item.titleId) && hasPlayed(item))
    .sort((a, b) => lastPlayed(b.item).getTime() - lastPlayed(a.item).getTime() || a.item.titleId.localeCompare(b.item.titleId));

export const playedTitles = async () => (await playedLibrary()).map(({ item }) => item);

/**
 * What is not answered yet (SPEC §5.4): who watched each played title, and, for a viewer, how they liked each one they
 * watched. `done` is when a title was finished or left, and a series is asked about only once it was, or once it is
 * marked. `marked` is when a mark by hand was first seen: a viewer who has rated such a title is asked nothing of it, and it
 * has no `played`, the time of a play.
 */
export async function openQuestions(viewerId: number | undefined, today: Date) {
  const active = await activeViewers();
  const ids = active.map(({ id }) => id);

  const played = await playedLibrary();
  const audiences = await readAudiences(played.map(({ item }) => item.titleId));
  const answers = Map.groupBy(await readOpinions(), ({ titleId }) => titleId);
  // With one viewer every title is theirs, with no source
  const confirmed = (titleId: string) => {
    const found = audiences.get(titleId);
    return found && found.source !== 'guess' && found.source !== 'auto' ? found.viewerIds : undefined;
  };
  const labelled = played.flatMap(({ item }) => {
    const viewerIds = confirmed(item.titleId);
    return viewerIds ? [{ at: playedAt(item), viewerIds }] : [];
  });

  const questions = played.flatMap(({ item, snapshots, episodes }) => {
    const given = answers.get(item.titleId) ?? [];
    const audience = confirmed(item.titleId);
    const mine = given.find((one) => one.viewerId === viewerId);
    const rated = !!mine && isRated(mine.opinion);
    const marked = markedSince(item, snapshots);
    if (marked && rated) return [];
    const done = doneWatching(item, episodes, today);
    const over = !!marked || item.stremioType !== 'series' || !!done;
    let ask: 'who' | 'how';
    if (!audience) ask = 'who';
    else if (viewerId !== undefined && audience.includes(viewerId) && !rated && over) ask = 'how';
    else return [];
    const seen = ids.filter((id) => given.some((one) => one.viewerId === id && isSeenAnswer(one.opinion)));
    // A rating may be from before Stremio: when all have one, nothing is left to ask about but everything
    const known = ask === 'who' && seen.length < ids.length ? seen : [];
    return [{ item, snapshots, episodes, ask, rated, known, done, over, marked, played: marked ? null : playedAt(item) }];
  });
  return { active, labelled, questions };
}

type Open = Awaited<ReturnType<typeof openQuestions>>;

/** Whether a mark was made since `since`: the first snapshot of a title can show an old one, which Stremio dates. */
export const isMarkedSince = ({ item, marked }: Pick<Open['questions'][number], 'item' | 'marked'>, since: Date) =>
  !!marked && marked >= since && lastPlayed(item) >= since;

/** The questions as a page shows them, with the audience to highlight. */
export async function questionCards({ timezone, language }: Household, { active, labelled }: Omit<Open, 'questions'>, shown: Open['questions']) {
  const ids = active.map(({ id }) => id);
  const slug = new Map(active.map((viewer) => [viewer.id, viewer.slug]));
  const slugs = (found: number[]) => found.map((id) => slug.get(id)!);
  const cards = await readTitleCards(shown.map(({ item }) => item.titleId));
  const facts = await readTitleFacts(shown.map(({ item }) => item.titleId));
  const day = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: timezone });
  return shown.map(({ item, ask, rated, known, over, marked, played }) => {
    const { name, type, year, genres } = cards.get(item.titleId)!;
    const guess = likeliestAudience(played, labelled, ids, timezone);
    return {
      id: item.titleId,
      name,
      type,
      year,
      genres,
      facts: facts.get(item.titleId)!,
      poster: posterUrl(item.titleId),
      played: played && day.format(played),
      ask,
      known: slugs(known),
      rated,
      over,
      marked: !!marked,
      guess: { viewers: slugs(guess.viewerIds), when: guess.when },
    };
  });
}

/** What the home page asks: every title nobody has answered for, and how the viewer liked the recent ones. */
export async function whoQuestions(household: Household, viewerId: number | undefined, today: Date) {
  const open = await openQuestions(viewerId, today);
  const recent = new Date(today.getTime() - params.who_rating_days * 86_400_000);
  const asked = open.questions.filter((question) => {
    const { item, ask, done, marked } = question;
    if (ask === 'who') return true;
    return marked ? isMarkedSince(question, recent) : ((item.stremioType === 'series' && done) || lastPlayed(item)) >= recent;
  });
  return {
    perVisit: params.who_questions_per_visit,
    viewers: open.active.map((viewer) => ({ slug: viewer.slug, name: viewer.name })),
    questions: await questionCards(household, open, asked.slice(0, HELD)),
  };
}
