import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { envSchema } from '../env.js';

const kept = 8;
const dumpName = /^stralgo-\d{4}-\d{2}-\d{2}\.sql\.gz$/;
const partialName = /^\.stralgo-.*\.partial$/;
// The end of a plain dump. pg_dump 19 writes an \unrestrict line after the marker
const completeEnd = /\n-- PostgreSQL database dump complete\n--\n\n(\\unrestrict \S+\n\n)?$/;

/** A plain-format pg_dump of the database. The connection goes in the environment, never on the command line. */
export function pgDump(databaseUrl: string): ChildProcessByStdio<null, Readable, Readable> {
  const url = new URL(databaseUrl);
  // SPEC §10.4: vectors are recreated from the catalogue. Their table's definition stays in the dump
  // No grants: the learner's user of the database (SPEC §10.5) is not on a server that the dump is restored to
  return spawn('pg_dump', ['--exclude-table-data=public.title_embeddings', '--no-privileges'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
      PGPORT: url.port || '5432',
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
      PGCONNECT_TIMEOUT: '10',
    },
  });
}

/** Streams the dump into a new gzipped file, readable by its owner alone. */
async function writeDump(child: ReturnType<typeof pgDump>, path: string): Promise<void> {
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-2000);
  });
  const exited = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`pg_dump failed (${signal ?? code}): ${stderr.trim()}`)),
    );
  });
  const written = pipeline(child.stdout, createGzip(), createWriteStream(path, { flags: 'wx', mode: 0o600 }));
  try {
    await Promise.all([exited, written]);
  } catch (error) {
    child.kill();
    await Promise.allSettled([written]);
    throw error;
  }
}

async function isComplete(path: string): Promise<boolean> {
  let tail = '';
  await pipeline(createReadStream(path), createGunzip(), async (source: AsyncIterable<Buffer>) => {
    for await (const chunk of source) tail = (tail + chunk.toString('latin1')).slice(-300);
  });
  return completeEnd.test(tail);
}

/** The newest dump in the directory, or null while it holds none. Undefined: this process cannot see the directory. */
export async function latestDump(directory: string) {
  try {
    const name = (await readdir(directory)).filter((file) => dumpName.test(file)).sort().at(-1);
    if (!name) return null;
    const path = join(directory, name);
    const { size, mtime } = await stat(path);
    return { name, path, size, mtime };
  } catch (error) {
    if (['ENOENT', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined;
    throw error;
  }
}

/** Dumps the database into the backup directory and keeps the newest dumps (SPEC §10.6). */
export async function backup(dump: typeof pgDump = pgDump): Promise<void> {
  const { DATABASE_URL: databaseUrl, BACKUP_DIR: directory } = envSchema
    .pick({ DATABASE_URL: true, BACKUP_DIR: true })
    .parse(process.env);

  // The lock lasts as long as the transaction, and also holds back a run in another container
  await getDb().transaction(async (tx) => {
    const { rows } = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext('stralgo.backup')) as locked`);
    if (!rows[0]?.locked) {
      console.log('backup: another backup is running, nothing written');
      return;
    }

    const remove = (name: string) => rm(join(directory, name), { force: true });
    // Left by a run that was killed
    await Promise.all((await readdir(directory)).filter((name) => partialName.test(name)).map(remove));

    const name = `stralgo-${new Date().toISOString().slice(0, 10)}.sql.gz`;
    const partial = join(directory, `.${name}.partial`);
    try {
      await writeDump(dump(databaseUrl), partial);
      if (!(await isComplete(partial))) throw new Error('The dump does not end with "dump complete": discarded');
      await rename(partial, join(directory, name));
    } finally {
      await rm(partial, { force: true });
    }

    const dumps = (await readdir(directory)).filter((file) => dumpName.test(file)).sort();
    await Promise.all(dumps.slice(0, -kept).map(remove));
    const { size } = await stat(join(directory, name));
    console.log(`backup: wrote ${name} (${Math.ceil(size / 1024)} KiB), ${Math.min(dumps.length, kept)} dumps kept`);
  });
}
