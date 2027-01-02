import { and, eq, gte, sql, sum } from 'drizzle-orm';
import { params } from '../engine/params.js';
import { getDb, type HouseholdDb } from './index.js';
import { lastSuccess } from './job-run.js';
import { aiChoices, aiHostReports, curatorTraceCalls, curatorTraces, dossierRefreshes } from './schema/index.js';

type Choice = typeof aiChoices.$inferSelect;
export type AiFeature = Choice['feature'];
/** Where `config.json` keeps each feature. */
export const settingOf = { curator: 'curator', dossier_refresh: 'dossierRefresh', categories: 'categories' } as const;

/** Who has the titles of a run, in a sentence. */
export const providerNames: Record<Choice['provider'], string> = { api: 'the API', host: 'Claude Code', jev: 'Jev' };

export const readChoices = async (db: HouseholdDb): Promise<Map<AiFeature, Choice>> =>
  new Map((await db.select().from(aiChoices)).map((choice) => [choice.feature, choice]));

export async function saveChoice(db: HouseholdDb, choice: Pick<Choice, 'feature' | 'enabled' | 'provider'>, chosenAt = new Date()): Promise<void> {
  await db
    .insert(aiChoices)
    .values({ ...choice, chosenAt })
    .onConflictDoUpdate({ target: [aiChoices.householdId, aiChoices.feature], set: { enabled: choice.enabled, provider: choice.provider, chosenAt } });
}

/** Notes that the server's script has asked whether the feature has work for it. */
export async function reportHost(feature: AiFeature, reportedAt = new Date()): Promise<void> {
  await getDb().insert(aiHostReports).values({ feature, reportedAt }).onConflictDoUpdate({ target: aiHostReports.feature, set: { reportedAt } });
}

/** The features the server's script has asked about lately, so that it can be counted on to run them. */
export async function hostReports(now = new Date()): Promise<Set<AiFeature>> {
  const since = new Date(now.getTime() - params.host_report_days * 24 * 60 * 60_000);
  const found = await getDb().select().from(aiHostReports).where(gte(aiHostReports.reportedAt, since));
  return new Set(found.map(({ feature }) => feature));
}

/** Whether the curator's picks were taken in from the time on. */
export const picksTakenSince = async (db: HouseholdDb, since: Date): Promise<boolean> => ((await lastSuccess(db, 'curator-ingest'))?.getTime() ?? 0) >= since.getTime();

/** Whether the curator ran from the time on, whoever ran it: its picks were taken in, or an agent was called, known once it ended. */
export const curatorRanSince = async (db: HouseholdDb, since: Date): Promise<boolean> =>
  (await picksTakenSince(db, since)) || (await db.$count(curatorTraceCalls, gte(curatorTraceCalls.startedAt, since))) > 0;

/** The start of the month of `now` in the time zone. */
export const monthOf = (timezone: string, now: Date) =>
  sql`date_trunc('month', ${now.toISOString()}::timestamptz at time zone ${timezone}) at time zone ${timezone}`;

/** What the curator's calls to the Claude API cost this month, and how many ended without saying. */
export async function curatorSpent(db: HouseholdDb, timezone: string, now: Date): Promise<{ usd: number; unknown: number }> {
  const calls = await db
    .select({ costUsd: curatorTraceCalls.costUsd })
    .from(curatorTraceCalls)
    .innerJoin(curatorTraces, eq(curatorTraces.id, curatorTraceCalls.traceId))
    .where(and(eq(curatorTraces.runtime, 'api'), gte(curatorTraceCalls.startedAt, monthOf(timezone, now))));
  return {
    usd: calls.reduce((total, { costUsd }) => total + (costUsd ?? 0), 0),
    unknown: calls.filter(({ costUsd }) => costUsd === null).length,
  };
}

/** The tokens the dossier refresh was billed for this month. */
export async function refreshTokens(db: HouseholdDb, timezone: string, now: Date): Promise<{ input: number; output: number }> {
  const [used] = await db
    .select({ input: sum(dossierRefreshes.inputTokens), output: sum(dossierRefreshes.outputTokens) })
    .from(dossierRefreshes)
    .where(and(eq(dossierRefreshes.provider, 'api'), gte(dossierRefreshes.startedAt, monthOf(timezone, now))));
  return { input: Number(used?.input ?? 0), output: Number(used?.output ?? 0) };
}
