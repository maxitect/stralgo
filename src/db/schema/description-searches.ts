import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, vector, foreignKey } from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { currentModel, embeddingModels } from './embeddings.js';
import { householdId, ofHousehold } from './households.js';

// SPEC §8.3: searches by description, for the limit and so that the same words are paid for once. The words are not
// stored. Working data, dropped after a day
export const descriptionSearches = pgTable(
  'description_searches',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    userId: text('user_id').notNull(),
    // SHA-256 of the words, folded
    wordsHash: text('words_hash').notNull(),
    // Empty while the service is asked, and where it did not answer
    modelId: text('model_id').references(() => embeddingModels.id),
    embedding: vector('embedding', { dimensions: currentModel.dimension }),
    requestedAt: timestamp('requested_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    householdId: householdId(),
  },
  (table) => [
    index('description_searches_user_index').on(table.userId, table.requestedAt),
    check('description_searches_vector_check', sql`(${table.embedding} is null) = (${table.modelId} is null)`),
    ofHousehold(),
    foreignKey({
      name: 'description_searches_user_id_household_fk',
      columns: [table.householdId, table.userId],
      foreignColumns: [users.householdId, users.id],
    }).onDelete('cascade'),
  ],
);
