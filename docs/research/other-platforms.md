# stralgo with Jellyfin, Plex and others beside Stremio

Research of 2 January 2027 (spike S7, T156). It asks which other services could tell stralgo what was watched, which could show its rows, and what in the code assumes Stremio. Nothing of it is built. Where this document and `docs/SPEC.md` disagree, the spec is right. Viewers and watches in it are invented. The films are real in name alone: every file was a test picture.

"Read" means read on 2 January 2027 unless another day is given. "Not confirmed" means that no source was found or that it was not tried.

## 1. The recommendation

**Decided on 2 January 2027 (D94):** as suggested in the table. Line 0 is T164 and the history from Jellyfin T165. What a server holds and a list on it have no ticket until the history has been looked at.

The reason to do this is that more people could host stralgo, and not that anybody asked for it. So the order below goes by what self-hosters run today, and then by what each service allows.

**If one is built, it should be Jellyfin.** Each line can be answered with _yes_, _no_ or _not now_.

| # | Service | Suggested answer | Why | Cost |
|---|---|---|---|---|
| 0 | **stralgo with no Stremio at all** | **Yes**, if any line below is a yes | Today the daily work stops at its first job where no Stremio is connected (section 6.1). Nothing else here is of use to somebody without Stremio before that is mended, and somebody with Trakt alone gains from it too | 1 ticket |
| 1 | **Jellyfin** | **Yes**, and stop to look after line 0 and the history | 64% of those who answered a survey of self-hosters run it. It tells people apart, needs no password and no paid plan, and was tried both ways. Its weak side is the way out: our list is a playlist and not a row, and the official app for iPhone and Apple TV shows no playlists (section 4.3) | 4 or 5 tickets beside line 0 |
| 2 | **Nuvio** | **Not now.** First let somebody with an Android TV install the addon in it | By its code it takes the addon as it is, and sends the same player's events as Stremio. Those only ask for a look at the Stremio library today, so they tell nothing by themselves yet. Not tried | A trial, then 1 ticket at most |
| 3 | **Emby** | **Not now**, and the first to follow Jellyfin | It has the best way out of all: a row of ours, with our name, on top of one person's home screen, over its API. But 3% run it | 2 tickets after Jellyfin |
| 4 | **Plex** | **Not now** | 25% run it, against 30% a year before. History is good. A row on the home screen needs the server owner's Plex Pass, and is one person's only if it is hidden from each of the others. [Shortlist](https://github.com/stevezau/shortlist) does nearly this for Plex already | 3 tickets after Jellyfin |
| 5 | **Kodi** | **No** | A player on one device and no server for a household. Who uses it can send its history through Trakt today | none |
| 6 | Kobo, Calibre-Web, Kavita, Komga, Audiobookshelf | **No**, unless books are built | T155 suggests not to build books now. Section 7 holds only if that changes | not estimated |

Three findings carry this:

1. **Jellyfin and Emby know who watched.** Each member has an account, and the server keeps for each what was finished, how far the rest got and when. Stremio has one library for the household, and the question _Who watched this?_ exists because of that (SPEC §5.4).
2. **A server shows what it holds and no more.** A row of today's takes its 40 titles from a catalogue of some 28,000. Almost none of them would be on somebody's own server. So a row for a server has to be ranked among what is there, which is a change in `rebuild` and the largest part of the work (section 5).
3. **History from these servers can reach stralgo today, through Trakt.** Jellyfin and Kodi have a plugin for it, Plex a script (section 3.3). What is new in a connector of our own is the way out, and doing without a second service in between.

### How sure this is

**That people want it is not shown.** Nobody has asked for it: the repository has no issue, by anybody. The figures of section 2 say what self-hosters run. They do not say that they would run a recommender beside it, and the tools for the same that a search of GitHub finds are small: up to 3 stars for Jellyfin. For Plex there is [Shortlist](https://github.com/stevezau/shortlist), with 130 stars since July 2026: rows for each person from their own history and the server's library, hidden from the others. It is the nearest thing to this plan, and a sign that some want it. So the case is that the door would be open to many more people, and not that they are waiting at it.

## 2. What self-hosters use today

| Source, and its date | Jellyfin | Plex | Kodi | Emby | What it is worth |
|---|---|---|---|---|---|
| [selfh.st survey 2026](https://selfh.st/survey/2026-results/), 12 November 2026: "Media Streaming", 6,221 answers, several allowed ([figures](https://r2.selfh.st/surveys/annual/2026.json)) | **3,966 (63.8%)** | 1,576 (25.3%) | 320 (5.1%) | 199 (3.2%) | The best there is, and weak: whoever chose to answer one site's survey. The page does not say who was reached or when, and that several answers were allowed is seen from their sum alone (9,828). That it leans to open source is our guess |
| The same, 2025, 4,081 answers (in the same file) | 60.9% | 29.9% | 5.8% | 3.7% | Half as many answered, so a change of a few points may be other people and no change |
| [Home Assistant's analytics](https://analytics.home-assistant.io/), read: of 623,100 installations that report their integrations | 10,004 (1.6%) | **20,606 (3.3%)** | 7,277 (1.2%) | 822 (0.1%) | Real installations, and another crowd: who connected it to their home, not who runs it. **Here Plex leads two to one** |
| GitHub stars, read | 61,273 | closed | 21,732 | closed | Interest and not use |
| Docker pulls of the maker's image, read | 505 million | 939 million | none | 269 million | Counts updates and machines, over many years. No measure of people |

Of the services for books and sound, the survey names Audiobookshelf alone (1,518, 24.4%). Kavita, Komga and Grimmory each had fewer than 50 answers. In the same table Navidrome, for music, has 25.6%, and is left out as stralgo knows no music.

**Stremio is in none of these figures**, as it is no server that one hosts. Nothing was found that says how many of its users host anything. So how many people could use stralgo today is not known, and neither is how much larger the group would be.

Who was added to the ticket's list: Nuvio, because it uses Stremio's addons ([its TV app](https://github.com/NuvioMedia/NuvioTV) has 4,088 stars and made release 1.2.0 on 31 December 2026). Who was left out: Trakt and the streaming services, which [`outside-services.md`](outside-services.md) covers, and Navidrome.

## 3. What each service allows

### 3.1 For watching

| | Jellyfin | Emby | Plex | Kodi | Nuvio |
|---|---|---|---|---|---|
| **In**: what was watched | Finished, how far, how often, when last; likes and favourites. **Tried** | The same. **Tried** | Each finished play with its time and account; position of the rest; ratings of 1 to 10. **Tried**, but for a second person | Play count, last played and position, in the [API](https://github.com/xbmc/xbmc/blob/master/xbmc/interfaces/json-rpc/schema/types.json). Not tried | The player's events of SPEC §1.6, and more: an addon that names `library` is told of titles marked as watched ([code](https://github.com/NuvioMedia/NuvioTV/blob/03723d5ea5d99a8ac37ab780dd689ced6e1dab31/app/src/main/java/com/nuvio/tv/data/repository/AddonEventDispatcher.kt)). Not tried |
| By a message of its own | The [webhook plugin](https://github.com/jellyfin/jellyfin-plugin-webhook) of the project itself (v22, 8 September 2026), with the user's name. Not tried | [Webhooks](https://emby.media/support/articles/Webhooks.html), with Emby Premiere | [Webhooks](https://support.plex.tv/articles/115002267687-webhooks/), with Plex Pass | Not confirmed | As above |
| **Out**: our list | A playlist of one person. On the home screen only by a way round (section 4.3). **Tried** | A playlist, **and a row on that person's home screen**. **Tried** | A collection, and a row on the home screen with Plex Pass. **Tried without Plex Pass**: the collection works, the row is refused ([Plex Pass needed](https://support.plex.tv/articles/publishing-collections/), by a search engine's extract, as the page refused automated reading) | An addon of our own would have to be written. Not confirmed | The rows as Stremio shows them |
| Titles that the library does not hold | No | No | No | No | **Yes**, as with Stremio |
| **Tells people apart** | Yes | Yes | Yes: an `accountID` on each play | By profiles, which most do not set up (not confirmed) | Not in the events |
| **API** | [Documented](https://api.jellyfin.org/), and described by each server itself | [Documented](https://dev.emby.media/doc/restapi/index.html), the same way | [Documented](https://developer.plex.tv/pms/), version 1.2.5. The watchlist is not in it | [JSON-RPC](https://kodi.wiki/view/JSON-RPC_API), 14.2.1 in its source | Stremio's addon protocol |
| **Sign-in** | [Quick Connect](https://jellyfin.org/docs/general/server/quick-connect): a code that the member approves in their app, **no password**. Or a key of the admin. Both **tried** | A key that the admin makes, which opens the whole server. **Tried**. A way by code was not found | A code approved at plex.tv, and tokens that end after 7 days by the newer of its two ways | A name and password of the device | None: the addon's address |
| **Terms** | Free software, GPL-2.0. None on use | [Terms](https://emby.media/terms.html) of 16 August 2026: "personal, non-commercial" use of the software. Nothing on the API or on recommendations was found in the parts read | The API's document is under Apache 2.0. The [terms of service](https://www.plex.tv/about/privacy-legal/plex-terms-of-service/) refused automated reading. By a search engine's extract they forbid "substantially the same functionality" as Plex's. **Not confirmed**, and to be read by a person first | Free software, GPL-2.0 | Free software, GPL-3.0 |
| **Cost to the household** | None | None for what was tried. Premiere is said to be 4.99 USD a month or 119 once (secondary sources) | None for history. Plex Pass for the row: 6.99 USD a month by [secondary sources](https://www.notebookcheck.net/Plex-lifetime-pass-price-triples-to-750-as-monthly-subscriptions-cost-unchanged.1303078.0.html), and [749.99 once](https://www.plex.tv/blog/new-lifetime-plex-pass-pricing/) since 1 July 2026 | None | None |
| **Devices of the list** | A playlist: the web page, and **not** the official app for iPhone and Apple TV ([its list](https://github.com/jellyfin/Swiftfin/blob/main/Documentation/libraries.md): playlists are "Not supported"). Other apps not confirmed. A row: section 4.3 | The web page was **tried**. The [maker's post](https://emby.media/community/blogs/entry/631-emby-server-410-your-home-screen-your-rules/) of 28 December 2026 says that looks vary "by app and version". Which apps show it is not confirmed | Every app where the library is pinned in the side bar, by [its support page](https://support.plex.tv/articles/manage-recommendations/), which refused automated reading: not confirmed | That device | "Your phone, your desktop, and the TV", by its README |
| **What it holds of a person** | All of it on the household's own server | The same | The history on the household's server. The account, and who shares with whom, at Plex | On the device | Not looked at |
| **Verdict** | First | Second | Third | Left to Trakt | Try it by hand |

What the table does not show:

- **Jellyfin and Emby keep the last state and no history.** A title watched twice has a count of 2 and one date. That is how Stremio keeps it too, and stralgo already stores each change it sees (SPEC §4.4). Plex keeps each play.
- **An admin's key opens everything**: every member's history, and changes to the server. Quick Connect gives a token for one member alone, and that one was refused another member's history (403). So Jellyfin should be connected by each viewer for themselves, as Trakt is, and never by the admin's key. **Two limits remain.** A token can do what its member can, and a member who is an administrator may read everybody ([code](https://github.com/jellyfin/jellyfin/blob/v12.4/Jellyfin.Api/Helpers/RequestHelpers.cs)). Whoever hosts stralgo is likely to be just that, so the connector has to ask for the viewer's own history alone, and the page has to say what the token opens. And an admin can switch Quick Connect off: it is on by default.
- **Emby's rows are new.** In 4.9.3 the address could only be read, and in 4.10.3 (4 December 2026) it can be written. The API's document marks it "Requires authentication as user", while the admin's key was accepted too. A household on an older version would have the playlist alone.
- **Plex's row is not one person's by itself.** It is shown to the owner, to everybody the library is shared with, or to both, so a _For Alex_ would stand on Sam's screen. [Shortlist's guide](https://github.com/stevezau/shortlist/blob/dev/docs/plex-per-user-collections.md) of 29 December 2026 gives a way round: a label on the collection, excluded in the sharing settings of every other account, on server 1.43.2.10687 or newer. The owner still sees every row, and stralgo would change what each person may see on somebody's server. Not tried.

### 3.2 Ruled out

- **A password of a member.** Jellyfin, Emby and Kodi all take one. None is needed for the first two, so none would be asked for.
- **A plugin of our own inside Jellyfin.** It would be a second product in C#, and plugins built for 10.11 do not load on 12.0 ([release post](https://jellyfin.org/posts/jellyfin-release-12.0/), 7 September 2026). Version 12 lets a plugin feed its own _more like this_ and suggestions, which is the one thing that would speak for it later.
- **[Gelato](https://github.com/lostb1t/Gelato)** (922 stars) brings catalogs of Stremio's kind into Jellyfin. It supports AIOStreams alone, so stralgo would have to be inside that first, and its purpose is streams from debrid services. stralgo serves no streams (SPEC §2.2) and should not send anybody there.

### 3.3 What works today without a line of code

A viewer's Trakt account is read already (SPEC §4.7). These bring a server's watches into it:

| Service | By | Last change |
|---|---|---|
| Jellyfin | [Its own Trakt plugin](https://github.com/jellyfin/jellyfin-plugin-trakt), v33 | 15 September 2026 |
| Kodi | [script.trakt](https://github.com/razzeee/script.trakt) | 14 December 2026 |
| Plex | [PlexTraktSync](https://github.com/Taxel/PlexTraktSync), "without needing a PlexPass or Trakt VIP subscription" | 31 December 2026 |

None was tried here. The price is a second account at a third party, and the application at Trakt that each household has to register ([`outside-services.md`](outside-services.md) §3). A paragraph on this in the README would cost nothing and serves Kodi and Plex at once.

## 4. The trial

On 2 January 2027, on the development machine, in containers bound to 127.0.0.1, with seven films and one series of test pictures, each ten minutes long. Alex and Sam were invented members. All of it was removed afterwards.

**How a watch was made**: by the calls with which an app reports its player (started, progress, stopped). No app played the files, so what an app sends by itself was not seen.

| | Version |
|---|---|
| Jellyfin | 12.4.0 |
| Emby | 4.9.3.0, then 4.10.3.0 on the same data |
| Plex Media Server | 1.43.6.11212, **without an account and so unclaimed** |

### 4.1 Jellyfin: a watch, as it was read

Alex finished _Nosferatu_ and liked it, left _Metropolis_ half way and _Charade_ after 40 seconds. Sam finished _The General_. Read with one request for each member:

```
alex  Nosferatu    tt0013442  Played true   position 0      PlayCount 1  LastPlayedDate 2027-01-02T16:39:57Z  Likes true
alex  Metropolis   tt0017136  Played false  position 290 s  PlayCount 1  PlayedPercentage 48.3  IsFavorite true
alex  Charade      tt0056923  Played false  position 40 s   PlayCount 1  PlayedPercentage 6.7
sam   The General  tt0017925  Played true   position 0      PlayCount 1  LastPlayedDate 2027-01-02T16:39:57Z
sam   Nosferatu    tt0013442  Played false  position 300 s  PlayCount 1  PlayedPercentage 50
```

- **Each film came with its IMDb id**, by which stralgo knows a title. Here the folders named it, and a library without that depends on Jellyfin having recognised the film. Episodes came with their season, number and an id of their own.
- It is enough for the engine's whole scale: finished, left part way, only looked at, and a like.
- **A trap**: asked without naming a member, the server folds films into the collections that hold them, and four of seven films were missing from the reply. Every request has to name the member.

### 4.2 Jellyfin: a list of ours

```
made with one call:  For Alex, private
alex reads it:       Night of the Living Dead, House on Haunted Hill, His Girl Friday, The General
sam reads it:        404 Playlist not found
```

- The order is kept, and it is one person's. It was made and read with the admin's key, and another with a token from Quick Connect.
- Replacing the whole list in one call works with a member's token and fails with the admin's key (400). That is one more reason for Quick Connect.
- **A series in a playlist turns into all its episodes.** Emby does the same. So a row of series needs something else: its first episode, or a collection.
- A **collection** keeps a series whole, but everybody sees it, and it came back by year and not in our order.

### 4.3 Jellyfin: onto the home screen

This is its weak side. The official web page and TV app have a fixed list of sections, and neither playlists nor collections are among them ([web](https://github.com/jellyfin/jellyfin-web/blob/v12.4/src/constants/homeSectionType.ts), [Android TV](https://github.com/jellyfin/jellyfin-androidtv/blob/v0.20.0/app/src/main/java/org/jellyfin/androidtv/constant/HomeSectionType.kt)). Five ways were found:

| Way | On which devices | What it asks |
|---|---|---|
| **The playlist alone** (suggested to begin with) | The web page: its home screen has a tile for playlists. **Not the official app for iPhone and Apple TV.** Others not confirmed | Nothing |
| The member pins it | [Wholphin](https://github.com/damontecres/Wholphin) for Android TV (3,603 stars) can "Pin collections, playlists". Others not confirmed | Another app, and a minute once |
| [Home Screen Sections](https://github.com/IAmParadox27/jellyfin-plugin-home-sections) (576 stars, 3.0.4.0 of 31 October 2026) | "Their web client's home screen" | A third party's plugin, which replaces the whole home screen |
| **[Collection Sections](https://github.com/IAmParadox27/jellyfin-plugin-collection-sections) on top of it** (130 stars, 2.3.11.0 of 31 October 2026, for all of 12.x) | The same | Both plugins and the two that the first needs, and one setting by the admin. Not tried |
| **A library of its own for each person**, filled with links to the files. **Tried** | The web page, seen. The TV app has the same section on by default, by its code | Write access to a folder that the server reads, a library and a permission for each person |

**Collection Sections is the nearest to a real row.** The admin names a playlist once and gives the row a title. By [its code](https://github.com/IAmParadox27/jellyfin-plugin-collection-sections/blob/main/src/Jellyfin.Plugin.CollectionSections/ResultsHandler.cs) each member then gets their own playlist of that name, in its order, up to 16 titles, with episodes folded back into their series. So private playlists with one and the same name, such as _For You_, would be one row that differs by person, and nothing of ours would run in the server. Its maker means to move it into Home Screen Sections. It is an extra for who wants it, and no base to build on: it reaches the web client alone. Ticket 3 should try it, and name the playlists so that it works.

The last one of the table does give a row too, _Recently Added in For Alex_, in our order and on Alex's screen alone. A title left it once it was watched. But:

- the name begins with _Recently Added in_;
- each film stands in Jellyfin twice, and **watching one copy did not mark the other**;
- a file with the address of a film is no longer accepted where that address is a local one, so the links have to be real ones on the same disk;
- stralgo would write files into somebody's media server.

It is too much for what it gives. It is written down so that nobody has to find it out again.

### 4.4 Emby

The watches read the same way. Then, with the admin's key:

```
POST /Users/{alex}/HomeSections  {"SectionType":"playlist","CustomName":"For Alex","ParentId":"31"}  204
POST /Users/{alex}/HomeSections/Move  to the first place                                            204
alex's home screen:  For Alex, My Media, Continue Watching, Continue Listening, On Now, Latest Films, Latest Series
```

The web page showed the row at the top, with our name and in our order, and with other titles as soon as the playlist had others. Sam's home screen was unchanged. There was no Premiere key. Only the web page was looked at.

### 4.5 Plex

An account is needed to claim a server, and none was made. An unclaimed server answers on its own machine as its one administrator, so this much could be tried:

- A finished play was in the history with its time and `accountID` 1, and the half watched film had its position. Each film came with its IMDb and TMDB ids.
- A collection was made, filled and ordered over the API.
- **Putting it on the home screen was refused** (404). Plex's support pages say that it needs Plex Pass.

Two people, sharing, sign-in and the apps could not be tried without an account.

## 5. What a row is when there is a library

Stremio plays nearly anything, so stralgo ranks the whole catalogue. A server holds what somebody put there.

| | From the library alone | Also what is worth adding |
|---|---|---|
| **Where** | In the server, as a list | In stralgo's own pages. A server cannot show a title it does not hold |
| **What it says** | "Of what you have, this is for tonight" | "You do not have this, and you would like it" |
| **Good** | Every title can be played at once. It helps with the shelf of films bought and never watched | It is what the engine does today, with the curator on top |
| **Bad** | A small library runs dry: with 300 films, half of them seen, a row of 40 that changes soon repeats | It ends in a shopping list |

**Suggested: both, and kept apart.** The lists in the server hold the library alone. What is worth adding stays on a page of stralgo's. **stralgo orders nothing**: it sends no title to any program that downloads. SPEC §2.2 would have to say so.

For the engine this is one more rule of eligibility for a row, _is on the server_, before the ranking and not after it. Taking today's 40 titles and keeping those that are there would leave close to nothing: if the library were drawn by chance from the catalogue, a server of 500 films would hold fewer than one of 40 (500 of 28,010). Real libraries lean to what is popular, so it would be more, but nowhere near a row. This is an estimate and was not measured.

Which rows make sense then: _For Us_, one for each viewer, and _Because You Watched_. _This Week's Picks_ are new titles by their nature and belong among those worth adding. Cooldown (SPEC §6.6) needs other numbers for a few hundred titles, and the backtest cannot set them, as no history of such a household exists.

## 6. What the code assumes

Read at 45a8b08b: all of `src/sources/`, `src/jobs/`, `src/addon/` and every table, and the rest of `src/` where it names Stremio or its library.

### 6.1 With no Stremio today

- **The first household's daily chain stops at its first job.** `sync` throws where there is no key, and a failed job ends its chain (`src/schedule.ts`). So `enrich`, `expand tmdb_related`, `outside` and the daily `embed` are never run by it: Trakt is not read, unless somebody has just connected it or uploaded a file. `rebuild` and the Sunday chain, with its own `expand` and `embed`, have no such job in front and do run.
- **So somebody who starts today without Stremio** gets a catalogue from the Sunday chain, and rows from what they answer in the app. What they watch later and Trakt learns of does not arrive by itself. An admin can run each job by hand under _Is it working?_, _Bring in other services_ among them, every time. _Read the watch history_ stands there as failed each day.
- **An invited household has no jobs at all** until its Stremio is connected (`chainsSince` in `src/db/stremio-connection.ts`), and is told so.
- _Setup_ keeps _Connect Stremio_ as a step that is never done.
- **The engine copes.** It takes answers and marks for titles that were never in a library. What is missing without one: _Because You Watched_ has no title to start from, nobody is asked _Who watched this?_, and a part watched film is not known.

This was read from the code, and no instance was run without a key.

### 6.2 `src/sources/`: 27 modules

| | Modules |
|---|---|
| **Only Stremio's** (4) | `stremio` (but for `fetchSeriesMeta`), `stremio-link`, `stremio-likes`, `webos` (it opens Stremio on the TV) |
| **Would change** (0) | none. A service adds one of its own |
| **Already general** (23) | `agent-output`, `anthropic`, `categories`, `category-api`, `category-definitions`, `csv`, `curator`, `curator-call`, `dossier`, `embeddings`, `home-network`, `host-call`, `imdb`, `imdb-ratings-file`, `jev`, `jev-questions`, `learner`, `letterboxd`, `netflix-file`, `push`, `tmdb`, `trakt`, `wiki` |

`fetchSeriesMeta` asks Cinemeta, Stremio's public service, for the episodes of a series. It needs no account, so it works for a household without Stremio. `enrich`, `lookup`, `curator-check`, `outside` and `split-series` use it and stay as they are. So do the posters of all pages, which come from Metahub.

`home-network` refuses the addresses of a container's own networks, which is right for a TV. A media server often stands exactly there, so its connector needs a rule of its own on what may be called.

### 6.3 `src/jobs/`: 59 modules

| | Modules |
|---|---|
| **Only Stremio's** (9) | `sync`, `sync-finished`, `library-row`, `diff-library-item`, `compare-library`, `own-marks`, `mark-watched`, `send-likes`, `replace` |
| **Would change** (7) | `registry` and `learner-for-all`: they ask `chainsSince`, which has to mean _has any source_. `household`: its words. `outside`: one more kind of source. `expand`: related titles and favourite makers start from the library alone, and have to start from marks too. `picks`: a title leaves the household's row once the library shows it watched, and has to do so for a mark too. `rebuild`: the rows of what a server holds (section 5) |
| **Already general** (43) | `admin-password`, `backfill`, `backup`, `categories`, `curator`, `curator-brief`, `curator-check`, `curator-compare`, `curator-ingest`, `curator-nevers`, `curator-score`, `curator-share`, `dossier-check`, `dossier-draft`, `dossier-input`, `dossier-refresh`, `dossier-state`, `dossier-text`, `embed`, `enrich`, `episode-rows`, `experiments`, `host-work`, `imdb-genres`, `labels`, `learned-people`, `learner-machine`, `learner-replies`, `learner-test`, `leave`, `lookup`, `match-name`, `netflix-check`, `opinions`, `push`, `ratings`, `split-series`, `strategy-results`, `system-admin`, `tmdb-refresh`, `verdicts`, `versions`, `wiki-genres` |

Several of the general ones read the library too: `enrich` for the episodes of its series, `backfill` for its order, `push` for its questions. With none they have less to do and do not fail.

### 6.4 `src/addon/`: 10 modules

| | Modules |
|---|---|
| **Only Stremio's** (5) | `manifest`, `catalog`, `schemas`, `player-events`, `token`. Nuvio would use all five as they are |
| **Would change** (1) | `impressions`: a title counts as shown when a client asks for its row. **Nobody asks for a list that was pushed to a server**, so nothing would ever rest and the list would stand still. The job that writes the list has to count its first `impression_depth = 20` titles as shown that day |
| **Already general** (4) | `app` (it mounts everything, and its routes under the token are Stremio's), `rows` (but for `upgradeState`, which compares with what Stremio has installed), `health`, `request-log` |

The limit of 100 titles in a catalog and the one type it declares are Stremio's. They shape the rows, as in _films then series_, and do no harm elsewhere.

### 6.5 The tables: 137, and 16 views

| | Tables |
|---|---|
| **Only Stremio's** (13) | `stremio_connection`, `stremio_marks`, `stremio_marking`, `stremio_likes`, `stremio_announcement`, `stremio_notices`, `stremio_replacement`, `stremio_decisions`, `stremio_rewrites`, `library_snapshots` (its columns are the fields of a Stremio item, and it has no viewer), `installed_rows`, `player_event_counts`, `tvs` |
| **Would change** (1) | `outside_sources`: a new value of its kind |
| **Already general** (123) | All others. Two hold columns of Stremio's that are empty or unused without it: `households.token_hash`, and `stremio_marks` and `stremio_likes` in `household_settings`. `impressions` is filled by another hand (6.4) |

Of the views, `library_items` is the latest state of `library_snapshots` and Stremio's with it, and `system_households` tells by `stremio_connection` whether a household has jobs, so it would change. The other 14 are general.

**New**: the connection to a server with its token, encrypted as Trakt's is; what the server holds, a row for each title; and which list stralgo made there, so that it can be taken away again. Three tables, each with its `household_id`.

### 6.6 Elsewhere in `src/`

| Part | |
|---|---|
| `src/engine/engagement.ts`, `watched.ts`, `naive.ts` | Read Stremio's own fields, its bitfield of episodes too. General for who has no library |
| `src/engine/because.ts`, `who.ts`, `rotation.ts`, `picked.ts` | Start from a library item, and stay silent without one |
| The rest of `src/engine/` | General |
| `src/api/stremio.ts`, `stremio-sending.ts`, `tv.ts` and their pages | Only Stremio's |
| `src/api/start.ts`, `status.ts`, `status-jobs.ts`, `ai.ts`, `settings.ts`, `home-rows.ts` | Would change: a step, a line or a word that takes Stremio for granted |
| `src/auth/access.ts` | The new routes |

T157 made _Setup_ end with a button that installs the addon through `stremio://` (D92). Without Stremio that step has no meaning and has to give way to _Where do you watch?_. T154's pages (D91) and T153's version (D90) assume nothing but the one view above.

### 6.7 The smallest change

**With none:** `sync` returns without an error where nothing was ever connected, and `chainsSince` holds for a household with any source. _Setup_ lets _Connect Stremio_ be skipped. That is line 0, and no table changes but a view.

**With Jellyfin beside or in place of it:** a viewer's Jellyfin is a source as Trakt is (SPEC §4.7), of one viewer, connected by a code. It brings finished titles and likes, and nothing else of the code learns of it. That leaves out what was left half way. Films given up are worth having (`film_abandoned_engagement` is −0.6), and they have no place in `outside_plays`. It is the smaller loss: the alternative is a library with a viewer and without Stremio's fields, which 28 files of `src/` name. That can wait for a reason.

| Ticket | What it holds |
|---|---|
| 0 | A household without Stremio: the chains, _Setup_, the words, the seeds of `expand` |
| 1 | Jellyfin in: Quick Connect for each viewer and its page in _Setup_, the token encrypted, history and likes as a source, matched as the `outside` job matches Trakt's: by IMDb id, else by TMDB's, else by name. What may be called on the network |
| 2 | What the server holds: read daily, for each viewer what they may see, matched as in 1. A title that the catalogue lacks is looked up at TMDB and added, with its vector and its rating. Rows ranked among it. The largest, and likely two: the holdings, then the rows |
| 3 | Jellyfin out: the playlist for each member, what counts as shown, taking it away on disconnecting. Films first, as a series becomes its episodes |
| 4 | _Worth adding_ as a page, and the documents |

Each ticket carries its own tests, with one viewer and with two, and with a stand-in for the server. How many titles of a real library have no id is not known, and is the risk in the count.

After ticket 1 there is a product for somebody with Jellyfin: an app that knows what they saw and says what to watch. That is the place to stop and see whether anybody comes.

A second server would be the time to think about what the two share, and not before (`CLAUDE.md`). Emby's API is so near to Jellyfin's that it is then a second client of some hundred lines and its own way out: 2 tickets. Plex is another API, a sign-in at plex.tv and one row for all: 3 tickets. These are estimates by comparison with T130 to T133, and no more exact than that.

## 7. For reading and listening, only if books are built

T155 ([`other-media.md`](other-media.md)) suggests not to build books now, and no to comics and podcasts. What follows matters only if that is decided otherwise, and then it is the answer to one of its questions: whether a reading history could come in by itself.

| Service | In | Out | Tells people apart | API, cost | Verdict if books are built |
|---|---|---|---|---|---|
| **Kobo**, the shop and reader | **No public API was found.** Since June 2026 it sends progress to StoryGraph ([its help page](https://help.kobo.com/hc/en-us/articles/40276991427223-Sync-Your-Kobo-Reading-Progress-with-StoryGraph), by a search engine's extract), whose own API is still [a wish on its roadmap](https://roadmap.thestorygraph.com/features/posts/an-api) | None found | One account, one person | Self-hosted servers speak the reader's own protocol, which Kobo documents nowhere that was found | **No.** Through one of the servers below, if at all |
| **Calibre-Web** (0.6.28, 13 December 2026) | Read or not, and a Kobo's position, in [its code](https://github.com/janeczku/calibre-web/blob/master/cps/kobo.py). No API for others was found | Shelves, by its pages alone | Yes | Free, GPL-3.0 | No |
| **Kavita** (0.9.2, 17 December 2026) | Progress and a reading history | Reading lists, collections, _want to read_ | Yes, a key for each person | [Documented](https://wiki.kavitareader.com/guides/api/). Free, GPL-3.0 | Second, for comics above all |
| **Komga** (1.30.3, 8 December 2026) | Progress of each book | Read lists and collections, which only an admin may make | Yes | [Described in its source](https://github.com/gotson/komga/blob/master/komga/docs/openapi.json). Free, MIT | With Kavita |
| **Audiobookshelf** (3.0.1, 22 December 2026) | Progress, finished, and each session of listening | A person's playlists, and collections for all | Yes | [Documented](https://api.audiobookshelf.org/); whether that is up to date with version 3 is not confirmed. Free, GPL-3.0 | **First**: 24.4% of the survey run it, and no other here had 50 answers |

None was tried. Each holds only the books that somebody put there, so section 5 is as true of them.

## 8. What was not done

- Neither plugin for Jellyfin's home screen was installed, and Shortlist was not run.
- No app of any service played a file or showed a list, but for the web pages of Jellyfin and Emby.
- No TV was looked at. That the Android TV app would show the row of 4.3 is read from its code.
- Plex with an account, Plex Pass, a second person; Emby with Premiere; Kodi; Nuvio; and every service of section 7.
- Libraries larger than seven films and a series, so neither speed nor limits are known.
- Plex's terms of service, support pages and blog, and Kodi's wiki, refused automated reading. What is said of them comes from a search engine's extracts.

## 9. What would change this

| If | Then |
|---|---|
| Somebody asks for one of these in the repository | That one goes first: one real request says more than section 2 |
| Jellyfin's apps learn to show a playlist or a collection on the home screen | Its weak side is gone, and it is a yes without the reservation |
| The addon works in Nuvio, tried by a person | A line in the README, at once. If its events arrive, a ticket to take them as watches, since there is no library to read after them |
| Books are built | Audiobookshelf, then Kavita, by section 7 |
| Ticket 1 is out for some months and nobody uses it | Stop there |
