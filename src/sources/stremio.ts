import { z } from 'zod';
import { errorMessage } from '../error-message.js';

export { decodeWatched } from '../engine/watched.js';

const API_URL = 'https://api.strem.io/api';
const CINEMETA_URL = 'https://v3-cinemeta.strem.io';
const TIMEOUT_MS = 30_000;

/** Stremio writes an unset value as `""` or `null`, or leaves the field out. */
const unsettable = <T extends z.ZodType>(schema: T) =>
  z
    .union([z.literal(''), schema])
    .nullish()
    .transform((value) => (value === '' || value === undefined ? null : value));

const timestamp = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative();

/**
 * How a failed read of the library begins, as `job_runs.error` keeps it. Only a refused key asks for anything to be done
 * (SPEC §8.3). An ended key is answered with status 200 and "Session does not exist".
 */
export const KEY_REFUSED = 'Stremio refused the key';
export const NO_ANSWER = 'Stremio did not answer';

export const libraryItemStateSchema = z.object({
  lastWatched: unsettable(timestamp),
  timeWatched: count,
  timeOffset: count,
  overallTimeWatched: count,
  timesWatched: count,
  flaggedWatched: count,
  duration: count,
  video_id: unsettable(z.string()),
  watched: unsettable(z.string()),
});

export const libraryItemSchema = z.object({
  _id: z.string().min(1),
  name: z.string(),
  type: z.string().min(1),
  removed: z.boolean(),
  temp: z.boolean(),
  _ctime: unsettable(timestamp),
  _mtime: timestamp,
  state: libraryItemStateSchema,
});

const datastoreResponseSchema = z.union([
  z.object({ error: z.object({ message: z.string() }) }),
  z.object({ result: z.unknown().refine((result) => result !== undefined) }),
]);
const putResultSchema = z.object({ success: z.literal(true) });

// The parser's own error quotes a part of the reply, which may hold the key
const unreadableReply = () => {
  throw new Error('its reply could not be read');
};

/** One call about the account's library. Its errors never hold the key. */
async function datastore(method: 'datastoreGet' | 'datastorePut', authKey: string, params: Record<string, unknown>): Promise<unknown> {
  let response: Response;
  let reply: unknown;
  try {
    response = await fetch(`${API_URL}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ authKey, collection: 'libraryItem', ...params }),
      // Followed, a redirect would hand the key to another host
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // An error page instead of a reply is an outage too
    reply = response.ok ? await response.json().catch(unreadableReply) : undefined;
  } catch (error) {
    throw new Error(`${NO_ANSWER}: ${errorMessage(error)}`, { cause: error });
  }
  if (!response.ok) {
    throw new Error(`${NO_ANSWER}: HTTP ${response.status}`);
  }
  const body = datastoreResponseSchema.parse(reply);
  if ('error' in body) {
    const message = body.error.message.replaceAll(authKey, '<authKey>');
    const what = /session does not exist/i.test(message) ? KEY_REFUSED : `Stremio ${method} failed`;
    throw new Error(`${what}: ${message}`);
  }
  return body.result;
}

const itemsSchema = z.array(z.unknown());

/**
 * Reads the whole library, removed items included. Read-only.
 * `onPayload` receives the unparsed items before they are validated, for captures.
 */
export async function fetchLibrary(
  authKey: string,
  onPayload?: (items: unknown[]) => void,
): Promise<z.infer<typeof libraryItemSchema>[]> {
  const result = itemsSchema.parse(await datastore('datastoreGet', authKey, { all: true }));
  onPayload?.(result);
  return z.array(libraryItemSchema).parse(result);
}

// Nothing is read into these, so that an item goes back with every field it came with
const rawItemSchema = z.looseObject({ state: z.looseObject({}) });
export type RawLibraryItem = z.infer<typeof rawItemSchema>;

/**
 * One item as it is now, to be changed and written back: what stralgo reads of it, and the item as Stremio sent it.
 * Undefined when the account holds none under the id.
 */
export async function readLibraryItem(
  authKey: string,
  id: string,
): Promise<{ item: z.infer<typeof libraryItemSchema>; raw: RawLibraryItem } | undefined> {
  const result = itemsSchema.parse(await datastore('datastoreGet', authKey, { ids: [id], all: false }));
  for (const found of result) {
    const raw = rawItemSchema.parse(found);
    if (raw._id === id) return { item: libraryItemSchema.parse(found), raw };
  }
  return undefined;
}

/** Writes the whole item: it replaces the one the account holds. */
export async function writeLibraryItem(authKey: string, item: RawLibraryItem): Promise<void> {
  putResultSchema.parse(await datastore('datastorePut', authKey, { changes: [item] }));
}

/**
 * A film that is in no library, as Stremio itself makes one to mark it (`LibraryItem::from` in `stremio-core`):
 * removed and temporary, so it shows neither in the library nor in Continue Watching.
 */
export const newFilmItem = (id: string, name: string, ctime: Date): RawLibraryItem => ({
  _id: id,
  name,
  type: 'movie',
  poster: `https://images.metahub.space/poster/small/${id}/img`,
  posterShape: 'poster',
  removed: true,
  temp: true,
  _ctime: ctime.toISOString(),
  _mtime: ctime.toISOString(),
  state: {
    lastWatched: null,
    timeWatched: 0,
    timeOffset: 0,
    overallTimeWatched: 0,
    timesWatched: 0,
    flaggedWatched: 0,
    duration: 0,
    video_id: null,
    watched: null,
    noNotif: false,
  },
  behaviorHints: { defaultVideoId: null, featuredVideoId: null, hasScheduledVideos: false },
});

export const seriesVideoSchema = z.object({
  id: z.string().min(1),
  season: z.number().int(),
  episode: z.number().int(),
  released: unsettable(z.string()),
});

// An id Cinemeta does not know has nothing in `meta`
const seriesMetaSchema = z.object({
  meta: z.object({ releaseInfo: z.string().optional(), videos: z.array(seriesVideoSchema).default([]) }).default({ videos: [] }),
});

/** Cinemeta's public record of a series: the years it spans and its episodes. */
export async function fetchSeriesMeta(seriesId: string): Promise<z.infer<typeof seriesMetaSchema>['meta']> {
  const response = await fetch(`${CINEMETA_URL}/meta/series/${encodeURIComponent(seriesId)}.json`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    // Not ending in the status, which the jobs read as TMDB refusing the key
    throw new Error(`Cinemeta returned HTTP ${response.status} for ${seriesId}`);
  }
  return seriesMetaSchema.parse(await response.json()).meta;
}

/** The episode list the watched bitfield indexes into. */
export const fetchSeriesVideos = async (seriesId: string) => (await fetchSeriesMeta(seriesId)).videos;
