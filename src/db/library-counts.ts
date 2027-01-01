import { isLook } from '../engine/engagement.js';
import { readAudiences } from './audiences.js';
import type { HouseholdDb } from './index.js';
import { libraryItems } from './schema/index.js';

/** Library titles, those labelled by hand, and those still waiting: a guess or no audience (SPEC §4.5). */
export async function libraryCounts(db: HouseholdDb) {
  const items = await db.select().from(libraryItems);
  const titleIds = items.map(({ titleId }) => titleId);
  const looks = new Set(items.filter(isLook).map(({ titleId }) => titleId));
  const audiences = await readAudiences(db, titleIds);
  const sources = titleIds.map((titleId) => audiences.get(titleId)?.source);
  const waiting = titleIds.filter((titleId) => !looks.has(titleId)).map((titleId) => audiences.get(titleId)?.source);
  return {
    library: titleIds.length,
    manual: sources.filter((source) => source === 'manual').length,
    queued: waiting.filter((source) => source === 'guess' || source === undefined).length,
  };
}
