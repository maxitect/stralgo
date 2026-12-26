import { inflateSync } from 'node:zlib';

// The video id contains colons, so split from the end
const BITFIELD = /^(.+):(\d+):([A-Za-z0-9+/]+=*)$/;

/** Whether a bitfield is anchored on a video the list lacks. An empty one has the anchor `undefined`. */
export function isAnchorMissing(watched: string, videos: readonly { id: string }[]): boolean {
  const anchorId = BITFIELD.exec(watched)?.[1];
  return anchorId !== undefined && anchorId !== 'undefined' && !videos.some((video) => video.id === anchorId);
}

/** Whether the bitfield marks any video, special or not. An unreadable one marks none. */
export function hasMarkedVideo(watched: string): boolean {
  const encoded = BITFIELD.exec(watched)?.[3];
  if (encoded === undefined) return false;
  try {
    return inflateSync(Buffer.from(encoded, 'base64')).some((byte) => byte !== 0);
  } catch {
    return false;
  }
}

/**
 * Returns the watched episodes of `state.watched`, in bitfield order.
 *
 * The field is `{anchorVideoId}:{anchorLength}:{base64(zlib(bytes))}`, one bit per video, least significant
 * bit first. Videos are ordered by season (specials, season 0, first), episode, then release date, as
 * stremio-core does. The anchor is the video at bit `anchorLength - 1`, which keeps the bits aligned when
 * videos are added or dropped before it. If the anchor is gone, nothing counts as watched.
 */
export function decodeWatched<Video extends { id: string; season: number; episode: number; released: string | null }>(
  watched: string,
  videos: readonly Video[],
): Video[] {
  const match = BITFIELD.exec(watched);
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
