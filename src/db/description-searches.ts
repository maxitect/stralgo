// SPEC §8.3: the titles nearest to what somebody described
import { createHash } from 'node:crypto';
import { and, count, eq, gt, isNotNull, lt, sql, type SQL } from 'drizzle-orm';
import { params } from '../engine/params.js';
import { isImdbId } from '../jobs/library-row.js';
import { plain, readFacts, said } from './description-facts.js';
import { getDb } from './index.js';
import {
  currentModel,
  descriptionSearches,
  embeddingModels,
  people,
  titleEmbeddings,
  titlePeople,
  titles,
} from './schema/index.js';
import { categoryMembers } from './title-search.js';

/** Turns the words into a vector of `currentModel`, or throws. */
export type Embed = (words: string) => Promise<number[]>;

export const pruneDescriptionSearches = () =>
  getDb().delete(descriptionSearches).where(lt(descriptionSearches.requestedAt, sql`now() - interval '1 day'`));

type Refusal = 'limited' | 'limited_day';
type Asked = number[] | Refusal;
type Claim = { vector: number[] } | { refusal: Refusal } | { id: number };

// One process serves the pages, so a second tap on the way to the service waits for the first
const onTheWay = new Map<string, Promise<Asked>>();

async function ask(userId: string, hash: string, words: string, embed: Embed): Promise<Asked> {
  const claimed = await getDb().transaction(async (tx): Promise<Claim> => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.describe.${userId}`}))`);
    await tx.delete(descriptionSearches).where(lt(descriptionSearches.requestedAt, sql`now() - interval '1 day'`));
    const mine = eq(descriptionSearches.userId, userId);
    const [paid] = await tx
      .select({ embedding: descriptionSearches.embedding })
      .from(descriptionSearches)
      .where(
        and(mine, eq(descriptionSearches.wordsHash, hash), eq(descriptionSearches.modelId, currentModel.id), isNotNull(descriptionSearches.embedding)),
      )
      .limit(1);
    if (paid) return { vector: paid.embedding! };
    for (const [span, limit, refusal] of [
      ['1 minute', params.description_per_minute, 'limited'],
      ['1 day', params.description_per_day, 'limited_day'],
    ] as const) {
      const [asked] = await tx
        .select({ count: count() })
        .from(descriptionSearches)
        .where(and(mine, gt(descriptionSearches.requestedAt, sql`now() - ${span}::interval`)));
      if (asked!.count >= limit) return { refusal };
    }
    // Counted before it is sent, so that one that fails counts too
    const [row] = await tx.insert(descriptionSearches).values({ userId, wordsHash: hash }).returning({ id: descriptionSearches.id });
    return { id: row!.id };
  });
  if ('vector' in claimed) return claimed.vector;
  if ('refusal' in claimed) return claimed.refusal;
  const vector = await embed(words);
  await getDb().insert(embeddingModels).values(currentModel).onConflictDoNothing();
  await getDb()
    .update(descriptionSearches)
    .set({ embedding: vector, modelId: currentModel.id })
    .where(eq(descriptionSearches.id, claimed.id));
  return vector;
}

/** The titles of each person named in full in the words, and whether they are to be left out. */
async function namedPeople(words: string[]): Promise<{ titleIds: string[]; refused: boolean }[]> {
  const phrases = [2, 3].flatMap((length) =>
    words.slice(0, words.length - length + 1).map((_, from) => ({ name: words.slice(from, from + length).join(' '), from, to: from + length })),
  );
  if (!phrases.length) return [];
  const rows = await getDb()
    .select({ name: sql<string>`public.search_fold(${people.name})`, titleId: titlePeople.titleId })
    .from(people)
    .innerJoin(titlePeople, eq(titlePeople.personId, people.id))
    .where(
      sql`public.search_terms(${people.name}) && ${sql.param(words)}::text[] and public.search_fold(${people.name}) = any(${sql.param(phrases.map(({ name }) => name))}::text[])`,
    );
  const byName = Map.groupBy(rows, ({ name }) => name);
  const refused = new Set<number>();
  const found = phrases
    .filter(({ name }) => byName.has(name))
    .sort((a, b) => a.from - b.from)
    .map(({ name, from, to }) => {
      const how = said(words, from, refused);
      if (how === 'refused') refused.add(to);
      return { how, titleIds: byName.get(name)!.map(({ titleId }) => titleId) };
    });
  const either = found.some(({ how }) => how === 'either');
  // A film about somebody is seldom one with them, and "one or the other" asks for no title with both
  return found
    .filter(({ how }) => how === 'refused' || (how === 'plainly' && !either))
    .map(({ how, titleIds }) => ({ titleIds, refused: how === 'refused' }));
}

const among = (ids: Iterable<string>) => sql`${titles.imdbId} = any(${sql.param([...ids])}::text[])`;

/** The titles that hold what the words say plainly, the nearest in meaning first. */
export async function nearest(words: string, vector: number[]): Promise<string[]> {
  const { type, years, categories, excluded } = readFacts(words);
  const members = await categoryMembers([...categories, ...excluded]);
  const distance = sql`${titleEmbeddings.embedding} <=> ${JSON.stringify(vector)}::vector`;
  const wanted: (SQL | undefined)[] = [
    eq(titleEmbeddings.modelId, currentModel.id),
    sql`${distance} <= ${params.description_max_distance}`,
    type && eq(titles.type, type),
    years && sql`extract(year from ${titles.releaseDate}) between ${years[0]} and ${years[1]}`,
    // One that nothing is sorted into yet would hide everything
    ...categories.flatMap((slug) => (members.get(slug)!.size ? [among(members.get(slug)!)] : [])),
    ...excluded.map((slug) => sql`not ${among(members.get(slug)!)}`),
    ...(await namedPeople(plain(words).split(' '))).map(({ titleIds, refused }) => (refused ? sql`not ${among(titleIds)}` : among(titleIds))),
  ];
  const rows = await getDb()
    .select({ id: titles.imdbId })
    .from(titleEmbeddings)
    .innerJoin(titles, eq(titles.imdbId, titleEmbeddings.titleId))
    .where(and(...wanted))
    // Not by the index, which reads only some of the nearest and would lose those that are then filtered out
    .orderBy(sql`(${distance}) + 0`, titles.imdbId)
    .limit(params.description_results);
  return rows.map(({ id }) => id).filter(isImdbId);
}

/** The titles nearest to the words, or why the service was not asked. Throws where it did not answer. */
export async function describedTitles(userId: string, words: string, embed: Embed) {
  const fold = plain(words);
  // Signs alone say nothing, and would all count as the same words
  if (!fold) return [];
  const hash = createHash('sha256').update(fold).digest('hex');
  const key = `${userId} ${hash}`;
  let vector = onTheWay.get(key);
  if (!vector) {
    vector = ask(userId, hash, words, embed).finally(() => onTheWay.delete(key));
    onTheWay.set(key, vector);
  }
  const found = await vector;
  return typeof found === 'string' ? found : nearest(words, found);
}
