# Several households on one instance

Research of 31 December 2026, behind tickets T142 to T145 and decision D83. It asks what a second household on the same instance shares with the first, how the two are kept apart, who sees what, and what it costs. Where this document and `docs/SPEC.md` disagree, the spec is right.

The schema audited is that of `main` at commit `4f21b0be` (migration 0075). Figures marked _measured_ come from a copy of a real library on a laptop; the others are estimates and say so. Nobody has measured the production server for this.

## 1. The seven answers

1. **What is shared.** Facts about titles, their vectors and what a model said of their categories are kept once. Everything a person did, answered or chose belongs to a household. The language, the region, the release regions and the categories' provider and limits shape the one catalogue, so the operator sets them for everybody.
2. **How it is kept apart.** Three layers: a `household_id` on every household table, composite foreign keys, and row-level security in PostgreSQL. A query that forgets the household gets that household's rows alone, or an error.
3. **Who is who.** Each household has one admin. The admin of the first household is also the operator, who sees of the others a name, whether the jobs work, and dollars.
4. **Money.** The operator pays and sets a monthly limit for each invited household, $25 unless changed. At the limit no paid call starts until the next month, and everything unpaid goes on.
5. **Learning across households.** None. It is worth asking again at some 300 people with 100 answers each.
6. **A public service.** Not without other sources for ratings and metadata, an agreement with Stremio, and advice on data protection. One of TMDB's terms, on machine learning and AI, is already a question for an instance with a single household.
7. **Self-hosted first.** An instance with one household upgrades with no action and shows no word about households. The first invitation is made by a command on the server.

The rest of this document gives the reasons.

## 2. The audit: tables

Five owners. An _account's_ row is a household's through the account, as a _viewer's_ is through the viewer. The class also decides how a table is guarded (section 4).

<!-- audit:tables -->

| Owner | Tables |
|---|---|
| **Shared**: public facts, kept once | `titles`, `title_related`, `genres`, `title_genres`, `keywords`, `title_keywords`, `people`, `title_people`, `title_countries`, `networks`, `title_networks`, `collections`, `companies`, `title_companies`, `title_sources`, `title_imdb_genres`, `title_years`, `title_wiki_reads`, `wikidata_genres`, `title_wikidata_genres`, `wikipedia_categories`, `title_wikipedia_categories`, `imdb_ratings`, `series_episodes`, `search_vocabulary`, `embedding_models`, `title_embeddings`, `category_versions`, `category_definitions`, `category_runs`, `category_calls`, `category_call_titles`, `category_run_changes`, `title_judgements`, `title_categories`, `title_probabilities` |
| **A household's**: the library and what is written back | `library_snapshots`, `library_items` (view), `title_audiences`, `stremio_connection`, `stremio_marks`, `stremio_marking`, `stremio_replacement`, `stremio_decisions`, `stremio_rewrites`, `stremio_likes`, `stremio_announcement`, `player_event_counts` |
| **A household's**: rows and what was shown | `recommendation_runs`, `recommendation_items`, `recommendation_off_taste_picks`, `favourite_row_items`, `picked_titles`, `home_rows`, `installed_rows`, `impressions`, `dismissals`, `version_runs` |
| **A household's**: the curator, dossiers and learners | `curator_runs`, `curator_picks`, `curator_pick_sources`, `curator_traces`, `curator_trace_calls`, `curator_trace_searches`, `curator_trace_results`, `taste_dossiers`, `dossier_refreshes`, `learner_choices`, `learner_tests`, `learner_test_parts`, `learner_test_figures`, `learner_test_points` |
| **A household's**: people, settings, corrections, TVs | `viewers`, `users`, `invites`, `household_settings`, `release_regions`, `job_times`, `ai_choices`, `category_corrections`, `tvs` |
| **A viewer's** | `title_audience_viewers`, `external_watches`, `title_opinions`, `opinion_dismissals`, `person_tastes`, `favourite_people` (view), `concept_tastes`, `company_tastes`, `network_tastes`, `verdicts`, `version_titles`, `version_verdicts`, `learner_read_answers`, `outside_sources`, `outside_items`, `outside_plays`, `outside_ratings`, `outside_marks`, `outside_replaced_opinions`, `trakt_connections`, `lookups`, `lookup_results`, `lookup_result_titles`, `additions` |
| **An account's** | `sessions`, `credentials`, `setup_put_away`, `description_searches`, `title_notices`, `picks_notices`, `taste_notices`, `stremio_notices`, `push_subscriptions`, `title_pushes`, `picks_pushes`, `taste_pushes` |
| **The instance's** | `job_runs`, `job_run_counts`, `job_requests`, `ai_host_reports`, `learner_service`, `verifications` |

