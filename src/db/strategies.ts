import { and, eq, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { params } from '../engine/params.js';
import { hasSystemAdmin } from './accounts.js';
import { getDb, type HouseholdDb } from './index.js';
import {
  households,
  learnerReadAnswers,
  learnerTests,
  strategyOffers,
  strategyResultFigures,
  strategyResultPeople,
  strategyResultPoints,
  strategyResults,
  titleOpinions,
} from './schema/index.js';

// SPEC §9.8: what a household's tests found, kept for the system admin as numbers alone

type Result = Pick<typeof strategyResults.$inferInsert, 'strategy' | 'source' | 'version'>;
export type StrategyFigure = Omit<typeof strategyResultFigures.$inferInsert, 'resultId' | 'person' | 'householdId'>;
/** What was found for one viewer. Only `answers` and the figures are stored, and neither says whose they are. */
export type Finding = { viewerId: number; answers: number; watches: number | null; figures: StrategyFigure[] };

/** The household's own word, whether or not there is anybody to share with. */
export async function saysYes(db: HouseholdDb): Promise<boolean> {
  const [own] = await db.select({ shares: households.sharesResults }).from(households);
  return !!own?.shares;
}

/** Whether what its tests find is stored at all: for a system admin, and where the household says yes. */
export const sharesResults = async (db: HouseholdDb) => (await hasSystemAdmin()) && (await saysYes(db));

/** A no deletes what was stored. */
export const setSharing = (db: HouseholdDb, on: boolean): Promise<void> =>
  db.transaction(async (tx) => {
    await tx.update(households).set({ sharesResults: on });
    if (!on) await tx.delete(strategyResults);
  });

/** The sources that are one strategy: a learner's test and its confirmation, and the comparisons and the backtest each on their own. */
const alike = (source: Result['source']): Result['source'][] => (source === 'test' || source === 'confirmation' ? ['test', 'confirmation'] : [source]);

const tens = (count: number) => Math.floor(count / 10) * 10;

/**
 * Stores a result, its people in the order given. Nothing where the household says no, or has one of the strategy from
 * the last `strategy_gap_days`: two taken a day apart would tell what one answer changed. `today` is the day on the
 * household's clock.
 */
export const addResult = (
  db: HouseholdDb,
  result: Result,
  { people, tooFew, points }: { people: Finding[]; tooFew: number; points: Pick<typeof strategyResultPoints.$inferInsert, 'point' | 'passed'>[] },
  today: string,
): Promise<boolean> =>
  db.transaction(async (tx) => {
    // Held to the end, so that a no said meanwhile waits and then deletes this too, and two at once take turns
    const [own] = await tx.select({ shares: households.sharesResults }).from(households).for('no key update');
    // Asked with the row held, as `removeSystemAdmin` takes it too: no result is left behind for nobody to see
    if (!own?.shares || !(await hasSystemAdmin())) return false;
    const lately = await tx.$count(
      strategyResults,
      and(
        eq(strategyResults.strategy, result.strategy),
        inArray(strategyResults.source, alike(result.source)),
        gt(strategyResults.storedOn, sql`${today}::date - ${params.strategy_gap_days}::int`),
      ),
    );
    if (lately) return false;
    const [made] = await tx.insert(strategyResults).values({ ...result, tooFew, storedOn: today }).returning({ id: strategyResults.id });
    const resultId = made!.id;
    for (const [at, { answers, watches, figures }] of people.entries()) {
      const person = at + 1;
      await tx.insert(strategyResultPeople).values({ resultId, person, answers: tens(answers), watches: watches === null ? null : tens(watches) });
      if (figures.length) await tx.insert(strategyResultFigures).values(figures.map((one) => ({ ...one, resultId, person })));
    }
    if (points.length) await tx.insert(strategyResultPoints).values(points.map((one) => ({ ...one, resultId })));
    return true;
  });

/** How many of each viewer's answers a finished test rests on: all it could read, or for a confirmation the new ones. */
export async function answersBehind(db: HouseholdDb, { id, kind }: Pick<typeof learnerTests.$inferSelect, 'id' | 'kind'>): Promise<Map<number, number>> {
  const read = kind === 'confirmation' ? eq(learnerReadAnswers.testId, id) : or(isNull(learnerReadAnswers.testId), sql`${learnerReadAnswers.testId} <= ${id}`);
  const rows = await db
    .select({ viewerId: titleOpinions.viewerId, answers: sql<number>`count(*)::int` })
    .from(titleOpinions)
    .innerJoin(learnerReadAnswers, and(eq(learnerReadAnswers.viewerId, titleOpinions.viewerId), eq(learnerReadAnswers.titleId, titleOpinions.titleId)))
    .where(and(ne(titleOpinions.opinion, 'skip'), read))
    .groupBy(titleOpinions.viewerId);
  return new Map(rows.map(({ viewerId, answers }) => [viewerId, answers]));
}

/** The learners that are not offered to any household. None while there is no system admin to say so. */
export async function hiddenLearners() {
  if (!(await hasSystemAdmin())) return new Set<(typeof strategyOffers.$inferSelect)['learner']>();
  const rows = await getDb().select({ learner: strategyOffers.learner }).from(strategyOffers).where(eq(strategyOffers.offered, false));
  return new Set(rows.map(({ learner }) => learner));
}
