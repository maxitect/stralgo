import { and, eq, gt, ne } from 'drizzle-orm';
import { getDb } from './index.js';
import type { Notice } from './notifications.js';
import { picksPushes, pushSubscriptions, sessions, tastePushes, titlePushes, users } from './schema/index.js';

export type PushWhen = (typeof users.$inferSelect)['pushWhen'];
type Subscription = Pick<typeof pushSubscriptions.$inferSelect, 'endpoint' | 'p256dh' | 'auth'>;

/** Whether the device signed in with this session is notified, and when its account wants to be. */
export async function pushState(sessionId: string, userId: string) {
  const db = getDb();
  const [user] = await db.select({ when: users.pushWhen }).from(users).where(eq(users.id, userId));
  const devices = await db.$count(pushSubscriptions, eq(pushSubscriptions.sessionId, sessionId));
  return { on: devices > 0, when: user!.when };
}

/**
 * Notifies the device of this session at the address its browser gave. False, and nothing is written, when the address
 * is that of another account's device: it is not the caller's to take.
 */
export function savePushSubscription(sessionId: string, userId: string, subscription: Subscription): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    const others = await tx
      .select({ sessionId: pushSubscriptions.sessionId })
      .from(pushSubscriptions)
      .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
      .where(and(eq(pushSubscriptions.endpoint, subscription.endpoint), ne(sessions.userId, userId)));
    if (others.length) return false;
    await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, subscription.endpoint));
    await tx
      .insert(pushSubscriptions)
      .values({ sessionId, ...subscription })
      .onConflictDoUpdate({ target: pushSubscriptions.sessionId, set: subscription });
    return true;
  });
}

export async function removePushSubscription(sessionId: string) {
  await getDb().delete(pushSubscriptions).where(eq(pushSubscriptions.sessionId, sessionId));
}

/** Drops an address its push service no longer knows. */
export async function forgetPushAddress(endpoint: string) {
  await getDb().delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
}

export async function setPushWhen(userId: string, when: PushWhen) {
  await getDb().update(users).set({ pushWhen: when }).where(eq(users.id, userId));
}

/** Every device to notify, with its account. A sign-in that has run out is over. */
export const pushDevices = (now: Date) =>
  getDb()
    .select({
      userId: users.id,
      viewerId: users.viewerId,
      when: users.pushWhen,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(gt(sessions.expiresAt, now));

/** What the account was notified of, and when. */
export async function readPushes(userId: string): Promise<(Notice & { sentAt: Date })[]> {
  const db = getDb();
  return [
    ...(await db.select().from(titlePushes).where(eq(titlePushes.userId, userId))).map((row) => ({ kind: 'title' as const, ...row })),
    ...(await db.select().from(picksPushes).where(eq(picksPushes.userId, userId))).map((row) => ({ kind: 'picks' as const, ...row })),
    ...(await db.select().from(tastePushes).where(eq(tastePushes.userId, userId))).map((row) => ({ kind: 'tastes' as const, ...row })),
  ];
}

export async function writePushes(userId: string, notices: Notice[], sentAt: Date) {
  const set = { userId, sentAt };
  await getDb().transaction(async (tx) => {
    for (const notice of notices) {
      const insert =
        notice.kind === 'title'
          ? tx.insert(titlePushes).values({ ...set, titleId: notice.titleId, question: notice.question })
          : notice.kind === 'picks'
            ? tx.insert(picksPushes).values({ ...set, runId: notice.runId })
            : tx.insert(tastePushes).values({ ...set, changedOn: notice.changedOn });
      await insert.onConflictDoNothing();
    }
  });
}
