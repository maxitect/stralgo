import { serve } from '@hono/node-server';
import { createApp } from './addon/app.js';
import { newSetupCode } from './api/accounts.js';
import { loadConfig } from './config.js';
import { hasAccounts } from './db/accounts.js';
import { closeDb, FIRST_HOUSEHOLD, householdDb } from './db/index.js';
import { requestJob } from './db/job-requests.js';
import { migrateDb } from './db/migrate.js';
import { assertHouseholdsApart } from './db/role.js';
import { readCategoriesAhead } from './db/title-search.js';
import { stremioSwitches } from './db/settings.js';
import { noteMarkSwitch } from './db/stremio-marks.js';
import { assertTimeZone } from './db/time-zone.js';
import { ensureViewers } from './db/viewers.js';
import { loadAuthSecret, loadEnv, pushKeys } from './env.js';
import { errorMessage } from './error-message.js';
import { watchLearner } from './jobs/learner-machine.js';
import { resumeLearnerTest } from './jobs/learner-test.js';
import { jobs } from './jobs/registry.js';
import { startScheduler } from './schedule.js';

const usage = 'Usage: serve | job <name> [args] | schedule';

function onStop(stop: () => void): void {
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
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
  }
  // `config.json`, the environment and a job run by hand are the first household's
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
      await job(jobArgs, db);
      await closeDb();
      return;
    }
    case 'schedule': {
      // Answers given from the start that has it on are marked without a command (SPEC §4.4)
      await noteMarkSwitch(db, (await stremioSwitches(db, config)).marks.on);
      // Announces what an update switched on, and takes up what a restart cut off
      await requestJob(db, 'mark-watched', '--later');
      await resumeLearnerTest(db);
      const unwatch = await watchLearner(db);
      const { stop } = await startScheduler(db, config, jobs);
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
