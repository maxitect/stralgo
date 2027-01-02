# Tickets

The execution protocol is in [`INSTRUCTIONS.md`](./INSTRUCTIONS.md) and the ticket format is in [`_TEMPLATE.md`](./_TEMPLATE.md). The build runs through the `/orchestrate` skill (`/orchestrate docs/tickets solo`), configured by [`orchestrate.env`](./orchestrate.env).

This index is a map, and holds no status: the skill works status out from branches and pull requests. A ticket can start once everything in its **Depends on** column has merged. **Mig** marks tickets that create migrations, which are merged one at a time (`INSTRUCTIONS.md` §1.5). **Human** marks tickets that need the user to act.

## M0: Foundations and risk spikes

| ID | Title | Depends on | Mig | Human |
|---|---|---|---|---|
| [T001](./T001-tooling-and-local-env.md) | Tooling, scripts, env validation, local Postgres and Dockerfile | — | | |
| [T002](./T002-ci-pipeline.md) | GitHub Actions CI pipeline | T001 | | |
| [T003](./T003-spike-stremio-library.md) | Spike S1: Stremio library from a server | T001 | | ✔ |
| [T004](./T004-spike-row-on-devices.md) | Spike S2: a row on every device from the production host | T001 | | ✔ |
| [T005](./T005-spike-tmdb-imdb.md) | Spike S3: TMDB and IMDb ingestion | T003 | | ✔ |
| [T006](./T006-spike-embedding-model.md) | Spike S4: embedding model choice | T005 | | ✔ |
| [T007](./T007-spike-curator-trial.md) | Spike S5: curator trial run | T003 | | ✔ |

## M1: Walking skeleton

| ID | Title | Depends on | Mig | Human |
|---|---|---|---|---|
| [T008](./T008-core-schema.md) | Core schema: viewers, titles, sources, library, snapshots, job runs | T003, T005 | ✔ | |
| [T009](./T009-sync-job.md) | `sync` job: Stremio library and append-only snapshots | T008 | | |
| [T010](./T010-enrich-job.md) | `enrich` job: TMDB details, genres, keywords and people | T009 | ✔ | |
| [T011](./T011-naive-ranking-and-runs.md) | Recommendation runs and the naive ranking | T010 | ✔ | |
| [T012](./T012-addon-routes.md) | Addon routes: token guard, manifest, catalog, health | T011, T004 | | |
| [T013](./T013-deployment.md) | Deployment: compose project, scheduler, update script, production host | T012 | | ✔ |
| [T014](./T014-install-and-place-row.md) | Install the addon on the account and place the row | T013 | | ✔ |

## M2: Knowledge base and viewers

| ID | Title | Depends on | Mig | Human |
|---|---|---|---|---|
| [T015](./T015-imdb-ratings.md) | `ratings` job: IMDb dataset and weighted rating | T010 | ✔ | |
| [T016](./T016-catalogue-expansion.md) | `expand` job: catalogue growth from TMDB and people | T010 | | |
| [T017](./T017-embedding-pipeline.md) | `embed` job: documents, provider client, vectors, HNSW index | T006, T015, T016 | ✔ | |
| [T018](./T018-series-episodes.md) | Episode data for library series | T010 | ✔ | |
| [T019](./T019-engagement-engine.md) | Engagement engine and recency weight | T008, T018 | | |
| [T020](./T020-audience-schema-and-admin-shell.md) | Audience schema and the admin shell | T012 | ✔ | |
| [T021](./T021-labelling-pass.md) | Labelling pass: guesses, Label page, the user labels the library | T017, T019, T020, T044 | | ✔ |
| [T022](./T022-viewer-profiles.md) | Viewer profiles: exemplars, anti-exemplars, taste clusters | T018, T021 | | |
| [T023](./T023-attribution-engine-and-queue.md) | Attribution engine, `attribute` job and the one-tap queue | T022 | | |
| [T043](./T043-rows-per-type.md) | Separate film and series rows | T011, T012, T014 | | |
| [T044](./T044-strict-3nf.md) | 3NF schema, with redundancy guarded by the database | T018, T020, T043 | ✔ | |

## M3: Engine

