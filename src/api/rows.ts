import { Hono } from 'hono';
import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import { householdRows } from '../addon/rows.js';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { latestRunItems } from '../db/latest-run.js';
import type { rowsPageSchema } from './schema/rows.js';

type Item = NonNullable<Awaited<ReturnType<typeof latestRunItems>>>['items'][number];

const TYPE_NAMES = { movie: 'films', series: 'series' };

/** Every figure of an item but its score is a part of it, so that a new part is shown without new code. */
function parts({ runId, rowId, rank, titleId, name, reason, score, ...rest }: Item) {
  return Object.entries(rest).flatMap(([part, value]: [string, unknown]) =>
    value === null || typeof value === 'number' || typeof value === 'boolean' ? [{ name: part, value }] : [],
  );
}

/** The rows the run holds, in home-board order, each under its configured name. */
function sections(items: Item[], rows: ReturnType<typeof householdRows>) {
  const found = Map.groupBy(items, (item) => item.rowId);
  const order = [...rows.map((row) => row.id).filter((id) => found.has(id)), ...found.keys()];
  return [...new Set(order)].map((id) => {
    const row = rows.find((one) => one.id === id);
    // A film row and a series row share a name
    const paired = row && rows.filter((one) => one.name === row.name).length > 1;
    // Its score is the cosine to the anchor, which no other row's score compares with (SPEC §6.8)
    const anchored = id === 'because';
    return {
      id,
      title: !row ? id : paired ? `${row.name}: ${TYPE_NAMES[row.type]}` : row.name,
      anchored,
      items: found.get(id)!.map((item) => ({
        rank: item.rank,
        titleId: item.titleId,
        name: item.name,
        poster: posterUrl(item.titleId),
        reason: item.reason,
        score: item.score,
        parts: anchored ? [] : parts(item),
      })),
    };
  });
}

/** The latest run for the Rows page (SPEC §8.3), under `/api/rows`. */
export function rowsApi(config: z.infer<typeof configSchema>) {
  const rows = householdRows(config);
  const date = new Intl.DateTimeFormat(config.language, { dateStyle: 'medium', timeStyle: 'short', timeZone: config.timezone });
  return new Hono<AccessEnv>().get('/', async (c) => {
    const run = await latestRunItems();
    return c.json({
      run: run
        ? {
            when: date.format(run.run.createdAt),
            rows: sections(run.items, rows),
            offTaste: run.offTaste.map(({ name }) => name),
          }
        : null,
    } satisfies z.infer<typeof rowsPageSchema>);
  });
}
