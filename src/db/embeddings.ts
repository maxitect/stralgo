import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { getDb } from './index.js';
import { currentModel, titleEmbeddings } from './schema/index.js';

// The driver holds a result as text before it is parsed, about twice the size of the vectors it becomes
const PAGE_SIZE = 1000;

/** The current model's vectors by IMDb id: of the given titles, or of every title. One without a vector has no entry. */
export async function readVectors(titleIds?: string[]): Promise<Map<string, number[]>> {
  const vectors = new Map<string, number[]>();
  let after = '';
  for (;;) {
    const rows = await getDb()
      .select({ titleId: titleEmbeddings.titleId, embedding: titleEmbeddings.embedding })
      .from(titleEmbeddings)
      .where(
        and(
          eq(titleEmbeddings.modelId, currentModel.id),
          gt(titleEmbeddings.titleId, after),
          // One parameter, however many the ids: a list costs memory on every page, and 65,535 is the most a query takes
          titleIds && sql`${titleEmbeddings.titleId} = any(${sql.param(titleIds)}::text[])`,
        ),
      )
      .orderBy(asc(titleEmbeddings.titleId))
      .limit(PAGE_SIZE);
    for (const { titleId, embedding } of rows) vectors.set(titleId, embedding);
    if (rows.length < PAGE_SIZE) return vectors;
    after = rows.at(-1)!.titleId;
  }
}

// Holds the memory of reading many vectors down: each batch is packed before the next is parsed
const VECTOR_BATCH = 2000;

/** `readVectors` of the given titles, at four bytes a number. */
export async function readPackedVectors(titleIds: string[]): Promise<Map<string, Float32Array>> {
  const vectors = new Map<string, Float32Array>();
  for (let start = 0; start < titleIds.length; start += VECTOR_BATCH) {
    for (const [titleId, vector] of await readVectors(titleIds.slice(start, start + VECTOR_BATCH))) {
      vectors.set(titleId, Float32Array.from(vector));
    }
  }
  return vectors;
}

/** How many titles have a vector of the current model: the pool a call over the catalogue passes through, at most. */
export const countVectors = (): Promise<number> => getDb().$count(titleEmbeddings, eq(titleEmbeddings.modelId, currentModel.id));
