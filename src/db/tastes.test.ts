import { describe, expect, it } from 'vitest';
import { conceptTastes, people, personTastes, viewers } from './schema/index.js';
import {
  deleteConceptTaste,
  deletePersonTaste,
  readStatedTastes,
  writeConceptTaste,
  writePersonTaste,
} from './tastes.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();

async function seed() {
  const [alex] = await db.insert(viewers).values({ slug: 'alex', name: 'Alex', position: 0 }).returning();
  await db.insert(people).values({ id: 1, name: 'Robin Invented' });
  return alex!.id;
}

const at = (ms: number) => new Date(ms);

describe('tastes', () => {
  it('hold one row per viewer and subject, the newest answer, taken back by no older one', async () => {
    const viewerId = await seed();
    const person = { viewerId, personId: 1 };
    const concept = { viewerId, concept: 'horror' };
    await writePersonTaste({ ...person, answer: 'love', answeredAt: at(2000) });
    await writePersonTaste({ ...person, answer: 'less', answeredAt: at(1000) });
    await writeConceptTaste({ ...concept, answer: 'never', answeredAt: at(2000) });
    await writeConceptTaste({ ...concept, answer: 'fine', answeredAt: at(1000) });
    await deletePersonTaste(person, at(1500));
    await deleteConceptTaste(concept, at(1500));
    expect(await readStatedTastes()).toMatchObject({
      people: [{ personId: 1, answer: 'love' }],
      concepts: [{ concept: 'horror', answer: 'never' }],
    });
    await deletePersonTaste(person, at(2000));
    await deleteConceptTaste(concept, at(2000));
    expect(await readStatedTastes()).toEqual({ people: [], concepts: [] });
  });

  it('leave out fine, skip and a viewer who is gone', async () => {
    const viewerId = await seed();
    const [sam] = await db.insert(viewers).values({ slug: 'sam', name: 'Sam', position: 1, active: false }).returning();
    await db.insert(personTastes).values([
      { viewerId, personId: 1, answer: 'fine' },
      { viewerId: sam!.id, personId: 1, answer: 'never' },
    ]);
    await db.insert(conceptTastes).values({ viewerId, concept: 'horror', answer: 'skip' });
    expect(await readStatedTastes()).toEqual({ people: [], concepts: [] });
  });

  it('refuse an unknown viewer or person, a second row, and a concept that is no slug', async () => {
    const viewerId = await seed();
    const row = { viewerId, personId: 1, answer: 'love' as const };
    await db.insert(personTastes).values(row);
    await expect(db.insert(personTastes).values(row)).rejects.toThrow();
    await expect(db.insert(personTastes).values({ ...row, personId: 2 })).rejects.toThrow();
    await expect(db.insert(personTastes).values({ ...row, viewerId: 99 })).rejects.toThrow();
    await expect(db.insert(conceptTastes).values({ viewerId, concept: 'No Slug', answer: 'love' })).rejects.toThrow();
    await db.insert(conceptTastes).values({ viewerId, concept: 'time-travel', answer: 'love' });
  });
});
