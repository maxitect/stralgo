import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { localDate } from '../day.js';
import { requestJob } from '../db/job-requests.js';
import { createAddition, createLookup, readAddition, readLookup, titleByTmdbId } from '../db/lookups.js';
import { readTitleCards, readViewerOpinions } from '../db/opinions.js';
import { isKnownPerson, readPeopleFacts } from '../db/people.js';
import { readViewerPersonTastes } from '../db/tastes.js';
import { readSpans } from '../db/title-years.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import {
  type additionReplySchema,
  lookupAnswerSchema,
  type lookupReplySchema,
  lookupSchema,
  type startedSchema,
} from './schema/lookup.js';
import { whyNot } from './why-not.js';
import type { HouseholdDb } from '../db/index.js';

// A lookup takes seconds. Past this the page stops asking: the process died, or no scheduler runs
const WAIT_MS = 60_000;
const IMAGE = 'https://image.tmdb.org/t/p/w185';
const LIMITED = {
  limited: 'That is a lot of lookups. Wait a minute, then try again.',
  limited_day: 'That is all the lookups there are for a day. Try again tomorrow.',
};
const NO_LOOKUP = 'The lookup could not be started. Try again.';
const soon = `Your rows follow a while after your last answer, about ${params.answers_rebuild_wait_minutes} minutes.`;

const MESSAGES = {
  adding: 'Adding it…',
  waiting: 'Not added yet: it will be when the server is free. Look in Your answers later.',
  no_imdb_id: 'TMDB gives this one no IMDb id, so it cannot be stored.',
  gone: 'TMDB no longer has this one.',
  failed: 'Could not add it. Try again.',
};

const described = (
  { type, year, department, known }: NonNullable<Awaited<ReturnType<typeof readLookup>>>['results'][number],
  span?: string,
) =>
  [
    type ? (type === 'series' ? 'Series' : 'Film') : department,
    span ?? year,
    known.map((title) => (title.year ? `${title.name} (${title.year})` : title.name)).join(', '),
  ]
    .filter(Boolean)
    .join(' · ');

/** The id in a path, or nothing that matches a row. */
const idOf = (text: string) => (/^\d{1,9}$/.test(text) ? Number(text) : 0);