<!-- /audit:tables -->

`job_runs` and `job_requests` name the household a job ran for, or none for shared work. Settings that hold for the instance are those of the first household (section 5), so no second settings table is needed.

**Tables being added while this was written.** T137 to T141 each bring a migration, and T143 must look again at the schema it finds.

| Ticket | What it may add | Where it falls |
|---|---|---|
| T137 | Facts and roles of a person | Shared |
| T138 | New categories; any answer about one | The category is shared, the answer a viewer's |
| T139 and T146, after them | What a viewer turned down, or was asked again | A viewer's |
| T140 | The verdict `seen`, a value in `verdicts` | A viewer's, already covered |
| T141 | Trakt's client id in `household_settings` | A household's, already covered. `TRAKT_CLIENT_ID` in the environment is the first household's alone |

A test over the schema (section 4) fails on any table that has no owner, so an addition that this list missed stops the build.

### What is not plain

1. **`title_sources`** says that somebody's library, curator or lookup brought a title in. Outside the jobs only the score of the curator's runs reads it, to tell whether the catalogue already held a title. It stays shared, with no household in it: with two households, naming one would tell exactly what the other watches. `title_related` and `titles.expanded_at` hint at the same and are read by jobs alone. **What stays:** the search finds every title of the catalogue. An obscure one that no list of TMDB's would bring in is there because somebody on the instance has it or looked it up, and a person who knows that can guess who. No page says so. Hiding it would mean asking where each result came from.
2. **`series_episodes` leaks today.** The catalogue holds episodes for library series only, and a title's card counts its seasons from them (`src/db/title-facts.ts`). A second household would see _4 seasons_ on exactly the series that the first has in its library. The card must count them only for the caller's own library.
3. **A title's language and home release date are stored once.** `titles.name` and `overview` are in the configured language, the vectors are made from them, and `home_release_date` is the earliest date in the configured regions. Two households with different regions would each overwrite the other's. So language, region and release regions are the instance's. A household in another country would first need a table of release dates by region; one in another language, names and vectors by language as well.
4. **A shared pool moves everybody's rows a little.** Taste is a percentile among the titles a viewer's rows may hold (SPEC §6.2). When one household's library brings in titles, the other's pool grows. A title may therefore enter the other's rows on its own merits, with nothing that says where it came from. "Nothing of one household reaches the other" means no answer, watch or weight; it cannot mean that the rows are the same as with no neighbour.
5. **`category_corrections`** are a household's word about a public fact, and say something about what it knows. They stay with it, and the shared judgement stays as the model gave it. `category_run_changes`, which is shared, must be worked out without them.
6. **TVs.** A call to a TV goes from the server into the network the server stands in. An invited household lives elsewhere, and its admin could use _Pair_ to knock on addresses in the operator's home. So TVs are the first household's alone, refused by a check in the database as well as by the route.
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
| **None** | `engine/*`, `sources/*`, `api/schema/*`, `db/schema/*`, `day.ts`, `error-message.ts`, `settings-fields.ts`, `test-library.ts`, `auth/limits.ts`, `auth/test-session.ts`, `addon/schemas.ts`, `api/index.ts`, `api/pages.ts`, `api/password.ts`, `api/search-groups.ts`, `api/service-worker.ts`, `api/shell.ts`, `api/undo.ts`, `api/verdict-order.ts`, `db/encryption.ts`, `db/spelling.ts`, `db/time-zone.ts`, `db/test-databases.ts`, `db/test-db.ts`, `db/test-global.ts`, `db/test-learners.ts`, `db/test-setup.ts`, `jobs/diff-library-item.ts`, `jobs/dossier-check.ts`, `jobs/dossier-text.ts`, `jobs/library-row.ts`, `jobs/match-name.ts`, `jobs/netflix-check.ts`, `jobs/test-split.ts`, `backtest/baselines.ts`, `backtest/categories.ts`, `backtest/compare.ts`, `backtest/full-report.ts`, `backtest/learner-cache.ts`, `backtest/metrics.ts`, `backtest/opinion-order.ts`, `backtest/recent.ts`, `backtest/row-order.ts`, `backtest/scales.ts`, `backtest/search.ts`, `backtest/split.ts`, `backtest/splits.ts`, `backtest/test-history.ts`, `backtest/trial.ts`, `backtest/verdict-order.ts`, `backtest/versions.ts` |
| **Shared** | `db/categories.ts`, `db/description-facts.ts`, `db/embeddings.ts`, `db/pool-means.ts`, `db/title-facts.ts`, `db/title-search.ts`, `db/title-years.ts`, `db/tv-titles.ts`, `db/wiki.ts`, `jobs/backfill.ts`, `jobs/categories.ts`, `jobs/embed.ts`, `jobs/enrich.ts`, `jobs/episode-rows.ts`, `jobs/expand.ts`, `jobs/imdb-genres.ts`, `jobs/ratings.ts`, `jobs/split-series.ts`, `jobs/wiki-genres.ts` |
| **A household's** | `addon/catalog.ts`, `addon/impressions.ts`, `addon/manifest.ts`, `addon/player-events.ts`, `addon/rows.ts`, `api/ai.ts`, `api/category.ts`, `api/conversions.ts`, `api/curator-traces.ts`, `api/experiments.ts`, `api/home-rows.ts`, `api/in-common.ts`, `api/label-entries.ts`, `api/label.ts`, `api/people.ts`, `api/picked.ts`, `api/rows.ts`, `api/serving-rows.ts`, `api/settings.ts`, `api/start.ts`, `api/stats.ts`, `api/stremio-sending.ts`, `api/stremio.ts`, `api/tv.ts`, `api/why-not.ts`, `backtest/cli.ts`, `backtest/full-rows.ts`, `backtest/full.ts`, `backtest/learner-test.ts`, `backtest/load.ts`, `backtest/run.ts`, `db/ai-settings.ts`, `db/audiences.ts`, `db/curator-traces.ts`, `db/curator.ts`, `db/dismissals.ts`, `db/dossier-refresh.ts`, `db/dossiers.ts`, `db/home-rows.ts`, `db/labels.ts`, `db/latest-run.ts`, `db/learners.ts`, `db/library-changes.ts`, `db/library-counts.ts`, `db/picks.ts`, `db/player-events.ts`, `db/profile-inputs.ts`, `db/rows-inputs.ts`, `db/settings.ts`, `db/setup.ts`, `db/stremio-connection.ts`, `db/stremio-likes.ts`, `db/stremio-marks.ts`, `db/stremio-replacement.ts`, `db/tvs.ts`, `db/versions.ts`, `db/viewers.ts`, `db/watches.ts`, `jobs/compare-library.ts`, `jobs/curator-brief.ts`, `jobs/curator-check.ts`, `jobs/curator-compare.ts`, `jobs/curator-ingest.ts`, `jobs/curator-score.ts`, `jobs/curator-share.ts`, `jobs/curator.ts`, `jobs/dossier-draft.ts`, `jobs/dossier-input.ts`, `jobs/dossier-refresh.ts`, `jobs/dossier-state.ts`, `jobs/experiments.ts`, `jobs/labels.ts`, `jobs/learned-people.ts`, `jobs/learner-replies.ts`, `jobs/learner-test.ts`, `jobs/mark-watched.ts`, `jobs/own-marks.ts`, `jobs/picks.ts`, `jobs/rebuild.ts`, `jobs/replace.ts`, `jobs/send-likes.ts`, `jobs/sync-finished.ts`, `jobs/sync.ts`, `jobs/versions.ts` |
| **A viewer's** | `api/dismiss-entries.ts`, `api/dismiss.ts`, `api/dossier.ts`, `api/look-again.ts`, `api/lookup.ts`, `api/outside.ts`, `api/rate-questions.ts`, `api/rate.ts`, `api/taste-changes.ts`, `api/tastes-questions.ts`, `api/tastes.ts`, `api/their-own.ts`, `api/title-search.ts`, `api/title.ts`, `api/trakt.ts`, `api/verdicts.ts`, `api/who-questions.ts`, `api/who-undo.ts`, `api/who.ts`, `db/given.ts`, `db/lookups.ts`, `db/opinions.ts`, `db/outside.ts`, `db/people.ts`, `db/replaced-opinions.ts`, `db/tastes.ts`, `db/trakt.ts`, `db/verdicts.ts`, `db/who.ts`, `jobs/lookup.ts`, `jobs/opinions.ts`, `jobs/outside.ts`, `jobs/verdicts.ts` |
| **An account's** | `api/accounts.ts`, `api/notification-items.ts`, `api/notifications.ts`, `api/session.ts`, `auth/access.ts`, `auth/auth.ts`, `db/accounts.ts`, `db/description-searches.ts`, `db/notifications.ts`, `db/push.ts`, `jobs/admin-password.ts`, `jobs/push.ts` |
| **The instance's** | `index.ts`, `env.ts`, `config.ts`, `schedule.ts`, `addon/app.ts`, `addon/health.ts`, `addon/request-log.ts`, `addon/token.ts`, `api/status-jobs.ts`, `api/status.ts`, `db/index.ts`, `db/job-requests.ts`, `db/job-run.ts`, `db/migrate.ts`, `jobs/backup.ts`, `jobs/host-work.ts`, `jobs/learner-machine.ts`, `jobs/registry.ts` |

