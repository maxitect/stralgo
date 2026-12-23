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

/** The Dismiss page: the titles the query finds, or without one today's rows, and what can be undone. */
export async function dismissEntries(config: z.infer<typeof configSchema>, query: string) {
  const viewers = await activeViewers();
  const found = query ? await searchTitles(query, RESULTS + 1) : [];
  const rows = query
    ? []
    : await Promise.all(
        householdRows(config).map(async (row) => ({
          // A row of one type has it in its id; a mixed row is headed by its name alone
          heading: row.id.endsWith(`-${row.type}`) ? `${row.name}: ${row.type === 'series' ? 'series' : 'films'}` : row.name,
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
    return {
      titleId,
      ...cards.get(titleId)!,
      answers,
      notFor: viewers.filter(({ id }) => answers.every(({ viewerId, opinion }) => viewerId !== id || replaceable(opinion))),
      forUs: state.forUs.has(titleId),
      seenBy: state.seen.filter((mark) => mark.titleId === titleId).map(({ viewerId }) => viewerId),
    };
  };
  return {
    viewers,
    query,
    more: found.length > RESULTS,
    sections: sections
      .filter(({ titleIds }) => titleIds.length)
      .map(({ heading, titleIds }) => ({ heading, entries: titleIds.map(entry) })),
    // An action of viewers who are no longer configured cannot be named
    recent: recent.flatMap((action) => {
      const by = viewers.filter(({ id }) => action.viewerIds.includes(id));
      return action.action === 'us' || by.length ? [{ ...action, ...cards.get(action.titleId)!, by }] : [];
    }),
  };
}
