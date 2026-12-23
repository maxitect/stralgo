import { describe, expect, it, vi } from 'vitest';
import { configSchema } from '../config.js';
import { createApp } from './app.js';
import { manifestSchema } from './schemas.js';

const token = 'a'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };

async function manifest(overrides: object) {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const config = configSchema.parse({ viewers: [alex, sam], region: 'GB', ...overrides });
  const response = await createApp({ token, config }).request(`/${token}/manifest.json`);
  expect(response.status).toBe(200);
  return manifestSchema.parse(await response.json());
}

const rows = ({ catalogs }: Awaited<ReturnType<typeof manifest>>) => catalogs.map(({ id, name }) => ({ id, name }));

describe('manifest', () => {
  it('lists only the shared row for two viewers', async () => {
    const body = await manifest({});
    expect(body.resources).toEqual(['catalog']);
    expect(body).toMatchObject({ id: 'community.stralgo', name: 'Stralgo' });
    expect(rows(body)).toEqual([{ id: 'for-us', name: 'For Us' }]);
    expect(body).not.toHaveProperty('idPrefixes');
  });

  it('lists the viewer row alone for one viewer', async () => {
    expect(rows(await manifest({ viewers: [alex] }))).toEqual([{ id: 'for-alex', name: 'For You' }]);
  });

  it('takes its identity and row names from the configuration', async () => {
    const body = await manifest({ addon: { id: 'org.example.rows', name: 'Example' }, rows: { shared: 'Together' } });
    expect(body).toMatchObject({ id: 'org.example.rows', name: 'Example' });
    expect(rows(body)).toEqual([{ id: 'for-us', name: 'Together' }]);
  });

  it('puts the viewer name into an overridden single-row name as written', async () => {
    const body = await manifest({ viewers: [{ slug: 'alex', name: "A$'" }], rows: { single: 'Picked for {name}' } });
    expect(rows(body)).toEqual([{ id: 'for-alex', name: "Picked for A$'" }]);
  });
});
