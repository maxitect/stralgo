import { z } from 'zod';

/** The kinds of source there are (SPEC §4.7), and of them the files the page takes. */
export const outsideKindSchema = z.enum(['imdb_file', 'netflix_file', 'letterboxd_file', 'letterboxd_feed', 'trakt']);
export const fileKindSchema = outsideKindSchema.extract(['imdb_file']);

/** The form of one upload. A checkbox that is not ticked sends nothing. */
export const uploadSchema = z.object({
  kind: fileKindSchema,
  ratings: z.literal('on').optional().transform((value) => value === 'on'),
  file: z.instanceof(File),
});

export const uploadedSchema = z.object({
  items: z.number(),
  /** Rows that are neither a film nor a series. */
  leftOut: z.number(),
});

const sourceSchema = z.object({
  id: z.number(),
  kind: outsideKindSchema,
  name: z.string(),
  added: z.string(),
  read: z.string().nullable(),
  matched: z.number(),
  unmatched: z.number(),
  waiting: z.number(),
  marks: z.number(),
  ratingsTaken: z.number(),
  /** Its titles that another source of the viewer holds too. */
  elsewhere: z.number(),
});

export const outsidePageSchema = z.object({
  sources: z.array(sourceSchema),
  unmatched: z.array(z.object({ name: z.string(), year: z.number().nullable() })),
});
