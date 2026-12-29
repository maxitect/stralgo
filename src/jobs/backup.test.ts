import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '../db/index.js';
import { useTestDb } from '../db/test-db.js';
import { backup, pgDump } from './backup.js';

useTestDb();

const complete = '--\n-- PostgreSQL database dump\n--\n\n-- PostgreSQL database dump complete\n--\n\n\\unrestrict abc\n\n';

/** Stands in for pg_dump, which the test machine need not have in the server's version. */
const fakeDump =
  (output: string, code = 0): typeof pgDump =>
  () =>
    spawn(
      process.execPath,
      ['-e', `process.stdout.write(${JSON.stringify(output)}); process.stderr.write('boom'); process.exitCode = ${code}`],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );

const old = Array.from({ length: 9 }, (_, index) => `stralgo-2026-01-0${index + 1}.sql.gz`);
let directory: string;

const files = async () => (await readdir(directory)).sort();

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'stralgo-backup-'));
  await Promise.all([...old, 'notes.txt'].map((name) => writeFile(join(directory, name), 'dummy')));
  vi.stubEnv('BACKUP_DIR', directory);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

describe('backup', () => {
  const today = () => `stralgo-${new Date().toISOString().slice(0, 10)}.sql.gz`;

  it('writes a private gzipped dump and keeps the 8 newest', async () => {
    await backup(fakeDump(complete));
    expect(await files()).toEqual(['notes.txt', ...old.slice(2), today()]);
    expect((await stat(join(directory, today()))).mode & 0o777).toBe(0o600);
    expect(gunzipSync(await readFile(join(directory, today()))).toString()).toBe(complete);
  });

  it.each([
    ['is cut short', fakeDump('--\n-- PostgreSQL database dump\n--\n'), 'does not end with'],
    ['has data after the marker', fakeDump(`${complete}COPY public.titles FROM stdin;\n`), 'does not end with'],
    ['comes from a failed pg_dump', fakeDump(complete, 1), 'pg_dump failed (1): boom'],
  ])('keeps every file when the dump %s', async (_case, dump, message) => {
    await expect(backup(dump)).rejects.toThrow(message);
    expect(await files()).toEqual(['notes.txt', ...old]);
  });

  it('keeps every file when pg_dump cannot be started', async () => {
    const missing: typeof pgDump = () => spawn('no-such-pg-dump', [], { stdio: ['ignore', 'pipe', 'pipe'] });
    await expect(backup(missing)).rejects.toThrow('ENOENT');
    expect(await files()).toEqual(['notes.txt', ...old]);
  });

  it('writes nothing while another backup holds the lock', async () => {
    const other = createDb(process.env.DATABASE_URL!);
    try {
      await other.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('stralgo.backup'))`);
        const dump = vi.fn(fakeDump(complete));
        await backup(dump);
        expect(dump).not.toHaveBeenCalled();
      });
    } finally {
      await other.$client.end();
    }
    expect(await files()).toEqual(['notes.txt', ...old]);
  });

  it('fails without ending the process when the database drops the connection that holds the lock', async () => {
    const other = createDb(process.env.DATABASE_URL!);
    const slowDump: typeof pgDump = () => {
      void other
        .execute(
          sql`select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and granted
            and database = (select oid from pg_database where datname = current_database())`,
        )
        .then();
      return spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(1), 500)'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    };
    try {
      await expect(backup(slowDump)).rejects.toThrow('rollback');
    } finally {
      await other.$client.end();
    }
    expect(await files()).toEqual(['notes.txt', ...old]);
  });

  it('removes the partial file of a killed run', async () => {
    await writeFile(join(directory, '.stralgo-2026-01-01.sql.gz.partial'), 'half');
    await backup(fakeDump(complete));
    expect((await files()).some((name) => name.endsWith('.partial'))).toBe(false);
  });

  it('leaves out the vectors and the grants, and gives pg_dump the password in its environment', async () => {
    const child = pgDump('postgres://someone:s3cret-word@127.0.0.1:1/nowhere');
    child.on('error', () => {});
    child.kill();
    expect(child.spawnargs).toEqual(['pg_dump', '--exclude-table-data=public.title_embeddings', '--no-privileges']);
  });
});
