import { type AiFeature, curatorCalledSince, loadSettings, readChoices, reportHost, settingOf } from '../db/ai-settings.js';
import { chainRanSince, withJobRun } from '../db/job-run.js';
import { chainOf, lastDue } from '../schedule.js';

const HEADS = { curator: 'curator', dossier_refresh: 'dossier-refresh', categories: 'categories' } as const;

/** The name under which the round that the server's script took is recorded. */
export const askJob = (feature: AiFeature) => `${HEADS[feature]}:ask`;

/**
 * Whether the feature's round is there for the server's script to take: its time has passed, and nobody has had it. A
 * round that was due before the admin chose is left out, for it was another provider's, or not wanted (SPEC §8.3).
 */
export async function roundDue(
  feature: AiFeature,
  { timezone, schedule }: Pick<Awaited<ReturnType<typeof loadSettings>>, 'timezone' | 'schedule'>,
  now: Date,
): Promise<boolean> {
  const due = lastDue(chainOf(HEADS[feature], schedule), timezone, now);
  const choice = (await readChoices()).get(feature);
  if (choice && choice.chosenAt > due) return false;
  if (await chainRanSince([askJob(feature)], due, true)) return false;
  // `config.json` may have named the API when the week's picks were made, and an older script leaves only a trace
  return feature !== 'curator' || !((await chainRanSince(['curator'], due, true)) || (await curatorCalledSince(due)));
}

/**
 * What the server's script is given when it asks for a feature's work: nothing while the feature is off or another
 * provider's. `work` is told whether the round is due, and a round is given once, whatever becomes of it.
 */
export async function giveToHost<Work>(
  feature: AiFeature,
  work: (round: boolean) => Promise<Work | undefined>,
  now = new Date(),
): Promise<Work | undefined> {
  await reportHost(feature, now);
  const config = await loadSettings();
  const { enabled, runtime } = config[settingOf[feature]];
  if (!enabled || runtime !== 'host') return undefined;
  if (!(await roundDue(feature, config, now))) return work(false);
  let given: Work | undefined;
  await withJobRun(askJob(feature), async () => {
    given = await work(true);
    // What was handed out, which the status page waits for
    return { rowsRead: Array.isArray(given) ? given.length : given ? 1 : 0 };
  });
  return given;
}
