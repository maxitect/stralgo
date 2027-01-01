import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import { localDate } from '../day.js';
import { rebuildAfterAnswers } from '../db/job-requests.js';
import { activeViewers } from '../db/labels.js';
import {
  countOpinions,
  deleteOpinion,
  hasOwnOpinion,
  isKnownTitle,
  raterSlugs,
  readTitleOpinions,
  restoreOpinion,
} from '../db/opinions.js';
import { readWatches } from '../db/watches.js';
import { readNevers, showNeverCheck } from '../db/tastes.js';
import { removeSourceMark, removeViewer } from '../db/who.js';
import { isPlayed, isSeenAnswer, playedByOthers } from '../engine/seen.js';
import { ratingWriter } from './rating.js';
import { rateAnswers, rateDescribed, rateQuestions, rateSearch, rateTitle } from './rate-questions.js';
import {
  type rateAnsweredSchema,
  rateAnswerSchema,
  type rateCardSchema,
  rateCheckedSchema,
  rateLists,
  type rateQuestionsSchema,
  type rateTitleSchema,
  describedQuerySchema,
  type describeServiceSchema,
} from './schema/rate.js';
import { describedTitles } from '../db/description-searches.js';
import { params } from '../engine/params.js';
import { envSchema } from '../env.js';
import { embedQuery } from '../sources/embeddings.js';
import { searchQuerySchema } from './schema/search.js';
import { notWatchedSchema, type notWatchedReplySchema, whoUndoSchema } from './schema/who.js';
import type { Save } from './undo.js';
import { playedTitles } from './who-questions.js';
import type { UndoStore } from './who-undo.js';
import { theirOwn } from './their-own.js';
import { noteCheck, readCheck } from './still-never.js';
import { NOBODY } from '../db/audiences.js';
import type { HouseholdDb } from '../db/index.js';

const hasOwnRating = async (db: HouseholdDb, titleId: string, viewerId: number) => {
  const answer = (await readWatches(db, [titleId])).get(titleId)?.opinions.find((one) => one.viewerId === viewerId);
  // Whether they would watch it is no rating, and stays while there is another viewer
  const rated = !!answer && answer.opinion !== 'interested' && answer.opinion !== 'not_interested';
  return rated && (await hasOwnOpinion(db, { titleId, viewerId }));
};

/** What the other viewers who have seen a title said of it: nothing before the viewer's own answer (SPEC §8.3). */
async function othersSaid(db: HouseholdDb, titleId: string, viewerId: number) {
  const given = await readTitleOpinions(db, titleId);
  const own = given.find((one) => one.viewerId === viewerId);
  if (!own || own.opinion === 'skip') return [];
  return (await activeViewers(db)).flatMap(({ id, name }) => {
    const opinion = id === viewerId ? undefined : given.find((one) => one.viewerId === id)?.opinion;
    return opinion && isSeenAnswer(opinion) ? [{ name, opinion }] : [];
  });
}

const geminiKey = () => envSchema.pick({ GEMINI_API_KEY: true }).parse(process.env).GEMINI_API_KEY;
const DESCRIBE_LIMITS = {
  limited: 'Too many searches at once. Try again in a minute.',
  limited_day: 'That is enough searches by description for one day. Try again tomorrow.',
};

