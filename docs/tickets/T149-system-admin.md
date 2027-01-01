---
id: T149
title: "A system admin of its own: jobs, costs, backups, and how well each strategy did"
type: feat
milestone: M7
epic: E11
depends_on: [T144]
serial: []
migrations: true
own_db: true
requires_human: true
spec: ["SPEC §8.3", "SPEC §9.2", "SPEC §9.7", "SPEC §9.8", "SPEC §10.3", "SPEC §10.5"]
skills: [pg-trigger, zod4, frontend-design:frontend-design]
---

# T149: A system admin of its own: jobs, costs, backups, and how well each strategy did

## Context

The maintainer asked on 1 January 2027 for "a separate system admin account and dashboard": to run the instance, and to learn from every household's answers which strategies work, "does TabPFN work well for their answers". Their own household's account stays an ordinary admin's.

The model is SPEC §8.3 (_Households_), §9.8, §10.3 and D83, and its reasons are in `docs/research/households.md` §5 and §8. T145 comes after this one: its invitations are made on these pages.

## Scope

**In**

- The account, made by `job system-admin`, and its sign-in beside a household's.
- `/system`: households, jobs, costs and limits, backups, keys, results, and the instance's settings.
- What moves to it from the first household's admin once it exists.
- The results of a household's tests, as SPEC §9.8 says, and the switch to share them.
- Which learners are offered to every household.

**Out**

- Invitations, which T145 adds to _Households_ on this dashboard, the setup of an invited household, its leaving.
- Serving a learner in any row, or any change of `w_learned` (D77).
- Rows, titles or answers for this account. More than one such account.

## How it is built

1. **The account.** `users.household_id` may be empty for it alone: a check ties that to its role, to an empty `viewer_id`, and to one such row at most. `job system-admin` prints a link (once, 7 days, the code after `#`, its hash stored) where there is none, sets a new password where there is one, and with `--remove` takes it away while one household is left. It is refused while the first household has no admin, and `hasAccounts` does not count this account, or `/setup` would close before its first use. It is the one command of all this: everything after it, invitations included, is done on the pages.
2. **Two sign-ins on one phone.** A cookie of another name (`src/auth/auth.ts` has a prefix for it), read for `/system` and `/api/system` alone; the household's is read for everything else. Each sign-in refuses the other kind in the words for a wrong password, and they share the limit on attempts. 30 days.
3. **Access.** A rule `system` in `src/auth/access.ts`, and a line for each route in its test. The system admin gets 404 on every address of a household, and everybody else on every address of `/system`, with no session too, but for its sign-in and the page of the link. While no such account exists, those two answer 404 as well.
4. **The role `stralgo_system`** in the database, made and given its rights by `migrate` as `stralgo_app` is. It reads views: a household's name, limit and dollars by month, the last outcome of each of its jobs and the day of it, the shared jobs with their times, `instance_settings` (T143), the results. It has no right to a household's table, nor to `job_runs` (`error`, and the columns of counts), `job_run_counts` or `job_requests` beyond adding a row. No time of day and no number of runs of a household's jobs: a `sync` follows a title that somebody finished. The views have the owner's rights, are on the list of the test over the schema, and `stralgo_app` has no right to them: `migrate` grants it tables by kind, so take these out by name. The pages write through the role only what is the instance's: a limit, the settings below (through `instance_settings`), what is offered. Jobs and backups are asked for through `job_requests`.
5. **What moves** (SPEC §8.3). While the account exists, the routes of the first household's admin for these refuse, and their sections say "Set for the whole server". The values stay stored where they are, so that `--remove` gives everything back with no move of data.
6. **The pages**: one dashboard, in the design of `docs/design/`, headed _System_, with no tabs and no viewer's colour, usable at 390×844.
   - _What needs you_ first: a job that failed, a household at its limit, a key that is missing, a backup older than 8 days.
   - _Households_: name, dollars this month of its limit, its last rows, its failed jobs by name.
   - _Shared jobs_, _Backups_ (make one, download with the password again, and the sentence that it holds every household), _Keys_ (set or not, by name), _Settings_ (language, categories and their limits, times of the shared jobs).
   - _What works_: below.
