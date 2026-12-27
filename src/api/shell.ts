import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Context } from 'hono';
import { html } from 'hono/html';
import { z } from 'zod';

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
    "manifest-src 'self'",
    "worker-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

// The `--background` of each theme (web/src/globals.css), and the one the installed app starts on
const LIGHT = '#f5f3f8';
const DARK = '#17131f';

// What a browser reads to install the pages as an app (SPEC §8.3)
const installHead = html`<link rel="manifest" href="/manifest.webmanifest" />
  <link rel="icon" type="image/png" href="/icons/icon-192.png" />
  <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
  <meta name="theme-color" media="(prefers-color-scheme: light)" content="${LIGHT}" />
  <meta name="theme-color" media="(prefers-color-scheme: dark)" content="${DARK}" />`;

const icon = (src: string, size: number, purpose: 'any' | 'maskable' = 'any') => ({
  src: `/icons/${src}`,
  sizes: `${size}x${size}`,
  type: 'image/png',
  purpose,
});

/** The web app manifest. A browser fetches it without the session, so it names the app and nothing else. */
export const webManifest = (name: string) => (c: Context) =>
  c.body(
    JSON.stringify({
      id: '/',
      name,
      short_name: name,
      start_url: '/',
      scope: '/',
      display: 'standalone',
      // A manifest has one of each: the two themes are the `theme-color` pair of the page
      background_color: DARK,
      theme_color: DARK,
      icons: [icon('icon-192.png', 192), icon('icon-512.png', 512), icon('maskable-512.png', 512, 'maskable')],
    }),
    200,
    { 'Content-Type': 'application/manifest+json' },
  );

/** The page every route of the front end answers with. The front end then draws what the address names. */
export const shell = (title: string) => (c: Context) => render(c, title);

/** What a page says to someone who may not open it: the front end draws it with the tabs, so there is a way on. */
export const refusal = (title: string) => (c: Context, reason: string, status: 403 | 404) => render(c, title, reason, status);

function render(c: Context, title: string, refused?: string, status: 200 | 403 | 404 = 200) {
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
          ${refused && html`<meta name="refused" content="${refused}" />`}
          ${installHead}
          ${found?.css.map((file) => html`<link rel="stylesheet" href="/${file}" />`)}
          ${found && html`<script type="module" src="/${found.file}"></script>`}
        </head>
        <body>
          <div id="root"></div>
          <noscript><p>These pages need JavaScript.</p></noscript>
        </body>
      </html>`,
    status,
  );
}

/** The built files. Each name holds a hash of its content, so a browser may keep it for good. */
export const builtAssets = serveStatic({
  root: built,
  precompressed: true,
  onFound: (_path, c) => c.header('Cache-Control', 'public, max-age=31536000, immutable'),
});

/** The icons of the installed app. Their names are fixed, so a browser asks again after a day. */
export const appIcons = serveStatic({
  root: built,
  onFound: (_path, c) => c.header('Cache-Control', 'public, max-age=86400'),
});
