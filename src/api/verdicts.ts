import { Hono } from 'hono';
import type { z } from 'zod';
import { artUrl, posterUrl } from '../addon/catalog.js';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { dayIn } from '../day.js';
import { readBoard } from '../db/home-rows.js';
import { latestSucceededRun } from '../db/latest-run.js';
import { readTitleCards } from '../db/opinions.js';
import { readTitleFacts } from '../db/title-facts.js';
import { addVersionVerdict, isVersionTitle, latestVersionRun, readVersionAnswers, readVersionCards } from '../db/versions.js';
import { addVerdict, readRecentVerdicts, readRowsOf, readRunCards, weeklyVerdicts } from '../db/verdicts.js';
import {
  verdictAnswerSchema,
  type verdictCardSchema,
  type verdictQuestionsSchema,
  type verdictStatsSchema,
} from './schema/verdicts.js';
import { isTooShort } from '../engine/shelves.js';
import { servingRows } from './serving-rows.js';
import { versionOrder, verdictOrder } from './verdict-order.js';

type Config = z.infer<typeof configSchema>;

// A few screens ahead: the page asks again before it runs out
const CARDS = 20;
// SPEC §9.5
const SHARE_FROM = 10;
const WEEKS = 12;

type Card = z.infer<typeof verdictCardSchema>;

// The same whichever run or side it came from
const shown = (
  id: string,
  { titleId, name, type }: Pick<Awaited<ReturnType<typeof readVersionCards>>[number], 'titleId' | 'name' | 'type'>,
) => ({
  id,
  titleId,
  name,
  type,
  poster: posterUrl(titleId),
  art: artUrl(titleId),
});

/** Each card with what is stored of its title, looked up by the title alone. */
async function described(cards: (ReturnType<typeof shown> & { reason?: string })[]): Promise<Card[]> {
  const ids = cards.map(({ titleId }) => titleId);
  const titled = await readTitleCards(ids);
  const facts = await readTitleFacts(ids);
  return cards.map(({ titleId, ...card }) => {
    const { year, genres } = titled.get(titleId)!;
    return { ...card, year, genres, facts: facts.get(titleId)! };
  });
}

/**
 * The viewer's cards: first the titles of the latest comparison of versions (SPEC §9.7), then those of the served run
 * (SPEC §8.3), less what was judged.
 */
async function questions(config: Config, viewer: { id: number; slug: string }, held: string[], now: Date) {
  const { timezone } = config;
  const run = await latestSucceededRun();
  const compared = await latestVersionRun();
  const today = dayIn(timezone, now);
  const since = new Date(now.getTime() - 48 * 3_600_000);
  const answers = await readVersionAnswers([viewer.id]);
  // Judged in this run, or earlier today: a rebuild in the middle of an evening must not start them over
  const judged = new Set(
    [
      ...(run ? await readRecentVerdicts(viewer.id, run.id, since) : []).filter(
        (one) => one.verdict && (one.runId === run?.id || dayIn(timezone, one.answeredAt) === today),
      ),
      ...answers.filter((one) => dayIn(timezone, one.answeredAt) === today),
    ].map((one) => one.titleId),
  );
  const skipped = new Set(held.map((id) => id.slice(id.indexOf(':') + 1)));

  const titles = compared ? await readVersionCards(compared.id, viewer.id) : [];
  // Once for a version is enough, in whichever comparison of it the answer was given
  const answered = new Set(answers.filter((one) => one.version === compared?.version).map((one) => one.titleId));
  const first: ReturnType<typeof shown>[] = versionOrder(titles, viewer.id)
    .filter(({ titleId }) => !answered.has(titleId))
    .map((one) => shown(`v${compared!.id}:${one.titleId}`, one));

  const asked = new Set(titles.map(({ titleId }) => titleId));
  // One card for a title, under its first row
  const cardsOfRun = run ? await readRunCards(run.id, (await rowsOf(config, viewer.slug)).on) : [];
  const byRow = Map.groupBy(cardsOfRun, (item) => item.rowId);
  const served = cardsOfRun.filter(({ rowId }) => !isTooShort(rowId, byRow.get(rowId)!.length));
  const once = [...new Map(served.toReversed().map((item) => [item.titleId, item])).values()].toReversed();
  const items = verdictOrder(once, today, viewer.id);
  const rest = items
    .filter(({ titleId }) => !judged.has(titleId) && !asked.has(titleId))
    .map((one) => ({ ...shown(`${run!.id}:${one.titleId}`, one), reason: one.reason }));

  const cards = [...first, ...rest].filter((card) => !skipped.has(card.titleId)).slice(0, CARDS);
  return { answered: judged.size, questions: await described(cards) };
}

/** The viewer's rows, the main ones first: every one, and those that are on, which they are asked about. */
async function rowsOf(config: Config, slug: string) {
  const board = await readBoard(config);
  const off = new Set(board.flatMap((row) => (row.on ? [] : [row.id])));
  const all = [...servingRows(slug), ...board.flatMap((row) => (row.favourite?.includes(slug) ? [row.id] : []))];
  return { all, on: all.filter((id) => !off.has(id)) };
}

/** Stores a verdict against the run its card names, or says that the run did not ask the viewer about the title. */
async function store(
  config: Config,
  viewer: { id: number; slug: string },
  { card, verdict, at }: z.infer<typeof verdictAnswerSchema>,
  givenBy: string | null,
) {
  const [run = '', titleId = ''] = card.split(':');
  // A phone's clock running ahead must not outrank later answers
  const answeredAt = new Date(Math.min(at, Date.now()));
  if (run.startsWith('v')) {
    const versionRunId = Number(run.slice(1));
    if (!(await isVersionTitle(versionRunId, viewer.id, titleId))) return false;
    await addVersionVerdict({ versionRunId, viewerId: viewer.id, titleId, verdict, answeredAt, givenBy });
    return true;
  }
  const runId = Number(run);
  // An answer may have waited on the phone while the admin turned its row off
  const { all, on } = await rowsOf(config, viewer.slug);
  const holding = await readRowsOf(runId, titleId, all);
  const rowId = holding.find((id) => on.includes(id)) ?? holding[0];
  if (!rowId) return false;
  await addVerdict({ viewerId: viewer.id, titleId, runId, rowId, verdict, answeredAt, givenBy });
  return true;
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
      if (!(await store(config, viewer, parsed.data, c.var.givenBy))) return c.body(null, 400);
      const { answered } = await questions(config, viewer, [], new Date());
      return c.json({ answered });
    });

/** How the figures name and order the rows, as they are named now. */
async function figureRows(config: Config) {
  // The picks keep their name in the figures after the curator is switched off
  const rows = await readBoard({ ...config, curator: { ...config.curator, enabled: true } });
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
  return { name, order };
}

/** The verdicts of the last weeks by week and row, for the Stats page, under `/api/verdict-stats` (SPEC §9.5). */
export function verdictStatsApi(config: Config) {
  return new Hono<AccessEnv>().get('/', async (c) => {
    const { name, order } = await figureRows(config);
    // A week is a calendar day, so it is formatted as the UTC day it was parsed as
    const date = new Intl.DateTimeFormat(config.language, { day: 'numeric', month: 'short', timeZone: 'UTC' });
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
