# Several households on one instance

Research of 31 December 2026, behind tickets T142 to T145, T149 and T150 and decision D83. The maintainer answered its seven questions on 1 January 2027, and two answers changed: a system admin has an account of its own (section 5), and it sees how well the strategies do for each household (section 8). It asks what a second household on the same instance shares with the first, how the two are kept apart, who sees what, and what it costs. Where this document and `docs/SPEC.md` disagree, the spec is right.

The schema audited was that of `main` at commit `0a92876b` (migration 0080). T143 brought the two tables of the audit up to migration 0084, T149 to 0086 and T145 to 0088, and `src/db/households.test.ts` keeps the one of section 2 so. Figures marked _measured_ come from a copy of a real library on a laptop; the others are estimates and say so. Nobody has measured the production server for this.

## 1. The seven answers

1. **What is shared.** Facts about titles, their vectors and their categories are kept once. A title that was sorted for one household is never sorted or paid for again because another has it too. Everything a person did, answered or chose belongs to a household. The language holds for the whole instance; the region, the release regions and the time zone are a household's. The second household has the same country and language as the first. A household in another country needs T150 first.
2. **How it is kept apart.** Row-level security in PostgreSQL, with a `household_id` on every household table and composite foreign keys. A query that forgets the household gets that household's rows alone, or an error.
3. **Who is who.** Each household has one admin, the maintainer's own like any other. A **system admin** runs the instance from a separate account, which belongs to no household, has no rows or answers, and sees no title, answer, dossier or viewer's name of any household.
4. **Money.** The maintainer pays, and sets a monthly limit for each invited household, $25 unless changed. At the limit no paid call starts until the next month, and everything unpaid goes on.
5. **Learning across households.** No answer, watch or weight of one household reaches another's rows, model or brief. What the system admin gets is how well each strategy did on a household's own answers, as counts and scores, to decide what everybody is offered. A household is told so first and can say no.
6. **A public service.** None is meant: this is for friends, by invitation, and no money is taken. Two households during the trial; a third comes after it. IMDb's, TMDB's and Stremio's terms and data protection stand against a public one. One of TMDB's terms, on machine learning and AI, is a question for an instance with a single household too.
7. **Self-hosted first.** An instance with one household upgrades with no action, needs no system admin and shows no word about households. Whoever wants a second household runs one command on the server, which makes the system admin; every invitation, the first included, is made on that account's pages.

The rest of this document gives the reasons.

## 2. The audit: tables

Five owners. An _account's_ row is a household's through the account, as a _viewer's_ is through the viewer. The class also decides how a table is guarded (section 4).

<!-- audit:tables -->

| Owner | Tables |
|---|---|
| **Shared**: public facts, kept once | `titles`, `title_related`, `genres`, `title_genres`, `keywords`, `title_keywords`, `people`, `person_role_tallies`, `title_people`, `title_countries`, `networks`, `title_networks`, `collections`, `companies`, `title_companies`, `title_sources`, `title_imdb_genres`, `title_years`, `title_wiki_reads`, `wikidata_genres`, `title_wikidata_genres`, `wikipedia_categories`, `title_wikipedia_categories`, `imdb_ratings`, `series_episodes`, `search_vocabulary`, `embedding_models`, `title_embeddings`, `category_versions`, `category_definitions`, `category_runs`, `category_calls`, `category_call_titles`, `category_run_changes`, `title_judgements`, `title_categories`, `title_probabilities` |
| **A household's**: the library and what is written back | `library_snapshots`, `library_items` (view), `title_audiences`, `stremio_connection`, `stremio_marks`, `stremio_marking`, `stremio_replacement`, `stremio_decisions`, `stremio_rewrites`, `stremio_likes`, `stremio_announcement`, `player_event_counts` |
| **A household's**: rows and what was shown | `recommendation_runs`, `recommendation_items`, `recommendation_off_taste_picks`, `favourite_row_items`, `picked_titles`, `home_rows`, `installed_rows`, `impressions`, `dismissals`, `version_runs` |
| **A household's**: the curator, dossiers and learners | `curator_runs`, `curator_picks`, `curator_pick_sources`, `curator_traces`, `curator_trace_calls`, `curator_trace_searches`, `curator_trace_results`, `taste_dossiers`, `dossier_refreshes`, `learner_choices`, `learner_tests`, `learner_test_parts`, `learner_test_figures`, `learner_test_points`, `household_costs` |
| **A household's**: people, settings, corrections, TVs | `viewers`, `users`, `invites`, `household_settings`, `release_regions`, `job_times`, `ai_choices`, `category_corrections`, `tvs` |
| **A viewer's** | `title_audience_viewers`, `external_watches`, `title_opinions`, `opinion_dismissals`, `person_tastes`, `favourite_people` (view), `concept_tastes`, `company_tastes`, `network_tastes`, `verdicts`, `version_titles`, `version_verdicts`, `learner_read_answers`, `keyword_tastes`, `taste_offers`, `never_candidates`, `never_checks`, `seen_ratings`, `outside_sources`, `outside_items`, `outside_plays`, `outside_ratings`, `outside_marks`, `outside_replaced_opinions`, `trakt_connections`, `lookups`, `lookup_results`, `lookup_result_titles`, `additions` |
| **An account's** | `sessions`, `credentials`, `setup_put_away`, `description_searches`, `title_notices`, `picks_notices`, `taste_notices`, `stremio_notices`, `push_subscriptions`, `title_pushes`, `picks_pushes`, `taste_pushes` |
| **The instance's** | `households`, `job_runs`, `job_run_counts`, `job_requests`, `ai_host_reports`, `learner_service`, `verifications`, `system_admin_link`, `household_invitations`, `strategy_results`, `strategy_result_people`, `strategy_result_figures`, `strategy_result_points`, `strategy_offers`, and the views `instance_settings`, `instance_ai_choices` and `instance_job_times`, and the system admin's `system_households`, `system_invitations`, `system_household_costs`, `system_household_jobs`, `system_jobs`, `system_requests`, `system_clock`, `system_results`, `system_result_people`, `system_result_figures` and `system_result_points` |

