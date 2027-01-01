import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import type { AccessEnv } from '../auth/access.js';
import { matchesToken, rawSegments, TOKEN_SHAPE } from './token.js';

/** A path fit to log. A rejected one is dropped whole: a mistyped or misplaced token would still give it away. */
function loggedPath(url: string, isToken: (segment: string) => boolean): string {
  const [first = '', ...rest] = rawSegments(url);
  if (first === 'health' && !rest.length) return '/health';
  if (!isToken(first)) return '<rejected>';
  // It names what was played, and the line has the time
  if (rest[0] === 'player') return '/<token>/player/<omitted>';
  const tail = ['', ...rest].join('/');
  // This token repeated further along, or another household's, in any spelling. No route the addon lists has a percent
  // sign in it
  return `/<token>${tail.includes('%') || TOKEN_SHAPE.test(tail) ? '/<omitted>' : tail}`;
}

/** `token` is the first household's. Another's is known once its request has found whose it is. */
export const requestLog =
  (token: string): MiddlewareHandler<AccessEnv> =>
  async (c, next) => {
    const start = Date.now();
    await next();
    // A page is logged as its route's pattern, so that nothing a caller put in an address is written
    const page = matchedRoutes(c).find(({ method }) => method !== 'ALL');
    const isToken = (segment: string) => segment === c.var.token || matchesToken(segment, token);
    const path = page && !page.path.startsWith('/:') ? page.path : loggedPath(c.req.url, isToken);
    console.log(`${c.req.method} ${path} ${c.res.status} ${Date.now() - start}ms`);
  };
