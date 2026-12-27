import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import { matchesToken, rawSegments } from './token.js';

/** A path fit to log. A rejected one is dropped whole: a mistyped or misplaced token would still give it away. */
function loggedPath(url: string, token: string): string {
  const [first = '', ...rest] = rawSegments(url);
  if (first === 'health' && !rest.length) return '/health';
  if (!matchesToken(first, token)) return '<rejected>';
  // It names what was played, and the line has the time
  if (rest[0] === 'player') return '/<token>/player/<omitted>';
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
    // A page is logged as its route's pattern, so that nothing a caller put in an address is written
    const page = matchedRoutes(c).find(({ method }) => method !== 'ALL');
    const path = page && !page.path.startsWith('/:') ? page.path : loggedPath(c.req.url, token);
    console.log(`${c.req.method} ${path} ${c.res.status} ${Date.now() - start}ms`);
  };
