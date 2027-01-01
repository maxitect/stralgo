import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import { MAX_OUTSIDE_FILE, MAX_OUTSIDE_LINES } from '../auth/limits.js';
import { rebuildAfterAnswers, requestJob } from '../db/job-requests.js';
import { addFeed, addSource, listSources, type ReadItem, readUnmatched, removeSource } from '../db/outside.js';
import { errorMessage } from '../error-message.js';
import { FileRefused } from '../sources/csv.js';
import { parseImdbRatings } from '../sources/imdb-ratings-file.js';
import { parseLetterboxdFile } from '../sources/letterboxd.js';
import { parseNetflixViewing } from '../sources/netflix-file.js';
import {
  type fileKindSchema,
  letterboxdSchema,
  type outsidePageSchema,
  type uploadedSchema,
  uploadSchema,
} from './schema/outside.js';
import { traktConnect } from './trakt.js';
import type { HouseholdDb } from '../db/index.js';

/** The reader of each kind of file the page takes. It throws `FileRefused` for a file that is not one of its kind. */
const FILES: Record<z.infer<typeof fileKindSchema>, (text: string, fileName: string) => { items: ReadItem[]; leftOut: number }> = {
  imdb_file: (text) => parseImdbRatings(text),
  netflix_file: (text) => parseNetflixViewing(text),
  letterboxd_file: parseLetterboxdFile,
};

// Three days running of 404 are taken to mean that there is no such member (SPEC §4.7)
const MISSING_AFTER_DAYS = 2;
const dayNumber = (at: Date) => Math.floor(at.getTime() / 86_400_000);

const MAX_NAME = 200;
const sizeRefused = `The file is larger than ${MAX_OUTSIDE_FILE / 1024 / 1024} MB.`;

const sourceId = z.coerce.number().pipe(z.int32().positive());

const linesOf = (text: string) => text.replace(/\n$/, '').split('\n').length;

// What is to be done is stored by now: the daily chain takes it up where the request is not
const askForJob = (db: HouseholdDb) =>
  requestJob(db, 'outside').catch((error: unknown) => console.error(`Cannot ask for the job: ${errorMessage(error)}`));

/** The data of _Other services_ (SPEC §8.3), under `/api/outside`. Only Trakt's routes call another service. */
export function outsideApi() {
  const trakt = traktConnect(askForJob);
  return new Hono<AccessEnv>()
    .route('/', trakt.routes)
    .get('/:viewer', async (c) => {
      const date = new Intl.DateTimeFormat(c.var.config.language, { dateStyle: 'medium', timeStyle: 'short', timeZone: c.var.config.timezone });
      const sources = await listSources(c.var.db, c.var.viewer.id);
      return c.json({
        trakt: await trakt.state(c),
        sources: sources.map(({ id, kind, name, addedAt, readAt, matched, unmatched, waiting, marks, ratingsTaken, elsewhere, refusedStatus, refusedSince, refusedAt }) => ({
          id,
          kind,
          name,
          added: date.format(addedAt),
          read: readAt && date.format(readAt),
          matched,
          unmatched,
          waiting,
          marks,
          ratingsTaken,
          elsewhere,
          notRead:
            refusedStatus === null
              ? null
              : {
                  status: refusedStatus,
                  on: date.format(refusedAt!),
                  missing: refusedStatus === 404 && dayNumber(refusedAt!) - dayNumber(refusedSince!) >= MISSING_AFTER_DAYS,
                },
        })),
        unmatched: await readUnmatched(c.var.db, c.var.viewer.id),
      } satisfies z.infer<typeof outsidePageSchema>);
    })
    .post('/:viewer/file', bodyLimit({ maxSize: MAX_OUTSIDE_FILE, onError: (c) => c.json({ error: sizeRefused }, 413) }), async (c) => {
      const form = uploadSchema.safeParse(await c.req.parseBody().catch(() => null));
      if (!form.success) return c.json({ error: 'Choose a file to add.' }, 400);
      const { kind, ratings, file } = form.data;
      const text = await file.text();
      if (linesOf(text) > MAX_OUTSIDE_LINES) {
        return c.json({ error: `The file has more than ${MAX_OUTSIDE_LINES.toLocaleString('en')} lines.` }, 400);
      }
      let read;
      try {
        read = FILES[kind](text, file.name);
      } catch (error) {
        if (error instanceof FileRefused) return c.json({ error: error.message }, 400);
        throw error;
      }
      const { items, leftOut } = read;
      if (!items.length) return c.json({ error: 'The file names no film or series.' }, 400);
      await addSource(
        c.var.db,
        { kind, viewerId: c.var.viewer.id, name: file.name.slice(0, MAX_NAME), ratings, addedBy: c.var.givenBy, readAt: new Date() },
        items,
      );
      await askForJob(c.var.db);
      return c.json({ items: items.length, leftOut } satisfies z.infer<typeof uploadedSchema>);
    })
    .post('/:viewer/letterboxd', async (c) => {
      const body = letterboxdSchema.safeParse(await c.req.json().catch(() => null));
      if (!body.success) {
        return c.json({ error: 'A Letterboxd name has letters, digits and underscores alone.' }, 400);
      }
      if (!(await addFeed(c.var.db, { ...body.data, viewerId: c.var.viewer.id, addedBy: c.var.givenBy }))) {
        return c.json({ error: 'That diary is connected already.' }, 409);
      }
      await askForJob(c.var.db);
      return c.body(null, 204);
    })
    .post('/:viewer/sources/:id/remove', async (c) => {
      const id = sourceId.safeParse(c.req.param('id'));
      if (!id.success || !(await removeSource(c.var.db, c.var.viewer.id, id.data))) return c.body(null, 404);
      // Another source of theirs may have seen the same titles
      await askForJob(c.var.db);
      await rebuildAfterAnswers(c.var.db);
      return c.body(null, 204);
    });
}
