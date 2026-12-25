import { and, asc, count, desc, eq, inArray, lte } from 'drizzle-orm';
import { getDb } from './index.js';
import { conceptTastes, imdbRatings, keywords, people, personTastes, titleGenres, titleKeywords, titles, viewers } from './schema/index.js';

type PersonTaste = typeof personTastes.$inferSelect;
type ConceptTaste = typeof conceptTastes.$inferSelect;

/** Stores a viewer's answer about a person. An older one than is stored is left out: it was queued. */
export async function writePersonTaste(taste: PersonTaste) {
  await getDb()
    .insert(personTastes)
    .values(taste)
    .onConflictDoUpdate({
      target: [personTastes.viewerId, personTastes.personId],
      set: { answer: taste.answer, answeredAt: taste.answeredAt },
      setWhere: lte(personTastes.answeredAt, taste.answeredAt),
    });
}

export async function writeConceptTaste(taste: ConceptTaste) {
  await getDb()
    .insert(conceptTastes)
    .values(taste)
    .onConflictDoUpdate({
      target: [conceptTastes.viewerId, conceptTastes.concept],
      set: { answer: taste.answer, answeredAt: taste.answeredAt },
      setWhere: lte(conceptTastes.answeredAt, taste.answeredAt),
    });
}

/** Takes an answer back, unless a later one has replaced it. */
export async function deletePersonTaste({ viewerId, personId }: Pick<PersonTaste, 'viewerId' | 'personId'>, at: Date) {
  await getDb()
    .delete(personTastes)
    .where(and(eq(personTastes.viewerId, viewerId), eq(personTastes.personId, personId), lte(personTastes.answeredAt, at)));
}

export async function deleteConceptTaste({ viewerId, concept }: Pick<ConceptTaste, 'viewerId' | 'concept'>, at: Date) {
  await getDb()
    .delete(conceptTastes)
    .where(and(eq(conceptTastes.viewerId, viewerId), eq(conceptTastes.concept, concept), lte(conceptTastes.answeredAt, at)));
}

export async function countTastes(viewerId: number): Promise<number> {
  const db = getDb();
  const [ofPeople] = await db.select({ count: count() }).from(personTastes).where(eq(personTastes.viewerId, viewerId));
  const [ofConcepts] = await db.select({ count: count() }).from(conceptTastes).where(eq(conceptTastes.viewerId, viewerId));
  return ofPeople!.count + ofConcepts!.count;
}

export const readViewerPersonTastes = (viewerId: number) =>
  getDb()
    .select()
    .from(personTastes)
    .where(eq(personTastes.viewerId, viewerId))
    .orderBy(desc(personTastes.answeredAt), asc(personTastes.personId));

export const readViewerConceptTastes = (viewerId: number) =>
  getDb()
    .select()
    .from(conceptTastes)
    .where(eq(conceptTastes.viewerId, viewerId))
    .orderBy(desc(conceptTastes.answeredAt), asc(conceptTastes.concept));

/** The answers of the active viewers that act beyond their own page: every one but `fine` and `skip`. */
export async function readStatedTastes() {
  const db = getDb();
  const stated = ['love', 'less', 'never'] as const;
  return {
    people: await db
      .select({
        viewerId: personTastes.viewerId,
        personId: personTastes.personId,
        name: people.name,
        answer: personTastes.answer,
        answeredAt: personTastes.answeredAt,
      })
      .from(personTastes)
      .innerJoin(people, eq(people.id, personTastes.personId))
      .innerJoin(viewers, eq(viewers.id, personTastes.viewerId))
      .where(and(eq(viewers.active, true), inArray(personTastes.answer, stated)))
      .orderBy(desc(personTastes.answeredAt), asc(people.name), asc(people.id)),
    concepts: await db
      .select({
        viewerId: conceptTastes.viewerId,
        concept: conceptTastes.concept,
        answer: conceptTastes.answer,
        answeredAt: conceptTastes.answeredAt,
      })
      .from(conceptTastes)
      .innerJoin(viewers, eq(viewers.id, conceptTastes.viewerId))
      .where(and(eq(viewers.active, true), inArray(conceptTastes.answer, stated)))
      .orderBy(desc(conceptTastes.answeredAt), asc(conceptTastes.concept)),
  };
}

/** The genres and keywords of the catalogue's titles, those the concepts name alone. */
export async function readConceptTags(named: readonly { genres: readonly number[]; keywords: readonly string[] }[]) {
  const db = getDb();
  return {
    genres: await db
      .select()
      .from(titleGenres)
      .where(inArray(titleGenres.genreId, [...new Set(named.flatMap((one) => one.genres))])),
    keywords: await db
      .select({ titleId: titleKeywords.titleId, name: keywords.name })
      .from(titleKeywords)
      .innerJoin(keywords, eq(keywords.id, titleKeywords.keywordId))
      .where(inArray(keywords.name, [...new Set(named.flatMap((one) => one.keywords))])),
  };
}

/** Each title's type and IMDb votes. */
export async function readTitleSizes() {
  const found = await getDb()
    .select({ titleId: titles.imdbId, type: titles.type, votes: imdbRatings.voteCount })
    .from(titles)
    .leftJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId));
  return new Map(found.map(({ titleId, type, votes }) => [titleId, { type, votes: votes ?? 0 }]));
}
