import { lastSyncProblem } from '../api/status-jobs.js';
import { latestJobRuns, withJobRun } from '../db/job-run.js';
import { requestJob } from '../db/job-requests.js';
import type { stremioSwitches } from '../db/settings.js';
import { stremioKey, UNREADABLE_KEY } from '../db/stremio-connection.js';
import { announce, readAnnouncement, readJustAnswered, startSending, startsAt } from '../db/stremio-likes.js';
import {
  insertMark,
  noteMarkSwitch,
  readMarkSwitch,
  readSeenFilms,
  readStandingMarks,
  readStoredItems,
  readTitleMarks,
  updateMark,
} from '../db/stremio-marks.js';
import { readSourceTitles } from '../db/outside.js';
import {
  failCounts,
  insertRewrite,
  readDecisions,
  readReplacement,
  readRewrites,
  saveCounts,
  saveDecision,
} from '../db/stremio-replacement.js';
import { hasPlayed } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import {
  fetchLibrary,
  KEY_REFUSED,
  newFilmItem,
  type RawLibraryItem,
  readLibraryItem,
  writeLibraryItem,
} from '../sources/stremio.js';
import { compareWithStored } from './compare-library.js';
import { isImdbId, type LibraryRow, toLibraryRow } from './library-row.js';
import { hasProgress, isMarkedItem, isMarkTime, withoutOwnMarks } from './own-marks.js';
import { changeOf, mayBeAnothers, planReplacement, replacedKinds } from './replace.js';
import { decide, type Like, planLikes, sendLike, stremioLikeCalls } from './send-likes.js';
import type { HouseholdDb } from '../db/index.js';

const JOB = 'mark-watched';

export function parseMarkArgs(args: string[]) {
  // `--later` marks the run that follows one which left something, so that answers do not move it
  // `--count` says what _stralgo's answers replace what is in Stremio_ would change, and writes nothing there
  const unknown = args.find((arg) => !['--dry-run', '--earlier', '--later', '--count'].includes(arg));
  if (unknown) throw new Error('Usage: mark-watched [--dry-run] [--earlier]');
  return {
    dryRun: args.includes('--dry-run'),
    earlier: args.includes('--earlier'),
    later: args.includes('--later'),
    ...(args.includes('--count') && { count: true }),
  };
}

const stremioCalls = { fetch: fetchLibrary, read: readLibraryItem, write: writeLibraryItem, likes: stremioLikeCalls };
type Stremio = typeof stremioCalls;
export type Switches = () => ReturnType<typeof stremioSwitches>;

type Mark = Awaited<ReturnType<typeof readStandingMarks>>[number];
type Film = Awaited<ReturnType<typeof readSeenFilms>>[number];

/** A film that is not watched in Stremio and holds no play: the only kind that is ever marked. */
const markable = (row: LibraryRow) =>
  row.stremioType === 'movie' && !!row.ctime && row.timesWatched === 0 && !row.watched && !hasProgress(row);

const stillMarked = (row: LibraryRow, mark: Mark) =>
  isMarkedItem(row, mark) && row.timesWatched === 1 && !hasProgress(row) && isMarkTime(row.lastWatched, mark);

/** What there is to do, as far as the database can say: nothing is asked of Stremio when it is nothing. */
export async function planMarks(db: HouseholdDb, since: Date | undefined, earlier: boolean) {
  const seen = await readSeenFilms(db);
  const standing = new Map((await readStandingMarks(db)).map((mark) => [mark.titleId, mark]));
  const seenIds = new Set(seen.map(({ titleId }) => titleId));
  const stored = await readStoredItems(db, [...seenIds, ...standing.keys()]);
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
  // One that was tried before comes last, so that a few that are always refused do not hold up the rest
  send.sort((a, b) => Number(standing.has(a.titleId)) - Number(standing.has(b.titleId)));
  // Where a source wrote the answer, what was marked before stays: taking it away would be sending what it says
  const fromSource = await readSourceTitles(db);
  const takeBack = [...standing.values()].filter(
    ({ titleId }) => !seenIds.has(titleId) && !played(titleId) && !fromSource.has(titleId),
  );
  return { send, takeBack, standing, stored };
}

