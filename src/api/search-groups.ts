import { search } from '../db/title-search.js';
import { params } from '../engine/params.js';
import { isImdbId } from '../jobs/library-row.js';
import type { HouseholdDb } from '../db/index.js';

// An opened group is read in parts: a category can hold thousands
const PART = 100;

/**
 * The groups of a search with the titles each shows: a few, or the best matches by name. With `group`, that one group
 * from `from` on. `names` is how many are shown of those found by name.
 */
export async function searchGroups(
  db: HouseholdDb,
  text: string,
  group?: string,
  from = 0,
  shown: number = params.search_group_shown,
  names: number = params.search_titles_shown,
) {
  const found = await search(db, text);
  return found
    .filter((one) => !group || one.key === group)
    .map(({ key, kind, label, subject, roles, about, close, titleIds }) => {
      const one = { key, kind, label, subject, roles, about, close };
      const ids = titleIds.filter(isImdbId);
      const first = one.kind === 'titles' ? names : shown;
      return { ...one, total: ids.length, ids: group ? ids.slice(from, from + PART) : ids.slice(0, first) };
    });
}
