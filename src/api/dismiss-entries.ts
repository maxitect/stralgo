import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { BoardRow } from '../addon/rows.js';
import type { configSchema } from '../config.js';
import { readDismissState, recentActions, replaceable } from '../db/dismissals.js';
import { readBoard } from '../db/home-rows.js';
import { activeViewers } from '../db/labels.js';
import { latestRun } from '../db/latest-run.js';
import { readTitleCards } from '../db/opinions.js';
import { standingPicks } from '../db/picks.js';
import { titleType } from '../db/schema/index.js';
import { searchGroups } from './search-groups.js';
import { splitRowId } from '../engine/rows.js';
import type { HouseholdDb } from '../db/index.js';

const RESULTS = 30;
// Of a person or a category, before the group is opened
const FEW = 4;
const RECENT = 30;

const ANSWERS = {
  favourite: 'all-time favourite',
  loved: 'loved it',
  liked: 'liked it',
  fine: 'it was fine',
  disliked: 'didn’t like it',
  interested: 'wants to watch',
  not_interested: 'doesn’t want to',
  // Says nothing of the title
  skip: undefined,
};

const describe = ({ type, releaseDate, year }: { type: string; releaseDate?: string | null; year?: string | null }) =>
  [type === 'series' ? 'Series' : 'Film', year ?? releaseDate?.slice(0, 4)].filter(Boolean).join(' · ');

/** A row of one type has it in its id. A mixed row is headed by its name alone. */
export const rowHeading = ({ id, type, name }: Pick<BoardRow, 'id' | 'type' | 'name'>) =>
  id.endsWith(`-${type}`) ? `${name}: ${type === 'series' ? 'series' : 'films'}` : name;

type Viewers = Awaited<ReturnType<typeof activeViewers>>;

/**
 * The Dismiss page: the titles the query finds, or without one today's rows, and what can be undone. `mine` are the
 * viewers the caller answers for, whose answers alone are shown; `household` adds what is said for everyone.
 */
export async function dismissEntries(
  db: HouseholdDb,
  config: z.infer<typeof configSchema>,
  query: string,
  mine: Viewers,
  household: boolean,
  date: Intl.DateTimeFormat,
  group?: string,
) {
  const viewers = await activeViewers(db);
  const mineIds = new Set(mine.map(({ id }) => id));
  // Another viewer's rows are theirs
  const others = new Set(
    viewers
      .filter(({ id }) => !household && !mineIds.has(id))
      .flatMap(({ slug }) => titleType.enumValues.map((type) => splitRowId(`for-${slug}`, type))),
  );
  const picked = await standingPicks(db);
  const found = query ? await searchGroups(db, query, group, 0, FEW, RESULTS) : [];
  const rows = query
    ? []
    : await Promise.all(
        (await readBoard(db, config))
          .filter((row) => row.on && !row.favourite && !others.has(row.id))
          .map(async (row) => ({
            heading: rowHeading(row),
            // What stands in the household's row is in no other (SPEC §2.3)
            titleIds: (await latestRun(db, row.id)).map(({ titleId }) => titleId).filter((titleId) => !picked.has(titleId)),
          })),
      );
  // What was found by name is headed "Found", as it was. An opened group holds all of it
  const sections = query
    ? found.map(({ kind, label, ids, total, key, close }) => ({
        heading: kind === 'titles' ? 'Found' : label,
        titleIds: ids,
        key,
        total,
        close,
      }))
    : rows.map((row) => ({ ...row, key: undefined, total: undefined, close: false }));
  const shown = sections.flatMap(({ titleIds }) => titleIds);
  const recent = await recentActions(db, RECENT);
  const cards = await readTitleCards(db, [...shown, ...recent.map(({ titleId }) => titleId)]);
  const state = await readDismissState(db, shown);
  const named = ({ slug, name }: Viewers[number]) => ({ slug, name });
  const title = (titleId: string) => {
    const { name, ...card } = cards.get(titleId)!;
    return { titleId, name, about: describe(card) };
  };
  const entry = (titleId: string) => {
    const answers = state.answers.filter((answer) => answer.titleId === titleId && mineIds.has(answer.viewerId));
    const seen = viewers.filter(
      (viewer) =>
        (household || mineIds.has(viewer.id)) &&
        state.seen.some((mark) => mark.titleId === titleId && mark.viewerId === viewer.id),
    );
    const forUs = household && state.forUs.has(titleId);
    return {
      ...title(titleId),
      poster: posterUrl(titleId),
      said: [
        ...answers.flatMap(({ viewerId, opinion }) => {
          const viewer = viewers.find(({ id }) => id === viewerId);
          return viewer && ANSWERS[opinion] ? [`${viewer.name}: ${ANSWERS[opinion]}`] : [];
        }),
        ...(forUs && viewers.length > 1 ? ['Not for us'] : []),
        ...(seen.length ? [`Seen elsewhere: ${seen.map((viewer) => viewer.name).join(', ')}`] : []),
      ],
      notFor: mine
        .filter(({ id }) =>
          state.answers.every(
            (answer) => answer.titleId !== titleId || answer.viewerId !== id || replaceable(answer.opinion),
          ),
        )
        .map(named),
      forUs,
      seenBy: seen.map(({ slug }) => slug),
    };
  };
  return {
    viewers: viewers.map(named),
    household,
    query,
    more: !group && found.some(({ kind, total }) => kind === 'titles' && total > RESULTS),
    sections: sections
      .filter(({ titleIds }) => titleIds.length)
      .map(({ titleIds, ...section }) => ({ ...section, entries: titleIds.map(entry) })),
    recent: recent
      // A "Not for" is its viewer's to take back, the rest the household's
      .filter((action) => (action.action === 'not' ? action.viewerIds.every((id) => mineIds.has(id)) : household))
      .map(({ titleId, action, viewerIds, at }) => {
        const by = viewers.filter(({ id }) => viewerIds.includes(id));
        const slugs = by.map(({ slug }) => slug);
        return {
          ...title(titleId),
          what:
            action === 'us'
              ? 'Not for us'
              : action === 'not'
                ? `Not for ${by[0]!.name}`
                : `Seen elsewhere: ${by.map(({ name }) => name).join(', ')}`,
          when: date.format(at),
          undo: {
            title: titleId,
            ...(action === 'us' ? { us: true as const } : action === 'not' ? { not: slugs[0]! } : { seen: slugs }),
            at: at.getTime(),
          },
        };
      }),
  };
}
