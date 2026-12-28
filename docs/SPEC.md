# stralgo: Recommendation Engine Specification

Status: draft · 2026-12-23 · Companion to [`PLAN.md`](./PLAN.md)

This document is the source of truth for _what_ we build. `PLAN.md` covers the order of work.

stralgo is open source and self-hosted: one deployment serves one household. Nothing in the code or in these documents is specific to a person, an account or a server. A household's viewers, region and row names come from a configuration file (section 10.8); its taste lives in its own database. The maintainer's account findings and server notes are kept in `.private/`, which is git-ignored.

Examples use two invented viewers, Alex and Sam.

Parameters written as `name = value` are starting values. They live in one file (`src/engine/params.ts`) and are tuned against the backtest in section 9.2. A number in sections 5 to 7 that has no name yet is given one by the ticket that implements it, and that ticket adds the name here.

---

## 1. Research summary

### 1.1 Sources

- A real Stremio account with about a year and a half of history shared by two people, read through the `stremio-mcp` server (0.4.1) and its source. The findings below are stated generally; the account's details are in `.private/research.md`.
- The Stremio addon protocol, from the `stremio-addon-sdk` documentation.

### 1.2 What a Stremio library holds

- Most of the watch history sits in soft-deleted items (`removed: true`); in the account studied, 60% of items. A sync that skips removed items loses most of the signal.
- Active items that were never played form a watchlist.
- Stremio stores no ratings. Every signal is implicit.
- When several people share one library, nothing records who watched what. Some accounts have profiles, each with its own library and key; Stremio does not document this. stralgo reads one library shared by the household, and does not use Stremio's profiles: they attribute a watch correctly only if everyone switches every time.

### 1.3 The library item

Stremio returns the library from `POST https://api.strem.io/api/datastoreGet` with `{ authKey, collection: "libraryItem", all: true }`, as `{ "result": [item, …] }`, or `{ "error": { "message", "code" } }` for a bad key. Removed items are included.

Spike S1 confirmed this shape on 23 Dec 2026: every item of a real library parsed with `src/sources/stremio.ts`. The encoding of `state.watched` comes from the `stremio-core` source. The fields that matter:

- `_id` (an IMDb `tt` id for almost every item), `name`, `type` (`movie` or `series`), `removed`, `temp`, `_ctime`, `_mtime`.
- `state.lastWatched`, `state.timeWatched`, `state.timeOffset`, `state.duration`, `state.overallTimeWatched`, `state.timesWatched`, `state.flaggedWatched`.
- `state.video_id`: for a series, the last episode played, as `tt…:season:episode`.
- `state.watched`: a bitfield of watched episodes.

Times are ISO 8601 strings. Durations and positions are whole milliseconds; `flaggedWatched` is a number, not a boolean. An unset `video_id` or `watched` is `""`; the parser also accepts `null` or an absent field, and does the same for `_ctime` and `lastWatched`.

`lastWatched` is set even on an item that was never played, to about the time the item was created. It does not show that a title was played; the playback times and counters do.

**Marked as watched by hand.** People mark a title they saw elsewhere. In `stremio-core` (read at `stremio-core-web-v0.72.0`, 22 Dec 2026), marking a film or a whole series adds 1 to `timesWatched`, sets `lastWatched` to now and `timeOffset` to 0, and leaves `flaggedWatched`, the bitfield and the play times as they were; a title not yet in the library is added as removed and temporary. Unmarking sets `timesWatched` to 0. Marking a season or an episode sets the bitfield instead. A play adds to `timesWatched` only as it sets `flaggedWatched`. So a **mark** is read as `timesWatched > 0`, `flaggedWatched = 0` and `timeOffset = 0`; a series also needs no play time or no bitfield, since one with both had its episodes played or marked. A bitfield whose episodes were all unmarked again is no mark: it says _not watched_. On such a series a mark shows only in the snapshots, as `timesWatched` going from 0 to above it with the play times unchanged; "How was it?" (5.4) does not look there. One marked and then played between two syncs is missed. No real mark had been seen: the library of 27 Dec 2026 holds none, and each app may differ. A whole series can be marked only while `timesWatched` is 0, so not after one of its episodes was played to the end: Stremio then offers only _unwatched_.

`authKey` is the key of the account connected in the app (8.3), or else `STREMIO_AUTH_KEY`.

`state.watched` is `{anchorVideoId}:{anchorLength}:{base64(zlib(bytes))}`: one bit per video of the series' Cinemeta episode list, least significant bit first, ordered by season (specials, season 0, first), episode, then release date. The anchor is the video at bit `anchorLength - 1`, so the bits still line up when episodes are added or dropped before it. It is normally the last watched video, but a few real bitfields have later bits set, so read the bits and not the anchor. If the anchor is not in the list, the bits cannot be read (section 5.1 gives the fallback).

A film can carry the field too, as an empty bitfield with the anchor `undefined`. Read episodes from series only.

An item whose `_id` does not match `tt` followed by digits (a YouTube channel `yt_id:…`, a local file `local:…`) has nothing to join to in TMDB or IMDb. The sync skips and counts it. It does the same with a `tt` item whose `type` is neither `movie` nor `series`, and logs only the number of those items and their types. Both are rules from the sources: the library S1 read held no such item. An item that is malformed in any other way fails the run.

### 1.4 Signals visible in a history

- **Completion.** Films flagged watched; series whose last episode played is a season finale.
- **Commitment.** Series followed across many seasons.
- **Early drops.** Series left at the first or second episode and never resumed.
- **Abandoned films.** Stopped under half way.
- **Intent.** Titles added and never played.

### 1.5 Why rating-based recommenders fail here

Services such as Trakt recommend from explicit ratings and a scrobble history. A Stremio account that never rates supplies neither in useful quantity, so those rows barely change. This project works from the implicit signals instead.

### 1.6 What the addon protocol allows

- An addon is a set of HTTPS JSON routes: `/manifest.json` and `/catalog/{type}/{id}.json`. No SDK is required to serve them.
- A catalog returns up to 100 meta preview objects: `id`, `type`, `name`, `poster`, and optional fields including `description`, `releaseInfo` and `imdbRating`.
- When the `id` is an IMDb `tt` id, Cinemeta supplies the full metadata page and every installed stream addon works unchanged.
- Each catalog declares one `type`, and the home board shows one row per catalog.
- A catalog request carries no user identity and no click signal. The only authentication available is a secret in the URL.
- An addon whose manifest names the `player` resource is told when playback starts or resumes (`start`), pauses (`pause`) and ends (`stop`: the player closed, the video changed or ended), and how far it got. It is a `GET` of `/player/{type}/{video id}/action={action}&currentTime={ms}&duration={ms}.json`, each part percent-encoded, so an episode is `tt…%3A1%3A2`. A seek sends the present state again. A duration not known yet is 0. The client neither waits for the reply nor uses it, tries nothing again, and says neither who watches nor on which device. Read on 27 December 2026 in `stremio-core` 0.72.0 (`src/models/common/addon_events.rs`, `src/models/player.rs`) and the addon SDK 1.6.10. An app built on an older core sends nothing.
- A client asks for what the manifest named when the addon was installed. A new resource, like a new row, needs an upgrade of the installed addon, which replaces its manifest and keeps its place among the addons.

---

## 2. Product scope

### 2.1 Goals

1. Rows on the Stremio home board that the household wants to watch from, on every signed-in device.
2. A knowledge base that already knows each viewer from the existing history, and that every new watch refines with no manual upkeep.
3. Rows that change. A title that keeps being ignored leaves.
4. A weekly AI curator that finds new and newly available titles an algorithm working from metadata alone would miss.
5. Shared taste first: when a household has more than one viewer, the top row holds what all of them would enjoy.
6. Anyone can run it. A new household needs a configuration file, its own API keys and `docker compose up`; no code changes.

### 2.2 Non-goals for v1

- Serving streams, metadata pages or subtitles. Cinemeta and the existing stream addons do that.
- A hosted service. There is no open registration, no multi-tenancy and no public addon listing; each household runs its own instance with its own keys. The accounts of 8.3 are the household's own.
- Sign-in through Google or others, passkeys, a second factor and email.
- Customising the engine through a user interface. Households configure viewers, region and row names in a file; scoring parameters are code.
- Explicit star ratings. Each viewer may answer a few questions on their own page (8.3); the answers are optional, and the engine must work with none.
- Collaborative filtering across other people's histories. An instance knows one household.
- Fixing or syncing Trakt.

### 2.3 Rows (v1)

In home-board order:

1. **For Us**, films then series. Highest shared score (section 6.5).
2. **This Week's Picks.** The curator's picks for the current week (section 7).
3. **For {viewer}**, films then series. One pair of rows per configured viewer, in configuration order.
4. **Because You Watched.** Neighbours of one recently finished, well-liked title, X, which rotates daily. The row's name is fixed, because clients cache the manifest; X appears in each title's reason.

_For Us_ and each viewer's row are split by title type into a film row and a series row (section 11, D9). Each is its own catalog, of type `movie` or `series`. The two rows of a pair share one display name, because Stremio adds the type to the name it shows. _This Week's Picks_ and _Because You Watched_ are mixed: one catalog each, declared as `movie`, holding films and series.

A title appears in at most one row per day. Rows are filled in the order above, except that _This Week's Picks_ is filled first, so that _For Us_ does not take the curator's picks from it (section 6.8). The board keeps the order above.

Row ids are fixed and never shown: `for-us-movie`, `for-us-series`, `picks`, `for-<slug>-movie`, `for-<slug>-series` and `because`.

Rows that do not apply are absent from the manifest: _For Us_ needs two or more viewers, and _This Week's Picks_ needs a configured curator. A single-viewer household gets one pair of viewer rows, named _For You_. Row names can be overridden in configuration.

---

## 3. System overview

```mermaid
graph LR
  ST[Stremio API] -->|daily sync| KB[(Postgres + pgvector)]
  TMDB[TMDB API] -->|enrich, candidates| KB
  IMDB[IMDb datasets] -->|ratings| KB
  EMB[Embedding API] -->|vectors| KB
  KB --> ENG[Engine: pure TypeScript]
  CUR[Weekly curator: Claude + web search] -->|validated picks| KB
  ENG -->|recommendation run| KB
  KB --> ADD[Addon HTTP routes]
  ADD -->|catalog rows| APP[Stremio on every device]
  KB --> ADM[Admin pages]
```

Four parts, each replaceable behind its boundary:

- **Knowledge base** (section 4): everything known about titles and viewers.
- **Engine** (sections 5 and 6): pure functions from knowledge-base rows to ranked rows.
- **Curator** (section 7): a weekly agent run that adds candidates and reasons.
- **Addon and admin** (section 8): the HTTP surface.

Jobs write a complete **recommendation run** to the database. The addon only reads the latest run, so a catalog request does no ranking work and never fails because an upstream API is down.

---

## 4. Knowledge base

### 4.1 Titles

One row per film or series, keyed by IMDb id, with the TMDB id alongside. Each title carries: type, name, original language, origin countries, release or first-air date, runtime, overview, tagline, genres, TMDB keywords, top-billed cast (5), directors or creators, the production companies, for a film the TMDB collection (its film series), and for series the networks.

Spike S3 (23 Dec 2026) joined a real library to TMDB, and these gaps are normal:

- A series usually has no `episode_run_time` (73 of 79). Its runtime is then the runtime of `last_episode_to_air`, which only one of those 73 lacked.
- The tagline, the creators and the keywords can each be empty. Every film had keywords, and 77 of 79 series.
- Stremio and TMDB can disagree on the type: TMDB listed one library series only as a film. A lookup by IMDb id reads both result lists.

A title's type starts as Stremio's, when the sync creates the row, and enrichment sets it to the type TMDB lists. The sync does not overwrite the name or type of a title that has a TMDB id, enriched or not, and `library_items` keeps Stremio's own type. TMDB numbers films and series separately, so a TMDB id is unique only within a type. If two IMDb ids resolve to the same TMDB title, the first keeps it and the second stays unenriched.

For films, enrichment also stores the home release date of 6.1, read from TMDB's release dates for the configured `releaseRegions`, and when TMDB was last asked. A film gets both as it is enriched, from the same request. Films released within the last `fresh_zero_days` that were never asked are asked once, and one still without a date and released within `film_home_window_days` is asked again at most weekly. A request is tried twice; a film that still fails is asked again on the next run, and 50 failures in a row or a rejected key fail the job. A response that does not parse is not one of the 50.

The collection and the production companies come with the details of the same request. Titles enriched before they were stored are asked by the `backfill` job (10.4), one details request each and nothing appended, those most likely to be shown first: the library, then the titles over `quality_floor` and `min_votes`, each by votes. `titles.production_fetched_at` records that a title was asked, so that one with neither, or one TMDB no longer has, is not asked again. A title whose request fails otherwise is asked on the next run.

Which concepts and universes a title belongs to is judged once by a Claude model and stored, where a household has switched that on (8.3). It is judged again when its overview or its TMDB genres change.

Enrichment retries weekly a title it cannot resolve on TMDB or whose TMDB id no longer exists there, and refreshes every 30 days a title released or first aired within the last year, or not out yet. One run takes at most 2,000 titles.

For every series in the library, removed items included, enrichment also stores the episode list: season, episode and air date, which is empty while TMDB has none. Season 0 holds the specials. It refreshes on every run, adding new episodes and changed dates, and it never deletes an episode. A series whose request fails keeps its rows until the next run, and so does a season that TMDB lists but does not return. So does a series whose response does not parse: it is logged, and the job still succeeds.

### 4.2 Where titles come from

The catalogue grows from seven sources. Each title records every source that produced it.

| Source | What it adds | Cadence |
|---|---|---|
| `library` | Every title in the Stremio library | Daily |
| `tmdb_related` | TMDB recommendations and similar titles for each positively engaged title | Daily, newly engaged titles only |
| `tmdb_discover` | Popular, top-rated and recently released films and series, for the configured region | Weekly |
| `tmdb_trending` | The weekly trending lists | Weekly |
| `people` | Other work by the directors and creators of the best-engaged titles, and by named favourites and the strongest learned people | Weekly |
| `curator` | Curator picks | Weekly |
| `added` | A title a viewer looked up and added on _Rate_ (8.3) | When asked |

A person a viewer says they love, on a card, in a search or on adding them, brings their films and series in at once, by the rules and limits of `people` below: a requested job reads that person alone, and the titles it takes are of the source `people`. It is asked for `brings_per_day = 100` people a day at most, and for the same person once in `bring_again_days = 7`, however often the answer changes. The weekly run takes the rest, since a loved person is a named favourite. A person who is loved already and becomes an all-time favourite brings nothing new in.

A new title is stored with its IMDb id and the full details of section 4.1 in one write, so it is never half there. An entry with no IMDb id is skipped and counted. A title already held gains a `title_sources` row for the source and is not fetched again.

When a request gets no usable answer, `expand` asks once more after `RETRY_DELAY_MS = 1000`, unless TMDB refused it with a 4xx status. A title or list that fails again is logged and left for a later run, and the job still succeeds, so one bad answer does not stop the jobs chained after it. The job fails, keeping what it stored, in three cases:

- TMDB rejects the key: at once.
- `OUTAGE_FAILURES = 50` titles and lists fail in a row: at once.
- More than one title or list fails, and they are over `MAX_FAILED_SHARE = 0.1` of those tried: at the end.

What `expand` reads, and how deep:

- `tmdb_related`: for each watched title (below), the first page (20) of its recommendations and of its similar titles. A seed is marked expanded once all of them are stored, and is not fetched again. A seed expanded before the job read similar titles is fetched once more.
- `tmdb_discover`: films and series, popular (`POPULAR_PAGES = 500`), top-rated by average vote with at least `TOP_RATED_MIN_VOTES = 200` votes (`TOP_RATED_PAGES = 500`), and released in the last `RECENT_DAYS = 365` days, most popular first (`RECENT_PAGES = 100`). A page holds 20 titles, TMDB serves at most 500 pages of a list, and a shorter list is read to its end. The request carries the configured `region` and `language`; TMDB filters films' release dates by the region and ignores it for series.
- `tmdb_trending`: the week's trending films and series (`TRENDING_PAGES = 5`).
- `people`: the films and series that the directors and creators of the `BEST_ENGAGED_TITLES = 50` best-engaged titles directed or created. Best-engaged means watched, most times watched first, then longest watched in all.
- `people` also reads every named favourite and, for each viewer, the `LEARNED_PEOPLE = 20` strongest learned people (5.3), actors included: the films and series that they acted in, directed or created, most TMDB votes first, until `PERSON_TITLES = 30` are taken or `PERSON_LOOKUPS = 60` have been looked at. A title is taken only where the person is among its stored cast, directors or creators, so that a guest appearance does not count. A title held already is taken on the same condition. A film part billed `FAR_BILLING = 10`th or later is not looked up (TMDB gives no billing for series). A title turned down is not stored, so it is looked up again each week: that is accepted. At worst a person costs `1 + PERSON_LOOKUPS × 2` requests a week, about 3,100 for the 26 people learned in this library, or about 80 s.

Requests start at least `REQUEST_INTERVAL_MS = 25` apart, shared with `enrich`.

`title_related` holds every seed whose recommendations list a title. Similar titles, matched by TMDB on genre and keyword only, and the other sources are not linked, so they do not move the ranking below.

The first `rebuild` (M1) ran a naive ranking, which the backtest keeps as its TMDB baseline (9.2). A candidate is ranked by the number of watched titles that led to it, then by TMDB popularity, with library titles excluded. Watched means flagged watched, marked as watched by hand (1.3), or a series whose last episode is past season `rough_watched_season = 1`, episode `rough_watched_episode = 3`.

Target pool: 20,000 to 50,000 titles.

### 4.3 Ratings

IMDb's datasets (`title.ratings.tsv.gz`, refreshed daily; personal and non-commercial use only, see section 10.9) supply `averageRating` and `numVotes` per `tt` id. IMDb rating is the only quality signal the engine uses. TMDB vote averages are stored and not scored. `title.basics.tsv.gz` supplies IMDb's genres for the titles of the catalogue (`title_imdb_genres`), which decide which genres a title is of (8.3): TMDB gives series no horror, thriller or romance genre. The file names three genres at most, where a title's page on IMDb lists more, narrower ones among them. IMDb's terms forbid reading its pages by machine and offer nothing beyond the datasets for non-commercial use, so nothing else of IMDb's is read.

The file held 1.75 million rows (8.8 MB gzipped, 30.5 MB unpacked) on 23 Dec 2026, and is read as a stream: under the scheduler's memory limit of section 10.6 it took about 1 s and peaked at about 110 MiB. The whole `ratings` job, database writes included, took about 8 s to fill an empty table and 4 s to run again on the same file, peaking at about 130 MiB; the table and its index take about 170 MB. IMDb's terms require the line "Information courtesy of IMDb (https://www.imdb.com). Used with permission." wherever the data is credited, and forbid republishing the data, so the committed test sample is synthetic.

### 4.4 Library state and history

- `library_items` is the current state of each Stremio item: a view of its latest snapshot, by capture time and then by order of insertion. Nothing writes it.
- `library_snapshots` is append-only: one row each time an item's state changes between syncs. The history of how a title was watched is never overwritten. A change of `_mtime` alone is not a change of state, so `library_items` keeps the `_mtime` of the last snapshot.

The sync is idempotent. Running it twice with no change upstream writes nothing. It fails without writing when Stremio returns fewer than half the stored items, so that a truncated response never looks like a mass deletion. An item Stremio stops returning is left as it is, counted and logged.

**Marks of our own.** With `stremioMarks.enabled` (10.8), off by default, the `mark-watched` job marks in Stremio the films that a viewer answered as seen (8.3: all-time favourite, loved, liked, fine or disliked). This is the one write to the account. Stremio has one library for the household, so the film then shows as watched for everyone, also when one viewer alone has seen it.

- **Films only.** A series marked as a whole gets a count and no episodes (1.3); showing its episodes as watched needs the bitfield, whose bits could not be told from the household's after a later play.
- **What is written.** The item is read just before, and only `timesWatched` (to 1), `lastWatched` (now) and `_mtime` change; every other field goes back as it came. An item with a position, play time, a play flag, a count or a bitfield is never written. A film in no library is created as Stremio itself creates one to mark it: `removed` and `temp` both true, so that it shows neither in the library nor in Continue Watching (`stremio-core`, tag `stremio-core-web-v0.72.0`).
- **When.** After each `rebuild`, which every stored answer asks for (10.4), so about `answers_rebuild_wait_minutes` after the answers stop. A run writes at most `stremio_marks_per_run = 100` items and gives up after `stremio_marks_max_failures = 3` failed writes; what was not written waits for the next run. No request handler calls Stremio for it.
- **Earlier answers.** Answers dated before the switch was turned on (`stremio_marking`) are sent only by `job mark-watched --earlier`. `--dry-run` prints what a run would write and writes nothing. Turning the switch off forgets the date.
- **One account.** Nothing is written unless the library read holds `stremio_same_library_share` of the stored one (8.3), nor once the key is replaced during a run.
- **Never read back.** Every mark is stored in `stremio_marks` before it is sent, and `sync` takes it out of what it stores, so no reader of the library (5, 6, 7, 9) meets it: a film that exists for the mark alone is not stored, and a marked library item is stored as it was. The mark is recognised by the item's `_ctime` and the `lastWatched` that was written. A play or a mark after it is read as the household's, with the mark's one count taken off. Where the count could be either's, it is read as ours: a film played part way after our mark, and marked by hand as well, reads as played part way.
- **Taken back.** When nobody's answer says any more that the film was seen, a mark that still stands untouched is removed: the count to 0 and `lastWatched` to what it was. A title played or marked again since, or marked in Stremio before, is left alone. The item itself is never removed. A mark removed in Stremio is not sent again, nor is one made on an account that another has replaced since. Switched off, nothing is taken back: the marks made stay in Stremio, still never read back, until it is on again.
- **What can be lost.** A device keeps its own copy of the library, and of two copies of an item the one changed last wins whole (`_mtime`, in `stremio-core`). So a film played on a device that is offline, and marked here before that device is online again, loses that play and its position in Stremio. The answer that asked for the mark is kept here. The same holds for a change made in the moment between the read and the write. The other way round, a play on a device that has not taken in the mark replaces it, and is read as a play.

**After a finished title.** The daily run is the one that must find everything. A player's event (1.6, 8.1) only makes it sooner: a `stop` at `film_watched_ratio` (5.1) of the duration or later, of a film or an episode, asks for one `sync`, `finished_sync_wait_minutes = 2` after the last such event of the title. Titles finished close together share it: one reading serves every title that waits. The library stays the one record of what was watched, and an event is never a watch by itself. The app may write the library a little after its event, so when no state of the title was stored since the event, also because Stremio did not answer, the library is read once more `finished_sync_again_minutes = 10` later. After that the daily run finds it, as it finds what no event told of. Anybody with the address can send events, so at most `finished_titles_waiting = 20` titles wait at once, and none is looked for once `sync` ran `finished_syncs_per_day = 48` times in the last 24 hours, the daily run included, which itself always runs.

### 4.5 Viewers and attribution

Viewers come from configuration: one or more, each with a slug and a display name. The design is tested with one to four. They are inserted into `viewers` on start-up, once the schema exists (the `migrate` job skips this step); a viewer removed from configuration is deactivated, never deleted.

Each library title has an **audience**: a non-empty set of viewers. With two viewers, Alex and Sam, the possible audiences are Alex, Sam, and both. `title_audiences` holds the title's one source (`guess`, `auto` or `manual`), confidence and time of decision, and `title_audience_viewers` its viewers.

- **One viewer.** Every title's audience is that viewer. Nothing below applies: there is no labelling, no attribution and no shared row.
- **Bootstrap.** A one-off labelling pass covers the existing library. The system pre-fills a guess for each title; the household corrects it on an admin page. The guess is the most common manual audience among the `guess_neighbours = 5` labelled titles most similar to it by cosine similarity of their vectors. A tie goes to the larger audience, then to configuration order. With no manual label, or no vector for the title, the guess is every viewer. It is worked out when the page loads and is never stored.
- **Ongoing.** Nothing labels a title by itself. The home page asks who watched each title that was played and has no audience (section 5.4). Until answered, it counts for every viewer at half weight (`unconfirmed_audience_weight = 0.5`).
- Every audience is a person's answer (`manual`). The sources `guess` and `auto` stay in the schema until a migration drops them, and nothing writes them.
- A title whose whole audience is deactivated counts as unlabelled. A new answer replaces the label, and without one it returns if its viewer does.
- Labels can be exported and imported (`labels:export`, `labels:import <file>`), so a household can back them up, and a developer can run the backtest locally against production labels. The file is a CSV of `imdb_id,viewer,seen_before`, one line per title per viewer of each manual audience, written under `.private/labels/`. An import replaces the audience and the watches outside Stremio of each title it names, writes nothing if any line is invalid, and skips, with a count, a title the database does not hold.

### 4.6 Embeddings

Every title gets one vector from a single text document:

```
{name} ({year}) · {type}
Genres: …
Keywords: …
Overview: {tagline} {overview}
Cast: … · Directed by / Created by: …
Country: … · Network: …
```

- The model is `gemini-embedding-2` at 768 dimensions (D8, section 11). The text sent is `title: none | text: ` followed by the document, the model's format for a document with no separate title.
- In the template, `{type}` is `movie` or `series`, the cast is the top five, countries are their codes, films are "Directed by" and series "Created by". The cast is in billing order and every other list is sorted by name, so that the text changes only when the data does. A missing field drops its label, and an empty line is left out.
- Vectors live in pgvector with an HNSW cosine index.
- The model id is stored with each vector. Changing model means re-embedding everything; vectors from different models are never compared.
- Titles that a page adds are embedded at once, those alone (`embed added`, a requested job in turn with the chains, so never beside their `embed`, and not started shortly before one, 10.4). It costs what the daily chain would have, since a title is embedded once, and lets the rows that the answer asks for use them. With no key, or while another `embed` runs, they wait for the daily chain.
- A title is re-embedded only when its document text changes. A SHA-256 of the text is stored with the vector.
- `embed` sends 100 documents to a request and stores each batch as it arrives, so an interrupted run resumes without paying for them again. One run at a time: a second one started meanwhile sends nothing. A batch that fails is logged, counted and left for a later run, and the job still succeeds. The job fails, keeping what it stored, in three cases: the provider rejects the key (at once), `OUTAGE_FAILED_BATCHES = 3` batches fail in a row (at once), or more than one title fails and they are over `MAX_FAILED_SHARE = 0.1` of those sent (at the end).

---

## 5. Signal model

All of section 5 is pure: the functions take rows and the current date, and return values. Nothing here reads the database or the network.

### 5.1 Engagement

`engagement(item, snapshots, episodes, today)` returns a value in `[-1, 1]` and a `kind`. Positive means "more like this". The snapshots are the item's history (needed to see a rewatch); the episodes are the series' aired episodes. Neither holds a mark that stralgo sent itself (4.4, _Marks of our own_): only what the household did is stored.

**Films.** Let `c = max(timeOffset / duration, flaggedWatched)` and `stale` mean `lastWatched` is more than `film_stale_days = 14` days ago.

| Kind | Condition | Value |
|---|---|---|
| `rewatched` | watched and `timesWatched ≥ 2` | +1.0 |
| `watched` | flagged watched, `timesWatched ≥ 1`, or `c ≥ 0.8` | +0.9 |
| `in_progress` | started and not stale | 0 (no signal yet) |
| `abandoned` | `0.1 ≤ c < 0.5` and stale | −0.6 |
| `sampled` | `0 < c < 0.1` and stale | −0.3 |
| `watchlist` | in library and not removed, never played | +0.4 (intent; see 6.3) |