<!-- /audit:modules -->

Outside `src/`: `web/` shows what the session's household is given and needs no change of its own but for the store of waiting answers (point 12 above). `curator/host/` works for the first household alone. `learner/` reads the shared vectors, and is told a viewer's answers in the request.

Modules that do both kinds of work, and so need care:

- `jobs/expand.ts`, `jobs/enrich.ts` and `jobs/backfill.ts` write shared facts from what a household watched. They read each library through that household and write the catalogue through none.
- `db/categories.ts` and `db/title-search.ts` lay a household's corrections over the shared judgement.
- `jobs/lookup.ts` stores a title for everybody and the answer for one viewer.
- `api/ai.ts`, `api/settings.ts` and `api/status.ts` show the household's part to its admin and the instance's part to the operator.

**What a process holds in memory:**

| Where | Held by | With several households |
|---|---|---|
| `api/rate-questions.ts`, `cached` | the ids of the pool, which leaves out the library | One entry for each household, or two libraries throw each other's out at every question |
| `db/title-search.ts`, `kept` | the category, and a stamp that covers the corrections | By household as well, since the members hold its corrections |
| `api/look-again.ts`, `cached` | the viewer | Stays: a viewer's id is unique |
| `db/description-searches.ts`, `onTheWay`; `api/undo.ts` | the account; the viewer and title | Check that each key holds the id and never the slug |
| `api/stremio.ts` and `api/tv.ts`, the attempt | one for the process | Stremio: one for each session. TVs: stays |
| `api/trakt.ts`, `attempts` | a key of its own | Check that it holds the viewer's id |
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

