import { artUrl, posterUrl } from '../addon/catalog.js';
import { readAudiences } from '../db/audiences.js';
import { readVectors } from '../db/embeddings.js';
import { activeViewers, readLibrary } from '../db/labels.js';
import { usernames } from '../db/accounts.js';
import {
  countOpinions,
  isKnownTitle,
  readOpinions,
  readOwnTitles,
  readQuestionPool,
  readTitleCards,
  readViewerOpinions,
  skippedForThem,
} from '../db/opinions.js';
import { searchGroups } from './search-groups.js';
import { readNevers } from '../db/tastes.js';
import { readTitleFacts, readVotes } from '../db/title-facts.js';
import { readWatches } from '../db/watches.js';
import { engagement, isLook } from '../engine/engagement.js';
import { askedOfOthers, takeTurns } from '../engine/in-common.js';
import { params } from '../engine/params.js';
import { pickQuestions, questionRegions, type PoolTitle } from '../engine/questions.js';
import { isPlayed, isSeenAnswer, knownToHaveSeen, nobodyWatched, watchedByOthers } from '../engine/seen.js';
import { markedSince } from '../engine/who.js';
import { isImdbId } from '../jobs/library-row.js';
import type { rateLists } from './schema/rate.js';
import { titlesToLookAt } from './look-again.js';
import { cardIdOf, readCheck } from './still-never.js';
import { endsQuestion } from './who-questions.js';
import { type Place, whyNot } from './why-not.js';
import { type HouseholdDb, whenHouseholdGoes } from '../db/index.js';

// The page holds these ready, and asks for more while it still has some
const batch = 24;

// The pool's vectors and regions are slow to read and to build. They change only with the pool's titles, or with
// a title embedded again, which can wait for the next restart
// By household: the pool leaves out its library
const cached = new Map<number, { key: string; pool: PoolTitle[]; regions: ReturnType<typeof questionRegions> }>();
whenHouseholdGoes((household) => void cached.delete(household));
let loading: Promise<unknown> = Promise.resolve();

async function loadPool(db: HouseholdDb) {
  const found = await readQuestionPool(db, params.question_pool_size);
  const key = found.map(({ titleId }) => titleId).join();
  const before = cached.get(db.household);
  if (before?.key === key) return before;
  const held = new Map(before?.pool.map(({ titleId, vector }) => [titleId, vector]));
  const read = await readVectors(found.flatMap(({ titleId }) => (held.has(titleId) ? [] : [titleId])));
  const pool = found.map((title) => ({
    ...title,
    vector: held.get(title.titleId) ?? Float32Array.from(read.get(title.titleId)!),
  }));
  const loaded = { key, pool, regions: questionRegions(pool) };
  cached.set(db.household, loaded);
  return loaded;
}

/** One load at a time: two phones must not each read the whole pool. */
function questionPool(db: HouseholdDb) {
  const next = loading.then(() => loadPool(db));
  loading = next.catch(() => {});
  return next;
}

type Opinions = Awaited<ReturnType<typeof readOpinions>>;

/** The answers of the active viewers. A skip given for this one is left out where they ask for themselves. */
async function householdAnswers(db: HouseholdDb, viewerId: number, forThem: boolean): Promise<Opinions> {
  const active = new Set((await activeViewers(db)).map(({ id }) => id));
  return (await readOpinions(db)).filter(
    (answer) => active.has(answer.viewerId) && (forThem || answer.viewerId !== viewerId || !skippedForThem(answer)),
  );
}

/** `answers`, on a list of questions: a card the viewer has not answered says who else rated it, and not how. */
async function cards(db: HouseholdDb, viewerId: number, entries: { titleId: string; marked?: boolean }[], answers: Opinions = []) {
  const ids = entries.map(({ titleId }) => titleId);
  const found = await readTitleCards(db, ids);
  const watches = await readWatches(db, ids);
  const facts = await readTitleFacts(db, ids);
  const active = await activeViewers(db);
  const names = new Map(active.map(({ id, name }) => [id, name]));
  const byTitle = Map.groupBy(answers, (one) => one.titleId);
  return entries.map(({ titleId, marked }) => {
    const watch = watches.get(titleId)!;
    const given = byTitle.get(titleId) ?? [];
    const raters = given.some((one) => one.viewerId === viewerId)
      ? []
      : active.filter(({ id }) => given.some((one) => one.viewerId === id && isSeenAnswer(one.opinion))).map(({ name }) => name);
    return {
      id: titleId,
      ...found.get(titleId)!,
      poster: posterUrl(titleId),
      art: artUrl(titleId),
      facts: facts.get(titleId)!,
      played: isPlayed(watch),
      seen: knownToHaveSeen(watch, viewerId),
      watchedBy: watchedByOthers(watch, viewerId)?.map((id) => names.get(id)!),
      sourceMarked:
        (watch.seen.some((mark) => mark.viewerId === viewerId && mark.outsideSourceId) &&
          !(isPlayed(watch) && !watchedByOthers(watch, viewerId))) ||
        undefined,
      marked,
      ratedBy: raters.length ? raters : undefined,
    };
  });
}