| ID | Title | Depends on | Mig | Human |
|---|---|---|---|---|
| [T024](./T024-backtest-and-baselines.md) | Backtest harness and the three baselines | T015, T022 | | |
| [T046](./T046-viewer-opinions.md) | Opinions: each viewer rates titles on a page of their own | T021, T022 | ✔ | ✔ |
| [T047](./T047-opinions-in-the-engine.md) | Opinions in the engine: profiles, eligibility and the backtest | T024, T026, T046 | | |
| [T048](./T048-interest-gives-way-to-play.md) | Interest answers give way to a later play | T047 | | |
| [T025](./T025-taste-match.md) | Taste match | T024, T047 | | |
| [T026](./T026-eligibility-and-components.md) | Eligibility, quality, freshness and intent | T024 | ✔ | |
| [T027](./T027-scores-and-row-assembly.md) | Viewer score, shared score and row assembly | T025, T026 | | |
| [T028](./T028-diversity.md) | Diversity: MMR and the hard caps | T027 | | |
| [T029](./T029-impressions-decay-exploration.md) | Impressions, decay, cooldown and exploration | T027 | ✔ | |
| [T030](./T030-because-you-watched.md) | Because You Watched X | T027 | | |
| [T049](./T049-because-alternates-types.md) | Because You Watched alternates between films and series | T030 | | |
| [T045](./T045-people-affinity.md) | People: learned and named favourites in the score | T016, T020, T027 | ✔ | |
| [T031](./T031-rebuild-on-engine-and-tuning.md) | `rebuild` on the real engine, reasons, and tuning to the exit criterion | T023, T028, T029, T030, T045 | | ✔ |
| [T054](./T054-slower-decay.md) | A title shown once no longer leaves the front of its row | T029, T031 | | |

## M4: AI curator

| ID | Title | Depends on | Mig | Human |
|---|---|---|---|---|
| [T032](./T032-taste-dossiers.md) | Taste dossiers: schema, first drafts, Dossier page | T022 | ✔ | ✔ |
| [T033](./T033-curator-brief.md) | Curator brief generator | T032 | | |
| [T034](./T034-curator-validation-and-ingest.md) | Curator output schema, validation and ingest | T033, T017 | ✔ | |
| [T035](./T035-curator-runner.md) | Curator reference runner: prompt, runtime, schedule | T007, T034 | | ✔ |
| [T036](./T036-this-weeks-picks-row.md) | This Week's Picks row and curator picks in scoring | T031, T034 | | ✔ |
| [T052](./T052-picks-row-fills-first.md) | This Week's Picks is filled before the other rows | T036 | | |
| [T055](./T055-picks-start-unshown.md) | A curator pick starts its week as if never shown | T036, T052, T054 | | |

## M5: Feedback and polish

| ID | Title | Depends on | Mig | Human |
|---|---|---|---|---|
| [T037](./T037-dismiss-and-seen-elsewhere.md) | Dismiss and "seen elsewhere" | T031, T034 | ✔ | |
| [T038](./T038-conversions-and-stats.md) | Conversion tracking and the Stats page | T029 | | |
| [T039](./T039-job-monitoring.md) | Job monitoring: push-monitor pings per scheduled job | T013 | | ✔ |
| [T040](./T040-backups-and-runbook.md) | Backups, restore drill and the runbook | T013 | | ✔ |
| [T041](./T041-tuning-and-trakt-removal.md) | Tuning on four weeks of use, and removing Trakt | T036, T037, T038 | | ✔ |
| [T042](./T042-open-source-readiness.md) | Open-source readiness: README, licence, attributions, history scan | T040, T041 | | ✔ |
| [T050](./T050-config-checks.md) | A wrong time zone or language is reported at start-up | T032 | | |
| [T051](./T051-open-source-last-steps.md) | Open-source readiness, last steps | T041, T042 | | ✔ |
| [T053](./T053-update-reruns-itself.md) | `update.sh` runs its own new version, and the guides list what is built | T031, T052 | | |
| [T056](./T056-readme-screenshot-and-logo.md) | README: a screenshot of the rows and TMDB's logo | T042 | | |
| [T057](./T057-tastes-page.md) | Tastes page: people, genres and concepts, with a Never that removes titles | T037, T045, T046, T055 | ✔ | |
| [T058](./T058-tastes-in-the-score.md) | Tastes in the score: love, less and the odd surprise | T057, T060 | | |
| [T059](./T059-universes-and-studios.md) | Tastes: universes, studios and channels | T057, T058 | ✔ | |
| [T060](./T060-tune-on-ratings.md) | Tune the engine on real ratings | T055 | | ✔ |
| [T073](./T073-tighter-concepts.md) | Tighter categories: a title belongs to a concept only when it is about it | T058, T059 | ✔ | |
| [T074](./T074-category-pilot.md) | Which Claude model can sort titles into categories: a pilot | T073 | | |
| [T075](./T075-loved-people-weight.md) | Loved people fill half as much of a viewer's own rows | T070 | | |
| [T076](./T076-recent-watching-counts.md) | Recent watching counts beside hundreds of ratings | T070, T071 | | |
| [T077](./T077-judged-categories.md) | Every title judged once: categories that hold, now and for new titles | T074 | ✔ | ✔ |
| [T079](./T079-marked-as-watched.md) | A title marked as watched by hand counts as watched | | | |
| [T083](./T083-blind-verdicts.md) | Blind verdicts compare two versions of the engine | T065 | ✔ | |
| [T084](./T084-taste-scale.md) | Taste decides the order at the top of a row | T076 | | |
| [T093](./T093-new-titles-first.md) | This Week's Picks puts new titles first | T036, T094 | | |
| [T094](./T094-curator-harness.md) | The curator hears what was wrong with its picks, and leaves a trace | T036 | ✔ | |
| [T070](./T070-full-engine-test.md) | Test the whole engine on the household's labelled data | T058, T059, T060, T065 | | ✔ |
| [T071](./T071-retest-embeddings.md) | Retest the embeddings on real answers | T070 | | |
| [T126](./T126-a-model-that-learns.md) | A small model learns each viewer's taste, fitted again at every rebuild | T084 | | |
| [T127](./T127-a-pretrained-table-model.md) | A pretrained table model reads the same answers | T126 | | |
| [T128](./T128-which-learner-stands.md) | Which learner stands: the linear one, the pretrained one, or neither | T126, T127 | ✔ | |
| [T129](./T129-a-search-that-cannot-fool-itself.md) | Search the learner's settings overnight, on answers kept apart for it | T128 | ✔ | |

