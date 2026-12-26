import { Hono } from 'hono';
import type { z } from 'zod';
import { artUrl, posterUrl } from '../addon/catalog.js';
import { householdRows } from '../addon/rows.js';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { dayIn } from '../day.js';
import { titleType } from '../db/schema/index.js';
import { latestSucceededRun } from '../db/latest-run.js';
import { addVerdict, isRunItem, readRecentVerdicts, readRunCards, weeklyVerdicts } from '../db/verdicts.js';
import { splitRowId } from '../engine/rows.js';
import {
  verdictAnswerSchema,
  type verdictCardSchema,
  type verdictQuestionsSchema,
  type verdictStatsSchema,
} from './schema/verdicts.js';
import { verdictOrder } from './verdict-order.js';

type Config = z.infer<typeof configSchema>;

// A few screens ahead: the page asks again before it runs out
const CARDS = 20;
// SPEC §9.5
const SHARE_FROM = 10;
const WEEKS = 12;

/** The rows a viewer sees: the shared ones, the picks, their own and `because` (SPEC §2.3). */
const servingRows = (slug: string) => [
  'picks',
  'because',
  ...['for-us', `for-${slug}`].flatMap((id) => titleType.enumValues.map((type) => splitRowId(id, type))),
];

async function questions({ timezone }: Config, viewer: { id: number; slug: string }, held: string[], now: Date) {
  const run = await latestSucceededRun();
  if (!run) return { answered: 0, questions: [] };
  const today = dayIn(timezone, now);
  // Judged in this run, or earlier today: a rebuild in the middle of an evening must not start them over
  const judged = new Set(
    (await readRecentVerdicts(viewer.id, run.id, new Date(now.getTime() - 48 * 3_600_000)))
      .filter((one) => one.verdict && (one.runId === run.id || dayIn(timezone, one.answeredAt) === today))
      .map((one) => one.titleId),
  );
  const skipped = new Set(held.map((id) => id.slice(id.indexOf(':') + 1)));
  const items = verdictOrder(await readRunCards(run.id, servingRows(viewer.slug)), today, viewer.id);
  const cards = items
    .filter(({ titleId }) => !judged.has(titleId) && !skipped.has(titleId))
    .slice(0, CARDS)
    .map(({ titleId, name, type, releaseDate, rating, reason }) => ({
      id: `${run.id}:${titleId}`,
      name,
      type,
      year: releaseDate?.slice(0, 4),
      rating: rating?.toFixed(1),
      reason,
      poster: posterUrl(titleId),
      art: artUrl(titleId),
    })) satisfies z.infer<typeof verdictCardSchema>[];
  return { answered: judged.size, questions: cards };
}

/** The data of the page that asks for verdicts (SPEC §8.3), under `/api/verdicts`. */
export const verdictsApi = (config: Config) =>
  new Hono<AccessEnv>()
    .get('/:viewer/questions', async (c) => {
      const held = (c.req.query('held') ?? '').split(',').filter(Boolean);
      const now = new Date();
      const found = await questions(config, c.var.viewer, held, now);
      return c.json({ now: now.getTime(), ...found } satisfies z.infer<typeof verdictQuestionsSchema>);
    })
    .post('/:viewer', async (c) => {
      const { viewer } = c.var;
      const parsed = verdictAnswerSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const [run = '', titleId = ''] = parsed.data.card.split(':');
      const runId = Number(run);
      if (!(await isRunItem(runId, titleId, servingRows(viewer.slug)))) return c.body(null, 400);
      // A phone's clock running ahead must not outrank later answers
      const answeredAt = new Date(Math.min(parsed.data.at, Date.now()));
      await addVerdict({ viewerId: viewer.id, titleId, runId, verdict: parsed.data.verdict, answeredAt });
      const { answered } = await questions(config, viewer, [], new Date());
      return c.json({ answered });
    });

/** The verdicts of the last weeks by week and row, for the Stats page, under `/api/verdict-stats` (SPEC §9.5). */
export function verdictStatsApi(config: Config) {
  // The picks keep their name in the figures after the curator is switched off
  const rows = householdRows({ ...config, curator: { ...config.curator, enabled: true } });
  // The two rows of a pair share a name, so the type tells them apart
  const name = (rowId: string) => {
    const row = rows.find((one) => one.id === rowId);
    if (!row) return rowId;
    const paired = rows.filter((one) => one.name === row.name).length > 1;
    return paired ? `${row.name} (${row.type === 'movie' ? 'films' : 'series'})` : row.name;
  };
  // A row of a viewer no longer configured comes last
  const order = (rowId: string) => {
    const index = rows.findIndex((row) => row.id === rowId);
    return index < 0 ? rows.length : index;
  };
  // A week is a calendar day, so it is formatted as the UTC day it was parsed as
  const date = new Intl.DateTimeFormat(config.language, { day: 'numeric', month: 'short', timeZone: 'UTC' });

  return new Hono<AccessEnv>().get('/', async (c) => {
    const monday = new Date(`${dayIn(config.timezone, new Date())}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) - 7 * (WEEKS - 1));
    const found = await weeklyVerdicts(config.timezone, monday.toISOString().slice(0, 10));
    const weeks = [...Map.groupBy(found, ({ week }) => week)].map(([week, ofWeek]) => ({
      week: date.format(new Date(week)),
      rows: ofWeek
        .toSorted((a, b) => order(a.rowId) - order(b.rowId))
        .map(({ rowId, verdicts, yes, unknown }) => ({
          rowId,
          name: name(rowId),
          verdicts,
          yes,
          unknown,
          share: verdicts >= SHARE_FROM ? yes / verdicts : null,
        })),
    }));
    return c.json({ weeks } satisfies z.infer<typeof verdictStatsSchema>);
  });
}