<!-- /audit:tables -->

`job_runs` and `job_requests` name the household a job ran for, or none for shared work. Settings that hold for the instance stay where they are stored now, in the first household's rows (section 5), so no second settings table is needed. Every household needs to read some of them, the language above all, and its policy shows it its own rows alone. They are therefore read through `instance_settings`, `instance_ai_choices` and `instance_job_times`, views over the first household's rows that hold the instance's columns and nothing else (section 4).

**What came in since the first audit.** T137 to T141 and T146 merged before this document did, and are placed above:

| Ticket | What it added | Owner |
|---|---|---|
| T137 | `person_role_tallies`, and columns of `people` | Shared |
| T138 | Categories by language, worked out and not stored | Nothing to place |
| T139 | `keyword_tastes`, `taste_offers` | A viewer's |
| T140 | `seen_ratings`, and the verdict `seen` | A viewer's |
| T141 | `household_settings.trakt_client_id` and `trakt_connections.redirect_uri` | A household's. `TRAKT_CLIENT_ID` in the environment is the first household's alone |
| T146 | `never_candidates`, `never_checks` | A viewer's |
| T147 | `people.gone_at`, `series_episodes.read_at` | Shared, as their tables. What TMDB dropped is emptied for every household at once, so `src/db/tmdb-data.ts` goes past the policies |
| T148 | A pick's place, worked out and not stored | Nothing to place |
| T143 | `households`, and three views of the instance's settings | The instance's |
| T144 | `household_costs`, and the limit and the token's hash on `households` | A household's |
| T149 | `system_admin_link`, `strategy_offers`, and ten views for the system admin's role | The instance's |
| T149 | `strategy_results` and its three children. Each row names its household and has its policy | The instance's, and a household adds and deletes its own |
| T149 | `households.shares_results`. `users.household_id` is empty for the system admin alone | |
| T145 | `household_invitations`, closed to the app by name, and the view `system_invitations`, which leaves out the codes | The instance's: there is no household yet |
| T145 | `households.leaving_in`, the transaction that removes the household, which the app may not write, and `users.told_at` | |

A test over the schema (section 4) fails on any table that has no owner, so what T147 and later tickets add cannot slip by.

### Categories are shared

A judgement hangs on the title alone: `title_judgements` has the title as its key, and `isDue` in `src/jobs/categories.ts` asks for one only where a title has none or has changed since. No household is in either, and T144 adds none. So:

- **A title judged once is not judged again for a second household**, and nobody pays for it twice. On an instance that has sorted its catalogue, an invited household finds its titles sorted.
- **What is judged for it** is what was never judged: titles new to the catalogue, and titles that were there but that no row could hold until somebody had them in a library (too few votes or too low a rating). At $5.20 for 1,000 titles at once, that is about $5 at most for a household, once.
- **What does judge a title again** has nothing to do with households: its overview or TMDB genres changed, or a person runs `categories --all` after the definitions changed. T147, which refreshes titles, is to keep a judgement where only the description changed. One whose answer could not be used is asked about again, three times in all.
- **Corrections stay a household's.** One household's _this is no comedy_ changes nothing for the other, and costs nothing.

### What is not plain

1. **`title_sources`** says that somebody's library, curator or lookup brought a title in. Outside the jobs only the score of the curator's runs reads it, to tell whether the catalogue already held a title. It stays shared, with no household in it: with two households, naming one would tell exactly what the other watches. `title_related` and `titles.expanded_at` hint at the same and are read by jobs alone. **What stays:** the search finds every title of the catalogue. An obscure one that no list of TMDB's would bring in is there because somebody on the instance has it or looked it up, and a person who knows that can guess who. No page says so. Hiding it would mean asking where each result came from.
2. **`series_episodes` leaks today.** The catalogue holds episodes for library series only, and a title's card counts its seasons from them (`src/db/title-facts.ts`). A second household would see _4 seasons_ on exactly the series that the first has in its library. The card must count them only for the caller's own library.
3. **A title's language and home release date are stored once.** `titles.name` and `overview` are in the configured language and the vectors are made from them, so the language is the instance's. The region and the release regions are a household's, in tables that are its own already. What is not ready for two different ones is `titles.home_release_date`: one date a title, the earliest in one set of release regions, so each household would overwrite the other's. T150 stores the dates by country. TMDB's reply about a film lists the countries beside each other and `homeReleaseDate` picks among them as they come, so this takes no further request. Until T150 every household has the region and release regions of the first, and another is refused. Only recent films are touched: a film counts as watchable 120 days after its first release anywhere, which is TMDB's one date (780 of 28,010 titles here are newer films than that).
4. **A shared pool moves everybody's rows a little.** Taste is a percentile among the titles a viewer's rows may hold (SPEC §6.2). When one household's library brings in titles, the other's pool grows. A title may therefore enter the other's rows on its own merits, with nothing that says where it came from. "Nothing of one household reaches the other" means no answer, watch or weight; it cannot mean that the rows are the same as with no neighbour.
5. **`category_corrections`** are a household's word about a public fact, and say something about what it knows. They stay with it, and the shared judgement stays as the model gave it. `category_run_changes`, which is shared, must be worked out without them.
6. **TVs.** A call to a TV goes from the server into the network the server stands in. An invited household lives elsewhere, and its admin could use _Pair_ to knock on addresses in the home where the server stands. So TVs are the first household's alone, refused by a check in the database as well as by the route.
7. **`viewers` and `config.json`.** Every start deactivates each viewer that the file does not name (`src/db/viewers.ts`). It must do so for the first household alone.
8. **The learners' record** (`learner_read_answers`) is per viewer; one test at a time is a rule of the scheduler, and becomes one unfinished test for each household.
9. **`description_searches`** hold a hash of the words and are an account's. The same words asked by two households are paid for twice, at $0.000005. Sharing them would tell that somebody asked.
10. **`push_subscriptions.endpoint`** stays unique across the instance: an endpoint is one browser.
11. **`/health`** is open to all and lists each job once. With several households it gives the worst last outcome of each job and the age of the oldest latest run, with no count or name of households.
12. **An invited household's slugs may equal the first's.** Row ids and page addresses carry a slug, so each is read within the household of the token or the session. Answers waiting on a phone are stored by slug and account name, and need the household too where two people share a phone.

