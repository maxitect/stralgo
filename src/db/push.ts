import { and, eq, gt, ne, sql } from 'drizzle-orm';
import type { HouseholdDb } from './index.js';
import type { Notice } from './notifications.js';
import { picksPushes, pushSubscriptions, sessions, tastePushes, titlePushes, users } from './schema/index.js';

export type PushWhen = (typeof users.$inferSelect)['pushWhen'];
type Subscription = Pick<typeof pushSubscriptions.$inferSelect, 'endpoint' | 'p256dh' | 'auth'>;

/** Whether the device signed in with this session is notified, and when its account wants to be. */
export async function pushState(db: HouseholdDb, sessionId: string, userId: string) {
  const [user] = await db.select({ when: users.pushWhen }).from(users).where(eq(users.id, userId));
  const devices = await db.$count(pushSubscriptions, eq(pushSubscriptions.sessionId, sessionId));
  return { on: devices > 0, when: user!.when };
}

/**
 * Notifies the device of this session at the address its browser gave. False, and nothing is written, when the address
 * is that of another account's device: it is not the caller's to take.
 */
export function savePushSubscription(db: HouseholdDb, sessionId: string, userId: string, subscription: Subscription): Promise<boolean> {
  return db.transaction(async (tx) => {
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

export async function removePushSubscription(db: HouseholdDb, sessionId: string) {
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.sessionId, sessionId));
}

/** Drops an address its push service no longer knows. */
export async function forgetPushAddress(db: HouseholdDb, endpoint: string) {
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
}

export async function setPushWhen(db: HouseholdDb, userId: string, when: PushWhen) {
  await db.update(users).set({ pushWhen: when }).where(eq(users.id, userId));
}

/** Every device to notify, with its account. A sign-in that has run out is over. */
export const pushDevices = (db: HouseholdDb, now: Date) =>
  db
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

/** What a device is notified of: the announcement about Stremio waits in the centre alone. */
export type Pushed = Exclude<Notice, { kind: 'stremio' }>;
export type Told = Pushed & { sentAt: Date; afterViewing?: boolean };

/** What the account was notified of, and when. */
async function readPushes(db: HouseholdDb, userId: string): Promise<Told[]> {
  return [
    ...(await db.select().from(titlePushes).where(eq(titlePushes.userId, userId))).map((row) => ({ kind: 'title' as const, ...row })),
    ...(await db.select().from(picksPushes).where(eq(picksPushes.userId, userId))).map((row) => ({ kind: 'picks' as const, ...row })),
    ...(await db.select().from(tastePushes).where(eq(tastePushes.userId, userId))).map((row) => ({ kind: 'tastes' as const, ...row })),
  ];
}

/**
 * Stores what the account is about to be notified of, and returns it: what `choose` takes, given all it was told of
 * before. It is stored before it is sent, and by one run at a time, so that no failure and no second run tells twice.
 */
export function claimPushes<T extends { notice: Pushed }>(
  db: HouseholdDb,
  userId: string,
  { sentAt, afterViewing }: Pick<typeof titlePushes.$inferInsert, 'sentAt' | 'afterViewing'>,
  choose: (told: Told[]) => T[],
): Promise<T[]> {
  const set = { userId, sentAt };
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.push.${userId}`}))`);
    const chosen = choose(await readPushes(tx, userId));
    for (const { notice } of chosen) {
      const insert =
        notice.kind === 'title'
          ? tx.insert(titlePushes).values({ ...set, afterViewing, titleId: notice.titleId, question: notice.question })
          : notice.kind === 'picks'
            ? tx.insert(picksPushes).values({ ...set, runId: notice.runId })
            : tx.insert(tastePushes).values({ ...set, changedOn: notice.changedOn });
      await insert;
    }
    return chosen;
  });
}

/**
 * Takes back what was stored for a notification that reached no device, so that the next run tells of it. Item by item:
 * two notifications of one account may be sent in the same moment.
 */
export async function releasePushes(db: HouseholdDb, userId: string, notices: Pushed[]) {
  await db.transaction(async (tx) => {
    for (const notice of notices) {
      const taken =
        notice.kind === 'title'
          ? tx.delete(titlePushes).where(and(eq(titlePushes.userId, userId), eq(titlePushes.titleId, notice.titleId), eq(titlePushes.question, notice.question)))
          : notice.kind === 'picks'
            ? tx.delete(picksPushes).where(and(eq(picksPushes.userId, userId), eq(picksPushes.runId, notice.runId)))
            : tx.delete(tastePushes).where(and(eq(tastePushes.userId, userId), eq(tastePushes.changedOn, notice.changedOn)));
      await taken;
    }
  });
}
