import { artUrl, posterUrl } from '../addon/catalog.js';
import { readAudiences } from '../db/audiences.js';
import { readVectors } from '../db/embeddings.js';
import { readLibrary } from '../db/labels.js';
import { countOpinions, readOpinions, readQuestionPool, readTitleCards, readViewerOpinions } from '../db/opinions.js';
import { searchTitles } from '../db/title-search.js';
import { engagement, hasPlayed } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { pickQuestions, questionRegions, type PoolTitle } from '../engine/questions.js';
import { isImdbId } from '../jobs/library-row.js';
import type { rateLists } from './schema/rate.js';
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

async function cards(entries: { titleId: string; played?: boolean }[]) {
  const found = await readTitleCards(entries.map(({ titleId }) => titleId));
  return entries.map(({ titleId, played = false }) => ({
    id: titleId,
    ...found.get(titleId)!,
    poster: posterUrl(titleId),
    art: artUrl(titleId),
    played,
  }));
}

async function discover(viewerId: number, held: string[]) {
  const { pool, regions } = await questionPool();
  const inPool = new Set(pool.map(({ titleId }) => titleId));
  const answers = await readOpinions();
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
  const library = (await readLibrary()).filter(({ item }) => isImdbId(item.titleId));
  const audiences = await readAudiences(library.map(({ item }) => item.titleId));
  return library
    .map(({ item, snapshots, episodes }) => ({
      titleId: item.titleId,
      audience: audiences.get(item.titleId)?.viewerIds,
      played: hasPlayed(item),
      value: engagement(item, snapshots, episodes, today).value,
      lastWatched: item.lastWatched?.getTime() ?? 0,
    }))
    .sort((a, b) => b.value - a.value || b.lastWatched - a.lastWatched || a.titleId.localeCompare(b.titleId));
}

async function fromLibrary(viewerId: number, held: string[], today: Date) {
  const asked = new Set([...held, ...(await readViewerOpinions(viewerId)).map(({ titleId }) => titleId)]);
  // A title nobody has labelled joins every profile (SPEC §5.3), so every viewer is asked
  return (await libraryEntries(today))
    .filter(({ titleId, audience }) => !asked.has(titleId) && (audience?.includes(viewerId) ?? true))
    .slice(0, batch);
}

/** The next titles for one list of one viewer, and how many answers they have given. */
export async function rateQuestions(viewerId: number, list: (typeof rateLists)[number], held: string[], today: Date) {
  const entries = list === 'discover' ? await discover(viewerId, held) : await fromLibrary(viewerId, held, today);
  return { answered: await countOpinions(viewerId), questions: await cards(entries) };
}

/** Every answer of one viewer, the latest first. */
export async function rateAnswers(viewerId: number) {
  const answers = await readViewerOpinions(viewerId);
  const played = new Set((await readLibrary()).flatMap(({ item }) => (hasPlayed(item) ? [item.titleId] : [])));
  const found = await cards(answers.map(({ titleId }) => ({ titleId, played: played.has(titleId) })));
  return found.map((card, i) => ({ ...card, opinion: answers[i]!.opinion }));
}

const RESULTS = 20;

/** The titles whose name holds `query`, each with the viewer's own answer and why it cannot be recommended. */
export async function rateSearch(viewerId: number, query: string, today: Date) {
  if (!query) return [];
  const ids = (await searchTitles(query, RESULTS)).filter(isImdbId);
  const answers = new Map((await readViewerOpinions(viewerId)).map((one) => [one.titleId, one.opinion]));
  const played = new Set((await readLibrary()).flatMap(({ item }) => (hasPlayed(item) ? [item.titleId] : [])));
  const notes = await whyNot(ids, viewerId, today);
  const found = await cards(ids.map((titleId) => ({ titleId, played: played.has(titleId) })));
  return found.map((card) => ({ ...card, opinion: answers.get(card.id), note: notes.get(card.id) }));
}