/** The Rate page's data (SPEC §8.3), under `/api/rate`. */
export const rateApi = (save: Save, undos: UndoStore) =>
  new Hono<AccessEnv>()
    .get('/:viewer/questions', async (c) => {
      const list = rateLists.find((one) => one === c.req.query('list'));
      if (!list) return c.body(null, 400);
      const held = (c.req.query('held') ?? '').split(',').filter(Boolean);
      const found = await rateQuestions(c.var.db, c.var.viewer, list, held, new Date(), !!c.var.givenBy);
      return c.json({ now: Date.now(), ...found } satisfies z.infer<typeof rateQuestionsSchema>);
    })
    .get('/:viewer/answers', async (c) => c.json((await rateAnswers(c.var.db, c.var.viewer.id, localDate(c.var.config.timezone, new Date()))) satisfies z.infer<typeof rateCardSchema>[]))
    .get('/:viewer/search', async (c) => {
      const query = searchQuerySchema.safeParse(c.req.query());
      if (!query.success) return c.body(null, 400);
      const { q, group, from } = query.data;
      const today = localDate(c.var.config.timezone, new Date());
      const found = await rateSearch(c.var.db, c.var.viewer.id, q.trim(), today, group, from);
      return c.json(found satisfies z.infer<typeof rateCardSchema>[]);
    })
    .get('/:viewer/describe', (c) =>
      c.json({ service: geminiKey() ? 'Google Gemini' : null } satisfies z.infer<typeof describeServiceSchema>),
    )
    .post('/:viewer/describe', async (c) => {
      const apiKey = geminiKey();
      if (!apiKey) return c.body(null, 404);
      const parsed = describedQuerySchema.safeParse(await c.req.json().catch(() => null));
      const words = parsed.success ? parsed.data.q.trim() : '';
      if (!words) return c.body(null, 400);
      try {
        // SPEC §8.3: the one call to an embedding service that a request makes
        const found = await describedTitles(c.var.db, c.var.principal.userId, words, async (text) => {
          const { vector } = await embedQuery(text, { apiKey, timeoutMs: params.description_timeout_ms });
          return vector;
        });
        if (typeof found === 'string') return c.json({ error: DESCRIBE_LIMITS[found] }, 429);
        const today = localDate(c.var.config.timezone, new Date());
        return c.json((await rateDescribed(c.var.db, c.var.viewer.id, found, today)) satisfies z.infer<typeof rateCardSchema>[]);
      } catch (error) {
        // Its name alone: a message could quote the words
        console.error(`Search by description failed: ${error instanceof Error ? error.name : 'unknown'}`);
        return c.json({ error: 'The search by description did not work. Try again.' }, 503);
      }
    })
    .get('/:viewer/title/:id', async (c) => {
      const today = localDate(c.var.config.timezone, new Date());
      const card = await rateTitle(c.var.db, c.var.viewer.id, c.req.param('id'), today);
      return card ? c.json({ now: Date.now(), card } satisfies z.infer<typeof rateTitleSchema>) : c.body(null, 404);
    })
    .post('/:viewer', async (c) => {
      const { viewer, givenBy } = c.var;
      const parsed = rateAnswerSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success || !(await isKnownTitle(parsed.data.title))) return c.body(null, 400);
      const { title: titleId, opinion, at, everyLevel, earlier, check } = parsed.data;
      const key = { titleId, viewerId: viewer.id };
      if (givenBy && (await hasOwnOpinion(c.var.db, key))) return theirOwn(c);
      if (opinion && check) await noteCheck(c.var.db, viewer.id, titleId, new Date(Math.min(at, Date.now())), !!givenBy);
      const write = opinion && (await ratingWriter(c.var.db, { ...key, opinion, givenBy }, everyLevel));
      let same = false;
      await save(
        `${viewer.id}:${titleId}`,
        at,
        write &&
          (async (updatedAt) => {
            same = !!(await write(updatedAt))?.same;
          }),
        (undoneAt) => (earlier ? restoreOpinion(c.var.db, { ...key, opinion: earlier }, undoneAt, givenBy) : deleteOpinion(c.var.db, key, undoneAt, givenBy)),
        givenBy,
      );
      // A skip changes no row, nor does an answer kept as it was
      if (opinion !== 'skip' && !same) await rebuildAfterAnswers(c.var.db);
      const others = opinion && opinion !== 'skip' ? await othersSaid(c.var.db, titleId, viewer.id) : [];
      return c.json({
        answered: await countOpinions(c.var.db, viewer.id),
        others: others.length ? others : undefined,
      } satisfies z.infer<typeof rateAnsweredSchema>);
    })
    .post('/:viewer/check', async (c) => {
      const { viewer, givenBy } = c.var;
      const parsed = rateCheckedSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const now = new Date();
      // A page left open may hold one whose turn has passed
      const check = await readCheck(c.var.db, viewer.id, await readNevers(c.var.db, viewer.id), now, !!givenBy);
      if (check?.titleId === parsed.data.title) await showNeverCheck(c.var.db, { viewerId: viewer.id, titleId: check.titleId, key: check.key }, now);
      return c.body(null, 204);
    })
    .post('/:viewer/not-watched', async (c) => {
      const { viewer, givenBy } = c.var;
      const parsed = notWatchedSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const titleId = parsed.data.title;
      const watch = (await readWatches(c.var.db, [titleId])).get(titleId)!;
      // A source's mark with no play of theirs is all there is to take back, and asks nothing (SPEC §5.4)
      const marked = watch.seen.some((mark) => mark.viewerId === viewer.id && mark.outsideSourceId);
      if (marked && (!isPlayed(watch) || playedByOthers(watch, viewer.id))) {
        const { undo } = await removeSourceMark(c.var.db, titleId, viewer.id);
        if (undo) {
          undos.keep(`not:${viewer.id}:${givenBy ?? ''}:${titleId}`, undo);
          await rebuildAfterAnswers(c.var.db);
        }
        return c.json({} satisfies z.infer<typeof notWatchedReplySchema>);
      }
      if (!(await playedTitles(c.var.db)).some((item) => item.titleId === titleId)) return c.body(null, 400);
      const active = await activeViewers(c.var.db);
      const { viewers } = parsed.data;
      const instead =
        viewers === NOBODY ? NOBODY : viewers && active.filter(({ slug }) => viewers.includes(slug)).map(({ id }) => id);
      // It takes a rating with it, which of their own only they may take back
      const hasOwn = () => (active.length > 1 ? hasOwnRating(c.var.db, titleId, viewer.id) : hasOwnOpinion(c.var.db, { titleId, viewerId: viewer.id }));
      if (givenBy && (await hasOwn())) return theirOwn(c);
      const result = await removeViewer(c.var.db, titleId, viewer.id, instead, new Date(), givenBy);
      if (result.undo) {
        undos.keep(`not:${viewer.id}:${givenBy ?? ''}:${titleId}`, result.undo);
        await rebuildAfterAnswers(c.var.db);
      }
      return c.json({
        others: result.others && active.filter(({ id }) => result.others.includes(id)).map(({ slug, name }) => ({ slug, name })),
        stays: result.undo && instead === NOBODY ? await raterSlugs(c.var.db, titleId, active) : undefined,
      } satisfies z.infer<typeof notWatchedReplySchema>);
    })
    .post('/:viewer/not-watched/undo', async (c) => {
      const parsed = whoUndoSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const undone = await undos.take(`not:${c.var.viewer.id}:${c.var.givenBy ?? ''}:${parsed.data.title}`);
      if (undone) await rebuildAfterAnswers(c.var.db);
      return undone ? c.body(null, 204) : c.json({ error: 'That can no longer be undone.' }, 409);
    });
