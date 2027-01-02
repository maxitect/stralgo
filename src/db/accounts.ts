import { and, asc, eq, gt, isNotNull, ne, sql } from 'drizzle-orm';
import { FIRST_HOUSEHOLD, getAuthDb, type HouseholdDb, type Queries } from './index.js';
import { companyTastes, conceptTastes, householdInvitations, households, invites, keywordTastes, networkTastes, personTastes, strategyResults, SYSTEM, systemAdminLink, titleOpinions, users } from './schema/index.js';

/** Whether `/setup` is over. The system admin does not count: it would close before the first household has an admin. */
export const hasAccounts = async () =>
  (await getAuthDb().select({ id: users.id }).from(users).where(ne(users.role, SYSTEM)).limit(1)).length > 0;

/** The account that runs the instance, if there is one (SPEC §8.3). */
export async function findSystemAdmin() {
  const [found] = await getAuthDb().select({ id: users.id, username: users.username }).from(users).where(eq(users.role, SYSTEM));
  return found;
}

export const hasSystemAdmin = async () => (await findSystemAdmin()) !== undefined;

export const isSystemAdmin = async (userId: string) => (await findSystemAdmin())?.id === userId;

/** Whether this is the system admin's user name, which is stored in small letters as every other. */
export const isSystemName = async (username: string) => (await findSystemAdmin())?.username === username.toLowerCase();

/** Whether the household's admin runs the whole instance: the first one's does while there is no system admin (SPEC §8.3). */
export const runsInstance = async (db: HouseholdDb) => db.household === FIRST_HOUSEHOLD && !(await hasSystemAdmin());

type SystemLink = Pick<typeof systemAdminLink.$inferSelect, 'codeHash' | 'expiresAt'>;

/** Replaces any link there was. */
export async function saveSystemLink(link: SystemLink): Promise<void> {
  await getAuthDb().insert(systemAdminLink).values(link).onConflictDoUpdate({ target: systemAdminLink.id, set: link });
}

export const hasSystemLink = async (now: Date) => (await getAuthDb().$count(systemAdminLink, gt(systemAdminLink.expiresAt, now))) > 0;

/** Takes the live link, once: of two requests with its code, one gets it. */
export async function takeSystemLink(codeHash: string, now: Date): Promise<SystemLink | undefined> {
  const [taken] = await getAuthDb()
    .delete(systemAdminLink)
    .where(and(eq(systemAdminLink.codeHash, codeHash), gt(systemAdminLink.expiresAt, now)))
    .returning({ codeHash: systemAdminLink.codeHash, expiresAt: systemAdminLink.expiresAt });
  return taken;
}

/** Puts back a link whose account was not made. A newer one stays. */
export async function restoreSystemLink(link: SystemLink): Promise<void> {
  await getAuthDb().insert(systemAdminLink).values(link).onConflictDoNothing();
}

/**
 * Holds the system admin's account to the end of the transaction, so that it cannot be removed before what is being made
 * is there to refuse it. False where there is none.
 */
export const holdSystemAdmin = async (tx: Queries): Promise<boolean> =>
  (await tx.select({ id: users.id }).from(users).where(eq(users.role, SYSTEM)).for('share')).length > 0;

/**
 * Removes the account with its sessions, any open link, and what only it could see (SPEC §9.8). The settings stay. Refused
 * with several households, or with an open invitation to one: nobody would be left to run them.
 */
export const removeSystemAdmin = () =>
  getAuthDb().transaction(async (tx) => {
    // Whoever invites or joins holds the account, and is waited for
    await tx.select({ id: users.id }).from(users).where(eq(users.role, SYSTEM)).for('update');
    // A result that is being stored holds its household's row: it is waited for, and goes with the others
    if ((await tx.select({ id: households.id }).from(households).for('no key update')).length > 1) throw new Error('There are several households, and only the system admin runs them. Nothing was changed');
    if (await tx.$count(householdInvitations, gt(householdInvitations.expiresAt, sql`now()`))) {
      throw new Error('An invitation is open, and whoever has the link could still make a household. Take it back on the system admin’s page first. Nothing was changed');
    }
    await tx.delete(householdInvitations);
    await tx.delete(systemAdminLink);
    await tx.delete(strategyResults);
    await tx.delete(users).where(eq(users.role, SYSTEM));
  });

/** A user name is unique across the instance, so this looks past the household. */
export const isUsernameTaken = async (username: string, on: Queries = getAuthDb()) =>
  (await on.$count(users, eq(users.username, username))) > 0;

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
