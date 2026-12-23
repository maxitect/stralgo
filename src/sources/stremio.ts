import { inflateSync } from 'node:zlib';
import { z } from 'zod';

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

/**
 * Reads the whole library, removed items included. Read-only.
 * `onPayload` receives the unparsed items before they are validated, for captures.
 */
export async function fetchLibrary(
  authKey: string,
  onPayload?: (items: unknown[]) => void,
): Promise<z.infer<typeof libraryItemSchema>[]> {
  const response = await fetch(API_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ authKey, collection: 'libraryItem', all: true }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Stremio datastoreGet returned HTTP ${response.status}`);
  }
  const body = libraryResponseSchema.parse(await response.json());
  if ('error' in body) {
    throw new Error(`Stremio datastoreGet failed: ${body.error.message.replaceAll(authKey, '<authKey>')}`);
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

/**
 * Returns the watched episodes of `state.watched`, in bitfield order.
 *
 * The field is `{anchorVideoId}:{anchorLength}:{base64(zlib(bytes))}`, one bit per video, least significant
 * bit first. Videos are ordered by season (specials, season 0, first), episode, then release date, as
 * stremio-core does. The anchor is the last watched video, at bit `anchorLength - 1`, which keeps the bits
 * aligned when videos are added or dropped before it. If the anchor is gone, nothing counts as watched.
 */
export function decodeWatched(
  watched: string,
  videos: readonly z.infer<typeof seriesVideoSchema>[],
): z.infer<typeof seriesVideoSchema>[] {
  // The video id contains colons, so split from the end
  const match = /^(.+):(\d+):([A-Za-z0-9+/]+=*)$/.exec(watched);
  if (!match) {
    throw new Error('Unrecognised watched bitfield');
  }
  const [, anchorId, anchorLength, encoded = ''] = match;
  const bytes = inflateSync(Buffer.from(encoded, 'base64'));
  const released = (value: string | null) => (value === null ? 0 : Date.parse(value));
  const ordered = videos.toSorted(
    (a, b) => a.season - b.season || a.episode - b.episode || released(a.released) - released(b.released),
  );
  const anchorIndex = ordered.findIndex((video) => video.id === anchorId);
  if (anchorIndex === -1) return [];
  const offset = Number(anchorLength) - anchorIndex - 1;
  return ordered.filter((_, index) => {
    const bit = index + offset;
    return bit >= 0 && (((bytes[bit >> 3] ?? 0) >> (bit & 7)) & 1) === 1;
  });
}
