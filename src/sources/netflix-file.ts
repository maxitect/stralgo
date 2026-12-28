import { z } from 'zod';
import type { ReadItem } from '../db/outside.js';
import { params } from '../engine/params.js';
import { FileRefused, readCsv } from './csv.js';

// The export of a profile's viewing activity, SPEC §4.7: a title and a date. The header and the words inside a title
// are in the profile's language, so the columns are read by their place

const DAY_MS = 86_400_000;
// No profile's history is older than Netflix's streaming
const FIRST_YEAR = 2007;
const MAX_TITLE = 500;

const ORDERS = {
  // Where two orders fit every line, the one listed first is taken: day before month
  'year-month-day': [0, 1, 2],
  'day-month-year': [2, 1, 0],
  'month-day-year': [2, 0, 1],
} as const;

const written = z.string().regex(/^(\d{1,4})([/.-])(\d{1,2})\2(\d{1,4})$/);
type Written = { separator: string; parts: [string, string, string] };

function partsOf(date: string): Written | undefined {
  if (!written.safeParse(date).success) return undefined;
  const separator = /\D/.exec(date)![0];
  return { separator, parts: date.split(separator) as Written['parts'] };
}

/** The shape of a value, which says what was seen and quotes nothing. */
const shapeOf = (value: string) => value.slice(0, 20).replace(/\p{N}/gu, '9').replace(/\p{L}/gu, 'a');

function dayIn({ parts }: Written, order: keyof typeof ORDERS, latest: number): Date | undefined {
  const [year, month, day] = ORDERS[order].map((at) => parts[at]) as [string, string, string];
  if ((year.length !== 4 && (year.length !== 2 || order === 'year-month-day')) || month.length > 2 || day.length > 2) {
    return undefined;
  }
  const full = year.length === 2 ? 2000 + Number(year) : Number(year);
  // Noon UTC
  const at = new Date(Date.UTC(full, Number(month) - 1, Number(day), 12));
  const real = at.getUTCMonth() === Number(month) - 1 && at.getUTCDate() === Number(day);
  return real && full >= FIRST_YEAR && at.getTime() <= latest ? at : undefined;
}

/** The days of the second column, in the one form that every line fits. */
function readDays(values: string[], now: Date): { days: Date[]; form: string } {
  const dates = values.map((value, index) => {
    const found = partsOf(value);
    // The header is row 1
    if (!found) {
      throw new FileRefused(`The second column of row ${index + 2} is not a date: it looks like “${shapeOf(value)}”.`);
    }
    return found;
  });
  const separators = new Set(dates.map(({ separator }) => separator));
  const orders = Object.keys(ORDERS) as (keyof typeof ORDERS)[];
  for (const order of separators.size === 1 ? orders : []) {
    const days = dates.map((date) => dayIn(date, order, now.getTime() + DAY_MS));
    if (days.every((day) => day !== undefined)) return { days, form: `${order} with “${[...separators][0]}”` };
  }
  const shapes = [...new Set(values.map(shapeOf))].slice(0, 3).map((shape) => `“${shape}”`);
  throw new FileRefused(`No one form of date fits every line of the file. The dates look like ${shapes.join(', ')}.`);
}

// The words that, with a number, say which part of a show a line is of
const NUMBERED = [
  'season', 'series', 'part', 'volume', 'chapter', 'book', 'collection',
  'saison', 'partie', 'chapitre', 'livre',
  'temporada', 'parte', 'capítulo', 'volumen', 'libro',
  'staffel', 'teil', 'kapitel', 'band',
  'stagione', 'capitolo',
  'seizoen', 'deel',
  'säsong', 'sæson', 'sesong', 'sezon',
];
// Those that say it alone: a show of one season, so its first
const LIMITED = [
  'limited series', 'miniseries', 'mini-series',
  'miniserie', 'mini-série', 'série limitée', 'serie limitada', 'série limitada', 'minisérie', 'minissérie',
];

const marker = new RegExp(`^(?:(?:${NUMBERED.join('|')})\\s+(\\d{1,4}|[ivx]+)|(${LIMITED.join('|')})|collection)$`, 'iu');

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10 };

const figureOf = (written: string) =>
  /^\d/.test(written)
    ? Number(written)
    : [...written.toLowerCase()].reduce((sum, letter, at, all) => {
        const value = ROMAN[letter]!;
        return value < (ROMAN[all[at + 1]!] ?? 0) ? sum - value : sum + value;
      }, 0);

/** The season a marker says, 0 where it says none. */
function seasonOf(part: string): number {
  const [, figure, limited] = marker.exec(part.trim())!;
  return figure ? figureOf(figure) : limited ? 1 : 0;
}

