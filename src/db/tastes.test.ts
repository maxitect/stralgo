import { describe, expect, it } from 'vitest';
import {
  companies,
  companyTastes,
  conceptTastes,
  networks,
  networkTastes,
  people,
  personTastes,
  titleCompanies,
  titles,
  viewers,
} from './schema/index.js';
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

  it('hold no look before the answer', async () => {
    const viewerId = await seed();
    await db.insert(companies).values({ id: 1, name: 'Invented Studio' });
    await db.insert(networks).values({ id: 2, name: 'Invented Channel' });
    const given = { viewerId, answer: 'love' as const, answeredAt: at(2000) };
    const insert = (confirmedAt: Date) => [
      () => db.insert(personTastes).values({ ...given, personId: 1, confirmedAt }),
      () => db.insert(conceptTastes).values({ ...given, concept: 'horror', confirmedAt }),
      () => db.insert(companyTastes).values({ ...given, companyId: 1, confirmedAt }),
      () => db.insert(networkTastes).values({ ...given, networkId: 2, confirmedAt }),
    ];
    for (const write of insert(at(1000))) await expect(write()).rejects.toThrow();
    for (const write of insert(at(2000))) await write();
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

  it('refuse an unknown viewer, studio or channel, and a second row', async () => {
    const viewerId = await seed();
    await db.insert(companies).values({ id: 1, name: 'Invented Studio' });
    await db.insert(networks).values({ id: 2, name: 'Invented Channel' });
    const studio = { viewerId, companyId: 1, answer: 'love' as const };
    const channel = { viewerId, networkId: 2, answer: 'love' as const };
    await db.insert(companyTastes).values(studio);
    await db.insert(networkTastes).values(channel);
    for (const row of [studio, { ...studio, companyId: 2 }, { ...studio, viewerId: 99 }]) {
      await expect(db.insert(companyTastes).values(row)).rejects.toThrow();
    }
    for (const row of [channel, { ...channel, networkId: 1 }, { ...channel, viewerId: 99 }]) {
      await expect(db.insert(networkTastes).values(row)).rejects.toThrow();
    }
  });
});

describe('the film series and production companies of a title', () => {
  it('are ones that are stored, a company once', async () => {
    const title = { imdbId: 'tt0000001', type: 'movie' as const, name: 'Invented Film' };
    await expect(db.insert(titles).values({ ...title, collectionId: 1 })).rejects.toThrow();
    await db.insert(titles).values(title);
    await db.insert(companies).values({ id: 1, name: 'Invented Studio' });
    const link = { titleId: title.imdbId, companyId: 1 };
    await db.insert(titleCompanies).values(link);
    for (const row of [link, { ...link, companyId: 2 }, { ...link, titleId: 'tt0000002' }]) {
      await expect(db.insert(titleCompanies).values(row)).rejects.toThrow();
    }
  });
});
