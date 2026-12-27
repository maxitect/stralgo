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

  it('has a service worker that shows each push and opens the notification centre on a tap', async () => {
    expect((await app.request('/setup')).headers.get('content-security-policy')).toContain("worker-src 'self'");
    const response = await app.request('/sw.js');
    expect(response.headers.get('content-type')).toContain('text/javascript');
    const script = await response.text();
    // Nothing is kept for later: no page and no answer
    expect(script).not.toContain('fetch');

    const handlers = new Map<string, (event: unknown) => void>();
    const shown: string[] = [];
    const opened: string[] = [];
    const options: unknown[] = [];
    new Function('self', script)({
      addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler),
      registration: { showNotification: async (title: string, rest: unknown) => void (shown.push(title), options.push(rest)) },
      clients: { openWindow: async (path: string) => void opened.push(path) },
    });
    const waitUntil = () => {};
    handlers.get('push')!({ waitUntil, data: { json: () => ({ title: 'How was the film?' }) } });
    handlers.get('push')!({ waitUntil, data: null });
    handlers.get('notificationclick')!({ waitUntil, notification: { close: () => {} } });

    expect(shown).toEqual(['How was the film?', 'Something new is waiting for you.']);
    expect(opened).toEqual(['/notifications']);
    // No tag, so each stays beside the others, and nothing that names a title or a viewer
    expect(options).toEqual([{ icon: '/icons/icon-192.png' }, { icon: '/icons/icon-192.png' }]);
  });
});
