import { readAudiences } from './audiences.js';
import { getDb } from './index.js';
import { libraryItems } from './schema/index.js';

/** Library titles, those labelled by hand, and those still waiting: a guess or no audience (SPEC §4.5). */
export async function libraryCounts() {
  const titleIds = (await getDb().select({ titleId: libraryItems.titleId }).from(libraryItems)).map(({ titleId }) => titleId);
  const audiences = await readAudiences(titleIds);
  const sources = titleIds.map((titleId) => audiences.get(titleId)?.source);
  return {
    library: titleIds.length,
    manual: sources.filter((source) => source === 'manual').length,
    queued: sources.filter((source) => source === 'guess' || source === undefined).length,
  };
}
