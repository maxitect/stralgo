import { eq, sql } from 'drizzle-orm';
import { FIRST_HOUSEHOLD, instanceDb, type Queries } from './index.js';
import { households, jobRunCounts, jobRuns } from './schema/index.js';

// SPEC §8.3, _Leaving_. The tables are read from the database's own catalogue, so that one that is added goes too

const LOCK_WAIT = '5s';
const TRIES = 3;

/** Every table that holds a household's rows, each before those it points to. */
export async function householdTablesInOrder(db: Queries): Promise<string[]> {
  const { rows: tables } = await db.execute<{ name: string }>(sql`
    select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'household_id' and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1`);
  const { rows: references } = await db.execute<{ child: string; parent: string }>(sql`
    select distinct c.relname as child, p.relname as parent from pg_constraint r
    join pg_class c on c.oid = r.conrelid join pg_class p on p.oid = r.confrelid
    where r.contype = 'f' and r.connamespace = 'public'::regnamespace and c.oid <> p.oid`);
  const left = new Set(tables.map(({ name }) => name));
  const order: string[] = [];
  while (left.size) {
    const free = [...left].filter((name) => !references.some(({ child, parent }) => parent === name && left.has(child)));
    if (!free.length) throw new Error(`These tables point to each other, so none can be emptied first: ${[...left].join(', ')}`);
    for (const name of free) left.delete(name);
    order.push(...free);
  }
  return order;
}

const codeOf = (error: unknown) => (error as { cause?: { code?: string } }).cause?.code;

/**
 * Removes the household with all that is its own, in one transaction. What is shared stays: titles, their vectors and
 * categories. Its row is taken first: whatever is being written for it is waited for, and whatever comes after finds no
 * household to belong to. `busy` where that wait is too long, and then nothing was changed.
 */
export async function removeHousehold(household: number): Promise<'removed' | 'none' | 'busy'> {
  // The database refuses it too
  if (household === FIRST_HOUSEHOLD) throw new Error('The first household cannot be removed');
  const own = eq(households.id, household);
  for (let tries = 1; ; tries += 1) {
    try {
      return await instanceDb().transaction(async (tx) => {
        await tx.execute(sql`select set_config('lock_timeout', ${LOCK_WAIT}, true)`);
        if (!(await tx.select({ id: households.id }).from(households).where(own).for('update')).length) return 'none';
        // What the guards of the append-only tables look for
        await tx.update(households).set({ leavingIn: sql`pg_current_xact_id()` }).where(own);
        // They have no household of their own, and follow the run. Its row is held, or a run that ends now could add to them
        const runs = eq(jobRuns.householdId, household);
        await tx.select({ id: jobRuns.id }).from(jobRuns).where(runs).for('update');
        await tx.delete(jobRunCounts).where(sql`${jobRunCounts.jobRunId} in (select ${jobRuns.id} from ${jobRuns} where ${runs})`);
        for (const name of await householdTablesInOrder(tx)) await tx.execute(sql`delete from ${sql.identifier(name)} where household_id = ${household}`);
        await tx.delete(households).where(own);
        return 'removed';
      });
    } catch (error) {
      const code = codeOf(error);
      if (code === '55P03') return 'busy';
      // A deadlock with something that was writing: this one was given up, and nothing is changed
      if (code !== '40P01') throw error;
      if (tries === TRIES) return 'busy';
    }
  }
}
