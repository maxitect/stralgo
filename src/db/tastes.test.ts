import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  companies,
  companyTastes,
  conceptTastes,
  keywords,
  keywordTastes,
  networks,
  networkTastes,
  people,
  personTastes,
  neverCandidates,
  neverChecks,
  tasteOffers,
  titleCompanies,
  titles,
  viewers,
} from './schema/index.js';
import {
  deleteConceptTaste,
  deletePersonTaste,
  changeNever,
  keepTasteOffer,
  markNeverCheck,
  readNeverCandidates,
  readNeverChecks,
  showNeverCheck,
  writeNeverCandidates,
  readStatedTastes,
  readTasteOffers,
  showTasteOffer,
  unkeepTasteOffer,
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
    await writePersonTaste(db, { ...person, answer: 'love', answeredAt: at(2000) });
    await writePersonTaste(db, { ...person, answer: 'less', answeredAt: at(1000) });
    await writeConceptTaste(db, { ...concept, answer: 'never', answeredAt: at(2000) });
    await writeConceptTaste(db, { ...concept, answer: 'fine', answeredAt: at(1000) });
    await deletePersonTaste(db, person, at(1500));
    await deleteConceptTaste(db, concept, at(1500));
    expect(await readStatedTastes(db)).toMatchObject({
      people: [{ personId: 1, answer: 'love' }],
      concepts: [{ concept: 'horror', answer: 'never' }],
    });
    await deletePersonTaste(db, person, at(2000));
    await deleteConceptTaste(db, concept, at(2000));
    expect(await readStatedTastes(db)).toEqual({ people: [], concepts: [] });
  });

  it('hold no look before the answer', async () => {
    const viewerId = await seed();
    await db.insert(companies).values({ id: 1, name: 'Invented Studio' });
    await db.insert(networks).values({ id: 2, name: 'Invented Channel' });
    await db.insert(keywords).values({ id: 3, name: 'invented place' });
    const given = { viewerId, answer: 'love' as const, answeredAt: at(2000) };
    const insert = (confirmedAt: Date) => [
      () => db.insert(personTastes).values({ ...given, personId: 1, confirmedAt }),
      () => db.insert(conceptTastes).values({ ...given, concept: 'horror', confirmedAt }),
      () => db.insert(companyTastes).values({ ...given, companyId: 1, confirmedAt }),
      () => db.insert(networkTastes).values({ ...given, networkId: 2, confirmedAt }),
      () => db.insert(keywordTastes).values({ ...given, keywordId: 3, confirmedAt }),
    ];
    for (const write of insert(at(1000))) await expect(write()).rejects.toThrow();
    for (const write of insert(at(2000))) await write();
  });

  it('hold an answer about a keyword as one about a concept', async () => {
    const viewerId = await seed();
    await db.insert(keywords).values({ id: 3, name: 'invented place' });
    const key = { viewerId, concept: 'keyword-3' };
    await writeConceptTaste(db, { ...key, answer: 'never', answeredAt: at(2000) });
    await writeConceptTaste(db, { ...key, answer: 'less', answeredAt: at(1000) });
    expect((await readStatedTastes(db)).concepts).toMatchObject([{ concept: 'keyword-3', name: 'invented place', answer: 'never' }]);
    await deleteConceptTaste(db, key, at(2000));
    expect(await db.select().from(keywordTastes)).toEqual([]);
    await expect(db.insert(keywordTastes).values({ viewerId, keywordId: 4, answer: 'never' })).rejects.toThrow();
  });

  it('hold one offer a day, about one thing, and what became of it', async () => {
    const viewerId = await seed();
    await db.insert(keywords).values({ id: 3, name: 'invented place' });
    const offer = { viewerId, offeredOn: '2026-01-06', concept: 'keyword-3' };
    await showTasteOffer(db, offer, 'rate', at(1000));
    await showTasteOffer(db, { ...offer, concept: 'horror' }, 'tastes', at(2000));
    expect(await readTasteOffers(db, viewerId)).toEqual([{ ...offer, kind: 'refused', rateAt: at(1000), tastesAt: null, keptAt: null }]);
    await showTasteOffer(db, offer, 'tastes', at(3000));
    await keepTasteOffer(db, offer, at(4000));
    const kept = { ...offer, kind: 'refused', rateAt: at(1000), tastesAt: at(3000), keptAt: at(4000) };
    expect(await readTasteOffers(db, viewerId)).toEqual([kept]);
    await unkeepTasteOffer(db, offer, at(3999));
    await unkeepTasteOffer(db, { ...offer, concept: 'horror' }, at(5000));
    expect(await readTasteOffers(db, viewerId)).toEqual([kept]);
    await unkeepTasteOffer(db, offer, at(4000));
    expect(await readTasteOffers(db, viewerId)).toEqual([{ ...kept, keptAt: null }]);

    const day = { viewerId, offeredOn: '2026-01-07' };
    await expect(db.insert(tasteOffers).values(day)).rejects.toThrow();
    await expect(db.insert(tasteOffers).values({ ...day, concept: 'horror', keywordId: 3 })).rejects.toThrow();
    await expect(db.insert(tasteOffers).values({ ...day, concept: 'Not a slug' })).rejects.toThrow();
    await expect(db.insert(tasteOffers).values({ ...day, keywordId: 4 })).rejects.toThrow();
    await expect(db.insert(tasteOffers).values({ ...day, offeredOn: '2026-01-06', concept: 'horror' })).rejects.toThrow();
    await db.insert(tasteOffers).values({ ...day, concept: 'horror' });
  });

  it('hold an offer to think again about any subject, apart from one of what is turned down', async () => {
    const viewerId = await seed();
    await db.insert(companies).values({ id: 5, name: 'Invented Studio' });
    await db.insert(networks).values({ id: 6, name: 'Invented Channel' });
    await db.insert(keywords).values({ id: 3, name: 'invented place' });
    const subjects = ['horror', 'keyword-3', 'studio-5', 'channel-6', 'p1'];
    for (const [i, concept] of subjects.entries()) {
      const offer = { viewerId, offeredOn: `2026-01-0${i + 1}`, kind: 'doubted' as const, concept };
      await showTasteOffer(db, offer, 'rate', at(1000));
      await showTasteOffer(db, { ...offer, kind: 'refused' }, 'tastes', at(1000));
      await keepTasteOffer(db, offer, at(2000));
      await unkeepTasteOffer(db, { ...offer, kind: 'refused' }, at(3000));
      expect((await readTasteOffers(db, viewerId))[0]).toEqual({ ...offer, rateAt: at(1000), tastesAt: null, keptAt: at(2000) });
      await unkeepTasteOffer(db, offer, at(3000));
      expect((await readTasteOffers(db, viewerId))[0]).toMatchObject({ concept, keptAt: null });
    }
    const day = { viewerId, offeredOn: '2026-01-07' };
    await expect(db.insert(tasteOffers).values({ ...day, concept: 'horror', personId: 1 })).rejects.toThrow();
    await expect(db.insert(tasteOffers).values({ ...day, companyId: 5, networkId: 6 })).rejects.toThrow();
    for (const unknown of [{ companyId: 9 }, { networkId: 9 }, { personId: 9 }]) {
      await expect(db.insert(tasteOffers).values({ ...day, ...unknown })).rejects.toThrow();
    }
  });

  it('hold the checks of a never, a title once, about one thing', async () => {
    const viewerId = await seed();
    await db.insert(titles).values(['tt9900001', 'tt9900002'].map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
    const check = { viewerId, titleId: 'tt9900001' };
    await showNeverCheck(db, { ...check, key: 'p1' }, at(1000));
    await showNeverCheck(db, { ...check, key: 'p1' }, at(2000));
    expect(await readNeverChecks(db, viewerId)).toEqual([{ titleId: check.titleId, key: 'p1', checkedAt: at(2000), stillAt: null }]);
    expect(await markNeverCheck(db, check, at(3000))).toBe(true);
    // One that was on its way when they answered
    await showNeverCheck(db, { ...check, key: 'p1' }, at(4000));
    expect(await readNeverChecks(db, viewerId)).toMatchObject([{ checkedAt: at(2000), stillAt: at(3000) }]);
    expect(await markNeverCheck(db, { ...check, titleId: 'tt9900002' }, at(3000))).toBe(false);

    const row = { viewerId, titleId: 'tt9900002', checkedAt: at(2000) };
    for (const wrong of [{}, { concept: 'horror', personId: 1 }, { concept: 'No Slug' }, { personId: 9 }, { concept: 'horror', stillAt: at(1999) }, { concept: 'horror', titleId: 'tt9900009' }, { concept: 'horror', titleId: 'tt9900001' }, { concept: 'horror', viewerId: 99 }]) {
      await expect(db.insert(neverChecks).values({ ...row, ...wrong })).rejects.toThrow();
    }
    await db.insert(neverChecks).values({ ...row, concept: 'horror', stillAt: at(2000) });
  });

  it('hold the candidates for a check, written only where they differ', async () => {
    const viewerId = await seed();
    const ids = ['tt9900001', 'tt9900002', 'tt9900003'];
    await db.insert(titles).values(ids.map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
    const of = (...titleIds: string[]) => titleIds.map((titleId) => ({ viewerId, titleId }));
    // Where each row lies, which a rewrite moves
    const placed = async () => (await db.execute<{ title_id: string; ctid: string }>(sql`select title_id, ctid::text from never_candidates order by 1`)).rows;
    await writeNeverCandidates(db, of(ids[0]!, ids[1]!));
    const before = await placed();
    await writeNeverCandidates(db, of(ids[0]!, ids[1]!));
    expect(await placed()).toEqual(before);
    await writeNeverCandidates(db, of(ids[1]!, ids[2]!));
    expect(await readNeverCandidates(db, viewerId)).toEqual([ids[1], ids[2]]);
    await expect(db.insert(neverCandidates).values(of('tt9900009'))).rejects.toThrow();
    await expect(db.insert(neverCandidates).values(of(ids[1]!))).rejects.toThrow();
    await writeNeverCandidates(db, []);
    expect(await readNeverCandidates(db, viewerId)).toEqual([]);
  });

  it('give a never back as it was, date and all, unless a newer answer stands', async () => {
    const viewerId = await seed();
    const subjects = { p1: () => db.select().from(personTastes), horror: () => db.select().from(conceptTastes) };
    for (const [key, rows] of Object.entries(subjects)) {
      const write = (answer: 'never' | 'love', ms: number) =>
        key === 'p1' ? writePersonTaste(db, { viewerId, personId: 1, answer, answeredAt: at(ms) }) : writeConceptTaste(db, { viewerId, concept: key, answer, answeredAt: at(ms) });
      expect(await changeNever(db, viewerId, key, null, at(2000), null)).toBeUndefined();
      await write('never', 1000);
      const given = await rows();
      for (const answer of ['less', null] as const) {
        const undo = await changeNever(db, viewerId, key, answer, at(2000), null);
        expect(await rows()).toMatchObject(answer ? [{ answer, answeredAt: at(2000) }] : []);
        expect(await undo!()).toBe(true);
        expect(await rows()).toEqual(given);
        const late = await changeNever(db, viewerId, key, answer, at(2000), null);
        await write('love', 3000);
        expect(await late!()).toBe(false);
        expect(await rows()).toMatchObject([{ answer: 'love' }]);
        await db.delete(key === 'p1' ? personTastes : conceptTastes);
        await write('never', 1000);
      }
    }
  });

  it('leave out fine, skip and a viewer who is gone', async () => {
    const viewerId = await seed();
    const [sam] = await db.insert(viewers).values({ slug: 'sam', name: 'Sam', position: 1, active: false }).returning();
    await db.insert(personTastes).values([
      { viewerId, personId: 1, answer: 'fine' },
      { viewerId: sam!.id, personId: 1, answer: 'never' },
    ]);
    await db.insert(conceptTastes).values({ viewerId, concept: 'horror', answer: 'skip' });
    expect(await readStatedTastes(db)).toEqual({ people: [], concepts: [] });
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
