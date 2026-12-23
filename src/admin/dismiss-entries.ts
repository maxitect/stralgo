import type { z } from 'zod';
import { householdRows } from '../addon/rows.js';
import type { configSchema } from '../config.js';
import { readDismissState, recentActions } from '../db/dismissals.js';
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
          heading: `${row.name}: ${row.type === 'series' ? 'series' : 'films'}`,
          titleIds: (await latestRun(row.id)).map(({ titleId }) => titleId),
        })),
      );
  const sections = query ? [{ heading: 'Found', titleIds: found.slice(0, RESULTS) }] : rows;
  const shown = sections.flatMap(({ titleIds }) => titleIds);
  const recent = await recentActions(RECENT);
  const cards = await readTitleCards([...shown, ...recent.map(({ titleId }) => titleId)]);
  const state = await readDismissState(shown);
  const entry = (titleId: string) => ({
    titleId,
    ...cards.get(titleId)!,
    answers: state.answers.filter((answer) => answer.titleId === titleId),
    forUs: state.forUs.has(titleId),
    seenBy: state.seen.filter((mark) => mark.titleId === titleId).map(({ viewerId }) => viewerId),
  });
  return {
    viewers,
    query,
    more: found.length > RESULTS,
    sections: sections
      .filter(({ titleIds }) => titleIds.length)
      .map(({ heading, titleIds }) => ({ heading, entries: titleIds.map(entry) })),
    recent: recent.map((action) => ({ ...action, ...cards.get(action.titleId)! })),
  };
}
