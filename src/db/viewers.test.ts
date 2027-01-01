import { readFileSync } from 'node:fs';
import { asc, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { configSchema } from '../config.js';
import { viewers } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { ensureViewers } from './viewers.js';

const db = useTestDb();

const both = configSchema.parse(JSON.parse(readFileSync('config.example.json', 'utf8')));
const alone = { viewers: both.viewers.slice(0, 1) };

const rows = () => db.select().from(viewers).orderBy(asc(viewers.id));
// xmin changes whenever a row is rewritten
const versions = async () => (await db.execute(sql`select id, xmin::text from viewers order by id`)).rows;

describe('ensureViewers', () => {
  it('fills an empty table from a one-viewer configuration', async () => {
    await ensureViewers(db, alone);
    expect(await rows()).toMatchObject([{ slug: 'alex', name: 'Alex', active: true, position: 0 }]);
  });

  it('adds a viewer in configuration order', async () => {
    await ensureViewers(db, alone);
    await ensureViewers(db, both);
    expect(await rows()).toMatchObject([
      { slug: 'alex', active: true, position: 0 },
      { slug: 'sam', active: true, position: 1 },
    ]);
  });

  it('deactivates a removed viewer and reactivates the same row', async () => {
    await ensureViewers(db, both);
    const [, sam] = await rows();

    await ensureViewers(db, alone);
    expect(await rows()).toMatchObject([
      { slug: 'alex', active: true },
      { id: sam!.id, slug: 'sam', active: false },
    ]);

    await ensureViewers(db, both);
    expect(await rows()).toMatchObject([{ slug: 'alex' }, { id: sam!.id, slug: 'sam', active: true }]);
  });

  it('keeps the id of a renamed or reordered viewer', async () => {
    await ensureViewers(db, both);
    const [alex, sam] = await rows();
    await ensureViewers(db, { viewers: [{ slug: 'sam', name: 'Samantha' }, { slug: 'alex', name: 'Alex' }] });
    expect(await rows()).toMatchObject([
      { id: alex!.id, position: 1 },
      { id: sam!.id, name: 'Samantha', position: 0 },
    ]);
  });

  it('writes nothing the second time', async () => {
    await ensureViewers(db, both);
    await ensureViewers(db, alone);
    const before = await versions();
    await ensureViewers(db, alone);
    expect(await versions()).toEqual(before);
  });
});
