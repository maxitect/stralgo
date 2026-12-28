import { z } from 'zod';
import { FileRefused, readCsv } from './csv.js';

// The export of a member's ratings, SPEC §4.7. Other columns are ignored
const REQUIRED = ['Const', 'Your Rating', 'Date Rated'] as const;
const DAY_MS = 86_400_000;

// `Title Type` as exports have written it: "TV Mini Series", and before that "tvMiniSeries"
const TYPES: Record<string, 'movie' | 'series'> = {
  movie: 'movie',
  tvmovie: 'movie',
  tvspecial: 'movie',
  video: 'movie',
  tvseries: 'series',
  tvminiseries: 'series',
};

const row = z.object({
  Const: z.string().regex(/^tt\d+$/),
  'Your Rating': z.string().regex(/^([1-9]|10)$/).transform(Number),
  // IMDb began in 1990
  'Date Rated': z.iso.date().refine((day) => day >= '1990').transform((day) => new Date(`${day}T00:00:00Z`)),
  Title: z.string().optional(),
  Year: z.string().optional(),
});

/**
 * One item for each film and series of the file, with its rating, dated at the start of its day: an answer given here
 * that day is the later one. `leftOut` counts the rows that are neither, such as episodes and games.
 */
export function parseImdbRatings(text: string, now = new Date()) {
  const [header = [], ...records] = readCsv(text);
  const columns = header.map((name) => name.trim());
  const placeOf = new Map(columns.map((name, at) => [name, at]));
  const missing = REQUIRED.find((name) => !placeOf.has(name));
  if (missing) throw new FileRefused(`The file has no column “${missing}”, so it is not an export of IMDb ratings.`);

  let leftOut = 0;
  const items = records.flatMap((record, index) => {
    const field = (name: string) => record[placeOf.get(name) ?? -1];
    const written = field('Title Type')?.trim();
    const type = TYPES[written?.toLowerCase().replaceAll(/[^a-z]/g, '') ?? ''];
    if (written && !type) {
      leftOut += 1;
      return [];
    }
    const parsed = row.safeParse(Object.fromEntries(Object.keys(row.shape).map((name) => [name, field(name)])));
    // The header is row 1
    const where = `Row ${index + 2} of the file`;
    if (!parsed.success) {
      throw new FileRefused(`${where} has no valid “${String(parsed.error.issues[0]!.path[0])}”.`);
    }
    const { Const: imdbId, 'Your Rating': rating, 'Date Rated': ratedAt, Title, Year } = parsed.data;
    if (ratedAt.getTime() > now.getTime() + DAY_MS) throw new FileRefused(`${where} is rated on a day that is still to come.`);
    const year = Year && /^\d{4}$/.test(Year) ? Number(Year) : null;
    return [{ imdbId, name: Title || imdbId, year, type: type ?? null, rating: { rating, ratedAt } }];
  });

  // A title named twice is one title, with the later rating
  const byId = new Map(
    items.toSorted((a, b) => a.rating.ratedAt.getTime() - b.rating.ratedAt.getTime()).map((item) => [item.imdbId, item]),
  );
  return { items: [...byId.values()], leftOut };
}
