import { z } from 'zod';
import { whoQuestionSchema, whoSchema } from './who.js';

/** Which item: a question about a title, the picks of a curator run, or the category changes of a day. */
export const noticeIdSchema = z.string().regex(/^(?:(?:who|how):tt\d+|picks:\d+|tastes:\d{4}-\d{2}-\d{2})$/);

const item = { id: noticeIdSchema, read: z.boolean() };

export const notificationSchema = z.discriminatedUnion('kind', [
  z.object({ ...item, kind: z.literal('question'), question: whoQuestionSchema }),
  /** `row` is the household's name for the picks, `titles` those that are new, by rank. */
  z.object({ ...item, kind: z.literal('picks'), row: z.string(), titles: z.array(z.string()) }),
  /** One text for each change. */
  z.object({ ...item, kind: z.literal('tastes'), changes: z.array(z.string()) }),
]);

export const notificationsSchema = whoSchema.pick({ now: true, viewers: true }).extend({
  /** The newest first. */
  items: z.array(notificationSchema),
});

export const unreadSchema = z.object({ unread: z.number() });
export const noticesSchema = z.object({ ids: z.array(z.string()).min(1) });
