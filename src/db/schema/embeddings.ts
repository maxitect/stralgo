import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, primaryKey, text, timestamp, vector } from 'drizzle-orm/pg-core';
import { titles } from './titles.js';

// SPEC §11 D8. Vectors from different models are never compared
export const currentModel = { id: 'gemini-embedding-2', dimension: 768 } as const;

export const embeddingModels = pgTable(
  'embedding_models',
  {
    id: text('id').primaryKey(),
    dimension: integer('dimension').notNull(),
  },
  (table) => [check('embedding_models_dimension_check', sql`${table.dimension} > 0`)],
);

export const titleEmbeddings = pgTable(
  'title_embeddings',
  {
    titleId: text('title_id')
      .notNull()
      .references(() => titles.imdbId),
    modelId: text('model_id')
      .notNull()
      .references(() => embeddingModels.id),
    embedding: vector('embedding', { dimensions: currentModel.dimension }).notNull(),
    // SHA-256 of the document the vector was made from
    documentHash: text('document_hash').notNull(),
    embeddedAt: timestamp('embedded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.titleId, table.modelId] }),
    index('title_embeddings_embedding_index').using('hnsw', table.embedding.op('vector_cosine_ops')),
  ],
);
