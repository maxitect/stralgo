import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { rebuildAfterAnswers } from '../db/job-requests.js';
import { activeViewers } from '../db/labels.js';
import { settleAudience } from '../db/who.js';
import { whoAnswerSchema, type whoSavedSchema, type whoSchema, whoUndoSchema } from './schema/who.js';
import { playedTitles, whoQuestions } from './who-questions.js';
import type { UndoStore } from './who-undo.js';
import { NOBODY } from '../db/audiences.js';
import { raterSlugs } from '../db/opinions.js';
import type { HouseholdDb } from '../db/index.js';

export type Household = Pick<z.infer<typeof configSchema>, 'timezone' | 'language'>;

/**
 * "Who watched this?" (SPEC §5.4), under `/api/who`. Anyone signed in may answer for the household, and only
 * for a played title that has no answer, or to take back their own.
 */
export function whoApi(undos: UndoStore) {
  const questions = async (db: HouseholdDb, household: Household, viewerId?: number, forThem = false) => {
    const today = new Date();
    const found = await whoQuestions(db, household, viewerId, today, forThem);
    return { now: today.getTime(), ...found } satisfies z.infer<typeof whoSchema>;
  };
  return new Hono<AccessEnv>()
    .get('/', async (c) => c.json(await questions(c.var.db, c.var.config)))
    .get('/:viewer', async (c) => c.json(await questions(c.var.db, c.var.config, c.var.viewer.id, !!c.var.givenBy)))
    .post('/', async (c) => {
      const parsed = whoAnswerSchema.safeParse(await c.req.json().catch(() => null));
      const active = await activeViewers(c.var.db);
      if (!parsed.success || active.length < 2) return c.body(null, 400);
      const { viewers } = parsed.data;
      const chosen = viewers === NOBODY ? [] : active.filter(({ slug }) => viewers.includes(slug));
      if (viewers !== NOBODY && chosen.length !== new Set(viewers).size) return c.body(null, 400);
      const titleId = parsed.data.title;
      if (!(await playedTitles(c.var.db)).some((item) => item.titleId === titleId)) return c.body(null, 400);
      const result = await settleAudience(c.var.db, titleId, viewers === NOBODY ? NOBODY : chosen.map(({ id }) => id));
      if (result.saved) {
        undos.keep(`who:${c.var.principal.userId}:${titleId}`, result.undo);
        await rebuildAfterAnswers(c.var.db);
      }
      return c.json({
        saved: result.saved,
        viewers: active.filter(({ id }) => result.viewerIds.includes(id)).map(({ slug }) => slug),
        stays: result.viewerIds.length ? undefined : await raterSlugs(c.var.db, titleId, active),
      } satisfies z.infer<typeof whoSavedSchema>);
    })
    .post('/undo', async (c) => {
      const parsed = whoUndoSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const undone = await undos.take(`who:${c.var.principal.userId}:${parsed.data.title}`);
      if (undone) await rebuildAfterAnswers(c.var.db);
      return undone ? c.body(null, 204) : c.json({ error: 'That answer has changed since, so it stays.' }, 409);
    });
}
