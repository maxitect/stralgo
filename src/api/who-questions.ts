import { posterUrl } from '../addon/catalog.js';
import { readAudiences } from '../db/audiences.js';
import { activeViewers, readLibrary } from '../db/labels.js';
import { readOpinions, readTitleCards, skippedForThem } from '../db/opinions.js';
import { readTitleFacts } from '../db/title-facts.js';
import { doneWatching, engagement, lastPlayed, wasWatched } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { isSeenAnswer } from '../engine/seen.js';
import { likeliestAudience, markedSince, playedAt, wasLookAt } from '../engine/who.js';
import { isImdbId } from '../jobs/library-row.js';
import type { Household } from './who.js';
import type { HouseholdDb } from '../db/index.js';

// More than a visit shows, so that the ones put off can be left out
const HELD = 30;
/** Whether an answer leaves nothing to ask its viewer about how the title was. */
export const isRated = (opinion: Parameters<typeof isSeenAnswer>[0]) => isSeenAnswer(opinion) || opinion === 'skip';

/** Whether an answer ends the question: a skip given after a look does not (SPEC §5.4). */
export const endsQuestion = (
  { opinion, updatedAt, confirmedAt }: Pick<Awaited<ReturnType<typeof readOpinions>>[number], 'opinion' | 'updatedAt' | 'confirmedAt'>,
  snapshots: Parameters<typeof wasLookAt>[0],
  // One that replaced an answer asked about again keeps that one's age, and was given at `confirmedAt`
) => isRated(opinion) && !(opinion === 'skip' && wasLookAt(snapshots, confirmedAt ?? updatedAt));

// A film left part way, between a look and a finish
const LEFT = new Set<ReturnType<typeof engagement>['kind']>(['unfinished', 'abandoned', 'sampled']);

/** Every watched library title, the latest first. */
const playedLibrary = async (db: HouseholdDb) =>
  (await readLibrary(db))
    .filter(({ item }) => isImdbId(item.titleId) && wasWatched(item))
    .sort((a, b) => lastPlayed(b.item).getTime() - lastPlayed(a.item).getTime() || a.item.titleId.localeCompare(b.item.titleId));

export const playedTitles = async (db: HouseholdDb) => (await playedLibrary(db)).map(({ item }) => item);

/**
 * What is not answered yet (SPEC §5.4): who watched each title, and, for a viewer, how they liked each one they
 * watched. `done` is when a title was finished or left. A film is asked about only once it was, or once it is marked,
 * and so is how a series was. `marked` is when a mark by hand was first seen: a viewer who has rated such a title is
 * asked nothing of it, and it has no `played`, the time of a play. `forThem`: somebody else is asked, for whom a skip
 * that was given for the viewer ends the question too.
 */
export async function openQuestions(db: HouseholdDb, viewerId: number | undefined, today: Date, forThem = false) {
  const active = await activeViewers(db);
  const ids = active.map(({ id }) => id);

  const played = await playedLibrary(db);
  const audiences = await readAudiences(db, played.map(({ item }) => item.titleId));
  const answers = Map.groupBy(await readOpinions(db), ({ titleId }) => titleId);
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
    const mine = given.find((one) => one.viewerId === viewerId && (forThem || !skippedForThem(one)));
    const rated = !!mine && endsQuestion(mine, snapshots);
    const marked = markedSince(item, snapshots);
    if (marked && rated) return [];
    const done = doneWatching(item, episodes, today);
    const over = !!marked || !!done;
    if (item.stremioType !== 'series' && !over) return [];
    let ask: 'who' | 'how';
    if (!audience) ask = 'who';
    else if (viewerId !== undefined && audience.includes(viewerId) && !rated && over) ask = 'how';
    else return [];
    const seen = ids.filter((id) => given.some((one) => one.viewerId === id && isSeenAnswer(one.opinion)));
    // A rating may be from before Stremio: when all have one, nothing is left to ask about but everything
    const known = ask === 'who' && seen.length < ids.length ? seen : [];
    const left =
      item.stremioType !== 'series' && !marked && LEFT.has(engagement(item, snapshots, episodes, today).kind);
    return [{ item, snapshots, episodes, ask, rated, known, done, over, left, marked, played: marked ? null : playedAt(item) }];
  });
  return { active, labelled, questions };
}

type Open = Awaited<ReturnType<typeof openQuestions>>;

/** Whether a mark was made since `since`: the first snapshot of a title can show an old one, which Stremio dates. */
export const isMarkedSince = ({ item, marked }: Pick<Open['questions'][number], 'item' | 'marked'>, since: Date) =>
  !!marked && marked >= since && lastPlayed(item) >= since;

/** The questions as a page shows them, with the audience to highlight. */
export async function questionCards(db: HouseholdDb, { timezone, language }: Household, { active, labelled }: Omit<Open, 'questions'>, shown: Open['questions']) {
  const ids = active.map(({ id }) => id);
  const slug = new Map(active.map((viewer) => [viewer.id, viewer.slug]));
  const slugs = (found: number[]) => found.map((id) => slug.get(id)!);
  const cards = await readTitleCards(db, shown.map(({ item }) => item.titleId));
  const facts = await readTitleFacts(db, shown.map(({ item }) => item.titleId));
  const day = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: timezone });
  return shown.map(({ item, ask, rated, known, over, left, marked, played }) => {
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
      left,
      marked: !!marked,
      guess: { viewers: slugs(guess.viewerIds), when: guess.when },
    };
  });
}

/** What the home page asks: every title nobody has answered for, and how the viewer liked the recent ones. */
export async function whoQuestions(db: HouseholdDb, household: Household, viewerId: number | undefined, today: Date, forThem = false) {
  const open = await openQuestions(db, viewerId, today, forThem);
  const recent = new Date(today.getTime() - params.who_rating_days * 86_400_000);
  const asked = open.questions.filter((question) => {
    const { item, ask, done, marked } = question;
    if (ask === 'who') return true;
    return marked ? isMarkedSince(question, recent) : (done ?? lastPlayed(item)) >= recent;
  });
  return {
    perVisit: params.who_questions_per_visit,
    viewers: open.active.map((viewer) => ({ slug: viewer.slug, name: viewer.name })),
    questions: await questionCards(db, household, open, asked.slice(0, HELD)),
  };
}
