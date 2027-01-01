import { beforeEach, describe, expect, it } from 'vitest';
import { concepts } from '../engine/concepts.js';
import { categoriesHash } from '../sources/categories.js';
import { definitions } from '../sources/category-definitions.js';
import { closeCall, inputHash, openCall, readFacts, readStates, startRun, versionId } from './categories.js';
import { titles, titleWikidataGenres, titleWikipediaCategories, wikidataGenres, wikipediaCategories } from './schema/index.js';
import { readListedTitles } from './tastes.js';
import { useTestDb } from './test-db.js';
import { readWikidataGenres, readWikipediaCategories } from './wiki.js';

const db = useTestDb();
const NOW = new Date('2026-12-28T05:55:00Z');
const [judged, other] = ['tt9900001', 'tt9900002'];

/** Files both titles under everything that Wikidata and Wikipedia call here. */
async function name(genres: string[], categories: string[]) {
  const ids = await db.insert(wikipediaCategories).values(categories.map((one) => ({ name: one }))).returning();
  await db.insert(wikidataGenres).values(genres.map((one, i) => ({ id: `Q${i + 1}`, name: one })));
  for (const titleId of [judged!, other!]) {
    await db.insert(titleWikidataGenres).values(genres.map((_, i) => ({ titleId, genreId: `Q${i + 1}` })));
    await db.insert(titleWikipediaCategories).values(ids.map(({ id }) => ({ titleId, categoryId: id })));
  }
}

beforeEach(async () => {
  await db.insert(titles).values([judged!, other!].map((imdbId) => ({ imdbId, name: 'First Film', type: 'movie' as const, overview: 'About it.', enrichedAt: NOW })));
  const version = await versionId(categoriesHash, definitions);
  const run = await startRun({ kind: 'all', versionId: version, model: 'a-model', startedAt: NOW });
  const asked = [[{ titleId: judged!, inputHash: inputHash('About it.', []) }]];
  const call = await openCall({ runId: run.id, batched: false, reservedUsd: 0 }, asked, { perRun: 1, perMonth: 1 }, 'UTC', NOW);
  await closeCall(call!, {
    costUsd: 0,
    outcomes: new Map([[judged!, 'judged' as const]]),
    judged: new Map([[judged!, [{ category: 'drama', verdict: 'about' as const, reason: 'a drama' }]]]),
    now: NOW,
  });
});

describe('what Wikidata and Wikipedia call a title', () => {
  const both = [['vigilante film', 'spy film', 'dystopian film'], ['American vigilante films', 'British spy films', '2000s dystopian films']] as const;

  it('puts one that was not judged in a concept, and goes against no judgement, even when the two agree', async () => {
    await name([...both[0]], [...both[1]]);
    const found = await readListedTitles(db, concepts.filter(({ slug }) => ['revenge', 'spies', 'apocalypse', 'drama'].includes(slug)));
    for (const slug of ['revenge', 'spies', 'apocalypse']) expect(found.get(slug), slug).toEqual(new Set([other]));
    expect(found.get('drama')).toEqual(new Set([judged]));
  });

  it('makes no judgement count as out of date', async () => {
    const before = await readStates(1);
    await name([...both[0]], [...both[1]]);
    expect(await readStates(1)).toEqual(before);
    const state = before.find(({ titleId }) => titleId === judged)!;
    expect(state.judged!.inputHash).toBe(state.inputHash);
  });

  it('is told to the model by its source, but for what the list does not know', async () => {
    await name(['heist film', 'Hopecore'], ['2000s heist films', 'Films shot in Iceland', 'Films about astronauts']);
    expect((await readFacts([other!])).get(other!)).toMatchObject({ wikidataGenres: ['heist film'], wikipediaCategories: ['2000s heist films'] });
  });

  it('is found by name, for all titles or some', async () => {
    await name(['heist film', 'drama film'], ['British gangster films', 'American gangster films']);
    const british = (one: string) => /^(?:.* )?British /.test(one);
    expect(await readWikipediaCategories(british)).toHaveLength(2);
    expect(await readWikipediaCategories(british, [other!])).toEqual([{ titleId: other, name: 'British gangster films' }]);
    expect(await readWikidataGenres((one) => one === 'heist film', [judged!])).toEqual([{ titleId: judged, name: 'heist film' }]);
    expect(await readWikidataGenres(() => false)).toEqual([]);
  });
});
