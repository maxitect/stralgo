import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv, Principal } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { writeNotices } from '../db/notifications.js';
import { notificationItems } from './notification-items.js';
import { noticesSchema, type notificationSchema, type notificationsSchema, type unreadSchema } from './schema/notifications.js';
import { forgetSettled } from './taste-changes.js';
import { questionCards } from './who-questions.js';

type Config = Pick<z.infer<typeof configSchema>, 'timezone' | 'language' | 'rows'>;

/** The notification centre of whoever is signed in (SPEC §8.3), under `/api/notifications`. */
export function notificationsApi(config: Config) {
  async function mark(principal: Principal, body: unknown, cleared: boolean) {
    const parsed = noticesSchema.safeParse(body);
    if (!parsed.success) return false;
    // Only what is in the caller's own list, so an unknown or answered item is left alone
    const { viewer, items } = await notificationItems(principal, new Date());
    const found = items.filter(({ id }) => parsed.data.ids.includes(id)).map(({ notice }) => notice);
    await writeNotices(principal.userId, found, cleared);
    if (cleared && viewer && found.some(({ kind }) => kind === 'tastes')) await forgetSettled(viewer.id);
    return true;
  }
  const body = (request: { json: () => Promise<unknown> }) => request.json().catch(() => null);

  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const today = new Date();
      const { open, items } = await notificationItems(c.var.principal, today);
      const asked = items.flatMap((item) => ('question' in item ? [item.question] : []));
      const cards = await questionCards(config, open, asked);
      const shown = items.map((item): z.infer<typeof notificationSchema> => {
        const { id, read } = item;
        if ('question' in item) return { id, read, kind: 'question', question: cards[asked.indexOf(item.question)]! };
        if ('titles' in item) return { id, read, kind: 'picks', row: config.rows.picks, titles: item.titles };
        return { id, read, kind: 'tastes', changes: item.changes };
      });
      return c.json({
        now: today.getTime(),
        viewers: open.active.map(({ slug, name }) => ({ slug, name })),
        items: shown,
      } satisfies z.infer<typeof notificationsSchema>);
    })
    .get('/unread', async (c) => {
      const { items } = await notificationItems(c.var.principal, new Date());
      return c.json({ unread: items.filter(({ read }) => !read).length } satisfies z.infer<typeof unreadSchema>);
    })
    .post('/read', async (c) => c.body(null, (await mark(c.var.principal, await body(c.req), false)) ? 204 : 400))
    .post('/clear', async (c) => c.body(null, (await mark(c.var.principal, await body(c.req), true)) ? 204 : 400));
}
