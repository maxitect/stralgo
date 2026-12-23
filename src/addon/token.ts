import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Constant time for a candidate of any length: the digests are what is compared. */
export const matchesToken = (candidate: string, token: string) => timingSafeEqual(digest(candidate), digest(token));
