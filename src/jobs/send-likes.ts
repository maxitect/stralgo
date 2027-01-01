import { readSourceTitles } from '../db/outside.js';
import { insertLike, readStandingLikes, readWantedLikes, updateLike } from '../db/stremio-likes.js';
import { type LikeStatus, readLikeStatus, sendLikeStatus } from '../sources/stremio-likes.js';
import { isImdbId } from './library-row.js';
import type { HouseholdDb } from '../db/index.js';

type Standing = Awaited<ReturnType<typeof readStandingLikes>>[number]['like'];
type Wanted = Awaited<ReturnType<typeof readWantedLikes>>[number]['status'];

export type Like = {
  titleId: string;
  name: string;
  type: 'movie' | 'series';
  /** Null: no answer asks for a status any more. */
  wanted: Wanted | null;
  row: Standing | undefined;
  /** Set where the answer goes over what somebody else set (SPEC §4.4): the latest answer on the title. */
  replace?: Date;
  /** Nobody was named, and a viewer has said nothing: with a play in the item, the like may be theirs. */
  unsure?: boolean;
};

/** An answer that has not been carried over yet, whatever stands in Stremio. */
export type Replaced = Pick<Like, 'name' | 'type' | 'wanted'> & { replace: Date; unsure: boolean };

/**
 * The titles where Stremio may have to be told something, as far as the database can say: nothing is asked of Stremio
 * for the others. A title whose answers did not change since it was looked at is not looked at again, so a like removed
 * or changed in Stremio stays so. One that was tried before comes last, so that a few that are always refused do not hold
 * up the rest.
 */
export async function planLikes(db: HouseholdDb, replacing: ReadonlyMap<string, Replaced> = new Map()): Promise<Like[]> {
  const wanted = new Map((await readWantedLikes(db)).map((one) => [one.titleId, one]));
  const standing = new Map((await readStandingLikes(db)).map((one) => [one.like.titleId, one]));
  const fromSource = await readSourceTitles(db);
  const likes = [...new Set([...wanted.keys(), ...standing.keys(), ...replacing.keys()])].sort().flatMap((titleId): Like[] => {
    const want = wanted.get(titleId);
    const have = standing.get(titleId);
    const over = replacing.get(titleId);
    if (over) return isImdbId(titleId) ? [{ titleId, ...over, row: have?.like }] : [];
    const { name, type } = (want ?? have)!;
    const row = have?.like;
    const status = want?.status ?? null;
    // Where a source wrote the answer, what was sent before stays (SPEC §4.7)
    if (!status && fromSource.has(titleId)) return [];
    const settled = !!row && row.status === status && (!!row.leftAt || row.sentStatus === status);
    return settled || !isImdbId(titleId) ? [] : [{ titleId, name, type, wanted: status, row }];
  });
  const tried = ({ row }: Like) => Number(!!row && !row.sentStatus && !row.leftAt);
  return likes.sort((a, b) => tried(a) - tried(b));
}

/** What the row says is not to be asked about: somebody else's status was found, and the answers have changed since. */
const released = ({ row }: Like) => !!row?.leftAt;

export type Decision =
  /** Somebody else's like or love: it stays. */
  | { do: 'leave' }
  /** Nothing of ours is there to take back. */
  | { do: 'forget' }
  /** What is wanted is there, and it is ours. */
  | { do: 'note' }
  | { do: 'send'; status: Wanted; previousWatched: boolean }
  | { do: 'takeBack'; status: 'watched' | null };

/** What to do about a title, given what Stremio says of it now (SPEC §4.4). */
export function decide({ wanted, row, replace }: Pick<Like, 'wanted' | 'row' | 'replace'>, current: LikeStatus): Decision {
  const opinion = current === 'liked' || current === 'loved';
  // Ours while it is what was sent, or what was set out to be sent and may have arrived
  const ours = !!row && opinion && (current === row.status || current === row.sentStatus);
  if (opinion && !ours && (!replace || current === wanted)) return wanted ? { do: 'leave' } : { do: 'forget' };
  if (!wanted) {
    return ours || (replace && opinion) ? { do: 'takeBack', status: row?.previousWatched ? 'watched' : null } : { do: 'forget' };
  }
  if (current === wanted) return { do: 'note' };
  return { do: 'send', status: wanted, previousWatched: current === 'watched' || (ours && !!row.previousWatched) };
}

const likeCalls = { read: readLikeStatus, send: sendLikeStatus };
export type Likes = typeof likeCalls;
export const stremioLikeCalls: Likes = likeCalls;

/**
 * Tells Stremio about one title. Returns whether something was written there. `key` gives the account's key just before
 * a write, and throws where it is no longer the one that was read.
 */
export async function sendLike(
  db: HouseholdDb,
  planned: Like,
  { likes, key, now }: { likes: Likes; key: () => Promise<string>; now: () => Date },
  dryRun: boolean,
): Promise<boolean> {
  const { titleId, name, type } = planned;
  let { row } = planned;
  if (released(planned)) {
    if (!dryRun) await updateLike(db, row!.id, { takenBackAt: now() });
    row = undefined;
    if (!planned.wanted && !planned.replace) return false;
  }
  const media = { id: titleId, type };
  const current = await likes.read(await key(), media);
  const decision = decide({ wanted: planned.wanted, row, replace: planned.replace }, current);
  // Of ours, when something is written: until that has arrived, the row says what was there before it
  const there = current === 'watched' ? null : current;
  if (dryRun) {
    if (decision.do === 'send') console.log(`mark-watched: would set ${decision.status} for ${titleId} ${name}`);
    if (decision.do === 'takeBack') console.log(`mark-watched: would take back the status of ${titleId}`);
    return decision.do === 'send' || decision.do === 'takeBack';
  }
  switch (decision.do) {
    case 'leave': {
      const values = { status: planned.wanted!, sentStatus: null, leftAt: now() };
      if (row) await updateLike(db, row.id, values);
      else await insertLike(db, { titleId, ...values });
      return false;
    }
    case 'forget':
      if (row) await updateLike(db, row.id, { takenBackAt: now() });
      return false;
    case 'note':
      await updateLike(db, row!.id, { status: planned.wanted!, sentStatus: planned.wanted });
      return false;
    case 'takeBack':
      // No longer known to be there, so that an answer given again after a lost reply is looked at again. Somebody
      // else's that is replaced by no like has no row
      if (row) await updateLike(db, row.id, { status: there!, sentStatus: null });
      await likes.send(await key(), media, decision.status);
      if (row) await updateLike(db, row.id, { takenBackAt: now() });
      return true;
    case 'send': {
      const { status, previousWatched } = decision;
      // Stored before it is sent
      const id = row ? row.id : (await insertLike(db, { titleId, status, previousWatched })).id;
      if (row) await updateLike(db, id, { status, previousWatched, sentStatus: there });
      await likes.send(await key(), media, status);
      await updateLike(db, id, { sentStatus: status });
      return true;
    }
  }
}
