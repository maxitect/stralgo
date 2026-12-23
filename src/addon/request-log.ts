import type { MiddlewareHandler } from 'hono';
import { matchesToken } from './token.js';

/** A path fit to log. A rejected one is dropped whole: a mistyped or misplaced token would still give it away. */
function loggedPath(path: string, token: string): string {
  if (path === '/health') return path;
  const [, first = '', ...rest] = path.split('/');
  if (!matchesToken(first, token)) return '<rejected>';
  return ['', '<token>', ...rest].join('/').replaceAll(token, '<token>');
}

export const requestLog =
  (token: string): MiddlewareHandler =>
  async (c, next) => {
    const start = Date.now();
    await next();
    // The raw pathname, without the query string
    console.log(`${c.req.method} ${loggedPath(new URL(c.req.url).pathname, token)} ${c.res.status} ${Date.now() - start}ms`);
  };
