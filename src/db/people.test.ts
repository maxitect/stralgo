import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { readFavourites } from './people.js';
import { people, personTastes, titlePeople, titles, viewers } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { searchPeople } from './title-search.js';

const db = useTestDb();

async function seed() {
  const [viewer] = await db.insert(viewers).values({ slug: 'alex', name: 'Alex', position: 0 }).returning();
  await db.insert(people).values({ id: 1, name: '100% Invented' });
  await db.insert(titles).values({ imdbId: 'tt9900001', name: 'A Film', type: 'movie' });
  await db.insert(titlePeople).values({ titleId: 'tt9900001', personId: 1, role: 'director' });
  return viewer!.id;
}

const stored = async () => (await db.select().from(personTastes)).map((row) => `${row.personId} ${row.answer}`);

describe('favourites', () => {
  it('are the people a viewer loves or calls an all-time favourite, each with the answer', async () => {
    const viewerId = await seed();
    await db.insert(people).values([
      { id: 2, name: 'Another' },
      { id: 3, name: 'Best Invented' },
    ]);
    await db.insert(personTastes).values([
      { viewerId, personId: 1, answer: 'love' },
      { viewerId, personId: 2, answer: 'never' },
      { viewerId, personId: 3, answer: 'favourite' },
    ]);
    expect(await readFavourites(db)).toEqual([
      { viewerId, personId: 1, name: '100% Invented', answer: 'love' },
      { viewerId, personId: 3, name: 'Best Invented', answer: 'favourite' },
    ]);
  });
});

// The previous version serves while the migration runs, and knows `favourite_people` alone
describe('the favourite_people view', () => {
  const add = (viewerId: number) =>
    db.execute(sql`insert into favourite_people (viewer_id, person_id) values (${viewerId}, 1) on conflict do nothing`);
  const read = async () => (await db.execute(sql`select viewer_id, person_id from favourite_people`)).rows;
  const remove = (viewerId: number) =>
    db.execute(sql`delete from favourite_people where viewer_id = ${viewerId} and person_id = 1`);

  it('reads, adds once and removes a loved person', async () => {
    const viewerId = await seed();
    await add(viewerId);
    await add(viewerId);
    expect(await stored()).toEqual(['1 love']);
    expect(await read()).toEqual([{ viewer_id: viewerId, person_id: 1 }]);
    await remove(viewerId);
    expect(await stored()).toEqual([]);
  });

  it('leaves another answer as it is', async () => {
    const viewerId = await seed();
    await db.insert(personTastes).values({ viewerId, personId: 1, answer: 'never' });
    await add(viewerId);
    await remove(viewerId);
    expect(await stored()).toEqual(['1 never']);
    expect(await read()).toEqual([]);
  });
});

describe('searchPeople', () => {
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
