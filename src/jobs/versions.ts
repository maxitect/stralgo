import { versionAnswers } from '../backtest/versions.js';
import { loadSettings } from '../db/settings.js';
import { readVersionAnswers } from '../db/versions.js';
import { activeViewers } from '../db/labels.js';
import { localDate } from '../day.js';
import { learnerEnv } from '../env.js';
import { health } from '../sources/learner.js';
import { failsCheck, stopAsking, tabpfnVerdict } from './learner-machine.js';
import { withAskingLearner } from './learner-replies.js';
import { nextComparison } from './strategy-results.js';
import { withSettings } from '../backtest/compare.js';
import { type TasteOf, type Version, type VersionName, versions } from '../engine/scales.js';
import { onlyOneSide } from '../engine/versions.js';
import { servingRows } from '../api/serving-rows.js';
import { loadDay } from './rebuild.js';
import type { HouseholdDb } from '../db/index.js';

const names = Object.keys(versions) as VersionName[];

export function parseVersionArgs([name = 'standard', ...rest]: string[]): VersionName {
  if (rest.length || !Object.hasOwn(versions, name)) throw new Error(`Usage: versions [${names.join('|')}]`);
  return name as VersionName;
}

/** A chain is close, and no call to the learner service may hold it up. */
export class ChainClose extends Error {}

type Options = { due?: () => Promise<boolean>; now?: Date; timezone?: string; curator?: Parameters<typeof loadDay>[3]; tasteOf?: TasteOf };

/** The rows with the learner of the service: they are built once to learn what to ask, and again with the replies. */
async function askedOfService<T>(
  db: HouseholdDb,
  vectors: ReadonlyMap<string, ArrayLike<number>>,
  assembled: (version: Version) => T,
  due: () => Promise<boolean>,
): Promise<T> {
  const verdict = await tabpfnVerdict();
  // The catalogue may have outgrown the machine since its check
  if (failsCheck(verdict)) await stopAsking('tabpfn');
  if (verdict.state !== 'can run') throw new Error(verdict.said);
  if (await due()) throw new ChainClose('a chain is close');
  const service = await health(learnerEnv().LEARNER_URL!);
  return withAskingLearner(service, vectors, async (learner) => {
    assembled(learner.recording);
    await learner.fetch({
      before: async () => {
        if (await due()) throw new ChainClose('a chain is close');
      },
    });
    return assembled(learner.reading);
  });
}

/**
 * Builds the rows of the served engine and of a version of it from one reading of the day, and stores the titles only
 * one of the two puts first, to be asked about (SPEC §9.7). It writes no recommendation run, so the version is never
 * served. With `engine` there is no title to ask about, which ends the asking.
 */
export async function compareVersions(db: HouseholdDb, version: VersionName, { now = new Date(), timezone, curator, tasteOf, due = async () => false }: Options = {}) {
  // Both given, nothing is read: a caller with no configuration file has them
  const settings = timezone && curator ? undefined : await loadSettings(db);
  const zone = timezone ?? settings!.timezone;
  const day = await loadDay(db, localDate(zone, now), zone, curator ?? settings!.curator);
  const present = day.assemble();
  const made: Version = tasteOf ? { taste: tasteOf } : versions[version];
  // Put back when it returns or throws: a rebuild runs in the same process
  const assembled = (one: Version) => withSettings(one.settings ?? {}, () => day.assemble(one));
  const other = version === 'tabpfn' && !tasteOf ? await askedOfService(db, day.vectors, assembled, due) : assembled(made);
  const found = day.viewers.flatMap(({ id, slug }) =>
    onlyOneSide(present, other, servingRows(slug)).map((one) => ({ viewerId: id, ...one })),
  );
  await nextComparison(db, version, found);
  const counts = day.viewers.map(({ id }, index) => `${found.filter((one) => one.viewerId === id).length} for viewer-${index + 1}`);
  console.log(`versions ${version}: ${counts.join(', ')} to ask about`);
  return { rowsRead: day.candidates.length, rowsWritten: found.length };
}

/** Prints the share of yes by version and viewer. It names no title. */
export async function reportVersions(db: HouseholdDb): Promise<string> {
  const viewers = await activeViewers(db);
  return versionAnswers(viewers, await readVersionAnswers(db, viewers.map(({ id }) => id)));
}