async function discover(db: HouseholdDb, viewerId: number, held: string[], answers: Opinions, elsewhere: string[], never: ReadonlySet<string>) {
  const { pool, regions } = await questionPool(db);
  const inPool = new Set(pool.map(({ titleId }) => titleId));
  // An answered title that has since entered the library still counts where it belongs
  const gone = await readVectors(answers.flatMap(({ titleId }) => (inPool.has(titleId) ? [] : [titleId])));
  const picked = pickQuestions(
    { pool, viewerId, held, elsewhere, never, count: batch, answers: answers.map((answer) => ({ ...answer, vector: gone.get(answer.titleId) })) },
    regions,
  );
  return picked.map((titleId) => ({ titleId }));
}

/** The viewer's library titles, what they are likeliest to have finished first. */
async function libraryEntries(db: HouseholdDb, today: Date) {
  const stored = (await readLibrary(db)).filter(({ item }) => isImdbId(item.titleId) && !isLook(item));
  const audiences = await readAudiences(db, stored.map(({ item }) => item.titleId));
  // What nobody watched is as little in the library as what was only looked at (SPEC §8.3)
  const library = stored.filter(({ item }) => !nobodyWatched({ audience: audiences.get(item.titleId) }));
  return library
    .map(({ item, snapshots, episodes }) => ({
      titleId: item.titleId,
      audience: audiences.get(item.titleId)?.viewerIds,
      value: engagement(item, snapshots, episodes, today).value,
      lastWatched: item.lastWatched?.getTime() ?? 0,
      markedAt: markedSince(item, snapshots)?.getTime(),
      snapshots,
    }))
    .sort((a, b) => b.value - a.value || b.lastWatched - a.lastWatched || a.titleId.localeCompare(b.titleId));
}

/**
 * The library titles that may be the viewer's, without those held: those marked by hand that the viewer has not rated,
 * the latest mark first, and those not answered at all. `library` is every title that counts as in the library, asked
 * about or not.
 */
async function fromLibrary(db: HouseholdDb, viewerId: number, held: string[], today: Date, forThem: boolean) {
  const answers = (await readViewerOpinions(db, viewerId)).filter((one) => forThem || !skippedForThem(one));
  const given = new Map(answers.map((one) => [one.titleId, one]));
  // A title nobody has labelled joins every profile (SPEC §5.3), so every viewer is asked
  const entries = await libraryEntries(db, today);
  const open = entries.filter(
    ({ titleId, audience }) => !held.includes(titleId) && (audience?.includes(viewerId) ?? true),
  );
  const ended = ({ titleId, snapshots }: (typeof open)[number]) => {
    const own = given.get(titleId);
    return !!own && endsQuestion(own, snapshots);
  };
  const marked = open
    .filter((entry) => entry.markedAt !== undefined && !ended(entry))
    .sort((a, b) => b.markedAt! - a.markedAt!)
    .map(({ titleId }) => ({ titleId, marked: true }));
  const first = new Set(marked.map(({ titleId }) => titleId));
  // A skip given after a look leaves the title to be asked about
  const rest = open.filter((entry) => {
    const own = given.get(entry.titleId);
    return !first.has(entry.titleId) && (!own || (own.opinion === 'skip' && !ended(entry)));
  });
  return { marked, rest, library: new Set(entries.map(({ titleId }) => titleId)) };
}

/** The titles the viewer is asked about again, each with the answer that stands, and how many more wait. */
async function askedAgain(db: HouseholdDb, viewer: { id: number; slug: string }, held: string[], today: Date, forThem: boolean) {
  // What they said themselves is theirs to look at again
  const theirs = forThem ? await readOwnTitles(db, viewer.id) : new Set<string>();
  const waiting = (await titlesToLookAt(db, viewer, today)).filter(({ titleId }) => !held.includes(titleId) && !theirs.has(titleId));
  const next = waiting.slice(0, batch);
  const found = await cards(db, viewer.id, next);
  return {
    questions: found.map((card, i) => {
      const { opinion } = next[i]!;
      return { ...card, earlier: isSeenAnswer(opinion) ? opinion : undefined };
    }),
    left: waiting.length - next.length,
  };
}

