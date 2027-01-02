// SPEC §8.3 (D89): a server that did not turn several households on, which is how every instance starts
import pg from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './addon/app.js';
import { rules } from './auth/access.js';
import { MAX_BODY } from './auth/limits.js';
import { authSecret, createAccount, createSystemAdmin, sessionCookie } from './auth/test-session.js';
import { configSchema } from './config.js';
import { assertOneHousehold } from './db/households.js';
import { instanceDb } from './db/index.js';
import { householdInvitations, households, systemAdminLink } from './db/schema/index.js';
import { useTestDb } from './db/test-db.js';
import { household } from './jobs/household.js';
import { systemAdmin } from './jobs/system-admin.js';

useTestDb();

const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' });
const noPassword = async () => {
  throw new Error('No password is asked for');
};
const inAMinute = () => new Date(Date.now() + 60_000);
const aMinuteAgo = () => new Date(Date.now() - 60_000);

let printed: string[];
beforeEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  printed = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void printed.push(args.join(' ')));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const ofSeveral = Object.keys(rules).filter((route) => ['joining', 'system', 'systemSignIn', 'systemLink'].includes(rules[route]!.access));
const link = (expiresAt: Date) => instanceDb().insert(systemAdminLink).values({ codeHash: 'x', expiresAt });
const invitation = (expiresAt: Date) =>
  instanceDb().insert(householdInvitations).values({ codeHash: 'a'.repeat(64), name: 'Friends', country: 'GB', monthUsd: 10, expiresAt });
const secondHousehold = () => instanceDb().insert(households).values({ name: 'Friends', monthUsd: 10 });

describe('the addresses of several households', () => {
  it('answer as one that does not exist, whoever asks and whatever is there, before the database is asked', async () => {
    await createAccount('boss', 'admin');
    await createSystemAdmin();
    await link(inAMinute());
    await invitation(inAMinute());
    const cookies = [undefined, await sessionCookie('boss'), await sessionCookie('root', 'system')];
    const app = createApp({ token: 'a'.repeat(64), config, authSecret });
    const answer = async (path: string, init: RequestInit) => {
      const response = await app.request(path, init);
      return { status: response.status, headers: [...response.headers], body: await response.text() };
    };
    const asked = [vi.spyOn(pg.Pool.prototype, 'query'), vi.spyOn(pg.Pool.prototype, 'connect')];

    expect(ofSeveral).toHaveLength(21);
    for (const route of ofSeveral) {
      const [method, path] = route.split(' ') as [string, string];
      const nowhere = path.startsWith('/api') ? '/api/nowhere' : '/nowhere';
      const requests: RequestInit[] = cookies.flatMap((cookie) =>
        ['same-origin', 'cross-site'].map((site) => ({
          method,
          headers: { 'sec-fetch-site': site, 'content-type': 'application/json', ...(cookie && { cookie }) },
          body: method === 'POST' ? '{}' : undefined,
        })),
      );
      if (method === 'GET') requests.push({ method: 'HEAD' });
      else requests.push({ method, headers: { 'content-length': String(MAX_BODY + 1) }, body: 'x'.repeat(MAX_BODY + 1) });
      for (const init of requests) expect(await answer(path, init), route).toEqual(await answer(nowhere, init));
      expect((await answer(path, requests[0]!)).status).toBe(404);
    }
    for (const spy of asked) expect(spy).not.toHaveBeenCalled();
  });

  it('are there once the server turns them on', async () => {
    await createSystemAdmin();
    const app = createApp({ token: 'a'.repeat(64), config, authSecret });
    expect((await app.request('/system/sign-in')).status).toBe(404);
    vi.stubEnv('SEVERAL_HOUSEHOLDS', 'true');
    expect((await app.request('/system/sign-in')).status).toBe(200);
    expect((await app.request('/join')).status).toBe(200);
  });
});

describe('the commands', () => {
  const refused = /one household.*SEVERAL_HOUSEHOLDS=true.*docs\/several-households\.md/;

  it('make no system admin and no household', async () => {
    await createAccount('boss', 'admin');
    await expect(systemAdmin([], noPassword)).rejects.toThrow(refused);
    await expect(household(['add', '--name', 'Friends', '--viewer', 'sam=Sam', '--timezone', 'UTC', '--admin', 'friend'], noPassword)).rejects.toThrow(refused);
    expect([await instanceDb().$count(systemAdminLink), await instanceDb().$count(households)]).toEqual([0, 1]);
    expect(printed).toEqual([]);
  });

  it('show what is there and take the system admin away', async () => {
    await createSystemAdmin();
    vi.stubEnv('CONFIG_PATH', 'config.example.json');
    await household(['list']);
    await systemAdmin(['--remove'], noPassword);
    expect(printed).toEqual([expect.stringMatching(/^1 {2}.*no limit$/), expect.stringContaining('The system admin is gone')]);
    await expect(assertOneHousehold()).resolves.toBeUndefined();
  });
});

describe('a start', () => {
  it('goes on with one household, and with links that have run out', async () => {
    await createAccount('boss', 'admin');
    await link(aMinuteAgo());
    await invitation(aMinuteAgo());
    await expect(assertOneHousehold()).resolves.toBeUndefined();
  });

  it.each([
    ['2 households', secondHousehold],
    ['a system admin', () => createSystemAdmin()],
    ['an open link that makes a system admin', () => link(inAMinute())],
    ['an open invitation to a household', () => invitation(inAMinute())],
  ])('stops with %s, and not with the setting on', async (found, make) => {
    await make();
    await expect(assertOneHousehold()).rejects.toThrow(`SEVERAL_HOUSEHOLDS is not on, and this server has ${found}. Set SEVERAL_HOUSEHOLDS=true`);
    vi.stubEnv('SEVERAL_HOUSEHOLDS', 'true');
    await expect(assertOneHousehold()).resolves.toBeUndefined();
  });

  it('names all that was found', async () => {
    await secondHousehold();
    await createSystemAdmin();
    await expect(assertOneHousehold()).rejects.toThrow('this server has 2 households and a system admin. Set');
  });
});