**The answer is row-level security, with composite keys and two tests for what it misses.** It was tried on the copy of a real library, with the code of `main` unchanged: a column, a default and one policy on 75 tables, and the connection opened with a role and a household (`PGOPTIONS`).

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
3. **The policy**, one and the same on each table: `household_id = current_setting('stralgo.household')::int`. With no household set it raises, so a mistake shows as a failure and never as somebody's data. The two views get `security_invoker`. `job_runs` and `job_requests` have a policy too, for the household's own rows and those of none, and `job_run_counts` follows `job_runs`: a request can name a title that was just watched, and a count can be the size of a library.
4. **The role.** The compose file's database user is a superuser, which row security never holds for. The app's connections take on `stralgo_app`, which has no login, as they open (`-c role=stralgo_app -c stralgo.household=2`), so no new password or variable is needed. `migrate` makes the role and gives it its rights at every start, since a dump holds no grants: to select, insert, update and delete, and never `TRUNCATE`, which goes past row security (tried: household 2 emptied `impressions` for both). `serve` and `schedule` refuse to start where `row_security_active` says that the guard is off.
5. **In code the household is the connection.** `householdDb(id)` has no default and is handed down from the token, the session or the job. `getDb()` reaches shared facts alone. `instanceDb()` goes past the policy, and a lint rule names the few files that may import it: signing in, finding a token, the scheduler's queue, `migrate`, `backup`, costs and removal.
6. **A test over the schema** reads the catalogue of PostgreSQL. Every table is on the short list of shared and instance tables, or has the column, the policy and only composite keys to its kind. A new table that is neither fails.
7. **Triggers that look rows up by title** (on `title_audiences` and `title_audience_viewers`) take the household into their condition. The policy does it for the app. On a connection that goes past the policies they read the other household's row. Tried: an audience of household 2 that named nobody was accepted, because household 1 had named somebody.
8. **A test with two made-up households** runs every route and job for one, and looks for anything of the other.

