import { pgTable, text } from 'drizzle-orm/pg-core';

// SPEC §10.3: every word the names hold, and each two neighbours written as one. A search takes its typos from here.
// Triggers on the tables of names fill it, and a word that no name holds any more finds nothing
export const searchVocabulary = pgTable('search_vocabulary', { word: text('word').primaryKey() });
