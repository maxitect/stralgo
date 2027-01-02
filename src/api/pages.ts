import { type Context, Hono } from 'hono';
import type { z } from 'zod';
import { type AccessEnv, answerableBy } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { hasAccounts } from '../db/accounts.js';
import { FIRST_HOUSEHOLD } from '../db/index.js';
import { currentSettings } from '../db/settings.js';
import { serviceWorker } from './service-worker.js';
import { appIcons, builtAssets, shell, webManifest } from './shell.js';

/** The addresses of the front end. Who may open each is decided by `access`, which goes in front. */
export function pageRoutes(config: z.infer<typeof configSchema>) {
  const page = shell(config.addon.name);
  // A viewer's pages under `/rate`, `/tastes`, `/verdicts` and `/outside`: their own, or the only other the caller may open. With
  // several, the page lists them
  const ownPages = (base: 'rate' | 'tastes' | 'verdicts' | 'outside') => async (c: Context<AccessEnv>) => {
    const viewers = await answerableBy(c.var.db, c.var.principal);
    const own = viewers.find(({ id }) => id === c.var.principal.viewerId) ?? (viewers.length === 1 ? viewers[0] : undefined);
    return own ? c.redirect(`/${base}/${own.slug}`, 303) : page(c);
  };

  // One viewer has nothing to label (SPEC §4.5), and nobody to compare with: for them the pages do not exist
  const withSeveralViewers = async (c: Context<AccessEnv>) =>
    (await currentSettings(c.var.db, config)).viewers.length > 1 ? page(c) : c.body(null, 404);

  return new Hono<AccessEnv>()
    .get('/assets/*', builtAssets)
    .get('/icons/*', appIcons)
    .get('/manifest.webmanifest', webManifest(config.addon.name))
    .get('/sw.js', serviceWorker)
    .get('/', page)
    .get('/join', page)
    // Of an invited household alone
    .get('/welcome', (c) => (c.var.db.household === FIRST_HOUSEHOLD ? c.body(null, 404) : page(c)))
    .get('/more', page)
    .get('/about', page)
    .get('/start', page)
    .get('/notifications', page)
    .get('/accounts', page)
    .get('/dismiss', page)
    .get('/dossier', page)
    .get('/people', page)
    .get('/watch', page)
    .get('/search', page)
    // Where the rows were, for the admin alone (SPEC §8.3)
    .get('/rows', (c) => c.redirect('/watch', 303))
    .get('/arrange', page)
    .get('/stats', page)
    .get('/status', page)
    .get('/ai', page)
    .get('/settings', page)
    .get('/title/:id', page)
    .get('/category/:subject', page)
    .get('/rate', ownPages('rate'))
    .get('/tastes', ownPages('tastes'))
    .get('/rate/:viewer', page)
    .get('/tastes/:viewer', page)
    .get('/verdicts', ownPages('verdicts'))
    .get('/verdicts/:viewer', page)
    .get('/outside', ownPages('outside'))
    .get('/outside/:viewer', page)
    // Where Trakt sends the browser back to. It holds no data, and a redirect to sign in would keep Trakt's code in an address
    .get('/trakt/return', page)
    .get('/setup', async (c) => ((await hasAccounts()) ? c.body(null, 404) : page(c)))
    .get('/sign-in', async (c) => ((await hasAccounts()) ? page(c) : c.redirect('/setup', 303)))
    .get('/invite', page)
    // The system admin's: `access` answers 404 to everybody else
    .get('/system', page)
    .get('/system/households', page)
    .get('/system/results', page)
    .get('/system/jobs', page)
    .get('/system/backups', page)
    .get('/system/settings', page)
    .get('/system/sign-in', (c) => c.redirect('/sign-in', 303))
    .get('/system/join', page)
    .get('/label', withSeveralViewers)
    .get('/in-common', withSeveralViewers);
}
