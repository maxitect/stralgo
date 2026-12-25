import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import { countOpinions, deleteOpinion, isKnownTitle, writeOpinion } from '../db/opinions.js';
import { rateAnswers, rateQuestions } from './rate-questions.js';
import { rateAnswerSchema, type rateCardSchema, rateLists, type rateQuestionsSchema } from './schema/rate.js';
import type { Save } from './undo.js';

/** The Rate page's data (SPEC §8.3), under `/api/rate`. */
export const rateApi = (save: Save) =>
  new Hono<AccessEnv>()
    .get('/:viewer/questions', async (c) => {
      const list = rateLists.find((one) => one === c.req.query('list'));
      if (!list) return c.body(null, 400);
      const held = (c.req.query('held') ?? '').split(',').filter(Boolean);
      const found = await rateQuestions(c.var.viewer.id, list, held, new Date());
      return c.json({ now: Date.now(), ...found } satisfies z.infer<typeof rateQuestionsSchema>);
    })
    .get('/:viewer/answers', async (c) => c.json((await rateAnswers(c.var.viewer.id)) satisfies z.infer<typeof rateCardSchema>[]))
    .post('/:viewer', async (c) => {
      const { viewer } = c.var;
      const parsed = rateAnswerSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success || !(await isKnownTitle(parsed.data.title))) return c.body(null, 400);
      const { title: titleId, opinion, at } = parsed.data;
      const key = { titleId, viewerId: viewer.id };
      await save(
        `${viewer.id}:${titleId}`,
        at,
        opinion && ((updatedAt) => writeOpinion({ ...key, opinion, updatedAt })),
        (updatedAt) => deleteOpinion(key, updatedAt),
      );
      return c.json({ answered: await countOpinions(viewer.id) });
    });