## M6: Interface and setup

| ID | Title | Depends on | Mig | Human |
|---|---|---|---|---|
| [T061](./T061-interface-design.md) | Interface design: clickable mock-ups to approve | T057 | | ✔ |
| [T062](./T062-interface-foundation.md) | Interface foundation: React app, home, Rate and Tastes | T061, T066 | | ✔ |
| [T063](./T063-interface-remaining-pages.md) | Interface: the remaining pages, and the old ones go | T062 | | |
| [T064](./T064-guided-setup.md) | Guided setup for a new household | T063 | ✔ | ✔ |
| [T065](./T065-row-verdicts.md) | Would you watch this? Verdicts on the rows | T062 | ✔ | |
| [T066](./T066-accounts.md) | Accounts: sign in to the pages, the token for the addon only | T057 | ✔ | ✔ |
| [T067](./T067-who-watched-this.md) | Who watched this? One tap on the home page | T062 | | |
| [T068](./T068-dossier-refresh.md) | The dossiers keep up with the answers | T057 | ✔ | ✔ |
| [T069](./T069-desktop-layout.md) | Desktop layout: every page designed for a large window | T059, T063, T064, T065, T067 | | |
| [T072](./T072-add-your-own.md) | Add your own: any person or title, without waiting to be asked | T059, T063, T064 | ✔ | ✔ |
| [T078](./T078-more-series-to-rate.md) | Rate asks about as many series as films | T072 | | |
| [T080](./T080-seen-answers-to-stremio.md) | Seen in stralgo, marked as watched in Stremio | T079, T096 | ✔ | |
| [T081](./T081-phone-cards.md) | On a phone, the title fills the card | T063 | | |
| [T082](./T082-more-rating-levels.md) | More ways to answer: loved it, it was fine, and favourites on Tastes | | ✔ | |
| [T085](./T085-installable-app.md) | stralgo installs on a phone like an app | T063 | | |
| [T086](./T086-notification-centre.md) | Notification centre: what waits for an answer, in one place | T067 | ✔ | |
| [T087](./T087-phone-notifications.md) | A phone notification after you watch something | T085, T086, T088 | ✔ | |
| [T088](./T088-player-events.md) | stralgo knows when you finish watching | | ✔ | |
| [T089](./T089-ai-settings.md) | AI features: on or off, and by whom, chosen in the app | T077 | ✔ | |
| [T090](./T090-jev-categories.md) | Jev as a provider for the categories | T089 | ✔ | |
| [T091](./T091-settings-in-the-app.md) | The household's settings, changed in the app | T089 | ✔ | |
| [T092](./T092-is-it-working.md) | Is it working? Jobs, the Stremio connection and backups, in the app | T063 | | |
| [T095](./T095-connect-stremio.md) | Connect Stremio in the app, with a code | T064, T066 | ✔ | |
| [T096](./T096-rate-marked-titles.md) | Marked as watched in Stremio, then asked how it was | T079, T086 | | |
| [T097](./T097-imdb-genres-first.md) | Genres go by what IMDb says | T077, T089 | | |
| [T098](./T098-offer-jev.md) | Jev as a choice for the categories | T090, T097 | ✔ | |
| [T099](./T099-right-after-each-time.md) | Right after we finish, each time | T087, T091, T096 | ✔ | |
| [T100](./T100-more-genre-sources.md) | Narrower genres from Wikipedia and Wikidata | T097 | ✔ | |
| [T101](./T101-british-categories.md) | British comedies, sitcoms, gangsters and detectives | T100 | | |
| [T102](./T102-fuller-taste-cards.md) | Fuller cards on Tastes: six posters, and the faces of people | T081, T082 | ✔ | |
| [T103](./T103-not-my-watch.md) | What somebody else watched, I may not have seen | T082, T096 | | |
| [T104](./T104-a-look-is-no-watch.md) | A minute to check a film is not watching it | T103 | | |
| [T105](./T105-more-about-a-title.md) | More about a title, its own card from the search, and a link to IMDb | T103 | | |
| [T106](./T106-search-by-people.md) | A search that forgives, and finds by director, actor and genre | T105, T116 | ✔ | |
| [T107](./T107-search-by-description.md) | Search by description | T106 | ✔ | |
| [T108](./T108-choose-the-rows.md) | Choose the rows, and a row for each favourite taste | T101, T104 | ✔ | |
| [T109](./T109-send-to-stremio.md) | Send a title to Stremio | T105, T108, T116 | ✔ | |
| [T110](./T110-open-on-the-tv.md) | Open a title on the TV | T109 | ✔ | |
| [T111](./T111-likes-to-stremio.md) | Watched, liked and loved in Stremio, as soon as it is rated | T080, T103 | ✔ | |
| [T112](./T112-both-on-the-same-titles.md) | The same titles for both, and what you like in common | T103, T104, T105 | | |
| [T113](./T113-loved-by-one-new-to-the-other.md) | Loved by one, new to the other: now and then in For Us | T103, T112 | | |
| [T114](./T114-worth-showing-the-other.md) | The curator may say: show this to the other | T112, T113 | ✔ | |
| [T115](./T115-stralgo-wins.md) | What stralgo says goes, in Stremio too | T104, T111 | ✔ | |
| [T116](./T116-watch-tab.md) | A tab to pick something to watch | T105 | | |
| [T117](./T117-sort-it-yourself.md) | Sort titles into categories yourself, and let the model learn from it | T100, T101, T106, T116 | ✔ | |
| [T118](./T118-the-name-at-the-top.md) | The name at the top opens a menu, and switches between people | T103 | ✔ | |
| [T119](./T119-quick-checks.md) | CI for the essentials, and tests that take a minute or two | T002 | | |
| [T120](./T120-where-the-pages-meet.md) | Where the pages meet: the right person, and one story on every page | T105, T111, T112, T116, T118 | | |
| [T121](./T121-one-story-again.md) | What the pages say once everything is there | T106 to T111, T117, T118, T120 | | |
| [T122](./T122-one-id-two-entries.md) | One series on IMDb, two on TMDB | T105, T106 | | |
| [T123](./T123-a-slip-can-be-mended.md) | A rating given by mistake can become I'd watch it | T103, T104, T120 | | |
| [T124](./T124-nobody-watched-it.md) | Who watched what: nobody | T104, T115, T123 | ✔ | |
| [T125](./T125-from-the-library-again.md) | From the library asks about the library again | T112 | | |
| [T130](./T130-watched-and-rated-elsewhere.md) | Watched and rated elsewhere: sources, and the first file | T115, T123, T124 | ✔ | |
| [T131](./T131-trakt-connected.md) | Trakt, connected: history and ratings, read again every day | T130 | ✔ | ✔ |
| [T132](./T132-netflix-viewing-file.md) | Netflix's viewing activity, from its file | T130 | | ✔ |
| [T133](./T133-letterboxd.md) | Letterboxd: the diary read daily, and its export | T130 | | |
| [T134](./T134-a-wrong-mark-taken-back.md) | What a source got wrong can be taken back, and what it replaced comes back | T130 | ✔ | |
| [T135](./T135-experimental-learners.md) | Learners as experiments in Settings: ask about their picks, and test them in the app | T083, T127, T128, T129 | ✔ | |
| [T136](./T136-tabpfn-in-settings.md) | TabPFN beside the linear model in Settings, where a server has the room | T127, T135 | ✔ | |
| [T137](./T137-who-a-person-is.md) | Who a person is, and a link to their page on IMDb | T102, T105, T106 | ✔ | |
| [T138](./T138-never-bollywood.md) | Bollywood and other cinemas as categories, and a never that also stops the questions | T101, T108, T117 | ✔ | |
| [T139](./T139-what-you-keep-turning-down.md) | stralgo notices what you keep turning down, and offers to stop | T138 | ✔ | |
| [T140](./T140-ive-seen-it.md) | I have seen it, on Would you watch these?, and a way there from Watch | T065, T083, T103, T116, T135 | ✔ | |
| [T141](./T141-trakt-in-one-tap.md) | Trakt in one tap: sign in at Trakt and come back | T131 | ✔ | ✔ |
| [T146](./T146-is-it-still-never.md) | Is it still never? A rare check that a never holds | T138, T139 | ✔ | |
| [T147](./T147-refresh-what-tmdb-told-us.md) | What TMDB told us is never older than it may be | T137 | ✔ | |
| [T148](./T148-a-pick-the-other-refuses.md) | A pick the other never wants goes to its viewer's own row, and another takes its place | T138 | | |
| [T157](./T157-install-in-stremio.md) | Install the addon in Stremio with a button | T145, T154 | | ✔ |

