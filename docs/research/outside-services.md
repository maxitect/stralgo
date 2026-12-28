# What was watched and rated outside Stremio

Research of 28 and 29 December 2026, behind tickets T130 to T133. It asks how a household's history and ratings on other services (Netflix, Prime Video, Disney+, Apple TV, BBC iPlayer, and the sites where people rate) can reach stralgo, and keeps the choices made on the way. Where this document and `docs/SPEC.md` disagree, the spec is right.

## 1. The question, and the wish

A viewer watches on other services too, and may rate on other sites. Today stralgo learns of that only when somebody ticks _Seen elsewhere_ by hand. Could it gather that history, and the ratings?

The maintainer's wish: **a live connection first**, because people go on watching and rating there, and a file is out of date the day after it was made. Files second, for what no connection reaches and for the years behind.

## 2. What each service offers

Found on the two days above. Marked where it could not be confirmed.

| Service | A live way | A file | Notes |
|---|---|---|---|
| Netflix | None of its own. Through Trakt (below) | Yes: _Viewing activity_, _Download all_, a CSV for each profile, of a title and a date | A full copy of one's data can be requested too and holds more, ratings among it; its columns were not confirmed |
| Prime Video | Through Trakt | Not confirmed. A request for one's data is believed to hold the history | |
| Apple TV | Through Trakt (Apple TV+) | Not confirmed. Apple's privacy export is believed to hold play activity | |
| Disney+ | Through Trakt, by later reports | A request for one's data only | |
| BBC iPlayer | **None found** | A request for one's data only | The one service with no way but _Seen elsewhere_ by hand |
| IMDb (ratings) | None. No API for a member's ratings | Yes: _Your ratings_, _Export_, a CSV with the `tt` id | No date watched: IMDb keeps none |
| Letterboxd (diary, ratings) | The member's public feed: the latest 50 diary entries or so, with the TMDB id, the rating and the day watched | Yes: the export, with `diary.csv`, `ratings.csv`, `watched.csv` | Its API is by request and is refused to personal and recommendation projects. The feed has answered 403 to some servers |
| Trakt (history, ratings) | **Yes: an API**, with sign-in by a code | An export exists | See section 3 |

No streaming service has a public API for a member's history. **Signing in as the viewer and reading their pages is ruled out**: it breaks each service's terms, breaks whenever a page changes, and would mean holding streaming passwords or sessions. A household in the United Kingdom or the European Union may always ask a service for its data; that is slow and comes in a form of the service's choosing.

## 3. Trakt is the live connection

Trakt is a tracker with an API. Since December 2024 its _Streaming Scrobbler_, built on Younify, signs in to a member's streaming services and copies their history into Trakt, again every day. Reports name Netflix, Prime Video, Apple TV+, Hulu, Disney+, Max and Paramount+, and later Pluto TV, Roku Channel and Tubi. BBC iPlayer is not among them. So Trakt is where "live from Netflix" exists, and stralgo reads Trakt.

What that costs a household, and what must be checked again when the ticket is built, since this changed three times in 2026:

- **The Streaming Scrobbler is for Trakt VIP**, a subscription (reports say about 5 USD a month). Without it Trakt still holds what the member checks in or scrobbles by other means, and their ratings.
- **An API application.** Each household registers its own, as it brings its own TMDB key. From late July 2026 Trakt allowed that to VIP members only, and removed the applications of free accounts; by its own policy page that has ended, and an application needs a verified GitHub account instead, required of every application from 1 January 2027. Sign-in moves to `auth.trakt.tv` from 1 February 2027. A paid developer plan with higher limits exists and is not needed here.
- **Younify directly** is no alternative: an implementation fee, a monthly fee for each linked account, no free or non-commercial plan.
- **A free way into Trakt** exists for what is watched in a browser: the Universal Trakt Scrobbler extension, which the household installs itself. Nothing for stralgo to build.
- **Simkl** has a free API with history and ratings, and does not read streaming services. A household that tracks there could be served by a connector of the same shape. Not in these tickets.

One Trakt account is one person. A viewer connects their own.

## 4. Decisions taken for the tickets, and why

