# Running stralgo

One Docker Compose project: `app` (the addon), `scheduler` (the daily jobs) and `db` (PostgreSQL with pgvector). One instance serves one household, and can take in [a few more](#several-households), of people you know.

## Requirements

- A machine that stays on, with `git`, `curl`, `openssl`, Docker Engine 25 or later and the Compose plugin 2.24 or later. About 5 GB of free disk and 2 GB of free memory.
- A hostname with HTTPS in front of the machine, because Stremio clients require it.
- A TMDB API key: create a free account at themoviedb.org, then Settings > API. Take the API key, not the read access token.
- A Gemini API key from a billed account ([aistudio.google.com/apikey](https://aistudio.google.com/apikey)), for the title embeddings: the free tier is too small. Embedding 50,000 titles costs about $1.50. The rows hold only titles with an embedding: without the key the `embed` job fails, and on a new instance every row stays empty.
- Your Stremio account, to approve a code in ([Connecting Stremio](#connecting-stremio)). The key this gives stralgo has full access to the account.

### Connecting Stremio

Once the instance runs: open _More_, _Is it working?_, and choose _Connect_ (or _Reconnect_) under _Stremio_. Type your stralgo password again, then open the link, or scan the picture with your phone, and approve the code in the household's Stremio account. The page says _Connected_ and the library is read. No Stremio password is typed into stralgo.

The key is stored in the database, encrypted under `AUTH_SECRET`. Restore a dump under the same `AUTH_SECRET`, or connect again afterwards. _Disconnect_ forgets the key here and signs nothing out at Stremio.

This uses the sign-in by code of Stremio's TV apps, which Stremio does not document. If it stops working, set a key on the server instead, as below. Whether signing out on the device that approved the code ends the key is not known: if `sync` then says `Session does not exist`, connect again.

### Getting a Stremio auth key

Only if you do not connect Stremio in the app.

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

The file gives a new instance its values. The admin changes these in the app, under _More_, _Settings_, with no restart: the viewers' names, the names of the rows, `region`, `releaseRegions`, `language`, `timezone`, the job times of `schedule` and the limits of `categories`; and under _AI features_, `enabled` and `runtime`. **What was saved in the app wins from then on: editing that value in the file does nothing.** The _Settings_ page marks each such field _Saved here_. Which viewers there are, their slugs and the addon's id and name are read from the file alone. A version before the _Settings_ page reads the file alone too: after going back, what was saved does nothing, but for a viewer's name, which the file's replaces at the next start.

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
| `STREMIO_AUTH_KEY` | Leave it: [connect Stremio](#connecting-stremio) in the app. Or uncomment and paste an auth key ([from a session of its own](#getting-a-stremio-auth-key)) |
| `TMDB_API_KEY` | Uncomment, and paste the TMDB key |
| `GEMINI_API_KEY` | Uncomment, and paste the Gemini key |
| `ANTHROPIC_API_KEY` | Only for what is optional and billed: [the curator](#enabling-the-curator), [the dossier refresh](#refreshing-the-dossiers) and [sorting titles into categories](#sorting-titles-into-categories) |
| `TYPESAFE_API_KEY` | Only where [Jev sorts the titles into categories](#sorting-titles-into-categories), which is optional and billed |
| `TRAKT_CLIENT_ID`, `TRAKT_CLIENT_SECRET` | Leave them: the client id goes on [_Settings_](#connecting-trakt) in the app. The secret only where Trakt gave one with an id set here |

`DATABASE_URL`, `PORT`, `CONFIG_PATH` and `POSTGRES_PORT` are for development: the compose file sets what the containers need.

## First run

```sh
docker compose -f deploy/compose.yaml up -d
curl -i http://127.0.0.1:8080/health
docker compose -f deploy/compose.yaml logs app | grep 'one-time code'
```

The first start builds the image and creates the database tables, and `/health` answers `200`. Put HTTPS in front (below), open `https://<host>/`, type the one-time code and choose the admin's user name and a password of 10 characters or more. If you watch too, say which viewer you are on **Accounts**. **The rest is on the page.** _Finish setting up_ leads through inviting the others, who watched what, rating, tastes, the dossier and the addon, and shows what the first jobs are doing. Every step can be skipped.

The jobs run by themselves as soon as the scheduler starts. The first rows take a few minutes; the catalogue expansion after them can take an hour or more. If a job failed (a wrong key, for example), the page says which: fix `deploy/.env`, run `up -d`, and use _Run the first jobs again_ on the page. A restart before the first account makes a new code, so read the last line of the log. To see more: `docker compose -f deploy/compose.yaml logs -f scheduler`, or run one job by hand with `docker compose -f deploy/compose.yaml run --rm scheduler job <name>`.

## Connecting Trakt

Each viewer can connect their own [Trakt](https://trakt.tv) account under _More_, _Other services_, and stralgo reads its history and ratings every day. It writes nothing to Trakt. Trakt's Streaming Scrobbler, which needs Trakt's subscription and is turned on at Trakt, puts what is watched on Netflix, Prime Video and other services into that history.

A viewer connects with a tap and an approval at Trakt. Somebody has to register one application at Trakt first, **once for the instance**: nobody else needs a key. These steps follow Trakt's documentation of 31 December 2026 ([Create an App](https://developer.trakt.tv/docs/create-an-app), [PKCE](https://developer.trakt.tv/docs/pkce)):

1. Sign in to the app as the admin and open _More_, _Settings_, _Trakt_. It shows the redirect address of your instance, `https://<host>/trakt/return`, ready to copy. Open the app at the address the household uses: that is the one shown.
2. Sign in to Trakt and open [your apps](https://app.trakt.tv/settings/apps). Connect a verified GitHub account in the developer panel, once: Trakt asks for one, and asks the owner of an application to watch its GitHub developer community, where changes are announced.
3. Create an application there, under any name. Give it both redirect addresses, one to a line: the one from _Settings_, and `urn:ietf:wg:oauth:2.0:oob`, which signing in with a code renews with. It needs no permission to check in or to scrobble.
4. Leave it a _Development_ application, which is for its owner and up to 16 people invited: invite whoever else in the household will connect.
5. Paste its client id into the field on _Settings_ and save. No restart, and no client secret.
6. Each viewer opens _More_, _Other services_, and taps _Connect Trakt_.

Where Trakt cannot send the browser back, choose _Use a code instead_: over plain HTTP it is the only way offered, and in the app on an iPhone's Home Screen it is the first one. An instance set up with `TRAKT_CLIENT_ID` in `deploy/.env` goes on as it is, and an id saved on _Settings_ wins over it. To connect by redirect there, add the redirect address to the application at Trakt.

Trakt deletes an application that goes 30 days without use; the daily read is a use. Sign-in that Trakt refuses, as after ending it at Trakt or after another client id, shows on the page as _Sign in again_.

## Phone notifications

Each person can be told on their phone that something waits for them: a button at the foot of the notification centre, which appears once the server has a key pair (`VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in `deploy/.env`). After the first run, this adds one without showing it. Run it once: with a new pair, everybody switches notifications on again.

```sh
docker compose -f deploy/compose.yaml run --rm --no-deps -T --entrypoint node app --input-type=module -e \
  'import { generateVAPIDKeys } from "web-push";
   const { publicKey, privateKey } = generateVAPIDKeys();
   console.log(`\nVAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}`);' >> deploy/.env
docker compose -f deploy/compose.yaml up -d
```

`deploy/update.sh` adds a pair by itself to an instance that has none. Keep the private key as secret as the other values of the file. An iPhone (iOS 16.4 or later) offers notifications only to the app added to the Home Screen. The server must be able to reach the push services of the phones' makers.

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

They are at `https://<host>/`, each person signs in with their own account, and they work on a phone. The addon token does not open them. Add a person on **Accounts**: pick their viewer and **Make an invite link** (it works once, for 7 days, and is shown only then), or create the account yourself. An account sees its own viewer's pages; you see the household's too, and those of viewers who have no account.

A link to a page saved before accounts (`https://<host>/<token>/admin/rate/<slug>`) still works: it asks for the sign-in, then opens that page. Open it on the same phone, in the same browser, signed in as that viewer, and answers that were waiting there are sent.

### A lost password

For another person: on **Accounts**, set a new one. It also signs them out everywhere. For the admin, on the server, which also shows the user name (for a [system admin](#a-system-admin), `job system-admin`):

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job admin-password
```

Changing `AUTH_SECRET` in `deploy/.env` and running `up -d` signs everybody out. If Stremio was connected in the app, [connect it](#connecting-stremio) again, and pair your [TVs](#opening-titles-on-a-tv) again.

### What is there

Five tabs: **Home** (who watched what you played, and what is left to do), **Rate**, **Watch** (what you put on the TV, your rows and the shared ones), **Tastes** and **More**, which links the rest: the setup, _Would you watch these?_, your dossier and _Not for me_, and for the admin who watched what, People, Choose the rows, Stats and Accounts. Each page says what it is for. _Put on the TV_, on a title's page and in a search, puts it first in the row _Picked by us_. An addon installed before that row was made has to be installed again, once, to show it. _Choose the rows_ turns rows on and off, orders them and gives a row to each all-time favourite; after such a change, install the addon again in Stremio, as the page says.

Your answers reach the rows about half an hour after you stop (never just before or just after a scheduled job), or ask with **Apply now** on the setup page. The **Dossier** page can write a first draft from the answers, at no cost, and draft again until you, the curator or a refresh has written one.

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

### Compare two versions of the engine

To find out whether your household likes the rows of another version of the engine better, without serving them:

```bash
docker compose -f deploy/compose.yaml run --rm --no-deps scheduler job versions
```

The titles only one of the two versions would put near the top are then asked about first on _Would you watch these?_, with nothing that tells which version chose them. Nobody has to answer a number of them. Until a viewer has answered them all (about 100 with `standard`), the usual cards wait, so the figures on _Stats_ for the rows you are served gather few or no verdicts. To read the result, which says when there are too few answers to tell:

```bash
docker compose -f deploy/compose.yaml run --rm --no-deps scheduler job versions:report
```

`job versions chance` compares another version, and `job versions engine` stops the asking and brings the usual cards back at once; the answers given so far stay in the report. Run it again to ask about today's rows. No row on the TV changes (SPEC §9.7).

### Experiments with a learner

_Settings_, _Experimental_, for the admin: a switch that has people asked about a learner's picks, and a button that tests it against the engine on your own answers. Neither changes a row (SPEC §8.3, §9.2). A test takes minutes and runs in the scheduler, which gives way to the daily jobs.

A test keeps new answers sealed until a confirmation reads them once. To have the answers given so far count as read, run this once, before the first test and before an import from another service, with the date up to which they count:

```bash
docker compose -f deploy/compose.yaml run --rm --no-deps scheduler job learner-test --read-until 2026-01-31T00:00:00Z
```

Without it the first test takes half of the answers as read and seals the rest.

### TabPFN

A second learner, a pretrained model of Prior Labs. It runs as a service of its own, which is off unless you switch it on, and it needs far more than the rest of the instance:

- **Memory:** at least 7 GB for the service alone, besides what the other containers and programs of the machine use. The check sees what the container may use, not what the rest of the machine needs, so look at the free memory first.
- **Speed:** a test makes dozens of calls, each over the whole catalogue. A call may take 25 minutes at most, or TabPFN stays off.
- **Disk:** about 2 GB for the image and 30 MB of weights, fetched from Hugging Face on the first start, with no account.

To switch it on, add these lines to `deploy/.env` and update:

```sh
COMPOSE_PROFILES=learner
LEARNER_URL=http://learner:8000
# Optional. A password for the database user that the service reads by
LEARNER_DB_PASSWORD=<openssl rand -hex 24>
# Optional. What the service may use. Set LEARNER_CPUS to no more than the machine has
LEARNER_MEMORY=8g
LEARNER_CPUS=4
```

```bash
./deploy/update.sh
```

The server is then checked, and _Settings_, _Experimental_ says whether TabPFN can run here and how long a test takes. _Check again_ repeats the check, for example after a change of the limits.

The service reads the catalogue's vectors and nothing else. It has no port on the host and no route to the internet. Model weights are under the [Prior Labs License 1.1](https://huggingface.co/Prior-Labs/TabPFN-v2-clf/blob/main/LICENSE.txt), and _About_ shows "Built with PriorLabs-TabPFN" while the service runs.

**An NVIDIA card** (untried): use `COMPOSE_PROFILES=learner-gpu` instead, never both. It needs the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) and a recent driver, and its image is several GB larger. Cards of other makers, Apple's among them, are not used.

**To switch it off,** remove the two containers while the profile is still named, then remove the lines from `deploy/.env` and run `./deploy/update.sh`:

```bash
docker compose -f deploy/compose.yaml rm -sf learner learner-gpu learner-weights learner-gpu-weights learner-init
```

The weights stay in the volume `learner-weights` until you remove it.

## Opening titles on a TV

A title's page can open the title in Stremio on an LG TV with webOS. It works only where the server is in the same home as the TV: an instance hosted elsewhere cannot reach it, and no port should be opened in a router for it.

1. On the TV, switch on _LG Connect Apps_ in the network settings, and _Turn on via Wi-Fi_ (some models call it _Mobile TV On_ or _Wake on LAN_) so that it can be woken.
2. In the router, give the TV a fixed address. Read the address in the TV's network settings.
3. With the TV on, open _More_, _Settings_, _TVs_: type a name and the address, choose _Pair_, and say yes with the remote.
4. Choose _Try it_. It says which steps worked, and asks whether the title showed. If only Stremio opens, titles are also put first in the row _Picked by us_.

What the network must allow, from the `app` container to the TV: TCP 3001 (3000 on older firmware) and UDP 9, which wakes it. Nothing comes from the TV to the server but the answers. A guest network or a separate one for such devices often blocks this.

To check it, with the TV on and its address in the place of `<address>`:

```bash
docker compose -f deploy/compose.yaml exec app node -e "require('node:net').connect(3001, '<address>').on('connect', () => { console.log('reached'); process.exit() }).on('error', (e) => { console.log(e.code); process.exit(1) }).setTimeout(3000, () => { console.log('no answer'); process.exit(1) })"
```

- `reached`, but pairing says that no TV was reached: another device has that address, or _LG Connect Apps_ is off.
- `no answer`, or `EHOSTUNREACH`: look at a firewall on the server or in the router, and at whether both are in one network. If the home network uses the same range of addresses as one of Docker's networks (`docker network inspect`), the container never gets out to it: give that Docker network another range.

Only private addresses are taken (10.x, 172.16 to 172.31, 192.168.x), and none on a network the container itself is attached to. The compose file as it comes works; `network_mode: host` and a `macvlan` network do not, as the TV is then on the container's own network.

The wake-up packet goes to the TV's address alone. A TV that sleeps so deeply that the network no longer finds its address has to be switched on with the remote.

A TV's key is stored encrypted under `AUTH_SECRET`, as Stremio's is: after a change of it, choose _Pair again_. So too when the TV has forgotten this server or was replaced. If a TV was replaced by an older one that has no encryption (port 3000), _Remove_ it first: the key of such a TV crosses the home network unprotected, and _Settings_ says so. _Remove_ forgets the key here; to take the permission back on the TV as well, use its own list of connected devices.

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

Times are in the household's time zone: the `timezone` of `config.json`, or the one saved under _Settings_.

| Time | Jobs |
|---|---|
| Daily 05:30 | `sync`, then `enrich`, then `expand tmdb_related`, then `embed` |
| Daily 05:45 | `ratings` |
| Daily 05:50 | `imdb-genres`: a download of about 230 MB, to a temporary file |
| Daily 05:52 | `wiki-genres`: asks Wikidata and Wikipedia about some titles, for five minutes at most. A missed one is not made up |
| Daily 05:55 | `categories`, only when it is [switched on](#ai-features) and run by the Claude API |
| Daily 06:15 | `rebuild` |
| Daily 08:30 | `push`: the [notifications](#phone-notifications). A missed one is not made up |
| Daily 08:55 | `prune-lookups`. A missed one is not made up |
| Daily 09:00 | `backfill`. A missed one is not made up |
| Sunday 05:00 | `dossier-refresh`, only when it is [switched on](#ai-features) and run by the Claude API. A missed one is not made up |
| Sunday 06:00 | `expand tmdb_discover tmdb_trending people`, then `embed` |
| Sunday 06:30 | `curator`, only when it is [switched on](#ai-features) and run by the Claude API |
| Sunday 07:00 | `backup` |

A failed job stops the jobs after it and is logged; the scheduler carries on. When the scheduler starts, it runs whatever was missed while it was stopped. A failed job is not repeated until its next time.

To move a time, change it under _More_, _Settings_: the scheduler takes it within a minute, and no paid job runs a second time for it. A time that was never saved there can also be set in `config.json` under the name of the job that starts the chain, as `HH:MM`, then restart the scheduler. The file does not say when it was edited, so a paid job that ran today runs again if its new time there is later today. `expand`, `dossier-refresh`, `curator` and `backup` move the Sunday runs, which stay on Sunday:

```json
"schedule": { "sync": "03:00", "rebuild": "04:00", "expand": "04:30" }
```

```sh
docker compose -f deploy/compose.yaml restart scheduler
```

No cron job or timer is needed on the machine.

**Narrower genres.** `wiki-genres` reads about 1,400 titles a day until it has read the catalogue once, the most voted first, then each again after 90 days. To read all that waits at once, about 100 minutes for 28,000 titles, run it by hand. It goes at the pace the two services ask for, and can be stopped and started again:

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job wiki-genres --all
```

## AI features

Three features use a language model, and all are optional: the [dossier refresh](#refreshing-the-dossiers), the [categories](#sorting-titles-into-categories) and the weekly [curator](#enabling-the-curator). The admin switches each on or off under _More_, _AI features_, and chooses who runs it: the Claude API, billed to `ANTHROPIC_API_KEY`, or [Claude Code on the server](#claude-code-on-the-server), on the plan it is signed in with. For the categories there is a third choice, Jev, billed to `TYPESAFE_API_KEY`. The page says what each cost this month, what the next run may cost at most, and what is missing where a provider cannot be chosen.

A choice holds from the next run, with no restart, and starts none: what was due before it is not made up for. Off means that nothing new is sent. What was made stays, and what is under way is still taken in.

`config.json` gives the values of a new instance, as `enabled` and `runtime` (`"api"` or `"host"`, and for the categories also `"jev"`) under `curator`, `dossierRefresh` and `categories`. Once a feature was chosen in the app, its two values in the file no longer count. The limits in dollars of the categories can be changed under _Settings_.

## Refreshing the dossiers

Optional, billed and off by default. A Claude API call reads **every answer** of a viewer, what they said about people, genres and themes, what was watched, the dossier and your notes, and writes the dossier afresh ([SPEC §7.4](../docs/SPEC.md#74-taste-dossier)). All of that leaves your machine under the viewer's slug.

1. Put `ANTHROPIC_API_KEY` in `deploy/.env`, as for [the curator](#enabling-the-curator).
2. Recreate the two containers, so that they have the key: `docker compose -f deploy/compose.yaml up -d --force-recreate app scheduler`.
3. Switch it on under _More_, _AI features_.

With [Claude Code on the server](#claude-code-on-the-server) it needs no key.

Then the _Dossier_ page can ask for a refresh, which the scheduler starts within a few minutes, and on Sunday at 05:00 each dossier whose answers changed by 20 or more is refreshed. Each dossier is one request, so a household of two makes at most three, and a dossier is paid for at most once a day. As a guide, with about a thousand answers a request is 30,000 to 70,000 characters and costs well under US$0.50; 16,000 output tokens bounds each. The log gives the tokens of each. While it is on, the curator no longer revises dossiers. To run it by hand, with a viewer's slug or `us` for the shared dossier:

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job dossier-refresh us
```

A version before the one that brought it does not know `dossierRefresh` in `config.json`, or `runtime` in it, and stops on them: take the line out before going back.

## What is written to Stremio

Two things, each with its own switch under _More_, _Settings_ (`docs/SPEC.md` 4.4). Everybody who shares the Stremio account sees what is written.

- **Watched marks**, on by default. A film that somebody answers as seen (favourite, loved, liked, fine or disliked) is marked as watched. Series are left out. stralgo does not read its own marks back as watching.
- **Likes and loves**, off by default, as Stremio does not say who else can see them. _Liked it_ is sent as liked, _loved it_ and _all-time favourite_ as loved, for films and series. A like or a love you set in Stremio yourself stays.

Both go about a minute after an answer, and are taken back with it. Earlier answers follow by themselves, 100 a run.

- **stralgo’s answers replace what is in Stremio**, off by default, and the only switch that takes something away. Without it, a mark, a like or a love that you set in Stremio stays. With it, your answers win: _fine_ and _didn’t like it_ take a like or a love away, and so do _I’d watch it_ and _wouldn’t watch it_ where nobody has seen the title, a film you saw is marked even where you left it part way (which puts its position back to 0), and one that nobody saw loses its mark. Switching it on first counts what will change and asks you. It cannot be undone, and switching it off puts nothing back. Play history is never erased.

**After an update**, nothing is written for a day. The admin's notification centre says what will be, and how many titles: _Start now_ there or in Settings starts at once, and switching it off within the day writes nothing. What `config.json` says in `stremioMarks.enabled` is obeyed: with `true`, new answers are marked as before and only the earlier ones wait the day; with `false`, nothing is marked until you switch it on in the app.

To see what a run would write, without writing:

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job mark-watched --dry-run
```

Stremio keeps the copy of a film that changed last. A film played on a device that was offline, and marked here before that device was online again, loses the position of that play. With answers replacing what is there, more films are changed, so this can happen more often.

Switching off stops the writing and leaves what was written. To have some taken back, undo those answers while it is on.

What was written is recorded in the database and `sync` relies on the record of marks. After restoring a backup from before some marks were made, or before going back to an older version, expect those films to be read as watched by the household. An older version does not know `stremioLikes` in `config.json` and stops on it: take the line out before going back.

## Sorting titles into categories

Optional, billed and off by default. The Tastes page asks about genres, themes and universes, and an answer acts on the titles that belong to them. Without this, rules over the tags of TMDB, IMDb, Wikidata and Wikipedia decide which those are: free, but about one in five is wrong and many are missing. With it, a model judges each title once, a Claude model or [Jev](#jev-in-the-place-of-claude), and the answer is stored ([SPEC §8.3](../docs/SPEC.md#83-admin-pages)). Only public facts about titles leave your machine, nothing about who watches.

**What it costs.** About US$2.60 for 1,000 titles in the first run, which takes those that can reach your rows: about 16,000 of a catalogue of 28,000, so about $43. New titles after that cost about $1 a week if 200 arrive. Two limits hold it, `maxPerRunUsd` and `maxPerMonthUsd`, under _Settings_ in the app (`config.json` gives a new instance its values). Before a request is sent, the most it could cost must fit in both, so they are never passed; costs are worked out from the prices of December 2026 (`PRICE` in `src/sources/category-api.ts`), and the Claude Console shows the bill. For a second lock, give the key a workspace of its own with a spend limit.

**Switch it on**

1. Put `ANTHROPIC_API_KEY` in `deploy/.env`, as for [the curator](#enabling-the-curator).
2. Set limits that leave room for the first run, under _More_, _Settings_. Where they were never saved there, `config.json` can hold them:

   ```json
   "categories": { "maxPerRunUsd": 60, "maxPerMonthUsd": 60 }
   ```

3. Recreate the two containers: `docker compose -f deploy/compose.yaml up -d --force-recreate app scheduler`.
4. Switch it on under _More_, _AI features_, with the Claude API. The first run is always the API's: [Claude Code on the server](#claude-code-on-the-server) sorts new titles only, and can be chosen after it.

This alone pays for nothing: nothing is sent until you start the first run.

**The first run**

```sh
# What it would cost. Sends nothing
docker compose -f deploy/compose.yaml run --rm scheduler job categories --status
# Start it
docker compose -f deploy/compose.yaml run --rm scheduler job categories --all
```

The command hands over a first batch and ends. The scheduler takes in each batch when it is done, usually within an hour and at most within a day, and hands over the next, about five in all. A restart does no harm. Do not change the API key while a batch is on its way: another workspace's key does not see it, and its titles would have to be paid for again.

**Watch it**

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job categories --status
docker compose -f deploy/compose.yaml logs --since 24h scheduler | grep categories
```

`--status` gives the titles judged and waiting, what was paid, and every run that is not over, with how many titles are with the API and the most that is still booked. When the run is over, the log names the categories that changed by more than a fifth and any known title that went wrong. If it stopped at a limit, raise the limit, recreate the containers and start `--all` again: it goes on where it stopped and pays for no title twice. The rows use the judgements from the next `rebuild`:

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job rebuild
```

Then lower the limits for everyday use, before the month ends since the monthly one starts afresh on the 1st, such as `"maxPerRunUsd": 5, "maxPerMonthUsd": 10`, and recreate the containers. From then on the scheduler judges what is new every morning before the rows are made. With the curator run by [Claude Code](#claude-code-on-the-server), its picks are judged the next morning, unless you run `job categories` between the ingest and the rebuild.

**Switch it off** under _More_, _AI features_. Nothing more is sent. A batch that is on its way was paid for and is still taken in, and what is stored goes on counting. To stop a batch at once, cancel it in the Claude Console; what it had answered is paid for and kept.

**An update that changes a definition** does not pay by itself. The log then says how many titles were judged by earlier definitions, and `job categories --all` judges them again at the cost of a first run.

A wrong title is put right on the Tastes page, with _Wrong title?_. That needs neither the key nor the feature.

To carry judgements from another database of yours, write them there with `job categories --export`, then load the file as under [What is there](#what-is-there), with `job categories --import .private/labels/<file>.jsonl`.

A version before the one that brought it does not know `categories` in `config.json`, or `runtime` in it, and stops on them: take the line out before going back.

### Jev in the place of Claude

Jev is TypeSafe's classification model. It costs about US$0.32 for 1,000 titles at the standard price of December 2026 (`PRICE` in `src/sources/jev.ts`), is faster, and gives a probability for each category and no reason. The two sort some titles differently.

1. Create a key at [console.typesafe.ai](https://console.typesafe.ai) and put it in `deploy/.env` as `TYPESAFE_API_KEY`.
2. Recreate the two containers: `docker compose -f deploy/compose.yaml up -d --force-recreate app scheduler`.
3. Choose Jev for the categories under _More_, _AI features_.

It holds for new titles: what Claude has judged, and what people put right, stays as it is, and a change back does the same for Jev. The limits, `--status` and the first run are as above, except that Jev takes no batches: `--all` asks for eight minutes and ends, and the scheduler goes on every ten minutes, so some 16,000 titles take about an hour and US$5. With the usual limit of 5 for a run it may stop just short: start `--all` again. `--export` carries Claude's judgements alone.

Before going back to a version that does not know Jev, choose the Claude API or switch the categories off. That version finds no category for the titles that Jev sorted but those of IMDb's genres and your corrections.

## Enabling the curator

The curator is optional. Once a week an agent with web search reads a brief about your household and proposes titles. The brief holds watch history, so it leaves your machine for whichever provider runs the agent. The chain is `curator-brief`, the agent, one correction if picks were rejected, too few of them are new or the reply cannot be read, `curator-ingest`, then `rebuild` if the ingest succeeded. What each run was told, searched, answered and cost is kept in the database: signed in as the admin, open `/api/curator-traces`, or run `job curator-score` for its counts. An agent that fails, runs out of time or returns nothing changes nothing: last week's picks stay.

Switch it on under _More_, _AI features_, and choose who runs it. The brief needs a taste dossier for each viewer: write the first draft on the Dossier page, and correct it there.

Turning the curator on or off adds or removes the _This Week's Picks_ row, which changes the manifest at once. Stremio does not notice by itself: upgrade or reinstall the addon as under [When an update adds or removes a row](#when-an-update-adds-or-removes-a-row). Until then the row stays empty, or is not shown.

### With the Claude API (the default)

The scheduler runs it on Sunday at 06:30. It needs `TMDB_API_KEY` and `GEMINI_API_KEY`, to add the picks to the catalogue, and:

- A Claude API key with credit, from platform.claude.com, as `ANTHROPIC_API_KEY` in `deploy/.env`. Web search must be enabled for the organisation.
- An organisation that meets the model's 30-day data retention. An organisation on zero data retention cannot use it unless Anthropic has authorised it.

A run is billed to that key. One run, its correction included, is capped at 15 searches, 32,000 output tokens a request, 6 requests and 20 minutes (`curator_*` in `src/engine/params.ts`), so at most 192,000 output tokens, plus what a model fallback or a retried request adds. **Input tokens and money have no limit of their own.** The money ceiling is the one you set: give the key a workspace of its own with a spend limit in the Claude Console. Recreate the containers so that they have the keys, and run it once by hand if you do not want to wait for Sunday:

```sh
docker compose -f deploy/compose.yaml up -d --force-recreate app scheduler
docker compose -f deploy/compose.yaml run --rm scheduler job curator
```

The scheduler runs the curator at most once for each Sunday, whatever became of the run: a failed or interrupted run is not repeated at the next start, so that it is not paid for twice. The first run waits for its Sunday, unless you run it by hand: a first deploy, or turning the curator on for the first time, pays for nothing at once. After that, a Sunday missed because the scheduler was down is made up at the next start, but not one that passed before your latest choice under _AI features_. Without a key the `curator` job fails and the other jobs carry on. After a failure, run it by hand. The log gives the API's status and error type, never its message, which can quote the brief: the Claude Console shows the rest.

### With Claude Code

See [Claude Code on the server](#claude-code-on-the-server).

### Another agent

The contract is the two jobs: `curator-brief` prints the brief, and `curator-ingest` reads the agent's JSON. An agent that prints its picks alone gets no correction and leaves no trace; for both, print the line that `run.sh` prints (`curatorCallSchema` in `src/sources/curator-call.ts`). Put any agent between them that takes the brief on standard input, follows [`curator/prompt.md`](../curator/prompt.md) and prints only the JSON object on standard output. Choose Claude Code under _AI features_, start from the example scripts, and replace the command in `run.sh`. `curator-brief` prints the brief each time it is asked, but not once the curator was switched off or left to the Claude API in the app, nor for a week whose round `curator:ask` gave out and whose picks are in; with `--date YYYY-MM-DD` it always does. `curator:ask`, which `weekly.sh` calls, prints it once a week and only while the curator is on and left to the script. Give your agent web search and nothing else: web pages can carry instructions, and the brief is private. Run `rebuild` only when `curator-ingest` exits 0.

## Claude Code on the server

Any of the three [AI features](#ai-features) can be run by headless Claude Code on the server itself, on the plan it is signed in with. The containers cannot reach it: a timer on the server starts [`curator/host/due.sh`](../curator/host/due.sh) every few minutes, which asks the app what there is to do. The app answers with nothing while a feature is off, run by the Claude API or not due, and then no agent is started. The scripts are examples to adapt.

| Script | What it does |
|---|---|
| `due.sh` | Started by the timer. Asks for the work of the dossier refresh and the categories, gives it to `ask.ts`, brings the answers back, then starts `weekly.sh` |
| `ask.ts` | Runs Claude Code once for each request, with no tool |
| `weekly.sh` | One run of the curator, once the app says that the week's is due |
| `run.sh` | Runs Claude Code for the curator, with web search as its only tool |
| `job.sh` | What `due.sh` and `weekly.sh` share |

1. Create an unprivileged user for the agent, named `curator` or set as `AGENT_USER`: no sudo, not in the Docker group, no access to the database, no Stremio key, and no read access to `deploy/.env`.
2. As that user, install a current Claude Code and Node.js 24.2 or later (an older one prints nothing from the last step), and sign in with its own Claude account: `claude auth login`. Sign in with a plan: an account of the Claude Console is billed, and no limit here counts it. Give the user read access to `curator/` and `src/sources/agent-output.ts`, or to copies of them named by `ASK`, `RUN_SH`, `CURATOR_PROMPT` and `CURATOR_EXTRACT`.
3. From a user that may run Docker, and may run `run.sh` and `node` with `ask.ts` as the agent's user with `sudo`, start `curator/host/due.sh` from the server's own timer, every 5 or 10 minutes. It needs `flock`, and the running stack. Where Docker needs root, set `DOCKER='sudo docker'`. A run that finds the one before still at work ends at once.
4. Once the timer has run, choose _Claude Code_ under _More_, _AI features_. A script that has not asked for 8 days cannot be chosen.

The work is due at the times of the [table above](#schedule), or as `schedule` in `config.json` moves them, and is given out once: categories sorted after 06:15 reach the rows the next morning, so put them earlier if the first `rebuild` should have them. A dossier refresh asked for on its page is taken at the timer's next turn. If the agent fails, the app is told and _Is it working?_ says so; the titles wait for the next morning, and the dossiers for another day.

A timer you already have for `weekly.sh` keeps working with the script of this version, if it comes after the curator's time. **Replace a copy of an older `weekly.sh`.** It does not ask what is due. Once you have switched the curator off in the app, or left it to the Claude API, it is refused the brief and ends with an error before it starts an agent; beside `due.sh`, it may start an agent for a week that is under way, whose picks are then refused.

The scripts take the commands and paths they call as variables, named at the top of each. `sudo` resets the environment, so a variable set for `due.sh` does not reach the agent's side: pass it inside `AS_AGENT`, such as `AS_AGENT='sudo -n -H -u curator env CLAUDE_BIN=<path to claude>'`. Never pass a token or a key that way, because the process list shows it.

## Updating

```sh
./deploy/update.sh
```

It pulls the code, carries on with the `update.sh` it has just pulled, adds an `AUTH_SECRET` to `deploy/.env` if it has none, builds the image, adds a key pair for [phone notifications](#phone-notifications) if it has none, migrates the database, runs `rebuild`, restarts and checks `/health`. It fails if `/health` is not `ok` within 60 seconds. If the pull, the build or a migration fails, it stops there: the database is unchanged and the previous version keeps running. If `rebuild` fails, as it does on a fresh install with nothing to rank, the update warns and goes on. If Docker needs root, keep `git` running as yourself:

```sh
DOCKER='sudo docker' ./deploy/update.sh
```

### Photos of people

_Tastes_ shows the face of an actor. New titles bring the photos with them; the daily `backfill` job fetches those of people stored earlier, 5,000 a run, so a large catalogue has them after a few days. `job backfill --all` fetches them at once, in a few minutes. Until then a card shows posters.

### When an update adds or removes a row

An update that brings in universes and studios leaves the titles already stored without their film series and production companies. The daily `backfill` job fetches them, 5,000 titles a run at about 30 a second, the library and the most voted first: about 30,000 titles take 6 days. To do them all at once, in about 15 minutes, and have the rows use them (start it away from the times of the other jobs, which ask TMDB too):

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job backfill --all
docker compose -f deploy/compose.yaml run --rm scheduler job rebuild
```

Stremio keeps the manifest the addon was installed with, so it goes on asking for the old rows, and a row that no longer exists is empty. The same goes for version 0.3.0 of the addon, which asks Stremio to say when something starts, pauses and stops: until it is upgraded the rows work as before, and what was watched is found by the daily run alone. `update.sh` has already filled the new rows, with one exception. An older `update.sh` ran to the end as it was before the pull, so the update that brings you past it can skip a newer step and leave new rows empty. After that one update, run `./deploy/update.sh` a second time.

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

### A system admin

With one household, leave this out: your admin's account runs the server, and nothing is missing. A system admin is a second account, in no household. It has the households and their limits, the shared jobs, the backups, the state of the keys, the language and the categories, and sees how well each way of recommending did in each household. It sees no title, answer or name of any household, yours included. Once your household has its admin, this prints a link, once:

```sh
docker compose -f deploy/compose.yaml run --rm app job system-admin
```

Put the server's address in the place of `<this server>`, open the link on a phone within 7 days, and choose a user name of its own and a password. The dashboard is at `https://<host>/system`, and no page links to it: keep a bookmark of `/system/sign-in`. It stands beside your household's sign-in on the same phone. From then on your own admin's pages say _Set for the whole server_ where those things were. Run again, the command replaces the link, or asks for a new password once the account exists.

To take the account away, which gives your admin everything back as it stands then, and deletes the results:

```sh
docker compose -f deploy/compose.yaml run --rm app job system-admin --remove
```

It is refused while there is more than one household, or an invitation to one is open. On a PostgreSQL whose user may not create a role, `job migrate` says what to run first. To hand in a backtest, run `pnpm backtest --household <id> --share` where the code and the database are.

### Several households

With one household, leave this out. An instance can serve a few, of people you know: each with its own people, Stremio account, answers and rows, and none sees anything of another. There is room for about six. You pay for what their AI features cost, up to a limit for each, and whoever runs the server can read what every household keeps there. Each is told so before it connects anything.

1. Make yourself [a system admin](#a-system-admin), once.
2. On its dashboard, under _Households_, choose _Invite a household_. Give it a name, its country and its limit in dollars a month, and send the link. It works once, for 7 days, and can be taken back until it is used.
3. Whoever opens the link chooses a user name and a password and is that household's admin. The pages lead them on: what is kept and who can read it, who watches, connecting their Stremio, and the address of their addon, shown once. Their jobs start when Stremio is connected.

The household has the country you gave it, as its region and its one release region, and its admin can change both under _Settings_. Films come into its rows when they are out at home there. It has your language, because titles are stored in one.

A version before the one that brought this does not start while the region or the release regions of a household differ from yours, and its log says which regions. Before going back, make them the same under each household's _Settings_.

**Leaving.** Its admin can download a copy of its data and delete the household, under _More_, _Settings_. You can remove it on the dashboard, with its name and your password: tell its people first. Either way everything of theirs is deleted at once, and titles stay in the catalogue. The [weekly dumps](#backups) hold the household until the last of the 8 is replaced. Delete copies of them that you keep elsewhere yourself.

**By hand.** A command makes a household too, once yours has its admin. It asks for a password for that admin, and shows the address of their addon once, which holds its token: send it to nobody else. They see the page on what is kept when they first sign in. With `--region FR` it is in another country than yours.

```sh
docker compose -f deploy/compose.yaml run --rm app job household add \
  --name 'The others' --viewer alex=Alex --viewer sam=Sam --timezone Europe/London --admin others
# What each cost this month, and its limit
docker compose -f deploy/compose.yaml run --rm app job household list
# What the weekly picks and the dossiers of household 2 may cost in a month, in dollars. $25 to begin with, 0 for none
docker compose -f deploy/compose.yaml run --rm app job household limit 2 10
# A new address for its addon. The old one stops working at once
docker compose -f deploy/compose.yaml run --rm app job household token 2
# A job by hand for household 2, and not for yours
docker compose -f deploy/compose.yaml run --rm scheduler job rebuild --household 2
```

### Refresh the Stremio auth key

Do this when `sync` fails: `/health` lists it as `failed`, and its log says `Session does not exist` or another error from Stremio. The addon keeps serving the last recommendations meanwhile. In the app, [connect Stremio](#connecting-stremio) again: that is all. For a key set on the server:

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

   As it starts, `app` gives the roles `stralgo_app` and `stralgo_system` their rights to the restored tables, which a dump does not hold. Everything the app reads and writes goes through the first, and a system admin's pages through the second. On another PostgreSQL whose user may not create a role, it says what to run, and stops where it is the first that is missing.

4. A dump holds no title vectors, because they can be recreated from the catalogue. Run the `embed` job once, then `rebuild`. `Unknown job: embed` means your version stores no vectors: carry on with `rebuild`.

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job embed </dev/null
docker compose -f deploy/compose.yaml run --rm scheduler job rebuild
```

5. With [several households](#several-households), a dump brings back what was there when it was made. A household that left since is there again, with its key to Stremio, and its jobs run: remove it again on the system admin's dashboard, at once. So is an invitation that was used or taken back since, if its 7 days are not over: take it back there. A household that joined after the dump was made is gone, and has to be invited again.

6. Once the rows look right, delete the old database. This cannot be undone:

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

The admin can do both in the app too: _More_, then _Is it working?_, shows the newest dump, makes one now and downloads it after asking for the password again.

To copy a dump off the machine without the app, take it out of the container:

```sh
(umask 077; docker compose -f deploy/compose.yaml run --rm --no-deps -T --user root scheduler cat /backups/stralgo-<date>.sql.gz > stralgo-<date>.sql.gz)
```

The dumps sit on the same disk as the database, so keep a copy elsewhere. To write them to another directory, mount it on all three services that use it (`app` only reads it), in `deploy/local/compose.override.yaml`, with an absolute path:

```yaml
services:
  backup-init:
    volumes: ['/path/to/backups:/backups']
  app:
    volumes: ['/path/to/backups:/backups:ro']
  scheduler:
    volumes: ['/path/to/backups:/backups']
```

At each start `backup-init` gives that directory to the container's user, so it needs no setting up by hand. Use a directory that holds nothing else.

## Monitoring

Point an HTTP monitor at `https://stralgo.example.com/health` with a timeout above 10 seconds. `200` means the app and the database answer. It does not report failed jobs in its status: each job's last outcome is in the `jobs` list of the body.

## When the instance is down

Its rows are missing from Stremio, and everything else in Stremio works. All state is in the database, in the `postgres-data` volume. `docker compose -f deploy/compose.yaml down` keeps it; adding `-v` deletes it. The [weekly dumps](#backups) are what survives that.
