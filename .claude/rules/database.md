---
paths:
  - "src/db/**"
  - "drizzle.config.ts"
  - "docs/tickets/**"
---

# Database rules

The model is in `docs/SPEC.md` §10.3. These rules bind every migration.

## Normalisation

- **3NF is the default.** Every non-key column depends on the key, the whole key and nothing but the key. Check composite keys first: a column that depends on one part of the key belongs in a parent table.
- **Nothing derivable is stored.** Compute it in the engine or in a view.
- **Atomic cells only.** No `jsonb`, arrays, or delimited or encoded text. Composite data becomes child rows.
- **Denormalisation is allowed when it is practical and hedged.**
  - Practical: a simpler or faster read, or a constraint that needs the column.
  - Hedged: the database keeps the copy right. Use a composite foreign key or a generated column where one reaches it, otherwise a trigger. Application code never writes or syncs the copy.
  - Listed: `docs/SPEC.md` §10.3 names each case with its reason and its guard.
- **Standing exceptions**, stored as they are:
  - `raw` columns, which hold an upstream payload for debugging and which no code reads;
  - Stremio's `video_id` and `watched`, the upstream values, decoded in code;
  - the score breakdown and `reason` on `recommendation_items`, a record of what was shown.

## Households

Every table is shared, the instance's, or belongs to one household (`docs/SPEC.md` §10.3). A new one goes into the audit of `docs/research/households.md` §2, and one that belongs to a household has:

- `householdId: householdId()` and `ofHousehold()` from `src/db/schema/households.ts`, the column and its policy;
- a composite `foreignKey` for each reference to another table of a household, `(household_id, viewer_id)` to `viewers (household_id, id)`, with `ON DELETE SET NULL ("column")` naming its column in the migration;
- unique keys that start with `household_id`, unless they start with a viewer, an account or a run.

A household can take a copy of its data and leave (`docs/SPEC.md` §8.3, §10.3). Both read the tables and their order from the catalogue, so a new one goes along with the columns and keys above. What it may need besides:

- a place in `LEFT_OUT` (`src/db/export.ts`) where it holds a key, token, hash or link;
- with no `household_id` of its own, as `job_run_counts`: its name in `src/db/removal.ts` and `src/db/export.ts`, or `ON DELETE CASCADE` where no copy is to hold it, as `sessions`;
- a row in `seedEverything` (`src/db/test-households.ts`), by which `src/invited-household.test.ts` proves it.

**Append-only has one exception.** A guard returns `OLD` for a `DELETE` where `public.is_leaving(OLD.household_id)`, as in migration 0088, and refuses every other delete and every update. Nothing else may use or widen it, and only `src/db/removal.ts` sets `households.leaving_in`.

`src/db/households.test.ts` fails on a table that lacks the column, the policy or a key above, on a unique key that leaves the household out, and on a view that is not `security_invoker`.

The system admin's role, `stralgo_system`, reads views alone: one that it needs goes into `src/db/schema/system.ts` with each column named, into `SYSTEM_VIEWS` in `src/db/role.ts`, and into the audit. It holds no title, viewer, error text, count of a household's rows or time of day of its jobs. An instance's table that the app may not read or write is taken from it by name in `grantAppRole`.

## Relationships and domains

- **No polymorphic references.** A foreign key targets one table. Never add a pair such as `target_type` and `target_id`.
- An enum for a fixed set of names. A lookup table only when the options carry attributes, or must grow without a migration.
- A `CHECK` for numeric domains, such as a confidence from 0 to 1.
- Invariants belong in the database, not in code that a caller can skip.

## Migrations

- `pnpm db:generate` writes table changes. Triggers, functions and data moves go in a custom migration: use the `/pg-trigger` skill.
- Never edit a merged migration.
- A migration runs while the previous version still serves, so the old code must survive it for that minute, or the ticket says what fails.
- A migration that moves data checks it first, and stops without changing anything if it is not as expected.

## Tests

Each constraint, trigger and hedge has a Vitest test against the local test database. It proves that valid data passes, and that the misuse or drift it guards against fails.
