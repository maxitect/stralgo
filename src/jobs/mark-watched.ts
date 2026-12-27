import { latestJobRuns, withJobRun } from '../db/job-run.js';
import { stremioKey, UNREADABLE_KEY } from '../db/stremio-connection.js';
import {
  insertMark,
  noteMarkSwitch,
  readMarkSwitch,
  readSeenFilms,
  readStandingMarks,
  readStoredItems,
  updateMark,
} from '../db/stremio-marks.js';
import { hasPlayed } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import { fetchLibrary, newFilmItem, type RawLibraryItem, readLibraryItem, writeLibraryItem } from '../sources/stremio.js';
import { compareWithStored } from './compare-library.js';
import { isImdbId, type LibraryRow, toLibraryRow } from './library-row.js';
import { hasProgress, isMarkedItem, isMarkTime } from './own-marks.js';

const JOB = 'mark-watched';

export function parseMarkArgs(args: string[]) {
  const unknown = args.find((arg) => arg !== '--dry-run' && arg !== '--earlier');
  if (unknown) throw new Error('Usage: mark-watched [--dry-run] [--earlier]');
  return { dryRun: args.includes('--dry-run'), earlier: args.includes('--earlier') };
}

const stremioCalls = { fetch: fetchLibrary, read: readLibraryItem, write: writeLibraryItem };
type Stremio = typeof stremioCalls;

type Mark = Awaited<ReturnType<typeof readStandingMarks>>[number];
type Film = Awaited<ReturnType<typeof readSeenFilms>>[number];

/** A film that is not watched in Stremio and holds no play: the only kind that is ever marked. */
const markable = (row: LibraryRow) =>
  row.stremioType === 'movie' && !!row.ctime && row.timesWatched === 0 && !row.watched && !hasProgress(row);

const stillMarked = (row: LibraryRow, mark: Mark) =>
  row.timesWatched === 1 && !hasProgress(row) && isMarkTime(row.lastWatched, mark);

/** What there is to do, as far as the database can say: nothing is asked of Stremio when it is nothing. */
async function plan(since: Date | undefined, earlier: boolean) {
  const seen = await readSeenFilms();
  const standing = new Map((await readStandingMarks()).map((mark) => [mark.titleId, mark]));
  const seenIds = new Set(seen.map(({ titleId }) => titleId));
  const stored = await readStoredItems([...seenIds, ...standing.keys()]);
  // Watched or played by the household, as far as the last `sync` saw: there is nothing to mark or to take back
  const played = (titleId: string) => {
    const item = stored.get(titleId);
    return !!item && hasPlayed(item);
  };

  const send = seen.filter(({ titleId, answeredAt }) => {
    const mark = standing.get(titleId);
    if (mark?.sentAt || !isImdbId(titleId) || played(titleId)) return false;
    // A mark that was set out to be made is seen through, whenever its answer was given
    return !!mark || earlier || (!!since && answeredAt >= since);
  });
  const takeBack = [...standing.values()].filter(({ titleId }) => !seenIds.has(titleId) && !played(titleId));
  return { send, takeBack, standing, stored };
}

/**
 * Marks in Stremio what was answered as seen, and takes back a mark whose answer is gone (SPEC §4.4). The one job that
 * writes to the account. `--dry-run` reads and prints, and writes nothing.
 */
export async function markWatched(
  enabled: boolean,
  { dryRun = false, earlier = false }: Partial<ReturnType<typeof parseMarkArgs>> = {},
  stremio: Stremio = stremioCalls,
  now: () => Date = () => new Date(),
): Promise<void> {
  const since = dryRun ? await readMarkSwitch() : await noteMarkSwitch(enabled, now());
  if (!enabled && !dryRun) {
    if (earlier) console.log('mark-watched: switched off (stremioMarks.enabled), nothing is written');
    return;
  }
  const work = await plan(since, earlier);
  if (!work.send.length && !work.takeBack.length) {
    if (dryRun || earlier) console.log('mark-watched: nothing to do');
    // Nothing waits any more for the run that failed
    if (!dryRun && (await latestJobRuns([JOB]))[0]?.outcome === 'failed') await withJobRun(JOB, async () => ({ rowsRead: 0 }));
    return;
  }
  if (!dryRun) return withJobRun(JOB, () => run(work, stremio, now, false));
  await run(work, stremio, now, true);
  if (!enabled) console.log('mark-watched: switched off (stremioMarks.enabled), so a run would write none of it');
}

