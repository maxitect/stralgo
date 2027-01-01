import { inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import { type BoardRow, PICKED_ROW, upgradeState } from '../addon/rows.js';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { moveRow, readBoard, readFavouriteRows, readInstalled, saveInstalled, setShown } from '../db/home-rows.js';
import type { HouseholdDb } from '../db/index.js';
import { latestRunItems } from '../db/latest-run.js';
import { readPicked, standingPicks } from '../db/picks.js';
import { titles } from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { shelfRowId } from '../engine/shelves.js';
import { rowHeading } from './dismiss-entries.js';
import { homeRowChangeSchema, type homeRowsPageSchema } from './schema/home-rows.js';

const PREVIEW = 6;

/** Why a favourite's row has too little to show, if it has. */
function tooLittle(held: number, waiting: boolean, unsure: boolean) {
  if (waiting) return 'Its titles come with the next rebuild of the rows.';
  if (unsure) return 'No titles yet. If the next rebuild of the rows brings none, there is none left to recommend.';
  if (held >= params.favourite_row_min_titles) return;
  return `${held || 'No'} ${held === 1 ? 'title' : 'titles'} to recommend. A row needs ${params.favourite_row_min_titles}: most of the others have been seen or answered, or are not well enough rated.`;
}

/** What each favourite's row lacks, by its id, and the items of the latest run by row. */
async function held(db: HouseholdDb, rows: readonly BoardRow[]) {
  const run = await latestRunItems(db);
  const byRow = new Map<string, { titleId: string }[]>(Map.groupBy(run?.items ?? [], (item) => item.rowId));
  byRow.set(PICKED_ROW, await readPicked(db));
  const answered = new Map((await readFavouriteRows(db)).map((one) => [shelfRowId(one.key), one.since]));
  // A run that holds no favourite's row may be from before they were made, or there is nothing for any of them
  const none = !rows.some((row) => row.favourite && byRow.has(row.id));
  const why = (row: BoardRow) => {
    if (!row.favourite) return;
    const later = !run || (!byRow.has(row.id) && answered.get(row.id)! > run.run.createdAt);
    return tooLittle(byRow.get(row.id)?.length ?? 0, later, none);
  };
  return { byRow, why };
}

/** The page that arranges the rows (SPEC §8.3), under `/api/home-rows`. */
export function homeRowsApi() {
  const page = async (db: HouseholdDb, config: z.infer<typeof configSchema>) => {
    const rows = await readBoard(db, config);
    const { byRow, why } = await held(db, rows);
    const picked = await standingPicks(db);
    const first = (row: BoardRow) =>
      (byRow.get(row.id) ?? []).filter(({ titleId }) => row.id === PICKED_ROW || !picked.has(titleId)).slice(0, PREVIEW);
    const ids = rows.flatMap((row) => first(row).map((item) => item.titleId));
    const found = await db.select({ id: titles.imdbId, name: titles.name }).from(titles).where(inArray(titles.imdbId, ids));
    const names = new Map(found.map(({ id, name }) => [id, name]));
    const { needed, lacks, renamed, reordered } = upgradeState(
      rows.filter((row) => row.on),
      await readInstalled(db, config),
    );
    return {
      rows: rows.map((row) => ({
        id: row.id,
        title: rowHeading(row),
        on: row.on,
        favourite: !!row.favourite,
        titles: first(row).map(({ titleId }) => ({ titleId, name: names.get(titleId)!, poster: posterUrl(titleId) })),
        why: why(row),
      })),
      upgrade: { needed, lacks: lacks.map(rowHeading), renamed: renamed.map(rowHeading), reordered },
    } satisfies z.infer<typeof homeRowsPageSchema>;
  };

  return new Hono<AccessEnv>()
    .get('/', async (c) => c.json(await page(c.var.db, c.var.config)))
    .post('/', async (c) => {
      const parsed = homeRowChangeSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const asked = parsed.data;
      if (asked.change === 'installed') await saveInstalled(c.var.db, c.var.config);
      else {
        const rows = await readBoard(c.var.db, c.var.config);
        const row = rows.find((one) => one.id === asked.id);
        if (!row) return c.json({ error: 'There is no such row any more. Load the page again.' }, 404);
        if (asked.change === 'move') await moveRow(c.var.db, c.var.config, row.id, asked.by);
        else {
          const why = asked.on ? (await held(c.var.db, rows)).why(row) : undefined;
          if (why) return c.json({ error: why }, 409);
          await setShown(c.var.db, c.var.config, row, asked.on);
        }
      }
      return c.json(await page(c.var.db, c.var.config));
    });
}
