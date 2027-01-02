import { asc, desc, inArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { FIRST_HOUSEHOLD, systemDb } from './index.js';
import {
  instanceAiChoices,
  instanceJobTimes,
  instanceSettings,
  jobRequests,
  strategyOffers,
  systemClock,
  systemHouseholdCosts,
  systemHouseholdJobs,
  systemHouseholds,
  systemInvitations,
  systemJobs,
  systemRequests,
  systemResultFigures,
  systemResultPeople,
  systemResultPoints,
  systemResults,
} from './schema/index.js';
import { withInstanceSettings } from './settings.js';

// SPEC §8.3 and §10.3: all that the system admin's pages read of the households and write of the instance. Every query is
// through the role that has no right to a household's table

type Config = z.infer<typeof configSchema>;
type Offer = typeof strategyOffers.$inferSelect;
export type SharedRun = typeof systemJobs.$inferSelect;

/** What holds for the whole instance: `config.json` with what was saved in the app in its place. */
export const instanceConfig = async (file: Config): Promise<Config> => {
  const db = systemDb();
  const [own] = await db.select().from(instanceSettings);
  const [clock] = await db.select().from(systemClock);
  return withInstanceSettings(file, {
    language: own?.language ?? null,
    category_run_usd: own?.categoryRunUsd ?? null,
    category_month_usd: own?.categoryMonthUsd ?? null,
    timezone: clock?.timezone ?? null,
    times: (await db.select().from(instanceJobTimes)).map(({ job, at, chosenAt }) => ({ job, at, chosen_at: chosenAt })),
    choices: await db.select().from(instanceAiChoices),
  });
};

type View = typeof instanceSettings | typeof instanceJobTimes | typeof instanceAiChoices;
type Tx = Parameters<Parameters<ReturnType<typeof systemDb>['transaction']>[0]>[0];

/** A change of what the views of the instance's settings show. Their new rows are the first household's, and say so here alone. */
const writing = (write: (tx: Tx) => Promise<void>) =>
  systemDb().transaction(async (tx) => {
    // The lock that the first household's own saves take
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.settings.${FIRST_HOUSEHOLD}`}))`);
    await tx.execute(sql`select set_config('stralgo.household', ${String(FIRST_HOUSEHOLD)}, true)`);
    await write(tx);
  });

/** Drizzle writes to no view, and `ON CONFLICT` sees no key of one. `key` names the row, where the view can have several. */
async function put(tx: Tx, view: View, values: Record<string, string | number | boolean>, key?: string) {
  const columns = Object.entries(values);
  const set = sql.join(columns.map(([name, value]) => sql`${sql.identifier(name)} = ${value}`), sql`, `);
  const { rowCount } = await tx.execute(sql`update ${view} set ${set} where ${key ? sql`${sql.identifier(key)} = ${values[key]}` : sql`true`}`);
  if (rowCount) return;
  const names = sql.join(columns.map(([name]) => sql.identifier(name)), sql`, `);
  await tx.execute(sql`insert into ${view} (${names}) values (${sql.join(columns.map(([, value]) => sql`${value}`), sql`, `)})`);
}

export const saveInstanceSettings = (values: Partial<Record<'language' | 'category_run_usd' | 'category_month_usd', string | number>>) =>
  writing((tx) => put(tx, instanceSettings, values as Record<string, string | number>));

export const saveInstanceTimes = (times: Pick<typeof instanceJobTimes.$inferSelect, 'job' | 'at'>[], chosenAt = new Date()) =>
  writing(async (tx) => {
    for (const { job, at } of times) await put(tx, instanceJobTimes, { job, at, chosen_at: chosenAt.toISOString() }, 'job');
  });

export const saveInstanceCategories = ({ enabled, provider }: Pick<typeof instanceAiChoices.$inferSelect, 'enabled' | 'provider'>, chosenAt = new Date()) =>
  writing((tx) => put(tx, instanceAiChoices, { feature: 'categories', enabled, provider, chosen_at: chosenAt.toISOString() }, 'feature'));

export const readHouseholds = () => systemDb().select().from(systemHouseholds).orderBy(asc(systemHouseholds.id));

export const readInvitations = () => systemDb().select().from(systemInvitations).orderBy(asc(systemInvitations.expiresAt));

/** What each household cost in the month that it is on its own clock. */
export const readMonths = () => systemDb().select().from(systemHouseholdCosts).orderBy(desc(systemHouseholdCosts.month));

export const readHouseholdJobs = () => systemDb().select().from(systemHouseholdJobs);

export const readSharedRuns = () => systemDb().select().from(systemJobs);

export const readSharedRequests = () => systemDb().select().from(systemRequests);

/** False where there is no such household, or it is the first, which has no limit. */
export async function setHouseholdLimit(household: number, monthUsd: number): Promise<boolean> {
  const { rowCount } = await systemDb().execute(
    sql`update ${systemHouseholds} set month_usd = ${monthUsd} where id = ${household} and id <> ${FIRST_HOUSEHOLD}`,
  );
  return !!rowCount;
}

/** Asks the scheduler for a job of no household. One that waits with the same argument stands for both. */
export async function requestShared(jobName: string, argument = ''): Promise<void> {
  // No target is named: that would take the right to read the requests, which can hold a title
  await systemDb().execute(sql`insert into ${jobRequests} (job_name, argument) values (${jobName}, ${argument}) on conflict do nothing`);
}

export const readOffers = async (): Promise<Map<Offer['learner'], boolean>> =>
  new Map((await systemDb().select().from(strategyOffers)).map(({ learner, offered }) => [learner, offered]));

export async function saveOffer(learner: Offer['learner'], offered: boolean, changedAt = new Date()): Promise<void> {
  await systemDb()
    .insert(strategyOffers)
    .values({ learner, offered, changedAt })
    .onConflictDoUpdate({ target: strategyOffers.learner, set: { offered, changedAt } });
}

/** Every result with its people, figures and points, the latest first. */
export async function readResults() {
  const db = systemDb();
  const results = await db.select().from(systemResults).orderBy(desc(systemResults.storedOn), desc(systemResults.id));
  const ids = results.map(({ id }) => id);
  const people = await db.select().from(systemResultPeople).where(inArray(systemResultPeople.resultId, ids)).orderBy(asc(systemResultPeople.person));
  const figures = await db
    .select()
    .from(systemResultFigures)
    .where(inArray(systemResultFigures.resultId, ids))
    .orderBy(asc(systemResultFigures.measure), asc(systemResultFigures.rowGroup), asc(systemResultFigures.titleType));
  const points = await db.select().from(systemResultPoints).where(inArray(systemResultPoints.resultId, ids)).orderBy(asc(systemResultPoints.point));
  return results.map((result) => ({
    ...result,
    points: points.filter(({ resultId }) => resultId === result.id),
    people: people
      .filter(({ resultId }) => resultId === result.id)
      .map((person) => ({ ...person, figures: figures.filter((one) => one.resultId === result.id && one.person === person.person) })),
  }));
}