const NOTHING = { send: [], takeBack: [], standing: new Map<string, Mark>(), stored: new Map() } satisfies Awaited<
  ReturnType<typeof planMarks>
>;

const after = (at: Date, seconds: number) => new Date(at.getTime() + seconds * 1000);

/**
 * Tells Stremio what was answered (SPEC §4.4): films answered as seen are marked as watched, liked and loved titles get
 * that status, and both are taken back with their answers. The one job that writes to the account. `--dry-run` reads
 * and prints, and writes nothing. `--earlier` is _Start now_.
 */
export async function markWatched(
  db: HouseholdDb,
  switches: Switches,
  { dryRun = false, earlier = false, later = false, count = false }: Partial<ReturnType<typeof parseMarkArgs>> = {},
  stremio: Stremio = stremioCalls,
  now: () => Date = () => new Date(),
): Promise<void> {
  if (count) return countReplacement(db, switches, stremio, now);
  const { marks, likes } = await switches();
  const at = now();
  const since = dryRun ? await readMarkSwitch(db) : await noteMarkSwitch(db, marks.on, at);
  if (!dryRun && !marks.on && !likes.on) {
    if (earlier) console.log('mark-watched: switched off, nothing is written');
    return;
  }

  // No key, or one that Stremio refused: nothing is announced, and nothing is asked for again (SPEC §8.3)
  const connected = (await stremioKey(db)).key !== null && (await lastSyncProblem(db)) !== 'key';
  // Nor is the day given up for an instance with nothing to send, or nowhere to send it
  if (!dryRun && earlier) {
    if (marks.on && connected) await startSending(db, at);
  }
  // What a person switched on in the app is not announced: the page said what it does
  else if (!dryRun && connected && marks.on && marks.by !== 'app') await announce(db, at);
  const announced = await readAnnouncement(db);
  const started = !!announced && startsAt(announced) <= at;
  // Before the day is over only the answers given since, and only where `config.json` says so. What was switched on in
  // the app waits for a day that runs already: switched off and on again, it is no _Start now_
  const all = earlier || started || (marks.by === 'app' && !announced) || (dryRun && marks.by !== 'file');

  const replaced = replacedKinds(await readReplacement(db), { marks, likes });
  const planned = dryRun || (marks.on && (all || marks.by === 'file')) ? await planMarks(db, since, all) : NOTHING;
  // Replacing is for everything, so it waits for a day that runs as the earlier answers do
  const over = await planReplacement(db, { marks: replaced.marks && all, likes: replaced.likes }, await readDecisions(db), at);
  // What the marks themselves are about is theirs: the next run sees to the rest of it
  const taken = new Set([...planned.send, ...planned.takeBack].map(({ titleId }) => titleId));
  const work = {
    marks: planned,
    rewrites: over.marks.filter(({ titleId }) => !taken.has(titleId)),
    // Also a dry run asks Stremio about a title only while likes are on
    likes: likes.on ? await planLikes(db, over.likes) : [],
  };
  // The run asked for by these answers waits for _Undo_, and this one leaves them to it
  if (later) {
    const fresh = await readJustAnswered(db, at);
    const settled = ({ titleId }: { titleId: string }) => !fresh.has(titleId);
    const { send, takeBack } = work.marks;
    work.marks = { ...work.marks, send: send.filter(settled), takeBack: takeBack.filter(settled) };
    work.likes = work.likes.filter(settled);
    work.rewrites = work.rewrites.filter(settled);
  }
  // The answers that move a waiting run would leave the day unwatched
  if (!dryRun && marks.on && announced && !started) await requestJob(db, JOB, '--later', startsAt(announced));

  if (!work.marks.send.length && !work.marks.takeBack.length && !work.rewrites.length && !work.likes.length) {
    if (dryRun || earlier) console.log('mark-watched: nothing to do');
    // Nothing waits any more for the run that failed
    if (!dryRun && (await latestJobRuns(db, [JOB]))[0]?.outcome === 'failed') await withJobRun(db, JOB, async () => ({ rowsRead: 0 }));
    return;
  }
  if (!dryRun) {
    return withJobRun(db, JOB, async () => {
      try {
        return await run(db, work, switches, stremio, now, false);
      } catch (error) {
        // An outage is tried again, a refused key waits to be connected
        if (connected && !errorMessage(error).startsWith(KEY_REFUSED)) {
          await requestJob(db, JOB, '--later', after(now(), params.stremio_retry_minutes * 60));
        }
        throw error;
      }
    });
  }
  await run(db, work, switches, stremio, now, true);
  if (!marks.on) console.log('mark-watched: marks are switched off, so a run would write none of them');
}

