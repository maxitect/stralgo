import { and, asc, eq, gt, isNotNull } from 'drizzle-orm';
import { getAuthDb } from './index.js';
import { invites, users } from './schema/index.js';

export const hasAccounts = async () =>
  (await getAuthDb().select({ id: users.id }).from(users).limit(1)).length > 0;

export const listAccounts = () =>
  getAuthDb()
    .select({ id: users.id, username: users.username, role: users.role, viewerId: users.viewerId })
    .from(users)
    .orderBy(asc(users.createdAt), asc(users.id));

/** The viewers who have an account of their own. */
export const claimedViewerIds = async () =>
  new Set(
    (await getAuthDb().select({ viewerId: users.viewerId }).from(users).where(isNotNull(users.viewerId))).map(
      ({ viewerId }) => viewerId!,
    ),
  );

/** False when another account has the viewer. */
export async function setAccountViewer(userId: string, viewerId: number | null): Promise<boolean> {
  if (viewerId !== null && (await claimedViewerIds()).has(viewerId)) return false;
  await getAuthDb().update(users).set({ viewerId, updatedAt: new Date() }).where(eq(users.id, userId));
  return true;
}

/** Replaces any invite the viewer had. */
export async function saveInvite(codeHash: string, viewerId: number, expiresAt: Date) {
  await getAuthDb()
    .insert(invites)
    .values({ codeHash, viewerId, expiresAt })
    .onConflictDoUpdate({ target: invites.viewerId, set: { codeHash, expiresAt, createdAt: new Date() } });
}

export const pendingInvites = (now: Date) =>
  getAuthDb().select({ viewerId: invites.viewerId, expiresAt: invites.expiresAt }).from(invites).where(gt(invites.expiresAt, now));

/** Takes a live invite, once: of two requests with one code, one gets it. */
export async function takeInvite(codeHash: string, now: Date) {
  const [taken] = await getAuthDb()
    .delete(invites)
    .where(and(eq(invites.codeHash, codeHash), gt(invites.expiresAt, now)))
    .returning();
  return taken;
}

/** Puts back an invite whose account was not made. A newer one for the viewer stays. */
export async function restoreInvite({ codeHash, viewerId, expiresAt }: typeof invites.$inferSelect) {
  await getAuthDb().insert(invites).values({ codeHash, viewerId, expiresAt }).onConflictDoNothing();
}

export async function dropInvite(viewerId: number) {
  await getAuthDb().delete(invites).where(eq(invites.viewerId, viewerId));
}
