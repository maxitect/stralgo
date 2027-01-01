import { text } from 'drizzle-orm/pg-core';

/** Who gave an answer for somebody else (SPEC §8.3). Null: the viewer's own. */
export const givenBy = (name = 'given_by') => text(name);
