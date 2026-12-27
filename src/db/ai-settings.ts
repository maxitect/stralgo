import { and, eq, gte, sql, sum } from 'drizzle-orm';
import type { z } from 'zod';
import { type configSchema, loadConfig } from '../config.js';
import { params } from '../engine/params.js';
import { getDb } from './index.js';
import { lastSuccess } from './job-run.js';
import { aiChoices, aiHostReports, curatorTraceCalls, curatorTraces, dossierRefreshes } from './schema/index.js';

type Choice = typeof aiChoices.$inferSelect;
export type AiFeature = Choice['feature'];
/** Where `config.json` keeps each feature. */
export const settingOf = { curator: 'curator', dossier_refresh: 'dossierRefresh', categories: 'categories' } as const;
type Settings = Pick<z.infer<typeof configSchema>, (typeof settingOf)[AiFeature]>;

export const readChoices = async (): Promise<Map<AiFeature, Choice>> =>
  new Map((await getDb().select().from(aiChoices)).map((choice) => [choice.feature, choice]));

const over = <Setting extends Settings[keyof Settings]>(setting: Setting, choice: Choice | undefined): Setting =>
  choice ? { ...setting, enabled: choice.enabled, runtime: choice.provider } : setting;

/** The configuration with what the admin chose in the app in the place of its own (SPEC §8.3, "AI features"). */
export async function withAiChoices<Config extends Settings>(config: Config): Promise<Config> {
  const chosen = await readChoices();
  return {
    ...config,
    curator: over(config.curator, chosen.get('curator')),
    dossierRefresh: over(config.dossierRefresh, chosen.get('dossier_refresh')),
    categories: over(config.categories, chosen.get('categories')),
  };
}

/** The configuration as it holds now, for a job. Read it when the job starts: a later change is for the next run. */
export const loadSettings = () => withAiChoices(loadConfig());

export async function saveChoice(choice: Pick<Choice, 'feature' | 'enabled' | 'provider'>, chosenAt = new Date()): Promise<void> {
  await getDb()
    .insert(aiChoices)
    .values({ ...choice, chosenAt })
    .onConflictDoUpdate({ target: aiChoices.feature, set: { enabled: choice.enabled, provider: choice.provider, chosenAt } });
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
export const picksTakenSince = async (since: Date): Promise<boolean> => ((await lastSuccess('curator-ingest'))?.getTime() ?? 0) >= since.getTime();

/** Whether the curator ran from the time on, whoever ran it: its picks were taken in, or an agent was called, known once it ended. */
export const curatorRanSince = async (since: Date): Promise<boolean> =>
  (await picksTakenSince(since)) || (await getDb().$count(curatorTraceCalls, gte(curatorTraceCalls.startedAt, since))) > 0;

const monthOf = (timezone: string, now: Date) =>
  sql`date_trunc('month', ${now.toISOString()}::timestamptz at time zone ${timezone}) at time zone ${timezone}`;

/** What the curator's calls to the Claude API cost this month, and how many ended without saying. */
export async function curatorSpent(timezone: string, now: Date): Promise<{ usd: number; unknown: number }> {
  const calls = await getDb()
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
export async function refreshTokens(timezone: string, now: Date): Promise<{ input: number; output: number }> {
  const [used] = await getDb()
    .select({ input: sum(dossierRefreshes.inputTokens), output: sum(dossierRefreshes.outputTokens) })
    .from(dossierRefreshes)
    .where(and(eq(dossierRefreshes.provider, 'api'), gte(dossierRefreshes.startedAt, monthOf(timezone, now))));
  return { input: Number(used?.input ?? 0), output: Number(used?.output ?? 0) };
}
