import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** The URL's path segments as sent. `c.req.path` is percent-decoded, and an encoded token is not the token. */
export const rawSegments = (url: string) => new URL(url).pathname.split('/').slice(1);

/** Any token's shape, wherever it stands in a text. */
export const TOKEN_SHAPE = /[0-9a-f]{64}/i;

/** Constant time for a candidate of any length: the digests are what is compared. */
export const matchesToken = (candidate: string, token: string) => timingSafeEqual(digest(candidate), digest(token));
