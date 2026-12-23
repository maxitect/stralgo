import { boolean, integer, pgTable, text } from 'drizzle-orm/pg-core';

export const viewers = pgTable('viewers', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  position: integer('position').notNull(),
});