## M7: More than one household

The maintainer decided on 31 December 2026 to build it. T142 works out how (SPEC §11 D83, `docs/research/households.md`), and corrected the others to match. The maintainer settled its seven answers on 1 January 2027, and asked for the system admin of T149. Every household has the first's language. T150 comes last, and with it a household may be in another country. On 2 January 2027 the maintainer decided that the open-source product is for one household: several become an option that is off by default (T151).

| ID | Title | Depends on | Mig | Human |
|---|---|---|---|---|
| [T142](./T142-several-households.md) | Several households on one instance: what is shared, who sees what, and the plan | | | ✔ |
| [T143](./T143-households-in-the-database.md) | Households in the database, with one in it | T142 | ✔ | |
| [T144](./T144-a-second-household.md) | A second household has its own Stremio, its own rows and its own jobs | T143 | ✔ | |
| [T149](./T149-system-admin.md) | A system admin of its own: jobs, costs, backups, and how well each strategy did | T144 | ✔ | ✔ |
| [T145](./T145-invite-a-household.md) | Invite a household, and let it run itself | T149 | ✔ | ✔ |
| [T150](./T150-another-country.md) | A household in another country: release dates by country | T145, T147 | ✔ | |
| [T151](./T151-several-households-off.md) | Several households are off unless the server turns them on | T150 | | |
| [T152](./T152-first-load-of-ratings.md) | The first load of IMDb's ratings takes seconds, whatever came before it | T151 | | |
| [T153](./T153-one-version.md) | Every package has a version, and a release says what changed | T152 | | ✔ |
| [T154](./T154-system-admin-in-pages.md) | The system admin's dashboard in pages, made for a desktop, and one sign-in for everybody | T149, T145, T151 | | |
| [T158](./T158-export-read-unpacked.md) | The test of two households reads an export unpacked, and no longer fails by chance | T154 | | |
| [T167](./T167-image-to-pull.md) | The app as an image to pull | T153 | | ✔ |

