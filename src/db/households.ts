import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { configSchema } from '../config.js';
import { params } from '../engine/params.js';
import { FIRST_HOUSEHOLD, getAuthDb, type HouseholdDb, householdDb, instanceDb } from './index.js';
import { households, householdSettings, jobRuns, releaseRegions, viewers } from './schema/index.js';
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
