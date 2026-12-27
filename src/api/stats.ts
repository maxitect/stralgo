import { Hono } from 'hono';
import type { z } from 'zod';
import { householdRows } from '../addon/rows.js';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { withAiChoices } from '../db/ai-settings.js';
import { conversionStats, reachesTarget, type Tally } from './conversions.js';
import type { statsPageSchema } from './schema/stats.js';

const tally = ({ started, shownFirst }: Tally) => ({ started, shownFirst, reached: reachesTarget({ started, shownFirst }) });

/** The live measure and the conversions for the Stats page (SPEC §8.3), under `/api/stats`. */
export function statsApi(config: z.infer<typeof configSchema>) {
  // A week is a calendar day, so it is formatted as the UTC day it was parsed as
  const date = new Intl.DateTimeFormat(config.language, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return new Hono<AccessEnv>().get('/', async (c) => {
    const served = householdRows(await withAiChoices(config));
    // The two rows of a pair share a name, so the type tells them apart
    const rows = served.map(({ id, name, type }) => ({
      id,
      name: served.some((other) => other.name === name && other.id !== id)
        ? `${name} (${type === 'movie' ? 'films' : 'series'})`
        : name,
    }));
    const { weeks, byRow, measure, trailing } = await conversionStats(config.timezone, new Date());
    return c.json({
      trailing: tally(trailing),
      weeks: measure.map((one) => ({ ...tally(one), week: date.format(new Date(one.week)) })),
      rows: rows.map(({ id, name }) => ({
        id,
        name,
        cells: weeks.map((week) => {
          const cell = byRow.find((one) => one.week === week && one.rowId === id);
          return cell ? { shown: cell.shown, opened: cell.opened } : null;
        }),
      })),
    } satisfies z.infer<typeof statsPageSchema>);
  });
}
