# Running stralgo

One Docker Compose project: `app` (the addon), `scheduler` (the daily jobs) and `db` (PostgreSQL with pgvector). One instance serves one household.

## Requirements

- A machine that stays on, with `git`, `curl`, `openssl`, Docker Engine 25 or later and the Compose plugin 2.24 or later. About 5 GB of free disk and 2 GB of free memory.
- A hostname with HTTPS in front of the machine, because Stremio clients require it.
- A TMDB API key: create a free account at themoviedb.org, then Settings > API. Take the API key, not the read access token.
- The auth key of your Stremio account. Sign in at web.stremio.com, open the browser console and run `JSON.parse(localStorage.getItem('profile')).auth.key`. It gives full access to the account: keep it as you would a password.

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

Edit it: one entry in `viewers` for each person who watches, your two-letter `region`, and your IANA `timezone`. Everything except `viewers` and `region` is optional, and an unknown field stops the start with a message naming it. `docs/SPEC.md` section 10.8 lists every field and its default.

The containers read the file as an unprivileged user, so it must stay readable by everyone (mode 644). It holds no secret.

## .env

```sh
sed -e "s/^ADDON_TOKEN=.*/ADDON_TOKEN=$(openssl rand -hex 32)/" \
    -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" \
    .env.example > deploy/.env
chmod 600 deploy/.env
grep ADDON_TOKEN= deploy/.env
```

This writes the file with a random token and a random database password, and shows the token.

**Never put an instance online with the token of `.env.example`.** The token is the only thing that protects your instance, and that one, all zeros, is public. If the last command shows zeros, run the block again.

Run the block once, before the first start: the database keeps the password it was created with. Then edit `deploy/.env`:

| Name | Value |
|---|---|
| `STREMIO_AUTH_KEY` | Uncomment, and paste the auth key |
| `TMDB_API_KEY` | Uncomment, and paste the TMDB key |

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
docker compose -f deploy/compose.yaml run --rm scheduler job rebuild
docker compose -f deploy/compose.yaml run --rm scheduler job expand tmdb_discover tmdb_trending people
```

## HTTPS

`app` listens on `127.0.0.1:8080` only. Put a reverse proxy or a tunnel in front of it. Do not put a login page in front of the addon: Stremio sends no credentials, so the token in the path is the protection.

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

`<host>` is your hostname and `<token>` is the `ADDON_TOKEN` in `deploy/.env`. The token is the only protection, so do not share the address: anyone who has it can read your recommendations and open the admin pages.

In Stremio, signed in to the account whose auth key is in `deploy/.env`:

1. Open **Addons** and choose **Add addon**.
2. Paste the address into the **Paste addon URL** field and choose **Add**.
3. If the account has several Stremio profiles, each keeps its own addons. From the main profile, tick **Apply this change to all profiles**, or repeat these steps in each profile that should show the rows.
4. Choose **Install**.

Addons are saved to the account, so installing, removing or reordering one affects every device signed in to it. Restart or refresh Stremio on a device to see the change.

The home board follows the order of the account's addons, so expect a newly installed row below the others. Some clients also keep their own saved row order and put a new row last, whatever the addon order. Signing out and back in on that client fixes it.

### After changing the token

Put a new value from `openssl rand -hex 32` in `ADDON_TOKEN` in `deploy/.env`, then run `docker compose -f deploy/compose.yaml up -d` (with the override file too, if you have one). The old address stops working at once. In Stremio, uninstall the old addon, then install the new address, in every profile that had it. The row goes below the others again.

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
| Daily 05:30 | `sync`, then `enrich`, then `expand tmdb_related` |
| Daily 06:15 | `rebuild` |
| Sunday 06:00 | `expand tmdb_discover tmdb_trending people` |

A failed job stops the jobs after it and is logged; the scheduler carries on. When the scheduler starts, it runs whatever was missed while it was stopped. A failed job is not repeated until its next time.

To move a time, set it in `config.json` under the name of the job that starts the chain, as `HH:MM`, then restart the scheduler. `expand` moves the Sunday run, which stays on Sunday:

```json
"schedule": { "sync": "03:00", "rebuild": "04:00", "expand": "04:30" }
```

```sh
docker compose -f deploy/compose.yaml restart scheduler
```

No cron job or timer is needed on the machine.

## Updating

```sh
./deploy/update.sh
```

It pulls the code, builds the image, migrates the database, restarts and checks `/health`. It fails if `/health` is not `ok` within 60 seconds. If the pull, the build or a migration fails, it stops there: the database is unchanged and the previous version keeps running. If Docker needs root, keep `git` running as yourself:

```sh
DOCKER='sudo docker' ./deploy/update.sh
```

### When an update adds or removes a row

Stremio keeps the manifest the addon was installed with, so it goes on asking for the old rows, and a row that no longer exists is empty. First fill the new rows, without waiting for the daily run:

```sh
docker compose -f deploy/compose.yaml run --rm scheduler job rebuild
```

Then, in every profile that has the addon, uninstall it and install the address again (see "Installing the addon"). In the web client, **Upgrade** in the addon's details does the same and keeps the addon's place in the list. The web client can reuse a manifest it read in the last 75 minutes, so if **Upgrade** is missing or the old rows come back, wait and try again.

## Monitoring

Point an HTTP monitor at `https://stralgo.example.com/health` with a timeout above 10 seconds. `200` means the app and the database answer. It does not report failed jobs in its status: each job's last outcome is in the `jobs` list of the body.

## When the instance is down

Its rows are missing from Stremio, and everything else in Stremio works. All state is in the database, in the `postgres-data` volume. `docker compose -f deploy/compose.yaml down` keeps it; adding `-v` deletes it.
