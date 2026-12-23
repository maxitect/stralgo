import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadLibraryRows } from '../test-library.js';
import { engagement } from './engagement.js';

// The capture is in the main checkout's `.private/`, which a worktree shares through git. Outside git: this folder's
const git = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
const folder = join(git.status === 0 ? dirname(git.stdout.trim()) : '.', '.private', 'stremio');
const capture = existsSync(folder)
  ? readdirSync(folder)
      .filter((name) => /^library-\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .sort()
      .at(-1)
  : undefined;

describe.skipIf(!capture)('the real library', () => {
  it('gives every IMDb item a kind, and prints counts only', () => {
    const items = loadLibraryRows(join(folder, capture!)).map((row) => row as Parameters<typeof engagement>[0]);
    const today = new Date(`${capture!.slice('library-'.length, -'.json'.length)}T23:59:59Z`);
    const counts: Record<string, number> = {};
    // The capture holds no episode lists, so series are judged from their playback state alone
    for (const item of items) {
      const { kind } = engagement(item, [], [], today);
      const key = `${item.stremioType} ${kind}`;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    const sum = Object.values(counts).reduce((total, count) => total + count, 0);
    process.stdout.write(`${JSON.stringify(counts, null, 2)}\nsum ${sum} of ${items.length} items with a tt id\n`);
    expect(sum).toBe(items.length);
    expect(items.length).toBeGreaterThan(0);
  });
});
