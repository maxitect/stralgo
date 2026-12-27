import { describe, expect, it } from 'vitest';
import { createApp } from '../addon/app.js';
import { authSecret } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { useTestDb } from '../db/test-db.js';

useTestDb();

const config = configSchema.parse({
  viewers: [
    { slug: 'alex', name: 'Alex' },
    { slug: 'sam', name: 'Sam' },
  ],
  region: 'GB',
  addon: { name: 'Front Room' },
});
const app = createApp({ token: 'c'.repeat(64), config, authSecret });

describe('the installed app', () => {
  it('gives anyone a manifest that names the app and nothing about the household', async () => {
    const response = await app.request('/manifest.webmanifest');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/manifest+json');
    const body = await response.text();
    expect(JSON.parse(body)).toMatchObject({ name: 'Front Room', short_name: 'Front Room', display: 'standalone' });
    expect(body).not.toMatch(/alex|sam|GB|c{64}/i);
  });

  it('is named by every page, which lets the manifest in from this server alone', async () => {
    // With no account yet, the way in is `/setup`
    const response = await app.request('/setup');

    expect(response.headers.get('content-security-policy')).toContain("manifest-src 'self'");
    const page = await response.text();
    expect(page).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(page).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />');
  });
});
