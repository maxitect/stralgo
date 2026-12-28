import { isLook } from '../engine/engagement.js';
import { readAudiences } from './audiences.js';
import { getDb } from './index.js';
import { libraryItems } from './schema/index.js';

/** Library titles, those labelled by hand, and those still waiting: a guess or no audience (SPEC §4.5). */
export async function libraryCounts() {
  const items = await getDb().select().from(libraryItems);
  const titleIds = items.map(({ titleId }) => titleId);
  const looks = new Set(items.filter(isLook).map(({ titleId }) => titleId));
  const audiences = await readAudiences(titleIds);
  const sources = titleIds.map((titleId) => audiences.get(titleId)?.source);
  const waiting = titleIds.filter((titleId) => !looks.has(titleId)).map((titleId) => audiences.get(titleId)?.source);
  return {
    library: titleIds.length,
    manual: sources.filter((source) => source === 'manual').length,
    queued: waiting.filter((source) => source === 'guess' || source === undefined).length,
  };
}
