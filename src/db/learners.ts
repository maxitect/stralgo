import { and, asc, desc, eq, gt, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { getDb, householdDb, type HouseholdDb } from './index.js';
import {
  externalWatches,
  learnerReadAnswers,
  learnerService,
  learnerTestFigures,
  learnerTestParts,
  learnerTestPoints,
  learnerTests,
  librarySnapshots,
  titleOpinions,
} from './schema/index.js';

export type LearnerService = typeof learnerService.$inferSelect;
export type LearnerTest = typeof learnerTests.$inferSelect;
export type Learner = LearnerTest['learner'];
type Figure = typeof learnerTestFigures.$inferInsert;
type Part = Pick<typeof learnerTestParts.$inferSelect, 'section' | 'viewerId'>;

const UNFINISHED = ['waiting', 'running', 'paused'] as const;

/** A new test that waits, or nothing while another is unfinished: there is one at a time. */
export async function addTest(db: HouseholdDb, learner: Learner, kind: LearnerTest['kind']): Promise<LearnerTest | undefined> {
  const [made] = await db.insert(learnerTests).values({ learner, kind }).onConflictDoNothing().returning();
  return made;
}

export async function findTest(db: HouseholdDb, id: number): Promise<LearnerTest | undefined> {
  const [found] = await db.select().from(learnerTests).where(eq(learnerTests.id, id));
  return found;
}

export async function unfinishedTest(db: HouseholdDb): Promise<LearnerTest | undefined> {
  const [found] = await db.select().from(learnerTests).where(inArray(learnerTests.state, [...UNFINISHED]));
  return found;
}

/** Every test, the latest first. */
export const readTests = (db: HouseholdDb) => db.select().from(learnerTests).orderBy(desc(learnerTests.id));

// A test that was ended meanwhile stays as it is
const unfinished = (id: number) => and(eq(learnerTests.id, id), isNull(learnerTests.finishedAt));

export const updateTest = (db: HouseholdDb, id: number, values: Partial<typeof learnerTests.$inferInsert>) =>
  db.update(learnerTests).set(values).where(unfinished(id));

export const addSeconds = (db: HouseholdDb, id: number, seconds: number) =>
  db
    .update(learnerTests)
    .set({ seconds: sql`${learnerTests.seconds} + ${seconds}` })
    .where(unfinished(id));

/** Counts a call the service answered for the test, and returns what it has made. */
export async function addReply(db: HouseholdDb, id: number, seconds: number): Promise<number> {
  const [test] = await db
    .update(learnerTests)
    .set({
      fetched: sql`${learnerTests.fetched} + 1`,
      fetchSeconds: sql`${learnerTests.fetchSeconds} + ${seconds}`,
      progressedAt: sql`now()`,
    })
    .where(unfinished(id))
    .returning({ fetched: learnerTests.fetched });
  return test?.fetched ?? 0;
}

export async function readService(learner: Learner): Promise<LearnerService | undefined> {
  const [found] = await getDb().select().from(learnerService).where(eq(learnerService.learner, learner));
  return found;
}

/** Notes whether the service answered, and what a check of the machine found where one is given. */
export async function noteService(
  learner: Learner,
  values: Partial<typeof learnerService.$inferInsert> & { answering: boolean },
): Promise<void> {
  const set = { ...values, seenAt: sql`now()` };
  await getDb()
    .insert(learnerService)
    .values({ ...values, learner })
    .onConflictDoUpdate({ target: learnerService.learner, set });
}

/** The instance runs no service for the learner. Returns the row it had, if any. */
export const removeService = (learner: Learner) =>
  getDb().delete(learnerService).where(eq(learnerService.learner, learner)).returning({ learner: learnerService.learner });

/**
 * Stops the unfinished test of the learner: at once when no run has it, and otherwise at its next clean point. A test
 * that is stopped keeps no figure. Returns the test, or nothing where there is none.
 */
export async function stopTest(db: HouseholdDb, learner: Learner): Promise<LearnerTest | undefined> {
  return db.transaction(async (tx) => {
    const [test] = await tx
      .select()
      .from(learnerTests)
      .where(and(eq(learnerTests.learner, learner), inArray(learnerTests.state, [...UNFINISHED])))
      .for('update');
    if (!test) return;
    if (test.state === 'running') {
      await tx.update(learnerTests).set({ stopRequested: true }).where(eq(learnerTests.id, test.id));
      return test;
    }
    await endIn(tx, test.id, 'stopped');
    return test;
  });
}

async function endIn(tx: HouseholdDb, id: number, state: 'stopped' | 'failed', error?: string) {
  await tx.delete(learnerTestFigures).where(eq(learnerTestFigures.testId, id));
  await tx.delete(learnerTestParts).where(eq(learnerTestParts.testId, id));
  await tx.update(learnerTests).set({ state, finishedAt: sql`now()`, error }).where(unfinished(id));
}

/** Ends a test that was stopped or that failed: its figures go, and nothing is added to the record. */
export const endTest = (db: HouseholdDb, id: number, state: 'stopped' | 'failed', error?: string) =>
  db.transaction((tx) => endIn(tx, id, state, error));

const rowsInOneStatement = 1000;

/**
 * Finishes a test with its points, and with what it read, where it adds that to the record. Writes nothing and returns
 * false where it was asked to stop before.
 */
export async function finishTest(
  db: HouseholdDb,
  id: number,
  points: Pick<typeof learnerTestPoints.$inferInsert, 'point' | 'passed'>[],
  read: Pick<typeof learnerReadAnswers.$inferInsert, 'viewerId' | 'titleId'>[] = [],
  figures: Omit<Figure, 'testId'>[] = [],
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [test] = await tx.select().from(learnerTests).where(eq(learnerTests.id, id)).for('update');
    if (test!.stopRequested) return false;
    if (figures.length) await tx.insert(learnerTestFigures).values(figures.map((one) => ({ ...one, testId: id })));
    await tx.insert(learnerTestPoints).values(points.map((one) => ({ ...one, testId: id })));
    for (let from = 0; from < read.length; from += rowsInOneStatement) {
      await tx
        .insert(learnerReadAnswers)
        .values(read.slice(from, from + rowsInOneStatement).map((one) => ({ ...one, testId: id })))
        .onConflictDoNothing();
    }
    await tx.update(learnerTests).set({ state: 'done', finishedAt: sql`now()` }).where(eq(learnerTests.id, id));
    return true;
  });
}

