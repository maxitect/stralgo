import { Hono, type MiddlewareHandler } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import type { AuthFor } from '../auth/auth.js';
import type { configSchema } from '../config.js';
import { accountsApi } from './accounts.js';
import { aiApi } from './ai.js';
import { categoryApi } from './category.js';
import { curatorTracesApi } from './curator-traces.js';
import { dismissApi } from './dismiss.js';
import { dossierApi } from './dossier.js';
import { aboutApi, experimentsApi } from './experiments.js';
import { homeRowsApi } from './home-rows.js';
import { inCommonApi } from './in-common.js';
import { labelApi } from './label.js';
import { leaveApi } from './leave.js';
import { lookupApi } from './lookup.js';
import { notificationsApi } from './notifications.js';
import { outsideApi } from './outside.js';
import { peopleApi } from './people.js';
import { pickedApi } from './picked.js';
import { rateApi } from './rate.js';
import { rowsApi } from './rows.js';
import { searchApi } from './title-search.js';
import { sessionApi } from './session.js';
import { settingsApi } from './settings.js';
import { startApi } from './start.js';
import { statsApi } from './stats.js';
import { passwordSignIn } from './password-sign-in.js';
import { sharingApi } from './sharing.js';
import { systemApi } from './system.js';
import { statusApi } from './status.js';
import { stremioApi } from './stremio.js';
import { tastesApi } from './tastes.js';
import { titleApi } from './title.js';
import { tvApi } from './tv.js';
import { answerSaver } from './undo.js';
import { viewersApi, welcomeApi } from './welcome.js';
import { verdictsApi, verdictStatsApi } from './verdicts.js';
import { whoApi } from './who.js';
import { undoStore } from './who-undo.js';

/** One viewer has nothing to label (SPEC §4.5), and nobody to compare with: for them the routes do not exist. */
const withSeveralViewers: MiddlewareHandler<AccessEnv> = async (c, next) =>
  c.var.config.viewers.length > 1 ? next() : c.body(null, 404);

/**
 * The JSON the front end reads and writes. Who may call each route is decided by `access`, which goes in front. `file` is
 * `config.json`.
 */
export function apiRoutes(authFor: AuthFor, file: z.infer<typeof configSchema>, token: string, setupCode: string | undefined, pushKey?: string) {
  const save = answerSaver();
  const undos = undoStore();
  const signIn = passwordSignIn(authFor);
  return new Hono<AccessEnv>()
    .route('/', sessionApi())
    .route('/', accountsApi(authFor, file, setupCode, signIn))
    .route('/welcome', welcomeApi())
    .route('/viewers', viewersApi())
    .route('/leave', leaveApi(authFor))
    .route('/rate', rateApi(save, undos))
    .route('/title', titleApi())
    .route('/category', categoryApi())
    .route('/search', searchApi())
    .route('/who', whoApi(undos))
    .route('/notifications', notificationsApi(pushKey))
    .route('/tastes', tastesApi(save, undos))
    .route('/start', startApi(file, token))
    .route('/lookup', lookupApi())
    .route('/outside', outsideApi())
    .route('/dismiss', dismissApi())
    .route('/dossier', dossierApi())
    .route('/people', peopleApi())
    .route('/rows', rowsApi())
    .route('/picked', pickedApi())
    .route('/tv', tvApi())
    .route('/home-rows', homeRowsApi())
    .route('/stats', statsApi())
    .route('/curator-traces', curatorTracesApi())
    .route('/status', statusApi(authFor))
    .route('/stremio', stremioApi(authFor))
    .route('/ai', aiApi())
    .route('/settings', settingsApi())
    .route('/sharing', sharingApi())
    .route('/experiments', experimentsApi())
    .route('/about', aboutApi())
    .route('/system', systemApi(authFor, file))
    .route('/verdicts', verdictsApi())
    .route('/verdict-stats', verdictStatsApi())
    .use('/label/*', withSeveralViewers)
    .use('/in-common/*', withSeveralViewers)
    .route('/label', labelApi())
    .route('/in-common', inCommonApi());
}