A film is `unfinished`, with value 0, when it is stale and either between 50% and 80%, or played with `c = 0`.

A title was played if it has any playback time, position or count; a series also if its bitfield marks an episode. `lastWatched` shows nothing (section 1.3). An item without one is dated by its `_mtime`, except in the series `rewatched` rule, which needs a real `lastWatched`. A removed title that was never played is neutral: kind `in_progress` with `film_in_progress_engagement = 0`, for films and series. It is never suggested (section 6.1).

Film parameters: `film_stale_days = 14`, `film_rewatch_times = 2`, `film_watched_ratio = 0.8`, `film_abandoned_ratio = 0.5`, `film_sampled_ratio = 0.1`. Values: `film_rewatched_engagement`, `film_watched_engagement`, `film_in_progress_engagement`, `film_abandoned_engagement`, `film_sampled_engagement`, `film_unfinished_engagement` and `watchlist_engagement` (also used for series).

`timesWatched` is Stremio's own test of a watched film, so a mark (1.3) counts with no play time. An abandoned or sampled film has 0.

**Series.** Let `depth` be the fraction of aired episodes watched, `last` the last episode played, and `stale` mean more than `series_stale_days = 21` days since `lastWatched` with unwatched aired episodes remaining.

| Kind | Condition | Value |
|---|---|---|
| `committed` | caught up or finished, and 3 or more seasons reached | +1.0 |
| `completed` | caught up with every aired episode, or `last` is a season finale | +0.9 |
| `in_progress` | not stale | +0.4 |
| `dropped_early` | stale, `last` at or before S1E3, and the series has 6 or more aired episodes | −0.7 |
| `drifted` | stale, anything else | linear from −0.3 (depth 0.1) to +0.5 (depth 0.9) |
| `watchlist` | in library and not removed, never played | +0.4 (intent) |

A series whose `lastWatched` is more than a year old and whose `kind` is `completed` or `committed` and that has since been played again counts as `rewatched`: a snapshot whose `lastWatched` is more than `series_rewatch_gap_days = 365` days before the item's, and that is still `completed` or `committed` by the episodes aired at the item's `lastWatched`. A finished series resumed with a new season counts. One caught up part way through a season, and resumed after the rest aired, does not.

