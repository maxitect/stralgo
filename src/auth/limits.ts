export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 128;
// The user name plugin's own limits and characters. The name is also the first half of the made-up address, where a
// full stop is neither first, last nor doubled
export const USERNAME = /^(?!\.)(?!.*\.\.)[a-zA-Z0-9_.]{2,29}[a-zA-Z0-9_]$/;
/** The most a form or an answer may send, in bytes: anyone can call the public ones. */
export const MAX_BODY = 256 * 1024;
/** The most a file from another service may send, in bytes and in lines (SPEC §4.7). */
export const MAX_OUTSIDE_FILE = 2 * 1024 * 1024;
export const MAX_OUTSIDE_LINES = 20_000;
/** Passwords checked at once. Each takes one of Node's 4 worker threads, which opening a database connection needs too. */
export const MAX_SIGNING_IN = 3;
/** Names who gave an answer kept on a phone, which no other account may send (SPEC §8.3). */
export const ANSWERED_BY = 'x-answered-by';
