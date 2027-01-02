import { parseArgs } from 'node:util';
import { z } from 'zod';
import { newUserSchema } from '../api/schema/accounts.js';
import { createAuth } from '../auth/auth.js';
import { loadConfig } from '../config.js';
import { isUsernameTaken, listAccounts } from '../db/accounts.js';
import { householdMoney } from '../db/costs.js';
import { addHousehold, listHouseholds, newToken, setMonthLimit, takeBackHousehold } from '../db/households.js';
import { FIRST_HOUSEHOLD, householdDb } from '../db/index.js';
import { loadSettings } from '../db/settings.js';
import { assertSeveralHouseholds, loadAuthSecret } from '../env.js';
import { readPassword } from './admin-password.js';

const usage = `Usage:
  household add --name <name> --viewer <slug>=<name> [--viewer …] --timezone <zone> --admin <user name> [--limit <dollars a month>]
                [--region <country>] [--release-regions <country>,<country>]
  household list
  household limit <id> <dollars a month>
  household token <id>`;

const id = z.coerce.number().int().positive();
const dollars = z.coerce.number().min(0);

const addSchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  viewer: z.array(
    z
      .string()
      .regex(/^[^=]+=.+$/, { error: 'a viewer is written as <slug>=<name>' })
      .transform((text) => ({ slug: text.slice(0, text.indexOf('=')), name: text.slice(text.indexOf('=') + 1).trim() })),
  ),
  timezone: z.string(),
  admin: newUserSchema.shape.username,
  limit: dollars.optional(),
  region: z.string().optional(),
  'release-regions': z
    .string()
    .transform((text) => text.split(','))
    .optional(),
});

const usd = (amount: number) => `$${amount.toFixed(2)}`;

/** The address is the one time the token is shown. */
const showToken = (token: string) =>
  console.log(`Its addon, shown this once. Install it in that household's Stremio:\n  https://<this server>/${token}/manifest.json`);

async function add(args: string[], read: typeof readPassword) {
  assertSeveralHouseholds();
  const { values } = parseArgs({
    args,
    options: {
      name: { type: 'string' },
      viewer: { type: 'string', multiple: true },
      timezone: { type: 'string' },
      admin: { type: 'string' },
      limit: { type: 'string' },
      region: { type: 'string' },
      'release-regions': { type: 'string' },
    },
  });
  const parsed = addSchema.safeParse(values);
  if (!parsed.success) throw new Error(`${z.prettifyError(parsed.error)}\n${usage}`);
  const { name, viewer: viewers, timezone, admin: username, limit: monthUsd, region, 'release-regions': releaseRegions } = parsed.data;
  // An account anywhere closes /setup, where the first household's admin is made
  if (!(await listAccounts(householdDb(FIRST_HOUSEHOLD))).some(({ role }) => role === 'admin')) {
    throw new Error('The first household has no admin yet: open the pages and use the code in the log of the app');
  }
  if (await isUsernameTaken(username)) throw new Error('That user name is taken');
  const { api } = createAuth(loadAuthSecret())(true).auth;
  const password = newUserSchema.shape.password.safeParse(await read(`Password for ${username}: `));
  if (!password.success) throw new Error(`The password cannot be taken, and nothing was made:\n${z.prettifyError(password.error)}`);

  const made = await addHousehold({ name, viewers, timezone, monthUsd, region, releaseRegions }, loadConfig());
  try {
    await api.createUser({
      body: {
        email: `${username}@stralgo.invalid`,
        password: password.data,
        name: username,
        role: 'admin',
        data: { username, householdId: made.id },
      },
    });
  } catch (error) {
    await takeBackHousehold(made.id);
    throw new Error('The account could not be made, so neither was the household', { cause: error });
  }
  console.log(`Household ${made.id} is made. ${username} signs in and connects Stremio, and its jobs start then.`);
  showToken(made.token);
}

async function list() {
  for (const { id: household, name, monthUsd } of await listHouseholds()) {
    const db = householdDb(household);
    const { timezone } = await loadSettings(db);
    const { spent } = await householdMoney(db, timezone, new Date());
    console.log(`${household}  ${name}: ${usd(spent)} this month, ${monthUsd === null ? 'no limit' : `of ${usd(monthUsd)}`}`);
  }
}

/** Several households on one instance, by hand: for tests and as a fallback (SPEC §8.3). */
export async function household([command, ...rest]: string[], read = readPassword): Promise<void> {
  if (command === 'add') return add(rest, read);
  if (command === 'list' && !rest.length) return list();
  if (command === 'limit' && rest.length === 2) {
    const [of, limit] = [id.safeParse(rest[0]), dollars.safeParse(rest[1])];
    if (!of.success || !limit.success) throw new Error(usage);
    await setMonthLimit(of.data, limit.data);
    return console.log(`Household ${of.data} may cost ${usd(limit.data)} a month`);
  }
  if (command === 'token' && rest.length === 1) {
    const of = id.safeParse(rest[0]);
    if (!of.success) throw new Error(usage);
    const token = await newToken(of.data);
    console.log(`The addon that household ${of.data} had installed no longer works.`);
    return showToken(token);
  }
  throw new Error(usage);
}
