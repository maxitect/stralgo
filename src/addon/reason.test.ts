import { beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from '../config.js';
import { recommendationItems, recommendationRuns, titles } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { createApp } from './app.js';
import { authSecret } from '../auth/test-session.js';
import { manifestSchema } from './schemas.js';

const db = useTestDb();

const token = 'b'.repeat(64);
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' });
const app = createApp({ token, config, authSecret });

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('catalog', () => {
  it('gives the stored reason as the description, under every declared catalog', async () => {
    const manifest = manifestSchema.parse(await (await app.request(`/${token}/manifest.json`)).json());
    // The household's own row holds no run's titles and gives no reason
    const catalogs = manifest.catalogs.filter(({ id }) => id !== 'picked');
    const ids = catalogs.map((_, index) => `tt99000${String(index).padStart(2, '0')}`);
    await db.insert(titles).values(ids.map((imdbId) => ({ imdbId, name: imdbId, type: 'series' as const })));
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    await db.insert(recommendationItems).values(
      catalogs.map(({ id }, index) => ({
        runId: run!.id,
        rowId: id,
        rank: 1,
        titleId: ids[index]!,
        reason: `Because of ${id}`,
      })),
    );
    for (const { type, id } of catalogs) {
      const response = await app.request(`/${token}/catalog/${type}/${id}.json`);
      expect(await response.json()).toMatchObject({ metas: [{ description: `Because of ${id}` }] });
    }
  });
});
