import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import { parseEntityKey } from '../engine/concepts.js';
import { bringAfterLove, rebuildAfterAnswers } from '../db/job-requests.js';
import { isKnownTitle } from '../db/opinions.js';
import { isKnownPerson } from '../db/people.js';
import {
  countTastes,
  deleteConceptTaste,
  deletePersonTaste,
  isKnownEntity,
  writeConceptTaste,
  writePersonTaste,
} from '../db/tastes.js';
import {
  categoryTitlesQuerySchema,
  type categoryTitlesSchema,
  correctionSchema,
  tasteAnswerSchema,
  type tasteCardSchema,
  type tasteChangesSchema,
  tasteLists,
  type tasteQuestionsSchema,
  tasteSearchQuerySchema,
} from './schema/tastes.js';
import { categoryTitlesFor, correct } from './category-titles.js';
import { forgetSettled, tasteChanges } from './taste-changes.js';
import { setCards, tasteAnswers, tasteQuestions, tasteSearch } from './tastes-questions.js';
import type { Save } from './undo.js';

/** The Tastes page's data (SPEC §8.3), under `/api/tastes`. */
export const tastesApi = (save: Save) =>
  new Hono<AccessEnv>()
    .get('/:viewer/questions', async (c) => {
      const list = tasteLists.find((one) => one === c.req.query('list'));
      if (!list) return c.body(null, 400);
      const held = (c.req.query('held') ?? '').split(',').filter(Boolean);
      const found = await tasteQuestions(c.var.viewer.id, list, held, new Date());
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
    .get('/:viewer/titles', async (c) => {
      const query = categoryTitlesQuerySchema.safeParse(c.req.query());
      if (!query.success) return c.body(null, 400);
      const { category, q } = query.data;
      return c.json((await categoryTitlesFor(category, q.trim(), c.var.principal)) satisfies z.infer<typeof categoryTitlesSchema>);
    })
    // The card comes back as it is now, so that a title leaves it at once
    .post('/:viewer/titles', async (c) => {
      const parsed = correctionSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success || !(await isKnownTitle(parsed.data.title))) return c.body(null, 400);
      if ((await correct(parsed.data, c.var.principal)) === 'fixed') {
        return c.json({ error: 'Someone else here decided this. The admin can change it.' }, 403);
      }
      await rebuildAfterAnswers();
      const [card] = await setCards(c.var.viewer.id, [parsed.data.category]);
      return c.json(card! satisfies z.infer<typeof tasteCardSchema>);
    })
    .get('/:viewer/changes', async (c) =>
      c.json((await tasteChanges(c.var.viewer.id)) satisfies z.infer<typeof tasteChangesSchema>),
    )
    .post('/:viewer/changes', async (c) => {
      await forgetSettled(c.var.viewer.id);
      return c.body(null, 204);
    })
    .post('/:viewer', async (c) => {
      const { viewer } = c.var;
      const parsed = tasteAnswerSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { subject, answer, at } = parsed.data;
      if ('personId' in subject) {
        if (!(await isKnownPerson(subject.personId))) return c.body(null, 400);
        const key = { viewerId: viewer.id, ...subject };
        await save(
          `${viewer.id}:p${subject.personId}`,
          at,
          answer && ((answeredAt) => writePersonTaste({ ...key, answer, answeredAt })),
          (answeredAt) => deletePersonTaste(key, answeredAt),
        );
        if (answer === 'love') await bringAfterLove(subject.personId);
      } else {
        const entity = parseEntityKey(subject.concept);
        if (entity && !(await isKnownEntity(entity))) return c.body(null, 400);
        const key = { viewerId: viewer.id, ...subject };
        await save(
          `${viewer.id}:c:${subject.concept}`,
          at,
          answer && ((answeredAt) => writeConceptTaste({ ...key, answer, answeredAt })),
          (answeredAt) => deleteConceptTaste(key, answeredAt),
        );
        if (answer) await forgetSettled(viewer.id, subject.concept);
      }
      // A skip changes no row
      if (answer !== 'skip') await rebuildAfterAnswers();
      return c.json({ answered: await countTastes(viewer.id) });
    });
