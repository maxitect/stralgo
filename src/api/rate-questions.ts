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
import { searchTitles } from '../db/title-search.js';
import { readTitleFacts } from '../db/title-facts.js';
import { readWatches } from '../db/watches.js';
import { engagement, isLook } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { pickQuestions, questionRegions, type PoolTitle } from '../engine/questions.js';
import { hasSeen, isDoubtful, isPlayed, isSeenAnswer, watchedByOthers } from '../engine/seen.js';
import { markedSince } from '../engine/who.js';
import { isImdbId } from '../jobs/library-row.js';
import type { rateLists } from './schema/rate.js';
import { titlesToLookAt } from './look-again.js';
import { endsQuestion } from './who-questions.js';
import { whyNot } from './why-not.js';

// The page holds these ready, and asks for more while it still has some
const batch = 24;

// The pool's vectors and regions are slow to read and to build. They change only with the pool's titles, or with
// a title embedded again, which can wait for the next restart
let cached: { key: string; pool: PoolTitle[]; regions: ReturnType<typeof questionRegions> } | undefined;
let loading: Promise<unknown> = Promise.resolve();

async function loadPool() {
  const found = await readQuestionPool(params.question_pool_size);
  const key = found.map(({ titleId }) => titleId).join();
  if (cached?.key !== key) {
    const held = new Map(cached?.pool.map(({ titleId, vector }) => [titleId, vector]));
    const read = await readVectors(found.flatMap(({ titleId }) => (held.has(titleId) ? [] : [titleId])));
    const pool = found.map((title) => ({
      ...title,
      vector: held.get(title.titleId) ?? Float32Array.from(read.get(title.titleId)!),
    }));
    cached = { key, pool, regions: questionRegions(pool) };
  }
  return cached;
}

/** One load at a time: two phones must not each read the whole pool. */
function questionPool() {
  const next = loading.then(loadPool);
  loading = next.catch(() => {});
  return next;
}

async function cards(viewerId: number, entries: { titleId: string; marked?: boolean }[]) {
  const ids = entries.map(({ titleId }) => titleId);
  const found = await readTitleCards(ids);
  const watches = await readWatches(ids);
  const facts = await readTitleFacts(ids);
  const names = new Map((await activeViewers()).map(({ id, name }) => [id, name]));
  return entries.map(({ titleId, marked }) => {
    const watch = watches.get(titleId)!;
    return {
      id: titleId,
      ...found.get(titleId)!,
      poster: posterUrl(titleId),
      art: artUrl(titleId),
      facts: facts.get(titleId)!,
      played: isPlayed(watch),
      // An answer that may be false is mended with every answer on offer, wherever it is met
      seen: hasSeen(watch, viewerId) && !isDoubtful(watch, viewerId),
      watchedBy: watchedByOthers(watch, viewerId)?.map((id) => names.get(id)!),
      marked,
    };
  });
}

async function discover(viewerId: number, held: string[], forThem: boolean) {
  const { pool, regions } = await questionPool();
  const inPool = new Set(pool.map(({ titleId }) => titleId));
  const answers = (await readOpinions()).filter(
    (answer) => forThem || answer.viewerId !== viewerId || !skippedForThem(answer),
  );
  // An answered title that has since entered the library still counts where it belongs
  const gone = await readVectors(answers.flatMap(({ titleId }) => (inPool.has(titleId) ? [] : [titleId])));
  const picked = pickQuestions(
    { pool, viewerId, held, count: batch, answers: answers.map((answer) => ({ ...answer, vector: gone.get(answer.titleId) })) },
    regions,
  );
  return picked.map((titleId) => ({ titleId }));
}

/** The viewer's library titles, what they are likeliest to have finished first. */
async function libraryEntries(today: Date) {
  const library = (await readLibrary()).filter(({ item }) => isImdbId(item.titleId) && !isLook(item));
  const audiences = await readAudiences(library.map(({ item }) => item.titleId));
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
 * the latest mark first, and those not answered at all.
 */
async function fromLibrary(viewerId: number, held: string[], today: Date, forThem: boolean) {
  const answers = (await readViewerOpinions(viewerId)).filter((one) => forThem || !skippedForThem(one));
  const given = new Map(answers.map((one) => [one.titleId, one]));
  // A title nobody has labelled joins every profile (SPEC §5.3), so every viewer is asked
  const open = (await libraryEntries(today)).filter(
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
  return { marked, rest };
}

/** The titles the viewer is asked about again, each with the answer that stands, and how many more wait. */
async function askedAgain(viewer: { id: number; slug: string }, held: string[], today: Date, forThem: boolean) {
  // What they said themselves is theirs to look at again
  const theirs = forThem ? await readOwnTitles(viewer.id) : new Set<string>();
  const waiting = (await titlesToLookAt(viewer, today)).filter(({ titleId }) => !held.includes(titleId) && !theirs.has(titleId));
  const next = waiting.slice(0, batch);
  const found = await cards(viewer.id, next);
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
  viewer: { id: number; slug: string },
  list: (typeof rateLists)[number],
  held: string[],
  today: Date,
  forThem = false,
) {
  const answered = await countOpinions(viewer.id);
  if (list === 'again') return { answered, ...(await askedAgain(viewer, held, today, forThem)) };
  const { marked, rest } = await fromLibrary(viewer.id, held, today, forThem);
  const others = list === 'discover' ? await discover(viewer.id, held, forThem) : rest;
  return { answered, questions: await cards(viewer.id, [...marked, ...others].slice(0, batch)) };
}

/** Every answer of one viewer, the latest first. */
export async function rateAnswers(viewerId: number) {
  const answers = await readViewerOpinions(viewerId);
  const found = await cards(viewerId, answers);
  const names = await usernames();
  return found.map((card, i) => ({ ...card, opinion: answers[i]!.opinion, givenBy: names.get(answers[i]!.givenBy ?? '') }));
}

const RESULTS = 20;

/** One title of the catalogue as the search would show it, or nothing. */
export async function rateTitle(viewerId: number, titleId: string, today: Date) {
  if (!(await isKnownTitle(titleId))) return undefined;
  const [found] = await answeredCards(viewerId, [titleId], today);
  return found;
}

/** Each title with the viewer's own answer and why it cannot be recommended. */
async function answeredCards(viewerId: number, ids: string[], today: Date) {
  const answers = new Map((await readViewerOpinions(viewerId)).map((one) => [one.titleId, one]));
  const names = await usernames();
  const notes = await whyNot(ids, viewerId, today);
  const found = await cards(viewerId, ids.map((titleId) => ({ titleId })));
  return found.map((card) => {
    const answer = answers.get(card.id);
    return { ...card, opinion: answer?.opinion, givenBy: names.get(answer?.givenBy ?? ''), note: notes.get(card.id) };
  });
}

/** The titles whose name holds `query`, each with the viewer's own answer and why it cannot be recommended. */
export async function rateSearch(viewerId: number, query: string, today: Date) {
  if (!query) return [];
  return answeredCards(viewerId, (await searchTitles(query, RESULTS)).filter(isImdbId), today);
}