/** The next titles for one list of one viewer, and how many answers they have given. */
export async function rateQuestions(
  db: HouseholdDb,
  viewer: { id: number; slug: string },
  list: (typeof rateLists)[number],
  held: string[],
  today: Date,
  forThem = false,
) {
  const answered = await countOpinions(db, viewer.id);
  if (list === 'again') return { answered, ...(await askedAgain(db, viewer, held, today, forThem)) };
  const { marked, rest, library } = await fromLibrary(db, viewer.id, held, today, forThem);
  const answers = await householdAnswers(db, viewer.id, forThem);
  const first = new Set(marked.map(({ titleId }) => titleId));
  // What was watched is asked about, whatever it is
  const nevers = list === 'discover' ? await readNevers(db, viewer.id) : [];
  const never = new Set(nevers.flatMap(({ titleIds }) => [...titleIds]));
  // The one exception: a title that fits them unusually well
  const found = await readCheck(db, viewer.id, nevers, today, forThem);
  const check = found && !held.includes(found.titleId) ? found : undefined;
  // Each list has its own of them, so that the two do not open with the same title
  const theirs = (await othersRated(viewer.id, list, answered, answers)).filter(
    (titleId) => !held.includes(titleId) && !never.has(titleId) && !first.has(titleId) && library.has(titleId) === (list === 'library'),
  );
  const ofTheirs = new Set(theirs);
  const own = list === 'discover' ? await discover(db, viewer.id, held, answers, theirs, never) : rest;
  const queue = takeTurns(
    theirs.map((titleId) => ({ titleId })),
    own.filter(({ titleId }) => !ofTheirs.has(titleId)),
    params.question_others_every,
    held.length,
  );
  // The marked lead the list the page opens with and close the other, from the far end (SPEC §8.3)
  const ordered = list === 'discover' ? [...marked, ...(check ? [{ titleId: check.titleId }] : []), ...queue] : [...queue, ...marked.toReversed()];
  const questions = await cards(db, viewer.id, ordered.slice(0, batch), answers);
  return {
    answered,
    questions: questions.map((card) => ({ ...card, check: card.id === check?.titleId ? { id: cardIdOf(check.key), name: check.name } : undefined })),
  };
}

/** What the viewer is asked because another rated it. In Discover a new viewer has the opening block first (SPEC §8.3). */
async function othersRated(viewerId: number, list: (typeof rateLists)[number], answered: number, answers: Opinions) {
  if (list === 'discover' && answered < params.question_spread_count) return [];
  return askedOfOthers(answers, viewerId, await readVotes(answers.map(({ titleId }) => titleId)));
}

/** Every answer of one viewer, the latest first. */
export async function rateAnswers(db: HouseholdDb, viewerId: number, place: Place) {
  const answers = await readViewerOpinions(db, viewerId);
  const found = await cards(db, viewerId, answers);
  const names = await usernames(db);
  // A card opened from the list says what the title's own page does
  const notes = await whyNot(db, answers.map(({ titleId }) => titleId), viewerId, place);
  return found.map((card, i) => ({
    ...card,
    opinion: answers[i]!.opinion,
    givenBy: names.get(answers[i]!.givenBy ?? ''),
    note: notes.get(card.id),
  }));
}

/** One title of the catalogue as the search would show it, or nothing. */
export async function rateTitle(db: HouseholdDb, viewerId: number, titleId: string, place: Place) {
  if (!(await isKnownTitle(titleId))) return undefined;
  const [found] = await answeredCards(db, viewerId, [titleId], place);
  return found;
}

/** Each title with the viewer's own answer and why it cannot be recommended. */
async function answeredCards(db: HouseholdDb, viewerId: number, ids: string[], place: Place) {
  const answers = new Map((await readViewerOpinions(db, viewerId)).map((one) => [one.titleId, one]));
  const names = await usernames(db);
  const notes = await whyNot(db, ids, viewerId, place);
  const found = await cards(db, viewerId, ids.map((titleId) => ({ titleId })));
  return found.map((card) => {
    const answer = answers.get(card.id);
    return { ...card, opinion: answer?.opinion, givenBy: names.get(answer?.givenBy ?? ''), note: notes.get(card.id) };
  });
}

/** The titles found by a description, as one group, the nearest first. */
export async function rateDescribed(db: HouseholdDb, viewerId: number, ids: string[], place: Place) {
  const byId = new Map((await answeredCards(db, viewerId, ids, place)).map((card) => [card.id, card]));
  const group = { key: 'description', kind: 'description' as const, label: 'Nearest to your description', total: byId.size, close: false };
  return ids.flatMap((id) => (byId.has(id) ? [{ ...byId.get(id)!, group }] : []));
}

/**
 * What answers `query`, group by group, each title with the viewer's own answer, why it cannot be recommended and the
 * group it was found in. A title may stand in two groups.
 */
export async function rateSearch(db: HouseholdDb, viewerId: number, query: string, place: Place, group?: string, from?: number) {
  if (!query) return [];
  const groups = await searchGroups(db, query, group, from);
  const cards = await answeredCards(db, viewerId, [...new Set(groups.flatMap(({ ids }) => ids))], place);
  const byId = new Map(cards.map((card) => [card.id, card]));
  return groups.flatMap(({ ids, ...found }) => ids.flatMap((id) => (byId.has(id) ? [{ ...byId.get(id)!, group: found }] : [])));
}
