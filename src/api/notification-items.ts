import type { Principal } from '../auth/access.js';
import { notificationsFrom, readDecisions, readNobodySince, readNotices, shownPicks, type Notice } from '../db/notifications.js';
import { readAnnouncement } from '../db/stremio-likes.js';
import { wasLookAt, watchedSince } from '../engine/who.js';
import { tasteChanges } from './taste-changes.js';
import { isMarkedSince, openQuestions } from './who-questions.js';
import type { HouseholdDb } from '../db/index.js';

export const noticeId = (notice: Notice) => {
  switch (notice.kind) {
    case 'title':
      return `${notice.question}:${notice.titleId}`;
    case 'picks':
      return `picks:${notice.runId}`;
    case 'tastes':
      return `tastes:${notice.changedOn}`;
    case 'stremio':
      return 'stremio';
  }
};

const latest = (...dates: Date[]) => new Date(Math.max(...dates.map((date) => date.getTime())));

/**
 * What is in one account's notification centre, the newest first (SPEC §8.3). `at` is when an item came to be, and `id`
 * stays the same for as long as it is there. Nothing here is stored but what the account read or cleared.
 */
export async function notificationItems(
  db: HouseholdDb,
  { userId, viewerId, isAdmin }: Pick<Principal, 'userId' | 'viewerId'> & Partial<Pick<Principal, 'isAdmin'>>,
  today: Date,
) {
  const from = await notificationsFrom(db, userId);
  const open = await openQuestions(db, viewerId ?? undefined, today);
  // A viewer who left the configuration has no list of answers to look after
  const viewer = open.active.find(({ id }) => id === viewerId);

  // Asked again after "nobody", it is the watch since that answer that is new
  const again = await readNobodySince(db, open.questions.flatMap(({ ask, item }) => (ask === 'who' ? [item.titleId] : [])));
  const watched = open.questions.flatMap((question) => {
    const since = again.get(question.item.titleId);
    const seen = watchedSince(question.snapshots, question.episodes, since ? latest(from, since) : from, today);
    // A series is asked about as it is started, a film once it is finished or left
    const played = seen && (question.ask === 'who' && question.item.stremioType === 'series' ? seen.startedAt : seen.doneAt);
    const at = played ?? (isMarkedSince(question, from) ? question.marked : undefined);
    return at ? [{ question, at }] : [];
  });
  const decided = await readDecisions(db, watched.map(({ question }) => question.item.titleId));
  const questions = watched.map(({ question, at }) => ({
    notice: { kind: 'title' as const, titleId: question.item.titleId, question: question.ask },
    at: question.ask === 'how' ? latest(at, decided.get(question.item.titleId) ?? at) : at,
    question,
  }));

  const picks = await shownPicks(db);
  const shown =
    picks && picks.at >= from ? [{ notice: { kind: 'picks' as const, runId: picks.runId }, at: picks.at, titles: picks.titles }] : [];

  // Told of however old: nothing else says so
  const changes = viewer ? await tasteChanges(db, viewer.id) : new Map<string, string[]>();
  const tastes = [...changes].map(([changedOn, texts]) => ({
    notice: { kind: 'tastes' as const, changedOn },
    at: latest(new Date(changedOn), from),
    changes: texts,
  }));

  const notices = new Map((await readNotices(db, userId)).map((one) => [noticeId(one), one]));
  const announced = isAdmin ? await readAnnouncement(db) : undefined;
  const stremio = announced ? [{ notice: { kind: 'stremio' as const }, at: announced.announcedAt, announced }] : [];

  const items = [...questions, ...shown, ...tastes, ...stremio]
    .map((item) => ({ ...item, id: noticeId(item.notice) }))
    // Cleared while the title had only been looked at, a question comes back once it is watched
    .filter((item) => {
      const cleared = notices.get(item.id)?.clearedAt;
      return !cleared || ('question' in item && wasLookAt(item.question.snapshots, cleared));
    })
    .map((item) => ({ ...item, read: notices.has(item.id) }))
    .sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id));
  return { open, viewer, items };
}
