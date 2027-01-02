import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { hasAccounts } from '../db/accounts.js';
import { instanceDb } from '../db/index.js';
import { sessions, systemAdminLink, users } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { seedShared } from '../db/test-households.js';
import { authSecret, createAccount, createSystemAdmin, password, sessionCookie } from '../auth/test-session.js';
import { systemAdmin } from './system-admin.js';

useTestDb();

const app = () => createApp({ token: 'a'.repeat(64), config: configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' }), authSecret, setupCode: 'abcd' });
const noPassword = async () => {
  throw new Error('No password is asked for');
};

const spyOnLog = () => vi.spyOn(console, 'log').mockImplementation(() => {});
let printed: ReturnType<typeof spyOnLog>;
beforeEach(() => {
  vi.stubEnv('SEVERAL_HOUSEHOLDS', 'true');
  vi.restoreAllMocks();
  printed = spyOnLog();
  vi.stubEnv('AUTH_SECRET', authSecret);
});

const said = () => printed.mock.calls.flat().join('\n');
/** Runs the command and takes the code out of the link it prints. */
async function newLink(now = new Date()) {
  printed.mockClear();
  await systemAdmin([], noPassword, now);
  return /\/system\/join#([\w-]{43})$/.exec(said())![1]!;
}

const join = async (code: string, username = 'root', on = app()) => {
  const response = await on.request('/api/system/join', {
    method: 'POST',
    headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
    body: JSON.stringify({ code, username, password }),
  });
  const body = (await response.json().catch(() => null)) as { next?: string; error?: string } | null;
  return { status: response.status, body, cookie: response.headers.getSetCookie().map((one) => one.split(';', 1)[0]).join('; ') };
};

it('is refused while the first household has no admin, and leaves /setup open', async () => {
  await expect(systemAdmin([], noPassword)).rejects.toThrow('The first household has no admin yet');
  expect(await instanceDb().$count(systemAdminLink)).toBe(0);
  const on = app();
  expect((await on.request('/setup')).status).toBe(200);
  // Nor would the account close it, were it there
  await createSystemAdmin();
  expect(await hasAccounts()).toBe(false);
  expect((await on.request('/setup')).status).toBe(200);
  expect((await on.request('/')).headers.get('location')).toBe('/setup');
});

it('prints a link that makes the account once, and signs it in', async () => {
  await createAccount('boss', 'admin');
  const code = await newLink();
  expect((await instanceDb().select().from(systemAdminLink))[0]!.codeHash).not.toContain(code);
  const made = await join(code);
  expect(made).toMatchObject({ status: 200, body: { next: '/system' } });
  expect(await instanceDb().select({ role: users.role, household: users.householdId, viewer: users.viewerId }).from(users).where(eq(users.username, 'root'))).toEqual([
    { role: 'system', household: null, viewer: null },
  ]);
  expect((await app().request('/api/system', { headers: { cookie: made.cookie } })).status).toBe(200);
  expect(await join(code, 'another')).toMatchObject({ status: 400, body: { error: expect.stringContaining('has been used or has expired') } });
  // The link stands in no line but that of the command
  expect(printed.mock.calls.flat().filter((line) => String(line).includes(code))).toHaveLength(1);
});

it('takes one of two requests with the same link', async () => {
  await createAccount('boss', 'admin');
  const code = await newLink();
  const answers = await Promise.all([join(code, 'one'), join(code, 'two')]);
  expect(answers.filter(({ status }) => status === 200)).toHaveLength(1);
  expect(await instanceDb().$count(users, eq(users.role, 'system'))).toBe(1);
});

it('makes a link that is over after 7 days, and that a new one replaces', async () => {
  await createAccount('boss', 'admin');
  const days = (count: number) => new Date(Date.now() - count * 86_400_000);
  // With no live link and no account there is no such page
  expect((await join(await newLink(days(7.01)))).status).toBe(404);
  const before = await newLink(days(6.99));
  const after = await newLink();
  expect((await join(before)).status).toBe(400);
  expect((await join(after)).status).toBe(200);
});

it('keeps the link where the user name is taken or is none', async () => {
  await createAccount('boss', 'admin');
  const code = await newLink();
  expect(await join(code, 'boss')).toMatchObject({ status: 400, body: { error: 'That user name is taken.' } });
  expect((await join(code, 'x')).status).toBe(400);
  expect((await join(code, 'root')).status).toBe(200);
});

it('sets a new password once there is an account, and signs it out', async () => {
  await createAccount('boss', 'admin');
  await createSystemAdmin();
  await sessionCookie('root', 'system');
  await systemAdmin([], async () => 'another password');
  expect(await instanceDb().$count(sessions)).toBe(0);
  await expect(sessionCookie('root', 'system')).rejects.toThrow();
  expect(said()).toBe('The password of root is changed');
  expect(await instanceDb().$count(systemAdminLink)).toBe(0);
  await expect(systemAdmin([], async () => 'short')).rejects.toThrow('Nothing was changed');
});

it('is taken away with --remove, its open link too, and never with two households', async () => {
  await createAccount('boss', 'admin');
  const code = await newLink();
  await systemAdmin(['--remove'], noPassword);
  expect((await join(code)).status).toBe(404);

  await createSystemAdmin();
  await seedShared();
  await expect(systemAdmin(['--remove'], noPassword)).rejects.toThrow('There are several households');
  expect(await instanceDb().$count(users, eq(users.role, 'system'))).toBe(1);
  await instanceDb().execute('delete from households where id = 2');
  await systemAdmin(['--remove'], noPassword);
  expect(await instanceDb().select({ username: users.username }).from(users)).toEqual([{ username: 'boss' }]);
});

it('takes no other argument', async () => {
  await expect(systemAdmin(['root'], noPassword)).rejects.toThrow('Usage: system-admin [--remove]');
  await expect(systemAdmin(['--remove', 'root'], noPassword)).rejects.toThrow('Usage');
});
