import { versionAnswers } from '../backtest/versions.js';
import { loadSettings } from '../db/settings.js';
import { addVersionRun, readVersionAnswers } from '../db/versions.js';
import { activeViewers } from '../db/labels.js';
import { localDate } from '../day.js';
import { withSettings } from '../backtest/compare.js';
import { type TasteOf, type Version, type VersionName, versions } from '../engine/scales.js';
import { onlyOneSide } from '../engine/versions.js';
import { servingRows } from '../api/serving-rows.js';
import { loadDay } from './rebuild.js';

const names = Object.keys(versions) as VersionName[];

export function parseVersionArgs([name = 'standard', ...rest]: string[]): VersionName {
  if (rest.length || !Object.hasOwn(versions, name)) throw new Error(`Usage: versions [${names.join('|')}]`);
  return name as VersionName;
}

type Options = { now?: Date; timezone?: string; curator?: Parameters<typeof loadDay>[2]; tasteOf?: TasteOf };

/**
 * Builds the rows of the served engine and of a version of it from one reading of the day, and stores the titles only
 * one of the two puts first, to be asked about (SPEC §9.7). It writes no recommendation run, so the version is never
 * served. With `engine` there is no title to ask about, which ends the asking.
 */
export async function compareVersions(version: VersionName, { now = new Date(), timezone, curator, tasteOf }: Options = {}) {
  // Both given, nothing is read: a caller with no configuration file has them
  const settings = timezone && curator ? undefined : await loadSettings();
  const zone = timezone ?? settings!.timezone;
  const day = await loadDay(localDate(zone, now), zone, curator ?? settings!.curator);
  const present = day.assemble();
  const made: Version = tasteOf ? { taste: tasteOf } : versions[version];
  // Put back when it returns or throws: a rebuild runs in the same process
  const other = withSettings(made.settings ?? {}, () => day.assemble(made));
  const found = day.viewers.flatMap(({ id, slug }) =>
    onlyOneSide(present, other, servingRows(slug)).map((one) => ({ viewerId: id, ...one })),
  );
  await addVersionRun(version, found);
  const counts = day.viewers.map(({ id }, index) => `${found.filter((one) => one.viewerId === id).length} for viewer-${index + 1}`);
  console.log(`versions ${version}: ${counts.join(', ')} to ask about`);
  return { rowsRead: day.candidates.length, rowsWritten: found.length };
}

/** Prints the share of yes by version and viewer. It names no title. */
export async function reportVersions(): Promise<string> {
  const viewers = await activeViewers();
  return versionAnswers(viewers, await readVersionAnswers(viewers.map(({ id }) => id)));
}
