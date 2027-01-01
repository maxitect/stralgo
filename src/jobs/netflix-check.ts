import { seeded } from '../engine/clusters.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import { parseNetflixViewing } from '../sources/netflix-file.js';
import { isImdbId } from './library-row.js';
import { limitedClient, tmdb, tmdbRequestSettings } from './lookup.js';
import { type Candidate, matchName } from './match-name.js';
import { findWhole, type splitClient } from './split-series.js';
import type { HouseholdDb } from '../db/index.js';

export const SAMPLE = 50;
const SEED = 132;

type Client = typeof splitClient & Parameters<typeof matchName>[1];

type Outcome = { name: string; type: 'movie' | 'series' } & (
  | { outcome: 'matched'; match: Candidate }
  | { outcome: 'none' | 'doubtful' | 'no_imdb_id' | 'not_asked' }
);

/** The items in an order the seed alone decides, the first `SAMPLE` of them. */
function sampled<T>(items: T[]): T[] {
  const random = seeded(SEED);
  const drawn = [...items];
  for (let at = 0; at < Math.min(SAMPLE, drawn.length); at += 1) {
    const from = at + Math.floor(random() * (drawn.length - at));
    [drawn[at], drawn[from]] = [drawn[from]!, drawn[at]!];
  }
  return drawn.slice(0, SAMPLE);
}

const cell = (value: string) => value.replaceAll('|', '\\|');
const percent = (part: number, whole: number) => (whole ? `${((100 * part) / whole).toFixed(1)}%` : 'none to match');

const KINDS = { movie: 'films', series: 'shows' } as const;
const MISSES = {
  none: 'nothing of that name had come out',
  doubtful: 'several of the name, none far ahead',
  no_imdb_id: 'no IMDb id',
  not_asked: 'TMDB did not answer',
} as const;

/**
 * How well a viewing activity file matches (SPEC §4.7), by the rule of the job `outside` and with nothing written to
 * the database. `figures` names no title. `sample` names them, so it goes under `.private/` alone.
 */
export async function checkNetflix(db: HouseholdDb, text: string, client: Client = limitedClient(tmdb), now = new Date()) {
  const { items, lines, leftOut, form } = parseNetflixViewing(text, now);
  const { request } = await tmdbRequestSettings(db);
  const outcomes: Outcome[] = [];
  let inARow = 0;
  for (const { name, type, plays } of items) {
    const item = { name, type: type! };
    const latest = new Date(Math.max(...plays!.map(({ watchedAt }) => watchedAt.getTime())));
    const numbered = plays!.some(({ season }) => (season ?? 0) > 0);
    const episodes = new Set(plays!.flatMap(({ episode }) => episode ?? [])).size;
    try {
      const match = await matchName({ ...item, latest: latest.toISOString().slice(0, 10), numbered, episodes }, client, request);
      if (typeof match === 'string') {
        outcomes.push({ ...item, outcome: match });
      } else {
        const { imdb_id: imdbId } = await client.fetchExternalIds(match.type, match.tmdbId, request);
        const held = (imdbId && isImdbId(imdbId)) || (match.type === 'series' && (await findWhole(match, request, client)));
        outcomes.push(held ? { ...item, outcome: 'matched', match } : { ...item, outcome: 'no_imdb_id' });
      }
      inARow = 0;
    } catch (error) {
      outcomes.push({ ...item, outcome: 'not_asked' });
      inARow += 1;
      if (inARow >= params.outside_max_failures_in_row || /HTTP 401$/.test(errorMessage(error))) {
        throw new Error(`TMDB does not answer, so there are no figures: ${errorMessage(error)}`, { cause: error });
      }
    }
  }

  const figures = [`${lines} lines, ${items.length} items, ${leftOut} without a title. Dates: ${form || 'none'}.`];
  for (const type of ['movie', 'series'] as const) {
    const of = outcomes.filter((one) => one.type === type);
    const matched = of.filter((one) => one.outcome === 'matched');
    figures.push(`${KINDS[type]}: ${matched.length} of ${of.length} matched (${percent(matched.length, of.length)})`);
    const other = matched.filter((one) => one.match.type !== type).length;
    if (other) figures.push(`  of them as the other type: ${other}`);
    for (const [miss, why] of Object.entries(MISSES)) {
      const count = of.filter((one) => one.outcome === miss).length;
      if (count) figures.push(`  ${why}: ${count}`);
    }
  }
  const all = outcomes.filter((one) => one.outcome === 'matched');
  figures.push(`all: ${all.length} of ${outcomes.length} matched (${percent(all.length, outcomes.length)})`);

  const sample = [
    '| # | In the file | Read as | Matched to | Year | Type | Wrong? |',
    '|---|---|---|---|---|---|---|',
    ...sampled(all).map(({ name, type, match }, index) =>
      `| ${index + 1} | ${cell(name)} | ${type} | ${cell(match.name)} | ${match.year} | ${match.type} | |`,
    ),
  ].join('\n');
  return { figures, sample: `${sample}\n`, drawn: Math.min(SAMPLE, all.length) };
}