## 3. The audit: modules

Paths are under `src/`; tests are left out. _None_ means the module holds nobody's data and works on what it is given.

<!-- audit:modules -->

| Owner | Modules |
|---|---|
| **None** | `engine/*`, `sources/*`, `api/schema/*`, `db/schema/*`, `day.ts`, `error-message.ts`, `zip.ts`, `settings-fields.ts`, `test-library.ts`, `auth/limits.ts`, `auth/test-session.ts`, `addon/schemas.ts`, `api/index.ts`, `api/pages.ts`, `api/password.ts`, `api/search-groups.ts`, `api/service-worker.ts`, `api/shell.ts`, `api/undo.ts`, `api/verdict-order.ts`, `db/encryption.ts`, `auth/link-code.ts`, `backtest/shared.ts`, `db/spelling.ts`, `db/time-zone.ts`, `db/test-databases.ts`, `db/test-db.ts`, `db/test-households.ts`, `db/test-global.ts`, `db/test-learners.ts`, `db/test-setup.ts`, `jobs/diff-library-item.ts`, `jobs/dossier-check.ts`, `jobs/dossier-text.ts`, `jobs/library-row.ts`, `jobs/match-name.ts`, `jobs/netflix-check.ts`, `jobs/test-split.ts`, `jobs/tmdb-refresh.ts`, `backtest/baselines.ts`, `backtest/categories.ts`, `backtest/compare.ts`, `backtest/full-report.ts`, `backtest/learner-cache.ts`, `backtest/metrics.ts`, `backtest/opinion-order.ts`, `backtest/recent.ts`, `backtest/row-order.ts`, `backtest/scales.ts`, `backtest/search.ts`, `backtest/split.ts`, `backtest/splits.ts`, `backtest/test-history.ts`, `backtest/trial.ts`, `backtest/verdict-order.ts`, `backtest/versions.ts` |
| **Shared** | `db/categories.ts`, `db/description-facts.ts`, `db/embeddings.ts`, `db/pool-means.ts`, `db/title-facts.ts`, `db/title-search.ts`, `db/title-years.ts`, `db/tv-titles.ts`, `db/wiki.ts`, `jobs/backfill.ts`, `jobs/categories.ts`, `jobs/embed.ts`, `jobs/enrich.ts`, `jobs/episode-rows.ts`, `jobs/expand.ts`, `jobs/imdb-genres.ts`, `jobs/ratings.ts`, `jobs/split-series.ts`, `jobs/wiki-genres.ts` |
| **A household's** | `addon/catalog.ts`, `addon/impressions.ts`, `addon/manifest.ts`, `addon/player-events.ts`, `addon/rows.ts`, `api/ai.ts`, `api/category.ts`, `api/conversions.ts`, `api/curator-traces.ts`, `api/experiments.ts`, `api/home-rows.ts`, `api/in-common.ts`, `api/label-entries.ts`, `api/label.ts`, `api/leave.ts`, `api/people.ts`, `api/picked.ts`, `api/rows.ts`, `api/serving-rows.ts`, `api/settings.ts`, `api/sharing.ts`, `api/start.ts`, `api/stats.ts`, `api/stremio-sending.ts`, `api/stremio.ts`, `api/tv.ts`, `api/welcome.ts`, `api/why-not.ts`, `backtest/cli.ts`, `backtest/full-rows.ts`, `backtest/full.ts`, `backtest/learner-test.ts`, `backtest/load.ts`, `backtest/run.ts`, `db/ai-settings.ts`, `db/audiences.ts`, `db/costs.ts`, `db/curator-traces.ts`, `db/curator.ts`, `db/dismissals.ts`, `db/dossier-refresh.ts`, `db/dossiers.ts`, `db/export.ts`, `db/home-rows.ts`, `db/labels.ts`, `db/latest-run.ts`, `db/learners.ts`, `db/library-changes.ts`, `db/library-counts.ts`, `db/picks.ts`, `db/player-events.ts`, `db/profile-inputs.ts`, `db/rows-inputs.ts`, `db/settings.ts`, `db/setup.ts`, `db/strategies.ts`, `db/stremio-connection.ts`, `db/stremio-likes.ts`, `db/stremio-marks.ts`, `db/stremio-replacement.ts`, `db/tvs.ts`, `db/versions.ts`, `db/viewers.ts`, `db/watches.ts`, `db/welcome.ts`, `jobs/compare-library.ts`, `jobs/curator-brief.ts`, `jobs/curator-check.ts`, `jobs/curator-compare.ts`, `jobs/curator-ingest.ts`, `jobs/curator-nevers.ts`, `jobs/curator-score.ts`, `jobs/curator-share.ts`, `jobs/curator.ts`, `jobs/dossier-draft.ts`, `jobs/dossier-input.ts`, `jobs/dossier-refresh.ts`, `jobs/dossier-state.ts`, `jobs/experiments.ts`, `jobs/labels.ts`, `jobs/learned-people.ts`, `jobs/learner-replies.ts`, `jobs/learner-test.ts`, `jobs/mark-watched.ts`, `jobs/own-marks.ts`, `jobs/picks.ts`, `jobs/rebuild.ts`, `jobs/replace.ts`, `jobs/send-likes.ts`, `jobs/strategy-results.ts`, `jobs/sync-finished.ts`, `jobs/sync.ts`, `jobs/versions.ts` |
| **A viewer's** | `api/dismiss-entries.ts`, `api/dismiss.ts`, `api/dossier.ts`, `api/look-again.ts`, `api/lookup.ts`, `api/outside.ts`, `api/rate-questions.ts`, `api/rate.ts`, `api/rating.ts`, `api/still-never.ts`, `api/taste-changes.ts`, `api/taste-offers.ts`, `api/tastes-questions.ts`, `api/tastes.ts`, `api/their-own.ts`, `api/title-search.ts`, `api/title.ts`, `api/trakt.ts`, `api/verdicts.ts`, `api/who-questions.ts`, `api/who-undo.ts`, `api/who.ts`, `db/given.ts`, `db/lookups.ts`, `db/opinions.ts`, `db/outside.ts`, `db/people.ts`, `db/replaced-opinions.ts`, `db/seen-ratings.ts`, `db/tastes.ts`, `db/trakt.ts`, `db/verdicts.ts`, `db/who.ts`, `jobs/lookup.ts`, `jobs/opinions.ts`, `jobs/outside.ts`, `jobs/verdicts.ts` |
| **An account's** | `api/accounts.ts`, `api/notification-items.ts`, `api/notifications.ts`, `api/password-sign-in.ts`, `api/session.ts`, `auth/access.ts`, `auth/auth.ts`, `db/accounts.ts`, `db/description-searches.ts`, `db/notifications.ts`, `db/push.ts`, `jobs/admin-password.ts`, `jobs/push.ts` |
| **The instance's** | `index.ts`, `env.ts`, `config.ts`, `schedule.ts`, `addon/app.ts`, `addon/health.ts`, `addon/request-log.ts`, `addon/token.ts`, `api/status-jobs.ts`, `api/status.ts`, `api/system.ts`, `api/system-results.ts`, `db/households.ts`, `db/index.ts`, `db/job-requests.ts`, `db/job-run.ts`, `db/migrate.ts`, `db/prune.ts`, `db/removal.ts`, `db/role.ts`, `db/system.ts`, `db/tmdb-data.ts`, `jobs/backup.ts`, `jobs/host-work.ts`, `jobs/household.ts`, `jobs/learner-for-all.ts`, `jobs/learner-machine.ts`, `jobs/leave.ts`, `jobs/registry.ts`, `jobs/system-admin.ts` |

