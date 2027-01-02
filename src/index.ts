import { serve } from '@hono/node-server';
import type { z } from 'zod';
import { createApp } from './addon/app.js';
import { newSetupCode } from './api/accounts.js';
import { type configSchema, loadConfig } from './config.js';
import { hasAccounts } from './db/accounts.js';
import { assertSameCountries, listHouseholds } from './db/households.js';
import { closeDb, FIRST_HOUSEHOLD, type HouseholdDb, householdDb } from './db/index.js';
import { requestJob } from './db/job-requests.js';
import { householdOf } from './db/job-run.js';
import { migrateDb } from './db/migrate.js';
import { assertHouseholdsApart } from './db/role.js';
import { readCategoriesAhead } from './db/title-search.js';
import { currentSettings, stremioSwitches } from './db/settings.js';
import { chainsSince } from './db/stremio-connection.js';
import { noteMarkSwitch } from './db/stremio-marks.js';
import { assertTimeZone } from './db/time-zone.js';
import { ensureViewers } from './db/viewers.js';
import { loadAuthSecret, loadEnv, pushKeys } from './env.js';
import { errorMessage } from './error-message.js';
import { watchLearner } from './jobs/learner-machine.js';
import { resumeLearnerTest } from './jobs/learner-test.js';
import { jobs } from './jobs/registry.js';
import { startScheduler } from './schedule.js';

const usage = 'Usage: serve | job <name> [args] [--household <id>] | schedule';

function onStop(stop: () => void): void {
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

/** Whose a job run by hand is, and its other arguments: the first household's, where `--household` names none. */
async function householdFor(jobName: string, given: string[]): Promise<{ db: HouseholdDb; args: string[] }> {
  const args = given.flatMap((arg) => (arg.startsWith('--household=') ? arg.split('=') : [arg]));
  const at = args.indexOf('--household');
  if (at < 0) return { db: householdDb(FIRST_HOUSEHOLD), args };
  const rest = args.toSpliced(at, 2);
  const id = Number(args[at + 1]);
  if (!(await listHouseholds()).some((one) => one.id === id)) throw new Error(`There is no household ${args[at + 1] ?? '(none given)'}`);
  const db = householdDb(id);
  const ofNobody = ['household', 'migrate', 'system-admin'].includes(jobName) || householdOf(db, [jobName, ...rest].join(' ')) === null;
  if (ofNobody && id !== FIRST_HOUSEHOLD) throw new Error(`${jobName} is run once for the whole instance, and takes no --household`);
  return { db, args: rest };
}

/** What a start of the scheduler owes a household. */
async function takeUp(db: HouseholdDb, config: z.infer<typeof configSchema>): Promise<void> {
  // An invited one's first run after connecting does the same
  if (!(await chainsSince(db))) return;
  // Answers given from the start that has it on are marked without a command (SPEC §4.4)
  await noteMarkSwitch(db, (await stremioSwitches(db, await currentSettings(db, config))).marks.on);
  // Announces what an update switched on, and takes up what a restart cut off
  await requestJob(db, 'mark-watched', '--later');
  await resumeLearnerTest(db);
}

async function main([mode, jobName, ...jobArgs]: string[]): Promise<void> {
  const env = loadEnv();
  const config = loadConfig();
  // Before anything else: `update.sh` runs `job migrate` while the old version serves, and must stop there
  const authSecret = mode === 'serve' || (mode === 'job' && jobName === 'migrate') ? loadAuthSecret() : undefined;
  // `serve` migrates, so that the stack needs no other first step (SPEC §10.6)
  if (mode === 'serve') await migrateDb();
  // Only the two processes that stay up: a job run by hand does not check. Not before the migration, which makes the
  // role that every connection takes on
  if (mode === 'serve' || mode === 'schedule') {
    await assertHouseholdsApart();
    await assertTimeZone(config.timezone);
    await assertSameCountries(config);
  }
  // `config.json` and the environment are the first household's
  const db = householdDb(FIRST_HOUSEHOLD);
  // Not before `job migrate`: the table may not exist yet
  if (!(mode === 'job' && jobName === 'migrate')) await ensureViewers(db, config);

  switch (mode) {
    case 'serve': {
      // A restart before the first account makes a new code, so the way stays open
      const setupCode = (await hasAccounts()) ? undefined : newSetupCode();
      // The one secret that is logged: it makes the first account and is useless from then on
      if (setupCode) console.log(`No account yet. Open /setup and create the admin with this one-time code: ${setupCode}`);
      const app = createApp({ token: env.ADDON_TOKEN, config, authSecret: authSecret!, setupCode, pushKey: pushKeys(env)?.publicKey });
      const server = serve({ fetch: app.fetch, port: env.PORT }, ({ port }) => console.log(`Listening on port ${port}`));
      // Not waited for. One that fails is read by the search that needs it
      void readCategoriesAhead(db).catch(() => console.error('The categories could not be read ahead for the search'));
      onStop(() => server.close(() => void closeDb()));
      return;
    }
    case 'job': {
      const job = jobName && Object.hasOwn(jobs, jobName) ? jobs[jobName] : undefined;
      if (!job) throw new Error(`Unknown job: ${jobName ?? '(none given)'}`);
      const own = await householdFor(jobName!, jobArgs);
      await job(own.args, own.db);
      await closeDb();
      return;
    }
    case 'schedule': {
      for (const { id } of await listHouseholds()) {
        await takeUp(householdDb(id), config).catch((error: unknown) => {
          if (id === FIRST_HOUSEHOLD) throw error;
          console.error(`schedule: household ${id} could not be taken up: ${errorMessage(error)}`);
        });
      }
      const unwatch = await watchLearner(db);
      const { stop } = await startScheduler(config, jobs);
      // A job cut off here leaves its `job_runs` row `running`, and the next start runs its chain again
      onStop(() => {
        unwatch();
        stop();
        process.exit(0);
      });
      return;
    }
    default:
      throw new Error(usage);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(errorMessage(error));
  // The scheduler's timers would keep a failed process alive, and Docker would not restart it
  void closeDb().finally(() => process.exit(1));
});
