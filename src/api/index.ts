import { Hono } from 'hono';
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
import { statusApi } from './status.js';
import { stremioApi } from './stremio.js';
import { tastesApi } from './tastes.js';
import { titleApi } from './title.js';
import { tvApi } from './tv.js';
import { answerSaver } from './undo.js';
import { verdictsApi, verdictStatsApi } from './verdicts.js';
import { whoApi } from './who.js';
import { undoStore } from './who-undo.js';

/** The JSON the front end reads and writes. Who may call each route is decided by `access`, which goes in front. */
export function apiRoutes(config: z.infer<typeof configSchema>, authFor: AuthFor, setupCode: string | undefined, pushKey?: string) {
  const save = answerSaver();
  const undos = undoStore();
  const api = new Hono<AccessEnv>()
    .route('/', sessionApi(config))
    .route('/', accountsApi(authFor, setupCode))
    .route('/rate', rateApi(save, undos, config))
    .route('/title', titleApi())
    .route('/category', categoryApi())
    .route('/search', searchApi(config))
    .route('/who', whoApi(config, undos))
    .route('/notifications', notificationsApi(config, pushKey))
    .route('/tastes', tastesApi(save, undos, config))
    .route('/start', startApi(config))
    .route('/lookup', lookupApi(config))
    .route('/outside', outsideApi(config))
    .route('/dismiss', dismissApi(config))
    .route('/dossier', dossierApi(config))
    .route('/people', peopleApi())
    .route('/rows', rowsApi(config))
    .route('/picked', pickedApi(config))
    .route('/tv', tvApi(config))
    .route('/home-rows', homeRowsApi(config))
    .route('/stats', statsApi(config))
    .route('/curator-traces', curatorTracesApi(config))
    .route('/status', statusApi(config, authFor))
    .route('/stremio', stremioApi(config, authFor))
    .route('/ai', aiApi(config))
    .route('/settings', settingsApi(config))
    .route('/experiments', experimentsApi(config))
    .route('/about', aboutApi())
    .route('/verdicts', verdictsApi(config))
    .route('/verdict-stats', verdictStatsApi(config));
  // One viewer has nothing to label (SPEC §4.5), and nobody to compare with: the routes do not exist
  return config.viewers.length > 1 ? api.route('/label', labelApi(config)).route('/in-common', inCommonApi()) : api;
}