<!-- /audit:modules -->

Outside `src/`: `web/` shows what the session's household is given and needs no change of its own but for the store of waiting answers (point 12 above). `curator/host/` works for the first household alone. `learner/` reads the shared vectors, and is told a viewer's answers in the request.

Modules that do both kinds of work, and so need care:

- `jobs/expand.ts`, `jobs/enrich.ts` and `jobs/backfill.ts` write shared facts from what a household watched. They read each library through that household and write the catalogue through none.
- `db/categories.ts` and `db/title-search.ts` lay a household's corrections over the shared judgement.
- `jobs/lookup.ts` stores a title for everybody and the answer for one viewer.
- `api/ai.ts`, `api/settings.ts` and `api/status.ts` show the household's part to its admin and the instance's part to whoever runs the instance (section 5).

**What a process holds in memory:**

| Where | Held by | With several households |
|---|---|---|
| `api/rate-questions.ts`, `cached` | the ids of the pool, which leaves out the library | One entry for each household, or two libraries throw each other's out at every question |
| `db/title-search.ts`, `kept` | the category, and a stamp that covers the corrections | By household as well, since the members hold its corrections |
| `api/look-again.ts`, `cached` | the viewer | Stays: a viewer's id is unique |
| `db/description-searches.ts`, `onTheWay`; `api/undo.ts` | the account; the viewer and title | Check that each key holds the id and never the slug |
| `api/stremio.ts` and `api/tv.ts`, the attempt | one for the process | Stremio: one for each session. TVs: stays |
| `api/trakt.ts`, `attempts` and `redirects` | a key of its own; the `state` sent to Trakt, with the session and the viewer's id | Check that the first holds the viewer's id. The second stays |
| Advisory locks named `stralgo.settings`, `.home_rows`, `.learner_record`, `.curator`, `.curator-ingest`, `.dossier-refresh` | the instance | Take the household into the name. Those of `embed`, `categories` and `backup` stay |

Limits counted across the instance become a household's: `finished_titles_waiting`, `finished_syncs_per_day` and `brings_per_day`. One household could use them up for the other otherwise.

## 4. How the two are kept apart

The fault to fear is a query with no `where`: it raises nothing, returns plausible rows, and shows one household's history to another. Four ways to catch it were weighed.

| Way | Catches | Misses |
|---|---|---|
| Care and review | What somebody notices | The rest |
| A lint rule on queries | Drizzle calls on a named table | SQL written as text (the views, searches and many joins here), and a `where` on the wrong household |
| A test with two households on every route and job | What the test runs | The branch it does not reach |
| **Row-level security** | Every statement, whoever wrote it | A table with no policy, a role that is exempt, a foreign key check |

**The answer is row-level security, with composite keys and two tests for what it misses.** It was tried on the copy of a real library, with the code of `main` unchanged: a column, a default and one policy on 75 tables, and the connection opened with a role and a household (`PGOPTIONS`). That was at migration 0075; the six tables that came since get the same.

This is the feature that Supabase is built on: the same `CREATE POLICY` in the same PostgreSQL. There the policy reads who is asking from the signed token that came with the request (`auth.uid()`), because browsers may query the database; here only our server does, and it sets the household on the connection after it has checked the session or the addon's token.

| Tried | Result |
|---|---|
| `rebuild` for household 1, guard on | The same 280 places as without it, title by title |
| `readOpinions()`, which has no `where`, for household 2 | 0 rows; 1,173 for household 1 |
| `update title_opinions set …` with no `where`, for household 2 | 0 rows changed |
| A row inserted with the other household's number | `new row violates row-level security policy` |
| Any household table with no household set | `unrecognized configuration parameter "stralgo.household"` |
| The view `library_items` without `security_invoker` | **141 rows of household 1, shown to household 2** |
| An answer of household 2 naming a viewer of household 1 | **Accepted** |

