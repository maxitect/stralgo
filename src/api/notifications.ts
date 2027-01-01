import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv, Principal } from '../auth/access.js';
import { writeNotices } from '../db/notifications.js';
import { stremioSwitches } from '../db/settings.js';
import { readRatings } from '../db/title-facts.js';
import { pushState, removePushSubscription, savePushSubscription, setPushWhen } from '../db/push.js';
import { notificationItems } from './notification-items.js';
import {
  noticesSchema,
  type notificationSchema,
  type notificationsSchema,
  pushSubscriptionSchema,
  type pushStateSchema,
  pushWhenSchema,
  type unreadSchema,
} from './schema/notifications.js';
import { forgetSettled } from './taste-changes.js';
import { dateFormat } from './status-jobs.js';
import { stremioState } from './stremio-sending.js';
import { questionCards } from './who-questions.js';
import type { HouseholdDb } from '../db/index.js';

/** The notification centre of whoever is signed in (SPEC §8.3), under `/api/notifications`. */
export function notificationsApi(pushKey?: string) {
  async function mark(db: HouseholdDb, principal: Principal, body: unknown, cleared: boolean) {
    const parsed = noticesSchema.safeParse(body);
    if (!parsed.success) return false;
    // Only what is in the caller's own list, so an unknown or answered item is left alone
    const { viewer, items } = await notificationItems(db, principal, new Date());
    const found = items.filter(({ id }) => parsed.data.ids.includes(id)).map(({ notice }) => notice);
    await writeNotices(db, principal.userId, found, cleared);
    if (cleared && viewer && found.some(({ kind }) => kind === 'tastes')) await forgetSettled(db, viewer.id);
    return true;
  }
  const body = (request: { json: () => Promise<unknown> }) => request.json().catch(() => null);

  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const today = new Date();
      const { open, items } = await notificationItems(c.var.db, c.var.principal, today);
      const asked = items.flatMap((item) => ('question' in item ? [item.question] : []));
      const cards = await questionCards(c.var.db, c.var.config, open, asked);
      const sending = items.some((item) => 'announced' in item) ? await stremioState(c.var.db, c.var.config, today) : undefined;
      const switches = sending ? await stremioSwitches(c.var.db, c.var.config) : undefined;
      const ratings = await readRatings(items.flatMap((item) => ('titles' in item ? item.titles.map(({ titleId }) => titleId) : [])));
      const shown = items.map((item): z.infer<typeof notificationSchema> => {
        const { id, read } = item;
        if ('question' in item) return { id, read, kind: 'question', question: cards[asked.indexOf(item.question)]! };
        if ('titles' in item) {
          const titles = item.titles.map(({ titleId, name }) => ({ id: titleId, name, rating: ratings.get(titleId) }));
          return { id, read, kind: 'picks', row: c.var.config.rows.picks, titles };
        }
        if ('announced' in item) {
          const { marks, likes, startsAt } = sending!;
          return {
            id,
            read,
            kind: 'stremio',
            films: marks.waiting + marks.sent,
            marksOn: marks.on,
            likes: likes.waiting + likes.sent,
            likesOn: likes.on,
            startsAt: startsAt && dateFormat(c.var.config).format(startsAt),
            newAtOnce: switches!.marks.on && switches!.marks.by === 'file',
          };
        }
        return { id, read, kind: 'tastes', changes: item.changes };
      });
      return c.json({
        now: today.getTime(),
        viewers: open.active.map(({ slug, name }) => ({ slug, name })),
        items: shown,
      } satisfies z.infer<typeof notificationsSchema>);
    })
    .get('/unread', async (c) => {
      const { items } = await notificationItems(c.var.db, c.var.principal, new Date());
      return c.json({ unread: items.filter(({ read }) => !read).length } satisfies z.infer<typeof unreadSchema>);
    })
    .post('/read', async (c) => c.body(null, (await mark(c.var.db, c.var.principal, await body(c.req), false)) ? 204 : 400))
    .post('/clear', async (c) => c.body(null, (await mark(c.var.db, c.var.principal, await body(c.req), true)) ? 204 : 400))
    // A device is known by its sign-in alone: no address or body names another's
    .get('/push', async (c) => {
      const { sessionId, userId } = c.var.principal;
      const state = await pushState(c.var.db, sessionId, userId);
      return c.json({ ...state, key: pushKey ?? null } satisfies z.infer<typeof pushStateSchema>);
    })
    .post('/push', async (c) => {
      if (!pushKey) return c.body(null, 404);
      const parsed = pushSubscriptionSchema.safeParse(await body(c.req));
      if (!parsed.success) return c.json({ error: 'This server cannot notify that browser.' }, 400);
      const { sessionId, userId } = c.var.principal;
      const { endpoint, keys } = parsed.data;
      if (await savePushSubscription(c.var.db, sessionId, userId, { endpoint, ...keys })) return c.body(null, 204);
      return c.json({ error: 'That device is in use by another account.' }, 409);
    })
    .post('/push/off', async (c) => {
      await removePushSubscription(c.var.db, c.var.principal.sessionId);
      return c.body(null, 204);
    })
    .post('/push/when', async (c) => {
      const parsed = pushWhenSchema.safeParse(await body(c.req));
      if (!parsed.success) return c.body(null, 400);
      await setPushWhen(c.var.db, c.var.principal.userId, parsed.data.when);
      return c.body(null, 204);
    });
}