1. **Live first, files second, in that order of building.** T130 lays the ground and reads the simplest file, to prove the path. T131 is Trakt. T132 is the Netflix file, T133 Letterboxd by feed and by file.
2. **A source is one account or one file, and belongs to one viewer.** A profile two people watch on is added once for each of them. That keeps every rule about whose a watch is out of the importer.
3. **An outside watch is the mark that already exists.** _Seen elsewhere_ (`external_watches`) is read in eight places: the profile, eligibility, the Rate and Dismiss pages, the curator's check and more. A watch that comes from a source writes that same mark, with the source beside it and the day of the watch as its date. Nothing that reads marks changes. A second table read beside the first would have had to reach all eight.
4. **An outside rating is the viewer's answer, said elsewhere.** It is written to `title_opinions` with the day it was given there, by the function that already loads exported answers, whose rule is the right one: **the later answer wins**, wherever it was given. Somebody who rates on IMDb next week changes what they said here last week, and the reverse.
5. **What a person takes back stays taken back.** Each mark and each rating is applied once. If the viewer removes the mark (_I didn't watch this_) or changes the answer, the next sync does not put it back. A rating changed at the source is applied again, as a new answer.
6. **Removing a source removes what it brought and nothing else**: its marks, and its answers where the viewer has not touched them since.
7. **How a rating becomes an answer.** Out of ten: 9 and 10 _loved it_, 7 and 8 _liked it_, 5 and 6 _it was fine_, 1 to 4 _didn't like it_. Letterboxd's stars count double. Netflix's two thumbs up _loved it_, a thumb up _liked it_, a thumb down _didn't like it_. **Never _all-time favourite_**: it doubles a title's weight (SPEC §5.3) and no site's top mark says that much.
8. **A film is seen by one play. A series by three episodes.** One episode of a series is a look, and a look is no watch (SPEC §5.1). Every play is kept, so a later ticket can read more from them (a series dropped after two episodes says something) without asking the source again.
9. **Matching by id where the source gives one**, and by name only where it does not. Trakt, IMDb and Letterboxd's feed give ids. Netflix's file gives a name and a date and nothing else, and is the one hard case (T132): a title is taken only when the name leaves no real doubt, and the rest is listed for the viewer as not matched.
10. **A page never calls TMDB.** The page stores what was uploaded or connects the account; a job matches, adds titles to the catalogue and applies. That is the rule the rest of the application keeps (jobs write), with one new exception of the kind Stremio's connection already is: the routes that ask Trakt for a sign-in code.
11. **Nothing is sent on to Stremio.** stralgo marks and likes in Stremio what the household says here (SPEC §4.4). A history of two thousand titles from elsewhere would write two thousand marks into the Stremio account. What comes from a source is not sent, until the maintainer decides otherwise.
12. **No password of a streaming service is ever held.** Trakt's tokens are stored as Stremio's key is: encrypted, under a key of their own.

## 5. What it changes for the engine

- More exemplars for each viewer: a seen title counts at `seen_elsewhere_engagement`, dated by its watch.
- Seen titles leave the rows.
- The Rate page asks about what was seen and never rated, so a history becomes ratings over time.
- More answers is what the learners of T126 to T129 are shortest of. Imported ratings carry the day they were given, so most fall among the open answers of those tickets and not among the sealed ones. Those tickets name the database copy they run on; running them before the first import keeps their figures comparable with the spec's earlier ones.

## 6. Limits

- A watch on a shared profile is whoever's the household says it is.
- A file says nothing after its day. Trakt says nothing of a service it does not read, or without VIP.
- A wrong match marks a title nobody saw. The viewer takes it back with _I didn't watch this_, and it stays back.
- Netflix's file has no length of play: a film left after two minutes looks watched.

## 7. Sources

- [Trakt partners with Younify to launch its Streaming Scrobbler](https://www.prnewswire.com/news-releases/trakt-partners-with-younify-to-launch-its-streaming-scrobbler-302324174.html), and [the forum thread on the services it reads](https://forums.trakt.tv/t/automatically-sync-your-streaming-services/34947/499)
- [Trakt's API use policy](https://developer.trakt.tv/docs/api-use-policy), [its developer plan](https://developer.trakt.tv/docs/premium), [the API reference](https://trakt.docs.apiary.io/)
- On the changes of 2026: [What happened to Trakt](https://getrefract.app/what-happened-to-trakt), [Trakt locks its API behind a VIP subscription](https://ettayeb.fr/en/selfhosted/trakt-api-paywall-selfhosted-media/), [an application removed](https://koimsurai.com/en/blog/trakt-api-cutoff-migrate-to-simkl)
- [Younify Connect: questions and answers](https://www.younify.tv/product/faqs/)
- [Universal Trakt Scrobbler](https://github.com/trakt-tools/universal-trakt-scrobbler)
- [Simkl's API: sync](https://api.simkl.org/guides/sync)
- [Letterboxd's API page](https://letterboxd.com/api-beta/), and a [parser of its diary feed](https://github.com/anthony-liddle/letterboxd-rss) for the feed's fields
- [Exporting Netflix's viewing history](https://www.achriom.com/blog/how-to-export-your-netflix-viewing-history/), and [its full data](https://takeoutday.org/guides/how-to-download-netflix-data)
- [The columns of IMDb's and Letterboxd's exports](https://github.com/malenitaa/synopsia/issues/3), and [exporting IMDb ratings](https://www.achriom.com/blog/how-to-export-your-imdb-ratings/)
