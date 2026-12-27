import { ne } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { pushSubscriptions, sessions } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { pushStateSchema } from './schema/notifications.js';

const db = useTestDb();
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' });
const subscription = (endpoint = 'https://fcm.googleapis.com/fcm/send/alex') => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'a'.repeat(22) },
});

/** Alex, signed in on two devices, and Sam on one. */
async function household({ pushKey }: { pushKey?: string } = { pushKey: 'the-public-key' }) {
  await createAccount('alex', 'admin');
  await createAccount('sam', 'user');
  const cookies = {
    alex: await sessionCookie('alex'),
    'alex-tablet': await sessionCookie('alex'),
    sam: await sessionCookie('sam'),
  };
  const app = createApp({ token: 'd'.repeat(64), config, authSecret, pushKey });
  const request = (who: keyof typeof cookies | 'nobody', path: string, body?: unknown, site = 'same-origin') =>
    app.request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(who === 'nobody' ? {} : { cookie: cookies[who] }),
        'content-type': 'application/json',
        'sec-fetch-site': site,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const state = async (who: keyof typeof cookies) =>
    pushStateSchema.parse(await (await request(who, '/api/notifications/push')).json());
  const endpoints = async () => (await db.select().from(pushSubscriptions)).map(({ endpoint }) => endpoint);
  return { request, state, endpoints };
}

const PUSH = '/api/notifications/push';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('the notifications of a device', () => {
  it('are off until switched on, on that device alone, and can be switched off', async () => {
    const { request, state, endpoints } = await household();
    expect(await state('alex')).toEqual({ on: false, when: 'next_morning', key: 'the-public-key' });

    expect((await request('alex', PUSH, subscription())).status).toBe(204);
    expect((await state('alex')).on).toBe(true);
    expect((await state('alex-tablet')).on).toBe(false);
    expect((await state('sam')).on).toBe(false);

    expect((await request('alex', `${PUSH}/off`, {})).status).toBe(204);
    expect((await state('alex')).on).toBe(false);
    expect(await endpoints()).toEqual([]);
  });

  it('are nobody else’s to switch on, read or remove', async () => {
    const { request, state, endpoints } = await household();
    await request('alex', PUSH, subscription());

    for (const [path, body] of [[PUSH], [PUSH, subscription()], [`${PUSH}/off`, {}], [`${PUSH}/when`, { when: 'right_after' }]] as const) {
      expect((await request('nobody', path, body)).status).toBe(401);
    }
    expect((await request('alex', `${PUSH}/off`, {}, 'cross-site')).status).toBe(403);
    // Sam, who somehow knows the address of Alex's device
    expect((await request('sam', PUSH, subscription())).status).toBe(409);
    expect((await request('sam', `${PUSH}/off`, { endpoint: subscription().endpoint })).status).toBe(204);
    expect((await state('sam')).on).toBe(false);
    expect((await state('alex')).on).toBe(true);
    expect(await endpoints()).toEqual([subscription().endpoint]);
  });

  it('hold an address once: the database refuses a second device with it', async () => {
    const { request } = await household();
    await request('alex', PUSH, subscription());
    const [held] = await db.select().from(pushSubscriptions);
    const others = await db.select({ id: sessions.id }).from(sessions).where(ne(sessions.id, held!.sessionId));

    const second = (endpoint: string) => db.insert(pushSubscriptions).values({ ...held!, sessionId: others[0]!.id, endpoint });
    await expect(second(held!.endpoint)).rejects.toMatchObject({ cause: { constraint: 'push_subscriptions_endpoint_unique' } });
    await second(`${held!.endpoint}-tablet`);
  });

  it('end with signing out on that device, and everywhere with signing out everywhere', async () => {
    const { request, endpoints } = await household();
    const tablet = 'https://updates.push.services.mozilla.com/wpush/v2/tablet';
    await request('alex', PUSH, subscription());
    await request('alex-tablet', PUSH, subscription(tablet));

    await request('alex', '/api/sign-out', {});
    expect(await endpoints()).toEqual([tablet]);

    await request('alex-tablet', '/api/sign-out-everywhere', {});
    expect(await endpoints()).toEqual([]);
  });

  it('keep the choice of when for the person, on all their devices', async () => {
    const { request, state } = await household();
    expect((await request('alex', `${PUSH}/when`, { when: 'right_after' })).status).toBe(204);
    expect((await request('alex', `${PUSH}/when`, { when: 'at night' })).status).toBe(400);

    expect((await state('alex-tablet')).when).toBe('right_after');
    expect((await state('sam')).when).toBe('next_morning');
  });

  it.each([
    'https://jmt17.google.com/fcm/send/abc',
    'https://web.push.apple.com/QH-abc',
    'https://wns2-ln2p.notify.windows.com/w/?token=abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
  ])('take %s', async (endpoint) => {
    const { request } = await household();
    expect((await request('alex', PUSH, subscription(endpoint))).status).toBe(204);
  });

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'https://user:pass@fcm.googleapis.com/fcm/send/abc',
    'https://192.168.1.1/admin',
    'https://localhost/push',
    'https://db:5432/',
    'https://[::1]/',
    'https://fcm.googleapis.com./fcm/send/abc',
    'https://fcm.googleapis.com@192.168.1.1/',
    'https://jmt17.google.com.example.com/abc',
    'https://fcm.googleapis.com.example.com/abc',
    'https://push.apple.com.example.com/abc',
    'https://evilnotify.windows.com.internal/abc',
    'https://example.com\\@fcm.googleapis.com/abc',
    'not an address',
  ])('refuse the address %s', async (endpoint) => {
    const { request, endpoints } = await household();
    expect((await request('alex', PUSH, subscription(endpoint))).status).toBe(400);
    expect(await endpoints()).toEqual([]);
  });

  it('are not offered by a server with no keys', async () => {
    const { request, state, endpoints } = await household({});
    expect((await state('alex')).key).toBeNull();
    expect((await request('alex', PUSH, subscription())).status).toBe(404);
    expect(await endpoints()).toEqual([]);
  });
});
