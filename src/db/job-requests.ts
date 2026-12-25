import { and, asc, eq, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import { getDb } from './index.js';
import { jobRequests } from './schema/index.js';

type Request = typeof jobRequests.$inferSelect;

/** Which requested rebuilds may not start now: all, only those that answers asked for, or none (SPEC §10.4). */
export type RebuildHold = 'all' | 'answers' | 'none';

/**
 * Asks the scheduler to run a job. One that already waits with the same argument stands for both. With `notBefore`
 * it waits until then, and asking again moves the time and its turn; one asked for without it is never put off.
 */
export async function requestJob(
  jobName: Request['jobName'],
  argument: Request['argument'] = '',
  notBefore: Request['notBefore'] = null,
): Promise<void> {
  await getDb()
    .insert(jobRequests)
    .values({ jobName, argument, notBefore })
    .onConflictDoUpdate({
      target: [jobRequests.jobName, jobRequests.argument],
      targetWhere: isNull(jobRequests.startedAt),
      set: {
        notBefore: sql`case when ${jobRequests.notBefore} is null then null else excluded.not_before end`,
        requestedAt: sql`case when ${jobRequests.notBefore} is null then ${jobRequests.requestedAt} else excluded.requested_at end`,
      },
    });
}

/**
 * Asks for the rows to be rebuilt once the answers stop (SPEC §10.4). The answer is stored by then, so a failure here
 * is only logged: the next daily rebuild takes it up.
 */
export async function rebuildAfterAnswers(now = new Date()): Promise<void> {
  const notBefore = new Date(now.getTime() + params.answers_rebuild_wait_minutes * 60_000);
  await requestJob('rebuild', '', notBefore).catch((error: unknown) =>
    console.error(`Cannot ask for a rebuild: ${errorMessage(error)}`),
  );
}

/** The requests of a job that no run has taken yet. */
export const waitingRequests = (jobName: Request['jobName']) =>
  getDb()
    .select()
    .from(jobRequests)
    .where(and(eq(jobRequests.jobName, jobName), isNull(jobRequests.startedAt)));

/** The waiting requests that may start at the time. */
const due = (now: Date, hold: RebuildHold) =>
  and(
    isNull(jobRequests.startedAt),
    or(isNull(jobRequests.notBefore), lte(jobRequests.notBefore, now)),
    hold === 'none'
      ? undefined
      : or(ne(jobRequests.jobName, 'rebuild'), hold === 'answers' ? isNull(jobRequests.notBefore) : undefined),
  );

export async function hasWaitingRequest(now = new Date(), hold: RebuildHold = 'none'): Promise<boolean> {
  const found = await getDb().select({ id: jobRequests.id }).from(jobRequests).where(due(now, hold)).limit(1);
  return found.length > 0;
}

/** Takes the oldest request that is due. It is never handed out twice, so a run that dies is not repeated. */
export async function claimRequest(now = new Date(), hold: RebuildHold = 'none'): Promise<Request | undefined> {
  const db = getDb();
  const [claimed] = await db
    .update(jobRequests)
    .set({ startedAt: sql`now()` })
    .where(
      eq(
        jobRequests.id,
        db
          .select({ id: jobRequests.id })
          .from(jobRequests)
          .where(due(now, hold))
          .orderBy(asc(jobRequests.requestedAt), asc(jobRequests.id))
          .limit(1)
          .for('update', { skipLocked: true }),
      ),
    )
    .returning();
  return claimed;
}

export async function finishRequest(id: Request['id']): Promise<void> {
  await getDb().update(jobRequests).set({ finishedAt: sql`now()` }).where(eq(jobRequests.id, id));
}