**What it costs.** `rebuild` took 41 and 57 s with the policies in force, and 36 and 48 s just before each on a connection that goes past them. The laptop was busy and grew busier, and the guarded run always came second, so the difference may be all of that or none of it. T143 measures it in a container. Each household has a pool of its own in each process, of 5 connections and one for the writes of requests. With PostgreSQL's 100 connections that is room for six households; more would need the household set for each transaction instead.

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

| | Member | Admin of a household | Operator |
|---|---|---|---|
| Their own answers, rows, dossier | ✔ | ✔ | ✔ |
| The rest of their household: rows, labels, settings, accounts, Stremio | | ✔ | their own household |
| Another household's name, its limit and dollars spent | | | ✔ |
| Another household's jobs: name, outcome, times | | | ✔ |
| Another household's titles, answers, dossiers, viewers' names, job counts and error texts | | | |
| Language, regions, categories, keys' state, backups, shared jobs | | | ✔ |

**The operator is the admin of the first household.** No role, column or page of its own: the first household is the one the migration makes, it cannot be removed, and `config.json` and the environment are its own. This keeps an instance with one household exactly as it is, and leaves the settings that hold for everybody where they are now.

What the operator is shown leaves out the counts of a job (rows read is the size of a library) and never holds an error's text, which stays in the log.

**What the app cannot promise.** The operator's _Download_ of a backup holds every household, and whoever has the server can read the database, dossiers and searches included. The keys to Stremio are encrypted, but the server has the secret that opens them. The invited household is told so before it connects anything. Draft of that page:

> **Before you start.** This app runs on somebody's own server, and the person who invited you runs it.
>
> - **What is kept there:** what you watched on Stremio, what you answer here, what an AI writes about your taste, and a key to your Stremio account.
> - **What the key can do:** probably most of what your Stremio app can; Stremio does not say. This app reads your library with it, and marks films as watched there if you leave that on. It never sees your Stremio password.
> - **Who can read it:** the pages show it to your household only. The person who runs the server can still read all of it if they look in its files. Join only if you are fine with that.
> - **What leaves the server:** titles are looked up at TMDB, Wikidata and Wikipedia. Their descriptions go to Google and, to sort them into categories, to an AI service. None of that says who watched them. A search by description goes to Google in your words. If you switch on the AI features, your taste, your answers and what you watched go to Anthropic, through the account of the server's owner. They are off now.
> - **How to leave:** _Settings_, _Leave_ deletes everything of yours at once. Copies in the weekly backups are gone after 8 weeks.

T145 checks each line against what is built.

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
| Categories | Within the instance's $10 a month | Up to $5.20 for 1,000 titles at once, for those that can reach a row, once | Measured price (D53), estimated number |

So a second household with every AI feature on costs about $6 to $10 a month. With them off it costs cents for vectors. Where the operator has the categories on, sorting its titles adds up to about $5 once and about a dollar a month, within the $10 a month of the categories.

## 7. Money

Every call is paid with the instance's keys. A **monthly limit in dollars for each invited household** covers what is done for it alone: the curator and the dossiers. The operator sets it, and may set 0, which leaves those features out.

- **The default is $25.** The next run counts at the most it can cost, $12.21 for a curator run, before it may start, and at its real cost once that is known. Four Sundays at $1.65, the dossiers and one more run held at its most come to about $22, which is what the fifth Sunday of a month needs. Under a lower limit the last picks of a month may be left out.
- **At the limit** no paid call starts. The page says so to the household's admin and to the operator, the run is recorded as left out and not as failed, last week's picks stay until they age out, and rows, sync and everything unpaid go on. It counts from the first of the month, and a time that passed is not made up for.
- **It is no guarantee.** The API sets no limit on what a search returns (`src/sources/anthropic.ts`), so one run could pass its estimate. The limit that holds in any case is the one set for the key at the provider.
- **Shared work** (vectors, categories) is the instance's, under the limits that exist. A household cannot be billed for it without storing which titles it brought in.
- **AI features are off** for a new household until its admin switches them on. They run by the API: the scripts for Claude Code on the server serve the first household alone.
- The first household gets no limit it did not have.

## 8. Learning across households

**None.** No answer, watch or weight of one household reaches another's rows, model, dossier or brief. `params.ts` is tuned on the maintainer's own answers, as before, and ships as code to everybody. What two households share is the pool of titles (section 2, point 4).

There is little to learn from two in any case. Methods that learn from other people's answers look for the few dozen people most like one viewer among all who rated the same titles. [MovieLens 100K](https://files.grouplens.org/datasets/movielens/ml-100k-README.txt), a small and much used set, holds 100,000 ratings of 943 people, each with at least 20. **Worth a test at about 300 people with 100 answers each**, some 150 households. That number is a judgement: a tenth of 300 is the 30 neighbours such a method needs. It would then have to pass the backtest (SPEC §9.2) like any other change.

What it would take first: a yes from each person and not from a household's admin; a no that also takes their answers out of whatever was learned; and a rule that only weights over many people leave a household, never a title with a name beside it.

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

**Is a free instance for a few households near a limit?** In load, no: IMDb's files are downloaded once whatever the number, and TMDB sees one paced client. In terms, it stands where the words "personal" and "individual" stop being clear, and each household moves it further. Keep it to people the operator knows, take no money, and stop at two until the trial has said something.

## 10. One household stays the first case

- The migration makes the first household and gives it everything. No name is asked for, and nothing in `config.json` or `.env` changes. The addon keeps its address.
- With one household, no page, text or link speaks of households, to a member or an admin.
- `job household invite` on the server prints the first invitation link. From then on, and until the instance is back to one household with no invitation open, the operator has the page _Households_ under _More_.
- `deploy/README.md` describes it in a section that somebody with one household can leave out.

The alternative was one link for the operator under _More_ from the start. It would save one command once, and put a word about households before everyone who will never need it.