## M8: Beyond films and Stremio

Two spikes that the maintainer asked for on 2 January 2027, and what was decided after them on the same day: novels and comics (D93), and a household without Stremio, with Jellyfin first (D94). After T165 the work on Jellyfin stops for a look.

| ID | Title | Depends on | Mig | Human |
|---|---|---|---|---|
| [T155](./T155-spike-other-media.md) | Spike S6: books, comics and podcasts beside films and series | | | ✔ |
| [T156](./T156-spike-other-services.md) | Spike S7: stralgo with Plex, Jellyfin, Kobo and others, not Stremio alone | T155 | | ✔ |
| [T159](./T159-books-in-the-catalogue.md) | Books: a catalogue of novels and comics of its own, off unless the server turns it on | | ✔ | |
| [T163](./T163-reading-history.md) | Bring in what was read from Goodreads, StoryGraph and others | T159 | ✔ | ✔ |
| [T168](./T168-books-for-films.md) | What a viewer liked to read counts for their films and series | T163 | ✔ | |
| [T162](./T162-comics-by-the-run.md) | Comics: a run is one thing to recommend, and not its volumes | T159 | ✔ | ✔ |
| [T160](./T160-books-vectors-and-picks.md) | Books: what each viewer might read, from what they watched | T159, T163 | ✔ | |
| [T161](./T161-books-page.md) | Books: a page under More, with answers | T160 | ✔ | |
| [T164](./T164-without-stremio.md) | A household without Stremio has its jobs, its rows and a setup that ends | | ✔ | |
| [T165](./T165-jellyfin-history.md) | Bring in what was watched on Jellyfin | T164 | ✔ | ✔ |
