import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { people, personRoleTallies, titleOpinions, titlePeople, titles, viewers } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { forgetCategoryMembers } from '../db/title-search.js';
import { ensureViewers } from '../db/viewers.js';
import type { rateCardSchema } from './schema/rate.js';
import type { searchPageSchema } from './schema/title-search.js';

const db = useTestDb();

type Page = z.infer<typeof searchPageSchema>;
type Card = z.infer<typeof rateCardSchema>;

const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' });
// Six films of one invented director, so that the group shows fewer than it holds
const films = Array.from({ length: 6 }, (_, at) => `tt990010${at}`);

async function app() {
  const hono = signedInApp({ token: 'e'.repeat(64), config });
  return async <T>(path: string) => (await (await hono.request(path)).json()) as T;
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  forgetCategoryMembers();
  await ensureViewers(db, config);
  await db.insert(titles).values(films.map((imdbId, at) => ({ imdbId, name: `Invented Film ${at}`, type: 'movie' as const })));
  await db.insert(people).values({ id: 1, name: 'Ottoline Brask' });
  await db.insert(titlePeople).values(films.map((titleId) => ({ titleId, personId: 1, role: 'director' as const })));
  const [viewer] = await db.select().from(viewers);
  await db.insert(titleOpinions).values({ titleId: films[0]!, viewerId: viewer!.id, opinion: 'liked' });
});

describe('the search on every page', () => {
  it('shows a few of a group, and opens it to all of them', async () => {
    const get = await app();
    const [group] = (await get<Page>('/api/search?q=brask')).groups;
    expect(group).toMatchObject({ label: 'Directed by Ottoline Brask', total: 6, subject: 'p1' });
    expect(group!.titles).toHaveLength(4);
    const opened = await get<Page>(`/api/search?q=brask&group=${group!.key}&from=4`);
    expect(opened.groups.map(({ titles: shown }) => shown.map(({ id }) => id))).toEqual([films.slice(4)]);
  });

  it('says what a person does, where it is known', async () => {
    const get = await app();
    expect((await get<Page>('/api/search?q=brask')).groups[0]).not.toHaveProperty('roles');
    await db.update(people).set({ factsFetchedAt: new Date() }).where(eq(people.id, 1));
    await db.insert(personRoleTallies).values({ personId: 1, role: 'director', titles: 6, weight: 600 });
    expect((await get<Page>('/api/search?q=brask')).groups[0]).toMatchObject({ roles: 'Director' });
  });

  it('holds the viewer’s own answers where the address names them, and no viewer’s where it does not', async () => {
    const get = await app();
    const titlesOf = async (path: string) => (await get<Page>(path)).groups.flatMap((group) => group.titles);
    expect((await titlesOf('/api/search/alex?q=brask'))[0]).toMatchObject({ opinion: 'liked' });
    expect((await titlesOf('/api/search?q=brask')).every((title) => !title.opinion && !title.note)).toBe(true);
  });

  it('gives the card of a person, to answer there', async () => {
    const get = await app();
    expect(await get('/api/search/alex/card?subject=p1')).toMatchObject({ id: 'p1', name: 'Ottoline Brask', meta: '6 titles' });
  });

  it('lists thirty titles by name on Not for me, and says when there are more', async () => {
    const more = Array.from({ length: 25 }, (_, at) => ({ imdbId: `tt99002${String(at).padStart(2, '0')}`, name: `Copper ${at}`, type: 'movie' as const }));
    await db.insert(titles).values(more);
    const get = await app();
    const counted = async () => {
      const { sections, more: rest } = await get<{ sections: { entries: unknown[] }[]; more: boolean }>('/api/dismiss?q=copper');
      return [sections[0]!.entries.length, rest];
    };
    expect(await counted()).toEqual([25, false]);
    await db.insert(titles).values(more.map((one, at) => ({ ...one, imdbId: `tt99003${String(at).padStart(2, '0')}` })));
    expect(await counted()).toEqual([30, true]);
  });

  it('gives Rate the same groups, each card with the one it was found in', async () => {
    const get = await app();
    const cards = await get<Card[]>('/api/rate/alex/search?q=brask');
    expect(cards.map(({ group }) => group!.label)).toEqual(Array(4).fill('Directed by Ottoline Brask'));
  });
});
