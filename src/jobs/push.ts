import { noticeId, notificationItems } from '../api/notification-items.js';
import { pushAddressSchema } from '../api/schema/notifications.js';
import { dayIn } from '../day.js';
import { withJobRun } from '../db/job-run.js';
import { claimPushes, forgetPushAddress, pushDevices, releasePushes, type Told } from '../db/push.js';
import { dayTaken } from '../db/settings.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import { type PushKeys, sendPush } from '../sources/push.js';
import type { HouseholdDb } from '../db/index.js';

type Listed = Awaited<ReturnType<typeof notificationItems>>['items'][number];
// The announcement about Stremio is not notified: it waits in the centre (SPEC §4.4)
type Item = Exclude<Listed, { announced: unknown }>;
type Device = Awaited<ReturnType<typeof pushDevices>>[number];

const HOUR = 3_600_000;

/** Whether the film was played in the evening or night just past. A night belongs to the day before it (SPEC §5.4). */
function lastNight(played: Date, now: Date, timeZone: string) {
  const shifted = (at: Date) => new Date(at.getTime() - params.who_day_starts_hour * HOUR);
  const hour = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(shifted(played));
  return (
    Number(hour) >= params.who_evening_starts_hour - params.who_day_starts_hour &&
    dayIn(timeZone, shifted(played)) === dayIn(timeZone, new Date(shifted(now).getTime() - 24 * HOUR))
  );
}

/**
 * The words of a notification (SPEC §8.3). They name no title and nobody, since a locked phone shows them to whoever
 * holds it, and they are true of what is new: a series, a title only marked as watched, new picks or a changed category
 * is no film of last night.
 */
function wording(fresh: Item[], rightAfter: boolean, now: Date, timeZone: string) {
  const films = fresh.flatMap((item) =>
    'question' in item && item.question.item.stremioType === 'movie' && item.question.played ? [item.question.played] : [],
  );
  if (rightAfter) return films.length ? 'How was the film?' : 'Something new is waiting for you.';
  return films.some((played) => lastNight(played, now, timeZone)) ? 'How was last night’s film?' : 'Something new is waiting for you.';
}

/**
 * Whether an event already told of the viewing that the item asks about. Told of while nobody had said who watched it, a
 * film is asked about once more when somebody has: how it was. That is nothing new to a phone.
 */
function toldRightAfter(item: Item, told: Told[]) {
  if (!('question' in item) || item.question.item.stremioType !== 'movie') return false;
  const { item: { titleId }, marked, played } = item.question;
  const seen = marked ?? played;
  return told.some((one) => one.kind === 'title' && one.afterViewing && one.titleId === titleId && !!seen && seen <= one.sentAt);
}

/**
 * Notifies one account of what is new for it, on all its devices: the morning at most once a day, right after a viewing
 * each time there is something (SPEC §8.3). Returns what failed.
 */
async function notify(db: HouseholdDb, devices: Device[], keys: PushKeys, timeZone: string, now: Date, found?: string[]): Promise<string[]> {
  const { userId, viewerId } = devices[0]!;
  const { items } = await notificationItems(db, { userId, viewerId }, now);
  const unread = items.filter((item): item is Item => {
    if ('announced' in item || item.read) return false;
    const { notice } = item;
    return !found || (notice.kind === 'title' && found.includes(notice.titleId));
  });
  if (!unread.length) return [];
  const taken = await dayTaken(db, timeZone);
  const fresh = await claimPushes(db, userId, { sentAt: now, afterViewing: !!found }, (told) => {
    if (!found && told.some(({ sentAt, afterViewing }) => !afterViewing && taken(sentAt, now))) return [];
    const before = new Set(told.map(noticeId));
    return unread.filter((item) => !before.has(item.id) && (!!found || !toldRightAfter(item, told)));
  });
  if (!fresh.length) return [];

  const message = { title: wording(fresh, !!found, now, timeZone) };
  const failed: string[] = [];
  let reached = false;
  await Promise.all(
    devices.map(async (device) => {
      try {
        // Checked again as it is read: what the server requests is never taken on trust
        const address = pushAddressSchema.safeParse(device.endpoint);
        const outcome = address.success ? await sendPush({ ...device, endpoint: address.data }, message, keys) : 'gone';
        if (outcome === 'gone') await forgetPushAddress(db, device.endpoint);
        else reached = true;
      } catch (error) {
        failed.push(errorMessage(error));
      }
    }),
  );
  // With no device reached the next run tries again
  if (!reached) await releasePushes(db, userId, fresh.map(({ notice }) => notice));
  return failed;
}

/**
 * Tells each account's devices that something waits in its notification centre (SPEC §10.4). The morning run tells of
 * all that is new. With `found`, the titles a player told of and the library now shows, it is the run right after a
 * viewing, for those who chose that. Without keys or a device, nothing is called and nothing recorded.
 */
export async function push(db: HouseholdDb, timeZone: string, keys: PushKeys | undefined, found?: string[], now = new Date()) {
  if (!keys) return;
  const devices = (await pushDevices(db, now)).filter(({ when }) => !found || when === 'right_after');
  if (!devices.length) return;
  await withJobRun(db, found ? 'push right after' : 'push', async () => {
    const failed: string[] = [];
    for (const own of Map.groupBy(devices, ({ userId }) => userId).values()) {
      failed.push(...(await notify(db, own, keys, timeZone, now, found)));
    }
    if (failed.length) throw new Error(`${failed.length} of the devices not reached: ${[...new Set(failed)].join(', ')}`);
  });
}
