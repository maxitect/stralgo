import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** The version that runs here, the same for every package (SPEC §10.6). A release changes it, never a hand. */
export const VERSION = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))).version;
