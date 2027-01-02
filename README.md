# stralgo

A self-hosted recommendation engine for a household's Stremio account. It reads the watch history, keeps a catalogue of films and series, and shows rows of recommendations on the Stremio home board through a catalog addon. You run it yourself with your own API keys, for your household.

**It is being built.** [`docs/SPEC.md`](docs/SPEC.md) describes the whole design; [what works today](#what-works-today) says how much of it you get.

![The Stremio home board with five stralgo rows: For Us films and series, For Alex films and series, and For Sam films, each filled with invented titles and placeholder posters.](docs/images/rows.png)

_The rows with the [synthetic data](#quick-start-with-synthetic-data), in Stremio's web client used as a guest. Stremio's own rows are emptied, and the invented titles have no posters._

![Three phone screens: Watch, with lines of drawn posters under the names of the rows; the page of an invented title, with the reason it is recommended and the answers to give; and its score breakdown, which the admin can open.](docs/images/pages.png)

_The app's own pages: what there is to watch and why a title is there, with invented titles and drawn posters._

## What works today

| Part | State |
|---|---|
| Guided setup on the first visit: what is left for each viewer, the state of the first jobs, _Apply now_, and rows that follow new answers | Built |
| Daily sync of the Stremio library, TMDB details, IMDb ratings and genres, narrower genres from Wikidata and Wikipedia, catalogue growth, title embeddings, weekly database backup | Built |
| Catalog addon: a film row and a series row for each viewer, the same pair for everyone together with two or more viewers, and _Because You Watched_ | Built |
| The engine that ranks those rows: taste match, scores, eligibility, diversity, freshness | Built |
| Admin pages: label who watched what (two or more viewers), rate titles, and read and correct each viewer's taste dossier | Built. The rows use the labels and the ratings |
| _Not for me_ page: take a title out of the rows or mark it seen elsewhere | Built. The rows use it |
| Tastes page: each viewer's answers about actors, directors, creators, genres and concepts. _Never_ removes titles | Built. _Less_, and _love_ of a concept, change no score yet |
| _Watch_: today's rows for each viewer, with the reason on each title's page and, for the admin, every score | Built |
| Stats page: how many newly started titles a row had shown first | Built |
| Backtest against three baselines | Built |
| The weekly AI curator: the dossiers and the brief it reads | Built |
| The curator's weekly research run and the ingest of its picks | Built, optional |
| Dossiers rewritten from the answers, on Sundays and on request | Built, optional and billed. Off by default |
| _This Week's Picks_, the row that shows them | Built, with the curator enabled |
| Automatic audience for new titles | Not built: label them on the Label page |
| Push-monitor pings from the jobs | Not built: point an HTTP monitor at `/health` |
| Open-source last steps: a last scan of the history, a test on a clean machine and a cold read of this page by the maintainer | Not done |

[Several households](docs/several-households.md) on one server are possible, and off unless you turn them on.

## Requirements

To run it for real ([`deploy/README.md`](deploy/README.md) walks through each):

- A machine that stays on, with Docker and the Compose plugin.
- A hostname with HTTPS in front of it, because Stremio clients require it.
- A Stremio account, and an auth key from a session of its own.
- A TMDB API key (free).
- A Gemini API key from a billed account, for the title embeddings. Embedding 50,000 titles costs about $1.50.

To try it with made-up data you need only `git`, `curl`, Docker, Node.js 24 or later and no key at all.

## Quick start with synthetic data

This loads an invented library, ranks it and serves the rows on `localhost`. The viewers are Alex and Sam.

```sh
git clone <address of this repository> stralgo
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

On Linux, `npm install --global` and `docker` may need `sudo` in front.

If port 5432 is taken on your machine, set `POSTGRES_PORT` in `.env` to a free one and change the port in `DATABASE_URL` to match, before `docker compose up`. `PORT` moves the addon off 8080.

With `pnpm dev` running, in a second terminal:

```sh
token=$(printf '0%.0s' $(seq 64))
curl -i http://localhost:8080/$token/manifest.json
curl -i http://localhost:8080/$token/catalog/movie/for-us-movie.json
```

Both answer `200`, and the second holds a list of `metas`. The pages are at `http://localhost:8080/`: the first visit asks for the one-time code that `pnpm dev` printed. The titles are invented, so no poster loads.

The token and the `AUTH_SECRET` of `.env.example` are all zeros and public. They are fine on your own machine and nowhere else: [`deploy/README.md`](deploy/README.md) makes random ones.

To remove everything again: `docker compose down -v`.

## How the engine works

This is the design. See [what works today](#what-works-today) for what is in place.

1. **Signals, not stars** ([SPEC §5.1](docs/SPEC.md#51-engagement)). Stremio stores no ratings, so how each title was watched becomes a number from -1 to 1: finished and rewatched count for, dropped early and abandoned count against, saved for later counts a little. Old signals fade ([§5.2](docs/SPEC.md#52-recency-weight)).
2. **Who watched** ([§4.5](docs/SPEC.md#45-viewers-and-attribution)). A shared account does not record it. You label the existing library once; after that the home page asks who watched each title you play.
3. **One profile per viewer** ([§5.3](docs/SPEC.md#53-viewer-profile)): the titles they liked, the titles they did not, grouped by text embedding ([§4.6](docs/SPEC.md#46-embeddings)).
4. **Eligibility** ([§6.1](docs/SPEC.md#61-eligibility)). Out: anything already watched, dismissed, not yet watchable at home, or poorly rated on IMDb.
5. **Score** ([§6.2](docs/SPEC.md#62-taste-match) to [§6.4](docs/SPEC.md#64-viewer-score)): mostly closeness to what the viewer liked, then IMDb quality, favourite people, freshness, the watchlist and the curator's picks.
6. **Shared first** ([§6.5](docs/SPEC.md#65-shared-score)). The household's score starts from the lowest viewer's, so a title one person would dislike does not top the shared row.
7. **Rows that change** ([§6.6](docs/SPEC.md#66-staying-fresh) to [§6.9](docs/SPEC.md#69-reasons)). Titles shown and ignored sink and rest, rows are diversified, and each title carries a reason.
8. **A weekly curator** ([§7](docs/SPEC.md#7-ai-curator)), optional: an AI agent with web search proposes new titles, and the engine still decides.

Jobs do the work and write the rows to the database; the addon only reads them ([§3](docs/SPEC.md#3-system-overview)). The acceptance test is a backtest that hides recent watches and checks whether the engine finds them again ([§9.2](docs/SPEC.md#92-backtest)).

## What leaves your machine

There is no telemetry. The running instance talks to these services:

| Service | What it receives | Why |
|---|---|---|
| Stremio API (`api.strem.io`) | Your auth key | To read the library. Nothing is written to the account |
| TMDB (`api.themoviedb.org`) | Your TMDB key, the ids of titles and people, the titles in your library included, and the names of the titles the curator proposes, with your language and region | Title details and candidates. TMDB can infer what is in the library |
| IMDb datasets (`datasets.imdbws.com`) | Nothing but the download request | Ratings and genres |
| Wikidata (`query-next.wikidata.org`) and Wikipedia (`en.wikipedia.org`) | The IMDb ids of the whole catalogue and the names of their articles, 50 at a time, in an order that does not depend on your library. They could tell which titles are new to the catalogue, but not what brought them in. The request names stralgo and this repository, not you | Narrower genres |
| Gemini API (`generativelanguage.googleapis.com`) | Your Gemini key and a text of public catalogue facts per title, such as its name, year, genres, overview and cast. Nothing about viewers or history | Embeddings |
| Trakt (`auth.trakt.tv`, `api.trakt.tv`) | Your Trakt application's client id, the secret where it has one, and the tokens of the accounts your household connected. Nothing is written to them | Their history and ratings. Only once an account is connected |
| Metahub (`images.metahub.space`, `live.metahub.space`) | Title ids, from the Stremio client or your browser | Posters and landscape art |

The weekly curator also sends a brief with each viewer's taste and recent watches to the Claude API, billed to your key ([SPEC §7.2](docs/SPEC.md#72-run)). It is optional and does not run without `ANTHROPIC_API_KEY`: `config.example.json` has it on, and the admin turns it off in the app, under _AI features_, as the two below on.

Sorting titles into categories, off unless you turn it on, sends the Claude API, or TypeSafe's API (`api.typesafe.ai`) if you choose Jev for it, public facts about titles (name, year, genres, keywords, categories, overview) and nothing about you, billed to your key within the limits you set ([deploy/README.md](deploy/README.md#sorting-titles-into-categories)).

The dossier refresh, off unless you turn it on, sends the Claude API **every answer** of each viewer on titles, people, genres and themes, what was watched, the dossier and your household notes, **under the viewer's slug**, billed to your key ([SPEC §7.4](docs/SPEC.md#74-taste-dossier)). A slug is often a first name: choose it with that in mind.

Your history stays in your database and its backups. The addon token in the address is the only thing that protects the rows, and the pages need an account; `/health` is open and names no title or viewer.

## Limits

- No open registration, no hosted version, and none planned.
- Reading the library uses Stremio's API, which is not an official public API. It can change or stop working without notice.
- It recommends; it serves no streams, metadata pages or subtitles.
- Stremio's clients cache the manifest, so a change of rows means reinstalling the addon.
- IMDb's datasets are for personal, non-commercial use only, and TMDB's API terms allow no commercial use without a written agreement. That rules out running stralgo as a paid or hosted service.

## Development

```sh
pnpm test        # needs the database of docker compose
pnpm typecheck
pnpm lint
pnpm build
pnpm backtest    # needs a real, labelled library
```

[`docs/PLAN.md`](docs/PLAN.md) holds the build order. `scripts/scan-private-terms.sh` searches the history for the private words listed in the git-ignored `.private/scan-terms.txt`.

### Versions and releases

Every package and the addon have one version, which _About_ shows. [`CHANGELOG.md`](CHANGELOG.md) says what each one brought.

The title of a pull request becomes the commit on `main`, and decides the next version while the major is 0:

| Title | Version |
|---|---|
| `fix: …` | 0.4.0 to 0.4.1 |
| `feat: …` | 0.4.1 to 0.5.0 |
| `feat!: …`, `fix!: …` | 0.5.0 to 0.6.0, under _Breaking changes_ |
| `docs: …`, `chore: …`, `test: …` and the like | No release by themselves |

A change is breaking when whoever runs an instance has something to do: a setting to add or change, a step beside `update.sh`, or an addon to upgrade in Stremio. Write that step in the pull request's description, with the title again above it, and it stands in the release:

```
BEGIN_COMMIT_OVERRIDE
feat!: the title

BREAKING CHANGE: add `EXAMPLE=true` to `deploy/.env` before the update.
END_COMMIT_OVERRIDE
```

[release-please](https://github.com/googleapis/release-please) keeps a pull request open with the next version in every file and its changelog. Choose _Approve workflows to run_ on it, so that CI checks it. Merging it makes the tag and the release on GitHub. Never change a version by hand.

`.github/workflows/release.yml` does this only where the repository's variable `RELEASES` is `true` and its settings (_Actions_, _General_) allow GitHub Actions to create pull requests.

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
