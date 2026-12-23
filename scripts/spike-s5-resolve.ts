// Spike S5, throwaway. AC2: per run, picks returned, resolved to an IMDb id and already in the library.
// Ids come from a hand-filled resolved.json beside the output: {"<pick number from 1>": "tt…"}.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { libraryItemSchema } from '../src/sources/stremio.js';
import { curatorDir, root } from './spike-s5-common.js';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { library: { type: 'string' } } });
if (!positionals.length) {
  console.error('Usage: spike-s5-resolve.ts <run dir>… [--library <capture.json>]');
  process.exit(1);
}

const captureDir = join(root, '.private', 'stremio');
const latest = () => readdirSync(captureDir).filter((name) => name.startsWith('library-')).sort().at(-1) ?? '';
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const library = z
  .array(libraryItemSchema)
  .parse(readJson(values.library ?? join(captureDir, latest())));

const normalise = (title: string) => title.normalize('NFKD').toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');
const picksSchema = z.object({
  picks: z.array(z.object({ title: z.string(), type: z.enum(['movie', 'series']) })),
});
const resolvedSchema = z.record(z.string(), z.string().regex(/^tt\d+$/));

for (const dir of positionals.map((path) => resolve(curatorDir, path))) {
  const { picks } = picksSchema.parse(readJson(join(dir, 'output.json')));
  const handFile = join(dir, 'resolved.json');
  const resolved = existsSync(handFile) ? resolvedSchema.parse(readJson(handFile)) : {};
  const known = picks.filter((pick, index) =>
    library.some(
      (item) =>
        item._id === resolved[index + 1] ||
        (item.type === pick.type && normalise(item.name) === normalise(pick.title)),
    ),
  );
  console.log(`run: ${dir}`);
  console.log(`picks returned: ${picks.length}`);
  console.log(
    `resolved to an IMDb id: ${picks.filter((_, index) => resolved[index + 1]).length}${existsSync(handFile) ? '' : ' (no resolved.json yet)'}`,
  );
  console.log(`already in the library: ${known.length}`);
}
