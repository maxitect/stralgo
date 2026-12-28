import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, vector } from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { currentModel, embeddingModels } from './embeddings.js';

// SPEC §8.3: searches by description, for the limit and so that the same words are paid for once. The words are not
// stored. Working data, dropped after a day
export const descriptionSearches = pgTable(
  'description_searches',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // SHA-256 of the words, folded
    wordsHash: text('words_hash').notNull(),
    // Empty while the service is asked, and where it did not answer
    modelId: text('model_id').references(() => embeddingModels.id),
    embedding: vector('embedding', { dimensions: currentModel.dimension }),
    requestedAt: timestamp('requested_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (table) => [
    index('description_searches_user_index').on(table.userId, table.requestedAt),
    check('description_searches_vector_check', sql`(${table.embedding} is null) = (${table.modelId} is null)`),
  ],
);
