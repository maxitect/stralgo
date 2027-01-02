import { and, asc, eq, notInArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { params } from '../engine/params.js';
import type { HouseholdDb } from './index.js';
import { invites, viewers } from './schema/index.js';

/**
 * Makes `viewers` match the configuration (SPEC §4.5), but for a name saved in the app. Never deletes a row. The
 * file is the first household's, and so are the viewers it makes and deactivates.
 */
export async function ensureViewers(db: HouseholdDb, config: Pick<z.infer<typeof configSchema>, 'viewers'>): Promise<void> {
  const configured = config.viewers.map(({ slug, name }, position) => ({ slug, name, position, active: true }));
  await db.transaction(async (tx) => {
    await tx
      .insert(viewers)
      .values(configured)
      .onConflictDoUpdate({
        target: [viewers.householdId, viewers.slug],
        set: {
          name: sql`case when ${viewers.nameChosen} then ${viewers.name} else excluded.name end`,
          position: sql`excluded.position`,
          active: true,
        },
        setWhere: sql`(${viewers.name}, ${viewers.position}, ${viewers.active}) is distinct from
          (case when ${viewers.nameChosen} then ${viewers.name} else excluded.name end, excluded.position, excluded.active)`,
      });
    const slugs = configured.map((viewer) => viewer.slug);
    await tx
      .update(viewers)
      .set({ active: false })
      .where(and(eq(viewers.active, true), notInArray(viewers.slug, slugs)));
  });
}

type Viewer = typeof viewers.$inferSelect;

/** The slug of somebody added in the app: what their name leaves of plain letters, and a number where it is another's. */
export function slugOf(name: string, taken: ReadonlySet<string>): string {
  const plain = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  // "us" is that of the shared rows
  const base = !plain || plain === 'us' ? 'viewer' : plain;
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
  return slug;
}

const inTurn = <T>(db: HouseholdDb, run: (tx: HouseholdDb) => Promise<T>) =>
  db.transaction(async (tx) => {
    // The lock that the settings take, which write names too
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.settings.${db.household}`}))`);
    return run(tx);
  });

const everyViewer = (db: HouseholdDb) => db.select().from(viewers).orderBy(asc(viewers.position), asc(viewers.id));

/**
 * Adds somebody to an invited household. One who was taken away comes back, with their answers, under the same name. `there`
 * where somebody has that name now, `full` at the most a household can have.
 */
export const addViewer = (db: HouseholdDb, name: Viewer['name']): Promise<Viewer | 'there' | 'full'> =>
  inTurn(db, async (tx) => {
    const all = await everyViewer(tx);
    const same = (one: Viewer) => one.name.toLowerCase() === name.toLowerCase();
    if (all.some((one) => one.active && same(one))) return 'there';
    if (all.filter((one) => one.active).length >= params.household_viewers) return 'full';
    const before = all.find(same);
    const [added] = before
      ? await tx.update(viewers).set({ name, active: true }).where(eq(viewers.id, before.id)).returning()
      : await tx
          .insert(viewers)
          .values({ name, slug: slugOf(name, new Set(all.map(({ slug }) => slug))), position: Math.max(-1, ...all.map(({ position }) => position)) + 1 })
          .returning();
    return added!;
  });

/** Takes somebody out of an invited household. What they said stays stored and counts no more. */
export const removeViewer = (db: HouseholdDb, slug: Viewer['slug']): Promise<'removed' | 'none' | 'last'> =>
  inTurn(db, async (tx) => {
    const active = (await everyViewer(tx)).filter((one) => one.active);
    const found = active.find((one) => one.slug === slug);
    if (!found) return 'none';
    if (active.length === 1) return 'last';
    await tx.update(viewers).set({ active: false }).where(eq(viewers.id, found.id));
    // Nobody can join as them
    await tx.delete(invites).where(eq(invites.viewerId, found.id));
    return 'removed';
  });