7. **Results.** Tables `strategy_results` and `strategy_result_figures`, and `strategy_offers` for what is offered; the instance's in the audit. The first two name the household and have its policy: a household's role adds and deletes its own and reaches no other's.
   - Written by the job as a learner's test, a confirmation or a comparison ends, where a system admin exists and the household shares. `pnpm backtest --share --household <id>` hands in its figures.
   - What it holds and never holds: the table in research §8. The order of the people is drawn for each result, and the counts are rounded down to tens.
   - `strategy_min_answers = 100` answers for a person's figures, of a comparison too, its two sides together, which also keeps `version_min_answers` on each; `strategy_gap_days = 7` between two results of one strategy and household.
   - The switch to share is a column of `households`, on to begin with for the first household, and off for one made by T144's command, which nobody has asked yet. _Settings_ shows it to every member once a system admin exists; any member may turn it off, the admin alone on. Off deletes what is stored.
8. **What works**: for each learner and version, each household's latest result side by side, with _better_, _worse_ or _no clear difference_ by the interval, how many people it rests on, and "too few answers" where there are. Nothing is added up. _Test for everyone_ asks for a test of each household that shares, one after another, and never for a confirmation. _Offer to households_ shows or hides a learner under _Experimental_ for all.
9. **The first household is one of them**: its admin's pages lose what moved, and the system admin sees no more of it than of another.

## Human steps

After the deploy, which the maintainer approves:

1. Run `job system-admin` on the server, open the link on a phone, and choose a name and a password.
2. Look at both sign-ins on that phone, and say whether the dashboard says what is wanted.

## Acceptance criteria

- [ ] **AC1**: The account is made from the server, once.
  - _Verify (cli, browser):_ the link works once and not after 7 days; a second account is refused by the database; the command sets a new password; `--remove` is refused with two households. With no admin yet the command is refused, and `/setup` stays open.
- [ ] **AC2**: It sees no title, answer, dossier or viewer's name, of any household.
  - _Verify (unit):_ two made-up households whose titles, viewers' names, slugs and notes are words that occur nowhere else: no reply of any route under `/api/system` holds one. It gets 404 on every other route of `access.ts`.
- [ ] **AC3**: The database refuses as well.
  - _Verify (db):_ as `stralgo_system`, a `SELECT` on each table of the audit that is a household's, a viewer's or an account's fails with `permission denied`, as one on `job_runs`, `job_run_counts` and `job_requests` does, and the views answer. As `stralgo_app` a `SELECT` on the system admin's views fails.
- [ ] **AC4**: Two sign-ins side by side.
  - _Verify (browser):_ at 390×844, one browser signed in to both; signing out of either leaves the other; each sign-in refuses the other's account in the words for a wrong password.
- [ ] **AC5**: What moved has moved, and comes back.
  - _Verify (api):_ with the account the first household's admin is refused each of the things of step 5 and the system admin has them; after `--remove` it is the other way round, with the same values.
- [ ] **AC6**: A result is numbers.
  - _Verify (db):_ after a learner's test and a comparison of two made-up households, the stored results hold only what SPEC §9.8 lists. A person with 99 answers has no figures and one with 100 has. A second test within 7 days stores none. A household that does not share has none, and turning the switch off deletes them.
- [ ] **AC7**: One household alone sees no change.
  - _Verify (browser, db):_ with no system admin the pages of a member and an admin are as before, `/system/sign-in` answers 404, and a test stores no result.
- [ ] **AC8**: It works for the maintainer.
  - _Verify (human):_ steps 1 and 2. Handed back.
- [ ] **AC9**: Gates and the PLAN §5.3 definition of done pass.
  - _Verify (cli):_ `gates.sh` prints `GATES PASS` (build, typecheck, lint and test; see INSTRUCTIONS §2).
