import { and, eq, inArray, notExists, type SQL, sql } from 'drizzle-orm';
import { firstReleaseRegions } from './households.js';
import { FIRST_HOUSEHOLD, getDb, type HouseholdDb, type Queries } from './index.js';
import { titleHomeReleases, titles } from './schema/index.js';

type Regions = readonly string[];

const sameRegions = (one: Regions, other: Regions) => one.toSorted().join() === other.toSorted().join();

const inRegions = (regions: Regions) =>
  and(eq(titleHomeReleases.titleId, titles.imdbId), inArray(titleHomeReleases.countryCode, [...regions]));

/**
 * When the film of a query over `titles` came out at home for the household: the earliest release in its release regions
 * (SPEC §6.1). A film whose releases by country were not read yet has the one date that was stored before, which goes by
 * the first household's regions. It is a date for a household with the same ones, and none for any other.
 */
export async function homeRelease(db: HouseholdDb, regions: Regions): Promise<SQL<string | null>> {
  const asTheFirst = db.household === FIRST_HOUSEHOLD || sameRegions(regions, await firstReleaseRegions());
  return sql<string | null>`case
    when ${titles.homeReleasesReadAt} is null then ${asTheFirst ? titles.homeReleaseDate : sql`null::date`}
    else (select min(${titleHomeReleases.releasedOn}) from ${titleHomeReleases} where ${inRegions(regions)}) end`;
}

/** Whether the film of a query over `titles` has no home release in any of the regions. */
export const withoutHomeRelease = (regions: Regions) =>
  notExists(getDb().select({ one: sql`1` }).from(titleHomeReleases).where(inRegions(regions)));

/** Replaces the film's releases by country within the caller's transaction, which dates the reading. */
export async function writeHomeReleases(
  tx: Queries,
  titleId: string,
  releases: readonly Pick<typeof titleHomeReleases.$inferInsert, 'countryCode' | 'releasedOn'>[],
) {
  await tx.delete(titleHomeReleases).where(eq(titleHomeReleases.titleId, titleId));
  if (releases.length) await tx.insert(titleHomeReleases).values(releases.map((release) => ({ ...release, titleId })));
}
