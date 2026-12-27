import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { envSchema } from '../env.js';

/**
 * Whether dossiers are rewritten, by whoever is chosen for it (SPEC §7.4). While it is `on`, the refresh alone rewrites
 * them, and the curator's revisions are left out.
 */
export function refreshState({ dossierRefresh }: Pick<z.infer<typeof configSchema>, 'dossierRefresh'>): 'on' | 'off' | 'no key' {
  if (!dossierRefresh.enabled) return 'off';
  // Claude Code on the server has its own sign-in
  if (dossierRefresh.runtime === 'host') return 'on';
  return envSchema.pick({ ANTHROPIC_API_KEY: true }).parse(process.env).ANTHROPIC_API_KEY ? 'on' : 'no key';
}
