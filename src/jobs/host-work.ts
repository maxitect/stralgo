import { sql } from 'drizzle-orm';
import { type AiFeature, curatorRanSince, picksTakenSince, readChoices, reportHost, settingOf } from '../db/ai-settings.js';
import type { HouseholdDb } from '../db/index.js';
import { chainRanSince, withJobRun } from '../db/job-run.js';
import { loadSettings } from '../db/settings.js';
import { askJob, chainOf, heldByMove, lastDue, movedAt } from '../schedule.js';

const HEADS = { curator: 'curator', dossier_refresh: 'dossier-refresh', categories: 'categories' } as const;

/**
 * Whether the feature's round is there for the server's script to take: its time has passed, and nobody has had it. A
 * round that was due before the admin chose is left out, for it was another provider's, or not wanted (SPEC §8.3). So is
 * one due before the clock was changed, or that the change doubled (SPEC §10.4).
 */
export async function roundDue(
  db: HouseholdDb,
  feature: AiFeature,
  { timezone, schedule }: Pick<Awaited<ReturnType<typeof loadSettings>>, 'timezone' | 'schedule'>,
  now: Date,
): Promise<boolean> {
  const due = lastDue(chainOf(HEADS[feature], schedule), timezone, now);
  const choice = (await readChoices(db)).get(feature);
  if (choice && choice.chosenAt > due) return false;
  const moved = await movedAt(db, HEADS[feature]);
  if ((moved && moved > due) || (await heldByMove(db, HEADS[feature], due, timezone))) return false;
  if (await chainRanSince(db, [askJob(HEADS[feature])], due, true)) return false;
  // `config.json` may have named the API when the week's picks were made, and an older script leaves only a trace
  return feature !== 'curator' || !((await chainRanSince(db, ['curator'], due, true)) || (await curatorRanSince(db, due)));
}

/**
 * What the server's script is given when it asks for a feature's work: nothing while the feature is off or another
 * provider's. `work` is told whether the round is due, and a round is given once, whatever becomes of it: scripts that
 * ask at once are answered in turn.
 */
export const giveToHost = <Work>(db: HouseholdDb, feature: AiFeature, work: (round: boolean) => Promise<Work | undefined>, now = new Date()) =>
  // The lock lasts as long as this transaction, which writes nothing itself
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.${askJob(HEADS[feature])}`}))`);
    return give(db, feature, work, now);
  });

async function give<Work>(db: HouseholdDb, feature: AiFeature, work: (round: boolean) => Promise<Work | undefined>, now: Date): Promise<Work | undefined> {
  await reportHost(feature, now);
  const config = await loadSettings(db);
  const { enabled, runtime } = config[settingOf[feature]];
  if (!enabled || runtime !== 'host') return undefined;
  if (!(await roundDue(db, feature, config, now))) return work(false);
  let given: Work | undefined;
  await withJobRun(db, askJob(HEADS[feature]), async () => {
    given = await work(true);
    // What was handed out, which the status page waits for
    return { rowsRead: Array.isArray(given) ? given.length : given ? 1 : 0 };
  });
  return given;
}

/** Refuses a second set of picks for a week whose round was given to the server's script and brought back. */
export async function assertPicksWanted(db: HouseholdDb, now = new Date()): Promise<void> {
  const { timezone, schedule } = await loadSettings(db);
  const due = lastDue(chainOf(HEADS.curator, schedule), timezone, now);
  if ((await picksTakenSince(db, due)) && (await chainRanSince(db, [askJob(HEADS.curator)], due, true))) {
    throw new Error("The week's picks are in already: is an older weekly.sh still started beside due.sh?");
  }
}

/**
 * Refuses the brief to a script from before `curator:ask`, which would start its agent whatever was chosen in the app.
 * Until something is chosen there, it gets the brief as before.
 */
export async function assertBriefWanted(db: HouseholdDb, now = new Date()): Promise<void> {
  const choice = (await readChoices(db)).get('curator');
  if (choice && !(choice.enabled && choice.provider === 'host')) {
    throw new Error('The curator is switched off or left to the Claude API. To read the brief all the same, give a day: curator-brief --date YYYY-MM-DD');
  }
  await assertPicksWanted(db, now);
  const { timezone } = await loadSettings(db);
  if (await heldByMove(db, 'curator', now, timezone)) {
    throw new Error("The curator ran not long before its time was changed: its next run is the next week's");
  }
}
