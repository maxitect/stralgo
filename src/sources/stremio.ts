import { z } from 'zod';
import { errorMessage } from '../error-message.js';

export { decodeWatched } from '../engine/watched.js';

const API_URL = 'https://api.strem.io/api/datastoreGet';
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

const libraryResponseSchema = z.union([
  z.object({ error: z.object({ message: z.string() }) }),
  z.object({ result: z.array(z.unknown()) }),
]);

// The parser's own error quotes a part of the reply, which may hold the key
const unreadableReply = () => {
  throw new Error('its reply could not be read');
};

/**
 * Reads the whole library, removed items included. Read-only.
 * `onPayload` receives the unparsed items before they are validated, for captures.
 */
export async function fetchLibrary(
  authKey: string,
  onPayload?: (items: unknown[]) => void,
): Promise<z.infer<typeof libraryItemSchema>[]> {
  let response: Response;
  let reply: unknown;
  try {
    response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ authKey, collection: 'libraryItem', all: true }),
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
  const body = libraryResponseSchema.parse(reply);
  if ('error' in body) {
    const message = body.error.message.replaceAll(authKey, '<authKey>');
    const what = /session does not exist/i.test(message) ? KEY_REFUSED : 'Stremio datastoreGet failed';
    throw new Error(`${what}: ${message}`);
  }
  onPayload?.(body.result);
  return z.array(libraryItemSchema).parse(body.result);
}

export const seriesVideoSchema = z.object({
  id: z.string().min(1),
  season: z.number().int(),
  episode: z.number().int(),
  released: unsettable(z.string()),
});

const seriesMetaSchema = z.object({ meta: z.object({ videos: z.array(seriesVideoSchema) }) });

/** The episode list the watched bitfield indexes into. */
export async function fetchSeriesVideos(seriesId: string): Promise<z.infer<typeof seriesVideoSchema>[]> {
  const response = await fetch(`${CINEMETA_URL}/meta/series/${encodeURIComponent(seriesId)}.json`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Cinemeta returned HTTP ${response.status}`);
  }
  return seriesMetaSchema.parse(await response.json()).meta.videos;
}
