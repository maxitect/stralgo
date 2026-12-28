import { z } from 'zod';
import { whoQuestionSchema, whoSchema } from './who.js';

/** Which item: a question about a title, the picks of a curator run, the category changes of a day, or `stremio`. */
export const noticeIdSchema = z.string().regex(/^(?:(?:who|how):tt\d+|picks:\d+|tastes:\d{4}-\d{2}-\d{2}|stremio)$/);

const item = { id: noticeIdSchema, read: z.boolean() };

export const notificationSchema = z.discriminatedUnion('kind', [
  z.object({ ...item, kind: z.literal('question'), question: whoQuestionSchema }),
  /** `row` is the household's name for the picks, `titles` those that are new, by rank. */
  z.object({ ...item, kind: z.literal('picks'), row: z.string(), titles: z.array(z.object({ id: z.string(), name: z.string(), rating: z.number().optional() })) }),
  /** One text for each change. */
  z.object({ ...item, kind: z.literal('tastes'), changes: z.array(z.string()) }),
  /** For the admin alone: what goes to Stremio, and how many titles. */
  z.object({
    ...item,
    kind: z.literal('stremio'),
    films: z.number(),
    marksOn: z.boolean(),
    likes: z.number(),
    likesOn: z.boolean(),
    /** When sending starts, in the household's words. Null: it has started. */
    startsAt: z.string().nullable(),
    /** The marks are on because `config.json` says so, so what is answered from now on waits for no day. */
    newAtOnce: z.boolean(),
  }),
]);

export const notificationsSchema = whoSchema.pick({ now: true, viewers: true }).extend({
  /** The newest first. */
  items: z.array(notificationSchema),
});

export const unreadSchema = z.object({ unread: z.number() });
export const noticesSchema = z.object({ ids: z.array(z.string()).min(1) });

// The push services of the browsers: Chrome (its early versions have a host of their own), Firefox, Safari and Edge. The
// list is that of github.com/pushpad/known-push-services, without the test and retired ones. The server posts to the address a browser
// gives, so any other could be used to reach the household's network
const PUSH_HOSTS = /^(fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|[\w-]+\.push\.apple\.com|[\w-]+\.notify\.windows\.com)$/;

/** An `https` address of a known push service, as `URL` writes it, which is what gets requested. */
export const pushAddressSchema = z.url().max(2048).transform((address, context) => {
  const { protocol, username, password, hostname, port, href } = new URL(address);
  if (protocol === 'https:' && !username && !password && !port && PUSH_HOSTS.test(hostname)) return href;
  context.addIssue({ code: 'custom', message: 'not the address of a known push service' });
  return z.NEVER;
});

/** What `PushSubscription.toJSON()` gives. */
export const pushSubscriptionSchema = z.object({
  endpoint: pushAddressSchema,
  keys: z.object({
    p256dh: z.string().regex(/^[\w-]{87}=?$/),
    auth: z.string().regex(/^[\w-]{22}(==)?$/),
  }),
});

export const pushWhenSchema = z.object({ when: z.enum(['next_morning', 'right_after']) });

/** `key` is null on a server with no keys, which then offers nothing. `on` is about the caller's own device. */
export const pushStateSchema = pushWhenSchema.extend({ key: z.string().nullable(), on: z.boolean() });
