import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { type Context, Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';
import { type AccessEnv, clientIp, isSecure } from '../auth/access.js';
import { type AuthFor, CLIENT_IP_HEADER } from '../auth/auth.js';
import type { configSchema } from '../config.js';
import { dayIn } from '../day.js';
import { runProgress, unfinishedRuns } from '../db/categories.js';
import { requestJob } from '../db/job-requests.js';
import { jobHistory, lastSuccess } from '../db/job-run.js';
import { playerEventDays } from '../db/player-events.js';
import { envSchema } from '../env.js';
import { latestDump } from '../jobs/backup.js';
import type { errorSchema } from './schema/accounts.js';
import { downloadSchema, runJobSchema, type statusAlertSchema, type statusSchema } from './schema/status.js';
import { dateFormat, requestOf, statusJobs, stremioProblem } from './status-jobs.js';

type Status = z.infer<typeof statusSchema>;

const RUN_KINDS = {
  all: 'The run over the catalogue',
  new: 'A run for new titles',
  listed: 'A run for a list of titles',
  import: 'An import',
};

const PLAYER_EVENT_DAYS = 14;

const backupDir = () => envSchema.pick({ BACKUP_DIR: true }).parse(process.env).BACKUP_DIR;

const size = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

async function lastSyncProblem() {
  const sync = (await jobHistory()).ended.find(({ jobName }) => jobName === 'sync');
  return stremioProblem(sync?.error ?? null);
}

export async function categoryRuns(date: Intl.DateTimeFormat): Promise<Status['categoryRuns']> {
  return Promise.all(
    (await unfinishedRuns()).map(async ({ id, kind, provider, startedAt }) => {
      const { judged, waiting } = await runProgress(id);
      return {
        id,
        about:
          `${RUN_KINDS[kind]}, started ${date.format(startedAt)}: ${judged} titles sorted` +
          (waiting ? `, ${waiting} with ${provider === 'host' ? 'Claude Code' : 'the API'}.` : '.'),
      };
    }),
  );
}

async function playerEvents({ language, timezone }: z.infer<typeof configSchema>): Promise<Status['playerEvents']> {
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' });
  const days = await playerEventDays(dayIn(timezone, new Date()), PLAYER_EVENT_DAYS);
  return days.map((counted) => ({ ...counted, day: date.format(new Date(counted.day)) }));
}

/** The data of the status page (SPEC §8.3), under `/api/status`. */
export function statusApi(config: z.infer<typeof configSchema>, authFor: AuthFor) {
  const refuse = (c: Context, error: string, status: ContentfulStatusCode = 409) =>
    c.json({ error } satisfies z.infer<typeof errorSchema>, status);

  /** Asks the library whether this is the signed-in person's password, through its handler, which limits the attempts. */
  const checkPassword = async (c: Context, password: string): Promise<number> => {
    const { auth, origin } = authFor(isSecure(c));
    const response = await auth.handler(
      new Request(`${origin}/api/auth/verify-password`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin,
          cookie: c.req.header('cookie') ?? '',
          [CLIENT_IP_HEADER]: clientIp(c),
        },
        body: JSON.stringify({ password }),
      }),
    );
    if (response.status >= 500) throw new Error(`The password check failed with status ${response.status}`);
    return response.status;
  };

  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const date = dateFormat(config);
      const read = await lastSuccess('sync');
      const dump = await latestDump(backupDir());
      // None here although one was made: the scheduler writes them to a directory this process does not mount
      const elsewhere = dump === null && (await lastSuccess('backup')) !== undefined;
      return c.json({
        jobs: await statusJobs(config),
        stremio: { read: read ? date.format(read) : null, problem: await lastSyncProblem() },
        backups: {
          visible: dump !== undefined && !elsewhere,
          last: dump ? { when: date.format(dump.mtime), size: size(dump.size) } : null,
        },
        playerEvents: await playerEvents(config),
        categoryRuns: await categoryRuns(date),
      } satisfies Status);
    })
    .get('/alert', async (c) =>
      c.json({
        failed: (await statusJobs(config)).filter((job) => job.failed).map((job) => job.name),
        stremio: await lastSyncProblem(),
      } satisfies z.infer<typeof statusAlertSchema>),
    )
    .post('/run', async (c) => {
      const parsed = runJobSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const job = (await statusJobs(config)).find(({ id }) => id === parsed.data.job);
      if (!job?.run) return refuse(c, 'That job cannot be run from here.', 404);
      // _Back up now_ needs no failure
      if (!job.failed && job.id !== 'backup') return refuse(c, 'That job has not failed.');
      if (job.run.blocked) return refuse(c, job.run.blocked);
      if (job.run.cost && !parsed.data.paid) return refuse(c, 'This run costs money. Agree to it first.');
      // One that waits already stands for both
      await requestJob(...requestOf(job.id)!);
      return c.body(null, 204);
    })
    .post('/download', async (c) => {
      const parsed = downloadSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const status = await checkPassword(c, parsed.data.password);
      if (status === 429) return refuse(c, 'Too many attempts. Wait a minute and try again.', 429);
      if (status !== 200) return refuse(c, 'That is not your password.', 403);
      const dump = await latestDump(backupDir());
      if (!dump) return refuse(c, 'There is no backup to download.', 404);
      // Opened before the reply starts. A new dump of the same day replaces the file, and what is open stays whole
      const file = await open(dump.path);
      const { size: length } = await file.stat();
      return c.body(Readable.toWeb(file.createReadStream()) as ReadableStream, 200, {
        'Content-Type': 'application/gzip',
        'Content-Length': String(length),
        'Content-Disposition': `attachment; filename="${dump.name}"`,
        'Cache-Control': 'no-store',
      });
    });
}
