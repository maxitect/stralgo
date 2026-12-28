import { and, eq, inArray } from 'drizzle-orm';
import { getDb } from './index.js';
import { titles, titleYears } from './schema/index.js';

/** SPEC §8.3: "2011–2023", "2011–" while it runs, and one year where it began and ended in it. */
export const spanOf = ({ startYear, endYear }: Pick<typeof titleYears.$inferSelect, 'startYear' | 'endYear'>) =>
  endYear === startYear ? `${startYear}` : `${startYear}–${endYear ?? ''}`;

/** The span of each series that IMDb gives one, by IMDb id. A film has its release year alone. */
export async function readSpans(titleIds: string[]) {
  const found = await getDb()
    .select({ titleId: titleYears.titleId, startYear: titleYears.startYear, endYear: titleYears.endYear })
    .from(titleYears)
    .innerJoin(titles, eq(titles.imdbId, titleYears.titleId))
    .where(and(inArray(titleYears.titleId, titleIds), eq(titles.type, 'series')));
  return new Map(found.map((years) => [years.titleId, spanOf(years)]));
}
