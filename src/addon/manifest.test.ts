import { describe, expect, it, vi } from 'vitest';
import { configSchema } from '../config.js';
import { useTestDb } from '../db/test-db.js';
import { createApp } from './app.js';
import { authSecret } from '../auth/test-session.js';
import { manifestSchema } from './schemas.js';

useTestDb();

const token = 'a'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };

async function manifest(overrides: object) {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const config = configSchema.parse({ viewers: [alex, sam], region: 'GB', ...overrides });
  const response = await createApp({ token, config, authSecret }).request(`/${token}/manifest.json`);
  expect(response.status).toBe(200);
  return manifestSchema.parse(await response.json());
}

const rows = ({ catalogs }: Awaited<ReturnType<typeof manifest>>) => catalogs.map(({ type, id, name }) => ({ type, id, name }));
const pair = (id: string, name: string) => [
  { type: 'movie', id: `${id}-movie`, name },
  { type: 'series', id: `${id}-series`, name },
];

describe('manifest', () => {
  const because = (name = 'Because You Watched') => ({ type: 'movie', id: 'because', name });
  const picked = { type: 'movie', id: 'picked', name: 'Picked by us' };

  it('lists the shared rows, each viewer’s in turn, then the last watched', async () => {
    const body = await manifest({});
    // Without `types` in the resource, stremio-core takes it to support none
    expect(body.resources).toEqual(['catalog', { name: 'player', types: ['movie', 'series'], idPrefixes: ['tt'] }]);
    expect(body).toMatchObject({ id: 'community.stralgo', name: 'Stralgo' });
    expect(rows(body)).toEqual([
      picked,
      ...pair('for-us', 'For Us'),
      ...pair('for-alex', 'For Alex'),
      ...pair('for-sam', 'For Sam'),
      because(),
    ]);
    expect(body).not.toHaveProperty('idPrefixes');
  });

  it('lists no shared row for one viewer', async () => {
    expect(rows(await manifest({ viewers: [alex] }))).toEqual([picked, ...pair('for-alex', 'For You'), because()]);
  });

  it('lists the picks row after the shared rows, under its configured name, with the curator enabled', async () => {
    const curator = { enabled: true };
    const picks = (name: string) => ({ type: 'movie', id: 'picks', name });
    expect(rows(await manifest({ curator }))).toEqual([
      picked,
      ...pair('for-us', 'For Us'),
      picks("This Week's Picks"),
      ...pair('for-alex', 'For Alex'),
      ...pair('for-sam', 'For Sam'),
      because(),
    ]);
    expect(rows(await manifest({ curator, viewers: [alex], rows: { picks: 'Fresh' } }))).toEqual([
      picked,
      picks('Fresh'),
      ...pair('for-alex', 'For You'),
      because(),
    ]);
  });

  it('takes its identity and row names from the configuration', async () => {
    const body = await manifest({
      addon: { id: 'org.example.rows', name: 'Example' },
      rows: { shared: 'Together', viewer: 'Picked for {name}', because: 'More' },
    });
    expect(body).toMatchObject({ id: 'org.example.rows', name: 'Example' });
    expect(rows(body)).toEqual([
      picked,
      ...pair('for-us', 'Together'),
      ...pair('for-alex', 'Picked for Alex'),
      ...pair('for-sam', 'Picked for Sam'),
      because('More'),
    ]);
  });

  it('puts the viewer name into an overridden single-row name as written', async () => {
    const body = await manifest({ viewers: [{ slug: 'alex', name: "A$'" }], rows: { single: 'Picked for {name}' } });
    expect(rows(body)).toEqual([picked, ...pair('for-alex', "Picked for A$'"), because()]);
  });
});
