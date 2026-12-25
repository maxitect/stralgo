import type { z } from 'zod';
import { householdRows } from '../addon/rows.js';
import type { configSchema } from '../config.js';
import { readDismissState, recentActions, replaceable } from '../db/dismissals.js';
import { activeViewers } from '../db/labels.js';
import { latestRun } from '../db/latest-run.js';
import { readTitleCards } from '../db/opinions.js';
import { searchTitles } from '../db/title-search.js';

const RESULTS = 30;
const RECENT = 30;

/** A row of one type has it in its id. A mixed row is headed by its name alone. */
export const rowHeading = ({ id, type, name }: ReturnType<typeof householdRows>[number]) =>
  id.endsWith(`-${type}`) ? `${name}: ${type === 'series' ? 'series' : 'films'}` : name;

type Viewers = Awaited<ReturnType<typeof activeViewers>>;

/**
 * The Dismiss page: the titles the query finds, or without one today's rows, and what can be undone. `mine` are the
 * viewers the caller answers for, whose answers alone are shown; `household` adds what is said for everyone.
 */
export async function dismissEntries(config: z.infer<typeof configSchema>, query: string, mine: Viewers, household: boolean) {
  const viewers = await activeViewers();
  const mineIds = new Set(mine.map(({ id }) => id));
  // Another viewer's rows are theirs
  const others = new Set(
    household
      ? []
      : householdRows({ ...config, viewers: viewers.filter(({ id }) => !mineIds.has(id)) })
          .map((row) => row.id)
          .filter((id) => viewers.some(({ slug, id: viewerId }) => !mineIds.has(viewerId) && id.startsWith(`for-${slug}-`))),
  );
  const found = query ? await searchTitles(query, RESULTS + 1) : [];
  const rows = query
    ? []
    : await Promise.all(
        householdRows(config).filter((row) => !others.has(row.id)).map(async (row) => ({
          heading: rowHeading(row),
          titleIds: (await latestRun(row.id)).map(({ titleId }) => titleId),
        })),
      );
  const sections = query ? [{ heading: 'Found', titleIds: found.slice(0, RESULTS) }] : rows;
  const shown = sections.flatMap(({ titleIds }) => titleIds);
  const recent = await recentActions(RECENT);
  const cards = await readTitleCards([...shown, ...recent.map(({ titleId }) => titleId)]);
  const state = await readDismissState(shown);
  const entry = (titleId: string) => {
    const answers = state.answers.filter((answer) => answer.titleId === titleId);
    const seen = state.seen.filter((mark) => mark.titleId === titleId && (household || mineIds.has(mark.viewerId)));
    return {
      titleId,
      ...cards.get(titleId)!,
      answers: answers.filter(({ viewerId }) => mineIds.has(viewerId)),
      notFor: mine.filter(({ id }) => answers.every(({ viewerId, opinion }) => viewerId !== id || replaceable(opinion))),
      forUs: household && state.forUs.has(titleId),
      seenBy: seen.map(({ viewerId }) => viewerId),
    };
  };
  return {
    viewers,
    household,
    query,
    more: found.length > RESULTS,
    sections: sections
      .filter(({ titleIds }) => titleIds.length)
      .map(({ heading, titleIds }) => ({ heading, entries: titleIds.map(entry) })),
    recent: recent
      .filter((action) => household || (action.action === 'not' && action.viewerIds.every((id) => mineIds.has(id))))
      // A "Not for" of a viewer who now answers for themselves is theirs to take back
      .filter((action) => action.action !== 'not' || action.viewerIds.every((id) => mineIds.has(id)))
      .map((action) => ({
      ...action,
      ...cards.get(action.titleId)!,
      by: viewers.filter(({ id }) => action.viewerIds.includes(id)),
    })),
  };
}
