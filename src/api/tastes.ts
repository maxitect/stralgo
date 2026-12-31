import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { dayIn } from '../day.js';
import { parseEntityKey } from '../engine/concepts.js';
import { bringAfterLove, rebuildAfterAnswers } from '../db/job-requests.js';
import { isKnownPerson } from '../db/people.js';
import {
  countTastes,
  deleteConceptTaste,
  deletePersonTaste,
  hasOwnTaste,
  isKnownEntity,
  keepTasteOffer,
  restoreConceptTaste,
  restorePersonTaste,
  showTasteOffer,
  unkeepTasteOffer,
  writeConceptTaste,
  writePersonTaste,
} from '../db/tastes.js';
import {
  KEEP_ASKING,
  tasteAnswerSchema,
  type tasteCardSchema,
  tasteLists,
  tasteOfferedSchema,
  type tasteOfferSchema,
  type tasteQuestionsSchema,
  tasteSearchQuerySchema,
} from './schema/tastes.js';
import { forgetSettled } from './taste-changes.js';
import { offerCard, tasteAnswers, tasteQuestions, tasteSearch } from './tastes-questions.js';
import type { Save } from './undo.js';
import { theirOwn } from './their-own.js';

const loves = (answer: z.infer<typeof tasteAnswerSchema>['answer'] | undefined) => answer === 'favourite' || answer === 'love';

/** The Tastes page's data (SPEC §8.3), under `/api/tastes`. */
export const tastesApi = (save: Save, config: z.infer<typeof configSchema>) =>
  new Hono<AccessEnv>()
    .get('/:viewer/questions', async (c) => {
      const list = tasteLists.find((one) => one === c.req.query('list'));
      if (!list) return c.body(null, 400);
      const held = (c.req.query('held') ?? '').split(',').filter(Boolean);
      const found = await tasteQuestions(c.var.viewer, list, held, new Date(), dayIn(config.timezone, new Date()), !!c.var.givenBy);
      return c.json({ now: Date.now(), ...found } satisfies z.infer<typeof tasteQuestionsSchema>);
    })
    .get('/:viewer/answers', async (c) => c.json((await tasteAnswers(c.var.viewer.id)) satisfies z.infer<typeof tasteCardSchema>[]))
    .get('/:viewer/search', async (c) => {
      const query = tasteSearchQuerySchema.safeParse(c.req.query('q'));
      const list = tasteLists.find((one) => one === (c.req.query('list') ?? 'people'));
      if (!query.success || !list) return c.body(null, 400);
      const found = await tasteSearch(c.var.viewer.id, query.data.trim(), list);
      return c.json(found satisfies z.infer<typeof tasteCardSchema>[]);
    })
    .get('/:viewer/offer', async (c) => {
      const card = await offerCard(c.var.viewer.id, 'rate', dayIn(config.timezone, new Date()));
      return c.json({ now: Date.now(), card } satisfies z.infer<typeof tasteOfferSchema>);
    })
    .post('/:viewer/offer', async (c) => {
      const parsed = tasteOfferedSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { subject, page } = parsed.data;
      const entity = parseEntityKey(subject.concept);
      if (entity && !(entity.kind === 'keyword' && (await isKnownEntity(entity)))) return c.body(null, 400);
      const now = new Date();
      await showTasteOffer({ viewerId: c.var.viewer.id, offeredOn: dayIn(config.timezone, now), ...subject }, page, now);
      return c.body(null, 204);
    })
    .post('/:viewer', async (c) => {
      const { viewer, givenBy } = c.var;
      const parsed = tasteAnswerSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { subject, answer, at, everyLevel, earlier } = parsed.data;
      const timed = (answeredAt: Date) => ({ answeredAt, confirmedAt: everyLevel ? answeredAt : null, givenBy });
      let previous: Awaited<ReturnType<typeof writePersonTaste>>;
      if ('personId' in subject) {
        if (answer === KEEP_ASKING || !(await isKnownPerson(subject.personId))) return c.body(null, 400);
        const key = { viewerId: viewer.id, ...subject };
        if (givenBy && (await hasOwnTaste(key))) return theirOwn(c);
        await save(
          `${viewer.id}:p${subject.personId}`,
          at,
          answer && (async (answeredAt) => (previous = await writePersonTaste({ ...key, answer, ...timed(answeredAt) }))),
          (undoneAt) => (earlier ? restorePersonTaste({ ...key, answer: earlier }, undoneAt, givenBy) : deletePersonTaste(key, undoneAt, givenBy)),
          givenBy,
        );
        // Their titles were brought in when they were first loved
        if (loves(answer) && !loves(previous?.answer)) await bringAfterLove(subject.personId);
      } else {
        const entity = parseEntityKey(subject.concept);
        if (entity && !(await isKnownEntity(entity))) return c.body(null, 400);
        const key = { viewerId: viewer.id, ...subject };
        const offerAt = (time: Date) => ({ ...key, offeredOn: dayIn(config.timezone, time) });
        if (answer === KEEP_ASKING) {
          if (entity && entity.kind !== 'keyword') return c.body(null, 400);
          await save(`${viewer.id}:c:${subject.concept}`, at, (keptAt) => keepTasteOffer(offerAt(keptAt), keptAt), async () => {}, givenBy);
          return c.json({ answered: await countTastes(viewer.id) });
        }
        if (givenBy && (await hasOwnTaste(key))) return theirOwn(c);
        await save(
          `${viewer.id}:c:${subject.concept}`,
          at,
          answer && (async (answeredAt) => (previous = await writeConceptTaste({ ...key, answer, ...timed(answeredAt) }))),
          async (undoneAt) => {
            await unkeepTasteOffer(offerAt(undoneAt), undoneAt);
            await (earlier ? restoreConceptTaste({ ...key, answer: earlier }, undoneAt, givenBy) : deleteConceptTaste(key, undoneAt, givenBy));
          },
          givenBy,
        );
        if (answer && !givenBy) await forgetSettled(viewer.id, subject.concept);
      }
      // A skip changes no row, nor does an answer kept as it was
      if (answer !== 'skip' && !previous?.same) await rebuildAfterAnswers();
      return c.json({ answered: await countTastes(viewer.id) });
    });
