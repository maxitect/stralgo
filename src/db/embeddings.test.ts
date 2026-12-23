import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { readVectors } from './embeddings.js';
import { currentModel, embeddingModels, titleEmbeddings, titles } from './schema/index.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();
const vector = (first: number, dimension: number = currentModel.dimension) =>
  Array.from({ length: dimension }, (_, index) => (index === 0 ? first : 0));
const row = (titleId: string, modelId: string, first: number) => ({
  titleId,
  modelId,
  embedding: vector(first),
  documentHash: 'hash',
});

async function seed() {
  await db.insert(titles).values(['tt1', 'tt2', 'tt3'].map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
  await db.insert(embeddingModels).values([currentModel, { id: 'earlier-model', dimension: currentModel.dimension }]);
  await db
    .insert(titleEmbeddings)
    .values([row('tt1', currentModel.id, 1), row('tt2', currentModel.id, -1), row('tt3', 'earlier-model', 1)]);
}

describe('readVectors', () => {
  it('reads every vector of the current model', async () => {
    await seed();
    expect(await readVectors()).toEqual(
      new Map([
        ['tt1', vector(1)],
        ['tt2', vector(-1)],
      ]),
    );
  });

  it('reads the given titles only', async () => {
    await seed();
    expect([...(await readVectors(['tt2', 'tt3', 'tt9'])).keys()]).toEqual(['tt2']);
    expect(await readVectors([])).toEqual(new Map());
  });

  it('reads more vectors than one page holds', async () => {
    const ids = Array.from({ length: 2001 }, (_, index) => `tt${String(index).padStart(7, '0')}`);
    await db.insert(titles).values(ids.map((imdbId) => ({ imdbId, name: imdbId, type: 'movie' as const })));
    await db.insert(embeddingModels).values(currentModel);
    await db.insert(titleEmbeddings).values(ids.map((id) => row(id, currentModel.id, 1)));
    expect([...(await readVectors()).keys()]).toEqual(ids);
    expect((await readVectors(ids.slice(500))).size).toBe(1501);
  });
});

describe('title_embeddings', () => {
  const failure = (query: PromiseLike<unknown>) =>
    Promise.resolve(query).then(
      () => undefined,
      (error: { cause?: { message: string } }) => error.cause?.message,
    );

  it('holds one vector per title and model, of the model dimension, for a known model', async () => {
    await seed();
    expect(await failure(db.insert(titleEmbeddings).values(row('tt1', currentModel.id, 1)))).toContain(
      'title_embeddings_title_id_model_id_pk',
    );
    expect(await failure(db.insert(titleEmbeddings).values(row('tt3', 'unknown', 1)))).toContain(
      'title_embeddings_model_id_embedding_models_id_fk',
    );
    expect(
      await failure(db.insert(titleEmbeddings).values({ ...row('tt3', currentModel.id, 1), embedding: vector(1, 3) })),
    ).toContain('expected 768 dimensions');
  });

  it('refuses a model with no dimension', async () => {
    expect(await failure(db.insert(embeddingModels).values({ id: 'empty', dimension: 0 }))).toContain(
      'embedding_models_dimension_check',
    );
  });

  it('has an HNSW cosine index', async () => {
    const { rows } = await db.execute(
      sql`select indexdef from pg_indexes where indexname = 'title_embeddings_embedding_index'`,
    );
    expect(rows[0]?.indexdef).toContain('USING hnsw (embedding vector_cosine_ops)');
  });
});
