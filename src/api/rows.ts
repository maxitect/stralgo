import { Hono } from 'hono';
import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import { householdRows } from '../addon/rows.js';
import type { AccessEnv, Principal } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { activeViewers } from '../db/labels.js';
import { latestRunItems } from '../db/latest-run.js';
import { titleType } from '../db/schema/index.js';
import { splitRowId } from '../engine/rows.js';
import type { rowsPageSchema, titlePlaceSchema } from './schema/rows.js';
import { servingRows } from './serving-rows.js';
import { dateFormat } from './status-jobs.js';

type Item = NonNullable<Awaited<ReturnType<typeof latestRunItems>>>['items'][number];

const TYPE_NAMES = { movie: 'films', series: 'series' };

const servingOwn = (slug: string) => titleType.enumValues.map((type) => splitRowId(`for-${slug}`, type));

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
function sections(items: Item[], rows: ReturnType<typeof householdRows>) {
  const found = Map.groupBy(items, (item) => item.rowId);
  const order = [...rows.map((row) => row.id).filter((id) => found.has(id)), ...found.keys()];
  return [...new Set(order)].map((id) => ({
    id,
    title: rowTitle(id, rows),
    items: found.get(id)!.map(({ titleId, name }) => ({ titleId, name, poster: posterUrl(titleId) })),
  }));
}

function rowTitle(id: string, rows: ReturnType<typeof householdRows>) {
  const row = rows.find((one) => one.id === id);
  if (!row) return id;
  // A film row and a series row share a name
  return rows.filter((one) => one.name === row.name).length > 1 ? `${row.name}: ${TYPE_NAMES[row.type]}` : row.name;
}

/** Whether a row serves the viewer: the shared ones and theirs. */
const serves = (slug: string) => {
  const serving = new Set(servingRows(slug));
  return (rowId: string) => serving.has(rowId);
};

/** Whether the caller may see a row: every one for the admin, and for a member those that serve them. */
async function seenBy({ isAdmin, viewerId }: Principal) {
  if (isAdmin) return () => true;
  return serves((await activeViewers()).find(({ id }) => id === viewerId)?.slug ?? '');
}

/** The latest run for the Watch page and a title's own (SPEC §8.3), under `/api/rows`. */
export function rowsApi(config: z.infer<typeof configSchema>) {
  const page = async (seen: (rowId: string) => boolean, offTaste: boolean) => {
    const rows = householdRows(config);
    const run = await latestRunItems();
    return {
      run: run
        ? {
            when: dateFormat(config).format(run.run.createdAt),
            rows: sections(
              run.items.filter(({ rowId }) => seen(rowId)),
              rows,
            ),
            offTaste: offTaste ? run.offTaste.map(({ name }) => name) : [],
          }
        : null,
    } satisfies z.infer<typeof rowsPageSchema>;
  };
  return new Hono<AccessEnv>()
    .get('/', async (c) => c.json(await page(await seenBy(c.var.principal), c.var.principal.isAdmin)))
    // As the viewer has it, for who answers for them
    .get('/:viewer', async (c) => c.json(await page(serves(c.var.viewer.slug), false)))
    .get('/title/:id', async (c) => {
      const rows = householdRows(config);
      const seen = await seenBy(c.var.principal);
      const item = (await latestRunItems())?.items.find(
        ({ titleId, rowId }) => titleId === c.req.param('id') && seen(rowId),
      );
      if (!item) return c.json({ place: null } satisfies z.infer<typeof titlePlaceSchema>);
      // Its score is the cosine to the anchor, which no other row's score compares with (SPEC §6.8)
      const anchored = item.rowId === 'because';
      return c.json({
        place: {
          row: rowTitle(item.rowId, rows),
          viewer: config.viewers.find(({ slug }) => servingOwn(slug).includes(item.rowId))?.slug,
          rank: item.rank,
          reason: item.reason,
          ...(c.var.principal.isAdmin && {
            breakdown: { anchored, score: item.score, parts: anchored ? [] : [...parts(item), conceptPart(item)] },
          }),
        },
      } satisfies z.infer<typeof titlePlaceSchema>);
    });
}