/** Lookups at TMDB for a page (SPEC §8.3), under `/api/lookup`. The scheduler does the asking. */
export function lookupApi() {
  const today = (config: z.infer<typeof configSchema>) => localDate(config.timezone, new Date());

  /** A request the scheduler never hears of would wait for ever, so this one is not swallowed. */
  const ask = (db: HouseholdDb, job: 'lookup' | 'add', id: number) =>
    requestJob(db, job, String(id)).then(
      () => true,
      (error: unknown) => {
        console.error(`Cannot ask for a ${job}: ${errorMessage(error)}`);
        return false;
      },
    );

  /** What of the results the catalogue holds, with the viewer's answer and why it cannot be recommended. */
  async function held(db: HouseholdDb, config: z.infer<typeof configSchema>, found: NonNullable<Awaited<ReturnType<typeof readLookup>>>, viewerId: number) {
    if (found.subject === 'person') {
      const answers = new Map((await readViewerPersonTastes(db, viewerId)).map((one) => [one.personId, one.answer]));
      const facts = await readPeopleFacts(found.results.map(({ tmdbId }) => tmdbId));
      return Promise.all(
        found.results.map(async ({ tmdbId }) =>
          (await isKnownPerson(tmdbId)) ? { id: `p${tmdbId}`, answer: answers.get(tmdbId), roles: facts.get(tmdbId)?.roles } : {},
        ),
      );
    }
    const ids = await Promise.all(found.results.map(({ tmdbId, type }) => titleByTmdbId(type!, tmdbId)));
    const notes = await whyNot(db, ids.filter((id) => id !== undefined), viewerId, today(config));
    const answers = new Map((await readViewerOpinions(db, viewerId)).map((one) => [one.titleId, one.opinion]));
    const spans = await readSpans(ids.filter((id) => id !== undefined));
    return ids.map((id) => (id ? { id, answer: answers.get(id), note: notes.get(id), span: spans.get(id) } : {}));
  }

  /**
   * What to say of an addition that went to another entry's title, or nothing where it went to its own (SPEC §8.3).
   */
  async function covering(db: HouseholdDb, titleId: string, { addition, result, viewerId }: NonNullable<Awaited<ReturnType<typeof readAddition>>>) {
    // A film is never two entries of one (SPEC §4.1)
    if (result.type !== 'series' || (await titleByTmdbId(result.type, result.tmdbId)) === titleId) return undefined;
    const { name, year } = (await readTitleCards(db, [titleId])).get(titleId)!;
    const answer = (await readViewerOpinions(db, viewerId)).find((one) => one.titleId === titleId)?.opinion;
    const said = `IMDb and Stremio keep both as one, so this is ${name}${year ? ` (${year})` : ''}.`;
    const stands = answer && answer !== addition.opinion && 'You had answered it already, so that answer stands.';
    return { id: titleId, answer, said: [said, stands].filter(Boolean).join(' ') };
  }

  return new Hono<AccessEnv>()
    .post('/:viewer', async (c) => {
      const parsed = lookupSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const id = await createLookup(c.var.db, { ...parsed.data, userId: c.var.principal.userId, viewerId: c.var.viewer.id });
      if (typeof id === 'string') return c.json({ error: LIMITED[id] }, 429);
      if (!(await ask(c.var.db, 'lookup', id))) return c.json({ error: NO_LOOKUP }, 503);
      return c.json({ id } satisfies z.infer<typeof startedSchema>, 202);
    })
    .get('/:viewer/:id', async (c) => {
      const found = await readLookup(c.var.db, idOf(c.req.param('id')), c.var.viewer.id);
      if (!found) return c.body(null, 404);
      const reply = (state: z.infer<typeof lookupReplySchema>['state'], results: z.infer<typeof lookupReplySchema>['results'] = []) =>
        c.json({ state, results } satisfies z.infer<typeof lookupReplySchema>);
      if (!found.finishedAt) {
        return reply(Date.now() - found.requestedAt.getTime() > WAIT_MS ? 'failed' : 'searching');
      }
      if (found.failed) return reply('failed');
      if (!found.results.length) return reply('none');
      const known = await held(c.var.db, c.var.config, found, c.var.viewer.id);
      return reply(
        'found',
        found.results.map((result, i) => {
          const { span, roles, ...held }: { id?: string; answer?: string; note?: string; span?: string; roles?: string } =
            known[i]!;
          return {
            position: result.position,
            name: result.name,
            about: described(roles ? { ...result, department: roles } : result, span),
            image: result.imagePath ? `${IMAGE}${result.imagePath}` : undefined,
            ...held,
          };
        }),
      );
    })
    .post('/:viewer/additions', async (c) => {
      const parsed = lookupAnswerSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { lookup, position, answer, at } = parsed.data;
      const id = await createAddition(c.var.db, c.var.principal.userId, c.var.viewer.id, {
        lookupId: lookup,
        position,
        answer,
        answeredAt: new Date(Math.min(at, Date.now())),
      });
      if (id === 'unknown') return c.body(null, 400);
      if (typeof id === 'string') return c.json({ error: LIMITED[id] }, 429);
      if (!(await ask(c.var.db, 'add', id))) return c.json({ error: NO_LOOKUP }, 503);
      return c.json({ id } satisfies z.infer<typeof startedSchema>, 202);
    })
    .get('/:viewer/additions/:id', async (c) => {
      const found = await readAddition(c.var.db, idOf(c.req.param('id')), c.var.viewer.id);
      if (!found) return c.body(null, 404);
      const { outcome, titleId, requestedAt, startedAt, taste: answered } = found.addition;
      const late = Date.now() - requestedAt.getTime() > WAIT_MS;
      const state = outcome ?? (late ? (startedAt ? 'failed' : 'waiting') : 'adding');
      let message: string;
      let title: z.infer<typeof additionReplySchema>['title'];
      if (state !== 'added') message = MESSAGES[state];
      else if (titleId) {
        const whole = await covering(c.var.db, titleId, found);
        title = whole;
        const note = (await whyNot(c.var.db, [titleId], c.var.viewer.id, today(c.var.config))).get(titleId);
        message = [whole?.said ?? 'Added.', `${soon} It counts for your taste once it is prepared, usually within minutes.`, note].filter(Boolean).join(' ');
      } else {
        message = [`Added. ${soon}`, (answered === 'favourite' || answered === 'love') && 'Their films and series are brought in too, within a week at the latest.'].filter(Boolean).join(' ');
      }
      return c.json({ state, message, title } satisfies z.infer<typeof additionReplySchema>);
    });
}
