import { and, asc, eq, gt, inArray, isNull, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import { type HouseholdDb, householdWriteDb, instanceDb } from './index.js';
import { householdOf } from './job-run.js';
import { jobRequests } from './schema/index.js';

type Request = typeof jobRequests.$inferSelect;

/**
 * Which requested rebuilds may not start now: all, only those that answers asked for, or none (SPEC §10.4). `all` holds
 * the vectors of added titles too.
 */
export type RebuildHold = 'all' | 'answers' | 'none';

/**
 * The jobs a person waits for on a page. They take seconds and call only TMDB, so they run beside the queue of the
 * chains: none waits for a chain, and no chain waits for one (SPEC §10.4).
 */
export const PAGE_JOBS = ['lookup', 'add', 'bring', 'outside'];
/** The first and the second look at the library after a player told of a finished title (SPEC §4.4). */
export const SYNC_FINISHED = 'sync-finished';
export const SYNC_AGAIN = 'sync-finished-again';
/** A refresh of one dossier that waits for the server's script: the scheduler leaves it alone (SPEC §8.3). */
export const HOST_REFRESH = 'dossier-refresh:ask';
// What no chain may wait for. All but the rebuild call services that can be slow to answer
export const LEARNER_TEST = 'learner-test';
export const LEARNER_CHECK = 'learner-check';
/** What a comparison of versions found, once another is asked about (SPEC §9.8). */
export const COMPARISON_ENDED = 'comparison-ended';
/** Tests a learner in every household that shares its results, or ends the asking about one (SPEC §9.8). */
export const LEARNER_FOR_ALL = 'learner-for-all';
const HELD_BEFORE_CHAINS = ['rebuild', 'embed-added', 'categories-next', 'experiments', LEARNER_TEST, LEARNER_CHECK, COMPARISON_ENDED, SYNC_FINISHED, SYNC_AGAIN];

/** `queue`: what runs in turn with the chains. `page`: the rest. */
export type Lane = 'queue' | 'page';

/**
 * Asks the scheduler to run a job. One that already waits with the same argument stands for both. With `notBefore`
 * it waits until then, and asking again moves the time and its turn; one asked for without it is never put off.
 */
export async function requestJob(
  db: HouseholdDb,
  jobName: Request['jobName'],
  argument: Request['argument'] = '',
  notBefore: Request['notBefore'] = null,
): Promise<void> {
  await db
    .insert(jobRequests)
    .values({ jobName, argument, notBefore, householdId: householdOf(db, `${jobName} ${argument}`.trim()) })
    .onConflictDoUpdate({
      target: [jobRequests.householdId, jobRequests.jobName, jobRequests.argument],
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
export async function rebuildAfterAnswers(db: HouseholdDb, now = new Date()): Promise<void> {
  const notBefore = new Date(now.getTime() + params.answers_rebuild_wait_minutes * 60_000);
  await requestJob(db, 'rebuild', '', notBefore).catch((error: unknown) =>
    console.error(`Cannot ask for a rebuild: ${errorMessage(error)}`),
  );
  // Stremio is told sooner: after long enough for _Undo_, and once for many answers in a row (SPEC §4.4)
  const soon = new Date(now.getTime() + params.stremio_answer_wait_seconds * 1000);
  await requestJob(db, 'mark-watched', '', soon).catch((error: unknown) =>
    console.error(`Cannot ask for Stremio to be told: ${errorMessage(error)}`),
  );
}

/**
 * Asks for one look at the library once a finished title's events stop (SPEC §4.4). Written through the pool of the
 * request path's writes: a player's event may not take a connection from the rows. That pool has one connection, so
 * no two events count the waiting titles at once, and a flood of made-up ones stops at the limit.
 */
export const syncAfterFinish = (db: HouseholdDb, titleId: string, now: Date): Promise<void> =>
  householdWriteDb(db.household).transaction(async (tx) => {
    const others = await tx.$count(
      jobRequests,
      and(eq(jobRequests.jobName, SYNC_FINISHED), isNull(jobRequests.startedAt), ne(jobRequests.argument, titleId)),
    );
    if (others >= params.finished_titles_waiting) return;
    const notBefore = new Date(now.getTime() + params.finished_sync_wait_minutes * 60_000);
    await requestJob(tx, SYNC_FINISHED, titleId, notBefore);
  });

/**
 * Every title that waits for the look, and when it was asked for: one reading of the library serves them all. The
 * requests are deleted, so that no record is kept of when a title was finished (SPEC §10.5).
 */
export const takeFinished = (db: HouseholdDb, jobName: typeof SYNC_FINISHED | typeof SYNC_AGAIN) =>
  db
    .delete(jobRequests)
    .where(eq(jobRequests.jobName, jobName))
    .returning({ titleId: jobRequests.argument, toldAt: jobRequests.requestedAt });

/**
 * A loved person's films and series are brought in soon, not only at the weekly run (SPEC §4.2). That run takes those
 * past the limit of a day, and one asked for lately is not asked for again.
 */
export async function bringAfterLove(db: HouseholdDb, personId: number): Promise<void> {
  const argument = String(personId);
  try {
    const lately = await db
      .select({
        argument: jobRequests.argument,
        today: sql<boolean>`${jobRequests.requestedAt} > now() - interval '1 day'`,
      })
      .from(jobRequests)
      .where(
        and(
          eq(jobRequests.jobName, 'bring'),
          gt(jobRequests.requestedAt, sql`now() - ${params.bring_again_days} * interval '1 day'`),
        ),
      );
    const asked = lately.some((request) => request.argument === argument);
    if (asked || lately.filter(({ today }) => today).length >= params.brings_per_day) return;
    await requestJob(db, 'bring', argument);
  } catch (error) {
    console.error(`Cannot ask for a person's titles: ${errorMessage(error)}`);
  }
}

/** The requests of a job that no run has taken yet. */
export const waitingRequests = (db: HouseholdDb, jobName: Request['jobName']) =>
  db
    .select()
    .from(jobRequests)
    .where(and(eq(jobRequests.jobName, jobName), isNull(jobRequests.startedAt)));

/** Takes every waiting request of a job at once, for a run that is not the scheduler's. */
export const takeRequests = (db: HouseholdDb, jobName: Request['jobName']) =>
  db
    .update(jobRequests)
    .set({ startedAt: sql`now()`, finishedAt: sql`now()` })
    .where(and(eq(jobRequests.jobName, jobName), isNull(jobRequests.startedAt)))
    .returning();

/** The waiting requests that may start at the time. */
const due = (now: Date, hold: RebuildHold, lane?: Lane) =>
  and(
    isNull(jobRequests.startedAt),
    lane && (lane === 'page' ? inArray(jobRequests.jobName, PAGE_JOBS) : notInArray(jobRequests.jobName, [...PAGE_JOBS, HOST_REFRESH])),
    or(isNull(jobRequests.notBefore), lte(jobRequests.notBefore, now)),
    hold === 'all' ? notInArray(jobRequests.jobName, HELD_BEFORE_CHAINS) : undefined,
    hold === 'answers' ? or(ne(jobRequests.jobName, 'rebuild'), isNull(jobRequests.notBefore)) : undefined,
  );

/** Every job asked for that starts as soon as its turn comes: not a rebuild that waits for the answers to stop. */
export const askedRequests = (db: HouseholdDb) => db.select().from(jobRequests).where(due(new Date(), 'none'));

export async function hasWaitingRequest(now = new Date(), hold: RebuildHold = 'none', lane?: Lane): Promise<boolean> {
  const found = await instanceDb().select({ id: jobRequests.id }).from(jobRequests).where(due(now, hold, lane)).limit(1);
  return found.length > 0;
}

/**
 * Takes the oldest request that is due, of any household or of none, a loved person's titles after what someone is
 * looking at the page for. It is never handed out twice, so a run that dies is not repeated.
 */
export async function claimRequest(
  now = new Date(),
  hold: RebuildHold = 'none',
  lane?: Lane,
): Promise<Request | undefined> {
  const db = instanceDb();
  const [claimed] = await db
    .update(jobRequests)
    .set({ startedAt: sql`now()` })
    .where(
      eq(
        jobRequests.id,
        db
          .select({ id: jobRequests.id })
          .from(jobRequests)
          .where(due(now, hold, lane))
          .orderBy(asc(eq(jobRequests.jobName, 'bring')), asc(jobRequests.requestedAt), asc(jobRequests.id))
          .limit(1)
          .for('update', { skipLocked: true }),
      ),
    )
    .returning();
  return claimed;
}

export async function finishRequest(id: Request['id']): Promise<void> {
  await instanceDb().update(jobRequests).set({ finishedAt: sql`now()` }).where(eq(jobRequests.id, id));
}