/** The account's library, or nothing: a key that is missing, or another account's, stops a run here. */
async function readAccount(db: HouseholdDb, stremio: Stremio) {
  const held = await stremioKey(db);
  if (held.key === null) {
    throw new Error(held.unreadable ? `${UNREADABLE_KEY}: connect Stremio again` : 'Stremio is not connected');
  }
  const library = await stremio.fetch(held.key);
  const account = await compareWithStored(db, library);
  if (account.shared < account.stored * params.stremio_same_library_share) {
    throw new Error('The library read is not the one that is stored, so it may be another account’s: nothing written');
  }
  return { key: held.key, found: new Map(library.map((item) => [item._id, toLibraryRow(item)])) };
}

/** What stralgo wrote to the items, by title: read after the library, so that everything it can hold is here. */
async function readWritten(db: HouseholdDb) {
  const marks = Map.groupBy(await readTitleMarks(db), (mark) => mark.titleId);
  const rewrites = Map.groupBy(await readRewrites(db), (rewrite) => rewrite.titleId);
  return (titleId: string) => [marks.get(titleId) ?? [], rewrites.get(titleId) ?? []] as const;
}

/**
 * What the switch would change now, by number and kind (SPEC §4.4). Reads Stremio and writes nothing there. Counted is
 * only what a run would not write without the switch. Every other title is settled, as the _yes_ is not for it: also a
 * film that stays as it is for now, until somebody answers again.
 */
async function countReplacement(db: HouseholdDb, switches: Switches, stremio: Stremio, now: () => Date): Promise<void> {
  const asked = await readReplacement(db);
  if (!asked || asked.confirmedAt) return;
  await withJobRun(db, JOB, async () => {
    try {
      return await count(db, asked.askedAt, switches, stremio, now);
    } catch (error) {
      await failCounts(db, asked.askedAt, now());
      throw error;
    }
  });
}

async function count(db: HouseholdDb, askedAt: Date, switches: Switches, stremio: Stremio, now: () => Date) {
  const { marks, likes } = await switches();
  const kinds = { marks: marks.on, likes: likes.on };
  const { key, found } = await readAccount(db, stremio);
  const written = await readWritten(db);
  const over = await planReplacement(db, kinds, [], now());
  const own = marks.on ? await planMarks(db, await readMarkSwitch(db), true) : NOTHING;
  const sends = new Set(own.send.map(({ titleId }) => titleId));
  const takesBack = new Map(own.takeBack.map((mark) => [mark.titleId, mark]));
  const counts = { marksAdded: 0, marksRemoved: 0, likesSet: 0, likesRemoved: 0 };
  const settled: Parameters<typeof saveCounts>[3] = over.waiting.map(({ titleId, wanted, answeredAt }) => ({ titleId, kind: 'mark', wanted, answeredAt }));

  for (const { titleId, answeredAt, ...wish } of over.marks) {
    const row = found.get(titleId);
    const planned = row && changeOf(row, wish, ...written(titleId), now());
    const mark = takesBack.get(titleId);
    const anyway = !!row && ((sends.has(titleId) && markable(row)) || (!!mark && stillMarked(row, mark)));
    if (planned && planned !== 'wait' && !anyway) counts[wish.wanted === 'watched' ? 'marksAdded' : 'marksRemoved'] += 1;
    else settled.push({ titleId, kind: 'mark', wanted: wish.wanted, answeredAt });
  }

  const without = new Map(likes.on ? (await planLikes(db)).map((one) => [one.titleId, one]) : []);
  for (const like of kinds.likes ? await planLikes(db, over.likes) : []) {
    const { titleId, replace } = like;
    if (!replace) continue;
    const settle = () => settled.push({ titleId, kind: 'like', wanted: like.wanted ?? 'none', answeredAt: replace });
    if (othersLike(like, found.get(titleId), written)) {
      settle();
      continue;
    }
    const current = await stremio.likes.read(key, { id: titleId, type: like.type });
    const writes = ({ wanted, row, replace }: Like) => {
      const decision = decide({ wanted, row: row?.leftAt ? undefined : row, replace }, current);
      return decision.do === 'send' || decision.do === 'takeBack' ? decision.do : undefined;
    };
    const does = writes(like);
    const same = without.get(titleId);
    if (does && !(same && writes(same))) counts[does === 'send' ? 'likesSet' : 'likesRemoved'] += 1;
    else settle();
  }

  await saveCounts(db, askedAt, { countedAt: now(), ...kinds, ...counts }, settled);
  console.log(`mark-watched: counted ${Object.values(counts).reduce((sum, one) => sum + one, 0)} changes`);
  return { rowsRead: over.marks.length + over.likes.size };
}