/** What a line names: a film, or an episode of a show, with the season where the line says it. */
export type Named =
  | { type: 'movie'; name: string }
  | { type: 'series'; name: string; season: number; episode: string };

/** `at` is the number of parts that are the show's name; `rest` is what tells its episodes apart. */
const episodeOf = (parts: string[], at: number, season: number): Named => ({
  type: 'series',
  name: parts.slice(0, at).join(': ').trim(),
  season,
  episode: parts.slice(at).join(': ').trim(),
});

/** What each line names, SPEC §4.7. A title's colons are told apart by the other lines of the file. */
export function nameLines(titles: string[]): Named[] {
  const lines = titles.map((title) => title.split(': '));
  // For each first part, the different endings that follow it and the second parts of its lines
  const groups = new Map<string, { endings: Set<string>; seconds: Set<string>; deep: boolean }>();
  const marked = lines.map((parts) => {
    // Neither the first part, which starts the show's name, nor the last, which is the episode's
    const found = parts.findIndex((part, at) => at > 0 && at < parts.length - 1 && marker.test(part.trim()));
    if (found < 1 && parts.length > 1) {
      const first = parts[0]!.trim();
      const group = groups.get(first) ?? { endings: new Set(), seconds: new Set(), deep: true };
      group.endings.add(parts.slice(1).join(': ').trim());
      group.seconds.add(parts[1]!.trim());
      group.deep &&= parts.length > 2;
      groups.set(first, group);
    }
    return found;
  });

  return lines.map((parts, index) => {
    const at = marked[index]!;
    if (at > 0) return episodeOf(parts, at, seasonOf(parts[at]!));
    const first = parts[0]!.trim();
    const group = parts.length > 1 ? groups.get(first) : undefined;
    // The lines of the same start with other endings than this one
    if (first && group && group.endings.size > params.netflix_show_min_lines) {
      // Where every one of them goes on the same way, the show's name has a colon in it. Not where that part is the
      // show's name again, as of a season that is named after it
      const [second] = group.seconds;
      const longer = group.deep && group.seconds.size === 1 && !second!.toLowerCase().startsWith(first.toLowerCase());
      return episodeOf(parts, longer ? 2 : 1, 0);
    }
    return { type: 'movie', name: parts.join(': ').trim() };
  });
}

/**
 * One item for each show and each film of the file, with its plays. The file gives an episode a name and no number, so
 * each different one of a show is numbered from 1 in the order of its first date: a count, not the episode's own.
 * `form` is the form of the dates, and `lines` the lines read.
 */
export function parseNetflixViewing(text: string, now = new Date()) {
  const [header, ...records] = readCsv(text);
  if (!header) throw new FileRefused('The file is empty.');
  [header, ...records].forEach((record, index) => {
    if (record.length !== 2) {
      const columns = record.length === 1 ? '1 column' : `${record.length} columns`;
      throw new FileRefused(`Row ${index + 1} of the file has ${columns}, not 2, so it is not a viewing activity file.`);
    }
  });
  if (partsOf(header[1]!.trim())) {
    throw new FileRefused('The first row of the file holds a date where the header should be.');
  }
  if (!records.length) return { items: [] as ReadItem[], leftOut: 0, lines: 0, form: '' };

  const { days, form } = readDays(records.map((record) => record[1]!.trim()), now);
  const rows = records.map((record, index) => ({ title: record[0]!.trim(), watchedAt: days[index]! }));
  const long = rows.findIndex(({ title }) => title.length > MAX_TITLE);
  if (long >= 0) throw new FileRefused(`Row ${long + 2} of the file has a title of over ${MAX_TITLE} characters.`);

  // The file is newest first, so among one day's lines the later one was watched earlier
  const named = rows.filter(({ title }) => title).reverse().sort((a, b) => a.watchedAt.getTime() - b.watchedAt.getTime());
  const names = nameLines(named.map(({ title }) => title));

  type Gathered = Pick<ReadItem, 'name' | 'type'> & { plays: NonNullable<ReadItem['plays']>; episodes: Map<string, number> };
  const items = new Map<string, Gathered>();
  names.forEach((line, index) => {
    const key = JSON.stringify([line.type, line.name]);
    const item: Gathered = items.get(key) ?? { name: line.name, type: line.type, plays: [], episodes: new Map() };
    items.set(key, item);
    const { watchedAt } = named[index]!;
    if (line.type === 'movie') {
      item.plays.push({ watchedAt });
      return;
    }
    const episode = item.episodes.get(line.episode) ?? item.episodes.size + 1;
    item.episodes.set(line.episode, episode);
    item.plays.push({ season: line.season, episode, watchedAt });
  });

  return {
    items: [...items.values()].map(({ name, type, plays }): ReadItem => ({ name, type, plays })),
    leftOut: rows.length - named.length,
    lines: rows.length,
    form,
  };
}
