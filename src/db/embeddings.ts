import { and, eq, inArray } from 'drizzle-orm';
import { getDb } from './index.js';
import { currentModel, titleEmbeddings } from './schema/index.js';

/** The current model's vectors by IMDb id: of the given titles, or of every title. One without a vector has no entry. */
export async function readVectors(titleIds?: string[]): Promise<Map<string, number[]>> {
  const rows = await getDb()
    .select({ titleId: titleEmbeddings.titleId, embedding: titleEmbeddings.embedding })
    .from(titleEmbeddings)
    .where(and(eq(titleEmbeddings.modelId, currentModel.id), titleIds && inArray(titleEmbeddings.titleId, titleIds)));
  return new Map(rows.map((row) => [row.titleId, row.embedding]));
}