/** Whether the like may be that of a viewer who has said nothing, by the item as it is in Stremio now. */
const othersLike = (like: Like, row: LibraryRow | undefined, written: Awaited<ReturnType<typeof readWritten>>) =>
  mayBeAnothers(!!like.unsure, row && withoutOwnMarks(row, ...written(like.titleId)).row);

async function run(
  db: HouseholdDb,
  {
    marks: { send, takeBack, standing, stored },
    rewrites,
    likes,
  }: {
    marks: Awaited<ReturnType<typeof planMarks>>;
    rewrites: Awaited<ReturnType<typeof planReplacement>>['marks'];
    likes: Like[];
  },
  switches: Switches,
  stremio: Stremio,
  now: () => Date,
  dryRun: boolean,
) {
  const { key, found } = await readAccount(db, stremio);
  const history = await readWritten(db);

  let written = 0;
  let failed = 0;
  let skipped = 0;
  let left = 0;
  let wouldWrite = 0;

  let attempts = 0;

  /** One title, within the limit of the run. A failure leaves it for the next run, and so does its switch turned off. */
  async function attempt(kind: 'marks' | 'likes', titleId: string, write: () => Promise<boolean>) {
    if (attempts >= params.stremio_marks_per_run || failed >= params.stremio_marks_max_failures) {
      left += 1;
      return;
    }
    if (!dryRun && !(await switches())[kind].on) return;
    attempts += 1;
    try {
      if (!(await write())) skipped += 1;
      else if (dryRun) wouldWrite += 1;
      else written += 1;
    } catch (error) {
      failed += 1;
      console.error(`mark-watched: ${titleId} was not written: ${errorMessage(error)}`);
    }
  }

  /** Never to another account than the one that was read. */
  async function sameKey() {
    if ((await stremioKey(db)).key !== key) throw new Error('The Stremio key was changed during the run');
    return key;
  }

  async function put(item: RawLibraryItem, at: Date) {
    await stremio.write(await sameKey(), { ...item, _mtime: at.toISOString() });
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
    const intent = standingMark ?? (await insertMark(db, { titleId: film.titleId, markedAt: at, ...values }));
    if (standingMark) await updateMark(db, intent.id, values);

    const item = current?.raw ?? newFilmItem(film.titleId, film.name, values.itemCtime);
    await put(
      { ...item, state: { ...item.state, timesWatched: 1, timeOffset: 0, lastWatched: intent.markedAt.toISOString() } },
      at,
    );
    await updateMark(db, intent.id, { sentAt: now() });
    return true;
  }

  async function unmark(standingMark: Mark): Promise<boolean> {
    const current = await stremio.read(key, standingMark.titleId);
    if (!current) return false;
    const row = toLibraryRow(current.item);
    if (!stillMarked(row, standingMark)) return false;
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
    await updateMark(db, standingMark.id, { takenBackAt: now() });
    return true;
  }

  type Rewritten = (typeof rewrites)[number];
  const decided = ({ titleId, wanted, answeredAt }: Rewritten) => saveDecision(db, { titleId, kind: 'mark', wanted, answeredAt });
  const planOf = (row: LibraryRow, one: Rewritten) => changeOf(row, one, ...history(one.titleId), now());

  /** Switched off during the run: nothing more goes over what is in Stremio. */
  const stillReplacing = async () => !!(await readReplacement(db))?.confirmedAt;

  async function rewrite(one: Rewritten): Promise<boolean> {
    if (!(await stillReplacing())) return false;
    const current = await stremio.read(key, one.titleId);
    const row = current && toLibraryRow(current.item);
    const planned = row && planOf(row, one);
    if (!current || !row?.ctime || !planned || planned === 'wait') return false;
    const { change, own } = planned;
    await insertRewrite(db, {
      titleId: one.titleId,
      itemCtime: row.ctime,
      lastWatched: row.lastWatched ?? null,
      ...change,
      ownTimesWatched: own.timesWatched,
      ownTimeOffset: own.timeOffset,
    });
    await put({ ...current.raw, state: { ...current.raw.state, ...change } }, now());
    await decided(one);
    return true;
  }

  // One that was tried before comes last, as among the marks
  const tried = ({ titleId }: Rewritten) => Number(history(titleId)[1].length > 0);
  for (const one of rewrites.toSorted((a, b) => tried(a) - tried(b))) {
    const row = found.get(one.titleId);
    const planned = row && planOf(row, one);
    if (planned === 'wait') {
      skipped += 1;
    } else if (!planned) {
      // Nothing to change, which settles this answer too
      if (!dryRun && (await switches()).marks.on) await decided(one);
    } else if (dryRun) {
      wouldWrite += 1;
      console.log(
        `mark-watched: would ${one.wanted === 'watched' ? 'mark' : 'remove the mark of'} ${one.titleId} ${one.name}, over what is in Stremio`,
      );
    } else {
      await attempt('marks', one.titleId, () => rewrite(one));
    }
  }

  for (const film of send) {
    const row = found.get(film.titleId);
    const standingMark = standing.get(film.titleId);
    // It arrived, and the run ended before it could say so
    if (row && standingMark && isMarkedItem(row, standingMark) && isMarkTime(row.lastWatched, standingMark)) {
      if (!dryRun) await updateMark(db, standingMark.id, { sentAt: now() });
    } else if (row ? !markable(row) : stored.has(film.titleId)) {
      skipped += 1;
    } else if (dryRun) {
      wouldWrite += 1;
      console.log(`mark-watched: would mark ${film.titleId} ${film.name}${row ? '' : ' (not in the library)'}`);
    } else {
      await attempt('marks', film.titleId, () => mark(film, standingMark));
    }
  }

  for (const standingMark of takeBack) {
    const row = found.get(standingMark.titleId);
    const ours = !!row && stillMarked(row, standingMark);
    if (ours && dryRun) {
      wouldWrite += 1;
      console.log(`mark-watched: would take back the mark of ${standingMark.titleId}`);
    } else if (ours) {
      await attempt('marks', standingMark.titleId, () => unmark(standingMark));
    } else if (!dryRun && (row ? isMarkedItem(row, standingMark) && row.timesWatched === 0 : !standingMark.sentAt)) {
      // It never arrived, or was removed in Stremio: there is nothing of ours to take back
      await updateMark(db, standingMark.id, { takenBackAt: now() });
    } else {
      skipped += 1;
    }
  }

  for (const like of likes) {
    await attempt('likes', like.titleId, async () => {
      if (like.replace && (othersLike(like, found.get(like.titleId), history) || !(await stillReplacing()))) return false;
      const sent = await sendLike(db, like, { likes: stremio.likes, key: sameKey, now }, dryRun);
      if (like.replace && !dryRun) {
        await saveDecision(db, { titleId: like.titleId, kind: 'like', wanted: like.wanted ?? 'none', answeredAt: like.replace });
      }
      return sent;
    });
  }

  console.log(
    dryRun
      ? `mark-watched: a dry run, nothing written: ${wouldWrite} to write, at most ${params.stremio_marks_per_run} a run, ${skipped} left alone`
      : `mark-watched: ${written} written, ${failed} failed, ${skipped} left alone, ${left} left for another run`,
  );
  // One run follows another until none is left
  if (!dryRun && (failed || left)) {
    const wait = failed ? params.stremio_retry_minutes * 60 : params.stremio_next_run_seconds;
    await requestJob(db, JOB, '--later', after(now(), wait));
  }
  if (failed) throw new Error(`${failed} of the titles could not be written and wait for the next run`);
  return { rowsRead: send.length + takeBack.length + rewrites.length + likes.length, rowsWritten: written, rowsSkipped: skipped };
}
