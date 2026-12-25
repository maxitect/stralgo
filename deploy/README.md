# Running stralgo

One Docker Compose project: `app` (the addon), `scheduler` (the daily jobs) and `db` (PostgreSQL with pgvector). One instance serves one household.

## Requirements

- A machine that stays on, with `git`, `curl`, `openssl`, Docker Engine 25 or later and the Compose plugin 2.24 or later. About 5 GB of free disk and 2 GB of free memory.
- A hostname with HTTPS in front of the machine, because Stremio clients require it.
- A TMDB API key: create a free account at themoviedb.org, then Settings > API. Take the API key, not the read access token.
- A Gemini API key from a billed account ([aistudio.google.com/apikey](https://aistudio.google.com/apikey)), for the title embeddings: the free tier is too small. Embedding 50,000 titles costs about $1.50. The rows hold only titles with an embedding: without the key the `embed` job fails, and on a new instance every row stays empty.
- An auth key for your Stremio account, from a session that only stralgo uses (below). It gives full access to the account: keep it as you would a password.

### Getting a Stremio auth key

A key ends when the sign-in session it came from ends. **Do not copy the key of the browser or app you use every day:** signing out there kills the key, and the `sync` job then fails with `Session does not exist`. Give stralgo a session of its own.

With a Stremio email and password, paste this whole block into a terminal. The password is typed at a hidden prompt, so it stays out of the shell history:

```sh
(
  printf 'Stremio email: '; IFS= read -r email
  printf 'Stremio password (hidden): '; trap 'stty echo' EXIT; trap 'exit 1' INT; stty -echo
  IFS= read -r password; stty echo; echo
  json() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
  reply=$(printf '{"type":"Login","email":"%s","password":"%s"}' "$(json "$email")" "$(json "$password")" |
    curl -sS -H 'content-type: application/json' --data-binary @- https://api.strem.io/api/login)
  case $reply in
    *'"authKey":"'*) key=${reply#*'"authKey":"'}; echo "Auth key: ${key%%\"*}" ;;
    *) echo "Sign-in failed: $reply" ;;
  esac
)
```

An account made with Facebook or Google has no password to use here. Sign in at web.stremio.com in a private window, open the browser console, run `JSON.parse(localStorage.getItem('profile')).auth.key`, copy the key, and close the window **without signing out**. This way is untested.

Run every command below from the repository root. If Docker needs root on your machine, prefix the `docker` commands with `sudo`.

## Get the code

```sh
git clone <address of this repository> stralgo
cd stralgo
```

## config.json

```sh
cp config.example.json config.json
```

Edit it: one entry in `viewers` for each person who watches, your two-letter `region`, and your IANA `timezone`. Everything except `viewers` and `region` is optional, and an unknown field stops the start with a message naming it. `docs/SPEC.md` section 10.8 lists every field and its default. The example has the AI curator on (`curator.enabled`). It runs on Sundays, sends a brief about your household to the Claude API and is billed to your key, but only with `ANTHROPIC_API_KEY` in `deploy/.env`; set it to `false` if you do not want it. See [Enabling the curator](#enabling-the-curator).

The containers read the file as an unprivileged user, so it must stay readable by everyone (mode 644). It holds no secret.

## .env

```sh
sed -e "s/^ADDON_TOKEN=.*/ADDON_TOKEN=$(openssl rand -hex 32)/" \
    -e "s/^AUTH_SECRET=.*/AUTH_SECRET=$(openssl rand -hex 32)/" \
    -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" \
    .env.example > deploy/.env
chmod 600 deploy/.env
grep ADDON_TOKEN= deploy/.env
```

This writes the file with a random token, a random `AUTH_SECRET` (it signs the sign-in cookies of the pages) and a random database password, and shows the token.

**Never put an instance online with the token of `.env.example`.** The token is the only thing that protects your rows, and that one, all zeros, is public. If the last command shows zeros, run the block again.

Run the block once, before the first start: the database keeps the password it was created with. Then edit `deploy/.env`:

| Name | Value |
|---|---|
| `STREMIO_AUTH_KEY` | Uncomment, and paste the auth key ([from a session of its own](#getting-a-stremio-auth-key)) |
| `TMDB_API_KEY` | Uncomment, and paste the TMDB key |
| `GEMINI_API_KEY` | Uncomment, and paste the Gemini key |
| `ANTHROPIC_API_KEY` | Only for the curator, which is optional and billed: see [Enabling the curator](#enabling-the-curator) |

`DATABASE_URL`, `PORT`, `CONFIG_PATH` and `POSTGRES_PORT` are for development: the compose file sets what the containers need.

## First run

```sh
docker compose -f deploy/compose.yaml up -d
curl -i http://127.0.0.1:8080/health
```

The first start builds the image and creates the database tables. `/health` answers `200`. The addon's manifest is at `/<token>/manifest.json`, where `<token>` is your `ADDON_TOKEN`:

```sh
curl -i http://127.0.0.1:8080/<token>/manifest.json
```

The scheduler runs every job that has never run as soon as it starts, so the first recommendations appear on their own. The first rows take a few minutes. The catalogue expansion runs after them and can take an hour or more. Follow it with:

```sh
docker compose -f deploy/compose.yaml logs -f scheduler
```

If a job failed (a missing key, for example), fix the cause, restart with `up -d`, and run the jobs by hand in this order:

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job sync
docker compose -f deploy/compose.yaml run --rm scheduler job enrich
docker compose -f deploy/compose.yaml run --rm scheduler job expand
docker compose -f deploy/compose.yaml run --rm scheduler job embed
docker compose -f deploy/compose.yaml run --rm scheduler job ratings
docker compose -f deploy/compose.yaml run --rm scheduler job rebuild
docker compose -f deploy/compose.yaml run --rm scheduler job expand tmdb_discover tmdb_trending people
docker compose -f deploy/compose.yaml run --rm scheduler job embed
```

`/health` lists each job's last outcome, and the scheduler's log says why one failed.

## HTTPS

`app` listens on `127.0.0.1:8080` only. Put a reverse proxy or a tunnel in front of it. Do not put a login page in front of the addon: Stremio sends no credentials, so the token in the path is the protection.

Sign-in is limited per address, read from the last entry the proxy adds to `X-Forwarded-For`, and the pages need HTTPS: their cookie is `Secure`. Let the proxy pass the `Host` header on, as Caddy and cloudflared do by default.

Whatever you use, keep its access and error logs from recording request paths, or protect those logs like the token itself. `cloudflared` can log the full address of a request that it cannot deliver.

### Cloudflare Tunnel

In the Cloudflare dashboard, create a tunnel (Zero Trust > Networks > Tunnels) and install `cloudflared` on the machine as the dashboard shows. Add a public hostname, `stralgo.example.com`, with the service `http://localhost:8080`.

If `cloudflared` runs in a container, `localhost` is that container. Join `app` to its network with the override file (below) and give the service as `stralgo`, port `8080`.

### Caddy

With Caddy installed on the machine, a DNS record for `stralgo.example.com` pointing at it and ports 80 and 443 open, this is the whole `Caddyfile`. The first block keeps the token out of Caddy's log, which otherwise records the path of every request that fails:

```
{
	log {
		format filter {
			wrap json
			fields {
				request>uri delete
			}
		}
	}
}

stralgo.example.com {
	reverse_proxy 127.0.0.1:8080
}
```

## Installing the addon

Do this once `https://<host>/health` answers `200` and the first jobs have finished. The address of the addon is:

```
https://<host>/<token>/manifest.json
```

`<host>` is your hostname and `<token>` is the `ADDON_TOKEN` in `deploy/.env`. The token is the addon's only protection, so do not share the address: anyone who has it can read your recommendations.

In Stremio, signed in to the account whose auth key is in `deploy/.env`:

1. Open **Addons** and choose **Add addon**.
2. Paste the address into the **Paste addon URL** field and choose **Add**.
3. If the account has several Stremio profiles, each keeps its own addons. From the main profile, tick **Apply this change to all profiles**, or repeat these steps in each profile that should show the rows.
4. Choose **Install**.

Addons are saved to the account, so installing, removing or reordering one affects every device signed in to it. Restart or refresh Stremio on a device to see the change.

The home board follows the order of the account's addons, so expect a newly installed row below the others. Some clients also keep their own saved row order and put a new row last, whatever the addon order. Signing out and back in on that client fixes it.

To change the token later, see [Rotate the addon token](#rotate-the-addon-token).

## The pages

They are at `https://<host>/`, and each person signs in with an account. They work on a phone. The addon token does not open them.

### First sign-in

While no account exists, `app` writes a one-time code to its log when it starts:

```sh
docker compose -f deploy/compose.yaml logs app | grep 'one-time code'
```

Open `https://<host>/`, type the code and choose a user name and a password of 10 characters or more. This is the admin. A restart before that makes a new code, so read the last line. Then, on **Accounts**, choose which viewer you are under _Your own pages_, if you are one.

### Adding a person

On **Accounts**, pick their viewer and **Make a link**, then send it to them. It works once, for 7 days, and is shown only then. Or create the account yourself and give them the user name and password. An account sees its own viewer's pages; you see the household pages, and those of viewers who have no account.

A link to a page saved before accounts (`https://<host>/<token>/admin/rate/<slug>`) still works: it asks for the sign-in, then opens that page, and answers that were waiting on the phone are sent. Open it on the same phone, in the same browser, signed in as that viewer.

### A lost password

For another person: on **Accounts**, set a new one. It also signs them out everywhere. For the admin, on the server, which also shows the user name:

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job admin-password
```

Changing `AUTH_SECRET` in `deploy/.env` and running `up -d` signs everybody out.

### What is there

Four tabs: **Home** (who watched what you played, and what is left to do), **Rate**, **Tastes** and **More**, which links the rest. Under `https://<host>/`:

- **Who watched this?** (on **Home**): a shared account does not say who watched, so anyone signed in is asked about each new title, with one tap. One answer is marked as a guess; nothing is labelled until somebody taps.
- **Who watched what** (two or more viewers, admin): say who watched each title of the library, or correct an answer. A guess is set apart; correct it. The guess uses the title embeddings and your earlier labels: without either it is every viewer.
- **Rate**: one page per viewer, `https://<host>/rate/<slug>`, asking what they thought of titles. It is optional. The next `rebuild` uses the answers.
- **Rows** (admin): today's rows as posters with their reasons. Tap a title for its score.
- **People** (admin): see who the engine has learned each viewer likes.
- **Tastes**: at `/tastes/<viewer>`, each viewer says which people, genres and concepts they love or never want. _Never_ removes titles from every row that serves them.
- **Would you watch these?**: at `/verdicts/<viewer>`, under _More_, each viewer judges the titles of today's rows. It measures the rows and changes none.
- **Stats** (admin): week by week, how many newly started titles a row had shown first, and the share of verdicts that are yes.
- **Dossier**: a short description of each viewer's taste, which you can correct, with notes that only people write and, when [switched on](#refreshing-the-dossiers), a button that rewrites it from the answers. `docker compose -f deploy/compose.yaml run --rm scheduler job dossier-draft` writes the first versions from your labelled history.
- **Not for me**: take a title out of your rows, and as the admin also out of everyone's or mark it seen elsewhere. Each action can be undone.

A tab left open on one of these pages across an update must be reloaded.

Your labels, answers and verdicts are in the database, so the [weekly dumps](#backups) hold them. To copy them out as CSV files, into `exports/` in the repository:

```sh
mkdir -p exports
docker compose -f deploy/compose.yaml run --rm --no-deps --user root -v "$PWD/exports:/app/.private/labels" scheduler job labels:export
docker compose -f deploy/compose.yaml run --rm --no-deps --user root -v "$PWD/exports:/app/.private/labels" scheduler job opinions:export
docker compose -f deploy/compose.yaml run --rm --no-deps --user root -v "$PWD/exports:/app/.private/labels" scheduler job verdicts:export
```

With one viewer there are no labels, and the first export says so. The files are personal data: git ignores `exports/`, but delete them when you are done. On Linux they belong to root, so reading, copying or deleting them needs `sudo`. To load one into another instance, copy it into `exports/` there and name it:

```sh
docker compose -f deploy/compose.yaml run --rm --no-deps --user root -v "$PWD/exports:/app/.private/labels" scheduler job labels:import .private/labels/<file>.csv
```

A file of answers loads with `job opinions:import` in the same way, and one of verdicts with `job verdicts:import`.

## Settings for your machine

Anything that only your machine needs goes in `deploy/local/compose.override.yaml`, which git ignores: an existing Docker network, labels for your proxy, other memory limits, or removing the published port when your proxy reaches `app` over a Docker network. For example:

```yaml
services:
  app:
    # The name your proxy uses. Every project on a shared network may have an `app`
    container_name: stralgo
    # No published port: the proxy reaches the container over its network
    ports: !reset []
    networks: [proxy]
  scheduler:
    mem_limit: 1g

networks:
  proxy:
    external: true
```

The networks listed here are added to the ones `app` already has. Once the file exists, name both files in every command:

```sh
docker compose -f deploy/compose.yaml -f deploy/local/compose.override.yaml up -d
```

`deploy/update.sh` adds it by itself.

## Schedule

Times are in the `timezone` of `config.json`.

| Time | Jobs |
|---|---|
| Daily 05:30 | `sync`, then `enrich`, then `expand tmdb_related`, then `embed` |
| Daily 05:45 | `ratings` |
| Daily 06:15 | `rebuild` |
| Sunday 05:00 | `dossier-refresh`, only when it is [switched on](#refreshing-the-dossiers). A missed one is not made up |
| Sunday 06:00 | `expand tmdb_discover tmdb_trending people`, then `embed` |
| Sunday 06:30 | `curator`, only when it is [enabled](#enabling-the-curator) with the runtime `api` |
| Sunday 07:00 | `backup` |

A failed job stops the jobs after it and is logged; the scheduler carries on. When the scheduler starts, it runs whatever was missed while it was stopped. A failed job is not repeated until its next time.

To move a time, set it in `config.json` under the name of the job that starts the chain, as `HH:MM`, then restart the scheduler. `expand`, `dossier-refresh`, `curator` and `backup` move the Sunday runs, which stay on Sunday:

```json
"schedule": { "sync": "03:00", "rebuild": "04:00", "expand": "04:30" }
```

```sh
docker compose -f deploy/compose.yaml restart scheduler
```

No cron job or timer is needed on the machine.

## Refreshing the dossiers

Optional, billed and off by default. A Claude API call reads **every answer** of a viewer, what they said about people, genres and themes, what was watched, the dossier and your notes, and writes the dossier afresh ([SPEC §7.4](../docs/SPEC.md#74-taste-dossier)). All of that leaves your machine under the viewer's slug.

1. Put `ANTHROPIC_API_KEY` in `deploy/.env`, as for [the curator](#enabling-the-curator).
2. Add to `config.json`: `"dossierRefresh": { "enabled": true }`.
3. Recreate the two containers: `docker compose -f deploy/compose.yaml up -d --force-recreate app scheduler`.

Then the _Dossier_ page can ask for a refresh, which the scheduler starts within a few minutes, and on Sunday at 05:00 each dossier whose answers changed by 20 or more is refreshed. Each dossier is one request, so a household of two makes at most three, and a dossier is paid for at most once a day. As a guide, with about a thousand answers a request is 30,000 to 70,000 characters and costs well under US$0.50; 16,000 output tokens bounds each. The log gives the tokens of each. While it is on, the curator no longer revises dossiers. To run it by hand, with a viewer's slug or `us` for the shared dossier:

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job dossier-refresh us
```

A version before this one does not know `dossierRefresh` and stops on it: take the line out before going back.

## Enabling the curator

The curator is optional. Once a week an agent with web search reads a brief about your household and proposes titles. The brief holds watch history, so it leaves your machine for whichever provider runs the agent. The chain is `curator-brief`, the agent, `curator-ingest`, then `rebuild` if the ingest succeeded. An agent that fails, runs out of time or returns nothing changes nothing: last week's picks stay.

Set `curator.enabled` to `true` in `config.json`, then pick a runtime with `curator.runtime`. The brief needs a taste dossier for each viewer: draft them once with `docker compose -f deploy/compose.yaml run --rm scheduler job dossier-draft`, and correct them on the Dossier page.

Turning the curator on or off adds or removes the _This Week's Picks_ row, which changes the manifest. `app` builds the manifest when it starts, and a plain `up -d` does not notice a change to `config.json` alone, so recreate the two containers, then upgrade or reinstall the addon as under [When an update adds or removes a row](#when-an-update-adds-or-removes-a-row):

```sh
docker compose -f deploy/compose.yaml up -d --force-recreate app scheduler
```

### Claude API (`"runtime": "api"`, the default)

The scheduler runs it on Sunday at 06:30. It needs `TMDB_API_KEY` and `GEMINI_API_KEY`, to add the picks to the catalogue, and:

- A Claude API key with credit, from platform.claude.com, as `ANTHROPIC_API_KEY` in `deploy/.env`. Web search must be enabled for the organisation.
- An organisation that meets the model's 30-day data retention. An organisation on zero data retention cannot use it unless Anthropic has authorised it.

A run is billed to that key. One run is capped at 15 searches, 32,000 output tokens a request, 6 requests (one and 5 continuations) and 20 minutes (`curator_*` in `src/engine/params.ts`), so at most 192,000 output tokens, plus what a model fallback or a retried request adds. **Input tokens and money have no limit of their own.** The money ceiling is the one you set: give the key a workspace of its own with a spend limit in the Claude Console. Apply the change, and run it once by hand if you do not want to wait for Sunday:

```sh
docker compose -f deploy/compose.yaml up -d --force-recreate app scheduler
docker compose -f deploy/compose.yaml run --rm scheduler job curator
```

The scheduler runs the curator at most once for each Sunday, whatever became of the run: a failed or interrupted run is not repeated at the next start, so that it is not paid for twice. The first run waits for its Sunday, unless you run it by hand: a first deploy, or turning the curator on for the first time, pays for nothing at once. After that, a Sunday missed because the scheduler was down or the curator was off is made up at the next start. Without a key the `curator` job fails and the other jobs carry on. After a failure, run it by hand. The log gives the API's status and error type, never its message, which can quote the brief: the Claude Console shows the rest.

### Headless Claude Code on the host (`"runtime": "host"`)

The scheduler leaves the curator out, and the host starts the chain with [`curator/host/weekly.sh`](../curator/host/weekly.sh), an example to adapt. It calls [`curator/host/run.sh`](../curator/host/run.sh), which runs Claude Code with web search as its only tool.

1. Set `"runtime": "host"` under `curator` in `config.json`, and recreate the containers: `docker compose -f deploy/compose.yaml up -d --force-recreate app scheduler`.
2. Create an unprivileged user for the agent, named `curator` or set as `AGENT_USER`: no sudo, not in the Docker group, no access to the database, no Stremio key, and no read access to `deploy/.env`.
3. As that user, install Claude Code and Node.js 24.2 or later (an older one prints nothing from the extraction step), and sign in with its own Claude account: `claude auth login`. Give it read access to `curator/` and `src/sources/agent-output.ts`, or to copies of them named by `RUN_SH`, `CURATOR_PROMPT` and `CURATOR_EXTRACT`.
4. From a user that may run Docker and may run `run.sh` as the agent's user with `sudo`, start `curator/host/weekly.sh` from the host's own timer, weekly. It needs `flock`, and the running stack. Where Docker needs root, set `DOCKER='sudo docker'`.

The two scripts take the commands and paths they call as variables, named at the top of each. `sudo` resets the environment, so a variable set for `weekly.sh` does not reach `run.sh`: pass it inside `AS_AGENT`, such as `AS_AGENT='sudo -n -H -u curator env CLAUDE_BIN=<path to claude>'`. Never pass a token or a key that way, because the process list shows it.

### Another agent

The contract is the two jobs: `curator-brief` prints the brief, and `curator-ingest` reads the agent's JSON. Put any agent between them that takes the brief on standard input, follows [`curator/prompt.md`](../curator/prompt.md) and prints only the JSON object on standard output. Set `"runtime": "host"`, start from the two example scripts, and replace the command in `run.sh`. Give your agent web search and nothing else: web pages can carry instructions, and the brief is private. Run `rebuild` only when `curator-ingest` exits 0.

## Updating

```sh
./deploy/update.sh
```

It pulls the code, carries on with the `update.sh` it has just pulled, adds an `AUTH_SECRET` to `deploy/.env` if it has none, builds the image, migrates the database, runs `rebuild`, restarts and checks `/health`. It fails if `/health` is not `ok` within 60 seconds. If the pull, the build or a migration fails, it stops there: the database is unchanged and the previous version keeps running. If `rebuild` fails, as it does on a fresh install with nothing to rank, the update warns and goes on. If Docker needs root, keep `git` running as yourself:

```sh
DOCKER='sudo docker' ./deploy/update.sh
```

### When an update adds or removes a row

Stremio keeps the manifest the addon was installed with, so it goes on asking for the old rows, and a row that no longer exists is empty. `update.sh` has already filled the new rows, with one exception. An older `update.sh` ran to the end as it was before the pull, so the update that brings you past it can skip a newer step and leave new rows empty. After that one update, run `./deploy/update.sh` a second time.

In every profile that has the addon, uninstall it and install the address again (see "Installing the addon"). In the web client, **Upgrade** in the addon's details does the same and keeps the addon's place in the list. The web client can reuse a manifest it read in the last 75 minutes, so if **Upgrade** is missing or the old rows come back, wait and try again.

## Runbook

The commands below leave out the override file. If you have one, name both files, as [above](#settings-for-your-machine).

### Update

```sh
./deploy/update.sh
```

See [Updating](#updating).

### Restart

```sh
docker compose -f deploy/compose.yaml restart
curl -i --retry 10 --retry-all-errors http://127.0.0.1:8080/health
```

The first tries can fail while `app` starts. The last answer must be `200`.

`restart` does not read `deploy/.env` or a changed compose file again. After editing either, run `docker compose -f deploy/compose.yaml up -d`. If you removed the published port, check `https://<host>/health` instead.

### Rotate the addon token

Do this if the address of the addon may have leaked, or was shared as a link to a page before the pages had accounts. The old address stops working at once, and the rows are gone from every device until the addon is installed again. Accounts and saved page links are not affected.

```sh
sed -i.bak "s/^ADDON_TOKEN=.*/ADDON_TOKEN=$(openssl rand -hex 32)/" deploy/.env && rm deploy/.env.bak
docker compose -f deploy/compose.yaml up -d
grep ADDON_TOKEN= deploy/.env
```

In Stremio, uninstall the old addon, then install the new address as in [Installing the addon](#installing-the-addon), in every profile that had it. The rows go below the others again. The address holds the token: do not paste it into a chat, a log or a document.

### Refresh the Stremio auth key

Do this when `sync` fails: `/health` lists it as `failed`, and its log says `Session does not exist` or another error from Stremio. The addon keeps serving the last recommendations meanwhile.

1. Get a new key, [from a session of its own](#getting-a-stremio-auth-key).
2. Put it in `STREMIO_AUTH_KEY` in `deploy/.env`, with an editor.
3. Apply it, and run the jobs that were missed:

```sh
docker compose -f deploy/compose.yaml up -d &&
docker compose -f deploy/compose.yaml run --rm scheduler job sync &&
docker compose -f deploy/compose.yaml run --rm scheduler job enrich &&
docker compose -f deploy/compose.yaml run --rm scheduler job expand &&
docker compose -f deploy/compose.yaml run --rm scheduler job embed &&
docker compose -f deploy/compose.yaml run --rm scheduler job rebuild
```

### Restore a weekly dump

This replaces the database with a dump. It works on the running instance and on a new machine. On a new machine, first [get the code](#get-the-code) and set up `config.json` and `deploy/.env`. Then put a copy of the dump in place, keeping the original, and start the database alone:

```sh
mkdir -p deploy/backups && cp <path to the dump> deploy/backups/
docker compose -f deploy/compose.yaml build
docker compose -f deploy/compose.yaml up -d --wait db
```

1. Pick a dump, and put its name in `DUMP`:

```sh
docker compose -f deploy/compose.yaml run --rm --no-deps --user root scheduler ls -l /backups
DUMP=stralgo-<date>.sql.gz
```

2. Check the file, and load it into a new database beside the live one. The last command prints the number of titles loaded. Stop here if any command shows an error or that number is 0: the live database is untouched.

```sh
docker compose -f deploy/compose.yaml run --rm --no-deps -T --user root scheduler gunzip -t /backups/$DUMP </dev/null &&
docker compose -f deploy/compose.yaml exec -T db createdb -U stralgo stralgo_restore </dev/null &&
docker compose -f deploy/compose.yaml run --rm --no-deps -T --user root scheduler gunzip -c /backups/$DUMP </dev/null |
  docker compose -f deploy/compose.yaml exec -T db psql -U stralgo -d stralgo_restore -v ON_ERROR_STOP=1 --single-transaction -q >/dev/null
docker compose -f deploy/compose.yaml exec -T db psql -U stralgo -d stralgo_restore -Atc 'select count(*) from titles'
```

To try again after a failure, first remove what was loaded with `docker compose -f deploy/compose.yaml exec -T db dropdb -U stralgo --if-exists stralgo_restore`.

3. Swap the databases and start again. The old one is kept as `stralgo_before_restore`:

```sh
docker compose -f deploy/compose.yaml stop app scheduler
docker compose -f deploy/compose.yaml exec -T db psql -U stralgo -d postgres -v ON_ERROR_STOP=1 \
  -c 'alter database stralgo rename to stralgo_before_restore' -c 'alter database stralgo_restore rename to stralgo' </dev/null
docker compose -f deploy/compose.yaml up -d
curl -i http://127.0.0.1:8080/health
```

4. A dump holds no title vectors, because they can be recreated from the catalogue. Run the `embed` job once, then `rebuild`. `Unknown job: embed` means your version stores no vectors: carry on with `rebuild`.

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job embed </dev/null
docker compose -f deploy/compose.yaml run --rm scheduler job rebuild
```

5. Once the rows look right, delete the old database. This cannot be undone:

```sh
docker compose -f deploy/compose.yaml exec -T db dropdb -U stralgo stralgo_before_restore
```

If Docker needs root, run `sudo -v` first, so that a command with two `sudo docker` halves asks for the password once.

## Backups

Every Sunday the `backup` job writes `stralgo-<date>.sql.gz` to `deploy/backups/` and keeps the 8 newest. A second dump on the same day (UTC) replaces the first. The database is the only state of an instance. A dump holds all of it, the watch history included, so **treat the directory as private**. The one thing left out is the title vectors: they can be recreated from the catalogue for about $1, and they would make up more than 90% of each dump. The files can be read by their owner alone (mode 600), which is the user inside the container.

To run one now:

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job backup
```

To copy a dump off the machine, take it out of the container:

```sh
(umask 077; docker compose -f deploy/compose.yaml run --rm --no-deps -T --user root scheduler cat /backups/stralgo-<date>.sql.gz > stralgo-<date>.sql.gz)
```

The dumps sit on the same disk as the database, so keep a copy elsewhere. To write them to another directory, mount it on both services that use it, in `deploy/local/compose.override.yaml`, with an absolute path:

```yaml
services:
  backup-init:
    volumes: ['/path/to/backups:/backups']
  scheduler:
    volumes: ['/path/to/backups:/backups']
```

At each start `backup-init` gives that directory to the container's user, so it needs no setting up by hand. Use a directory that holds nothing else.

## Monitoring

Point an HTTP monitor at `https://stralgo.example.com/health` with a timeout above 10 seconds. `200` means the app and the database answer. It does not report failed jobs in its status: each job's last outcome is in the `jobs` list of the body.

## When the instance is down

Its rows are missing from Stremio, and everything else in Stremio works. All state is in the database, in the `postgres-data` volume. `docker compose -f deploy/compose.yaml down` keeps it; adding `-v` deletes it. The [weekly dumps](#backups) are what survives that.