export const readParts = (db: HouseholdDb, testId: number) =>
  db.select().from(learnerTestParts).where(eq(learnerTestParts.testId, testId));

/** A part with its figures, together, so that a part is either worked out or not. */
export async function savePart(db: HouseholdDb, testId: number, { section, viewerId }: Part, figures: Omit<Figure, 'testId'>[]) {
  await db.transaction(async (tx) => {
    await tx.insert(learnerTestParts).values({ testId, section, viewerId });
    await tx.update(learnerTests).set({ progressedAt: sql`now()` }).where(unfinished(testId));
    if (figures.length) await tx.insert(learnerTestFigures).values(figures.map((one) => ({ ...one, testId })));
  });
}

export const readFigures = (db: HouseholdDb, testIds: number[]) =>
  db
    .select()
    .from(learnerTestFigures)
    .where(inArray(learnerTestFigures.testId, testIds))
    .orderBy(
      asc(learnerTestFigures.testId),
      asc(learnerTestFigures.viewerId),
      asc(learnerTestFigures.measure),
      asc(learnerTestFigures.rowGroup),
      asc(learnerTestFigures.titleType),
    );

export const readPoints = (db: HouseholdDb, testIds: number[]) =>
  db
    .select()
    .from(learnerTestPoints)
    .where(inArray(learnerTestPoints.testId, testIds))
    .orderBy(asc(learnerTestPoints.testId), asc(learnerTestPoints.point));

const answerColumns = {
  titleId: titleOpinions.titleId,
  viewerId: titleOpinions.viewerId,
  opinion: titleOpinions.opinion,
};

/** The answers that no test has read, of the viewers given. */
export const unreadAnswers = (db: HouseholdDb, viewerIds: number[]) =>
  db
    .select(answerColumns)
    .from(titleOpinions)
    .leftJoin(
      learnerReadAnswers,
      and(eq(learnerReadAnswers.viewerId, titleOpinions.viewerId), eq(learnerReadAnswers.titleId, titleOpinions.titleId)),
    )
    .where(and(inArray(titleOpinions.viewerId, viewerIds), sql`${learnerReadAnswers.titleId} is null`, ne(titleOpinions.opinion, 'skip')))
    .orderBy(asc(titleOpinions.viewerId), asc(titleOpinions.titleId));

export const readRecord = (db: HouseholdDb) =>
  db
    .select({ viewerId: learnerReadAnswers.viewerId, titleId: learnerReadAnswers.titleId })
    .from(learnerReadAnswers);

export const hasRecord = async (db: HouseholdDb): Promise<boolean> => (await db.$count(learnerReadAnswers)) > 0;

/** The answers stored whose `created_at` is up to the time: those a record is started with. */
export const answersUpTo = (db: HouseholdDb, until: Date) =>
  db
    .select({ titleId: titleOpinions.titleId, viewerId: titleOpinions.viewerId })
    .from(titleOpinions)
    .where(lte(titleOpinions.createdAt, until));

/** Puts the answers up to the time into an empty record. Refused once it is started. */
export async function startRecord(db: HouseholdDb, until: Date): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.learner_record.${db.household}`}))`);
    if ((await tx.$count(learnerReadAnswers)) > 0) throw new Error('learner-test: the record is already started');
    const found = await tx.execute(sql`
      insert into ${learnerReadAnswers} (viewer_id, title_id)
      select ${titleOpinions.viewerId}, ${titleOpinions.titleId} from ${titleOpinions}
      where ${titleOpinions.createdAt} <= ${until.toISOString()}::timestamptz`);
    return found.rowCount ?? 0;
  });
}

/** Whether a test run now could differ from one started at `since`: a new answer or watch, or a record that grew. */
export async function changedSince(db: HouseholdDb, test: Pick<LearnerTest, 'id' | 'startedAt'>): Promise<boolean> {
  const since = test.startedAt!;
  const counts = await Promise.all([
    db.$count(titleOpinions, gt(titleOpinions.updatedAt, since)),
    db.$count(librarySnapshots, gt(librarySnapshots.capturedAt, since)),
    db.$count(externalWatches, gt(externalWatches.createdAt, since)),
    db.$count(learnerReadAnswers, gt(learnerReadAnswers.testId, test.id)),
  ]);
  return counts.some((count) => count > 0);
}

/** Held while a run works, on a connection of its own, so that a second run of a test does not start beside it. */
export async function withTestLock<T>(db: HouseholdDb, run: () => Promise<T>): Promise<T | 'locked'> {
  const client = await householdDb(db.household).$client.connect();
  try {
    const { rows } = await client.query<{ free: boolean }>(`select pg_try_advisory_lock(hashtext('stralgo.learner_test')) as free`);
    if (!rows[0]!.free) return 'locked';
    try {
      return await run();
    } finally {
      await client.query(`select pg_advisory_unlock(hashtext('stralgo.learner_test'))`);
    }
  } finally {
    client.release();
  }
}
