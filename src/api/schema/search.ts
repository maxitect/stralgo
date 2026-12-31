import { z } from 'zod';

/** What was typed into a search. PostgreSQL takes no NUL in text. */
export const searchTextSchema = z
  .string()
  .max(100)
  .refine((text) => !text.includes('\0'))
  .default('');

/** A search, and with `group` one of its groups opened, from that place in it on. */
export const searchQuerySchema = z.object({
  q: searchTextSchema,
  group: z.string().max(200).optional(),
  from: z.coerce.number().int().min(0).default(0),
});

export const searchGroupSchema = z.object({
  /** Asked for to open the group. */
  key: z.string(),
  kind: z.enum(['titles', 'person', 'category', 'studio', 'channel', 'mix', 'description']),
  /** What the titles of the group were found by, such as "Directed by" somebody. */
  label: z.string(),
  /** How many titles the group holds, of which some are given. */
  total: z.number(),
  /** Found only by forgiving a typo. */
  close: z.boolean(),
  /** The card of `Tastes` it opens: `p` and a person's id, or `c:` and a category, studio or channel. */
  subject: z.string().optional(),
  /** What a person does, where it is known. */
  roles: z.string().optional(),
  /** What tells a person from another of the name. */
  about: z.string().optional(),
});
