import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import type { ReadItem } from '../db/outside.js';
import { FileRefused, readCsv } from './csv.js';

// Letterboxd (SPEC §4.7): a member's public feed, and the files of their export
const TIMEOUT_MS = 30_000;
const MAX_FEED = 2 * 1024 * 1024;
const DAY_MS = 86_400_000;

// People log what they saw long ago; a day before there were films is a mistake, and PostgreSQL has no year 0
const day = z.iso.date().refine((value) => value >= '1888');
// A day may have begun elsewhere before it does in UTC
const toCome = (on: string, now: Date) => Date.parse(on) > now.getTime() + DAY_MS;
// The name is indexed, and PostgreSQL limits how long an indexed value may be
const filmName = z.string().trim().min(1).max(500);

interface Log {
  name: string;
  year: number | null;
  tmdbId?: number;
  watched?: string;
  rated?: { stars: number; on: string };
}

/** One item for each film, with every day it was watched and the latest rating: a later one of the same day wins. */
function itemsOf(logs: Log[]): ReadItem[] {
  const films = new Map<string, ReadItem>();
  for (const { name, year, tmdbId, watched, rated } of logs) {
    const key = JSON.stringify(tmdbId ?? [name, year]);
    const film = films.get(key) ?? { name, year, type: 'movie' as const, tmdbId, plays: [] };
    films.set(key, film);
    if (watched) film.plays!.push({ watchedAt: new Date(`${watched}T12:00:00Z`) });
    // Dated at the start of its day, as IMDb's: an answer given here that day is the later one
    const rating = rated && { rating: rated.stars * 2, ratedAt: new Date(`${rated.on}T00:00:00Z`) };
    if (rating && (!film.rating || rating.ratedAt >= film.rating.ratedAt)) film.rating = rating;
  }
  return [...films.values()];
}

// Half a star to five
const stars = z.coerce.number().min(0.5).max(5).multipleOf(0.5);
const yearOf = (written = '') => (/^\d{4}$/.test(written.trim()) ? Number(written) : null);

// The elements of a film's entry. Others, such as the review and the like, are not read
const entry = z.object({
  'letterboxd:filmTitle': filmName,
  'letterboxd:filmYear': z.string().optional(),
  'letterboxd:watchedDate': day,
  'letterboxd:memberRating': stars.optional(),
  'tmdb:movieId': z.coerce.number().pipe(z.int32().positive()).optional(),
});

const feed = z.object({
  rss: z.object({
    // A channel with no entry is read as a string
    channel: z.union([z.literal(''), z.object({ item: z.array(z.unknown()).default([]) })]),
  }),
});

const parser = new XMLParser({
  parseTagValue: false,
  htmlEntities: true,
  // The least the parser takes, for a document type that `declaresType` does not see
  processEntities: { maxEntityCount: 1, maxEntitySize: 1 },
  isArray: (_name, path) => path === 'rss.channel.item',
});

// A feed declares no document type, and one could declare entities. A review may name one
const declaresType = (body: string) =>
  /<!DOCTYPE/i.test(body.replace(/<!--[^]*?(?:-->|$)|<!\[CDATA\[[^]*?(?:\]\]>|$)/g, ''));

/**
 * The film logs of a feed, one item for each film, or null for what is no feed. An entry that is no film log, such as
 * a list, or of a day still to come, is left out.
 */
export function parseFeed(body: string, now = new Date()): ReadItem[] | null {
  if (declaresType(body)) return null;
  let parsed;
  try {
    parsed = feed.safeParse(parser.parse(body));
  } catch {
    return null;
  }
  if (!parsed.success) return null;
  const { channel } = parsed.data.rss;
  const logs = (channel === '' ? [] : channel.item).flatMap((item): Log[] => {
    const read = entry.safeParse(item);
    if (!read.success) return [];
    const watched = read.data['letterboxd:watchedDate'];
    if (toCome(watched, now)) return [];
    const rating = read.data['letterboxd:memberRating'];
    return [
      {
        name: read.data['letterboxd:filmTitle'],
        year: yearOf(read.data['letterboxd:filmYear']),
        tmdbId: read.data['tmdb:movieId'],
        watched,
        rated: rating === undefined ? undefined : { stars: rating, on: watched },
      },
    ];
  });
  // The feed has the newest first
  return itemsOf(logs.reverse());
}

