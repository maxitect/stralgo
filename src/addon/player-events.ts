import { z } from 'zod';
import { dayIn } from '../day.js';
import { syncAfterFinish } from '../db/job-requests.js';
import { countPlayerEvent } from '../db/player-events.js';
import { playerAction } from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import type { HouseholdDb } from '../db/index.js';

// The core writes a u64 as a string of digits
const milliseconds = z.string().regex(/^\d{1,12}$/).transform(Number);

/**
 * What a player tells (SPEC §8.1). The path is that of `player_event_path` in stremio-core 0.72.0
 * (src/models/common/addon_events.rs), its parts percent-encoded:
 * `/player/series/tt123456%3A1%3A1/action=stop&currentTime=900000&duration=3600000.json`.
 * An id that is not IMDb's joins to nothing here (SPEC §1.3).
 */
const playerEventSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('movie'), id: z.string().regex(/^tt\d{1,12}$/) }),
    z.object({ type: z.literal('series'), id: z.string().regex(/^tt\d{1,12}:\d{1,5}:\d{1,5}$/) }),
  ])
  .and(z.object({ action: z.enum(playerAction.enumValues), currentTime: milliseconds, duration: milliseconds }));

type PlayerEvent = z.infer<typeof playerEventSchema>;

export const parsePlayerEvent = (type: string, id: string, extra: string) =>
  playerEventSchema.safeParse({ ...Object.fromEntries(new URLSearchParams(extra)), type, id });

/** An unknown duration is sent as 0, and says nothing of how far it got. */
const isFinish = ({ action, currentTime, duration }: PlayerEvent) =>
  action === 'stop' && duration > 0 && currentTime / duration >= params.film_watched_ratio;

/** Counts the event, and asks for one look at the library when a title was finished. It never rejects. */
export async function recordPlayerEvent(db: HouseholdDb, event: PlayerEvent, timeZone: string, now = new Date()): Promise<void> {
  try {
    if (isFinish(event)) await syncAfterFinish(db, event.id.split(':')[0]!, now);
    await countPlayerEvent(db, { day: dayIn(timeZone, now), action: event.action });
  } catch (error) {
    console.error(`Player event not recorded: ${errorMessage(error)}`);
  }
}