async function run(
  { send, takeBack, standing, stored }: Awaited<ReturnType<typeof plan>>,
  stremio: Stremio,
  now: () => Date,
  dryRun: boolean,
) {
  const held = await stremioKey();
  if (held.key === null) {
    throw new Error(held.unreadable ? `${UNREADABLE_KEY}: connect Stremio again` : 'Stremio is not connected');
  }
  const { key } = held;
  const library = await stremio.fetch(key);
  const account = await compareWithStored(library);
  if (account.shared < account.stored * params.stremio_same_library_share) {
    throw new Error('The library read is not the one that is stored, so it may be another account’s: nothing written');
  }
  const found = new Map(library.map((item) => [item._id, toLibraryRow(item)]));

  let written = 0;
  let failed = 0;
  let skipped = 0;
  let left = 0;
  let wouldWrite = 0;

  /** One write, within the limit of the run. A failure leaves the item for the next run. */
  async function attempt(titleId: string, write: () => Promise<boolean>) {
    if (written + failed >= params.stremio_marks_per_run || failed >= params.stremio_marks_max_failures) {
      left += 1;
      return;
    }
    try {
      if (await write()) written += 1;
      else skipped += 1;
    } catch (error) {
      failed += 1;
      console.error(`mark-watched: ${titleId} was not written: ${errorMessage(error)}`);
    }
  }

  /** Never to another account than the one that was read. */
  async function put(item: RawLibraryItem, at: Date) {
    if ((await stremioKey()).key !== key) throw new Error('The Stremio key was changed during the run');
    await stremio.write(key, { ...item, _mtime: at.toISOString() });
  }

  async function mark(film: Film, standingMark: Mark | undefined): Promise<boolean> {
    const current = await stremio.read(key, film.titleId);
    const row = current && toLibraryRow(current.item);
    // Gone since the library was read, or never read back: a new item would replace one that exists
    if (!row && (found.has(film.titleId) || stored.has(film.titleId))) return false;
    if (row && !markable(row)) return false;

    const at = now();
    // A mark set out to be made keeps its times, so that one that did arrive is still recognised
    const values = {
      itemCtime: row?.ctime ?? standingMark?.itemCtime ?? at,
      created: !row,
      previousWatched: row?.lastWatched ?? null,
    };
    const intent = standingMark ?? (await insertMark({ titleId: film.titleId, markedAt: at, ...values }));
    if (standingMark) await updateMark(intent.id, values);

    const item = current?.raw ?? newFilmItem(film.titleId, film.name, values.itemCtime);
    await put(
      { ...item, state: { ...item.state, timesWatched: 1, timeOffset: 0, lastWatched: intent.markedAt.toISOString() } },
      at,
    );
    await updateMark(intent.id, { sentAt: now() });
    return true;
  }

  async function unmark(standingMark: Mark): Promise<boolean> {
    const current = await stremio.read(key, standingMark.titleId);
    if (!current) return false;
    const row = toLibraryRow(current.item);
    if (!isMarkedItem(row, standingMark) || !stillMarked(row, standingMark)) return false;
    await put(
      {
        ...current.raw,
        state: {
          ...current.raw.state,
          timesWatched: 0,
          lastWatched: standingMark.previousWatched?.toISOString() ?? null,
        },
      },
      now(),
    );
    await updateMark(standingMark.id, { takenBackAt: now() });
    return true;
  }

  for (const film of send) {
    const row = found.get(film.titleId);
    const standingMark = standing.get(film.titleId);
    // It arrived, and the run ended before it could say so
    if (row && standingMark && isMarkedItem(row, standingMark) && isMarkTime(row.lastWatched, standingMark)) {
      if (!dryRun) await updateMark(standingMark.id, { sentAt: now() });
    } else if (row ? !markable(row) : stored.has(film.titleId)) {
      skipped += 1;
    } else if (dryRun) {
      wouldWrite += 1;
      console.log(`mark-watched: would mark ${film.titleId} ${film.name}${row ? '' : ' (not in the library)'}`);
    } else {
      await attempt(film.titleId, () => mark(film, standingMark));
    }
  }

  for (const standingMark of takeBack) {
    const row = found.get(standingMark.titleId);
    const ours = !!row && isMarkedItem(row, standingMark) && stillMarked(row, standingMark);
    if (ours && dryRun) {
      wouldWrite += 1;
      console.log(`mark-watched: would take back the mark of ${standingMark.titleId}`);
    } else if (ours) {
      await attempt(standingMark.titleId, () => unmark(standingMark));
    } else if (!dryRun && (row ? isMarkedItem(row, standingMark) && row.timesWatched === 0 : !standingMark.sentAt)) {
      // It never arrived, or was removed in Stremio: there is nothing of ours to take back
      await updateMark(standingMark.id, { takenBackAt: now() });
    } else {
      skipped += 1;
    }
  }

  console.log(
    dryRun
      ? `mark-watched: a dry run, nothing written: ${wouldWrite} to write, at most ${params.stremio_marks_per_run} a run, ${skipped} left alone`
      : `mark-watched: ${written} written, ${failed} failed, ${skipped} left alone, ${left} left for another run`,
  );
  if (failed) throw new Error(`${failed} of the marks could not be written and wait for the next run`);
  return { rowsRead: send.length + takeBack.length, rowsWritten: written, rowsSkipped: skipped };
}
