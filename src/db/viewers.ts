import { and, eq, notInArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { configSchema } from '../config.js';
import type { HouseholdDb } from './index.js';
import { viewers } from './schema/index.js';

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
