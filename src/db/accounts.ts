import { and, asc, eq, gt, isNotNull } from 'drizzle-orm';
import { getAuthDb, type HouseholdDb } from './index.js';
import { companyTastes, conceptTastes, invites, keywordTastes, networkTastes, personTastes, titleOpinions, users } from './schema/index.js';

export const hasAccounts = async () =>
  (await getAuthDb().select({ id: users.id }).from(users).limit(1)).length > 0;

/** A user name is unique across the instance, so this looks past the household. */
export const isUsernameTaken = async (username: string) =>
  (await getAuthDb().$count(users, eq(users.username, username))) > 0;

export const isAccountOf = async (db: HouseholdDb, userId: string) => (await db.$count(users, eq(users.id, userId))) > 0;

export const listAccounts = (db: HouseholdDb) =>
  db
    .select({ id: users.id, username: users.username, role: users.role, viewerId: users.viewerId })
    .from(users)
    .orderBy(asc(users.createdAt), asc(users.id));

/** The viewers who have an account of their own. */
export const claimedViewerIds = async (db: HouseholdDb) =>
  new Set(
    (await db.select({ viewerId: users.viewerId }).from(users).where(isNotNull(users.viewerId))).map(
      ({ viewerId }) => viewerId!,
    ),
  );

/** The viewers whose account does not let the admin answer for them (SPEC §8.3). */
export const closedViewerIds = async (db: HouseholdDb) =>
  new Set(
    (
      await db
        .select({ viewerId: users.viewerId })
        .from(users)
        .where(and(isNotNull(users.viewerId), eq(users.adminMayAnswer, false)))
    ).map(({ viewerId }) => viewerId!),
  );

/** Whether the account lets the admin answer for its viewer. Only its own session changes it. */
export async function adminMayAnswer(db: HouseholdDb, userId: string): Promise<boolean> {
  const [user] = await db.select({ allowed: users.adminMayAnswer }).from(users).where(eq(users.id, userId));
  return !!user?.allowed;
}

export const setAdminMayAnswer = (db: HouseholdDb, userId: string, allowed: boolean) =>
  db.update(users).set({ adminMayAnswer: allowed, updatedAt: new Date() }).where(eq(users.id, userId));

/** Who an answer of this account on the viewer is stored as given by (SPEC §8.3): nobody where the viewer is theirs. */
export async function giverOf(db: HouseholdDb, userId: string, viewerId: number): Promise<string | null> {
  const [user] = await db.select({ viewerId: users.viewerId }).from(users).where(eq(users.id, userId));
  return user?.viewerId === viewerId ? null : userId;
}

export const usernames = async (db: HouseholdDb) =>
  new Map((await listAccounts(db)).map(({ id, username }) => [id, username ?? '']));

/** False when another account has the viewer. */
export async function setAccountViewer(db: HouseholdDb, userId: string, viewerId: number | null): Promise<boolean> {
  if (viewerId !== null && (await claimedViewerIds(db)).has(viewerId)) return false;
  // What the account allowed, it allowed for the viewer it had
  await db.update(users).set({ viewerId, adminMayAnswer: false, updatedAt: new Date() }).where(eq(users.id, userId));
  // What it gave for a viewer it now is, is their own
  if (viewerId !== null) {
    for (const table of [titleOpinions, personTastes, conceptTastes, companyTastes, networkTastes, keywordTastes]) {
      await db.update(table).set({ givenBy: null }).where(and(eq(table.viewerId, viewerId), eq(table.givenBy, userId)));
    }
  }
  return true;
}

/** Replaces any invite the viewer had. */
export async function saveInvite(db: HouseholdDb, codeHash: string, viewerId: number, expiresAt: Date) {
  await db
    .insert(invites)
    .values({ codeHash, viewerId, expiresAt })
    .onConflictDoUpdate({ target: invites.viewerId, set: { codeHash, expiresAt, createdAt: new Date() } });
}

export const pendingInvites = (db: HouseholdDb, now: Date) =>
  db.select({ viewerId: invites.viewerId, expiresAt: invites.expiresAt }).from(invites).where(gt(invites.expiresAt, now));

/** Takes a live invite, once: of two requests with one code, one gets it. */
export async function takeInvite(codeHash: string, now: Date) {
  const [taken] = await getAuthDb()
    .delete(invites)
    .where(and(eq(invites.codeHash, codeHash), gt(invites.expiresAt, now)))
    .returning();
  return taken;
}

/** Puts back an invite whose account was not made. A newer one for the viewer stays. */
export async function restoreInvite({ codeHash, viewerId, expiresAt, householdId }: typeof invites.$inferSelect) {
  await getAuthDb().insert(invites).values({ codeHash, viewerId, expiresAt, householdId }).onConflictDoNothing();
}

export async function dropInvite(db: HouseholdDb, viewerId: number) {
  await db.delete(invites).where(eq(invites.viewerId, viewerId));
}
