import { z } from 'zod';

/** The kinds of source there are (SPEC §4.7), and of them the files the page takes. */
export const outsideKindSchema = z.enum(['imdb_file', 'netflix_file', 'letterboxd_file', 'letterboxd_feed', 'trakt']);
export const fileKindSchema = outsideKindSchema.extract(['imdb_file', 'netflix_file', 'letterboxd_file']);

/** The form of one upload. A checkbox that is not ticked sends nothing. */
export const uploadSchema = z.object({
  kind: fileKindSchema,
  ratings: z.literal('on').optional().transform((value) => value === 'on'),
  file: z.instanceof(File),
});

/** A member's feed to connect. The name is checked before anything is asked of Letterboxd. */
export const letterboxdSchema = z.object({
  name: z.string().trim().regex(/^[A-Za-z0-9_]{1,50}$/),
  ratings: z.boolean(),
});

export const uploadedSchema = z.object({
  items: z.number(),
  /** Rows that name no film or series. */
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
  /** A feed that was not read at its last try: the status it answered with, when, and whether no such member is found. */
  notRead: z.object({ status: z.number(), on: z.string(), missing: z.boolean() }).nullable(),
});

/** A sign-in under way: what the person enters and where, and how often the page asks whether they have. */
export const traktCodeSchema = z.object({ code: z.string(), url: z.url(), every: z.number() });

/** Where the browser goes to approve. */
export const traktAuthorizeSchema = z.object({ url: z.url() });

/** What Trakt sent back to `/trakt/return`, as the page read it from the address. No code: the person said no. */
export const traktReturnSchema = z.object({ state: z.string().min(1).max(200), code: z.string().min(1).max(1000).optional() });

/** Whose _Other services_ to go to. */
export const traktConnectedSchema = z.object({ slug: z.string() });

/** `slug` where the caller began the sign-in, to try again there. */
export const traktRefusedSchema = z.object({ error: z.string(), slug: z.string().optional() });

export const traktCheckSchema = z.object({ state: z.enum(['waiting', 'connected']) });

export const traktSchema = z.object({
  /** Whether the household has an application at Trakt. */
  setUp: z.boolean(),
  /** The account connected, by the name of its source. */
  account: z.object({ sourceId: z.number(), name: z.string(), signInAgain: z.boolean() }).nullable(),
  attempt: traktCodeSchema.nullable(),
});

export const outsidePageSchema = z.object({
  trakt: traktSchema,
  sources: z.array(sourceSchema),
  unmatched: z.array(z.object({ name: z.string(), year: z.number().nullable() })),
});
