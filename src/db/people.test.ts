import { describe, expect, it } from 'vitest';
import { addFavourite, readFavourites, removeFavourite, searchPeople } from './people.js';
import { favouritePeople, people, titlePeople, titles, viewers } from './schema/index.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();

async function seed() {
  const [viewer] = await db.insert(viewers).values({ slug: 'alex', name: 'Alex', position: 0 }).returning();
  await db.insert(people).values({ id: 1, name: '100% Invented' });
  await db.insert(titles).values({ imdbId: 'tt9900001', name: 'A Film', type: 'movie' });
  await db.insert(titlePeople).values({ titleId: 'tt9900001', personId: 1, role: 'director' });
  return viewer!.id;
}

describe('favourite_people', () => {
  it('holds one row per viewer and person', async () => {
    const viewerId = await seed();
    await addFavourite({ viewerId, personId: 1 });
    await addFavourite({ viewerId, personId: 1 });
    expect(await readFavourites()).toEqual([{ viewerId, personId: 1, name: '100% Invented' }]);
    await expect(db.insert(favouritePeople).values({ viewerId, personId: 1 })).rejects.toThrow();
    await removeFavourite({ viewerId, personId: 1 });
    expect(await readFavourites()).toEqual([]);
  });

  it('rejects an unknown viewer or person', async () => {
    const viewerId = await seed();
    await expect(addFavourite({ viewerId, personId: 2 })).rejects.toThrow();
    await expect(addFavourite({ viewerId: viewerId + 1, personId: 1 })).rejects.toThrow();
  });

  it('finds a name typed without its accents or with extra spaces', async () => {
    await seed();
    await db.insert(people).values({ id: 2, name: 'Zoë  Inventée' });
    await db.insert(titlePeople).values({ titleId: 'tt9900001', personId: 2, role: 'cast', billingOrder: 0 });
    for (const query of ['zoe inventee', 'Zoë   Inventée', ' INVENTEE ']) {
      expect(await searchPeople(query, 5)).toMatchObject([{ personId: 2 }]);
    }
  });

  it('reads % and _ in a search as letters', async () => {
    await seed();
    expect(await searchPeople('0% inv', 5)).toMatchObject([{ personId: 1, titles: 1 }]);
    expect(await searchPeople('_00', 5)).toEqual([]);
  });
});