async function textWithin(response: Response, limit: number): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Asks for a member's feed, with a plain name and no cookie. Anything but a feed is a refusal, with its status alone, a
 * redirect too: no other address is asked.
 * An error names neither the member nor the address: errors are logged.
 */
export async function fetchFeed(name: string): Promise<{ items: ReadItem[] } | { refused: number }> {
  let status: number;
  let body: string | null;
  try {
    const response = await fetch(`https://letterboxd.com/${encodeURIComponent(name.toLowerCase())}/rss/`, {
      redirect: 'manual',
      headers: { 'user-agent': 'stralgo' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    body = response.ok ? await textWithin(response, MAX_FEED) : null;
    if (!response.ok) await response.body?.cancel();
  } catch {
    throw new Error('Letterboxd did not answer');
  }
  const items = body === null ? null : parseFeed(body);
  return items ? { items } : { refused: status };
}

const rows = {
  Name: filmName,
  Year: z.string(),
};
const csvStars = z.literal('').transform(() => undefined).or(stars);

/**
 * The files of the export that are read, each with the columns it is known by. The export names them; only the name
 * tells `watched.csv` from the watchlist and the likes, which have the same header.
 */
const DIARY = z.object({ ...rows, 'Watched Date': day, Rating: csvStars });
const RATINGS = z.object({ ...rows, Date: day, Rating: stars });
const WATCHED = z.object({ ...rows, Date: day });

// As it is, or as a second download or a copy is named
const WATCHED_NAME = /^watched(?:[ -]?(?:\(\d+\)|\d+|copy))?\.csv$/i;

const NOT_ONE = 'This is none of diary.csv, ratings.csv and watched.csv of a Letterboxd export.';

function kindOf(columns: Set<string>, fileName: string) {
  if (!['Date', 'Name', 'Year', 'Letterboxd URI'].every((column) => columns.has(column))) return null;
  // reviews.csv has the diary's columns and the review
  if (columns.has('Review')) return null;
  if (columns.has('Watched Date')) return columns.has('Rating') ? ('diary' as const) : null;
  if (columns.has('Rating')) return 'ratings' as const;
  return WATCHED_NAME.test(fileName) ? ('watched' as const) : null;
}

/** One item for each film of `diary.csv`, `ratings.csv` or `watched.csv`, known by its name and year alone. */
export function parseLetterboxdFile(text: string, fileName: string, now = new Date()) {
  const [header = [], ...records] = readCsv(text);
  const placeOf = new Map(header.map((name, at) => [name.trim(), at]));
  const kind = kindOf(new Set(placeOf.keys()), fileName);
  if (!kind) {
    const same = placeOf.has('Letterboxd URI') && !placeOf.has('Rating');
    throw new FileRefused(same ? `${NOT_ONE} Keep the name watched.csv for the watched films.` : NOT_ONE);
  }
  const schema = { diary: DIARY, ratings: RATINGS, watched: WATCHED }[kind];

  const logs = records.map((record, index): Log => {
    // The header is row 1
    const where = `Row ${index + 2} of the file`;
    const parsed = schema.safeParse(Object.fromEntries(Object.keys(schema.shape).map((name) => [name, record[placeOf.get(name)!]])));
    if (!parsed.success) throw new FileRefused(`${where} has no valid “${String(parsed.error.issues[0]!.path[0])}”.`);
    const row: { Name: string; Year: string; Date?: string; 'Watched Date'?: string; Rating?: number } = parsed.data;
    const on = row['Watched Date'] ?? row.Date!;
    if (toCome(on, now)) throw new FileRefused(`${where} has a day that is still to come.`);
    return {
      name: row.Name,
      year: yearOf(row.Year),
      watched: kind === 'ratings' ? undefined : on,
      rated: row.Rating === undefined ? undefined : { stars: row.Rating, on },
    };
  });
  // The export has the oldest first
  return { items: itemsOf(logs), leftOut: 0 };
}
