import { Hono } from 'hono';
import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import { householdRows } from '../addon/rows.js';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { latestRunItems } from '../db/latest-run.js';
import { readRatings } from '../db/title-facts.js';
import type { rowsPageSchema } from './schema/rows.js';
import { dateFormat } from './status-jobs.js';

type Item = NonNullable<Awaited<ReturnType<typeof latestRunItems>>>['items'][number];

const TYPE_NAMES = { movie: 'films', series: 'series' };

// What places an item and names it. Its other figures are the parts of its score
const NOT_PARTS = new Set(['runId', 'rank', 'score']);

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

/** The rows the run holds, in home-board order, each under its configured name. */
function sections(items: Item[], rows: ReturnType<typeof householdRows>, ratings: Map<string, number>) {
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
        rating: ratings.get(item.titleId),
        poster: posterUrl(item.titleId),
        reason: item.reason,
        score: item.score,
        parts: anchored ? [] : [...parts(item), conceptPart(item)],
      })),
    };
  });
}

/** The latest run for the Rows page (SPEC §8.3), under `/api/rows`. */
export function rowsApi(config: z.infer<typeof configSchema>) {
  return new Hono<AccessEnv>().get('/', async (c) => {
    const rows = householdRows(config);
    const run = await latestRunItems();
    const ratings = await readRatings((run?.items ?? []).map(({ titleId }) => titleId));
    return c.json({
      run: run
        ? {
            when: dateFormat(config).format(run.run.createdAt),
            rows: sections(run.items, rows, ratings),
            offTaste: run.offTaste.map(({ name }) => name),
          }
        : null,
    } satisfies z.infer<typeof rowsPageSchema>);
  });
}
