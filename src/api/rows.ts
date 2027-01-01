import { Hono } from 'hono';
import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import { type BoardRow, PICKED_ROW } from '../addon/rows.js';
import type { AccessEnv, Principal } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { activeViewers } from '../db/labels.js';
import { readBoard } from '../db/home-rows.js';
import { latestRunItems } from '../db/latest-run.js';
import { titleType } from '../db/schema/index.js';
import { readPicked, standingPicks } from '../db/picks.js';
import { splitRowId } from '../engine/rows.js';
import type { rowsPageSchema, titlePlaceSchema } from './schema/rows.js';
import { servingRows } from './serving-rows.js';
import { dateFormat } from './status-jobs.js';
import { isShelfRow, isTooShort } from '../engine/shelves.js';
import type { HouseholdDb } from '../db/index.js';

type Item = NonNullable<Awaited<ReturnType<typeof latestRunItems>>>['items'][number];

const TYPE_NAMES = { movie: 'films', series: 'series' };

const servingOwn = (slug: string) => titleType.enumValues.map((type) => splitRowId(`for-${slug}`, type));

// What places an item and names it. Its other figures are the parts of its score
const NOT_PARTS = new Set(['runId', 'rank', 'score', 'householdId']);

/** Every other figure of an item is a part of its score, so that a new part is shown without new code. */
const parts = (item: Item) =>
  Object.entries(item).flatMap(([name, value]: [string, unknown]) =>
    !NOT_PARTS.has(name) && (value === null || typeof value === 'number' || typeof value === 'boolean')
      ? [{ name, value }]
      : [],
  );

// SPEC §6.4: the parts sum to the score, so the one with no column is what the stored ones leave of it
function conceptPart(item: Item) {
  if (item.score === null) return { name: 'concept', value: null };
  const left = parts(item).reduce((score, { value }) => score - Number(value), item.score);
  // Less is the rounding of the sum
  return { name: 'concept', value: Math.abs(left) < 1e-9 ? 0 : left };
}

/** The rows the run holds, in home-board order, each under its name. */
function sections(items: Item[], rows: BoardRow[]) {
  const found = Map.groupBy(items, (item) => item.rowId);
  const order = [...rows.map((row) => row.id).filter((id) => found.has(id)), ...found.keys()];
  return [...new Set(order)].map((id) => ({
    id,
    title: rowTitle(id, rows),
    items: found.get(id)!.map(({ titleId, name }) => ({ titleId, name, poster: posterUrl(titleId) })),
  }));
}

function rowTitle(id: string, rows: BoardRow[]) {
  const row = rows.find((one) => one.id === id);
  if (!row) return id;
  // A film row and a series row share a name
  return rows.filter((one) => one.name === row.name).length > 1 ? `${row.name}: ${TYPE_NAMES[row.type]}` : row.name;
}

/** Whose rows the caller sees: the admin all of them, a member those that serve them. */
async function shownTo(db: HouseholdDb, { isAdmin, viewerId }: Principal) {
  if (isAdmin) return undefined;
  return (await activeViewers(db)).find(({ id }) => id === viewerId)?.slug ?? '';
}

/**
 * The items of the rows that are on the board for one viewer, or for the admin where none is named: the shared rows,
 * their own and the rows of their favourites. A row that is off is nobody's, and nor is a favourite's with too little.
 */
function seenItems(slug: string | undefined, rows: BoardRow[], items: Item[]) {
  const serving = new Set(servingRows(slug ?? ''));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const held = Map.groupBy(items, (item) => item.rowId);
  return items.filter(({ rowId }) => {
    const row = byId.get(rowId);
    if (row && !row.on) return false;
    if (!isShelfRow(rowId)) return slug === undefined || serving.has(rowId);
    if (!row || isTooShort(rowId, held.get(rowId)!.length)) return false;
    return slug === undefined || row.favourite!.includes(slug);
  });
}

/** Whose own row it is: a viewer's, or that of a favourite one viewer alone has. */
function viewerOf(rowId: string, rows: BoardRow[], config: z.infer<typeof configSchema>) {
  const fans = rows.find((row) => row.id === rowId)?.favourite;
  if (fans) return fans.length === 1 && config.viewers.length > 1 ? fans[0] : undefined;
  return config.viewers.find(({ slug }) => servingOwn(slug).includes(rowId))?.slug;
}

/** The household's row as `Watch` shows it, which needs no run. Nothing where it is off or empty. */
async function pickedRow(db: HouseholdDb, rows: BoardRow[]) {
  const row = rows.find((one) => one.id === PICKED_ROW);
  if (!row?.on) return null;
  const items = (await readPicked(db)).map(({ titleId, name }) => ({ titleId, name, poster: posterUrl(titleId) }));
  return items.length ? { id: row.id, title: row.name, items } : null;
}

/** What stands in the household's row stands in no other (SPEC §8.3). */
async function unpicked(db: HouseholdDb, items: Item[]) {
  const picked = await standingPicks(db);
  return items.filter((item) => !picked.has(item.titleId));
}

/** The latest run for the Watch page and a title's own (SPEC §8.3), under `/api/rows`. */
export function rowsApi() {
  const page = async (db: HouseholdDb, config: z.infer<typeof configSchema>, slug: string | undefined, offTaste: boolean) => {
    const rows = await readBoard(db, config);
    const run = await latestRunItems(db);
    return {
      picked: await pickedRow(db, rows),
      run: run
        ? {
            when: dateFormat(config).format(run.run.createdAt),
            rows: sections(await unpicked(db, seenItems(slug, rows, run.items)), rows),
            offTaste: offTaste ? run.offTaste.map(({ name }) => name) : [],
          }
        : null,
    } satisfies z.infer<typeof rowsPageSchema>;
  };
  return new Hono<AccessEnv>()
    .get('/', async (c) => c.json(await page(c.var.db, c.var.config, await shownTo(c.var.db, c.var.principal), c.var.principal.isAdmin)))
    // As the viewer has it, for who answers for them
    .get('/:viewer', async (c) => c.json(await page(c.var.db, c.var.config, c.var.viewer.slug, false)))
    .get('/title/:id', async (c) => {
      const rows = await readBoard(c.var.db, c.var.config);
      const run = await latestRunItems(c.var.db);
      const items = run ? await unpicked(c.var.db, seenItems(await shownTo(c.var.db, c.var.principal), rows, run.items)) : [];
      const held = items.filter(({ titleId }) => titleId === c.req.param('id'));
      // A favourite's row may hold what another holds too: the one it was opened from is explained
      const item = held.find(({ rowId }) => rowId === c.req.query('row')) ?? held[0];
      if (!item) return c.json({ place: null } satisfies z.infer<typeof titlePlaceSchema>);
      // Its score is the cosine to the anchor, which no other row's score compares with (SPEC §6.8)
      const anchored = item.rowId === 'because';
      return c.json({
        place: {
          row: rowTitle(item.rowId, rows),
          viewer: viewerOf(item.rowId, rows, c.var.config),
          rank: item.rank,
          reason: item.reason,
          ...(c.var.principal.isAdmin && {
            breakdown: { anchored, score: item.score, parts: anchored ? [] : [...parts(item), conceptPart(item)] },
          }),
        },
      } satisfies z.infer<typeof titlePlaceSchema>);
    });
}
