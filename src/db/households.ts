import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, gt, gte, isNull, lt, lte, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { configSchema } from '../config.js';
import { params } from '../engine/params.js';
import { holdSystemAdmin } from './accounts.js';
import { FIRST_HOUSEHOLD, getAuthDb, type HouseholdDb, householdDb, instanceDb, type Queries } from './index.js';
import { householdInvitations, households, householdSettings, jobRuns, releaseRegions, viewers } from './schema/index.js';
import { currentSettings } from './settings.js';
import { isListedTimeZone } from './time-zone.js';

type Config = z.infer<typeof configSchema>;
type Household = typeof households.$inferSelect;

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/** Every household of the instance, the first one first. */
export const listHouseholds = () =>
  instanceDb()
    .select({ id: households.id, name: households.name, monthUsd: households.monthUsd })
    .from(households)
    .orderBy(asc(households.id));

export const severalHouseholds = async () => (await instanceDb().$count(households)) > 1;

/**
 * Whether a household before this one had the job lately, and so read again what it reads of the whole catalogue. The
 * first always reads it: with each leaving it to any other, several could go on leaving it to each other.
 */
export const readByEarlier = async (db: HouseholdDb, jobName: string) =>
  (await instanceDb().$count(
    jobRuns,
    and(
      eq(jobRuns.jobName, jobName),
      eq(jobRuns.outcome, 'succeeded'),
      lt(jobRuns.householdId, db.household),
      gte(jobRuns.finishedAt, sql`now() - make_interval(hours => ${params.shared_read_hours})`),
    ),
  )) > 0;

/** Fails where the first household's countries are no longer the others', as after a change of `config.json` (SPEC §8.3). */
export async function assertSameCountries(file: Config): Promise<void> {
  const placeOf = ({ region, releaseRegions: releases }: Pick<Config, 'region' | 'releaseRegions'>) => `${region}; ${releases.toSorted().join(', ')}`;
  const home = placeOf(await currentSettings(householdDb(FIRST_HOUSEHOLD), file));
  const db = instanceDb();
  const places = await db.select({ id: householdSettings.householdId, region: householdSettings.region }).from(householdSettings);
  const releases = await db.select().from(releaseRegions);
  for (const { id, region } of places) {
    if (id === FIRST_HOUSEHOLD || !region) continue;
    const theirs = placeOf({ region, releaseRegions: releases.filter((one) => one.householdId === id).map((one) => one.region) });
    if (theirs === home) continue;
    throw new Error(
      `Invalid configuration: region and releaseRegions are now ${home}, and those of the other households ${theirs}. ` +
        'They cannot be changed on this server for now, while it serves several households: put them back',
    );
  }
}

/** Whose addon token it is. That of the first household is `ADDON_TOKEN`, and no row has it (SPEC §10.5). */
export async function householdOfToken(token: string): Promise<Household['id'] | undefined> {
  if (!/^[0-9a-f]{64}$/.test(token)) return undefined;
  const [found] = await getAuthDb().select({ id: households.id }).from(households).where(eq(households.tokenHash, hashOf(token)));
  return found?.id;
}

const invited = async (change: Partial<Pick<Household, 'tokenHash' | 'monthUsd'>>, household: Household['id'], first: string) => {
  if (household === FIRST_HOUSEHOLD) throw new Error(first);
  const { rowCount } = await instanceDb().update(households).set(change).where(eq(households.id, household));
  if (!rowCount) throw new Error(`There is no household ${household}`);
};

/** A new addon token in place of the one the household had. Its hash alone is stored, so this is the one time it is known. */
export async function newToken(household: Household['id']): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await invited({ tokenHash: hashOf(token) }, household, 'The first household’s addon token is ADDON_TOKEN, in the environment');
  return token;
}

/** As `newToken`, for a household that has none yet. Nothing where it has one: of two requests at once, one makes it. */
export async function firstToken(household: Household['id']): Promise<string | undefined> {
  const token = randomBytes(32).toString('hex');
  const { rowCount } = await instanceDb()
    .update(households)
    .set({ tokenHash: hashOf(token) })
    .where(and(eq(households.id, household), isNull(households.tokenHash)));
  return rowCount ? token : undefined;
}

/** What the household's curator and dossiers may cost in a month. None at 0. */
export const setMonthLimit = (household: Household['id'], monthUsd: number) =>
  invited({ monthUsd }, household, 'The first household has no limit in dollars');

export type NewHousehold = Pick<Household, 'name'> &
  Pick<Config, 'viewers' | 'timezone'> & { monthUsd?: number; region?: string; releaseRegions?: string[] };

/**
 * Makes an invited household, with no account and no Stremio yet. Its region and release regions are the first one's,
 * stored as its own. `file` is `config.json`.
 */
