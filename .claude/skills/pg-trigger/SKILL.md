---
name: pg-trigger
description: Write PostgreSQL trigger functions, constraint triggers and custom Drizzle migrations for this repository (self-hosted PostgreSQL, no Supabase, no RLS). Use when hedging a denormalised column, guarding an append-only table, or enforcing a rule that foreign keys and checks cannot express. Use this and not db-trigger, which is for Supabase projects.
---

# Triggers in this repository

Plain PostgreSQL 19 in Docker, locally and in production. There are no Supabase roles. Row-level security keeps households apart (`docs/SPEC.md` §10.3): the app's connections take on the role `stralgo_app`, and migrations run as the database's owner, whom the policies do not hold for. So a trigger that looks a row up by something two households can share, such as a title, names the household in its condition.

A trigger exists for one of three reasons:

1. **Hedge.** It keeps a denormalised copy right, so that application code never supplies it. List the case in `docs/SPEC.md` §10.3.
2. **Integrity.** It enforces a rule that foreign keys and checks cannot, such as "an audience has at least one viewer".
3. **Append-only.** It rejects `UPDATE` and `DELETE` on a history table.

Business logic and side effects belong in the jobs. If a foreign key, a `CHECK`, a generated column or a view can do the work, use that and no trigger.

## 1. Create the migration

Drizzle's schema cannot express a trigger:

```bash
pnpm db:generate --custom --name=<concern>
```

- One concern per migration, after the migration that creates its tables.
- Separate statements with `--> statement-breakpoint`.
- A move that must read what the generated migration drops takes three files: a custom one that checks and stashes into `TEMPORARY ... ON COMMIT DROP` tables, the generated one, then a custom one that reloads. The migrator applies all pending files in one transaction, so the three succeed or fail together. See `0006` to `0008`.
- Such a move starts with one `LOCK TABLE ... IN ACCESS EXCLUSIVE MODE` over every table it changes, in the order the jobs take them. A weaker lock that is raised later deadlocks with a job of the previous version.
- Generating a table and dropping another at once makes drizzle-kit ask whether it is a rename, which needs a terminal.

## 2. Function

```sql
CREATE FUNCTION public.trg_<guarantee>() RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  -- schema-qualified names only: public.table_name
  RETURN NEW;
END;
$$;
```

- Always `SET search_path TO ''`, with every table and function qualified. Never `SECURITY DEFINER`.
- The function and the trigger share a name that states the guarantee, such as `trg_title_audiences_require_viewer`.
- Raise with an `ERRCODE`, so that a test can assert the class of failure.
- Dynamic identifiers go through `format('%I')`, and values through `USING`.

## 3. Patterns

**Hedged copy.** Fill it before the write, and pair it with a composite foreign key where one is possible, so that the copy cannot drift:

```sql
CREATE TRIGGER trg_<child>_fill_<column>
BEFORE INSERT OR UPDATE OF <source_fk>, <column> ON public.<child>
FOR EACH ROW EXECUTE FUNCTION public.trg_<child>_fill_<column>();
```

If the source value can change, the source table needs a trigger too, or an `ON UPDATE CASCADE` on the composite key. In Drizzle, declare the column ``.notNull().default(sql`NULL`)``, so that insert types treat it as optional.

**Rule across rows**, checked at commit:

```sql
CREATE CONSTRAINT TRIGGER trg_<table>_<rule>
AFTER INSERT ON public.<table>
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.trg_<table>_<rule>();
```

Ask which writes could break the rule. "At least one child" also needs a trigger on `UPDATE` of the parent's key, and one on `DELETE` and `UPDATE` of the child, which must allow for the parent being deleted in the same transaction.

**Append-only.** See `library_snapshots` in the first migrations.

| Timing | Use | Returns |
|---|---|---|
| `BEFORE` | fill or reject | `NEW` (`OLD` on `DELETE`) |
| `AFTER`, constraint | check at commit | `NULL` |

Two transactions can each pass a check that only their sum would fail. Lock the parent row when that matters.

## 4. Test

A Vitest test against the local test database proves that the valid path works, and that each misuse fails: a wrong value, a missing row at commit, a direct write to a guarded copy.

Run `pnpm db:migrate`, then `pnpm test`. Never run a migration against the production database: `deploy/update.sh` does that.
