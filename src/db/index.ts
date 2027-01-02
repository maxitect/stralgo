import { drizzle } from 'drizzle-orm/node-postgres';
import type { PoolConfig } from 'pg';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';

export function createDb(url: string, options: PoolConfig = {}) {
  const db = drizzle({ connection: { ...options, connectionString: url } });
  // Without a listener, losing an idle connection ends the process
  db.$client.on('error', (error) => console.error(`Database connection lost: ${errorMessage(error)}`));
  // The same for a connection lost while a transaction holds it between two queries: the next query reports it
  db.$client.on('connect', (client) => client.on('error', () => {}));
  return db;
}

type Db = ReturnType<typeof createDb>;

/** What any connection can do, in a transaction or not. */
export type Queries = Pick<
  Db,
  'select' | 'selectDistinct' | 'selectDistinctOn' | 'insert' | 'update' | 'delete' | 'execute' | '$count' | '$with' | 'with'
>;

/** A connection of one household, or a transaction on one: it reaches the rows of that household and no other's. */
export type HouseholdDb = Queries & {
  readonly household: number;
  transaction: <T>(run: (tx: HouseholdDb) => Promise<T>, config?: Parameters<Db['transaction']>[1]) => Promise<T>;
};

/** The household that `config.json`, the environment and the instance's settings belong to (SPEC §10.3). */
export const FIRST_HOUSEHOLD = 1;

/** The role that the policies hold for. `migrate` makes it (`role.ts`). */
export const APP_ROLE = 'stralgo_app';

/** The role that the system admin's pages read through: a few views, and no table of a household (SPEC §10.3). */
export const SYSTEM_ROLE = 'stralgo_system';

const databaseUrl = () => envSchema.pick({ DATABASE_URL: true }).parse(process.env).DATABASE_URL;

/** A pool whose connections take on a role as they open, the app's where none is named, and with one the household. */
function guarded(options: PoolConfig, household?: number, role = APP_ROLE): Db {
  const url = new URL(databaseUrl());
  // What the address itself asks for would otherwise replace these
  const asked = url.searchParams.get('options');
  url.searchParams.delete('options');
  const settings = [asked, `-c role=${role}`, household === undefined ? null : `-c stralgo.household=${household}`];
  return createDb(url.href, { ...options, options: settings.filter(Boolean).join(' ') });
}

function ofHousehold(db: Pick<Db, 'transaction'>, household: number): HouseholdDb {
  const begin = db.transaction.bind(db);
  const transaction: HouseholdDb['transaction'] = (run, config) => begin((tx) => run(ofHousehold(tx, household)), config);
  return Object.assign(db as Db, { household, transaction }) as unknown as HouseholdDb;
}

const REQUEST_WRITES = { max: 1, connectionTimeoutMillis: 5_000, statement_timeout: 5_000 };

let shared: Db | undefined;
let instance: Db | undefined;
let signIns: Db | undefined;
let system: Db | undefined;
type HouseholdPool = HouseholdDb & Pick<Db, '$client'>;
const households = new Map<number, HouseholdPool>();
const requestWrites = new Map<number, HouseholdPool>();

/**
 * The pool for what every household shares: titles, their vectors and categories, and the instance's own tables. It is
 * of no household, so a query on a household's table fails.
 */
export const getDb = (): Db => (shared ??= guarded({ max: 5 }));

function poolOf(pools: Map<number, HouseholdPool>, household: number, options: PoolConfig): HouseholdPool {
  if (!Number.isInteger(household)) throw new Error(`Not a household: ${household}`);
  const open = pools.get(household);
  if (open) return open;
  const pool = ofHousehold(guarded(options, household), household) as HouseholdPool;
  pools.set(household, pool);
  return pool;
}

/** The household's pool. A query on it that names no household reads and writes that household's rows alone. */
export const householdDb = (household: number) => poolOf(households, household, { max: 5 });

/**
 * One connection of the household for the writes of a request path, so that blocked writes cannot take the connections
 * that reads need. A write gives up rather than wait long for the connection or for a lock.
 */
export const householdWriteDb = (household: number) => poolOf(requestWrites, household, REQUEST_WRITES);

/**
 * The database's own user, which goes past the policies and sees every household. For the files that a lint rule names
 * (`eslint.config.js`), and no other.
 */
export const instanceDb = (): Db => (instance ??= createDb(databaseUrl(), { max: 3 }));

/**
 * The same for finding out who signs in, before any household is known. A small pool, so that sign-in traffic cannot take
 * the connections catalog reads need.
 */
export const getAuthDb = (): Db =>
  (signIns ??= createDb(databaseUrl(), { max: 3, connectionTimeoutMillis: 5_000, statement_timeout: 5_000 }));

/** For the system admin's pages alone. A query on a table of a household fails: the role has no right to any. */
export const systemDb = (): Db => (system ??= guarded({ max: 3, connectionTimeoutMillis: 5_000, statement_timeout: 5_000 }, undefined, SYSTEM_ROLE));

const keepers = new Set<(household: number) => void>();

/** Names what a module keeps in memory of a household, to be let go when the household is removed. */
export const whenHouseholdGoes = (forget: (household: number) => void): void => void keepers.add(forget);

/** Lets go of what this process holds of a household that is gone: what was kept in memory, and its connections. */
export async function forgetHousehold(household: number): Promise<void> {
  for (const forget of keepers) forget(household);
  const open = [households, requestWrites].flatMap((pools) => pools.get(household) ?? []);
  households.delete(household);
  requestWrites.delete(household);
  // Each waits for the queries that are under way
  await Promise.all(open.map((db) => db.$client.end()));
}

export async function closeDb(): Promise<void> {
  const open = [shared, instance, signIns, system, ...households.values(), ...requestWrites.values()];
  shared = instance = signIns = system = undefined;
  households.clear();
  requestWrites.clear();
  await Promise.all(open.map((db) => db?.$client.end()));
}
