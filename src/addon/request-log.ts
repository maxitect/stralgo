import type { MiddlewareHandler } from 'hono';
import { matchesToken, rawSegments } from './token.js';

/** A path fit to log. A rejected one is dropped whole: a mistyped or misplaced token would still give it away. */
function loggedPath(url: string, token: string): string {
  const [first = '', ...rest] = rawSegments(url);
  if (first === 'health' && !rest.length) return '/health';
  if (!matchesToken(first, token)) return '<rejected>';
  const tail = ['', ...rest].join('/');
  // The token repeated further along, in any spelling. No route the addon lists has a percent sign in it
  const repeatsToken = tail.includes('%') || tail.toLowerCase().includes(token.toLowerCase());
  return `/<token>${repeatsToken ? '/<omitted>' : tail}`;
}

export const requestLog =
  (token: string): MiddlewareHandler =>
  async (c, next) => {
    const start = Date.now();
    await next();
    console.log(`${c.req.method} ${loggedPath(c.req.url, token)} ${c.res.status} ${Date.now() - start}ms`);
  };