The last two are why the policy alone is not enough. A view runs as its owner unless told otherwise, and [PostgreSQL's documentation](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) says that checks of foreign keys and unique keys go past row security. The model is therefore:

1. **The column.** Every table of a household, a viewer or an account has `household_id`, except `sessions` and `credentials`, whose shape is the sign-in library's and whose policy goes through `users`. On a child table it repeats what the parent says. That is a denormalised copy, allowed because the policy needs it and the composite key keeps it right.
2. **Composite foreign keys.** A reference between two such tables carries `household_id`, as in `(household_id, viewer_id)` to `viewers (household_id, id)`. The database then refuses a row that mixes two households. Unique keys start with it too, so that both can hold the same title.
3. **The policy**, one and the same on each table: `household_id = current_setting('stralgo.household')::int`. With no household set it raises, so a mistake shows as a failure and never as somebody's data. The two views get `security_invoker`. `job_runs` and `job_requests` have a policy too, for the household's own rows and those of none, and `job_run_counts` follows `job_runs`: a request can name a title that was just watched, and a count can be the size of a library. `households` has a policy on its own `id`, so a household's connection sees its own line and not that there is another; it may change its name there and not its limit.
4. **The role.** The compose file's database user is a superuser, which row security never holds for. The app's connections take on `stralgo_app`, which has no login, as they open (`-c role=stralgo_app -c stralgo.household=2`), so no new password or variable is needed. `migrate` makes the role and gives it its rights at every start, since a dump holds no grants: to select, insert, update and delete, and never `TRUNCATE`, which goes past row security (tried: household 2 emptied `impressions` for both). `serve` and `schedule` refuse to start where `row_security_active` says that the guard is off.
5. **In code the household is the connection.** `householdDb(id)` has no default and is handed down from the token, the session or the job. `getDb()` reaches shared facts alone. `instanceDb()` goes past the policy, and a lint rule names the few files that may import it: signing in, joining, finding a token, the scheduler's queue, `migrate`, `backup` and removal. The system admin's pages have a third role, `stralgo_system`, which reads a few views and no household's table at all (section 5).
6. **A test over the schema** reads the catalogue of PostgreSQL. Every table is on the short list of shared and instance tables, or has the column, the policy and only composite keys to its kind. A new table that is neither fails.
7. **Two kinds of view go past the policies on purpose**, and the test lists them by name: `instance_settings`, which the app may read, and those of the system admin, on which the app's role has no right. They hold named columns only. Tried: household 2 read the language through such a view and not the first household's row, the system admin's role changed it there and was refused the table.
8. **Triggers that look rows up by title** (on `title_audiences` and `title_audience_viewers`) take the household into their condition. The policy does it for the app. On a connection that goes past the policies they read the other household's row. Tried: an audience of household 2 that named nobody was accepted, because household 1 had named somebody.
9. **A test with two made-up households** runs every route and job for one, and looks for anything of the other.

**What it costs.** `rebuild` took 41 and 57 s with the policies in force, and 36 and 48 s just before each on a connection that goes past them. The laptop was busy and grew busier, and the guarded run always came second, so the difference may be all of that or none of it. T143 measured it again on a copy of the real library, in a container with the limit of 768 MB: 22 and 23 s before it and 23 s twice after, with a peak of 255 and 271 MB before and 274 and 282 MB after. Each household has a pool of its own in each process, of 5 connections and one for the writes of requests. With PostgreSQL's 100 connections that is room for six households; more would need the household set for each transaction instead.

**Not chosen:** a schema or a database for each household. It separates as well, but every migration runs once for each, and the shared catalogue would sit outside all of them, with foreign keys across schemas and none across databases.

**Not chosen:** a second copy of the compose project, with its own database, configuration and address. It needs no code and separates the two completely. It doubles the memory, the catalogue, the vectors and the updates, and teaches nothing about serving several.

### The migration, without a stop

The version before goes on serving while T143 migrates, as the superuser, so the policies do not hold for it.

- `ADD COLUMN household_id int NOT NULL DEFAULT 1` fills every row without an `UPDATE`. That matters twice: PostgreSQL does not rewrite the table, and the triggers of the append-only tables do not fire. Tried on 75 tables, `library_snapshots` among them: all rows filled.
- T143 leaves the default at the household of the connection, or 1 where none is set, for the old version's writes.
- The old unique keys stay beside the new ones, since the old version's `ON CONFLICT (title_id)` needs them. While they stand, a second household cannot hold the same title. T144 drops them, and the default's 1, before it adds the second household.
- Somebody who updates past both at once has the old version's writes fail until the new one is up: the rest of the migration and one `rebuild`, so some minutes (`deploy/update.sh`). A phone sends its answers again, and a job that failed runs at its next time. What a home board showed in those minutes is not counted.
- Drizzle applies all pending migrations in one transaction, which locks each table it alters until it ends, so pages wait for it. If a job of the old version holds a table it needs, the migration can stop with nothing changed, and is run again.

## 5. Who is who

| | Member | Admin of a household | System admin |
|---|---|---|---|
| Their own answers, rows, dossier | ✔ | ✔ | has none |
| The rest of their household: rows, labels, names, region, time zone, accounts, Stremio, curator, dossiers, its own tests | | ✔ | |
| Each household's name, limit and dollars spent | | its own | ✔ |
| Each household's jobs: name, last outcome and its day | | its own, with times | ✔ |
| Any household's titles, answers, dossiers, viewers' names, job counts, error texts | | its own | |
| Results of strategies (section 8) | | its own, in full | counts and scores |
| Language, categories, state of the keys, backups, shared jobs, invitations | | while there is no system admin: the first household's | ✔ |

**The system admin is an account apart.** It belongs to no household and no viewer, and the first household is to it as any other. The maintainer has two accounts: an ordinary household admin's, and this one.

- **How it is made.** `job system-admin` on the server prints a link, as an invitation does: once, 7 days, the code after `#`, its hash alone stored. Whoever opens it chooses a user name and a password. There is one such account at most. Run again, the command sets a new password, as `admin-password` does for an admin. With `--remove` it takes the account away, while one household is left and no invitation is open. It is refused while the first household has no admin, and an account of this kind does not count as the first one: otherwise `/setup` would close before anybody could use it.
- **What moves to it.** From then on the first household's admin has what every household's admin has. What moves: the language; the categories, their provider and limits; the times of the shared jobs and _Run again_ for them; the state of the keys; backups, made and downloaded; the check of the learner service; households, limits and invitations. Where such a thing was, the household's page says that it is set for the whole server. Without the account, and after it is removed, all of it is the first household's admin's, as today.
- **What does not move**: `config.json` and the environment go on giving the first household its viewers, token and Stremio key, and the instance its first values.
- **Kept by the database too.** The pages of the system admin read through the role `stralgo_system`. It has no right to any table of a household, a viewer or an account, nor to `job_runs`, `job_run_counts` and `job_requests` themselves, which hold error texts, sizes of libraries and watched titles. It reads views: a household's name, the last outcome of each of its jobs and the day of it, its dollars by month, the shared jobs with their times, the instance's settings, and the results of section 8 (`SYSTEM_VIEWS` in `src/db/role.ts`). A mistake in a route therefore gives an error and never a title. Making a backup is a requested job and goes past the policies, and so does the removal of a household, which is done as it is asked for, so that whoever asks sees that it is done.
- **What a household's job tells** leaves out its counts (rows read is the size of a library), its error's text, which stays in the log, and the time of day and number of runs: a `sync` runs when somebody finishes a title, so its times would tell when they watch.

**Two sign-ins on one phone.** The system admin's pages are at `/system`, with their data under `/api/system` and a sign-in of their own at `/system/sign-in`. Their session has a cookie of its own name. The server reads that one for these addresses and the household's for all others, so one browser can hold both, and signing out of one leaves the other. Each sign-in refuses the other kind of account, in the words for a wrong password. The pages are headed _System_, have no tabs and no viewer's colour, and no page of a household links to them. The installed app opens the household's pages. A session at `/system` lasts 30 days and not 90; the download of a backup and the removal of a household ask for the password again.

**What the app cannot promise.** The system admin's _Download_ of a backup holds every household, so the file shows what the pages do not; the page says so. Whoever has the server can read the database, dossiers and searches included. The keys to Stremio are encrypted, but the server has the secret that opens them. The invited household is told so before it connects anything. That page (`web/src/pages/welcome.tsx`):

> **Before you start.** This app runs on somebody's own server, and the person who invited your household runs it.
>
> - **What is kept there:** what you watched on Stremio, what you answer here, what you bring in from other services, what an AI writes about your taste, and a key to your household's Stremio account, and to Trakt if you connect it. A name that you look up at TMDB is kept for about a week. For a sign-in, also the network address and the browser it came from.
> - **What the key can do:** probably most of what your Stremio app can; Stremio does not say. This app reads your library with it, and marks films that you say you have seen as watched there, unless your admin switches that off. Only if your admin switches it on does it send there what you liked, or change what is there to match your answers. It never sees your Stremio password.
> - **Who can read it:** the pages show it to your household alone. Its admin sees more than the others, and can download a copy of everything. The person who runs the server can still read all of it if they look in its files or its backups. Join only if you are fine with that.
> - **What leaves the server:** titles are looked up at TMDB, Stremio, Wikidata and Wikipedia. A name that you search for and that is not here yet goes to TMDB. Descriptions of titles go to Google and, where the server sorts titles into categories, to another AI service. None of that says who asked or who watched. A search by description goes to Google in your words. Your phone loads the pictures from TMDB and Metahub, and notifications, if you want them, reach it through its maker, encrypted. If you connect Trakt or name your Letterboxd account, your data is asked for there.
> - **AI features** are off until your admin switches them on. Then your taste, your answers, what you watched and the short names you have here go to Anthropic, through the account of whoever runs the server.
> - **What the person who runs the server is shown:** what your household is called, whether Stremio was connected, how each of its jobs last ended and the day, the day of its latest rows, what it cost, and, if you allow it, how well each way of recommending did on your answers. Never a title, an answer or anybody's name.
> - **How to leave:** your admin can delete everything of your household at once, under _More_, _Settings_. So can the person who runs the server. Copies in the server's weekly backups are gone when the last of 8 is replaced, after about 8 weeks. What was marked in Stremio stays there.

T145 checked each line of the first draft against what is built. It added what a phone loads and who carries its notifications, what another service brings in, the names that the AI is told, that the admin can copy everything, and what stays in Stremio. Without a system admin the line on what is shown is left out. Everybody the household's admin invites sees the same page.

**An invitation that is not finished.** An open link is no household: it stores its hash, what the household is to be called, the country and the limit, and goes after 7 days or when it is taken back. Once somebody has made the account there is a household with nothing in it. Its jobs start only when Stremio is connected, and until its first rows `/health` leaves it out, so that an unfinished setup raises no alarm every morning. The dashboard shows it as not set up yet, and the system admin can remove it.

## 6. What a second household adds

Measured on 31 December 2026 on a laptop that other work kept busy, so times are high. Library of 141 titles, 1,173 answers, two viewers, a catalogue of 28,010.

| | One household | What a second adds | How known |
|---|---|---|---|
| Memory, scheduler | 443 to 488 MB at the peak of a `rebuild` | Little or nothing: two in one process peaked at 443 and then 486 MB, within that range. Jobs run one at a time, so the peaks do not add up | Measured, with no container limit; the limit is 768 MB |
| Memory, app | | Some MB: a cache of categories and of the questions, and up to 6 connections | Estimate |
| Memory, database | 1 GB limit | Up to 11 connections, at 5 to 10 MB each when used | Estimate |
| Disk, its own tables | 2.5 MB (75 tables, 12 runs) | The same to begin with, then about 50 MB a year: 92 KB a day of rows, by the measured size of a stored place, and the rest impressions and traces | Measured, and an estimate from it |
| Disk, the catalogue | 374 MB for 28,010 titles, and 170 MB of IMDb's ratings | 13 KB a title. The first library alone brought in 1,213 titles, so 16 MB, and some hundreds of titles a month | Measured for the first; an estimate for the second |
| Time each day | One `rebuild`: 36 to 125 s here, by how busy the laptop was | One more `rebuild`, a `sync` of seconds, and little for the shared steps, which skip what is done | Measured, and an estimate |
| Time on the first day | | `enrich` and `expand` for a new library: some 1,500 titles, two or three requests each at 25 ms or more, so minutes | Estimate |
| Time on Sunday | Curator 45 to 63 s (D7, D27) | The same again | Measured in December |
| Curator, a month | $1.42 to $1.65 a run (D27, D28), so $6 to $7 | The same, if its admin switches it on | Measured for a run |
| Dossiers, a month | At most $0.91 a dossier; about $0.20 is likely | Up to $2.60 for three dossiers every Sunday, less when little changed | The most is worked out by the code; the likely cost is an estimate |
| Vectors | | $0.03 for 1,000 titles, so under $0.10 at the start and cents after | From the measured $0.89 for 28,010 (D8) |
| Categories | Within the instance's $10 a month | Nothing for a title that is sorted already. About $5 at most, once, for those that are new or that no row could hold before: $5.20 for 1,000 at once | Measured price (D53), estimated number |

So a second household with every AI feature on costs about $6 to $10 a month. With them off it costs cents for vectors. Where the categories are on, the titles that were never sorted add about $5 at most, once, and about a dollar a month, within the $10 a month of the categories.

## 7. Money

Every call is paid with the instance's keys, by the maintainer, and nobody is asked for money. A **monthly limit in dollars for each invited household** covers what is done for it alone: the curator and the dossiers. The system admin sets it, and may set 0, which leaves those features out.

- **The default is $25.** The next run counts at the most it can cost, $12.21 for a curator run, before it may start, and at its real cost once that is known. Four Sundays at $1.65, the dossiers and one more run held at its most come to about $22, which is what the fifth Sunday of a month needs. Under a lower limit the last picks of a month may be left out.
- **At the limit** no paid call starts. The page says so to the household's admin and to the system admin, the run is recorded as left out and not as failed, last week's picks stay until they age out, and rows, sync and everything unpaid go on. It counts from the first of the month, and a time that passed is not made up for.
- **It is no guarantee.** The API sets no limit on what a search returns (`src/sources/anthropic.ts`), so one run could pass its estimate. The limit that holds in any case is the one set for the key at the provider.
- **Shared work** (vectors, categories) is the instance's, under the limits that exist. A household cannot be billed for it without storing which titles it brought in.
- **AI features are off** for a new household until its admin switches them on. They run by the API: the scripts for Claude Code on the server serve the first household alone.
- The first household gets no limit it did not have.

## 8. Learning across households

**What never crosses.** No answer, watch or weight of one household reaches another's rows, model, dossier or brief. `params.ts` ships as code to everybody. What two households share is the pool of titles (section 2).

**What goes to the system admin: how well a strategy did.** The maintainer's question is of the kind "does TabPFN work well for their answers?". Each household's tests run on its own answers, inside its own policy, as they do today. What comes out of one is a result, and a result is numbers.

| A result holds | It never holds |
|---|---|
| The strategy and its version: a learner (9.2), a version of the engine (9.7), or the backtest | A title, a genre, a person, a category |
| The household, and the day | A viewer's name, slug or id, or the time of day |
| For each person, as _person 1_ and _person 2_, in an order drawn afresh for each result: each measure of the strategy and of the engine, and the interval | One answer, or a list of any |
| How many answers and watches it rests on, rounded down to tens | What an answer was about, or which side a title was on |
| Which points of the protocol it passed, where nobody had too few answers | An error's text |

- **Where they come from.** A learner's test and its confirmation (`learner_test_figures`, `learner_test_points`), and the comparison of versions. The backtest is run by hand on the server, for one household, and hands in its figures with `--share`. A result is written as the test ends, by the job, in the household's connection; the tables of the results are the instance's, with the same policy as a household's: it can add and delete its own and reach no other's. The system admin reads all of them.
- **The least number of answers.** A person's figures are left out below **100 answers** (`strategy_min_answers`), for every strategy. A comparison of versions counts its two sides together, and keeps its own rule of 20 on each (SPEC §9.7, `version_min_answers`). Fewer say little: in D17, 100 answers moved one viewer's order by 0.08 and the other's not measurably. They also say too much, since with few answers a share can be read back into them. The result then says "too few answers" and the number of such people. One result for each strategy, household and week, so that two taken a day apart do not tell what one answer changed.
- **Who starts a test.** The household's admin, as today. The system admin may also ask for one of every household that shares; it waits in the queue, and is never a confirmation, which spends sealed answers and is the household's own to start.
- **What it is for.** The system admin decides for every household alike which learners are offered as experiments. Results are shown beside each other and not added up: two households are a handful of people, and the page says so. Serving a learner to anybody is still a ticket of its own (D77).
- **Saying no.** The page before connecting asks, with the answer yes set. Any member can say no later in _Settings_; only the admin says yes again. After a no nothing more is written, and what was written is deleted. Leaving deletes it too. Without a system admin nothing is written at all.

**It is small but not nothing.** With two households the system admin knows whose numbers they are, and "the order fits person 2 worse than chance" says something about somebody they know. That is why it is told first and can be refused.

**Learning from other people's answers themselves** is still left out. Methods that do it look for the few dozen people most like one viewer among all who rated the same titles. [MovieLens 100K](https://files.grouplens.org/datasets/movielens/ml-100k-README.txt), a small and much used set, holds 100,000 ratings of 943 people, each with at least 20. **Worth a test at about 300 people with 100 answers each**, some 150 households. That number is a judgement: a tenth of 300 is the 30 neighbours such a method needs. It would take a yes from each person, a no that also takes their answers out of whatever was learned, and a rule that only weights over many people leave a household.

## 9. What stops a public service

Read on 31 December 2026. This is a reading of the terms by the build, and no legal advice; where the wording does not settle a question, it says so.

### IMDb

- "Subsets of IMDb data are available for access to customers for personal and non-commercial use." ([IMDb Non-Commercial Datasets](https://developer.imdb.com/non-commercial-datasets/))
- "The data can only be used for personal and non-commercial use and must not be altered/republished/resold/repurposed to create any kind of online/offline database of movie information (except for individual personal use)." ([Can I use IMDb data in my software?](https://help.imdb.com/article/imdb/general-information/can-i-use-imdb-data-in-my-software/G5JTRESSHJBBHTGX))
- "IMDb reserves the right to withdraw permission to use the data at any time at our discretion." (the same page)

**Unclear:** whether "individual personal use" covers a household, and whether showing a rating to a second one is republishing. A public service does not fit these words. It would need a licence from IMDb, or another source of ratings: the engine's only signal of quality is IMDb's (SPEC §4.3), and §6 would have to be tuned again.

### TMDB

- "The license in Paragraph 1.A above does not permit any commercial use", and commercial use includes "Charging users a fee for Your Application". ([API Terms of Use](https://www.themoviedb.org/api-terms-of-use), last updated 20 October 2023, paragraph 2)
- "Our API is free to use for non-commercial purposes as long as you attribute TMDB as the source". "Your project is considered commercial if the primary purpose is to create revenue for the benefit of the owner." ([FAQ](https://developer.themoviedb.org/docs/faq))
- TMDB reserves "the right to make derivatives of the TMDB APIs or TMDB Content, or to use the TMDB APIs or TMDB Content in connection with, or for training, a machine learning or artificial intelligence based Application." (paragraph 1.A)
- You must not "Use the TMDB APIs or TMDB Content in connection with, including for training, a machine learning (ML) or artificial intelligence (AI) based Application." (terms, paragraph 1.C)
- You must not "Cache, for longer than 6 months, any information obtained through or from TMDB". (the same)
- The licence is "non-transferable, non-sublicensable". (paragraph 1.A)

**Two of these concern an instance with one household today.** stralgo makes vectors of TMDB's texts, sends them to a Claude model for the categories, and names titles to an AI curator. The terms do not say what makes an application "AI based", so the plain words may well cover it. And a title released more than a year ago is not refreshed after it was read (SPEC §4.1), so its details are kept past six months. Neither comes from a second household and T142 changes no code; both are for the maintainer to settle, by asking TMDB, and by a ticket that refreshes old titles.

A free instance for a few households takes no revenue. A paid one needs a written agreement, or another source of metadata.

### Stremio

- The API that reads a library is documented nowhere for outside use, and the terms do not name it. ([General Terms and Conditions](https://www.stremio.com/tos), last updated 19 December 2026)
- "You agree neither to disclose your username and password to any third parties" (3.4). stralgo asks for neither: it holds a key that the person approves by a code. **Unclear:** whether handing over such a key is allowed; the terms do not speak of keys.
- Users undertake not to use Stremio for "monitoring, copying or extracting any information from Stremio, including its contents, graphic user interface or Database whether done mechanically or by automated means which is considered intellectual property of the Provider" (5.4.1). The library is the user's own "User Content" (1.5). **Unclear:** whether reading it by machine falls under 5.4.1.
- Access to information about titles is "for personal, non-commercial use only", with "no right to copy, store, reproduce, modify, adapt" it (7.5). **Unclear:** whether that means a copy of one's own library, and whether a copy that somebody else keeps for them is still personal use.

A public service would hold working keys to many people's accounts, on an API that can close without notice. It would need Stremio's agreement.

### Data protection

- The GDPR does not apply to processing "by a natural person in the course of a purely personal or household activity". ([Article 2(2)(c)](https://gdpr-info.eu/art-2-gdpr/))
- The United Kingdom's regulator puts it so: "personal data processed in the course of a purely personal or household activity, with no connection to a professional or commercial activity, is outside the UK GDPR's scope." ([ICO](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/exemptions/a-guide-to-the-data-protection-exemptions/))

**Unclear:** whether keeping another household's history for them, unpaid and among friends, is still "purely personal". For a service open to strangers nobody should count on it. It would then need, among other things, a stated reason to hold the data, a privacy notice, contracts with the services that receive it, a way to answer requests and to report a breach. The plain page before connecting, the export and the removal of T145 are right whatever the answer is.

### What would have to change

| Needed for a public service | Today |
|---|---|
| Ratings under a licence that allows it | IMDb's datasets for personal use |
| Metadata under an agreement, with AI use allowed in writing | TMDB's free key |
| Stremio's agreement, or a way to read a history that it offers | An undocumented API |
| Trakt: an application open to all | Trakt's _Development_ application is for its owner and up to 16 people |
| A sign-up, email, abuse limits, support, a privacy notice | Out of scope |
| A household for each transaction, and more than one worker for the jobs | Up to six households, one job at a time |

**Is a free instance for a few households near a limit?** In load, no: IMDb's files are downloaded once whatever the number, and TMDB sees one paced client. In terms, it stands where the words "personal" and "individual" stop being clear, and each household moves it further. The maintainer has settled the rest: it is for friends, and no money is taken. Two households during the trial. A third comes after it, and there is room for about six.

## 10. One household stays the first case

- The migration makes the first household and gives it everything. No name is asked for, and nothing in `config.json` or `.env` changes. The addon keeps its address.
- With one household, no page, text or link speaks of households, to a member or an admin.
- It needs no system admin. `job system-admin` on the server makes one, and that is the first step for whoever wants a second household. Every invitation, the first included, is made on that account's pages with no command, so no page of a household ever speaks of another.
- `deploy/README.md` describes it in a section that somebody with one household can leave out.
