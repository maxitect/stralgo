# stralgo

**Rows of film and series recommendations on your household's Stremio home board: some for each person, some for all of you together.** You host it yourself, and it learns from what you have already watched.

- **Is it for you?** You use [Stremio](https://www.stremio.com), an app that gathers films and series from many sources on one home board, perhaps with others on one account, and have a machine that stays on. It serves no streams: it suggests what to watch, and Stremio does the rest.
- **What do you need?** Docker, a hostname with HTTPS, a free TMDB key and a Gemini key (about $1.50 for 50,000 titles). [The whole list](#to-run-it-for-real).
- **How do you try it?** [On your own machine with made-up data](#try-it-with-made-up-data), in a few minutes, with no key and no Stremio account.

![The Stremio home board with two rows, For Alex and For Sam, each with different films.](docs/images/rows.png)

_Alex's and Sam's films in Stremio's web client. The people, titles and posters are invented, and the other rows are switched off for the picture._

## What it does

- **Rows for each person and for everyone.** One shared Stremio account is enough: stralgo asks who watched what. The shared row starts from whoever would like a title least, so one person's dislike keeps it down.
- **Rows that move on.** A title that keeps being ignored leaves for a while, and every title says why it is there.
- **A web app for your phone.** Rate titles, say which actors, genres and themes you like or never want to see, search, and put a title at the top of the TV's home board.
- **History from elsewhere.** It reads exports from IMDb, Letterboxd and Netflix, a public Letterboxd diary and a Trakt account.
- **Language models, if you want them.** A weekly curator that searches the web for new titles, dossiers of each person's taste, and titles sorted into finer categories. Each is optional, runs on your own key or Claude plan, and has a switch in the app. The rows work without them.

![Three phone screens: Watch, with lines of drawn posters under the names of the rows; the page of an invented title, with the reason it is recommended and the answers to give; and its score breakdown, which the admin can open.](docs/images/pages.png)

_The app on a phone, with invented titles and drawn posters._

stralgo is young. Versions are below 1.0, and an update can ask you to change something; the [changelog](CHANGELOG.md) says so when it does. Novels and comics, and households without Stremio, are planned and not built.

## Try it with made-up data

You need `git`, `curl`, Docker with the Compose plugin and Node.js 24 or later. This loads an invented library for two viewers, Alex and Sam, ranks it and serves the rows on `localhost`:

```sh
git clone https://github.com/maxitect/stralgo.git
cd stralgo
npm install --global pnpm@12.9.1
pnpm install
cp config.example.json config.json
cp .env.example .env
docker compose up -d --wait
pnpm db:migrate
pnpm db:seed:fixtures
pnpm job rebuild
pnpm dev
```

The pages are at `http://localhost:8080/`: the first visit asks for the one-time code that `pnpm dev` printed. Look under _Watch_. The titles are invented, so no poster loads.

To see what Stremio would get, in a second terminal:

```sh
token=$(printf '0%.0s' $(seq 64))
curl -i http://localhost:8080/$token/manifest.json
curl -i http://localhost:8080/$token/catalog/movie/for-us-movie.json
```

Both answer `200`, and the second holds a list of `metas`.

- On Linux, `npm install --global` and `docker` may need `sudo` in front.
- If port 5432 is taken, set `POSTGRES_PORT` in `.env` to a free one and change the port in `DATABASE_URL` to match, before `docker compose up`. `PORT` moves the addon off 8080.
- The token and the `AUTH_SECRET` of `.env.example` are all zeros and public. They are fine on your own machine and nowhere else.

To remove everything again, stop `pnpm dev`, then run `docker compose down -v`.

## To run it for real

[`deploy/README.md`](deploy/README.md) leads through it, from the keys to the addon in Stremio. You need:

- A machine that stays on, with Docker and the Compose plugin, about 5 GB of free disk and 2 GB of free memory.
- A hostname with HTTPS in front of it, because Stremio clients require it. A tunnel will do.
- A Stremio account.
- A TMDB API key (free).
- A Gemini API key from a billed account, for the title embeddings.

It runs as one Docker Compose project, from the image that each release publishes, or built on your machine. The first rows come a few minutes after the first start, and the catalogue grows for an hour or more after that. [Several households](docs/several-households.md) on one server are possible, and off unless you turn them on.

## How the engine works

1. **Signals, not stars** ([SPEC §5.1](docs/SPEC.md#51-engagement)). Stremio's library holds no ratings, so how each title was watched becomes a number from -1 to 1: finished and rewatched count for, dropped early and abandoned count against, saved for later counts a little. Where somebody says how they liked a title, their answer counts instead. Old signals fade ([§5.2](docs/SPEC.md#52-recency-weight)).
2. **Who watched** ([§4.5](docs/SPEC.md#45-viewers-and-attribution)). A shared account does not record it. You label the existing library once; after that the home page asks who watched each title you play.
3. **One profile per viewer** ([§5.3](docs/SPEC.md#53-viewer-profile)): the titles they liked, the titles they did not, grouped by text embedding ([§4.6](docs/SPEC.md#46-embeddings)).
4. **Eligibility** ([§6.1](docs/SPEC.md#61-eligibility)). Out: anything already watched, dismissed, not yet watchable at home, or poorly rated on IMDb.
5. **Score** ([§6.2](docs/SPEC.md#62-taste-match) to [§6.4](docs/SPEC.md#64-viewer-score)): mostly closeness to what the viewer liked, then IMDb quality, favourite people, freshness, the watchlist and the curator's picks.
6. **Shared first** ([§6.5](docs/SPEC.md#65-shared-score)). The household's score starts from the lowest viewer's, so a title one person would dislike does not top the shared row.
7. **Rows that change** ([§6.6](docs/SPEC.md#66-staying-fresh) to [§6.9](docs/SPEC.md#69-reasons)). Titles shown and ignored sink and rest, rows are diversified, and each title carries a reason.
8. **A weekly curator** ([§7](docs/SPEC.md#7-ai-curator)), optional: an AI agent with web search proposes new titles, and the engine still decides.

Jobs do the work and write the rows to the database; the addon only reads them ([§3](docs/SPEC.md#3-system-overview)). The acceptance test is a backtest that hides recent watches and checks whether the engine finds them again ([§9.2](docs/SPEC.md#92-backtest)).

## What leaves your machine

There is no telemetry. The running instance talks to these services, and your own devices fetch the pictures in the last line:

| Service | What it receives | Why |
|---|---|---|
| Stremio (`api.strem.io`, `link.stremio.com`, `likes.stremio.com`) | Your auth key, or the code you approve to connect. What stralgo writes to the account is below | To read the library, and to write what is said below |
| Cinemeta, Stremio's catalogue (`v3-cinemeta.strem.io`) | The ids of some series, your library's among them | Their years and episodes, where TMDB lists the seasons of one series apart |
| TMDB (`api.themoviedb.org`) | Your TMDB key, your language and region, and the ids of titles and people, those in your library included. By name: titles the curator proposes, titles from another service that come without an id, what you look up that the catalogue lacks, and series in your library, to find seasons listed apart | Title details and candidates. TMDB can infer what is in the library |
| IMDb datasets (`datasets.imdbws.com`) | Nothing but the download request | Ratings and genres |
| Wikidata (`query-next.wikidata.org`) and Wikipedia (`en.wikipedia.org`) | The IMDb ids of the whole catalogue and the names of their articles, 50 at a time, in an order that does not depend on your library. They could tell which titles are new to the catalogue, but not what brought them in. The request names stralgo and this repository, not you | Narrower genres |
| Gemini API (`generativelanguage.googleapis.com`) | Your Gemini key and a text of public catalogue facts per title, such as its name, year, genres, overview and cast. Also the words you type when you search by description. Your library's titles are among the others and not marked as yours. Nothing else about viewers or history | Embeddings |
| Trakt (`auth.trakt.tv`, `api.trakt.tv`) | Your Trakt application's client id, the secret where it has one, and the tokens of the accounts your household connected. Nothing is written to them | Their history and ratings. Only once an account is connected |
| Letterboxd (`letterboxd.com`) | The member's name you gave | Their public diary, once a day. Only once one is added |
| The push service of your phone's or browser's maker | An encrypted message that names no title, such as "How was the film?" | Notifications. Only on devices that switch them on |
| Posters and photos (`images.metahub.space`, `live.metahub.space`, `image.tmdb.org`) | The ids or addresses of the pictures, from the Stremio client or your browser | Posters, landscape art and faces |

You can pair an LG TV, so that a title opens on it from your phone. stralgo then calls the TV over your home network.

**What is written to Stremio.** Films that somebody answers as seen are marked as watched in the account. This is on by default, and the app gives a day's notice before the first time. Likes and loves are sent only if you turn that on, and nothing set in Stremio is overwritten unless you turn that on too. Each has a switch under _Settings_ ([deploy/README.md](deploy/README.md#what-is-written-to-stremio)).

**What the language models get.** Nothing is sent until you give the server a key (`ANTHROPIC_API_KEY`, or `TYPESAFE_API_KEY`), or set up [scripts for Claude Code](deploy/README.md#claude-code-on-the-server) there and choose it in the app. The admin switches each of these under _AI features_:

- **The weekly curator** sends the Claude API a brief about the household, under the viewers' slugs: your region and language, each dossier and your notes, the last 30 days of watching, the titles each person likes most, today's rows, answers on people and themes, titles picked or turned down lately, and titles that one of you liked and another has not seen ([SPEC §7.2](docs/SPEC.md#72-run)). `config.example.json` has it on, so it runs on Sundays once there is a key. Anthropic runs its web searches, in words the model picks after reading the brief.
- **The dossier refresh** sends **every answer** of each viewer on titles, people, genres and themes, what was watched, the dossier and your household notes, under the viewer's slug ([SPEC §7.4](docs/SPEC.md#74-taste-dossier)). Off by default.
- **Sorting titles into categories** sends public facts about titles (name, year, genres, keywords, categories, overview) and nothing about who watches them, to the Claude API or to Jev, a classification model of TypeSafe (`api.typesafe.ai`) ([deploy/README.md](deploy/README.md#sorting-titles-into-categories)). Off by default.

A slug is often a first name: choose it with that in mind.

Everything else stays in your database and its backups. The addon token in the address is the only thing that protects the rows, and the pages need an account; `/health` is open and names no title or viewer.

The optional [TabPFN service](deploy/README.md#tabpfn), which tries out another way of ranking, fetches its weights from Hugging Face, and sends nothing of yours.

## Limits

- No open registration, no hosted version, and none planned.
- Reading the library uses Stremio's API, which is not an official public API. It can change or stop working without notice.
- It recommends; it serves no streams, metadata pages or subtitles.
- Stremio's clients cache the manifest, so a change of rows means reinstalling the addon.
- IMDb's datasets are for personal, non-commercial use only, and TMDB's API terms allow no commercial use without a written agreement. That rules out running stralgo as a paid or hosted service.

## Questions, bugs and ideas

[Open an issue](https://github.com/maxitect/stralgo/issues/new/choose). Report a security or privacy problem [in private](SECURITY.md) instead.

Code is welcome: open an issue about it first. [`CONTRIBUTING.md`](CONTRIBUTING.md) says how to set up and what is asked of a change, and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) how the code is laid out. [`docs/SPEC.md`](docs/SPEC.md) is the whole design.

stralgo is built with [Claude Code](https://claude.com/claude-code): agents write the code, the tests and the documents from written [tickets](docs/tickets/README.md), a second agent reviews each change, and the maintainer decides what is built.

## Data, attribution and licence

<img src="docs/images/tmdb.svg" alt="TMDB logo" width="100">

This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.

Information courtesy of IMDb (https://www.imdb.com). Used with permission.

stralgo uses Trakt but is not endorsed or certified by Trakt.

Ratings come from [IMDb's non-commercial datasets](https://data.imdb.com/non-commercial-datasets/), which are licensed for personal and non-commercial use. Each instance downloads them for itself. This repository redistributes no dataset, and its test samples are synthetic.

Narrower genres come from [Wikidata](https://www.wikidata.org), under [CC0](https://creativecommons.org/publicdomain/zero/1.0/), and from the categories of the articles on [Wikipedia](https://en.wikipedia.org), by its contributors, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Each instance reads them for itself.

stralgo is not affiliated with, endorsed by or sponsored by Stremio, TMDB, IMDb or the Wikimedia Foundation.

Copyright (c) 2026 maxitect. The code is under the [GNU Affero General Public License, version 3](LICENSE) (`AGPL-3.0-only`). Use it and change it freely. If others use your changed version over a network, offer them its source: the address that _About_ links to is in `src/source-url.ts`.

The learner service in `learner/` is under the same licence, with an [additional permission](learner/ADDITIONAL-PERMISSION.md) to combine it with TabPFN, whose weights are under the Prior Labs License.

The licence covers the code only, not the data that an instance downloads.
