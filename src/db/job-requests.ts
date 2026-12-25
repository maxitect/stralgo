import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { getDb } from './index.js';
import { jobRequests } from './schema/index.js';

type Request = typeof jobRequests.$inferSelect;

/** Asks the scheduler to run a job. One that already waits with the same argument stands for both. */
export async function requestJob(jobName: Request['jobName'], argument: Request['argument'] = ''): Promise<void> {
  await getDb().insert(jobRequests).values({ jobName, argument }).onConflictDoNothing();
}

/** The requests of a job that no run has taken yet. */
export const waitingRequests = (jobName: Request['jobName']) =>
  getDb()
    .select()
    .from(jobRequests)
    .where(and(eq(jobRequests.jobName, jobName), isNull(jobRequests.startedAt)));

export async function hasWaitingRequest(): Promise<boolean> {
  const found = await getDb().select({ id: jobRequests.id }).from(jobRequests).where(isNull(jobRequests.startedAt)).limit(1);
  return found.length > 0;
}

/** Takes the oldest waiting request. It is never handed out twice, so a run that dies is not repeated. */
export async function claimRequest(): Promise<Request | undefined> {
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
          .where(isNull(jobRequests.startedAt))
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
