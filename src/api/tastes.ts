import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import { dayIn } from '../day.js';
import { parseEntityKey } from '../engine/concepts.js';
import { bringAfterLove, rebuildAfterAnswers } from '../db/job-requests.js';
import { isKnownPerson } from '../db/people.js';
import {
  changeNever,
  countTastes,
  deleteConceptTaste,
  deletePersonTaste,
  hasOwnTaste,
  isKnownEntity,
  keepTasteOffer,
  markNeverCheck,
  readNevers,
  restoreConceptTaste,
  restorePersonTaste,
  showNeverCheck,
  showTasteOffer,
  unkeepTasteOffer,
  writeConceptTaste,
  writePersonTaste,
} from '../db/tastes.js';
import {
  KEEP_ASKING,
  neverAnswerSchema,
  neverUndoSchema,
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
import { cardIdOf, keyOfSubject, readCheck, tasteOfKey } from './still-never.js';
import type { Save } from './undo.js';
import type { UndoStore } from './who-undo.js';
import { theirOwn } from './their-own.js';
import type { Undo } from '../db/who.js';
import type { errorSchema } from './schema/accounts.js';

const loves = (answer: z.infer<typeof tasteAnswerSchema>['answer'] | undefined) => answer === 'favourite' || answer === 'love';

/** The Tastes page's data (SPEC §8.3), under `/api/tastes`. */
export const tastesApi = (save: Save, undos: UndoStore) =>
  new Hono<AccessEnv>()
    .get('/:viewer/questions', async (c) => {
      const list = tasteLists.find((one) => one === c.req.query('list'));
      if (!list) return c.body(null, 400);
      const held = (c.req.query('held') ?? '').split(',').filter(Boolean);
      const found = await tasteQuestions(c.var.db, c.var.viewer, list, held, new Date(), dayIn(c.var.config.timezone, new Date()), !!c.var.givenBy);
      return c.json({ now: Date.now(), ...found } satisfies z.infer<typeof tasteQuestionsSchema>);
    })
    .get('/:viewer/answers', async (c) => c.json((await tasteAnswers(c.var.db, c.var.viewer.id)) satisfies z.infer<typeof tasteCardSchema>[]))
    .get('/:viewer/search', async (c) => {
      const query = tasteSearchQuerySchema.safeParse(c.req.query('q'));
      const list = tasteLists.find((one) => one === (c.req.query('list') ?? 'people'));
      if (!query.success || !list) return c.body(null, 400);
      const found = await tasteSearch(c.var.db, c.var.viewer.id, query.data.trim(), list);
      return c.json(found satisfies z.infer<typeof tasteCardSchema>[]);
    })
    .get('/:viewer/offer', async (c) => {
      const now = new Date();
      const card = await offerCard(c.var.db, c.var.viewer.id, 'rate', dayIn(c.var.config.timezone, now), now, { forThem: !!c.var.givenBy });
      return c.json({ now: Date.now(), card } satisfies z.infer<typeof tasteOfferSchema>);
    })
    .post('/:viewer/offer', async (c) => {
      const parsed = tasteOfferedSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { subject, kind, page } = parsed.data;
      const viewerId = c.var.viewer.id;
      const concept = keyOfSubject(subject);
      if (kind === 'doubted') {
        // One taken back or changed since is no never
        if (!(await readNevers(c.var.db, viewerId)).some(({ key }) => key === concept)) return c.body(null, 400);
      } else {
        const entity = parseEntityKey(concept);
        if ('personId' in subject || (entity && !(entity.kind === 'keyword' && (await isKnownEntity(entity))))) return c.body(null, 400);
      }
      const now = new Date();
      await showTasteOffer(c.var.db, { viewerId, offeredOn: dayIn(c.var.config.timezone, now), kind, concept }, page, now);
      return c.body(null, 204);
    })
    .post('/:viewer/never', async (c) => {
      const { viewer, givenBy } = c.var;
      const parsed = neverAnswerSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { subject, answer, title } = parsed.data;
      const viewerId = viewer.id;
      const key = keyOfSubject(subject);
      const nevers = await readNevers(c.var.db, viewerId);
      if (!nevers.some((never) => never.key === key)) {
        return c.json({ error: 'That is no longer a “Never”.' } satisfies z.infer<typeof errorSchema>, 409);
      }
      if (givenBy && (await hasOwnTaste(c.var.db, tasteOfKey(viewerId, key)))) return theirOwn(c);
      const now = new Date();
      let undo: Undo | undefined;
      if (answer === 'still' && title) {
        const check = await readCheck(c.var.db, viewerId, nevers, now, !!givenBy);
        if (check?.titleId === title && check.key === key) {
          const asked = { viewerId, titleId: title };
          // The page may not have said yet that it asked
          await showNeverCheck(c.var.db, { ...asked, key }, now);
          await markNeverCheck(c.var.db, asked, now);
          undo = () => markNeverCheck(c.var.db, asked, null);
        }
      } else if (answer === 'still') {
        const offer = { viewerId, offeredOn: dayIn(c.var.config.timezone, now), kind: 'doubted' as const, concept: key };
        await keepTasteOffer(c.var.db, offer, now);
        undo = async () => {
          await unkeepTasteOffer(c.var.db, offer, now);
          return true;
        };
      } else {
        const change = async (at: Date) => void (undo = await changeNever(c.var.db, viewerId, key, answer === 'less' ? 'less' : null, at, givenBy));
        await save(`${viewerId}:${cardIdOf(key)}`, now.getTime(), answer === 'less' ? change : null, change, givenBy);
        const back = undo as Undo | undefined;
        if (back) {
          undo = async () => {
            const undone = await back();
            if (undone) await rebuildAfterAnswers(c.var.db);
            return undone;
          };
          await rebuildAfterAnswers(c.var.db);
        }
      }
      if (!undo) return c.json({ error: 'That did not work. Open the page again.' } satisfies z.infer<typeof errorSchema>, 409);
      undos.keep(`never:${viewerId}:${givenBy ?? ''}:${key}`, undo);
      return c.body(null, 204);
    })
    .post('/:viewer/never/undo', async (c) => {
      const { viewer, givenBy } = c.var;
      const parsed = neverUndoSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const undone = await undos.take(`never:${viewer.id}:${givenBy ?? ''}:${keyOfSubject(parsed.data.subject)}`);
      return undone ? c.body(null, 204) : c.json({ error: 'That can no longer be undone.' } satisfies z.infer<typeof errorSchema>, 409);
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
        if (givenBy && (await hasOwnTaste(c.var.db, key))) return theirOwn(c);
        await save(
          `${viewer.id}:p${subject.personId}`,
          at,
          answer && (async (answeredAt) => (previous = await writePersonTaste(c.var.db, { ...key, answer, ...timed(answeredAt) }))),
          (undoneAt) => (earlier ? restorePersonTaste(c.var.db, { ...key, answer: earlier }, undoneAt, givenBy) : deletePersonTaste(c.var.db, key, undoneAt, givenBy)),
          givenBy,
        );
        // Their titles were brought in when they were first loved
        if (loves(answer) && !loves(previous?.answer)) await bringAfterLove(c.var.db, subject.personId);
      } else {
        const entity = parseEntityKey(subject.concept);
        if (entity && !(await isKnownEntity(entity))) return c.body(null, 400);
        const key = { viewerId: viewer.id, ...subject };
        const offerAt = (time: Date) => ({ ...key, offeredOn: dayIn(c.var.config.timezone, time) });
        if (answer === KEEP_ASKING) {
          if (entity && entity.kind !== 'keyword') return c.body(null, 400);
          await save(`${viewer.id}:c:${subject.concept}`, at, (keptAt) => keepTasteOffer(c.var.db, offerAt(keptAt), keptAt), async () => {}, givenBy);
          return c.json({ answered: await countTastes(c.var.db, viewer.id) });
        }
        if (givenBy && (await hasOwnTaste(c.var.db, key))) return theirOwn(c);
        await save(
          `${viewer.id}:c:${subject.concept}`,
          at,
          answer && (async (answeredAt) => (previous = await writeConceptTaste(c.var.db, { ...key, answer, ...timed(answeredAt) }))),
          async (undoneAt) => {
            await unkeepTasteOffer(c.var.db, offerAt(undoneAt), undoneAt);
            await (earlier ? restoreConceptTaste(c.var.db, { ...key, answer: earlier }, undoneAt, givenBy) : deleteConceptTaste(c.var.db, key, undoneAt, givenBy));
          },
          givenBy,
        );
        if (answer && !givenBy) await forgetSettled(c.var.db, viewer.id, subject.concept);
      }
      // A skip changes no row, nor does an answer kept as it was
      if (answer !== 'skip' && !previous?.same) await rebuildAfterAnswers(c.var.db);
      return c.json({ answered: await countTastes(c.var.db, viewer.id) });
    });
