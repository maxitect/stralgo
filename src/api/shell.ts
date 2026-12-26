import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Context } from 'hono';
import { html, raw } from 'hono/html';
import { z } from 'zod';
import { NOTICES } from './notices.js';

// Where `pnpm build` puts the front end, as seen from `src/api/` and from `dist/api/`
const built = fileURLToPath(new URL('../../dist/web/', import.meta.url));

const manifestSchema = z.record(
  z.string(),
  z.object({ file: z.string(), css: z.array(z.string()).default([]), isEntry: z.boolean().default(false) }),
);

/**
 * The script and styles of the front end, or nothing while it is not built. Read for each page, so that a rebuild
 * under a running server is picked up.
 */
function assets() {
  try {
    const manifest = manifestSchema.parse(JSON.parse(readFileSync(`${built}.vite/manifest.json`, 'utf8')));
    return Object.values(manifest).find(({ isEntry }) => isEntry);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

// Posters and the photos of a lookup are the one thing that comes from another host: the posters' first address redirects
// to the second for many titles, and a title or person not yet in the catalogue has an image at TMDB alone.
// The nonce is for the style that locks the scroll of a sheet
const policy = (nonce: string) =>
  [
    "default-src 'none'",
    "script-src 'self'",
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data: https://images.metahub.space https://live.metahub.space https://image.tmdb.org",
    "font-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

/** The page every route of the front end answers with. The front end then draws what the address names. */
export const shell = (title: string) => (c: Context) => {
  const nonce = randomBytes(16).toString('base64');
  const found = assets();
  c.header('Content-Security-Policy', policy(nonce));
  return c.html(
    html`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
          <meta name="referrer" content="same-origin" />
          <meta name="color-scheme" content="light dark" />
          <meta property="csp-nonce" nonce="${nonce}" />
          <title>${title}</title>
          ${found?.css.map((file) => html`<link rel="stylesheet" href="/${file}" />`)}
          ${found && html`<script type="module" src="/${found.file}"></script>`}
        </head>
        <body>
          <div id="root"></div>
          <noscript><p>These pages need JavaScript.</p></noscript>
          <footer>${NOTICES.map((notice) => raw(`<p>${notice}</p>`))}</footer>
        </body>
      </html>`,
  );
};

/** The built files. Each name holds a hash of its content, so a browser may keep it for good. */
export const builtAssets = serveStatic({
  root: built,
  precompressed: true,
  onFound: (_path, c) => c.header('Cache-Control', 'public, max-age=31536000, immutable'),
});
