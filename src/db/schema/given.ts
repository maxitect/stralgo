import { text } from 'drizzle-orm/pg-core';
import { users } from './auth.js';

/** Who gave an answer for somebody else (SPEC §8.3). Null: the viewer's own. */
export const givenBy = (name = 'given_by') => text(name).references(() => users.id);