export async function addHousehold(
  { name, monthUsd = params.household_month_usd, region, releaseRegions: releases, ...given }: NewHousehold,
  file: Config,
): Promise<{ id: Household['id']; token: string }> {
  const home = await currentSettings(householdDb(FIRST_HOUSEHOLD), file);
  if ((region ?? home.region) !== home.region || (releases ?? home.releaseRegions).join() !== home.releaseRegions.join()) {
    throw new Error(
      `A household here has the region and the release regions of the first (${home.region}; ${home.releaseRegions.join(', ')}): ` +
        'the date of a film’s release at home is stored for one set of countries. Another country needs ticket T150',
    );
  }
  const { viewers: people, timezone } = configSchema.parse({ ...given, region: home.region });
  if (!(await isListedTimeZone(timezone))) throw new Error(`"${timezone}" is not a time zone that PostgreSQL lists`);
  const token = randomBytes(32).toString('hex');
  const id = await instanceDb().transaction(async (tx) => {
    const [made] = await tx.insert(households).values({ name, monthUsd, tokenHash: hashOf(token) }).returning({ id: households.id });
    const householdId = made!.id;
    await tx.insert(viewers).values(people.map((viewer, position) => ({ ...viewer, position, householdId })));
    await tx.insert(householdSettings).values({ householdId, region: home.region, timezone, timezoneChosenAt: new Date() });
    await tx.insert(releaseRegions).values(home.releaseRegions.map((one, position) => ({ householdId, region: one, position })));
    return householdId;
  });
  return { id, token };
}

/** Takes back what `addHousehold` made, where its admin's account could not be. One with anything more in it is refused. */
export const takeBackHousehold = (household: Household['id']) =>
  instanceDb().transaction(async (tx) => {
    for (const table of [viewers, householdSettings, releaseRegions]) await tx.delete(table).where(eq(table.householdId, household));
    await tx.delete(households).where(eq(households.id, household));
  });

/** Why a household in another country than the first one's is not taken (SPEC §8.3, until T150). */
export const ONE_COUNTRY = 'Release dates are kept for one country so far, so this household’s rows would show films it cannot watch yet.';

type Invitation = typeof householdInvitations.$inferSelect;
export type NewInvitation = Pick<Invitation, 'codeHash' | 'name' | 'country' | 'monthUsd' | 'expiresAt'>;

/** Stores an open link that makes a household, or says why not. `file` is `config.json`. */
export async function saveInvitation(invitation: NewInvitation, file: Config): Promise<'made' | 'another country' | 'no system admin'> {
  const { region } = await currentSettings(householdDb(FIRST_HOUSEHOLD), file);
  if (invitation.country !== region) return 'another country';
  return getAuthDb().transaction(async (tx) => {
    if (!(await holdSystemAdmin(tx))) return 'no system admin';
    await tx.delete(householdInvitations).where(lte(householdInvitations.expiresAt, sql`now()`));
    await tx.insert(householdInvitations).values(invitation);
    return 'made';
  });
}

/** False where there was none to take back: it was used, or has run out. */
export async function takeBackInvitation(id: Invitation['id']): Promise<boolean> {
  const { rowCount } = await getAuthDb()
    .delete(householdInvitations)
    .where(and(eq(householdInvitations.id, id), gt(householdInvitations.expiresAt, sql`now()`)));
  return !!rowCount;
}

class Undone extends Error {
  constructor(readonly why: 'gone' | 'another country' | 'taken') {
    super(why);
  }
}

/**
 * Uses a link up, and makes its household, with the first one's regions as its own, and its admin: all of it, or nothing and
 * the link stays. Of two requests with one link, one gets it. `makeAdmin` writes in the transaction, and answers false
 * where the user name is another's.
 */
export async function joinHousehold(
  codeHash: string,
  file: Config,
  makeAdmin: (tx: Queries, household: Household['id']) => Promise<boolean>,
  now = new Date(),
): Promise<'made' | Undone['why']> {
  const live = and(eq(householdInvitations.codeHash, codeHash), gt(householdInvitations.expiresAt, now));
  // Anybody can call this: one with no link takes no connection from the rows, where the settings are read
  if (!(await getAuthDb().$count(householdInvitations, live))) return 'gone';
  const home = await currentSettings(householdDb(FIRST_HOUSEHOLD), file);
  try {
    return await getAuthDb().transaction(async (tx): Promise<'made'> => {
      if (!(await holdSystemAdmin(tx))) throw new Undone('gone');
      const [invitation] = await tx.delete(householdInvitations).where(live).returning();
      if (!invitation) throw new Undone('gone');
      const { name, country, monthUsd } = invitation;
      // The first one's may have changed since the link was made
      if (country !== home.region) throw new Undone('another country');
      const [made] = await tx.insert(households).values({ name, monthUsd }).returning({ id: households.id });
      const householdId = made!.id;
      await tx.insert(householdSettings).values({ householdId, region: country });
      await tx.insert(releaseRegions).values(home.releaseRegions.map((region, position) => ({ householdId, region, position })));
      if (!(await makeAdmin(tx, householdId))) throw new Undone('taken');
      return 'made';
    });
  } catch (error) {
    if (error instanceof Undone) return error.why;
    throw error;
  }
}
