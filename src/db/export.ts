import { sql, type SQL } from 'drizzle-orm';
import type { HouseholdDb, Queries } from './index.js';
import { householdTablesInOrder } from './removal.js';

// SPEC §8.3, _Leaving_: everything that is the household's, a file for each table. The tables are read from the database's
// own catalogue, so that one that is added is in it too

/**
 * What no copy holds: keys, tokens, and the hashes of links. `invited-household.test.ts` fails on a column that looks
 * like one of these in any other table.
 */
export const LEFT_OUT = [
  'stremio_connection',
  'trakt_connections',
  'tvs',
  'push_subscriptions',
  'invites',
  // A hash of the words, kept for a day, and a vector
  'description_searches',
];

type Value = string | number | boolean | null;

/** A cell of a CSV file. What a spreadsheet would take for a formula is kept a text. */
function cell(value: Value): string {
  if (value === null) return '';
  const text = typeof value === 'string' && /^[=+@\t\r-]/.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const csv = (columns: string[], rows: Record<string, Value>[]) =>
  [columns.join(), ...rows.map((row) => columns.map((column) => cell(row[column] ?? null)).join())].join('\r\n') + '\r\n';

/** Each row as JSON, so that a date and a number are written as the database has them. */
async function read(db: Queries, name: string, columns: string[], where: SQL): Promise<string | undefined> {
  const chosen = sql.join(columns.map((column) => sql.identifier(column)), sql`, `);
  const { rows } = await db.execute<{ row: Record<string, Value> }>(sql`select to_jsonb(r) as row from (select ${chosen} from ${sql.identifier(name)} where ${where}) r`);
  return rows.length ? csv(columns, rows.map(({ row }) => row)) : undefined;
}

const ABOUT = `This is everything this server keeps of your household, a file for each kind of thing, as text that any spreadsheet opens. A
kind that there is nothing of has no file.

title_opinions.csv holds the answers about titles, person_tastes.csv, concept_tastes.csv, company_tastes.csv, network_tastes.csv
and keyword_tastes.csv the tastes, library_snapshots.csv what was watched in Stremio, outside_items.csv with outside_plays.csv
and outside_ratings.csv what came from other services, taste_dossiers.csv what was written about your taste, and
household_settings.csv with viewers.csv, release_regions.csv and job_times.csv the settings. A title is named by its IMDb id,
and names/titles.csv says which it is. The other files of names/ do the same for people, studios, channels and keywords.

Left out, as they would let somebody in: the key to Stremio, the keys to other services, TVs and devices, passwords, sessions,
and the links and the addon's address, of which this server keeps no more than a fingerprint.
`;

/** The household's data as files. Nothing of another's: the connection reaches none, and each query names whose it wants. */
export const exportHousehold = (db: HouseholdDb): Promise<{ name: string; text: string }[]> =>
  db.transaction(
    async (tx) => {
      const own = sql`household_id = ${db.household}`;
      const { rows: columns } = await tx.execute<{ table: string; column: string }>(sql`
        select c.relname as table, a.attname as column from pg_class c join pg_attribute a on a.attrelid = c.oid
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped order by c.relname, a.attnum`);
      const columnsOf = (table: string) => columns.filter((one) => one.table === table).map(({ column }) => column);
      const tables = (await householdTablesInOrder(tx)).filter((name) => !LEFT_OUT.includes(name)).sort();
      const files = [{ name: 'READ ME.txt', text: ABOUT }];
      const add = (name: string, text: string | undefined) => void (text && files.push({ name: `${name}.csv`, text }));

      add('household', await read(tx, 'households', ['name', 'created_at', 'month_usd', 'shares_results'], sql`id = ${db.household}`));
      for (const table of tables) {
        add(table, await read(tx, table, columnsOf(table).filter((column) => column !== 'household_id'), own));
      }
      // It has no household of its own, and follows the run
      add('job_run_counts', await read(tx, 'job_run_counts', columnsOf('job_run_counts'), sql`job_run_id in (select id from job_runs where ${own})`));
      // What the ids of the shared tables stand for, and only of those that are named above
      const { rows: references } = await tx.execute<{ child: string; column: string; parent: string; key: string }>(sql`
        select c.relname as child, a.attname as column, p.relname as parent, k.attname as key from pg_constraint r
        join pg_class c on c.oid = r.conrelid join pg_class p on p.oid = r.confrelid
        join pg_attribute a on a.attrelid = c.oid and a.attnum = r.conkey[1] join pg_attribute k on k.attrelid = p.oid and k.attnum = r.confkey[1]
        where r.contype = 'f' and r.connamespace = 'public'::regnamespace and array_length(r.conkey, 1) = 1`);
      const named = references.filter(({ child, parent }) => tables.includes(child) && parent !== 'households' && columnsOf(parent).includes('name'));
      for (const [parent, of] of Map.groupBy(named, (one) => one.parent)) {
        const ids = of.map(({ child, column }) => sql`select ${sql.identifier(column)} from ${sql.identifier(child)} where ${own}`);
        const { key } = of[0]!;
        const shown = [key, 'name', 'type', 'release_date'].filter((column) => columnsOf(parent).includes(column));
        add(`names/${parent}`, await read(tx, parent, shown, sql`${sql.identifier(key)} in (${sql.join(ids, sql` union `)})`));
      }
      return files;
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
