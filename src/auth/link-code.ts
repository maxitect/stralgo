import { createHash, randomBytes } from 'node:crypto';

/** For how long a link that makes an account works. */
export const LINK_DAYS = 7;

/** The code of a link, which goes after `#` and is known this once: its hash alone is stored. */
export const newLinkCode = () => randomBytes(32).toString('base64url');

export const hashOfCode = (code: string) => createHash('sha256').update(code).digest('hex');

export const linkExpiry = (now: Date) => new Date(now.getTime() + LINK_DAYS * 24 * 60 * 60 * 1000);