The watched bitfield indexes Cinemeta's episode list (section 1.3), and the episodes here are TMDB's. When the bitfield's anchor is not among TMDB's episodes, every aired regular episode up to `last` (the item's `video_id`, by season and episode number, listed by TMDB or not) counts as watched; a special or unset `video_id` counts none. An empty bitfield (anchor `undefined`) counts none, and so does one that cannot be decoded although its anchor is listed. The limit: gaps before `last` are lost, and where the two sources number a series differently the count can be too high or too low.

Season 0 (specials) counts towards neither `depth`, the aired episodes nor the seasons reached. An episode is aired if it has an air date on or before today. A season finale is the highest-numbered episode TMDB lists for its season. Below `drifted_min_depth = 0.1` and above `drifted_max_depth = 0.9` the `drifted` value is clamped.

Series parameters: `series_stale_days = 21`, `committed_seasons = 3`, `dropped_early_season = 1`, `dropped_early_episode = 3`, `dropped_early_min_aired = 6`. Values: `series_rewatched_engagement`, `committed_engagement`, `completed_engagement`, `series_in_progress_engagement`, `dropped_early_engagement`, `drifted_min_engagement`, `drifted_max_engagement`.

**A whole series marked by hand** (1.3) is `completed`, or `committed` by the seasons that had aired when it was marked, whether or not its episodes are listed. It never turns into `drifted` or `dropped_early`: the mark stands while `timesWatched` stays above 0 and no later snapshot has it at 0, also once episodes of it are played again. Episodes of a new season then neither undo it nor raise it.

**Seen before.** Stremio knows only what was played in Stremio, so a partial rewatch of an old favourite looks like a drop. A viewer's mark that they saw a title elsewhere (section 8.3) gives it the kind `seen_elsewhere` with value `seen_elsewhere_engagement = 0.9` for that viewer, dated from the mark. It replaces any lower library value, negative ones included; a higher one stands, with its own kind and date, and so does an equal one. A marked title that was never in the library has the value too. A mark dated after `today`, as in the backtest, has age 0.

**Answers.** A viewer's answer about a title (section 8.3) is their own word. For that viewer it replaces the library value and the "seen before" mark, whether higher or lower, and is dated from the answer; one dated after `today`, as in the backtest, has age 0. _Interested_ and _not interested_ are about a title not yet seen, so they give way once it is played: for a viewer in the title's confirmed audience (with one viewer, always), a title played after the answer has the library value, kind and date, as if it had no answer, so a "seen before" mark still replaces a lower value. The play is dated as the library value is (`lastWatched`, else `_mtime`), an episode only marked as watched counts, an item never played does not, and a title that is unlabelled or still a guess keeps the answer until it is labelled. An answer touches no other viewer's profile, and a skip changes nothing. Values: `opinion_favourite = 1.0` (all-time favourite), `opinion_loved = 1.0`, `opinion_liked = 1.0`, `opinion_fine = 0`, `opinion_disliked = -0.8`, `opinion_interested = 0.4`, `opinion_not_interested = -0.4`.

_It was fine_ means seen and neutral: the title is in neither set of the profile (5.3), whatever the library or a mark says of it, and leaves the rows (6.1). _Loved it_ counts as _Liked it_ does: it is kept for a scorer that uses grades. _Loved it_ and _It was fine_ exist since 27 December 2026. A _Liked it_ from before means "fine, liked or loved, not said which", and counts as _Liked it_ until the viewer has looked at it again (8.3).

### 5.2 Recency weight

Each positive engagement is weighted by `0.5 ^ (age_days / positive_half_life_days)` with `positive_half_life_days = 540`. Negative engagements do not decay for the first year (`negative_decay_delay_days = 365`), then use the same half-life with the age counted from day 365, so the weight has no jump. `age_days` counts from `lastWatched`; a `watchlist` title has no play, so it counts from the date it was added (`_ctime`), and an answer from the day it was given. An answer from before the present levels that the viewer looks at again (8.3), kept or changed, counts from the day it was first given: going through hundreds in one evening must not date them all that day. A mark by hand (1.3) says when it was made and not when the title was seen, which can be years before, so it counts from the mark plus `marked_age_days = 540`: as seen a half-life before it, half the weight of a fresh play, and ageing from there. The title's release date would be a bound and not an estimate, and `_ctime` is usually the day of the mark. For the same reason a mark is no recent finish anywhere: not for _Because You Watched_ (6.8), the backtest's hidden titles (9.2), the curator's watches of the last weeks (7.2), the conversions (9.3), the time of play or "How was it?" (5.4). An all-time favourite does not decay. Taste drifts; a dislike is more stable than a liking.

### 5.3 Viewer profile

For viewer `v`, the profile is three sets built from titles whose audience includes `v`:

- **Exemplars**: titles with positive engagement, each with weight `engagement × recency`.
- **Anti-exemplars**: titles with negative engagement, with weight `|engagement| × recency`.
- **Taste clusters**: k-means over exemplar vectors, with `k` from 3 to 8 chosen by silhouette score. Clusters are used for diversity; they are not used for scoring.

A title joins the profile of every viewer in its audience, at full weight. A title with no confirmed audience joins every viewer's profile at `unconfirmed_audience_weight = 0.5` of its weight. A title a viewer marked as seen before is in that viewer's profile at full weight: the mark is their own answer. A title a viewer answered (5.1) is likewise in that viewer's profile at full weight, also when a later play has replaced the answer's value. With one viewer, every title is theirs at full weight. A title with engagement 0 is in neither set.

An all-time favourite's weight as an exemplar is multiplied by `opinion_favourite_weight = 2`. Section 6.2 takes a weighted mean over the nearest exemplars, so the doubled weight lets a favourite dominate among its neighbours; it does not make a distant favourite count. T025 tests whether that is enough.

The clusters are over the unit vectors of the exemplars that have one, unweighted, and each carries its centroid and its titles. `k` runs from `cluster_k_min = 3` to `cluster_k_max = 8`, and below the number of vectors. Each `k` keeps the lowest-inertia of `cluster_restarts = 10` k-means++ runs of at most `cluster_max_iterations = 100` steps, from a generator seeded with `cluster_seed = 1`, so that equal inputs give equal clusters. Three vectors or fewer, or too few distinct ones, form one cluster.

**People.** A viewer has an affinity for each actor, director and creator who recurs in what they like: the sum, over the exemplar titles the person is in, of the exemplar weight times their role weight there, less the same sum over anti-exemplars. A director or creator counts 1; cast counts `people_cast_weights = 0.8, 0.65, 0.5, 0.4, 0.3` by place in the billing. A person counts once per title, by their strongest role, so a long series is one title. A cast entry billed at `guest_billing_order = 500` or later is a guest and does not count. The catalogue holds no franchise, so two titles that share `people_franchise_shared_cast = 3` of their cast count as one franchise, as do titles linked through a third: a franchise counts once on each side, at its highest weight. A person needs `people_min_titles = 2` liked titles, a franchise being one, and a sum above 0. The affinity is `min(1, sum / people_full_affinity) × learned_affinity_scale`, with `people_full_affinity = 2` and `learned_affinity_scale = 0`: the backtest (6.4) found that learned people help no one, so they widen the catalogue (4.2) and are listed (8.3) but add nothing to a score. A viewer can also name a favourite, by answering _love_ for a person on the Tastes page (8.3), whose affinity is `named_person_affinity = 1` whatever the history says, or `favourite_person_affinity = 1.25` for one they call an all-time favourite. A named favourite, in this document, is either. An answer of _less_ sets the affinity to `less_person_affinity = -1`, also whatever the history says.

### 5.4 Who watched this?

A shared account does not record who watched, and taste does not tell: on 141 labelled titles, guessing the audience from the nearest exemplars was right for 58.9%, and always answering "everyone" for 60.3%. A household starts a title or two a week, so the household is asked (8.3, Home). No audience is written without a person's answer: there is no automatic label, no attribution job and no confidence threshold.

- **Whose watch it was.** A play says that somebody of the household watched, not who. One rule says that _this viewer has seen it_ (`hasSeen`, `src/engine/seen.ts`): it was played and they are in its confirmed audience, or they marked it as seen before, or they rated it as seen. With one viewer what was played is theirs. _Rate_, its search, _Your answers_ and _Look again_ go by it (8.3).
- **What is asked.** Every library title with an IMDb id that was played (1.3) and has no confirmed audience, the latest play first. A series is asked about once, from its first play on, and not again at each episode. With one viewer nothing is asked but the rating. A visit shows `who_questions_per_visit = 3` questions, one at a time.
- **Who can answer.** Anyone signed in, for the household: one button for each viewer, one for everyone, and any other combination with three or more viewers. The answer sets the audience of a played title that has none, and nothing else; the same account can undo it while it is still the stored one, until the next restart, which puts back what it replaced. Of two answers at once the first stands, and the second person is told what it says.
- **What is already known.** A viewer who rated the title as seen (any of the five _seen_ answers) watched it, wherever that was, so the question names them and asks about the others. A rating never settles the audience alone: it may be from before Stremio. When every viewer has one, the whole question is asked.
- **The highlight.** One answer is marked _Our guess_, and nothing more: it is never stored. It is the most common confirmed audience of the titles played at the same time of the week (weekday daytime, weekday evening or weekend, by the household's clock), a tie going to the larger audience and then to configuration order. A day starts at `who_day_starts_hour = 6` and its evening at `who_evening_starts_hour = 18`. With fewer than `who_min_labels = 5` such titles it is everyone. A title only marked as watched, by its episodes or as a whole (1.3), has no time of play: it is left out of the count, and its own highlight is everyone. A film or whole series marked by hand is asked about, since someone watched it. Measured leave-one-out on 25 Dec 2026 over 109 played and labelled titles, it was right for 65.1%, against 60.6% for always everyone. That is 5 titles, too few to call it better: it only saves a look, and the answer is the household's.
- **How it was.** A viewer who watched a title played or marked by hand in the last `who_rating_days = 28` days, and has neither rated it as seen nor skipped it, is asked how they liked it, with the _seen_ answers of _Rate_ and a skip: the person who answered at once, any other on their own home page.
- **A series** is rated once it is over for them, and not while they watch it. It is over when it is _finished_ or _dropped_ by 5.1 (`completed`, `committed`, `dropped_early` or `drifted`), but for three cases that say little about a taste and would ask too soon. Someone up to date with a season whose later episodes are still to come is following it. After a break in a season they have `series_stale_days` from the day its next episode is out. And one finished long ago and taken up again with a new season is judged by what is watched now, not as `rewatched`. The 28 days count from the last play of a finished series, and from the day a dropped one was given up: `series_stale_days` after the last play, or after the next episode if that came later.
- **A title marked by hand** (1.3) has been seen, so a series marked whole is over at once. A mark says nothing of when, so it is dated by the first snapshot that shows it, and only for these questions: it stays no date of watching. A mark that the first sync finds already old, by its `lastWatched`, is not new. A viewer who has rated the title as seen or skipped it is asked nothing of it, not even who watched, however often it is marked. Unmarked, it is no longer asked about.
- **The notification centre** (8.3) asks the same two questions, about what was played since the account got its centre. A title marked by hand is there when the mark was first seen since then: who watched, and how for each person named, or how at once with one viewer. Marks are not gathered into one item, however many there are. It waits with a film until it is finished or left (`film_stale_days` after the last play), where Home asks at once. A series it asks about as it is started. It has no limit of 28 days: a question stays until it is answered or cleared.
- **"I didn't watch this."** On _Rate_'s library list, for a played title, and under "How did you like it?". It takes the viewer out of the audience, with their rating and the _seen before_ mark of the Label page, and can be undone. An answer that they would or wouldn't watch it stays: it says they had not seen it. If nobody would be left, it first asks who did watch it, and changes nothing until told. With one viewer the title stays theirs: the answer is replaced by a skip, so that they are not asked again.

---

## 6. Recommendation engine

Pure, like section 5. The input is: the candidate titles with vectors and ratings, every viewer's profile, the impression history, dismissals, curator picks and the date. The output is the rows of section 2.3, each an ordered list of titles with a score breakdown and a reason.

### 6.1 Eligibility

A candidate is removed before scoring if any of these hold:

- It is in the library with any engagement kind other than `watchlist` (so a removed title that was never played is out too). One exception, for a viewer's own rows alone and never a shared one (_For Us_, _This week's picks_, _Because You Watched_): a title that was played, which the viewer has not seen (5.4) and answered _I'd watch it_. Where nobody has said who watched, the answer has to be newer than the last play. A film that stralgo marked in Stremio (4.4) is not in the stored library for that, so one viewer's answer takes it from no other viewer.
- It was dismissed as "not for us" (section 8.3) and the row is a shared one (_For Us_, _Because You Watched_ however few its anchor serves, picks for `us`), or any active viewer has marked it "seen elsewhere". "Not for {viewer}" acts through the answer it records (next rule).
- A viewer the row serves answered it as an all-time favourite, loved, liked, fine, disliked or not wanted. It stays eligible for rows that do not serve them. An _interested_ answer and a skip remove nothing.
- It matches a _never_ (8.3) of any viewer the row serves; _Because You Watched_, a shared row, takes every viewer's. A concept or a universe matches the titles that 8.3 puts in it: by a person's correction, else by IMDb's genre, else by the stored judgement, else by the rules; a studio, one it co-produced; a channel, one it aired. A person matches a title whose stored cast holds them below `guest_billing_order`, or that they directed or created. Curator picks and watchlist titles are removed too.
- It is not yet watchable at home. A film needs a digital, physical or TV release date on or before today in one of the configured release regions (TMDB release types 4, 5 and 6), or a first release more than `film_home_window_days = 120` days ago. The first release is TMDB's `release_date`, the primary date, which does not change with the request's language or region. It is often later than the earliest entry under `release_dates` (premieres), and that earliest entry is not used. The day a film became watchable at home, which freshness (6.3) counts from, is the earlier of its stored home release date and the day the window after its first release ends. The stored date depends on `releaseRegions`: after that setting changes, `pnpm job enrich --recheck-home-release` asks TMDB again about every film released within the last `fresh_zero_days`. A series needs a first-air date on or before today.
- Its weighted rating (6.3) is below `quality_floor = 6.0`. Curator picks are exempt: those of the latest successful run, however old, and every valid pick of the last `curator_window_weeks = 4` weeks.
- It has fewer than `min_votes = 1000` IMDb votes. Curator picks are exempt.
- It is in cooldown (6.6).

### 6.2 Taste match

For viewer `v` and candidate `c` with vector `x`:

```
like(v, c)    = weighted mean of cos(x, e) over the 10 exemplars e nearest to x
dislike(v, c) = weighted mean of cos(x, a) over the 3 anti-exemplars a nearest to x
taste(v, c)   = like(v, c) − anti_weight × max(0, dislike(v, c) − dislike_threshold)
```

with `anti_weight = 0.5` and `dislike_threshold` set at the 90th percentile of exemplar-to-anti-exemplar similarity, so that an anti-exemplar counts only when the candidate is closer to it than most exemplars are to anti-exemplars. The parameters are `like_neighbours = 10`, `dislike_neighbours = 3` and `dislike_threshold_percentile = 0.9`. The percentile is taken over every exemplar and anti-exemplar pair of the viewer, by nearest rank. It is not rare where it matters: on 23 Dec 2026 the term lowered 3.3% of `viewer-1`'s eligible titles, but 72 of the 100 that `like` alone ranked highest (29 of 100 for `viewer-2`). Exemplars and anti-exemplars with no vector do not count. A profile with no exemplar gives `taste = 0`, and one with no anti-exemplar `taste = like`.

The 10 nearest exemplars are kept with the score, in order of their share of `like`. They supply the reason (6.9). A candidate is never its own exemplar or anti-exemplar: a watchlist title, or one a viewer is interested in, is a candidate and an exemplar at once, and the next nearest take its place.

The backtest compares `like_neighbours` with more neighbours and with every exemplar, and the best on hidden titles stands. A mean over a whole history risks landing between a viewer's tastes, on titles that match none of them. Measured 23 Dec 2026 (recall@100 of 15, median rank), for `viewer-1` and `viewer-2`:

| `like_neighbours` | `viewer-1` | `viewer-2` |
|---|---|---|
| 5 | 1, 408 | 1, 1358 |
| 10 | 1, 424 | 1, 1515 |
| 20 | 1, 499 | 1, 1400 |
| every exemplar | 1, 791 | 0, 2075 |

On taste alone no value found more hidden titles than 5 for either viewer. The full viewer score (6.4) did, so the choice was made again on it, on 24 Dec 2026, over three successive windows of 15 hidden titles per viewer, the official split (9.2) first. Hits at 100 and median rank per window, then the total; with the median release year of the rows `rebuild` wrote (the seven rows in id order, `because` first) and the places, of 280, taken by titles released from 2025:

| Setting | `viewer-1` | `viewer-2` | Median year per row | From 2025 |
|---|---|---|---|---|
| 5 neighbours, the starting settings | 5 (308), 3 (328), 5 (632) = 13 | 2 (1539), 4 (391), 4 (512) = 10 | 2021, then 2026 | 205 |
| **10 neighbours** | 5 (394), 4 (292), 5 (442) = 14 | 3 (1730), 4 (369), 5 (343) = 12 | 2017, then 2026 | 214 |
| 20 neighbours | 5 (420), 4 (282), 4 (441) = 13 | 3 (1628), 4 (294), 3 (369) = 10 | 2017, then 2025.5 to 2026 | 215 |
| `anti_weight` 0 | 5 (323), 3 (325), 5 (636) = 13 | 3 (1541), 4 (392), 4 (512) = 11 | 2017, then 2026 | 208 |
| `w_fresh` 0.075 | 5 (276), 3 (289), 3 (648) = 11 | 2 (1422), 4 (267), 4 (803) = 10 | 2017, then 2024 to 2026 | 179 |
| `w_fresh` 0.05 | 5 (181), 3 (339), 2 (527) = 10 | 1 (1261), 3 (217), 1 (1264) = 5 | 2017, then 2023 to 2026 | 145 |
| `mmr_lambda` 0.8 | 5 (308), 3 (328), 3 (632) = 11 | 2 (1539), 4 (391), 4 (512) = 10 | 2017, then 2026 | 211 |
| 10 neighbours, `w_fresh` 0.075 | 5 (290), 3 (249), 4 (496) = 12 | 3 (1627), 5 (270), 3 (638) = 11 | 2017, then 2025 to 2026 | 197 |
| 10 neighbours, `w_fresh` 0.05 | 5 (178), 3 (266), 2 (418) = 10 | 1 (1479), 5 (200), 1 (759) = 7 | 2017, then 2020.5 to 2026 | 156 |
| 10 neighbours, `anti_weight` 0 | 5 (328), 4 (293), 5 (444) = 14 | 3 (1729), 4 (370), 5 (343) = 12 | 2017, then 2026 | 212 |
| 10 neighbours, `mmr_lambda` 0.8 | 5 (394), 3 (292), 4 (442) = 12 | 3 (1730), 4 (369), 5 (343) = 12 | 2017, then 2026 | 213 |

A change stays only if it helps at least one viewer and hurts neither, over the windows together and on the official split. `like_neighbours = 10` does, and loses no window for either viewer. It worsens the official split's median rank. 7, 8, 12 and 15 neighbours give totals of 14 for `viewer-1` and 11 to 12 for `viewer-2`, so 10 is no lucky value. `anti_weight` 0 passes on hits too (13 and 11). It was not taken: hidden titles are all liked ones, so the backtest cannot show what the penalty is for, and it adds nothing to 10 neighbours. 0.5 stays. A lower `w_fresh` gives less recent rows but finds fewer hidden titles, so 0.10 stays, although most places go to titles of the last two years. The backtest cannot judge `w_intent`, because no watchlist title is in its pool.

`taste` is rescaled to `[0, 1]` across the candidate pool by percentile rank, per viewer, so that viewers' scores are comparable. A rank does not keep how far apart two titles are, so at the top of a row the other parts of the score decide the order. Two scales that keep it were tried on 27 December 2026 and not taken (9.2, D31).

### 6.3 Other components

- **Quality.** `wr = (n / (n + m)) × R + (m / (n + m)) × C`, where `R` is the IMDb rating, `n` its votes, `C` the pool mean and `m` the parameter `quality_m_film = 5000` for films and `quality_m_series = 2000` for series. `C` is per type too: the mean `R` of the rated titles of that type in the pool. `quality = clamp((wr − 5) / 4, 0, 1)`.
- **Freshness.** `1.0` for a title that became watchable at home (6.1) within `fresh_full_days = 60` days, falling linearly to `0` at `fresh_zero_days = 1095`. Older titles are not penalised below zero; they simply earn nothing here.
- **Intent.** `1.0` if the title is on the watchlist, else `0`.
- **Curator.** `1.0` if a valid pick of a successful run started less than `curator_window_weeks = 4` weeks before the date, counted in whole days, else `0`.
- **People.** Each person in the candidate is worth the viewer's affinity for them (5.3) times their role weight there, so below 0 for a _less_. The liked side is the strongest of those above 0, plus `people_further_share = 0.1` of each further one, up to 1, or up to the affinity of an all-time favourite where one is among them, so that the cap does not hide what they add on a lead or a director; the _less_ side is the same over those below 0. The second is taken from the first, and what is left is multiplied by `people_liked_share = 0.5` where it is above 0, so `people` runs from −1 to 0.5, or to 0.625 with an all-time favourite. A title of loved people alone counts half, one of _less_ people alone counts in full, and a loved and a _less_ person of the same role weight cancel, so that such a title is not _held back_ (6.6). An all-time favourite outweighs a _less_ person of the same role weight.
- **Concept.** `loved_concept_value = 1.0` if the candidate matches a concept the viewer answered _love_ for (8.3), or `favourite_concept_value = 2.0` if it matches an all-time favourite, less `1.0` if it matches one they answered _less_ for, so from −1 to 2. A universe, studio or channel counts as a concept does, in the same component. Each matches as for _never_ (6.1). Further matches add nothing, so that a title of several loved concepts does not outweigh taste; on a title of a loved and a _less_ concept the two cancel, and a favourite wins.

### 6.4 Viewer score

```
score(v, c) = w_taste × taste + w_quality × quality + w_fresh × freshness
            + w_intent × intent + w_curator × curator + w_people × people
            + w_concept × concept − decay(c)
```

Starting weights: `w_taste = 0.55`, `w_quality = 0.20`, `w_fresh = 0.10`, `w_intent = 0.10`, `w_curator = 0.05`, `w_people = 0.20`, `w_concept = 0.01`. `decay` is defined in 6.6.

`w_people` serves named favourites alone, which are a stated wish and are not backtested. Learned people were tried on the labelled library (24 Dec 2026), recall@100 of 15 hidden titles (with the diversity re-rank, `like_neighbours = 5`) and median rank, against none:

| learned `w_people` | viewer-1 | viewer-2 |
|---|---|---|
| none | 5, 308 | 2, 1539 |
| 0.03 | 5, 315 | 2, 1548 |
| 0.05 | 5, 322 | 2, 1554 |
| 0.10 | 5, 344 | 2, 1566 |
| 0.20 | 4, 377 | 2, 1593 |
| 0.30 | 4, 398 | 1, 1614 |

They helped neither viewer at any weight and worsened both medians, so `learned_affinity_scale = 0`. Named favourites need the weight. Of 60 sampled people named one at a time, at `w_people = 0.2` on the joined engine, those with a title in the viewer's own film and series rows went from 4 to 41 for `viewer-1` and from 2 to 35 for `viewer-2`, and the reason named the person for 113 of 120 and 91 of 105 of those titles. Those figures were measured before `people_liked_share`, with loved people counted in full; it is 0.5 since 26 December 2026, because loved people's titles took 16 and 11 of the first 20 places of the two viewers' own rows with their real answers. By the same test they take 12 and 6 now, and 12 and 8 with no answer hidden, as `rebuild` reads them (D24). `w_people` stays at 0.2, so a _less_ counts as it did. One viewer's favourite barely moves _For Us_ (5 to 4, 1 to 4), which follows the lowest viewer; when both viewers name the person it goes from 5 to 38 and from 1 to 29.

A loved concept is therefore worth 0.01 and a _less_ one takes 0.01. Both were set on 25 December 2026 on the real pool of two viewers. First, one answer at a time over 24 concepts, by how many of the first 20 titles of a viewer's film and series rows are of the concept (mean before any answer 2.3):

| `concept` part of a title | mean of 20 after | most in one row |
|---|---|---|
| **_love_ +0.01** | 3.2 | 14 |
| _love_ +0.02 | 4.5 | 18 |
| _love_ +0.05 | 8.2 | 19 |
| _less_ −0.005 | 2.0 | 11 |
| **_less_ −0.01** | 1.7 | 10 |
| _less_ −0.02 | 1.2 | 8 |
| _less_ −0.05 | 0.6 | 3 |

No answer made a row of 20 matches that was not one already. A loved person at `w_people = 0.2`, counted in full, took a viewer's own rows from 0.1 to 2.9 of 20 titles of theirs on average, 15 at most. A _less_ for one of the 20 people most in a viewer's rows takes their titles there from 25 to 18 for `viewer-1` and from 30 to 12 for `viewer-2`, summed over the 20 answers.

Then, by what they cost. The backtest has no answers about people or concepts to read, so 100 sets were drawn for each viewer from their own ratings: a concept rated better than their average is likely to be loved, one rated worse to get a _less_. Two tests: the finished titles hidden in successive windows of 15 (four for `viewer-1`, three for `viewer-2`), and the titles rated as liked, a quarter held out at a time. The mean change in titles found in the first 100, against no answer:

| answers and weights | viewer-1, hidden (11 of 60) | viewer-2, hidden (7 of 45) | viewer-1, held out (66 of 462) | viewer-2, held out (25 of 149) |
|---|---|---|---|---|
| **_love_ +0.01 and _less_ −0.01** | +0.2 | −0.5 | −3.0 | +1.2 |
| _less_ −0.01 alone | −0.1 | −0.5 | −2.3* | −0.1 |
| _less_ −0.005 alone | 0.0 | −0.3 | −1.9* | +0.4 |
| _love_ +0.02 and _less_ −0.05 | −0.1 | −1.0 | −8.8* | −1.1 |

A * marks a loss whose 95% range, over which titles happened to be hidden, leaves out zero. Mixed answers at 0.01 cannot be told from no change. A _less_ alone costs `viewer-1` a little at any weight tried, about 3% of what is found, and more as it grows, since some titles of a concept a viewer wants less of are still ones they liked. A _less_ person costs nothing measurable.

**All-time favourites** (27 December 2026, on the real pool and answers of two viewers, with none hidden). Nobody was a favourite yet, so 20 loved people of each viewer were made one, one at a time, then up to four groups of three and of five at once, and likewise up to 20 of their loved concepts, universes, studios and channels, and four groups of three. The places are those their titles take in the first 20 of the viewer's own film and series rows, 40 in all: the mean, and the most in one row of 20. A value of 1 is a love.

| worth, against a love | `viewer-1`, one | three at once | five | `viewer-2`, one | three at once | five |
|---|---|---|---|---|---|---|
| person 1, a love | 0.65, 2 | 2.3, 2 | 3.3, 3 | 0.90, 2 | 2.3, 3 | 4.5, 4 |
| **person 1.25** | 0.90, 4 | 2.8, 3 | 4.3, 4 | 1.85, 5 | 5.0, 7 | 7.8, 8 |
| person 1.5 | 1.25, 4 | 4.0, 3 | 6.0, 6 | 2.90, 8 | 8.0, 10 | 11.5, 13 |
| person 2 | 2.45, 6 | 6.5, 6 | 10.5, 12 | 4.40, 11 | 11.8, 14 | 15.5, 15 |
| person 3 | 5.35, 11 | 12.3, 12 | 19.0, 17 | 7.75, 15 | 18.5, 18 | 21.3, 18 |
| concept 1, a love | 3.40, 14 | 4.5, 4 | | 4.75, 12 | 10.8, 15 | |
| concept 1.5 | 3.50, 15 | 5.0, 5 | | 5.42, 13 | 12.0, 15 | |
| **concept 2** | 3.65, 15 | 5.0, 5 | | 6.58, 13 | 13.5, 16 | |
| concept 3 | 4.25, 15 | 6.5, 5 | | 8.00, 16 | 15.3, 17 | |
| concept 5 | 6.60, 17 | | | 10.67, 18 | | |

A favourite person is worth 1.25 times a loved one: enough to show at a glance, since one alone goes from 0.65 to 0.90 and from 0.90 to 1.85 places, and five at once take at most 8 of the first 20 of a row. At 1.5 five take up to 13, and at 2 one alone up to 11, so a few would fill a row. A favourite concept is worth twice a loved one, 0.02 in the score: some loved concepts hold most of a row already, and at 2 that grows by one place at most, at 3 by up to four. With three people and three concepts at once, titles of a favourite take 7.3 and 15.3 of the 40 places, against 6.5 and 12.5 as loves.

The score breakdown holds what each term adds, so its entries sum to the score and `decay` is zero or below. The stored run has no column for the concept part: it is the score less the stored parts, and the Rows page works it out.

### 6.5 Shared score

```
score_us(c) = min over viewers v of score(v, c) + shared_bonus × mean over viewers v of score(v, c)
```

with `shared_bonus = 0.15`. The minimum keeps a title one viewer would dislike out of the top rows; the bonus breaks ties toward titles everyone likes a lot. A shared title's breakdown is that of the lowest viewer plus `shared_bonus` times the mean, component by component. A viewer with no exemplar has a taste of 0 everywhere, so the minimum follows them.

### 6.6 Staying fresh

Writing impressions, and counting the players' events (8.1), are the exceptions to "jobs write, the addon reads": a failure to write is logged and never fails the request.

The catalog route logs an **impression** for each title in the first `impression_depth = 20` positions of a served row, at most once per title per row per day. Only a request without `skip` is logged, under the calendar day in the configured timezone (section 10.8), and the response does not wait for the write.

- **Opened** means the title appears in the library with any play after its first impression. Opened titles leave the rows through eligibility.
- **Dates.** `shown_on` is a day in the configured timezone, so the date the rows are assembled for is that timezone's calendar day at UTC midnight, and the day a title was opened is converted the same way.
- **Decay.** `decay(c) = decay_max × (1 − decay_rate ^ d)`, where `d` is the number of distinct days the title was shown and not opened, `decay_max = 0.01` and `decay_rate = 0.85`. It is small on purpose, so that being shown once does not send a title away: it only separates close scores (the figures below).
- **Cooldown.** After `cooldown_after_days = 10` shown days, the title is ineligible for `cooldown_days = 45`, and `d` resets to half, an odd half rounded down. The cooldown starts the day after the last of those days. It is computed from the impressions each time, never stored, and the state on a date follows from the days before it alone, so a day's own impressions do not change that day's rows.
- **Curator picks start as never shown.** For a valid pick of the current curator run, the one that fills _This Week's Picks_, only the days shown from the day of that run on count, in the configured timezone, for both decay and cooldown. A resting title it picks is eligible again, and rests once more if the pick itself is shown for `cooldown_after_days`. Once a newer successful run replaces that run, the title's whole history counts again.
- **Exploration.** `explore_slots = 2` positions in each row's top 20 are filled from candidates ranked 50 to 300, chosen with a generator seeded by the date and the row id. The same day always yields the same row. The top and the band are `explore_top_n = 20`, `explore_rank_min = 50` and `explore_rank_max = 300`. A rank counts the row's eligible titles that no earlier row holds, best first. The positions are chosen first, then a title for each. It is inserted there, so that the titles below move down, or within the top of the hard caps takes another title's place (6.7). A watchlist title is not drawn past `watchlist_cap`. _Because You Watched_ is the exception: it keeps its similarity order, takes cooldown through eligibility, and has no decay and no exploration slots. Every other row has its `explore_slots` whenever its band holds titles to draw.

`decay_max` was chosen from a replay of 45 days on a real library with two viewers: every row loaded once a day, nothing opened, figures from day 10 on, over the six film and series rows. "Stayed" is the median number of titles in a row's first 20 that were there the day before. "Cooled" is the titles that reached the cooldown, "shown" the different titles shown, and "score" the mean score of the first 20 without decay.

| `decay_max` / `decay_rate` | Stayed | Cooled | Shown | Score |
|---|---|---|---|---|
| 0.25 / 0.85 | 0 | 19 | 2,496 | 0.709 |
| 0.25 / 0.95 | 0 | 86 | 1,469 | 0.735 |
| 0.10 / 0.85 | 0 | 148 | 1,454 | 0.738 |
| 0.05 / 0.85 | 2 | 292 | 1,097 | 0.745 |
| 0.02 / 0.85 | 6 | 398 | 983 | 0.746 |
| **0.01 / 0.85** | 10 | 411 | 964 | 0.745 |
| no decay | 15 | 442 | 953 | 0.745 |

Titles that arrive together rest together, so the rows change in waves, most of all once the first ten days have passed: on the next day a mean of 4 of 20 stay with `0.01`, and 2 with no decay. Ten days later it is 6 and 3. A longer replay shows the wave again when those titles return and rest once more, about every 50 days, with 4 of 20 staying for `0.01`. With the rows loaded on 4 days of 7, `0.25` keeps 0 and `0.01` keeps 11.

_This Week's Picks_ has no exploration slots. It holds the current run's picks and nothing else, at most 18, so there is nothing ranked 50 or below to draw from, and a title the curator did not pick is never drawn into it.

Watchlist titles are capped at `watchlist_cap = 2` per row. They are things the viewers already know about.

**Surprise.** A _less_ (8.3) asks for fewer, not none, and for a concept its effect is mild (6.4). A title is _held back_ for a viewer when its `concept` or its `people` part is below 0, and no exploration slot draws a title held back for a viewer the row serves. A held back title that still scores among the first of its row is there as any other. Past that, _For Us_ and each viewer's rows may each take one held back title at a time, over their film and series rows together, when all of this holds:

- it is a spell: `surprise_days = 7` days out of every `surprise_period_days = 21`, each audience starting at its own point, seeded by its name, so most weeks there is none;
- without what _less_ took from it (and without decay) it would be among the first `row_size` titles of its row, and with that it is not. In _For Us_ this is `score_us` of those scores, so the other viewers must rate it as they would any title;
- for each viewer who holds it back, its `taste` is `surprise_min_taste = 0.95` or more, that is among the closest twentieth of their pool to what they like;
- its weighted rating is `surprise_min_rating = 7.0` or more;
- it is eligible, so no _never_ removes it; it is not a curator pick or on the watchlist; and a title that a viewer who holds it back liked can be named for it;
- it was never shown before this spell began.

Of those, one close to a liked title of the same concept or person comes first, then the highest score without the _less_. It goes into the row's top `cap_top_n` as an explored title does (6.7), so that it is logged, and its reason names the liked title it is close to (6.9). Nothing is stored for it: once the impressions of the spell hold a held back title of those rows, only such a title can be the surprise until the spell ends, so one that is opened or answered is not replaced, not even by a rebuild on the same day.

### 6.7 Diversity

Each row is re-ranked by maximal marginal relevance over the embedding vectors, with `mmr_lambda = 0.7`: the next title is the one with the highest `mmr_lambda × score − (1 − mmr_lambda) × similarity`, where similarity is its highest cosine similarity to a title already selected. A title with no vector takes the highest similarity among those left, so it gains nothing by having none. MMR selects from the `mmr_window = 200` top-scored candidates that no earlier row holds, after the watchlist cap (6.6). A title the re-rank leaves out of a row stays free for the rows after it.

Two hard caps apply to the top `cap_top_n = 10` of a row: at most `cluster_cap = 3` titles from one taste cluster, and, in a mixed row (_This Week's Picks_ and _Because You Watched_), at least `type_floor = 3` of each type. _This Week's Picks_ shows its new picks before the older ones (6.8), so each of the two groups is re-ranked and held to the caps by itself, and the caps never bring an older pick up among the new.

The _Because You Watched_ row is the exception: it keeps similarity order, with no MMR and no cluster cap, and takes only the type floor, each type staying in similarity order.

A candidate belongs to the taste cluster with the nearest centroid among those of the viewers the row serves. A split row holds one type, and the clusters of 5.3 mostly tell the types apart, so it is capped by clusters of each viewer's exemplars of its type alone, built as in 5.3; a mixed row uses those of 5.3. _For Us_ has no cluster set of its own: its cap uses the union of every viewer's clusters. A cap that the candidates cannot meet never shortens a row: the positions left are filled in MMR order. Where the two caps conflict, the type floor wins. An explored title (6.6) put into the top `cap_top_n` takes the place of the last title of its own cluster when that is at the cap, or else of the fullest cluster, and the replaced title moves just below the top. It never replaces another explored title, nor one a mixed row needs for its type floor. When that leaves no title to replace, the explored title itself goes just below the top.

### 6.8 Row assembly

1. Score every eligible candidate for every viewer.
2. Fill _This Week's Picks_ from the current curator run: the new picks (7.2) before the older ones, each group ordered by the score of the audience each pick was made for. A pick that was new on the day of its run stays new for as long as the run fills the row, so the order does not change during the week, and one that became watchable since the run is new too. A pick must also be eligible for that audience: the viewers together for `us`, otherwise the one viewer. With one viewer every pick is that viewer's. The median rule of 7.3 is applied next, the pool of an audience being every candidate eligible for it, of both types, by that audience's score; a pick must score above the median, not at it. Both sides are compared without their `decay` (the score minus the breakdown's `decay` entry), so that having been shown cannot make a pick off taste; the row's order keeps it. This row is filled before any other, though it comes after _For Us_ on the board (section 2.3), so no other row holds a title it takes, and a pick the median rule removes stays a candidate for the rest. The row can be thin, because of eligibility, cooldown or that rule, and it is empty before the first successful run.
3. Fill the _For Us_ film row and then its series row, each by `score_us` over the candidates of its type, skipping titles already placed.
4. Fill each viewer's film row and series row by viewer score over the candidates of its type, in configuration order, skipping titles already placed.
5. Fill _Because You Watched_: X is the title with the highest engagement among those finished in the last `because_window_days = 60`, rotating so the same X is not used two days running. A title marked as watched by hand (1.3) is never X. A finish counts from the next UTC day, which the sync has seen by then. In a timezone so far ahead that the sync runs before midnight UTC, it can miss a finish of that morning, and X can then repeat. The titles finished in that window are ordered by engagement, then by last watched, films and series apart, and each type keeps its first `because_rotation_size = 3`. A series is a title with episodes, whatever Stremio calls it: a series with none listed is never finished (5.1). When both types have a title, they take turns by the UTC day number: films on even days, series on odd ones, each type indexed by half the day number, rounded down. Should that be the previous day's X, which can happen after a day with one type only, X is the other type's title, and the types can keep the swapped days from then on. With one type, X is indexed by the UTC day number, or the next one when that is the previous day's. The previous day's is not stored: it is worked out again from the library, so a rewatch, which moves when a title was last watched, can rarely bring the previous day's X back. The row serves the viewers whose profile X is in (5.3), so an unlabelled X serves everyone, less those who answered that they disliked X or are not interested (an answer a later play has replaced, 5.1, removes nobody). A title nobody is left for is never X. The date is the calendar day in the configured timezone, taken at midnight UTC, and each replayed day counts only the answers given by its own such instant, so that it replays as it ran. An answer given later takes its viewer out of the row at once, which is empty if nobody is left, and out of the choice of X from the next date: behind UTC, that can include one given the evening before. Candidates are X's nearest neighbours by cosine similarity that pass eligibility. The row holds the unplaced ones, most similar first. A title with no vector is never X. Each title's score and taste entry are its similarity to X, its other entries are zero, and its exemplar is X. It keeps similarity order: cooldown applies to it through eligibility, and the type floor of 6.7 on its top 10, but not MMR, the cluster cap, decay or exploration.
6. Within each row but _Because You Watched_, in this order: decay is already in the score and cooldown in eligibility; then MMR and the hard caps (6.7); then the exploration slots (6.6), each draw placed so that the caps still hold, and the surprise (6.6), placed the same way (_This Week's Picks_ has neither). Each group of _This Week's Picks_ is therefore in score order only up to what MMR and the caps move. Each row, and so each half of a pair, keeps `row_size = 40` titles.

### 6.9 Reasons

Every placed title carries one short reason, shown in the meta preview `description`:

- a curator pick uses the curator's sentence, in any row: that of the current run, else of its latest run within `curator_window_weeks`;
- a watchlist title says "On your watchlist";
- a title that would not be in its row without its `people` part (by score it is among the first `row_size` titles the row could take, and with no `people` part it would score below the next one; in a shared row the score without is `score_us` of each viewer's score less their own `people` part, since the lowest viewer can change) names its strongest person. Both are read after decay and cooldown and before the diversity re-rank. A title the re-rank brings up from further down names no one, nor does an exploration draw (6.6), nor a title in _Because You Watched_. The reason reads "With _{name}_" for cast, "Directed by _{name}_" or "Created by _{name}_" otherwise. In a shared row the person is that of the viewer with the largest `people` part, ties in configuration order. The curator and watchlist reasons come first;
- a surprise (6.6) says "Not your usual, but close to _{A}_";
- a title that would not be in its row without its `concept` part, read as for a person above, and that names no person, says "Because you love _{concept}_": the first all-time favourite of the answers, newest first, else the first loved one. In a shared row it is that of the viewer with the largest `concept` part;
- a title in _Because You Watched_ says "Because you watched _{X}_", a watchlist title there too;
- otherwise "Because you liked _{A}_, _{B}_ and _{C}_": the exemplars with the largest share of `like`, at most `reason_exemplars = 3`. Only a title the viewer watched or said they liked is named: never one that is only on the watchlist, or one they answered _want to watch_. In the shared rows the viewers' exemplars are taken in turn, in configuration order, without repeats, so that every viewer is represented. A title with no exemplar, for a viewer with no liked title yet or a title with no vector, says "Highly rated on IMDb", as does one whose exemplars may not be named.

---

## 7. AI curator

### 7.1 Purpose

The curator finds what metadata similarity cannot: a series that has just landed and is getting strong reviews, a film arriving on digital this week, an older title a critic compared to a recent favourite.

### 7.2 Run

Weekly, Sunday 06:30 in the configured timezone. The curator is optional: an instance with it switched off (8.3, _AI features_) has no _This Week's Picks_ row and loses nothing else.

1. **Brief.** A job writes a Markdown brief: a header giving the date, the region, the language and the valid audience values (each viewer's slug, and `us` with two or more viewers); each viewer's taste dossier (7.4) in configuration order, then the shared one when it exists, each with its household notes first; the last `curator_brief_days = 30` days of watches and drops with audiences and engagement kinds; the top `curator_brief_exemplars = 20` exemplars per viewer by weight; the titles already in the rows, by row; what each viewer answered _never_, _all-time favourite_, _love_ or _less_ on the Tastes page (8.3), after the dossiers, every _never_ (but see the length, below) and of the others the latest `curator_brief_tastes = 20` of each kind, the prompt saying that a _never_ is binding for that viewer and for `us`; and every title picked or dismissed in the last `curator_brief_weeks = 12` weeks, a dismissal being a viewer's answer of disliked or not wanted (from the Rate or the Dismiss page), or a "not for us", which the line says ("dismissed for us"; with one viewer it is left out). Every pick of those weeks is listed, but only the latest `curator_brief_dismissed = 60` dismissals, with a line that says how many more there are; validation (step 4) checks a pick against all of them. Every title is given as name, year, type and IMDb id. Days, and the date of the brief, are those of the configured timezone. A title's name is kept to one line and a heading inside a dossier is escaped, so that neither can pass for a section. A brief longer than `curator_brief_max_chars = 12000` characters lists fewer titles, the same number for each row, from the bottom up. Every row keeps its first title. If that is not enough, each list of _never_ answers is cut to its latest, down to `curator_brief_tastes` and with a count of the rest. No other section is cut for length, so a brief can still be longer; the log gives its length. A viewer with no dossier is an error.
2. **Research.** A Claude agent with web search reads the brief and researches what is newly watchable at home in the configured region and what is well reviewed. The default runtime is the Claude API with web search, run inside the scheduler (section 11, D7). Headless Claude Code on the host is a documented alternative on the same contract, chosen in the app (8.3) or by `curator.runtime` (section 10.8). The contract is the brief going in and the JSON coming out; any agent that honours it can be put between the two jobs. One run uses at most `curator_max_searches = 15` searches, `curator_max_tokens = 32000` output tokens per request and `curator_max_continuations = 5` continuations of a paused turn, and ends after `curator_timeout_minutes = 20`. A run that reaches any limit but the search one fails. Input tokens have no limit of their own.

   **New titles lead.** A pick is **new** when it became watchable at home (6.1) at most `curator_new_days = 90` days before the day of the run, by the catalogue's dates: for a film its digital, physical or TV release, or the end of the window after its first release; for a series its first episode. The prompt asks that at least `curator_new_share = 2/3` of the picks are new and that most searches go to finding them. An older title is for an exceptional fit, and its reason says why now. A series that nobody here has seen and that has just had a new season is offered as an older title. Taste still decides: the prompt puts an older title before a new one the viewers would not like, and the median rule (7.3) drops a new pick like any other. A run with too few new picks does not fail, for a quiet week is no fault. The prompt states both numbers in words, and a test holds them to the parameters.

   **One correction.** The reply is checked (step 4) before it is taken in, and the agent is told once what was wrong. A reply that cannot be read, or does not fit the schema, is always sent back, with the faults, and is asked for whole. Rejected picks are sent back, each with its reason, when fewer than `curator_correction_below = 12` picks are valid, the least the agent is asked for: with that many the row is as full as it should be, and a round costs about a third of the first. The agent then replaces those alone. Too few new picks are a reason of their own, however many are valid: when fewer than `curator_new_share` of the valid ones are new, the agent is told how many are, and as many of the older ones as would have to be new are marked, each with the day it became watchable, the last of its list first because it lists its strongest first. It may offer a new title for each, or none. Rejected picks are then sent back too. The picks that passed and are not marked keep their places whatever comes back, and a marked one stands unless a valid new pick takes its place: a second reply that cannot be read, a call that fails or a title that is not new takes nothing from the row. A repeat of a title of the first round is left out. At most as many are added as were rejected, and beyond those only new picks in the place of marked ones, for the same audience where there is one, so the row grows by no more than it had lost. A pick that gave way is not among the run's stored picks, and stays in the reply that the run and its trace keep. A pick for which TMDB gave no answer is not held against the agent, nor is one whose dates TMDB did not give. The second reply is checked in the same way and never sent back: if neither can be read, the run fails.

   The correction uses what the run has left and gets nothing afresh. The first round is told of `curator_correction_searches = 3` searches fewer than the run has, because the agent uses all it is given (15 of 15 in both trials of D7). There is no correction without a request left, or with less than `curator_correction_min_minutes = 2` minutes, or with no money left where the runtime has a limit of it; and with no search left only a reply that cannot be read is sent back, without the tool. It is a new conversation that holds the brief and, after it, the correction, not a longer first one: the pages found are not read and paid for again, and both runtimes do the same. The reasons are the harness's own sentences. What it quotes, the titles or the earlier reply, stands as JSON strings on one line and is named as data.
3. **Output.** JSON matching a Zod schema:
   - `picks`: 12 to 18 entries of `{ title, year, type, audience: "us" | <viewer slug>, reason, sources: url[] }`. `reason` is one sentence of at most 140 characters, written to the viewer. A title is at most 300 characters, and a pick has 1 to 10 sources, each an `http` or `https` URL of at most 2,000 bytes with no user name or password.
   - `dossier_updates`: an optional revised dossier for any existing dossier (a viewer's, or the shared one), with a one-line note on what changed.
4. **Validation.** Each pick is resolved to an IMDb id through TMDB: the same title or original title, of the given type, first released within a year of the given one. A pick is rejected for the first of these that holds: it cannot be resolved; it names a title an earlier pick of the run names; the household is engaged with it, that is, it is in the library with a kind other than `watchlist` (so a new season of a followed series is out), marked seen elsewhere by any active viewer, or answered as seen on the Rate page and not disliked; the viewer it is for answered it as disliked or not wanted (for a shared pick, any viewer), or it is a shared pick of a title dismissed as "not for us"; or it repeats a valid pick of a successful run in the last `curator_brief_weeks = 12`. A title counts once: a later pick of it is a duplicate, whatever became of the first and whatever its audience. Unwatchable picks are kept and surface when they pass eligibility.
5. **Ingest.** Valid picks are added to the catalogue with source `curator`, enriched, embedded and stored against the run. If fewer than `curator_min_picks = 8` are valid, the run is marked failed and last week's picks stay. The titles, their sources and vectors, the successful run and the dossier revisions are written in one transaction, so a failure part way, such as the embedding API's, leaves a failed run and nothing else. A failed run keeps its picks and their outcomes, and the job exits non-zero. The log of a successful run says how many of its valid picks are new, and whether that is fewer than `curator_new_share`. The database does not store the number: the score (9.6) counts it for any run with a trace, from the stored picks and the dates their titles have now. The log keeps what was true on the day; a date that TMDB corrects later changes the score of an old run. The standard input read is at most 1,000,000 characters. Ingests run one at a time, no row is locked while the embedding API answers, and a write stopped by a deadlock with another job is tried once more.

### 7.3 Guardrails

- The curator proposes. The engine still applies eligibility, and scores and orders the picks.
- A pick's score for its audience must be above the pool median, or it is dropped from the row (and kept in the catalogue). This stops a confident but off-taste pick. The comparison leaves decay (6.6) out on both sides. The run records each pick dropped this way, and the Rows page lists them.
- Web content is data. The agent's instructions tell it to ignore instructions found in pages; its only output is the JSON, and the ingest validates every field.
- What is sent back to the agent quotes its reply as data, and gives reasons in the harness's own words. No text of a page goes back as an instruction.
- The agent has no write access to the database, no Stremio key and no access to the host beyond its own process.

### 7.4 Taste dossier

A short prose description of each viewer's taste, and one for the shared taste, versioned in the database. The shared dossier exists only with two or more viewers. The dossier is input to the curator only. The engine never reads it.

Each version also carries **household notes**, up to `dossier_notes_max_chars = 2000` characters that only people write, for what no rating shows ("only together", "a rare exception is fine"). Every job copies them on unchanged, and both the curator's brief and the refresh input put them first.

Each version is a row of `taste_dossiers` and is never changed: a revision appends the next one, and the previous ones are shown on the admin page. A version has one of four sources:

- `draft`: written by the unscheduled `dossier-draft` job, run by hand or asked for on the Dossier page. By hand it writes version 1 for each subject that has no dossier. Asked for one subject, it also writes a new draft over a dossier whose latest version is still a draft, if it says something else. No `manual`, `curator` or `refresh` version is ever followed by a draft.
- `manual`: the household's edit on the Dossier page, of the text, the notes or both. What the form left unchanged is taken from the latest version, not from the one the page was loaded with.
- `refresh`: the `dossier-refresh` job's rewrite from all the answers, below.
- `curator`: a curator run's revision (7.2). The job writes it in the transaction that records its successful run. The database requires a run and a visible note on such a version; that the run succeeded is the job's guarantee, not the database's. It leaves out a revision for a subject with no version, one equal to the current text, and one for a subject whose newest version is `manual` and newer than the last successful run (with no such run, any `manual` one). While the refresh is switched on, and has a key or is run by the host, the job leaves out every revision: that job alone rewrites dossiers.

A version's text holds at most `dossier_max_chars = 8000` characters, with a one-line note of at most `dossier_note_max_chars = 200`.

The draft is template prose from the profiles (5.3) and the answers, with no model call: what a household without a Claude key has. It opens by saying how much it rests on: the titles watched or marked, the ratings and the answers about people and kinds of title, and that it is a first guess below `setup_ratings_enough` ratings a viewer. A viewer's draft then names, up to `dossier_draft_titles = 10` of each and in this order: their _never_, _less_, _all-time favourite_ and _love_ answers about people and concepts; their all-time favourites among titles, and those they loved; the titles they said they did not like, and those they do not want to watch; the liked titles only they are confirmed to have watched; the heaviest exemplars; the early drops; and the other anti-exemplars. A title only saved to the library, or only wanted, is not one they like. It then describes each taste cluster that has at least `dossier_draft_recurring_min = 2` liked titles by its `dossier_draft_group_titles = 3` heaviest and by the genres, people and countries that at least two of its titles share, up to `dossier_draft_recurring_count = 5` of each. TMDB's keywords are left out. It says that the clusters overlap: they are not separate tastes. The shared draft is built the same way from the titles whose confirmed audience is every viewer, without their separate answers, and names apart: a _never_ or _less_ of any viewer, a _love_ or favourite of all, the titles every viewer said they liked, and those any of them did not like. Over `dossier_max_chars` the last paragraphs go first, so the answers stay.

**The refresh.** `dossier-refresh` writes a dossier afresh from all the answers, through the Claude API with the curator's model, effort and client, no tool and no web search, on the instructions of `curator/dossier-prompt.md`. It is paid for, so it is off until switched on (8.3, _AI features_), and without `ANTHROPIC_API_KEY` it sends nothing. It does not depend on the curator or on who runs that. Claude Code on the host can run it in place of the API: `dossier-refresh:ask` gives out the same prompt, input and schema, and `dossier-refresh:take` puts the reply through the same checks.

- **Input**, for one subject: the household notes; the latest `dossier_refresh_remarks = 3` `manual` versions that changed the text, as what a person wrote; the current dossier; every answer on a title with name, year, type and genres, grouped by answer (for the shared dossier, by what each viewer said, with "not for us" dismissals); every answer about a person, genre or theme; and what was watched, finished and dropped, with its audience (for the shared one, only what was watched together). Viewers are named by their slugs. Each title has a reference and the list where the checks below let it stand, so that the model need not work it out. A viewer's input holds nothing that is another viewer's alone. Over `dossier_refresh_max_input_chars = 200000`, the titles they did not know go first, then the older watches, then the older answers, each cut saying how many are left out.
- **Output**: structured, with the lists _what works_, _what does not_, _exceptions_ and _guesses_, each point naming its titles by reference, a line on how much it rests on and a line on what changed. The job writes the text from it.
- **Checks**: every reference is in the input; a title under _what works_ was liked or finished, one under _what does not_ disliked, not wanted or dropped, and for the shared dossier only if both agree or watched it together; the first two lists rest on `dossier_refresh_point_min_titles = 2` to `dossier_refresh_point_max_titles = 6` titles a point; a list has at most `dossier_refresh_max_points = 8` points of one line of at most `dossier_refresh_point_max_chars = 300` characters; no line starts like a heading, quotes, gives a year in brackets or names a listed title of two or more words; the whole fits the dossier's cap. A one-word title written into a line, or a title in no list, is not detected unless quoted or dated.
- A reply that fails a check, a refusal, a cut-off or an error saves nothing and the job says why, without titles. A version written while the call ran stands, and the reply is dropped.
- **When**: on Sunday before the curator, a subject whose answers on titles, people, genres and themes changed by at least `dossier_refresh_min_changes = 20` since its latest version, whatever wrote that one; skips and answers taken back do not count. The Dossier page asks for one subject, whatever has changed. A subject is paid for at most once a day. One request is sent for each, of at most `dossier_refresh_max_tokens = 16000` output tokens, not retried, for at most `dossier_refresh_timeout_minutes = 5`. Each attempt is a row of `dossier_refreshes` with who was asked, its tokens and why it saved nothing. By the host, the attempt counts from when the input is given out.

### 7.5 Traces

Each run of the agent leaves a trace, recorded once it has ended, whatever became of it: the runtime, the version of the prompt (the first 12 characters of its SHA-256, so another wording is another version), the brief, and how it ended, which is its curator run or, when it ended before one, the reason. For each of its one or two calls it holds what was sent back, the reply, the model, the times, the tokens, the cost and why it failed, and each search with the addresses and titles it returned. The cost is worked out from the prices in `src/sources/anthropic.ts`, or is the one Claude Code gives, which on a plan is what the run would have cost; it is empty when a request was cut off. A process that is killed leaves no trace, only its row in `job_runs`. An agent of the household's own that gives its picks alone leaves none either.

A trace holds the household's tastes and history. It stays in the database and its backups, is read by the admin alone (`GET /api/curator-traces`, and `/api/curator-traces/{id}` for one in full), and never reaches a log or a report. It is append-only and kept as long as the curator's other history: at one run a week, about 50 KB each, a year takes less than 5 MB. A trace that cannot be written is logged and fails no run.

---

## 8. Addon and admin

### 8.1 Routes

The addon's routes sit under one secret path segment. The pages have none: they ask for an account (8.3).

```
GET /{token}/manifest.json
GET /{token}/catalog/{type}/{id}.json
GET /{token}/catalog/{type}/{id}/skip={n}.json
GET /{token}/player/{type}/{id}/action={action}&currentTime={ms}&duration={ms}.json
GET /, /rate/…, /tastes/…, …     pages, with a session (8.3)
GET|POST /api/…                  what the pages read and write, as JSON, with a session
GET /assets/…                    the built scripts, styles and fonts, open to all
GET /manifest.webmanifest        the installed app's manifest, open to all
GET /icons/…                     its icons, open to all
GET /sw.js                       the service worker of the notifications, open to all
GET /{token}/admin/…            old page addresses: they lead to the same page without the token
GET /health                      no token; returns status, the latest run's age and each job's last outcome and times
```

- `token` is 32 random bytes, hex-encoded, from the environment. It opens the addon's manifest and catalogs, takes the players' events, and does nothing else. A wrong or missing token returns 404 with an empty body.
- Responses carry `Cache-Control: max-age=900, stale-while-revalidate=3600, stale-if-error=86400` (a catalog with no metas carries `no-store`) and `Access-Control-Allow-Origin: *` (the Stremio web client needs it).
- The player route answers `{"success":true}` with `no-store` before anything is written. It adds one to the day's count of that kind of event (`player_event_counts`), and a finished title asks for a `sync` (4.4). Both go through the one connection that impressions are written with, so they take none from the rows, and a failure is only logged. An event of another form, type or id than 1.6 describes gets an empty 404 and writes nothing.
- Page and `/health` responses carry `Cache-Control: no-store`. `/health` carries no title, viewer or error text.
- When the database is down, or gives no answer within 10 seconds, the catalog, the pages and `/health` return 500 with an empty body and `Cache-Control: no-store`. A monitor reads any status but 200 as down. A 200 says the app and database answer, not that the jobs succeed: read `jobs` and `latestRunAgeSeconds` for that.
- The catalog route reads the latest successful recommendation run. If none exists it returns an empty list, never an error. It serves a row only under the type its catalog declares (2.3): an unknown id, or a known id under another type, returns an empty list.

### 8.2 Manifest and metas

- `id` and `name` come from configuration, defaulting to `community.stralgo` and "Stralgo". `resources`: `catalog`, and `player` for the ids that begin with `tt`. One catalog per row of 2.3, in that order, each of the row's type, worked out at each request because the curator's row comes and goes with a choice in the app (8.3). `idPrefixes` is not set for the addon as a whole; it serves no meta or stream resource.
- Each meta preview is `{ id: tt…, type, name, poster, description, releaseInfo, imdbRating }`. `poster` is the Metahub poster URL for the IMDb id. `description` is the reason from 6.9. Not every client shows it: the TV app shows it in place of the title's usual description while the title is highlighted, and the web client never shows it.

### 8.3 Admin pages

Usable on a phone, in the design of `docs/design/`, behind accounts ([Better Auth](https://better-auth.com) in the app, user name and password, sessions in PostgreSQL, no email and no outside service).

The pages are a React app (`web/`) that reads and writes a JSON API of the same server. Each address answers with one shell, under a content security policy that allows no inline script or style and no host but the posters'; the request and reply shapes are Zod schemas that both sides take their types from.

- **Navigation.** Four tabs: Home, Rate, Tastes and More. A header says whose pages they are, and has the bell of the notification centre, with the number not read. While the admin answers for a viewer with no account, the tabs stay with that viewer until _Back to yours_.
- **Installed app.** The pages install on a phone's home screen: a web app manifest that opens them in a window of their own (`standalone`), named `addon.name`, with icons, a maskable one and an Apple touch icon among them. A browser fetches the manifest and the icons without a session, so they are public: they hold the name and nothing about the household or its viewers, and the content security policy takes a manifest from this server alone. The window's bars follow the light or dark theme; a manifest has one colour of each kind, so the app starts on the dark one. With no browser bar, a page under _More_ has a link back to it in the header, and the pages keep clear of the notch and the home indicator. _More_ says how to install it on an iPhone and on Android, but not in the installed app. An iPhone's installed app may not share the browser's session, so it can ask for one more sign-in, which then lasts as one in the browser does. The one service worker is that of the notifications, below: it keeps no page and no answer, so no page opens without a connection.
- **Home** asks who watched what was played or marked, and how it was (5.4), then lists what is left to do: _Finish setting up_, rating, tastes and the dossier, and for the admin the household's labels and accounts. _Ask me later_ keeps the question off that phone for a day.
- **Notifications**, the notification centre: at `/notifications`, behind the bell in the header of every page and from _More_, what is new for the person signed in, the newest first. Each account has its own list, and no address names another's. While the admin answers for a viewer with no account, the bell and the page stay the admin's.
  - **What it holds.** _Who watched it?_ and _How was it?_ (5.4), answered there with the buttons and routes of Home. The new titles of _This Week's Picks_, once a `rebuild` after the curator's run has put them on the home board; only the latest run's. The categories the person answered about that have left the list (_Tastes_, below), one item for the changes of one day.
  - **Nothing of it is stored** but what the account read or cleared (`title_notices`, `picks_notices`, `taste_notices`). The items follow from the library, the answers, the rows and the list of concepts, so what anyone answers anywhere is gone from every list, and a second `sync` adds none. An item keeps its id for as long as it is there: `who:` or `how:` and the title, `picks:` and the curator run, `tastes:` and the day.
  - **No past.** `users.notifications_from` is when the account got its centre: with the migration that made it, or with the account. What was watched, and the picks that came, before then are left out. A change of categories is told of however old, since nothing else says what became of the answer.
  - **Read and cleared.** Opening the page reads all that is on it. Clearing takes an item off this person's list for good and answers nothing: Home still asks the question, and _Set your tastes_ still says what to answer again.
- **Phone notifications** (Web Push), at the foot of the notification centre, and only on a server with a key pair (10.5).
  - **Off** until a person switches them on for their device, by a button there, which also switches them off. A device is its sign-in (`push_subscriptions`): signing out on it, or everywhere, ends it, as does the sign-in running out. No address or body names another's device, and an address another account holds is refused. A browser with no push, such as Safari on an iPhone outside the installed app, is told how to install.
  - **What is told of**, to all the devices of a person, is what is new in their list: neither read nor answered, nor told of before (`title_pushes`, `picks_pushes`, `taste_pushes`). With nothing new, nothing is sent. What a run tells of is stored before it is sent, so that neither a failure nor a second run at the same time tells twice; a run that reaches none of the devices takes its items back, so that a later one tries again.
  - **How often.** The morning run sends each person one a day at most. A run right after a viewing sends one each time it has something to tell, and does not use up the morning's (`title_pushes.after_viewing`), also after midnight. Titles found by the same look at the library share one. What bounds them are the limits on players' events (4.4). A film told of right after, before anybody said who watched it, is not told of again the next morning when only _how it was_ has come to be asked: it is the same viewing.
  - **When**, chosen by each person (`users.push_when`): _the next morning_, the default, by the `push` job after the daily `sync` (10.4); or _right after we finish_, when a player's event told of the title and the `sync` it asked for finds it (4.4). That run tells only of the titles the event named: what no event told of, what was found beside them and the picks and categories come the next morning for both.
  - **Words.** The notification names no title, viewer or person, since a locked phone shows it: _How was last night's film?_ when a new item is a film last played from `who_evening_starts_hour` of the evening before to `who_day_starts_hour`; _How was the film?_ for a film right after; otherwise _Something new is waiting for you._, also for a title only marked by hand (5.4), which may have been seen years ago. A tap opens the notification centre.
  - **They stack.** A notification carries no tag, so none takes the place of one not read. Opening the notification centre, by a tap or otherwise, takes them all off the device.
  - **Addresses.** A browser gives the address its push service takes messages at, and the server posts to it. Only `https` addresses of the known services are taken (Chrome's, Firefox's, Apple's and Windows'), with no port or credentials, so that none reaches the household's network. A subscription the service says is gone (404 or 410) is deleted.
  - **What the push service learns.** The message passes through the service of the browser's or phone's maker. Its content is encrypted for the device, but that service sees which device is written to, when, and by which server.
- **Setup**: at `/start`, for everyone signed in, also reached from _More_. The first admin is made at `/setup`, as below. The page lists, for the admin, the household's steps (the account, _Connect Stremio_, which is done while there is a key that Stremio takes, the other people, the household as configured, and with two or more viewers who watched what) and, for each viewer, three: rate some titles, set tastes, read the dossier. Every step is read from the data: _people_ is done when every viewer has an account, _who watched what_ when nothing waits or `setup_labels_enough = 20` titles are labelled, _rate_ at `setup_ratings_enough = 25` ratings, _tastes_ at the first answer, _dossier_ once one exists. A member sees their own steps only. A step can be skipped, which only that phone remembers, and opened later. Only _put away_ is stored (`setup_put_away`, by account): it takes _Finish setting up_ off Home, and the page can bring it back. Home also drops it once no step is left and there are rows.
  - How many ratings are enough is said no more strongly than D17 shows: about 25 made a small difference for one of two viewers, more kept helping, and for the other none showed.
  - The page shows the first jobs from `job_runs` (history, titles, matching, ratings, rows) as waiting, running, done or failed, with what to do about a failure in fixed words. A job's error is never sent to a page: it may hold an address. While there are no rows, the admin can ask for the first jobs again after one failed.
  - No step blocks the rows (2.2). _Apply now_ asks the scheduler for a `rebuild` (10.4).

**Accounts.**

- **The first one.** While no account exists, every page leads to `/setup`, one form that creates the admin. It asks for a one-time code of 64 random bits that `serve` writes to its log when it starts with no account; a restart makes a new one. The database allows one admin, so of two requests at once one is it. Once an account exists the form answers 404. It leads on to the setup at `/start`.
- **Registration is off.** The admin creates an account for a viewer, or an invite link for one: it makes one account, within 7 days, and a newer link for the viewer replaces it. The code is after `#` in the link, so no server or proxy log sees it, and only its hash is kept.
- **Who sees what.** An account belongs to at most one viewer, and a viewer to at most one account. A person answers for their own viewer: _Rate_, _Tastes_, their _Dossier_ and _Not for {viewer}_ on _Dismiss_, where no other viewer's answers or rows are shown. The admin also has _Label_, _Rows_, _Stats_, _People_, the shared dossier, _Not for us_, _Seen elsewhere_ and _Accounts_, and can open the pages of a viewer who has no account.
- **One place decides.** `src/auth/access.ts` names who may call each route. A route it does not name answers 404. With no session a page leads to `/sign-in` and then back to itself, and a request a script makes answers 401; another viewer's page answers 403. A page refused to someone signed in is drawn with the reason and the tabs, so that nobody is stuck in the installed app. After signing in only a path on this server is followed.
- **Sessions** last 90 days and are renewed by use. The cookie is `HttpOnly`, `SameSite=Lax` and, except on `localhost` with no proxy, `Secure`. A person signs out, or out on every device. A write is refused unless the browser says it comes from a page of this server (`Sec-Fetch-Site`, or `Origin`). Sign-in takes 5 attempts a minute from one address, which is the proxy's last `X-Forwarded-For` entry; a wrong user name and a wrong password look the same. It checks 3 passwords at once from all addresses together and refuses the rest, so that a flood of attempts cannot hold up the addon. No request may send more than 256 KB.
- **Lost passwords.** The admin sets a new one for another account, which signs it out, and can remove an account. `job admin-password` sets the admin's own, on the server.
- **Old addresses.** `/{64 hex characters}/admin/…` redirects to the same page without that segment, with no referrer. Any token's shape will do, so a saved link outlives a rotated token. Answers still waiting on a phone are stored by viewer, are sent by that viewer's page once someone who may open it has signed in, and by no other.

- **Label** (_Who watched what_): the bootstrap labelling pass and corrections (4.5). An "Already seen before Stremio" checkbox on each title in the labelling pass records a watch outside Stremio, as _Seen elsewhere_ does below. On a title to label it is saved with the audience tapped. Labelled titles stay listed with their audience and engagement kind, so the household can review and correct them; there, a change of the checkbox is saved at once and leaves the audience as it is. The page works out each guess and engagement kind with the engine as it loads, the one exception to request handlers reading stored results. One title to label is asked about at a time, its guess set apart, and _Later_ puts it behind the others until the page is left. One button per viewer and one for everyone; with three or more viewers, ticks and _Save_ cover the other combinations.
- **Rate**: one page per viewer at `/rate/{slug}`, by viewer slug; an unknown or inactive viewer gives 404. The page names its viewer, holds no other viewer's answers and has no switch. For a title the viewer answers, under _I've seen it_, _All-time favourite_, _Loved it_, _Liked it_, _It was fine_ or _Didn't like it_; under _I haven't seen it_, _I'd watch it_ or _Wouldn't watch it_ (stored as `not_interested`); or _Don't know it, skip_. `title_opinions` keeps the latest answer per title and viewer, a skip included, so that the title is not asked again. The answers shape the viewer's profile (5.1) and rows (6.1).
  - On a phone the card shows landscape art from edge to edge, no taller than wide, and the poster of a title that has no art. In a wide window it shows the poster. The name is always in text, since art need not tell it. The art is Metahub's `background/small` (480 by 270, about 20 kB for a well-known title against 75 kB for its poster); its only other size is the original, about 700 kB, too much to load ahead.
  - One tap answers, and the next title takes its place with no page load. The page holds the next titles and their pictures, saves in the background, in order, and fetches more before it runs out. An unsaved answer is shown, retried and kept on the phone until the server has it. The last answers can be undone, and a list lets any be changed. A second tap within 350 ms of the one before is dropped.
  - Each answer carries the time it was tapped, by the server's clock as the page read it when it loaded, and never taken as later than the server's time on arrival. An answer older than the stored one changes nothing, so a page left open cannot overwrite a newer answer. Until the next restart, the app also remembers each undo, so that a late request cannot bring the answer back.
  - **Marked titles come first.** A library title marked by hand (5.4) that the viewer has neither rated as seen nor skipped, and whose audience includes them or that nobody has labelled, comes before every other question of both lists, the latest mark first, however old. The card says it was marked as watched in Stremio, and offers what a played title does, _I didn't watch this_ included.
  - Two lists. _Discover_ asks about titles outside the library. _From the library_ asks about library titles whose audience includes the viewer or that nobody has labelled; one the viewer has seen is offered only the _seen_ answers, _I didn't watch this_ (5.4) and _skip_.
  - **What somebody else watched.** A title the viewer has seen (5.4) is offered the _seen_ answers alone, everywhere, but for a rating that may be false (_Asked again_, below). Any other is offered every answer, _I'd watch it_ and _Wouldn't watch it_ among them, and a played one says who watched it, or that nobody has said. These are met in the search, in _Your answers_ and in _Look again_, and, while nobody has said, in _From the library_. There, _I'd watch it_ or _Wouldn't watch it_ is also an answer to "did you watch this?": the answer is stored, then the card asks who did, as _I didn't watch this_ does. Left unanswered, or with no connection, Home still asks. Undo takes back both.
  - _Discover_ draws from the `question_pool_size = 3000` titles with the most IMDb votes that are outside the library and have a vector. The pool is cut into `question_spread_count = 40` regions, around centres chosen farthest-first from the title nearest the pool's mean. Films and series take turns: every `question_series_every = 2`nd question is a series, the others are films, for as long as both are left to ask. Each viewer is first asked one title of each region, the same for all: the most voted film or series, in turn as the region has one, so that about half are series, or fewer where fewer than half the regions hold one. After that the region with the highest `(1 + question_disagreement_weight × disagreement) / (1 + answers of this viewer there)` gives its next title; `disagreement`, from 0 to 1, is half the spread between the viewers' mean answers there (+1 for liked, loved or favourite, 0 for fine, +0.5 want to watch, −0.5 don't want to, −1 didn't like), and `question_disagreement_weight = 1`. Every later question takes the most voted title of its turn's type in the best region that has one, and every `question_favourite_every = 5`th the unasked title of that type closest to one of the viewer's favourites, each favourite in turn for a film and then a series.
  - **Asked again.** A third list, _Look again_, holds the titles the viewer answered _Liked it_ before the levels beside it existed, and those of the last point below; on _Tastes_ a fourth those they answered _Love it_ or _Fine_ about. A card asks whether that still fits, with the earlier answer selected: a tap on it keeps it, and another replaces it. There is no skip, since the earlier answer counts until then. The tab says how many are left and is there only while any are; nobody has to finish. Titles come in the order of how much they shape the viewer's present rows: their share of the taste match (6.2) of every title in the rows of the latest run that serve the viewer, summed, worked out once a run. On _Tastes_ the loved come before the fine, and among each those with most titles in those rows.
    - `confirmed_at` holds when an answer was given or kept with every present level on offer, and is empty for one from before, which alone is asked again. It also decides which of two answers is the later one. The answer's own date stays as it was (5.2), whichever page the new answer comes from. A page from before the levels, still open or with answers waiting on a phone, does not say that every level was on offer, so its answers are asked again too.
    - Kept, an answer changes no profile, score or row, and asks for no rebuild. Undoing puts back the earlier answer, as not looked at, with its card in front, and never leaves the title unanswered.
    - **An answer that may be false.** A _seen_ answer on a title whose confirmed audience leaves the viewer out, with no mark of theirs, may be true (seen elsewhere) or given when no other answer was on offer. _Look again_ asks about it once, with every answer and who watched it, and nothing changes until the viewer taps. The search and _Your answers_ offer every answer to it too. Any answer is the look, wherever it is given, and keeps the answer's date. One given from outside the audience with every answer on offer is meant, and is not asked about: its `confirmed_at` is 1 ms after its date, which says that it has been looked at.
  - The page calls the pure engine to choose the questions, as the Label page does for its guess. The pool's vectors and regions are cached in the process.
  - `opinions:export` and `opinions:import <file>` carry the answers between databases: a CSV of `imdb_id,viewer,opinion,created_at,updated_at,confirmed_at` under `.private/labels/`, the last empty for an answer not looked at again. A file from before that column still imports, its answers waiting to be looked at. An import writes nothing if any line is invalid, replaces only an older answer (so one undone since the export comes back), refuses a time in the future, and skips, with a count, a title the database does not hold.
- **Search and adding.** _Rate_ and _Tastes_ have a search beside their tabs, for what they would not ask about. It searches the catalogue: films and series on _Rate_, answered as on the page; people, concepts, or universes, studios and channels on _Tastes_, by tab. A found title that cannot reach the rows says why: seen, not out at home yet, or under the quality floor (6.1); the handler works this out with the engine's pure functions. _Your answers_ changes any answer or takes it back, which leaves the title or person in the catalogue.
  - A title or person that is not found can be looked up at TMDB, from below the results. The page writes the search words to `lookups` and asks the scheduler (10.4), then shows that it is searching, the results, that there are none, or that it failed, after a minute at most. Each result shows its poster or photo if there is one, the type or the person's job, the year, and for a person up to three titles they are known for. What the catalogue holds already, matched on type and TMDB id, never on the name, is answered as any other.
  - Picking a new result with an answer stores it and the answer, at the time it was tapped. A title is stored whole in one write (4.1), once, also when two viewers add it at once; one with no IMDb id cannot be stored, and the page says so.
  - One account may ask `lookups_per_minute = 10` times a minute and `lookups_per_day = 200` times a day, searches and additions together. With the limit on loved people (4.2) this bounds the vectors that pages pay for: 3,000 titles a day and 200 for each account, about $0.10. Search words are in no log, job name, job argument or address of a lookup, and `prune-lookups` drops a lookup once it is a day old. A lookup needs a connection and says so; answers on catalogue results are queued as the others are.
  - The CSP allows images from TMDB (`image.tmdb.org`) beside the posters' host: what is not in the catalogue has no other.
- **Rows**: at `/rows`, the latest run's rows as posters with each title's reason; a tap shows its score and breakdown, every part the run stores and the concept part, worked out from them (6.4). _Because You Watched_ shows only the similarity to its anchor, which is its whole score and compares with no other row's.
- **Tastes**: one page per viewer at `/tastes/{slug}`, on the pattern of _Rate_: one tap answers, the next card follows, the last answers can be undone, a list lets any be changed, and an unsaved answer is kept and retried as there. An older answer never replaces a newer one. The answers are _all-time favourite_, _love it_, _fine_, _less of this_ (rarely, surprise me), _never_ (keep it out) and _don't know_; `person_tastes`, `concept_tastes` (concepts and universes), `company_tastes` (studios) and `network_tastes` (channels) keep the latest of each viewer. A _never_ acts on eligibility (6.1) from the next rebuild, a loved person is a named favourite (5.3), and the curator is told (7.2). _Fine_ and _don't know_ only stop the question. _Love_ of a concept lifts its titles (6.3), and an all-time favourite, of a person or a concept, more than a love, and _less_ of a concept or a person holds them back, with a rare surprise (6.6).
  - _People_ asks first about those who recur in what the viewer liked, by the learned affinity of 5.3, then those with most titles in the catalogue, every `taste_comedy_every = 3`rd a performer known for comedy: one with at least `taste_comedy_min_titles = 3` cast parts in comedies that are not animated, those being `taste_comedy_share = 0.5` of their cast parts or more. Guest spots count nowhere. A search finds a person who was not asked about: it takes at most 100 characters and ignores accents and repeated spaces. Only people of titles in the catalogue are stored, and those a viewer adds from a lookup.
  - _Genres and concepts_ asks about the list in `src/engine/concepts.ts`, those of most of the titles the viewer answered on _Rate_ first, then the largest. A concept with no title is not asked about.
    - A title is of a concept or universe only when it is about it. Four things say so, in this order: a **person's correction**, **IMDb's genre**, the **stored judgement** of a Claude model, and the **rules** below for a title that was not judged. A household without the feature or a key goes without the judgement: IMDb's genre decides there too, then the rules.
    - **IMDb's genre.** 21 concepts are the same thing as one of IMDb's genres (`imdbCounterparts` in `src/engine/concepts.ts`): _Action_, _Adventure_, _Animation_, _Comedy_, _Crime_, _Documentaries_, _Drama_, _Family_, _Fantasy_, _Science fiction_, _History and period drama_, _Horror_, _Mystery_, _Romance_, _Thrillers_, _War_, _Westerns_, _Reality television_, _Talk shows_, _Musicals_ and _Sport_. A title that has the genre belongs, whatever the judgement and the rules say. A genre that is missing says nothing, since the file names three at most (4.3): there the judgement or the rules decide. The other genres are no counterpart and only guide. IMDb gives _Music_ to talk shows with a band, _News_ to satire and restaurant makeovers, and _Game-Show_ to contests over weeks, which the test set names; _True stories_ is wider than _Biography_; _Adult_, _Film-Noir_ and _Short_ have no concept. _Wrong title?_ says so where IMDb is the reason.
    - **Judged once.** `claude-sonnet-5-6` reads a title's name, year, type, TMDB's genres, IMDb's genres apart from them, keywords and overview with the definitions of `src/sources/category-definitions.ts`, ten titles a request (D25), and names every concept and universe it belongs to, each with a reason. Stored are the title, the category, the reason, _about_ or _unsure_ (which is no member), the model, the wording it was judged by, and that it was judged. Pages and `rebuild` read that and never call the API. Only what a row could hold is judged: over `quality_floor` and `min_votes`, or in the library, picked by the curator or added on a page.
    - A title is **judged again** when its overview or its TMDB genres change; IMDb's genres reach a title a day after it does, so a change of those alone does not count, and nor does what the model is told of them: to go by them unless one is plainly wrong for a narrower category, and that they are the start of a longer list, to be completed where it knows the title. That holds for titles judged from then on. Those judged before get IMDb's genres as the judgement is read, at no cost. When a definition changes, every title is judged again by the next `categories --all`, which a person starts, since that costs as much as the first run. Until then the earlier judgement holds, and a category that is new since then has the rules. An answer that cannot be used (a refusal, one cut off, one that does not fit, one that puts the title in no category at all) leaves the title its rules; it is asked about again alone, `category_max_attempts = 3` times in all.
    - **Corrections.** _Wrong title?_ on a card, and beside a concept or universe in a search and in _Your answers_, opens its titles: those on the card first, then what people corrected, then the most voted, and any title of the catalogue by name. One can be taken out or put in. That is a fact for the household and no answer about taste: the card changes at once, the rows with the next rebuild, and it holds over IMDb's genres and every later judgement. Taking it back leaves what the title was sorted by. Every member may correct; a member takes back their own corrections, and the admin any. It needs a connection.
    - **Checked over time.** A run stores which titles joined and left each category. When it ends, the log names each category of which more than `category_warn_share = 0.2` changed (from `category_warn_min_titles = 5` titles on), and, by title, each judgement that goes against a named case (`namedCases` in `src/engine/categories.ts`) or a correction. `scripts/score-categories.ts` scores the stored judgements against a file of labels and names every miss.
    - By the rules, a **telling mark** is enough on its own: a TMDB genre, an IMDb genre or a keyword that names the subject (`police procedural`, `medical drama`). A **loose mark** says only that something occurs (`police`, `doctor`, `revenge`): a title needs `concept_min_evidence = 2` of them, where a name or an English overview that speaks of the subject counts as one, so a single keyword no longer makes a member. For monsters, vampires, zombies and ghosts, IMDb's Horror genre is one more loose mark, but only beside a keyword. A strict concept (doctors and hospitals) needs `concept_min_evidence_strict = 3`. Some concepts take a title that has all of a set of genres: a romantic comedy is one that TMDB and IMDb both call a comedy and a romance, and that TMDB does not call a drama. A concept may also require a genre (slashers and gory horror are horror) or leave titles out (a superhero's day job).
    - `fixtures/concepts/` holds public titles that do and do not belong to each concept, and the tags they carry. One part was written before the rule, one by a reviewer who had not seen the results. The tests of the rules require that 90% of what is taken in belongs (80% for each concept), and that 80% of what belongs is found (90% of horror films and of horror series).
    - A card's examples are, of the `taste_example_pool = 40` most voted members, those whose vectors are nearest the mean of all members'. A universe or channel shows its most voted, and a studio those first by votes divided by the number of companies that made each. Two titles of one name are not both shown.
    - An answer about a concept that has left the list does nothing. The notification centre tells the viewer which of theirs that is, and what to answer instead or that there is nothing to do (`retired` in `src/engine/concepts.ts`, with the day of each change). What came in its place is asked about before anything else, and until it is answered the home page says so under _Set your tastes_. Clearing the item drops the answers that wait for nothing. A concept that takes the place of others gets a slug of its own, so that no answer is taken for one about something else. The one exception: a viewer who gave the same answer to both halves of a merge keeps it, and is told.
  - _Universes and studios_ asks about three things, a turn each, those of most rated titles first and then the largest. A universe of `src/engine/universes.ts`, a public list of well-known fictional universes, each judged as a concept is, and by the rules found by TMDB collection ids, keyword ids or both, since one can span several film series and television. A studio, which is a production company. A channel, which is a network. Of studios and channels the page asks only about those of `src/engine/studios.ts`, a short list of names that people know; the search finds every other one, and an answer about any holds. Each is asked about once the catalogue knows enough of its titles: `taste_universe_min_titles = 3`, `taste_studio_min_titles = 10`, `taste_channel_min_titles = 10`. An answer acts as one about a concept does, and reaches the titles known to be theirs: until the backfill (4.1) is done, not all of them. The list of answers shows every answer, whatever the number of titles.
- **Would you watch these?**: one page per viewer at `/verdicts/{slug}`, under _More_, on the pattern of _Rate_, behind the same access rule. It asks about the titles of the latest successful run in the rows that serve the viewer (_For Us_, _This Week's Picks_, their own and _Because You Watched_), one card at a time: _would you watch this?_ _Yes_, _Maybe_, _No_ or _Don't know it_. It reads the run as stored and calls no engine. A card shows what Stremio shows (a picture as on _Rate_, name, year, IMDb rating and the reason) and never its row or place. A run holds a title once (2.3), so a title is one card and its row is that item's.
  - The rows take turns, each giving one title, so that no row is favoured and every row gathers verdicts at the same pace. The order of the titles within a row, and of the rows within a turn, comes from a hash of the day, the viewer and the title or row, so it is steady for a viewer and a day. A title the viewer judged in the run is not asked again, nor one judged earlier the same day in another run, so that a rebuild does not start a person over.
  - Each card carries its run, so a verdict tapped before a new run appeared, or waiting on the phone, is stored against the run that showed it.
  - While a comparison of versions holds titles the viewer has not answered, their cards come first, without a reason (9.7).
  - `verdicts` is a history that is only added to (9.5). A second verdict on a title and run replaces the first, and _Undo_ adds a row with no verdict, which takes it back. Of one viewer's rows on a title and run, the one tapped last counts, so a late request cannot bring back what was undone.
  - A verdict changes no row, profile or score. The page says so, and links to _Dismiss_ for a title that should go.
  - `verdicts:export` and `verdicts:import <file>` carry the history between databases: a CSV of `imdb_id,viewer,run_at,row_id,verdict,answered_at` under `.private/labels/`, an empty verdict being an undoing. Run numbers differ between databases, so a run is named by its time, and an imported verdict belongs to no run of the database: it keeps the time and the row. An import writes nothing if any line is invalid, adds nothing it already holds, refuses a time in the future, and skips, with a count, a title the database does not hold.
- **People**: see each viewer's 15 strongest learned people with the liked titles behind them, and follow the link to each viewer's Tastes page, where favourites are named. The page computes the learned list with the pure engine on request, as the Label page does its guess. It never calls TMDB.
- **Dismiss** (_Not for me_, at `/dismiss`): three actions on a title. A viewer's account has the first alone, for its own viewer.
  - _Not for {viewer}_, one per viewer: records an answer for that viewer, so the title leaves every row that serves them and becomes an anti-exemplar in their profile (5.1). It is _didn't like_ for a played library title whose audience includes the viewer or that nobody has labelled, and _don't want to_ otherwise. It never replaces an answer that already removes the title (6.1).
  - _Not for us_ (two or more viewers): the title leaves _For Us_, _Because You Watched_ and picks made for `us`, and stays eligible for each viewer's own row. No profile changes.
  - _Seen elsewhere_: records a watch outside Stremio for the chosen audience, one `external_watches` row per viewer. The title leaves every row and becomes an exemplar, as a watched library title does.
  - The page lists today's rows, or the titles a search finds: a name that holds the query, ignoring case, accents, apostrophes and punctuation, the name itself first, then those that start with it or with a word of it, then by IMDb votes. A title that is missing from the pool cannot be added.
  - Each recent action has an undo, which takes back only what that action wrote. _Not for {viewer}_ puts back the skip or _want to watch_ it replaced, with that answer's date, or leaves none; an answer given since on the Rate page stays, and the action is no longer listed. _Seen elsewhere_ leaves a mark made before it, on the Label page or here, and saving a title on the Label page keeps the marks made here.
- **Stats**: the live measure (9.3) over the last four weeks and week by week, then conversions for the last 12 weeks by served row, then the verdicts on the rows (9.5). The first two are computed from `impressions` and `library_snapshots`, the last from `verdicts`, as the page loads. A row's figure for a week is the titles it showed that week (by the impression's day) and those of them opened. An opened title is credited once, to the row, and so the week, of its last impression before its first play, so a recent week's figure can still rise. A row's impression of a title is logged once a day (6.6), so among impressions of one day the credit follows the first time each row showed the title.
- **AI features**: at `/ai`, under _More_, for the admin: the weekly curator, the dossier refresh and the categories, each on or off and run by the Claude API or by Claude Code on the server. The page gives for each what it is for, what it cost this month, its limits, how its last run ended and when the next is due.
  - **The choice** is a row of `ai_choices`, read when a run starts, so it needs no restart. A feature with no row is as `config.json` has it (10.8), so an update changes nothing; a row wins over the file from then on.
  - **A choice starts nothing.** It holds from the next due time: a time that passed before the choice is never made up for (10.4), a dossier refresh that waits is dropped, and nothing is judged again. Work under way ends with whoever began it, and its result is taken in, also once the feature is off. A run over the catalogue that began with the API goes on with it to its end, unless the categories are switched off.
  - **One provider at a time.** The scheduler runs a feature only while the API is chosen, asked when the chain is due and again when its turn comes. The host is given work only while it is chosen, once for each due time, and never beside the other's.
  - **What cannot run** is shown with what is missing and cannot be chosen: a key that is not set, by its name alone; a host script that has not asked in the last `host_report_days = 8` days (`ai_host_reports`); or, for the categories by Claude Code, the first run over the catalogue, which stays with the API. Switching off always works.
  - **Money.** To switch on what the API runs, or to change to it, asks once and says what the next run may cost at most, and the server refuses it without that. The limits in dollars (10.4) hold for a provider that bills. Claude Code counts towards the plan it is signed in with: nothing is booked for it, and the work of a day is limited instead. The cost is what `category_calls` and the curator's traces hold, and for the dossiers the tokens at the model's price.
  - **The picks row.** The curator switched on or off adds the row to the manifest or takes it away at once, with no restart (8.2). Stremio keeps the manifest an addon was installed with, so the addon has to be upgraded there. Until then a row that is gone is empty, and a new one is not shown. The page says so.
- **Settings**: at `/settings`, under _More_, for the admin: the viewers' names, the names of the rows, the region, release regions and language, the time zone, the times of the jobs and the limits in dollars of the categories. One section is saved at a time, and each says what a change does and when it shows: at once in the app; after the addon is installed again for names in Stremio, which caches them; at the next run or rebuild for what the jobs read. A value that 10.8 refuses is refused at its field and nothing of the section is saved. Only the fields that were changed are sent, so that a page left open undoes nothing that another admin saved, and only what differs from the settings that hold is stored. Each field stored there is marked: `config.json` no longer counts for it. Release regions that are the region alone, as they are by default, change with it. After a new region the page offers to ask for the home release dates again (`enrich --recheck-home-release`, 6.1), with how many films that is and about how long it takes, and runs it through `job_requests`. Keys, passwords, the token, the database's address, the addon's id, a viewer's slug and adding or removing a viewer are not there.
- **Connecting Stremio**: on _Is it working?_, for the admin. _Connect_ (or _Reconnect_) asks for the admin's password again, then shows a code, its link and a QR code of the link, drawn in the page. The admin approves it on another device in the household's Stremio account, and the page says _Connected_. It asks for no Stremio password. It is the sign-in by code of Stremio's TV apps, read from `stremio-core` (`stremio-core-web-v0.72.0`, `src/models/link.rs` and `src/types/api/request.rs`): `GET https://link.stremio.com/api/v2/create?type=Create` answers `{ result: { code, link, qrcode } }`, and `…/read?type=Read&code=…` answers `{ result: { authKey } }` once approved. Stremio documents neither. Seen on 27 Dec 2026: the code is four characters, and an unapproved code and an unknown one both answer `{ error: { code: 101 } }`, so error 101 means _keep waiting_ and any other error ends the attempt. What an approved code answers has not been seen.
  - The attempt belongs to the admin's session that began it: only that session is told the code, and only it can finish. It is held in the server's memory and never stored, and is forgotten after `stremio_code_minutes = 10`, by _Cancel_ or at a restart. Asking twice gives the same code.
  - The key is stored (10.5) only once the library was read with it. A library of less than half the size of the stored one is refused, since `sync` would not read it (4.4). One that holds less than `stremio_same_library_share = 0.5` of the stored titles, each with the same `_ctime`, looks like another account, whose history would be mixed with the stored one: the page says so and stores nothing until it is confirmed. `_ctime` is when the item was added and stays as it is, so two accounts that share popular titles are told apart. With nothing stored yet there is nothing to compare. A `sync` during which the key was replaced or forgotten writes nothing.
  - Then a `sync` is requested, or with no rows yet all the first jobs, as _Run the first jobs again_ does. One of them, `embed`, is paid: the page says what it may cost before the password is typed.
  - A connection made here goes before `STREMIO_AUTH_KEY`. _Disconnect_, with the password again, forgets the key here, and `STREMIO_AUTH_KEY` is used again where it is set. It signs nothing out at Stremio: `stremio-core` ends a session with `logout`, but its source does not tell whether the key that a code gives is a session of its own, or the one of the device that approved it, which `logout` would then sign out too.
  - A key that cannot be decrypted, after `AUTH_SECRET` changed, gives no key at all: the page says to connect again, and `sync` fails and says why. `STREMIO_AUTH_KEY` does not stand in, since it may be another account's.
  - These routes, under `/api/stremio`, are the one place where a request calls Stremio. A requested job would have to be given the code in `job_requests`, and somebody is waiting with a phone in their hand. Each answer has a time limit, and no redirect is followed: it would hand the code or the key to another host.

- **Is it working?**: at `/status`, under _More_, for the admin. _Home_ names the jobs that failed at their last finished run, or says that Stremio cannot be read, to the admin and to nobody else; a run under way says nothing yet, so the line goes when one succeeds. Everything on the page is read from `job_runs`, `job_requests`, `category_runs`, `player_event_counts` and the backup directory: nothing of it is stored a second time. _What the players tell_ counts the players' events (8.1) of the last 14 days by day and kind, which shows whether a device tells when something is played on it.
  - **Jobs**: those the household has switched on, each with what it does, when it last ran and how that ended, when it is due, and _Run again_ for one that failed, which writes a `job_requests` row (10.4). Every category run that is not over is listed, however old. A feature that the host runs has no button. Work the host took shows as running until it is brought back, and as failed after `host_answer_hours = 3`.
  - **Paid jobs** (`embed`, `categories`, `curator`, `dossier-refresh`) start only after the page has said what the run may cost and the admin has agreed, and the server refuses a request without that. Their own rules hold: the curator is never asked for here, since it runs once for each due time, whatever becomes of it; none is asked for while it runs; no dossier refresh on a day when one was asked for; no category run once the month's limit is spent.
  - **Stremio**: when the library was last read. Only a refused or missing key asks the admin to act, with the steps to renew it; an outage is tried again at the next run.
  - **Backups**: when the newest dump was made and its size, _Back up now_, and a download of it. The download asks for the password again, through the library and with its limit of 5 a minute, is for the admin alone and is never cached. Where the app cannot see the backup directory, the page says so.
  - No error's text is sent to a page: the known causes have fixed sentences, and the rest point at the log.
- **Dossier**: at `/dossier`, the current taste dossier of the viewer whose pages these are, and for the admin the shared one, with a form to correct its text and its household notes, a button that asks for a refresh (7.4; disabled when it is off, has no key or ran today), the outcome of the last one, then its versions with source, date and note. A save appends a `manual` version; a text that is unchanged, or already the current one, appends nothing. When another version was saved while the form was open, both are kept, the later is current and the page says so.

---

## 9. Quality and acceptance

### 9.1 Engine tests (Vitest)

- Engagement: one fixture per `kind` in section 5.1, plus real items taken from the account (kept out of git; see section 10.5).
- Scoring, shared score, decay, cooldown, exploration determinism and MMR: property tests where a property exists (the shared score never exceeds the lowest viewer's score plus the bonus; with one viewer no shared row exists; a dismissed title never appears).
- Eligibility: every rule in 6.1 has a test that fails when the rule is removed.

### 9.2 Backtest

The backtest is the engine's acceptance test and its tuning tool.

1. For each viewer, hide the 15 most recently finished, positively engaged titles, and rebuild the profile from everything earlier.
2. Rank the full candidate pool, with the visible library excluded. "Earlier" means before the earliest `lastWatched` among the hidden titles; that date is passed to the engine as today.
   - A title is finished if it was watched, rewatched, completed or committed by the episodes aired when it was last watched, so the split does not depend on the day it runs. "Last touched" is `lastWatched`, or `_mtime` without one.
   - A title the viewer marked as seen before is never hidden and never ranked. Watched on or after that date, it keeps only its mark.
   - A title marked as watched by hand in Stremio (1.3) is never hidden: the day of the mark is not that of a watch.
   - The pool is every title with a vector and an IMDb rating. A hidden title outside it counts as a miss, and a title a ranker leaves out has the pool size plus one for the median.
   - The TMDB baseline breaks ties by IMDb votes, not by TMDB popularity as in section 4.2: library titles have no popularity stored, so a hidden title would lose every tie.
   - The engine ranks only the candidates that pass eligibility (6.1) on the cutoff date. The baselines rank the whole pool. Each viewer's header line counts the hidden titles each rule removes, a title counting for the first rule that does.
   - The engine's ranking has its first `mmr_window` titles re-ranked as a row is (6.7), over the viewer's own clusters and with no type floor. `engine_score_order` is the ranking before it. Each viewer's table ends with the mean pairwise cosine similarity of the engine's top 10, before and after. Measured 23 Dec 2026, for `viewer-1` and `viewer-2`: recall@100 4/15 and 2/15 before, 5/15 and 2/15 after; similarity 0.746 and 0.748 before, 0.707 and 0.711 after. With `like_neighbours = 10` (24 Dec 2026): 5/15 and 3/15 both before and after; similarity 0.743 and 0.745 before, 0.723 and 0.734 after.
   - Votes and ratings are those of the day of the run, not of the cutoff date.
3. Report **recall@100**: the share of hidden titles in the top 100. Also report the median rank.

Ratings and votes are those of the day of the run, not of the cutoff.

The engine reads what each viewer said about people, concepts, universes, studios and channels (8.3), all of it whenever it was said, as a stated wish; it reads no _never_ and picks no surprise.

A hidden title's answers (8.3) are hidden with it, for every viewer. A finished title the viewer answered _didn't like_ or _don't want to_ is not positively engaged, so it is never hidden. A visible title the viewer answered, other than skip, is known to them and never ranked, as a marked title is; touched on or after the cutoff, it keeps only its answers.

A second measure per viewer, **opinion order**, asks whether a ranker orders the answers it has not seen. A fixed quarter of the viewer's answers, those where the first four bytes of the SHA-256 of the title id make a multiple of 4, is held out, and their titles leave the history whole. The profile is built from the rest, as of the day of the run, and each ranker orders the pool, with no eligibility filter. The measure is the share of pairs (one favourite, loved, liked or interested; one disliked or not wanted) in the right order: 0.5 is chance. A title a ranker leaves out comes after every ranked one, and a pair of two such counts half. A title that was fine is in no pair. Pairs of one favourite and one merely liked or loved title are reported apart. A held out title outside the pool makes no pair. Fewer than 10 pairs print `n/a`.

Opinion order is printed twice: over every pair, and over the pairs of two titles with similar votes only (both in the same quarter of the held out titles by IMDb votes). Rated titles are mostly well known, which favours the votes baseline; within a band the votes say little.

A **comparison** runs the engine twice on the same hidden titles, held out answers and ranked pool, and prints recall@100, the mean log2 rank of the hidden titles, median rank and opinion order for both, with the difference. The difference of log rank is paired: both sides are measured on the same resamples of the titles, and a title with no rank counts as one past the pool. As with the median rank, lower is better. It stands beside recall@100, replaces nothing and changes no rule for adopting a change. `pnpm backtest` ends with one: the profile without the viewer's answers against the profile with them. An answer to a hidden or held out title reaches neither. `pnpm backtest --try name=value` compares `params.ts` with other values of the engine's parameters instead (repeatable, or separated by commas). `--fold n` picks the quarter of the answers that is held out (several are held out in turn and scored together), and `--seal n` keeps a quarter of the answers from every profile and every score, so that it can confirm a choice of opinion order made without it. The hidden titles are the same whatever is sealed, so recall@100 never confirms a choice that was made on it. Each figure has a 95% interval from 2,000 resamples of the hidden or held out titles; both runs are scored on the same resample, so the interval of the difference is paired. Intervals are wide at these sample sizes, and say nothing about how the figures would move with another household's history. For recall@100 the interval is too narrow when only a few of the 15 titles move, and all one way: the comparison therefore prints how many entered the top 100 and how many left it. Three titles lost and none gained happens by chance one time in four (two-sided sign test).

**Verdict order** reports how well the engine orders the verdicts on its rows (9.5): for each viewer, the latest verdict on each title across runs, _don't know it_ apart. The judged titles leave the history whole, so that one watched or rated since does not inform its own rank, and the engine orders the pool as for opinion order. It prints the share of pairs in the right order, of one _yes_ and one _no_, and of any two that differ (_yes_ over _maybe_ over _no_); fewer than 10 pairs, or no verdict, print _no data_. It is information only: nothing is tuned on it and no threshold applies. The titles judged were chosen by the engine, so the figure says how it orders its own rows, not the catalogue.

Three baselines are always reported beside the engine: IMDb popularity (votes), IMDb weighted rating, and TMDB recommendations of the visible history. The engine must beat the best baseline's recall@100 by at least 50% (relative) for each viewer. The absolute numbers are recorded in section 11 when first measured. Committed reports use `--anonymise`, which prints viewers as `viewer-1`, `viewer-2`.

**The full test** (`pnpm backtest --full`) asks the questions below of the engine as a whole, its rows and each of its parts. The questions, splits and rule were written down before any figure was computed.

- **Questions.** (1) Does the engine find more of what was watched next, and order the answers better, than the three baselines? (2) Do the finished rows hold more liked and fewer refused titles than rows filled by the baselines? (3) What does each part add: taste, dislikes, quality, freshness, the watchlist bonus, people, concepts, diversity, the type floor, exploration? (4) Why do answers lower recall? (5) Should `anti_weight` be 0.35, and what does `w_people` cost? (6) How much does a wrong audience label matter?
- **Windows.** Window 1 hides the 15 titles finished last, window 2 the 15 before them as of its own cutoff, and so on: at most 4, and only while 15 finished titles are left behind. The hits of all windows are pooled.
- **Answers.** The quarters of opinion order. Quarter 1 is sealed: no profile, pool or row reads it until the one final run (`--sealed`), which scores it. Half of quarter 3 (the titles whose hash leaves 7 when divided by 8) is reserved for a later test of the embeddings: no run of this test reads it. A sealed or reserved answer leaves before anything else is worked out; a title known only by such an answer leaves with it.
- **Equal terms.** Every ranker and every variant of one comparison gets the same hidden titles, held out answers and pool. The pool of recall is the eligible one for the baselines too, unlike the report above. A removed part or a changed profile leaves the pool as it was. Eligibility is that of the window's cutoff, 9 to 12 weeks before its last hidden watch, so a film that came home in between counts as a miss: that is a limit of the test, not a fault of the engine.
- **Films and series apart** are each ranked and re-ranked among their own type.
- **Parts that need tastes.** No export of tastes exists, so loved and `less` concepts and people are sampled from each window's visible history: one draw of the likeliest, four of 3 among the 6 likeliest.
- **Rows** are assembled as `rebuild` assembles them, on 7 successive days, with one quarter of the answers hidden at a time, no impression, pick or verdict. The first 20 of each row are counted by the held out answers: liked (favourite or liked), wanted, disliked, would not watch. A baseline fills the same rows, from the same eligible titles, in the same order. _Because You Watched_ has no baseline.
- **Better.** The two primary figures are recall@100 pooled over the windows and liked over disliked over all pairs of the held out answers. A variant is better for a viewer when the 95% paired interval of a primary difference excludes zero in its favour (for recall also: by a two-sided sign test below 0.05 on titles gained and lost), and no primary figure of either viewer is worse beyond its interval. A part **earns its place** when removing it makes a primary figure worse beyond its interval for a viewer and none better; it **hurts** in the reverse case; otherwise it cannot be told yet. A change is recommended only when it is better on the open quarters and the sealed quarter does not point the other way. Everything else is noise.
- **Causes.** A suspected cause of the lost recall is **confirmed** when taking it away wins back at least half of the gap between no answers and all answers, beyond its interval, and a control that takes away as many answers at random does not. It is **ruled out** when taking it away wins back nothing, and **open** otherwise.
- **Added after the first results.** The controls of a cause also ran for the two removals that passed the first test; this line was written two minutes after their figures. Written before its own figures: one candidate fix is measured. It is exploratory: `played` is the profile without the liked and wanted answers on titles never played, and `blend` scores each candidate as the mean of its scores under that profile and under the full one. No weight is tuned. The sealed quarter is then read once for: the baselines, taste removed, `anti_weight` 0.35, no answers, `played` and `blend`.
- **Added when the viewers' real tastes arrived** (answers of 24 to 26 December 2026), after every figure above and before its own: section `tastes`, on a database that holds them. Against the engine with the stored tastes: no tastes, no people, no concepts, no _less_, `w_people` 0.05 and 0.1 (0 is no people), and no _never_ (rows alone, since recall reads no refusal). It adds 28 comparisons of a primary figure and 48 of the rows. The tastes were stated after every hidden watch, so a person may be loved for a title the test hides. One more variant bounds that: it leaves out every loved person credited in a title it is scored on. The truth lies between the two. Tastes sampled from the history stay beside the real ones, under their own name. The sealed quarter is not read again.
- **Comparisons planned**, counted per viewer and primary figure: 36 against the baselines and in the rows, 40 for the parts, 32 for the causes, 10 for the two open findings, 12 for wrong labels: about 130. At 95%, 6 or 7 of them would pass by chance.

**The embeddings retest** (T071) asks whether the vectors should change. The questions, candidates, documents and rule were written down before any figure was computed.

- **Questions.** (1) Do the present vectors tell liked from disliked titles, and favourites from merely liked ones, for films and series and for each viewer? (2) Without the line of cast and makers: do those names help, given that the engine scores people on their own? (3) Without the keywords line: do TMDB's keywords help? (4) With the plot alone (tagline and overview; the name line where there is neither): does anything beside the story help? (5 to 7) Does another model beat the present one: `voyage-4` (1,024 dimensions); `voyage-4-large` (1,024), the largest of the same provider; `embeddinggemma-2` (768), an open model that runs on the host for nothing? Models that need a new key or forbid commercial use are not tried.
- **Documents.** The three changed documents are embedded by the present model alone, and the other models read the present document.
- **Equal terms.** The pool is every title the library, the answers and the marks name, filled to 6,000 with rated titles in the order of a hash of their id, the same for every candidate. Figures of this pool are not comparable with those of the full test.
- **Splits.** Those of the full test. Its sealed quarter has been read, so it is open here; the reserved half of quarter 3 is read once, at the end.
- **Two readings.** *Similarity alone* is the taste match with no other component, no dislike penalty and no re-rank. *The whole engine* has nothing changed but the vectors. `like_neighbours`, `anti_weight` and the dislike threshold were tuned on the present vectors, which favours them.
- **Better.** Through the whole engine, the two primary figures are recall@100 over the windows and liked over disliked over all pairs. A candidate is better when for a viewer the 95% paired interval of a primary difference excludes zero in its favour (for recall also by a two-sided sign test below 0.05), no primary figure of either viewer is worse beyond its interval, and liked over disliked on the reserved answers is not lower for that viewer. The reserved answers can only overturn a gain. Anything else, a tie included, keeps the present model and document. Similarity alone, the engine without the dislike penalty, favourite over liked, and films and series apart explain a result and decide nothing.
- **Comparisons planned.** Six candidates, two viewers, two primary figures: 24. At 95%, about one would pass by chance.
- **What it cannot show.** The present vectors helped to choose the titles the viewers were asked to rate (8.3), which may favour them. The finished rows, _Because You Watched_ and diversity were not judged, and a pool of 6,000 is easier than the whole catalogue.
- **Result** (26 Dec 2026): keep the present model and document (D8, section 11). Run again with `scripts/retest-embeddings.ts`.

**Recent watching beside the ratings** (T076) asks why hundreds of ratings cost the engine next watches, and whether another way of building taste wins them back. The mechanism, the four candidates with every value, the splits and the rule were written down before any figure was computed. Only the counts of finished and hidden titles were known, since the windows depend on them.

- **The mechanism to test.** `like` (6.2) takes the 10 exemplars nearest to a candidate by similarity alone, and weight and age enter only their mean. Rated titles then take the places of the few titles watched lately.
- **Recent watches** are, for a viewer, the 20 exemplars with the latest play: in the library, played, and with an audience that includes the viewer or is not confirmed. They are dated by the play, also when the viewer rated the title later.
- **Windows.** Of 5 finished titles, not 15, stepping back while 10 finished titles are left behind: 50 hidden titles for `viewer-1` and 35 for `viewer-2`. The cutoff then lies closer before a hidden play, as with a daily rebuild. The full test's windows of 15 (45 and 30) are a check. More of those do not exist: a further one would leave 0 and 1 finished titles behind.
- **Answers.** Those of 25 December 2026, all four quarters held out in turn: each has been read by an earlier test. The 180 answers given since (5 and 175) are sealed by a list of ids made before any figure. They leave before anything else is worked out, and are read once, at the end, for the adopted candidate alone. If none is adopted they stay unread. The viewers' stated tastes are read.
- **Is the mechanism right?** Two questions, on the windows of 5.
  1. *Does recent watching lose its place?* Yes if the mean number of recent watches among the 10 nearest exemplars of the hidden titles falls by at least half once the profile reads the answers.
  2. *Does the loss come from there?* `library pick` takes the 10 nearest from the library's exemplars alone and leaves all else, dislikes included, as it is. Confirmed if it wins back at least half of the gap in hits between no answers and all answers, both viewers together and beyond its interval, while picking from as many exemplars at random (8 draws) wins back less than half on average. Ruled out if it wins back nothing, open otherwise.
  - Three more explain and decide nothing: picking from the recent watches alone; 10 places for the library and 10 more for the rest, so that nobody loses a place; and every weight set to 1, which shows whether weight and age act at all.
- **The candidates.** None is tuned, and no other value is tried.

| Candidate | What changes | Why |
|---|---|---|
| `places` | 3 of the 10 places go to the nearest recent watches, 7 to the nearest of the others | The smallest repair of the suspected fault. 3 and not 5, because the even mix of the full test cost order |
| `bonus` | `taste` stays as it is. A term of its own is added: `0.10 × max(0, (r − 0.95) / 0.05)`, where `r` is the percentile rank, in the pool, of the similarity to the nearest recent watch | Ratings keep their say on every title, and only the 5% closest to something just watched move, so the order of the rest hardly can. 0.10 is the weight of freshness and of the watchlist |
| `kernel` | `taste = (Σ likes w·K − Σ dislikes w·K) / (1 + Σ all w·K)`, `K = exp((cos − θ) / τ)`, with `θ` the 99th percentile and `τ` a third of the standard deviation of the similarity between two titles of the profile. No separate dislike penalty | Weight, age and grade act, and likes and dislikes count alike. It measures preference and not how densely liked titles lie, and the 1 pulls a title with few near neighbours to neutral |
| `kernel and bonus` | Both, unchanged | They mend different faults: one what the ratings say, the other what they hide |

- **Better.** A candidate is adopted only if all of this holds:
  1. *It wins back next watches.* Over both viewers' windows of 5 together, the titles gained and lost in the first 100 differ by a two-sided sign test below 0.05, the 95% paired interval of recall@100 and that of the mean change in log2 rank both exclude zero in its favour, neither viewer loses more titles than they gain, and on the windows of 15 no viewer does either. The 85 are 55 different titles, since 30 are hidden for both viewers. Such a title is one watch: the intervals draw it whole, and it counts as gained or lost once, by the sum of its changes.
  2. *It costs no order.* For each viewer the 95% paired interval of the change in liked over disliked, over all pairs, does not lie wholly below zero, and the change itself is not below −0.02.
  3. *The rows stay good.* In the first 20 places of _For Us_ and of each own row, held out titles that were liked or wanted are not fewer, and refused ones not more, beyond the interval.
  4. *The sealed answers agree.* For each viewer with at least 10 pairs among them, liked over disliked does not fall by more than 0.02.
  - Of several, the one with the most titles gained less lost stands, and of equals the earlier in the table. If none passes, nothing changes.
- **What could be seen.** The sign test needs 6 titles gained and none lost, of the 55 different ones hidden (11 points), or 8 and 1, 10 and 2. A smaller gain cannot be told from luck.
- **Comparisons planned.** Four candidates, one test of next watches each and two of order: 12. By chance alone about one time in ten some candidate would pass the sign test. The hidden watches have been used by every earlier test, and the sealed answers say nothing about them.
- **Result: the mechanism** (27 Dec 2026). The loss comes from which titles take the 10 places. Without answers the engine finds 33 of the 85, with them 17. `library pick` finds 31 (13 gained, 3 lost; recall +0.165, +0.051 to +0.276), and picking from as many exemplars at random 5 to 9, fewer than now. So the second question is confirmed: fewer exemplars alone do not help, fewer that are not from the library do. The first is not, by its line of half: recent watches fall from 4.1 to 2.4 of the 10 places, 40% (`viewer-1` 3.7 to 1.8, `viewer-2` 4.7 to 3.3). They still hold more places than chance gives them (0.3 and 1.2). Weight and age do not act: with every weight 1 the engine finds 18.
- **Result: the candidates.** None passes, so nothing changes (D30, section 11), and the sealed answers were not read. Figures of `viewer-1` / `viewer-2`; * marks a 95% interval that leaves out zero.

| | hits of 50 / 35 | gained, lost, together | mean change in log2 rank, together | liked over disliked | hits, windows of 15, of 45 / 30 |
|---|---|---|---|---|---|
| engine | 10 / 7 | | | 0.744 / 0.706 | 7 / 6 |
| `places` | 15 / 8 | 5, 0 (p = 0.06) | −1.03* | −0.030* / +0.002 | 12 / 7 |
| `bonus` | 10 / 8 | 4, 4 | −0.22 | −0.001 / −0.004 | 7 / 7 |
| `kernel` | 8 / 6 | 0, 3 | +0.64* | +0.010 / −0.008 | 5 / 4 |
| `kernel and bonus` | 9 / 7 | 4, 5 | +0.49* | +0.010 / −0.012 | 8 / 4 |

- `places` moves next watches up the list by half their rank on average and still fails: it is one title short of the sign test and costs `viewer-1` order. Its rows, looked at although it had failed, show `viewer-2` 0.84 fewer liked or wanted titles per 20 of _For Us_ (0.05 to 1.73). It trades one aim for the other, as `played` and `blend` did. `bonus` is free and does nothing that can be seen. `kernel` lets weights and grades act and finds fewer next watches; its gain in order is inside the interval. Run again with `scripts/test-recent-watching.ts`.
- **Checked with separate code** for the splits, the taste, the sum of the score and the figures, written from the rule before this one was read: as many titles gained and lost by every candidate, and the same changes in order to 0.001. One line of the table can be read two ways. Here the other 7 places of `places` may go to recent watches too; with none of them allowed it finds the same 23 of the 85, one fewer in `viewer-2`'s windows of 15 (6 of 30), and fails the same two points.

**Taste at the top of a row** (T084) asks what orders the first 20 titles of a row, and whether a scale of taste that keeps the size of a difference does better than the percentile rank of 6.2. The measures, the two scales, the splits and the rule were written down before any figure was computed.

- **What to test.** Among about 16,000 titles the 100 best by taste differ by 0.006 of rank, so by 0.003 of score, while full freshness is worth 0.10 and a loved lead 0.08. By that arithmetic taste admits a title to the top, and the other parts order it.
- **What orders a row.** Read on the six film and series rows as `rebuild` fills them, with every answer but the sealed ones, no impression and no pick. A row's titles are taken in score order before the re-rank, without those an earlier row holds. For each part of the score:
  1. *Its share of the order*: over every pair of the first 20, the sum of the part's difference times the difference in score, divided by the sum of the squared differences in score. The shares sum to 1. One below 0 means the part works against the order.
  2. *Its share of the choice*: how many of the first 20 leave when the part is taken from the first 100 titles by score, and those are sorted again.
  - Taste orders the top of a row when it comes first by both. If it does in at least four of the six rows, the test ends there and nothing changes.
- **The scales.** Neither is tuned, no other is tried, and no weight changes. Both keep the order of taste itself.

| Scale | `taste` | Why |
|---|---|---|
| `standard` | `0.5 + z / √12`, where `z` is the raw taste of 6.2 less its mean over the pool, divided by its standard deviation there. Not cut off at 0 or 1 | The mean and the spread of the percentile rank, for each viewer, so `w_taste` is worth as much over the whole pool and two viewers stay comparable. Only the shape differs: the best titles stand as far apart as their raw taste does |
| `chance` | The chance that the viewer likes a title of this raw taste: `1 / (1 + exp(−(a + b × raw)))`, fitted to the likes and dislikes of their profile, each title's raw taste read without itself, the two sides given equal weight in all. The targets are Platt's, `(n + 1) / (n + 2)` for the `n` likes and `1 / (n + 2)` for the `n` dislikes, so that a clean split has a finite fit. With fewer than 10 titles on a side, or a fit that falls as taste rises, the percentile rank stays | It means the same for each viewer: 0.5 is as likely liked as not. It also says how much a difference in taste is worth to that viewer |

- **Splits.** Those of the test above: windows of 5 (50 and 35 hidden titles), with windows of 15 as a check; every open answer, a quarter held out in turn. The 180 answers given after 25 December 2026 (5 and 175) have been read by no figure. They stay sealed, and are read once, at the end, for a scale that has met points 1 to 4.
- **Better.** A scale is adopted only if all of this holds:
  1. *Nothing gets worse.* For each viewer, the 95% paired intervals of recall@100 and of the mean change in log2 rank on the windows of 5, of recall@100 on those of 15, and of liked over disliked over all pairs, do not lie wholly on the worse side. Liked over disliked does not fall by more than 0.02.
  2. *Something gets better.* Next watches: over both viewers together, a two-sided sign test below 0.05 on titles gained and lost, with the interval of recall@100 wholly above zero. Or order: liked over disliked with an interval wholly above zero for a viewer.
  3. *The rows stay good.* In the first 20 places of _For Us_ and of each own row, held out titles that were liked or wanted are not fewer, and refused ones not more, beyond the interval.
  4. *The viewers stay comparable.* The shared score takes the lower one. Of the first 100 titles of the _For Us_ film row and of the series row, taken together, the same viewer is not the lower one for more than 80%, or for more than now if that is higher.
  5. *It is better on answers not used to choose.* On the sealed answers, liked over disliked has an interval wholly above zero for a viewer with at least 10 pairs, and falls for no such viewer by more than 0.02.
  - If both pass, the one with the larger gain on the sealed answers stands. If none does, nothing changes. A scale that passes points 1 to 4 for its next watches alone is not adopted either, since no unread watches exist to confirm it.
  - If one is adopted, `w_quality`, `w_fresh` and `w_people` are each run at half and at one and a half times on it, for information. Changing one is another test.
- **What it can show.** The sealed answers are of `viewer-2` in practice, and of order alone. They say nothing about `viewer-1`'s order or anyone's next watches. The order by taste alone is the same on any scale, so only the whole score is tested. The hidden watches have been used by every earlier test. A surprise (6.6) reads its `surprise_min_taste` as a rank, which an adopted scale would have to keep; in this test it reads the new scale.
- **Comparisons planned.** Two scales, one test of next watches each and two of order: 6.
- **Result: what orders a row** (27 Dec 2026). The cause is confirmed: taste comes first by both measures in none of the six rows. Its share of the order, and how many of the first 20 leave without it, against the part with the largest of each:

| Row | order: taste | largest | choice: taste | largest |
|---|---|---|---|---|
| _For Us_, films | 0.28 | people 0.43 | 8 | quality 10 |
| _For Us_, series | −0.26 | watchlist 0.94 | 11 | quality 13 |
| `viewer-1`, films | 0.25 | watchlist 0.41 | 7 | people 14 |
| `viewer-1`, series | 0.00 | quality 0.66 | 5 | freshness and people 10 |
| `viewer-2`, films | 0.45 | watchlist 0.55 | 6 | people 16 |
| `viewer-2`, series | −0.08 | people 0.96 | 9 | quality 11 |

- Of the 20 titles highest by taste among a row's first 100, 3 to 7 are in its first 20. Taste is not idle: the first 20 hold titles that differ in it by 0.07 to 0.12 of score, which the other parts make up for.
- **Result: the scales.** Neither passes, so nothing changes (D31, section 11), and the sealed answers were not read. Figures of `viewer-1` / `viewer-2`; * marks a 95% interval that leaves out zero.

| | hits of 50 / 35 | gained, lost, together | mean change in log2 rank | hits, windows of 15, of 45 / 30 | liked over disliked | the lower score in _For Us_, of 200 |
|---|---|---|---|---|---|---|
| engine | 10 / 7 | | | 7 / 6 | 0.744 / 0.706 | 99 / 101 |
| `standard` | 5 / 4 | 0, 7 (p = 0.02) | +0.60* / +0.78* | 6 / 1* | +0.003 / −0.001 | 103 / 97 |
| `chance` | 9 / 7 | 1, 2 | +0.06 / −0.06 | 7 / 6 | +0.001 / +0.016 | 50 / 150 |

- `standard` does let taste order the top (its share of the order 0.65 to 1.41), and fails point 1: it finds about half as many next watches, for both viewers, and orders the answers no better. The first 20 of the six rows then hold 27 titles that came home since 2025, against 42 now. That fits the earlier finding that a lower `w_fresh` loses next watches (6.2), but this test does not show the cause.
- `chance` fails point 2: nothing gets worse and nothing gets better beyond its interval. The nearest is `viewer-2`'s order, +0.016 (−0.004 to +0.035). It leaves the other parts in charge of the top.
- The rows, first 20 places before and after: `standard` changes 10 to 17 titles a row and `chance` 7 to 11. Held out titles liked or wanted, and refused, per 20 places:

| | engine | `standard` | `chance` |
|---|---|---|---|
| `viewer-1`, _For Us_ | 4.00, 0.51 | 3.33, 0.00* | 4.30, 0.51 |
| `viewer-1`, own | 3.49, 0.13 | 3.34, 0.13 | 3.68, 0.25 |
| `viewer-2`, _For Us_ | 2.52, 0.52 | 2.29, 0.25 | 2.79, 0.52 |
| `viewer-2`, own | 0.45, 0.26 | 1.42*, 0.26 | 0.68, 0.38 |

- `standard` takes the places of loved people from 13.5 and 11.3 to 5.5 and 5.4 of 20 in the viewers' own rows, and `viewer-2` finds more liked titles there. So the household may like its rows better while its next watches are found less often. Only verdicts on both (9.5) can say, and both scales can be run again with `scripts/test-taste-scale.ts`.

### 9.3 Live measure

After four weeks in use: at least one in three titles newly started in Stremio had been shown in one of our rows first. The Stats page reports it weekly.

- A title is **newly started** in the week of its first play. A title is played when any playback time, position or `flaggedWatched` of the library item is above zero (1.3); `timesWatched` alone is a mark by hand, which starts nothing. A series also when its episode bitfield is anchored on a regular episode. The bitfield is not decoded here, so one that section 5.1 cannot read, or one anchored on a special while regular episodes are also marked, is missed.
- The **first play** is timed by `state.lastWatched` (failing that, `_mtime`) in the first library snapshot that shows a play, never by when the snapshot was taken. It is the end of that watch, not its start, so a title shown while it was being watched for the first time counts as shown before it, and conversions can be slightly overstated.
- An impression is **before** the first play when the time it was logged is earlier than that time. Both are instants, so a title shown and played on one day counts in the order it happened.
- Weeks start on Monday in the configured timezone (10.8). The last four weeks include the current one.
- A title already played when the library was first read is dated by its last watch then, so the weeks before the instance was in use overstate the titles started.

### 9.4 End-to-end checks

1. A title played in Stremio today is absent from every row after the next sync and rebuild.
2. A new library title that was played is asked about on the home page after the next sync, and one tap gives it an audience. Until then it stays unlabelled.
3. A title shown for 10 days and never opened disappears, and returns no sooner than 45 days later, unless the current curator run picks it (6.6).
4. A curator pick appears in _This Week's Picks_ on a real device with its reason visible.
5. With the upstream APIs unreachable, the addon still serves the last rows.

### 9.5 Verdicts on the rows

The backtest measures old watches and conversions take weeks, so the household is also asked (8.3). The Stats page reports, per week and row, the number of verdicts and the share of them that are _yes_; a row with fewer than 10 verdicts in a week shows the number alone. _Don't know it_ counts as a verdict that is not a _yes_. The week is that of the run that showed the title, starting on Monday in the configured timezone, over the last 12 weeks. A viewer's title counts once for each run it was judged in, by its latest verdict. _This Week's Picks_ is its own row, so the curator's picks are read apart from the engine's rows. The figures are of the household, not of a viewer.

### 9.6 The curator's score

`src/jobs/curator-score.ts` scores a trace with no model and no payment. `pnpm job curator-score [id]` prints the counts of one, or of the latest, and no title:

- the share of the picks offered, replacements included, that are valid, and the number rejected for each reason (7.2);
- of the valid picks, the share that is **new** (7.2);
- of the valid picks, the share the catalogue **already held** before the run, which the engine could have found;
- the searches used. A refused or failed one does not count.

`pnpm job curator-compare --prompt a.md --prompt b.md --limit <USD> --out <directory> [--runs 3] [--brief file]…` compares two prompts through the Claude API. It gives each the same briefs (by default that of the latest trace), in turn, as often as `--runs` says, each with its correction as in a real run, checks the picks against the database and TMDB, and prints both scores. It writes no row. Its first line is the most it is expected to cost. A run is booked at its own share of that before it starts, none starts that could pass the limit, and what it did cost then replaces the booking. The bound takes every request at its output limit, and the searches one at a time with 10,000 tokens a result (the most seen was 9,300), because each step reads again all that was found before it. It is a margin and no guarantee: the API sets no limit on what a search returns, and a model that declines before a fallback is billed too. It is far above the usual cost: a run costs about $1.40 and is booked at about $13, so `--limit` must exceed what is meant to be spent by that much. The calls are kept in `--out`, a private directory, and a comparison started again on the same day pays for none of them twice.

A brief run again searches the web of today, so newness goes by the day of the trial. Compare two prompts on one day, several times each, since runs differ.

### 9.7 Blind verdicts on a version of the engine

Old watches see only large changes (9.2) and never judge the unseen titles that fill the rows. People can, so another version of the engine can be asked about beside the one that serves.

`pnpm job versions [standard|chance|engine]` reads the day once, assembles the rows twice, by the engine and by the version, and stores, for each viewer, the titles that only one of the two holds in the first `version_depth = 20` places of the rows that serve them (2.3). A title both hold there says nothing about which is better, whichever row holds it, so it is neither asked about nor counted. The two versions are the scales of taste of 9.2, `standard` when none is named; a surprise (6.6) still reads the percentile rank. `engine` compares the engine with itself: it finds no title, and so ends the asking. The job writes no recommendation run, so no row, impression, cooldown, curator brief or notification can read a version. It runs by hand only, and nothing waits for its verdicts.

The titles of the latest comparison are asked on _Would you watch these?_ (8.3) before those of the served run, which gather no verdicts from a viewer until that viewer has answered the comparison's or another comparison has ended it. The reply holds nothing that depends on the side: no reason, whose wording would tell it, one form of id for both, pictures found by the title alone, and an order made from the viewer and the title alone. A verdict there is stored in `version_verdicts`, apart from the verdicts on the rows (9.5), so that a title nobody was served never counts there. A title answered once is not asked again for the same version.

`pnpm job versions:report` prints, by version and viewer, and for all viewers together, the share of _yes_ on the titles each side alone held, and the difference, with 95% intervals from 2,000 resamples of the titles, each with every answer on it: two viewers' answers on one title are not answers on two titles. Each viewer's title counts once per version, by the verdict tapped last, on the side that held it in the comparison it was given in. _Don't know it_ is not a _yes_, as in 9.5.

**Too few to tell.** A side is ahead only when each side has at least `version_min_answers = 20` answers and the interval of the difference leaves out zero. Otherwise the report says that it is too few to tell, and which of the two is the reason, with the difference these answers would not show: that of two standard errors at a share of one half, `√(1/n₁ + 1/n₂)`. With `n` answers a side the difference is two standard errors at `√(2/n)`: 10 points need 200 a side, 15 need 89 and 20 need 50. A real difference of that size is then seen about half the time; 8 times in 10 takes about twice as many. The report does not correct for being looked at again and again, and says so: with no difference between the two, one reading calls a side ahead about one time in twenty, and readings every five answers from 20 to 100 a side do so at least once about one time in six (simulated).

The share is of the titles the two disagree on, not of a whole row. The difference between the first places of the two versions is this difference times the part of those places that differs. A title of the engine's alone may be one the household has seen on its TV, or in today's rows on _Not for me_.

---

## 10. Technical architecture

### 10.1 Stack

Exact versions are pinned in `package.json` and the `Dockerfile`. Pinned in T001: Node.js 26.15.1 (LTS), pnpm 12.9.1, TypeScript 6.0.3 (typescript-eslint does not support 7 yet), Hono 5.0.5 with `@hono/node-server` 2.1.13, Drizzle ORM 0.45.4 with drizzle-kit 0.31.11 and `pg` 8.23.1, Zod 4.6.7, Vitest 5.1.2, ESLint 10.17.0. Added in T013: croner 11.2.0, for the schedule. Added in T062: React 19.3.1, Vite 8.4.5, Tailwind CSS 4.3.5, `radix-ui` 1.9.1.

- **Runtime:** Node.js (current LTS), TypeScript (strict), pnpm.
- **Front end:** React, Vite, Tailwind and shadcn/ui in `web/`, built in the image's build stage and served by the same app, compressed beforehand. None of it is in the runtime image. A web app manifest and icons (`web/public/icons/`) make the pages installable (8.3).
- **HTTP:** Hono. The addon protocol is implemented directly; `stremio-addon-sdk` is not a dependency.
- **Database:** PostgreSQL 19 with pgvector (`pgvector/pgvector:pg19` image). Drizzle ORM and drizzle-kit.
- **Validation:** Zod 4. Every upstream response (Stremio, TMDB, embedding API, curator output) is parsed by a schema at the boundary.
- **Tests:** Vitest.
- **Container:** one image with three modes: `serve` (HTTP), `job <name>` (run once and exit) and `schedule` (run the jobs of section 10.4 at their times).

### 10.2 Source layout

```
src/
  env.ts                 Zod-validated environment (secrets)
  error-message.ts       error text without secrets, for logs and `job_runs`
  config.ts              Zod-validated household configuration (section 10.8)
  schedule.ts            the job table and its times (section 10.4)
  db/                    Drizzle client, schema, migrations
  sources/               stremio.ts, tmdb.ts, imdb.ts, embeddings.ts (clients + schemas)
  engine/                pure: document, engagement, watched, profile, attribution, eligibility, score, diversity, rotation, rows, naive, params
  jobs/                  sync, enrich, ratings, expand, embed, categories, rebuild, curator-brief, curator-check, curator-ingest, curator-score, curator-compare, backup
  addon/                 manifest, catalog routes
  api/                   the JSON API and the shell of the front end; `schema/` is shared with `web/`
  backtest/              harness and baselines
web/                     the front end, a pnpm package of its own
curator/                 prompt, output schema, runner script (the schema's code is in src/sources/, which the build holds)
deploy/                  compose.yaml, update script, example reverse-proxy notes
deploy/local/            a household's own overrides (git-ignored)
config.example.json      example configuration (committed); config.json is git-ignored
fixtures/                synthetic fixtures (committed)
.private/                real captures, labels and the maintainer's server notes (git-ignored)
```

`src/engine/` imports nothing from `db/`, `sources/`, `jobs/` or Hono, except row types from `db/` through `import type`. A lint rule enforces it.

### 10.3 Data model

Relational tables in third normal form, under the rules of `.claude/rules/database.md`, which also names the standing exceptions.

| Group | Tables |
|---|---|
| Titles | `titles`, `title_related`, `genres`, `title_genres`, `keywords`, `title_keywords`, `people`, `title_people`, `title_countries`, `networks`, `title_networks`, `collections`, `companies`, `title_companies`, `title_sources`, `title_imdb_genres`, `imdb_ratings`, `series_episodes` |
| Embeddings | `embedding_models`, `title_embeddings` |
| Categories | `category_versions`, `category_definitions`, `category_runs`, `category_calls`, `category_call_titles`, `title_judgements`, `title_categories`, `category_corrections`, `category_run_changes` |
| Library | `library_snapshots`, and `library_items`, a view of it |
| Viewers | `viewers`, `title_audiences`, `title_audience_viewers`, `external_watches`, `title_opinions`, `person_tastes`, `concept_tastes`, `company_tastes`, `network_tastes`, `opinion_dismissals` |
| Output | `recommendation_runs`, `recommendation_items`, `recommendation_off_taste_picks`, `impressions`, `dismissals`, `verdicts` |
| Comparisons of versions | `version_runs`, `version_titles`, `version_verdicts` |
| Curator | `curator_runs`, `curator_picks`, `curator_pick_sources`, `curator_traces`, `curator_trace_calls`, `curator_trace_searches`, `curator_trace_results`, `taste_dossiers`, `dossier_refreshes` |
| Operations | `job_runs`, `job_run_counts`, `job_requests`, `player_event_counts` |
| Phone notifications | `push_subscriptions`, `title_pushes`, `picks_pushes`, `taste_pushes` |
| Lookups | `lookups`, `lookup_results`, `lookup_result_titles`, `additions` |
| Setup | `setup_put_away` |
| Stremio | `stremio_connection` (one row), `stremio_marks` (never deleted from), `stremio_marking` (one row) |
| AI features | `ai_choices`, `ai_host_reports` |
| Settings saved in the app | `household_settings` (one row), `release_regions`, `job_times`, and `viewers.name_chosen` |
| Notification centre | `title_notices`, `picks_notices`, `taste_notices` |
| Accounts | `users`, `sessions`, `credentials`, `verifications`, `invites` |

Engagement, profiles and scores are computed, never stored, apart from the score breakdown written with each `recommendation_items` row for the admin Rows page. `recommendation_off_taste_picks` likewise records what a run decided, which picks the median rule left out, because the admin pages may not call the engine.

**Categories (8.3).** `title_judgements` holds the call a title's standing judgement came from, and through it the run, so the model and the wording (`category_versions`, with each definition as it was asked in `category_definitions`) are stored once. `category_calls` is the ledger: one row for each batch or single request, with the most it can cost, booked before it is sent, and its cost once known. `category_runs.provider` says who was asked: a request to the host is a call that costs nothing. `category_call_titles` holds where each title stood in a call, the hash of what it was judged by, and what came of it. Partial unique indexes allow one open run of a kind, and one open call for a title. Slugs are text with no table to point at, as in `concept_tastes`.

Beyond foreign keys and checks, triggers guard these rules: `library_snapshots`, `impressions`, `taste_dossiers`, `curator_runs`, `curator_picks`, `curator_pick_sources`, the four tables of the traces (7.5), `verdicts` and the three tables of the comparisons (9.7) reject `UPDATE` and `DELETE`, and an audience without a viewer is rejected at commit. A curator run is therefore inserted once, when it has ended, and its counts are not stored: they are those of its picks.

**Denormalised copies**, each with its reason and its guard:

- `job_runs.outcome` follows from `finished_at` and `error`. It names the state that `/health` and the scheduler read. A `CHECK` ties the three: a running job has neither, a succeeded one only an end, and a failed one both, the error being empty when the failure has no text.
- `verdicts.run_at` and `verdicts.row_id` are the run's time and the item's row. A verdict imported from another database has no run here, and the figures and the backtest still need both. A trigger writes them from the run whenever `run_id` is set, over whatever was given, and the table admits no update.

`users`, `sessions`, `credentials` and `verifications` are the sign-in library's, under the names of `.claude/rules/database.md`, and keep its shape, which departs from the rules in these ways: ids are text the library makes; `users.email` is made up from the user name, as the library requires an address and nothing is sent to it; `users.name` and `display_username` repeat the name typed; `role` is text; and `banned`, `ban_reason`, `ban_expires`, `impersonated_by`, `image`, the token columns of `credentials` and the table `verifications` are unused. `users.viewer_id`, `users.notifications_from`, `users.push_when` and `invites` are ours.

`imdb_ratings` has no foreign key to `titles`: it holds IMDb's whole dataset, so a title added later has its rating already.

`favourite_people` is a view of the loved people, kept for the version that served while `person_tastes` replaced the table.

Some columns look like copies and are not:

- `confirmed_at` of `title_opinions` and the four tables of tastes equals the answer's date for an answer given since the present levels, and is later for one from before that was looked at again (8.3). It says when the viewer last had a say, the date from when the answer counts. A check keeps it from being the earlier of the two.
- `users.notifications_from` is the same moment as `created_at` for an account made since the notification centre exists, and that of the migration for an older one.
- `opinion_dismissals` holds what a _Not for {viewer}_ replaced in `title_opinions`, which keeps the latest answer alone. It applies only while that answer has the same time as the record.
- `external_watches.from_dismiss` says that the Dismiss page added the mark, so its undo leaves every other mark. A mark saved on the Label page is no longer the Dismiss page's.
- `title_sources.first_seen_at` is when the title entered the catalogue from that source, a fact of its own that no other table holds. For `library` it matches the first snapshot only because `sync` writes both at once.
- `titles.home_release_date` is an upstream fact, the earliest digital, physical or TV release in the configured regions. The release dates it comes from are not stored, so no other data holds it, and `home_release_checked_at` records when TMDB was asked. A change of `releaseRegions` is followed by a re-check (6.1).
- `recommendation_items.row_id` is an identifier, the id of the row's catalog. It is built from the audience and the title type, matched whole and never parsed.

### 10.4 Jobs

| Job | Does | Schedule (configured timezone) |
|---|---|---|
| `sync` | Stremio library to `library_snapshots` | Daily 05:30 |
| `enrich` | TMDB details for titles missing them; home release dates of recent films; episode data for library series | After `sync` |
| `ratings` | IMDb dataset download and upsert of new and changed rows | Daily 05:45 |
| `imdb-genres` | IMDb's `title.basics` download; the genres of the catalogue's titles are made to match it | Daily 05:50 |
| `expand` | Catalogue growth from section 4.2 | `tmdb_related` daily after `enrich`, the rest Sunday 06:00 |
| `embed` | Vectors for new or changed titles | After `enrich` and `expand`, last in the daily and the Sunday chain |
| `categories` | Judges what has come in or changed, and takes in batches (8.3). Scheduled only while on and run by the API; `--all` starts the run over the catalogue | Daily 05:55 |
| `rebuild` | A new recommendation run | Daily 06:15, and after a curator ingest |
| `mark-watched` | Marks and unmarks films in Stremio (4.4). Records nothing while off, or with nothing to do unless its last run failed | After each `rebuild` |
| `versions`, `versions:report` | A comparison of two versions of the engine to ask about, and what was answered (9.7) | By hand |
| `push` | Notifies the devices of what is new, once a day at most for each person (8.3). A missed one is not made up | Daily 08:30 |
| `prune-lookups` | Drops the lookups of 8.3 that are over a day old. One with an addition that never ended is kept for a week | Daily 08:55 |
| `backfill` | Collection and production companies of titles enriched before they were stored (4.1), 5,000 a run; `--all` asks about every one left | Daily 09:00 |
| `dossier-refresh` | Section 7.4. Scheduled only while on and run by the API; also run on request | Sunday 05:00 |
| `curator` | Section 7.2. Scheduled here while on and run by the API; run by the host, the scheduler leaves it out and the host starts the chain | Sunday 06:30 |
| `backup` | `pg_dump` to the mounted backup directory, keeping 8 | Sunday 07:00 |

Each job writes a `job_runs` row with its start, end, outcome and the rows it read, wrote and skipped. A count only one job has goes in `job_run_counts`: `enrich` counts the episodes added and updated, `ratings` the ratings inserted and updated (its skipped rows are the unchanged ones), and `embed` the titles embedded, re-embedded, unchanged and failed. `curator-brief` records the titles and dossiers it printed as its rows read, and logs the count of each section and the brief's length. A job that fails leaves the previous data in place. A `rebuild` with no title to place fails, so that the previous run stays the latest.

`ratings` downloads the file to a temporary one first, so the download's timeout does not count the database's time, then loads and merges it in one transaction. It is a chain of its own, so a bad download stops no other job. A row that left IMDb's file keeps its last rating.

`imdb-genres` is a chain of its own for the same reasons. The file was 233 MB gzipped on 25 December 2026; reading it for 28,000 titles took about 4 s and peaked at 260 MB. It replaces the table's content in one transaction, writes nothing when nothing changed, and refuses a file that names no title of the catalogue. A title added during the day has no IMDb genre until the next run.

`backup` leaves out the rows of `title_embeddings` and keeps its definition: vectors can be recreated from the catalogue for about $1, and they would make up more than 90% of the dump. After a restore, `embed` runs once, then `rebuild`.

`expand` takes the sources to run as arguments, and `tmdb_related` when given none. Its `job_runs` name includes the sources, such as `expand tmdb_related`, so the daily and the weekly run are counted apart; the counts per source are in its log. `curator` is a chain of two jobs, `curator-brief` and `curator-ingest`, around the agent run. Two unscheduled jobs also exist: `migrate`, run on each deploy, and `dossier-draft`, run once. The `schedule` mode runs this table inside a container, so an instance needs no host cron or timers. A job that fails stops the jobs chained after it. Jobs that run after one another form a chain, and one chain runs at a time. On start-up the scheduler runs any chain whose last scheduled time was missed: one in which not every job has succeeded since then, unless one has failed after those before it ran, so a chain cut off by a restart runs again and a failed one waits for its next time. The `curator` run costs money, so it is stricter: a run that started, whatever became of it, is not repeated before its next time, and a missed time is made up only once the curator has run before and not when it passed before the admin's latest choice (8.3), so that a first deploy, or turning the curator on for the first time, pays for nothing until Sunday. The times above are defaults; configuration can override them. `migrate` also runs when `serve` starts, and writes no `job_runs` row, because the table may not exist yet. The ticket that adds a scheduled job adds it to the schedule. `backfill` is the last chain of the day, so that it holds up neither the rows nor the curator, a start-up never runs it, and no requested rebuild is held back for it. The same goes for `prune-lookups`, just before it. `dossier-refresh` is a chain of its own and early, so that neither its failure nor a slow reply reaches the curator, and a start-up never runs it.

**Work for the host.** `curator:ask`, `dossier-refresh:ask` and `categories:ask` are what the host's script runs to learn what is due (8.3). Each notes that it was asked, and prints nothing while its feature is off, another provider's, or not due. The host's time is the chain's own: from it on, the first question gets the work, and the round is recorded in `job_runs` under the job's name, so that it is given out once whatever becomes of it. Scripts that ask at once are answered in turn. A time before the admin's choice is left out, and so is a week in which the API or an older script made the picks; nor does the scheduler make up for a round the host had. A script from before `curator:ask` calls `curator-brief`, which is refused once the curator was switched off or left to the API in the app; that job and `curator-ingest` are refused too for a week whose round was given out and whose picks are in. `curator-brief --date` always prints. The curator's work is its brief. The others print one request a line: the model, effort, prompt, schema and input that the API would get. `dossier-refresh:take` and `categories:take` read those lines again with the answers, and are recorded as `dossier-refresh` and `categories`. Titles not brought back within `host_answer_hours = 3` count as never asked, and an answer for them that comes later is refused once they were released. A dossier not brought back has had its attempt for the day; a late one is still saved if no version was written since it was given out. A refresh asked for on the Dossier page waits for the script in the same way, under `dossier-refresh:ask` in `job_requests`, which the scheduler leaves alone.

**A change of the clock.** A time or the time zone saved in the app (8.3) is dated, and the scheduler reads it within 15 seconds, with no restart. It never has a paid chain (`curator`, `categories`, `dossier-refresh`) run a second time: after such a change a weekly one does not start by itself within `moved_weekly_gap_hours = 72` of its last start, and a daily one not within `moved_daily_gap_hours = 20` nor on the same calendar day. That holds for the scheduler, its catch-up at a start and the round given to the host's script, and a time that had passed when the change was made is not made up for. A change of the time of another job holds nothing. What may be done once a day, a dossier's refresh and a phone notification, counts a day that the change may have made new as the same one, for `moved_daily_gap_hours`. Every page that says when a job is due gives the time it will really start.

**A failed read of the library** is told apart by how its error begins: the API answers an ended key with status 200 and `{"error":{"code":1,"message":"Session does not exist"}}`, which is recorded as a refused key; no reply, another status or a reply that is not JSON is recorded as no answer from Stremio.

**Requested jobs.** A page cannot run a job, so it writes a row of `job_requests`: the job's name and its one argument. The scheduler looks every 15 seconds and runs the oldest waiting one in the same queue as the chains, so that none runs beside another, one at a time, so that a chain that falls due goes before the next. A request that already waits is not written twice. One that was taken is never run again, also when the process died. A request made with no scheduler running waits for it.

**Categories.** `categories --all`, started by hand, judges the catalogue in batches of the Message Batches API, at half the price and answered within a day. It books a batch, hands it over and ends. The scheduler looks at the batch every `category_poll_minutes = 10` (`categories-next`, a requested job, so a restart forgets nothing), stores what came, and hands over the next, up to `category_batch_requests = 500` requests each, most voted titles first, until none is left or a limit is reached. Like a requested rebuild it does not start within 30 minutes before a chain. The daily run judges what has come in or changed since the first run with single requests, at once and at the full price: at most `category_new_per_run = 200` titles, `category_new_at_once = 4` requests at a time, no new one after `category_new_minutes = 8`, so that the rows are not held up. The same is done after titles were added on a page or by `expand`, and before the rebuild of a curator run. Until the first run over the catalogue was started, none of this sends anything.

- **Limits.** `maxPerRunUsd` and `maxPerMonthUsd` (10.8). A call is sent only if the most it can cost fits in both beside what is spent and booked: its input counted at two bytes a token and every reply at its limit of `category_max_tokens = 12000`. Real costs are about a third of that, so a run goes on in smaller batches as costs become known.
- **Never paid twice.** No paid request is repeated by the client. When the reply to a batch is lost, the batch is looked for by the names of its requests before anything is sent again. A single request whose reply is lost counts at its most and as a failed try, so its titles are asked about alone and at most `category_max_attempts` times. A batch the API no longer knows, as when the key was changed, stays booked at its most and ends the run: only a person sends its titles again. The database refuses a title a second open call.
- **By the host** (8.3): the new titles of a day alone, at most `category_new_per_run`, in the same requests, booked as calls that cost nothing. None while a run is under way with the API, and none by the API while the host holds titles. A reply of no use counts as a try, and a failure of Claude Code as never asked. A request may take `category_host_minutes = 5`. Titles that come in during the day wait for the next morning.
- **Failure.** The chain is its own, so nothing it does stops the rows. A busy or refused request, an outage or a reached limit leave titles waiting for the next run, with their rules or their earlier judgement.
- **Switched off**, nothing is sent; a batch that is on its way was paid for and is still taken in, and stored judgements still count.
- `--status` prints what is judged, what waits, what a run would cost, what was spent, and every run that is not over with how many titles are with the API or the host. `--titles <file>` judges the titles of a list. `--export` and `--import <file>` carry judgements between databases as JSON lines, so that none is paid for twice; a title whose input differs is left out.

**What a page waits for** (`lookup`, `add` and `bring`, 8.3 and 4.2) runs in a second lane of the scheduler, looked at every 2 seconds, one job at a time and beside the chains. These jobs take seconds and call only TMDB, so none waits for a chain and no chain, the curator's among them, waits for one. A lookup or an addition goes before the `bring`s that wait. All jobs of the process share one pace of requests to TMDB. They write no `job_runs` row: a lookup and an addition keep their own outcome. The vectors they ask for (`embed-added`) run in the first lane, and like a rebuild do not start within `rebuild_hold_before_minutes` before a chain: the service can be slow to answer.

**Notifications.** `push` is a chain of its own, so its failure stops no other job, and a start-up never runs it, so that none arrives at an odd hour. Without keys or a device it sends and records nothing. A send that fails is recorded in `job_runs` as `push`, or as `push right after` for the run that follows a player's event, inside `sync-finished`, whose own work is done by then. A send gives up after 10 seconds, and the push service keeps a message a day for a phone that is off.

**After a player's event** (4.4) the scheduler runs `sync-finished` for all the titles that wait, and `sync-finished-again` for those that need a second look. Both are requested jobs of the first lane, wait like a rebuild while a chain is within `rebuild_hold_before_minutes`, and are recorded in `job_runs` as the `sync` they run. No rebuild follows: the rows change with the daily one.

**Rebuild requests.** The setup page's _Apply now_ asks for a `rebuild`, and so do stored answers: a rating or its undo (not a skip), a taste (not a skip), who watched and its undo, a label, and _Not for me_. A verdict changes no row and asks for none. There is one waiting `rebuild` at most. One asked for by answers carries `not_before`, `answers_rebuild_wait_minutes = 30` after the last of them, and each new answer moves it, so that a run of answers gives one rebuild; _Apply now_ clears it. Anyone signed in may use _Apply now_, but not within `apply_gap_minutes = 5` of the last rows made. No requested rebuild starts within `rebuild_hold_before_minutes = 30` before a scheduled chain, so that no chain, the curator's among them, waits for one; one from answers also does not start within `rebuild_hold_after_minutes = 60` after it. A chain run outside the scheduler (the host curator, a job run by hand) is not seen. A rebuild on the same day from the same data places the same titles: rotation counts only the days before (6.6), and the exploration draws are seeded by the day.

### 10.5 Secrets and private data

- Secrets come from the environment only (an `.env` file beside the compose file, mode 600): `DATABASE_URL`, `ADDON_TOKEN`, `AUTH_SECRET` (signs the session cookies; `serve` and `job migrate` do not start without it), `STREMIO_AUTH_KEY` (not needed once Stremio is connected in the app), `TMDB_API_KEY`, the embedding provider's key, the curator runtime's key if it needs one (`ANTHROPIC_API_KEY`, read by the `curator`, `dossier-refresh` and `categories` jobs while the API runs them; the pages only check that it is there, and say no more than that), `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (the pair that signs notifications, which `deploy/update.sh` makes where there is none; without both, none are offered), and optional monitor ping URLs, one per job, as `MONITOR_URL_<JOB>`.
- The one secret that does not come from the environment is the key of the Stremio account connected in the app (8.3). `stremio_connection` holds it encrypted with AES-256-GCM, with a fresh nonce each time, under a key derived from `AUTH_SECRET` for this use alone (HKDF-SHA-256). The weekly dump holds that encrypted value, which is of no use without `AUTH_SECRET`. The key goes to no page, reply, log or error, and the code of a connection to no log and no table.
- Of a player's event only the day and the kind are kept, as a count. A finished title's request for a `sync` holds its id and the time of the event, and is deleted when the `sync` starts. When a title was last watched is in the library itself.
- The addon URLs of other installed addons are never read, stored or logged. Stream addons commonly carry a debrid API key in their URL.
- A watch history is personal data, and so is a curator trace (7.5). Real captures live in `.private/`, which is git-ignored. Committed fixtures, examples and documents are synthetic and name no real viewer.
- Logs and `job_runs.error` never contain `STREMIO_AUTH_KEY` or the connected key, `ADDON_TOKEN` or the database's connection string; error text leaves out query parameters. The token is stripped from request logs, a page is logged as its route's pattern, and a player's event without what was played. No page or log shows a password, a session or the token, and an invite link is shown once, to the admin who made it. The one-time code of the first account is the one secret logged, and is useless once used.
- Nothing leaves the instance except calls to the configured upstream APIs. There is no telemetry.

### 10.6 Deployment

One compose project, the same for every household:

- **Containers:** `app` (mode `serve`), `scheduler` (mode `schedule`, same image) and `db` (`pgvector/pgvector:pg19`, a named volume, reachable only on the project's internal network).
- **Ingress:** Stremio clients require HTTPS. `app` listens on `127.0.0.1:8080` by default; the household puts a reverse proxy or a tunnel in front. `deploy/README.md` shows a Cloudflare Tunnel and a Caddy example.
- **Access:** an identity-aware proxy cannot sit in front of the addon routes, because Stremio clients send no credentials. The path token is the addon's only protection, and the pages have accounts of their own. A leaked token exposes recommendations; it exposes no page, no streams and not the Stremio account. Rotating the token means reinstalling the addon.
- **Overrides:** host-specific settings (networks, labels, memory limits, removing the published port) go in `deploy/local/compose.override.yaml`, which is git-ignored.
- **Memory:** the engine is sized to run with `app` and `scheduler` at 768 MB each and `db` at 1 GB. The committed compose file sets these as limits; an override can change them.
- **Backups:** the weekly `backup` job writes a gzipped `pg_dump` (the client in the image has the server's major version) to the mounted `deploy/backups/` directory, mode 600, without the vectors (section 10.4), checks that the dump is complete and only then keeps the 8 newest. `app` mounts the directory read-only, for the status page (8.3). A one-shot `backup-init` service hands the directory to the image's unprivileged user. `BACKUP_DIR` names the directory inside the container, `/backups` by default. The database is the only state.
- **Monitoring:** `/health` for an HTTP monitor. Each scheduled job can ping a push-style monitor URL on success (Uptime Kuma, Healthchecks and similar).
- **Updates:** `deploy/update.sh` pulls, continues with the script it has just pulled, adds an `AUTH_SECRET` to `deploy/.env` if it has none, builds, migrates, runs `rebuild`, restarts and checks `/health`.
- **First start:** `app` applies pending migrations before it listens, and `scheduler` waits for it to be healthy, so `docker compose up -d` is the only step.
- **Failure mode:** if the instance is unreachable, its rows are missing from Stremio and everything else in Stremio works.

Nothing about the maintainer's own server appears in this repository. It is described in the server docs (`.private/infra/`, git-ignored), and its settings are in `deploy/local/`.

### 10.7 Local development

`docker compose up -d` starts Postgres with pgvector locally. `pnpm dev` serves the addon on `localhost`. Jobs run with `pnpm job <name>`. The database's host port is 5432; `POSTGRES_PORT` changes it. Tests that need a database use others on the same server, named after the one in `DATABASE_URL`: `<name>_test`, which each run makes anew and migrates, and one copy of it for each worker, `<name>_test_<n>`, which the run empties before each test and drops at its end. The harness never connects to the database that `DATABASE_URL` names. Nothing in the test suite calls Stremio, TMDB or an embedding API.

### 10.8 Configuration

`config.json`, mounted into the containers and parsed by a Zod schema at start-up. A malformed file stops the process with a message naming the field.

It gives a new instance its values. What the admin saves in the app (8.3, _Settings_ and _AI features_) wins over it from then on, and the app and the scheduler take it with no restart: every request and job asks one place for the settings that hold (`src/db/settings.ts`). Saved values pass the same checks as the file's. One that no longer passes them, or a time zone that PostgreSQL no longer lists, is left out, with a line in the log, and the file's counts again, so that it stops nothing. While the settings cannot be read at all, the pages and the manifest answer with an error, the scheduler keeps the times it has and starts no paid chain, and a job fails. The addon's `id` and `name`, and which viewers there are with their slugs, are read from the file alone.

```json
{
  "viewers": [
    { "slug": "alex", "name": "Alex" },
    { "slug": "sam", "name": "Sam" }
  ],
  "region": "GB",
  "releaseRegions": ["GB", "US"],
  "language": "en-GB",
  "timezone": "Europe/London",
  "addon": { "id": "community.stralgo", "name": "Stralgo" },
  "rows": { "shared": "For Us", "viewer": "For {name}", "single": "For You", "picks": "This Week's Picks", "because": "Because You Watched" },
  "curator": { "enabled": true, "runtime": "api" },
  "dossierRefresh": { "enabled": false },
  "categories": { "enabled": false, "maxPerRunUsd": 5, "maxPerMonthUsd": 10 }
}
```

- Only `viewers` and `region` are required. An unknown field is an error. A viewer slug holds lowercase letters, digits and hyphens, and is not `us`, which the shared rows' ids use. The defaults are:

| Field | Default |
|---|---|
| `releaseRegions` | the `region` alone |
| `language` | `en-US` |
| `timezone` | `UTC` |
| `addon.id`, `addon.name` | `community.stralgo`, `Stralgo` |
| `rows.shared`, `rows.viewer`, `rows.single` | `For Us`, `For {name}`, `For You` |
| `rows.picks`, `rows.because` | `This Week's Picks`, `Because You Watched` |
| `curator.enabled` | `false` |
| `curator.runtime` | `api` |
| `dossierRefresh.enabled`, `dossierRefresh.runtime` | `false`, `api` |
| `stremioMarks.enabled` | `false` |
| `categories.enabled`, `categories.runtime` | `false`, `api` |
| `categories.maxPerRunUsd`, `categories.maxPerMonthUsd` | `5`, `10` |
| `schedule` | empty |

- `enabled` and `runtime` of `curator`, `dossierRefresh` and `categories` are the values of a new instance: what the admin chooses in the app (8.3, _AI features_) wins over them. `runtime` is `api` (the scheduler runs the feature through the Claude API) or `host` (Claude Code on the host does, and the host's script asks for the work). It has no effect while the feature is off.
- **The host's scripts** are in `curator/host/`: `due.sh`, started every few minutes by the host's own timer, asks for each feature's work and starts an agent only when there is some. The host calls the app, never the other way round: the containers have no Claude Code and no access to the host. The agent gets no tool, but for the curator's web search, and no key.
- The optional `schedule` object overrides the job times of section 10.4. Its keys are the names of the jobs that start a chain (`sync`, `ratings`, `imdb-genres`, `categories`, `rebuild`, `push`, `expand`, `dossier-refresh`, `curator`, `backup`), and each value is a time of day as `HH:MM` in `timezone`; the `expand`, `dossier-refresh`, `curator` and `backup` chains stay on Sunday. A key that starts no chain stops the scheduler with a message naming it.
- `language` must be a well-formed language tag, such as `en-GB` and not `en_GB`. `timezone` must be an IANA zone that Node knows and, for `serve` and the scheduler, one that PostgreSQL lists in `pg_timezone_names` (letter case aside): each checks it when it first connects, and stops with a message naming the field and the value. A job run by hand does not.
- The file's path comes from the `CONFIG_PATH` environment variable, defaulting to `./config.json`.
- Configuration holds nothing secret and nothing about taste. Secrets are in the environment; taste is in the database.
- Scoring parameters are not configuration. They live in `src/engine/params.ts`, are tuned against the backtest, and ship as code.

### 10.9 Licences and attribution

- IMDb's datasets are licensed for personal, non-commercial use. An instance downloads them itself; the project never redistributes them. This rules out running stralgo as a paid or hosted service.
- TMDB requires its logo and its notice, placed prominently, in an "About" or "Credits" section (https://www.themoviedb.org/api-terms-of-use, https://developer.themoviedb.org/docs/faq). IMDb requires its statement and names no place for it. Both stand on the _About_ page at `/about`, one tap from _More_, for everyone signed in, and in the README. No other page carries them.
- The embedding documents of section 4.6 hold public catalogue metadata only: nothing about the history or the viewers. On a billed account Google does not use them for training and logs them for a limited period; free quota may be used and reviewed, except for users in the EEA, the UK and Switzerland (https://aistudio.google.com/docs/terms).
- The categories send the Claude API public catalogue metadata only: name, year, type, genres, keywords and overview. Nothing about the history, the viewers or their answers.
- The project is not affiliated with Stremio.
- The project's own code is under the MIT licence (decision D14).

---

## 11. Decisions

| # | Decision | Status |
|---|---|---|
| D1 | Self-hosted compose project, one instance per household | Decided 23 Dec 2026 |
| D2 | One profile per configured viewer plus a shared score; the shared row comes first | Decided 23 Dec 2026 |
| D3 | TMDB for metadata and candidates; IMDb datasets for ratings | Decided 23 Dec 2026 |
| D4 | Embeddings in v1, in pgvector | Decided 23 Dec 2026 |
| D5 | Addon protocol implemented directly in Hono, no SDK | Decided 23 Dec 2026 |
| D6 | The maintainer's production hostname. Recorded in `.private/infra/`, never here | Decided 23 Dec 2026 |
| D28 | New titles lead _This Week's Picks_ (27 Dec 2026): two thirds of the picks, 90 days, a series new by its first episode alone, and the agent's one correction also asks for newer titles (7.2). The new picks are shown before the older ones, whatever their scores (6.8) | The maintainer's wish; the numbers are starting values. Three real runs of each prompt on one brief and one day: 37 of 42 valid picks new with the new prompt, none corrected, at $1.42 a run; 9 of 40 with the old one, and 24 of 49 once each was corrected, at $1.65. The catalogue already held 40 of the 42, so the gain is which titles are brought forward, not titles the engine lacked. Look again if quiet weeks bring new titles the household does not want |
| D27 | The curator's harness (27 Dec 2026): one correction, a trace of each run and a score, in our own code. No agent framework: the steps are a line with one agent in it, and the correction is one condition. Look again if the curator gains several tools of its own, or works in parallel | Built 27 Dec 2026. One real run each on the same library with 12 searches in the first round: the API took 45 s and $1.42 (297,133 input tokens, about 24,800 a search, against 13,500 in D7), 14 of 17 picks valid; headless Claude Code $0.53 at API prices, 12 of 15 valid. All six rejected picks had been seen before. Neither run needed a correction, so the headless one was then corrected on purpose: 3 searches and $0.18 gave 3 replacements, 2 of them valid. Of the valid picks 3 of 14 and 2 of 12 were new at home, and the catalogue already held 14 of 14 and 8 of 12 |
| D7 | Curator runtime. The default reference runtime is the Claude API with web search, run inside the scheduler. Headless Claude Code on the host under its own unprivileged user stays an option for other households, and the choice can be revisited. Trial S5 (T007), one run each on the same brief with `claude-opus-5-6` and a limit of 15 searches: the API took 63 s and cost $1.10; headless took 54 s on a plan ($0.51 at API prices). Rated blind, the two gave picks of equal quality, so the choice was not made on quality. The scheduled run sends no structured-output format, unlike the trial: structured outputs do not support the output schema's constraints, so the prompt, the extraction and the ingest's strict validation hold the contract | Decided 23 Dec 2026 |
| D8 | Embedding model and provider: `gemini-embedding-2` (Google, hosted) at 768 dimensions, key `GEMINI_API_KEY`. About $1.50 to embed 50,000 titles at $0.20 per million tokens; a billed account is needed, because the free tier's 1,000 texts a day cannot fill the catalogue. Spike S4 (T006): leave-one-out over 91 watched titles in a pool of 2,000 gave recall@100 of 0.24, against 0.07 for `voyage-4` and 0.11 for `embeddinggemma-2` on CPU. A blind reading of 12 neighbour lists leaned to `voyage-4`, without separating the three. 1,536 and 3,072 dimensions did no better than 768. The CPU model did not fit safely in the memory sizes of section 10.6. **Retested on real answers (26 Dec 2026, 9.2): kept.** 6,000 titles, the same for every candidate, 976 held out answers in the open and 126 reserved; engine as of commit `2791e20`, loved people counted in full; figures for `viewer-1` and `viewer-2`. The present vectors alone tell liked from disliked at 0.677 and 0.642 (films 0.717 and 0.653; series 0.567 and 0.532, not shown to beat chance), and the engine at 0.756 and 0.666. Through the engine, liked over disliked against the present, with 95% intervals: without cast and makers -0.005 and +0.012, without keywords +0.011 and -0.004 (both within noise), plot alone -0.040 and -0.058 (both worse), `voyage-4` +0.027 (0.001 to 0.057) and +0.021, `voyage-4-large` +0.019 and +0.029, `embeddinggemma-2` -0.003 and -0.040. Through the engine no candidate moved recall@100 beyond its interval. `voyage-4` for `viewer-1` alone passed the rule on the open answers, and by that rule the reserved ones overturned it (0.757 against 0.767, -0.092 to +0.073: too few answers to show the gain or to disprove it). Its gain was not there by similarity alone, where it read lower. So this is a tie that keeps the present model, not a win for it. Run again with loved people counted half (D24), on the open answers alone, no candidate passes: `voyage-4` +0.027 (-0.003 to +0.059) for `viewer-1`. To embed 28,010 titles again takes 4.3 to 4.4 million tokens, as each model counts them: `gemini-embedding-2` about $0.89 and 10 minutes; `voyage-4` $0.26 and `voyage-4-large` $0.52 at list price (free tokens cover both), about 8 hours for an account with no payment method, and a migration to 1,024 dimensions; `embeddinggemma-2` nothing, about half an hour on a laptop, with 2.6 GB of memory | Decided 23 Dec 2026, kept 26 Dec 2026 |
| D9 | One mixed catalog per row, or one per type | Decided 23 Dec 2026, revised the same day: _For Us_ and each viewer's row are one catalog per type, because the first real row held forty series and no film, as a single ranking lets one type fill a row. _This Week's Picks_ and _Because You Watched_ stay mixed, because each has one theme and is short; both types open correctly from a mixed catalog on the TV and web clients |
| D10 | Whether our rows can sit above Cinemeta's on the home board | Decided 23 Dec 2026: yes, because the home board follows addon order and the spike rows moved above Cinemeta's. A client that keeps its own saved row order puts new rows last until a sign-out and sign-in, which rows added later may need again |
| D11 | Backtest baseline numbers and the engine's first result. Baselines, measured 23 Dec 2026 over a pool of 26,538 titles with 15 hidden per viewer (recall@100, median rank): IMDb votes 0/15 and 4440 for `viewer-1`, 0/15 and 5212 for `viewer-2`; IMDb weighted rating 1/15 and 1392, 0/15 and 6220; TMDB recommendations 1/15 and 26539 for both (most hidden titles are not recommended by any visible one, and take the pool size plus one). 13 of the 15 hidden titles are the same for the two viewers. The engine's first result, taste alone (6.2) over the eligible candidates, on the same day and pool: 1/15 and 408 for `viewer-1`, 1/15 and 1358 for `viewer-2`. That equals the best baseline's recall@100 for each viewer, short of the 50% margin of 9.2. With the viewer score (6.4, its starting weights): 4/15 and 308 for `viewer-1`, 2/15 and 1539 for `viewer-2`, which meets that margin for both. 5 of `viewer-1`'s hidden titles and 6 of `viewer-2`'s are ineligible at the cutoff, so the most the engine could find is 10/15 and 9/15. Re-run with the answers of 5.1 in the engine and none given yet: the same figures, and no pairs for the `opinion order` measure. The result the parameters of this version give, tuned on 24 Dec 2026 (6.2), with the diversity re-rank: 5/15 and 394 for `viewer-1`, 3/15 and 1730 for `viewer-2` | Baselines measured 23 Dec 2026 |
| D12 | Open source, configuration-driven, no hosted service. No personal data, names or server details in the repository | Decided 23 Dec 2026 |
| D13 | Jobs are scheduled inside a container (`schedule` mode), not by host timers | Decided 23 Dec 2026 |
| D14 | The project's licence | MIT. Decided 24 Dec 2026 |
| D15 | Lifetime of the Stremio auth key. Fallback when it stops working: the sync fails and records it in `job_runs`, the addon keeps serving the last run, and the user puts a new key in `.env`. No account password is stored | Fallback decided 23 Dec 2026. A key ends with the sign-in session it came from: on 23 Dec 2026 a key copied from a signed-in session died after a sign-out (`Session does not exist`), so a household takes its key from a session of its own (`deploy/README.md`) |
| D16 | The pages have accounts, with registration off, and the token opens the addon only | Decided 25 Dec 2026. Stremio's clients send no credentials, so the addon keeps its token. Better Auth inside the app, so that no outside service is needed |
| D17 | Tuning on real answers (25 Dec 2026: 780 answers from `viewer-1` and 264 from `viewer-2`, skips apart). No value in `params.ts` changed, so the figures before and after are the same. **Answers help `viewer-1`'s opinion order. For `viewer-2` it is not shown.** Liked over disliked, on the held out quarter, profile without and with the answers: 0.60 and 0.75 for `viewer-1` (difference +0.15, 95% interval +0.05 to +0.25), 0.66 and 0.63 for `viewer-2` (−0.03, −0.20 to +0.14). With every quarter held out in turn: 0.57 and 0.73 (+0.11 to +0.21), and 0.63 and 0.68 (−0.02 to +0.12). Among titles of similar votes, with the answers: engine 0.70 and 0.63, IMDb votes 0.53 and 0.40. Favourite over liked stays weak: 0.65 for `viewer-1`, against 0.87 for the IMDb weighted rating. **Answers may cost recall.** On the 15 hidden titles `viewer-1` goes from 6 to 3 found (3 lost, none gained) and `viewer-2` stays at 3 (2 lost, 2 gained), which settles nothing. Over three successive windows of 15: from 19 to 10 of 45 for `viewer-1` (11 lost, 2 gained; by chance about 1 time in 44) and from 12 to 7 for `viewer-2` (7 lost, 2 gained; about 1 in 6). So a loss is likely for `viewer-1` and open for `viewer-2`. The cause is not known: with the likes alone, or the dislikes alone, `viewer-1` also found fewer over those windows (before the re-rank: 16 without answers, 11 and 12). **How many answers matter**, a random share of them scored on the rest, 40 draws: for `viewer-1` 25 raise liked over disliked by 0.03 (0.02 to 0.04), 50 by 0.05, 100 by 0.08, and about 585 by 0.16. For `viewer-2` no number of answers up to 198 raises it beyond its interval (25: +0.01, −0.01 to +0.03; 198: +0.05, −0.02 to +0.12). **Tried**, one at a time unless shown, on three of the four quarters of the answers: `like_neighbours` 5, 20, 40; `anti_weight` 0, 0.25, 0.35, 0.4, 1; 0.25 with `dislike_threshold_percentile` 0.95; `dislike_threshold_percentile` 0.5, 0.75, 0.95; `opinion_favourite_weight` 1, 3, 5; `opinion_liked` 0.25, 0.5; `opinion_disliked` −0.4, −1; `opinion_interested` 0, 0.2, 0.7; `opinion_not_interested` 0, −0.2, −0.8; `w_taste` and `w_quality` 0.65 and 0.10, 0.75 and 0, 0.45 and 0.30, 0.35 and 0.40. Only `anti_weight` 0.35 met the rule there: neither viewer's order over all pairs fell, and over the three windows it found 13 of 45 hidden titles against 9, and 11 against 7 (4 gained and none lost for each viewer: beyond the resampled interval, though by chance 1 time in 8). On the fourth quarter, which no choice had seen, it lowered liked over disliked from 0.757 to 0.744 and from 0.744 to 0.743 (both within their intervals), while favourite over liked rose from 0.46 to 0.56 for `viewer-1`. Its recall has no confirmation: the hidden titles are the ones the choice was made on | Every value kept, 25 Dec 2026: a change must lower neither viewer's opinion order. `anti_weight` 0.35 is the one to look at again with more dislikes from `viewer-2` |
| D18 | The front end | A React app served by the same Hono app, over a JSON API, in place of server-rendered pages. Decided 25 Dec 2026 with the design of `docs/design/`: one image and one container still, and no React or Vite in the runtime image |
| D19 | Stated tastes in the score (25 Dec 2026). A loved concept adds 0.01 and a _less_ one takes 0.01 (`w_concept = 0.01`, `loved_concept_value = 1`), so a _less_ on a concept is mild: 2.3 to 1.7 of a row's first 20. The rule was that no weight lowers recall@100 for plausible answers. It is relaxed here to "mixed sampled answers lower it by no more than chance", because _less_ answers alone cost `viewer-1` about 3% of the held-out liked titles found at every weight tried, 0.005 and up (6.4). A _less_ person takes `w_people` by their role (6.3, 6.4). A _less_ allows one surprise per audience in one week of three (6.6), from a title over `surprise_min_taste = 0.95` and `surprise_min_rating = 7.0`. The surprise's thresholds are likewise read as what gets a title back in after _less_ pushed it out: a held back title whose score still earns its place shows with its usual reason, in a 45-day replay 0.9 to 1.5 of a row's first 20. In that replay, with every row loaded daily and `less` on horror for both viewers, `viewer-1` got 3 surprise titles over 15 days, none in _For Us_ or for `viewer-2`; with sampled answers each audience got 1 or 2 titles over 7 to 14 days | Decided 25 Dec 2026. Both relaxed readings were taken by the build's orchestrator, for the maintainer to confirm |
| D20 | How a household sets itself up, and how answers reach the rows | A flow at `/start` whose progress is read from the data, and a requested `rebuild` after a quiet spell. Decided 25 Dec 2026. No progress is stored but _put away_, so nothing can drift from the data; a skip is the phone's own, and costs nothing if lost |
| D21 | Universes, studios and channels (25 Dec 2026). Universes are a list in code and their answers are kept with the concepts'; studios and channels are TMDB's production companies and networks, asked about from the data. All act through the concept component at its weights. TMDB's collections cover films alone, so a universe's series are found by keyword, and only where TMDB tags them | Decided 25 Dec 2026 by the build. The titles stored earlier get their companies at about 30 a second (600 measured), so 28,000 take about 15 minutes, or 6 daily runs |
| D22 | When a title is about a concept (25 Dec 2026). One keyword no longer makes a member: a telling mark does, or two loose ones, of which the overview may be one, and IMDb's genres are loaded for series (8.3, 10.4). Weights per keyword, closeness to clear examples by vector and a language model as judge were not needed: rules of marks passed the test set, can be read and tested, and cost nothing. A _never_ removes fewer titles than before, borderline ones included | Decided 25 Dec 2026 by the build. The test set in `fixtures/concepts/` is the measure; the marks were adjusted against it, so it does not measure titles outside it |
| D23 | The full test of the engine (9.2), on the answers of 25 December 2026: 808 from `viewer-1` and 294 from `viewer-2`, skips apart, no verdicts, and no tastes but where said. **Order holds, recall is small.** Against IMDb votes, IMDb weighted rating and TMDB recommendations over the same eligible pool, the engine finds 7 of 45 and 4 of 30 recent watches in its first 100 and the best baseline 2 of each. Of the hidden titles 8 and 5 were not yet out at the window's cutoff, but only 1 of each was still not out on the day it was played, so the test cannot say that films are a weak spot. On the open quarters IMDb votes order `viewer-1`'s answers as well as the engine does (0.69 against 0.68). On the sealed quarter it orders liked over disliked at 0.77 and 0.69, the best baseline at 0.63 and 0.59: beyond the interval for `viewer-1`, the same direction for `viewer-2`. **Taste** is the one part shown to earn its place (order falls by 0.10 to 0.19 without it, on the open and the sealed quarters). Removing any other part moves no primary figure beyond its interval, so none is shown to earn or to lose its place. **The answers cost recall** (17 to 7 of 45; 8 to 4 of 30, inside the interval) **and buy order** (`viewer-1`, sealed: 0.58 to 0.77). The choice of hidden titles, the titles the answers take from the pool, the age of an answer, the weights of the kinds of answer and `like_neighbours` do not explain it. Taking away the liked answers, or the answers on titles never played, recovers the recall, but so does taking away as many at random: what matters is the number of answers, not their kind. With a random quarter, half and three quarters of them gone, `viewer-1` finds 9, 11 and 14 on average. Scoring as the mean of the profiles with and without the liked answers on titles never played recovers part of it and loses order, so it is not recommended. `anti_weight` 0.35 finds 4 and 2 more watches with none lost and orders no worse, still inside the interval. **With the real tastes** of 26 December (31 and 7 loved people) titles of loved people take 16 and 11 of the first 20 places of the viewers' own rows at `w_people` 0.2, 12 and 6 at 0.1, 10 and 3 at 0.05; the sampled tastes, of 3 loved people, had 8 and 9 at 0.2. They raise `viewer-1`'s order from 0.68 to 0.72, but not once the loved people credited in the judged titles are left out (0.67), so whether people or concepts improve the engine cannot be told: they were stated after the watches and the ratings they are judged by. Up to half the audience labels changed at random moved no figure beyond noise | No value changed, 26 Dec 2026. The choice is the maintainer's |
| D24 | Loved people count half (26 Dec 2026). What the loved people of a title leave once its _less_ people are taken off is multiplied by `people_liked_share = 0.5` (6.3). With the viewers' real answers, titles of loved people take 12 and 6 of the first 20 places of their own rows, against 16 and 11 before, and 5 and 3 of _For Us_, against 8 and 5. That is the test of 9.2, which hides a quarter of the answers at a time; with none hidden it is 12 and 8 of their own rows, against 16 and 11. Every figure of D23 with loved people was measured with them in full, so a new run of the test gives others | The maintainer's choice from the figures of D23; no figure decides it. `w_people` is not halved: it also carries _less_, which keeps its effect. Nor is the affinity of a loved person: a loved and a _less_ person of the same role weight would no longer cancel, and the maintainer wants them to |
| D25 | Which Claude model sorts titles into concepts and universes (26 Dec 2026) | Recommended: `claude-sonnet-5-6` at effort `medium`, ten titles a request, with the definitions of `src/sources/category-definitions.ts`. A pilot gave three models the same 600 judged titles, apart from the 200 the definitions were tuned on. Precision and recall on the labels as they stand: Sonnet 94% and 94% for genres, 88% and 96% for themes; `claude-opus-5-6` 92% and 98%, 87% and 97%; `claude-haiku-5-5` 94% and 80%, 91% and 80%. Universes were all but perfect with each. Disputed labels judged afresh and blind put Sonnet's theme precision at 97%. Haiku at its best (effort `high`, one title a request, a wording tried in tuning; the run was added after the first results) made more errors than Sonnet (93 to 67 of 884 pairs, p = 0.003). The gap is in right categories left out (42 to 20), mostly of lesser-known titles. No difference was found in wrong categories named (51 to 47), which are what a _never_ acts on. Opus made as many errors as Sonnet (66) at 1.7 times the price. In a batch Sonnet costs $2.58 per 1,000 titles, so about $72 for 28,000 and at most $198 if every reply ran to its limit; Haiku at its best about $16 and at most $68. The maintainer chose Sonnet (26 Dec 2026); D26 has how it is used |
| D26 | Titles are judged once and stored (26 Dec 2026), in place of better rules over tags: 45% of the titles missing from their categories carry no tag that says so. A correction goes before the judgement, and the judgement before the rules, which stay for everyone who does not pay. The list changed with it: _Life stories_ and _Based on a true story_ are one, as are _School_ and _Coming of age_; _Magic_ is part of _Fantasy_; _Survival and disaster_ is two; _Slapstick_ and _Black and white_ are gone. Studios and channels are asked about from a short list by hand | Built 26 Dec 2026 and off by default. The five new or changed definitions were not in the pilot of D25: they are tried on labelled titles before the first paid run. 16,464 titles of the maintainer's catalogue can reach a row, about $43 at the pilot's cost, at most $121 if every reply ran to its limit |
| D29 | More levels of answer (27 Dec 2026), the maintainer's request: _Loved it_ and _It was fine_ on _Rate_, _All-time favourite_ on _Tastes_. _Fine_ is worth 0, and _Loved it_ what _Liked it_ is until a scorer uses grades. A favourite person counts 1.25 times a loved one and a favourite concept twice (6.4). No stored answer changed: those that said less than one can now are asked again, once, without a new date (8.3) | Built 27 Dec 2026. On a copy of the real library with 1,431 answers on titles and 577 tastes, the migration left every stored answer as it was, and the 280 places of the rows the same titles, scores and reasons before and after. The least worth that shows was taken for both kinds, since many of a viewer's places are of people they love already (D24) |
| D30 | Recent watching beside hundreds of ratings (27 Dec 2026). The ratings cost next watches because rated titles take the places among the 10 nearest: taking the 10 from the library alone brings back 14 of the 16 hits lost, and as many titles at random none (9.2). Four ways to give watching its say back were written down first: 3 of the 10 places kept for recent watches, a term of its own for closeness to a recent watch, a kernel in which weight and grade act, and the last two together | Decided 27 Dec 2026 by the rule set before the figures: **change nothing**. Keeping 3 places gained 5 next watches of 85 and lost none, too few to rule out luck, and lowered `viewer-1`'s order of liked over disliked by 0.030 (0.005 to 0.055). The others gained no more than they lost. The 180 answers given after 25 December 2026 were not read by any figure of this test and stay blind for the next one |
| D31 | The scale of taste (27 Dec 2026). Measured: in none of the six film and series rows does taste decide the first 20 places, by its share of the order or of the choice; quality, loved people, freshness and the watchlist do (9.2). Two scales that keep the size of a difference were written down with the rule before any figure: a standard score with the mean and spread of the percentile rank, and the chance of a like fitted to the viewer's own answers | Decided 27 Dec 2026 by that rule: **change nothing**. The standard score puts taste in charge of the top and loses next watches (17 to 9 of 85, 7 titles lost and none gained), with no gain in order. The chance of a like changes no figure beyond its interval. The 180 answers given after 25 December 2026 were not read and stay blind. Look again with verdicts on both scales: the standard score's rows hold fewer titles of loved people and, for `viewer-2`, more liked ones |
| D32 | What the notification centre stores (27 Dec 2026): only what an account read or cleared, one table for each thing an item is about. The items are worked out from the data at each reading, so a question answered anywhere is gone from every list at once, and nothing has to be kept in step (8.3). Reading them takes 13 to 23 ms on a copy of the real library, once a page. A series is over by the kinds of 5.1, but for one still coming out or taken up again (5.4) | Decided 27 Dec 2026 by the build. Look again if the list is needed more often than once a page |
| D33 | What a player's event may do (27 Dec 2026): bring the next `sync` forward, and nothing else (4.4). It is never a watch, since anybody with the address could send one, not every app does, and it says how far the player got but not how much was watched. Counted by day and kind only, so the devices are told apart by trying them one after the other, not by storing what each calls itself. The `library` events of the same version are not asked for | Decided 27 Dec 2026 by the build. The waits of 2 and 10 minutes are starting values: which devices tell, and how soon each writes the library, is seen only once they are tried |
| D34 | Phone notifications (27 Dec 2026). A device is kept with its sign-in, so that signing out ends it with no code of its own. What was told of is stored by item, as what was read is, since an item's time can move. The words are three fixed sentences, and the one about last night is used only when it is true. A run after a player's event tells of the titles the event named and no more, so that what no event told of comes the next morning, and the one a day is the calendar day in the configured timezone, so an evening notification leaves the next morning's free | Decided 27 Dec 2026 by the build. Look again once it has been used on the phones: the time of 08:30, and whether one a day holds back too much from those who chose right after |
| D35 | A title marked as watched in Stremio is asked about (27 Dec 2026), the maintainer's request: in the bell, on Home, and first on _Rate_. It reverses the choice to leave marks out because they do not say when a title was watched: the mark is dated by the snapshot that first shows it, for these questions alone. No gathered item: each question keeps its own id, and _Rate_ is where many are answered in a row | Decided 27 Dec 2026 |
| D36 | Who runs the AI features (27 Dec 2026), the maintainer's request: each is switched on or off in the app, and run by the Claude API or by Claude Code on the server. The choice is stored alone, by feature, and a feature without one follows `config.json`, so that an update changes nothing and no value is copied. A choice is dated, and no time due before it is made up for: one rule keeps a switch from starting a run and two providers from doing the same week. The server's script asks for work on the feature's own schedule, and the app says when, so the script holds no setting. The first run over a catalogue stays with an API, for its size | Decided 27 Dec 2026 by the build. Proved with stand-ins for the API and for Claude Code: how well Claude Code sorts titles beside the API was not measured. The limits in dollars stay in `config.json` for now |
| D37 | Jev, TypeSafe's classification model, for the categories (27 Dec 2026). It was to be a third choice beside the Claude API and Claude Code: about $5 against $40 for the titles that can reach a row, at its standard price of $0.042 per million input tokens. `jev-1.16.0` was tried on today's definitions, with a new cut of 0.65 taken from 5,337 labels, and compared with Sonnet's stored judgements on 300 other titles, each labelled whole and blind before any answer of Jev was seen. Of the genres and themes it names 81.6% belong, against 89.6%, and it finds 88.8% of the right ones, against 93.4%. Its errors are 11.2 points more of the pairs in play (9.0 to 13.4). On the five definitions that changed with D26 alone the gap is 5.7 points (-1.2 to 13.2) | Decided 27 Dec 2026 by the rule set before the first call, which was a lower end of the errors' gap above 7.5 points: **not offered**. It hangs on that limit, which came from the pairs judged one by one in an earlier test. These titles were labelled whole, and on the 32 titles labelled whole in that test the gap was already 10.1 (3.0 to 17.7). So Jev makes more errors than Sonnet by these labels, but it is not shown to do worse than it did before. At the earlier cut of 0.75, seen only afterwards, the lower end is 6.9 and Jev would have passed. The labels are a Claude model's, which may favour Sonnet. Look again with labels by a person, a new version of Jev, or a wish to pay less for less |
| D38 | The household's settings in the app (27 Dec 2026), the maintainer's request of 26 December. As for the AI features (D36): only what differs from the settings that hold is stored, so that an update changes nothing and the file still counts for the rest. One row with a column for each setting, and a table for the release regions and for the times. A viewer's name stays in `viewers`, marked as chosen, so that a start does not write the file's over it. A change of the time or zone is dated, and no paid chain runs a second time for it (10.4) | Decided 27 Dec 2026 by the build. The gaps of 20 and 72 hours are starting values. There is no way back to the file's value but to save it again |
| D39 | Connecting Stremio with a code (27 Dec 2026), the maintainer's request of 26 December. The sign-in by code of Stremio's TV apps, built from `stremio-core` since Stremio documents it nowhere; `STREMIO_AUTH_KEY` stays as the way back. The key is kept encrypted under `AUTH_SECRET`, the one secret in the database, so that a dump alone holds no usable one. The routes call Stremio themselves (8.3). _Disconnect_ only forgets, as it is not known what a `logout` with such a key would end | Built and tried against a stand-in. What an approved code answers, and whether signing out on the approving device ends the key, are checked after the deploy |
| D40 | Titles answered as seen are marked as watched in Stremio (27 Dec 2026), the maintainer's request of 26 December, also when one viewer alone has seen it. It is the app's first write to the account: `sync` still only reads, and `mark-watched` is the one job that writes (4.4). Off by default. Films only, as a series' episodes cannot be marked without a bitfield that later plays would mix with. The mark is taken out at `sync`, the one place every reader of the library stands behind, and not in the engine | Built and tried against a stand-in and on a copy of the real library: 361 films marked, the rows of both viewers unchanged. No write to a real account yet; how each device shows a mark is checked after the deploy |
| D41 | Blind verdicts on a version of the engine (27 Dec 2026). The titles that only one of the served engine and a version puts in a row's first 20 are asked about, with nothing that tells the side (9.7). The job runs by hand and builds `standard` unless another is named: it differs most from what is served and is the one whose rows and next watches disagreed (D31). A side is ahead with 20 answers each and an interval that leaves out zero | Built 27 Dec 2026. On a copy of the real library `standard` gave 102 and 108 titles to ask the two viewers about, half from each side, and `chance` 84 and 74. The served rows were the same title by title. No verdict yet |
| D42 | Genres go by what IMDb says (27 Dec 2026), the maintainer's request: a model's judgement of a genre is no better founded. A genre that IMDb gives decides for the 21 concepts that are the same thing, after a person's correction and before the stored judgement (8.3). IMDb's file holds three genres at most, and its terms allow no other source of the longer list on its pages, so a missing one is no "no". With fewer than three a missing one says a little more, but not enough: of the titles that the rules put in such a genre, the labels bear out 29 of 57, so counting it against would take out as many right ones as wrong, and 63 read of those the model put in were nearly all right. The judgements paid for stay: the wording they are known by leaves out what the model is told of IMDb's genres | Decided 27 Dec 2026. On a copy of the real library with 2,303 judged titles, 12,282 memberships are added and none taken away, 7,359 of them of titles that can reach a row: most in _Adventure_ (1,507), _Drama_ (1,399) and _Action_ (819). The model had left out 884 of them. The rows keep 35 to 40 of their 40 titles. _Adventure_ is the weakest: IMDb gives it to many cartoons and superhero stories, and the model agrees in 65% of the cases, against 93% for _Horror_. It passes the test set, so it decides; look again if its card shows too much that is no adventure |
| D43 | A notification each time (27 Dec 2026), the maintainer's request of the same day. _Right after we finish_ sends one for each look that finds a finished title, and only the morning keeps to one a day, which replaces that part of D34. A push of a title records whether it was sent right after a viewing, so that the morning does not count it; rows from before count as the morning's, which can hold one back on the day of the update alone. No tag, rather than one for each: nothing to name, and the notification centre closes what it finds on the device | Built 27 Dec 2026. Two pushes left two notifications in Chrome, and opening the centre cleared both |
| D44 | What somebody else watched (28 Dec 2026), the maintainer's request: a viewer who was not in the audience could not say whether they would watch it, so the answer they gave was false. One rule says who has seen a title (5.4), _I'd watch it_ lifts the library rule in that viewer's own rows, and a seen answer from outside the audience is asked about once, with no new column | Decided 28 Dec 2026 by the build |
