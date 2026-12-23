import { serve } from '@hono/node-server';
import { createApp } from './addon/app.js';
import { loadConfig } from './config.js';
import { closeDb } from './db/index.js';
import { ensureViewers } from './db/viewers.js';
import { loadEnv } from './env.js';
import { errorMessage } from './error-message.js';
import { jobs } from './jobs/registry.js';
import { schedule } from './schedule.js';

const usage = 'Usage: serve | job <name> | schedule';

function onStop(stop: () => void): void {
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

async function main([mode, jobName]: string[]): Promise<void> {
  const env = loadEnv();
  const config = loadConfig();
  await ensureViewers(config);

  switch (mode) {
    case 'serve': {
      const app = createApp({ token: env.ADDON_TOKEN, config });
      const server = serve({ fetch: app.fetch, port: env.PORT }, ({ port }) => console.log(`Listening on port ${port}`));
      onStop(() => server.close(() => void closeDb()));
      return;
    }
    case 'job': {
      const job = jobName && Object.hasOwn(jobs, jobName) ? jobs[jobName] : undefined;
      if (!job) throw new Error(`Unknown job: ${jobName ?? '(none given)'}`);
      await job();
      await closeDb();
      return;
    }
    case 'schedule': {
      console.log(`Scheduler: timezone ${config.timezone}, ${schedule.length} entries`);
      const keepAlive = setInterval(() => {}, 60_000);
      onStop(() => {
        clearInterval(keepAlive);
        void closeDb();
      });
      return;
    }
    default:
      throw new Error(usage);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exitCode = 1;
  void closeDb();
});
