import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { envSchema } from '../env.js';

/**
 * Whether the refresh job may call the Claude API (SPEC §7.4). While it is `on`, that job alone rewrites dossiers, and
 * the curator's revisions are left out.
 */
export function refreshState(config: Pick<z.infer<typeof configSchema>, 'dossierRefresh'>): 'on' | 'off' | 'no key' {
  if (!config.dossierRefresh.enabled) return 'off';
  return envSchema.pick({ ANTHROPIC_API_KEY: true }).parse(process.env).ANTHROPIC_API_KEY ? 'on' : 'no key';
}
