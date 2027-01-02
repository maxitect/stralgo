import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { type Context, Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import type { AuthFor } from '../auth/auth.js';
import type { configSchema } from '../config.js';
import { dayIn } from '../day.js';
import { hasSystemAdmin, runsInstance } from '../db/accounts.js';
import { providerNames } from '../db/ai-settings.js';
import { runProgress, unfinishedRuns } from '../db/categories.js';
import { requestJob } from '../db/job-requests.js';
import { lastSuccess } from '../db/job-run.js';
import { playerEventDays } from '../db/player-events.js';
import { tmdbAge } from '../db/tmdb-data.js';
import { params } from '../engine/params.js';
import { envSchema } from '../env.js';
import { latestDump } from '../jobs/backup.js';
import type { errorSchema } from './schema/accounts.js';
import { downloadSchema, runJobSchema, type statusAlertSchema, type statusSchema } from './schema/status.js';
import { passwordCheck } from './password.js';
import { dateFormat, lastSyncProblem, requestOf, statusJobs } from './status-jobs.js';
import type { HouseholdDb } from '../db/index.js';

type Status = z.infer<typeof statusSchema>;

const RUN_KINDS = {
  all: 'The run over the catalogue',
  new: 'A run for new titles',
  listed: 'A run for a list of titles',
  import: 'An import',
};

const PLAYER_EVENT_DAYS = 14;

export const backupDir = () => envSchema.pick({ BACKUP_DIR: true }).parse(process.env).BACKUP_DIR;

export const size = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export async function categoryRuns(date: Intl.DateTimeFormat): Promise<Status['categoryRuns']> {
  return Promise.all(
    (await unfinishedRuns()).map(async ({ id, kind, provider, startedAt }) => {
      const { judged, waiting } = await runProgress(id);
      return {
        id,
        about:
          `${RUN_KINDS[kind]}, started ${date.format(startedAt)}: ${judged} titles sorted` +
          (waiting ? `, ${waiting} with ${providerNames[provider]}.` : '.'),
      };
    }),
  );
}

async function playerEvents(db: HouseholdDb, { language, timezone }: z.infer<typeof configSchema>): Promise<Status['playerEvents']> {
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' });
  const days = await playerEventDays(db, dayIn(timezone, new Date()), PLAYER_EVENT_DAYS);
  return days.map((counted) => ({ ...counted, day: date.format(new Date(counted.day)) }));
}

/** The newest dump as a file, or nothing where there is none. Only for who has given their password again. */
export async function sendDump(c: Context): Promise<Response | undefined> {
  const dump = await latestDump(backupDir());
  if (!dump) return undefined;
  // Opened before the reply starts. A new dump of the same day replaces the file, and what is open stays whole
  const file = await open(dump.path);
  const { size: length } = await file.stat();
  return c.body(Readable.toWeb(file.createReadStream()) as ReadableStream, 200, {
    'Content-Type': 'application/gzip',
    'Content-Length': String(length),
    'Content-Disposition': `attachment; filename="${dump.name}"`,
    'Cache-Control': 'no-store',
  });
}

/** The data of the status page (SPEC §8.3), under `/api/status`. */
export function statusApi(authFor: AuthFor) {
  const refuse = (c: Context, error: string, status: ContentfulStatusCode = 409) =>
    c.json({ error } satisfies z.infer<typeof errorSchema>, status);

  const confirmPassword = passwordCheck(authFor);

  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const date = dateFormat(c.var.config);
      const read = await lastSuccess(c.var.db, 'sync');
      const ofInstance = await runsInstance(c.var.db);
      const tmdb = ofInstance && (await tmdbAge());
      const dump = ofInstance ? await latestDump(backupDir()) : undefined;
      // None here although one was made: the scheduler writes them to a directory this process does not mount
      const elsewhere = dump === null && (await lastSuccess(c.var.db, 'backup')) !== undefined;
      return c.json({
        jobs: await statusJobs(c.var.db, c.var.config),
        stremio: { read: read ? date.format(read) : null, problem: await lastSyncProblem(c.var.db) },
        backups: ofInstance
          ? {
              visible: dump !== undefined && !elsewhere,
              last: dump ? { when: date.format(dump.mtime), size: size(dump.size) } : null,
            }
          : null,
        tmdb: tmdb ? { ...tmdb, oldest: date.format(tmdb.oldest), limit: params.tmdb_max_age_days } : null,
        playerEvents: await playerEvents(c.var.db, c.var.config),
        categoryRuns: ofInstance ? await categoryRuns(date) : [],
        forServer: await hasSystemAdmin(),
      } satisfies Status);
    })
    .get('/alert', async (c) =>
      c.json({
        failed: (await statusJobs(c.var.db, c.var.config)).filter((job) => job.failed).map((job) => job.name),
        stremio: await lastSyncProblem(c.var.db),
        tmdbLate: (await runsInstance(c.var.db)) && ((await tmdbAge())?.late ?? false),
      } satisfies z.infer<typeof statusAlertSchema>),
    )
    .post('/run', async (c) => {
      const parsed = runJobSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const job = (await statusJobs(c.var.db, c.var.config)).find(({ id }) => id === parsed.data.job);
      if (!job?.run) return refuse(c, 'That job cannot be run from here.', 404);
      // _Back up now_ needs no failure
      if (!job.failed && job.id !== 'backup') return refuse(c, 'That job has not failed.');
      if (job.run.blocked) return refuse(c, job.run.blocked);
      if (job.run.cost && !parsed.data.paid) return refuse(c, 'This run costs money. Agree to it first.');
      // One that waits already stands for both
      await requestJob(c.var.db, ...requestOf(job.id)!);
      return c.body(null, 204);
    })
    .post('/download', async (c) => {
      const parsed = downloadSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      // It holds every household
      if (!(await runsInstance(c.var.db))) return refuse(c, 'There is no backup to download.', 404);
      const refused = await confirmPassword(c, parsed.data.password);
      if (refused) return refused;
      return (await sendDump(c)) ?? refuse(c, 'There is no backup to download.', 404);
    });
}
