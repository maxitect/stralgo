import { inflateSync } from 'node:zlib';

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
