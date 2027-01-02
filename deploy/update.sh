#!/bin/sh
# Updates the instance: pull the code and the image, migrate, rebuild, restart, check /health.
# The image is that of the release. STRALGO_BUILD=true builds this clone instead, as does an image that cannot be had
# Where Docker needs root, keep git as yourself: DOCKER='sudo docker' ./deploy/update.sh
set -eu

CDPATH='' cd "$(dirname "$0")/.."

compose() {
  if [ -f deploy/local/compose.override.yaml ]; then
    ${DOCKER:-docker} compose -f deploy/compose.yaml -f deploy/local/compose.override.yaml "$@"
  else
    ${DOCKER:-docker} compose -f deploy/compose.yaml "$@"
  fi
}

# Run inside `app`, so that it works with no published port. The timeout is above the 10 seconds
# after which /health answers 500 for a silent database
check='fetch("http://127.0.0.1:8080/health", { signal: AbortSignal.timeout(15000) })
  .then(async (r) => process.exit(r.status === 200 && (await r.json()).status === "ok" ? 0 : 1))
  .catch(() => process.exit(1))'

# The pull can replace this script while the shell still runs the old copy, so carry on with the one now on disk, once.
# `exec` keeps the process id, so a value left over in the environment never passes for this run's
if [ "${STRALGO_PULLED-}" != "$$" ]; then
  git pull --ff-only
  STRALGO_PULLED=$$
  export STRALGO_PULLED
  exec sh deploy/update.sh "$@"
fi

# The pages need a secret of their own from the version with accounts on. An instance from before gets one here,
# while the old version still serves
if [ -f deploy/.env ] && ! grep -q '^AUTH_SECRET=.' deploy/.env; then
  secret=$(openssl rand -hex 32)
  printf '\nAUTH_SECRET=%s\n' "$secret" >>deploy/.env
  echo 'update: added a new AUTH_SECRET to deploy/.env'
fi

# A value of deploy/.env, which compose reads too
setting() {
  sed -n "s/^$1=//p" deploy/.env 2>/dev/null | tail -n 1 | tr -d "\"'"
}

build() {
  compose build app
}

# The number of migrations that an image holds, and that the database has run: an older image would not know its tables
in_image() {
  ${DOCKER:-docker} run --rm --network none --entrypoint node "$1" \
    -p 'require("/app/dist/db/migrations/meta/_journal.json").entries.length'
}

in_database() {
  query() { compose exec -T db psql -U stralgo -d stralgo -v ON_ERROR_STOP=1 -Atc "$1"; }
  if [ "$(query "select to_regclass('drizzle.__drizzle_migrations') is not null")" = t ]; then
    query 'select count(*) from drizzle.__drizzle_migrations'
  else
    echo 0
  fi
}

# Nothing that runs is touched here, and the name that compose starts moves only to an image that will do
get_image() {
  if [ "${STRALGO_BUILD:-$(setting STRALGO_BUILD)}" = true ]; then
    build
    return
  fi
  pinned=$(setting STRALGO_IMAGE)
  version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)
  wanted=${pinned:-ghcr.io/maxitect/stralgo:$version}
  if ! ${DOCKER:-docker} pull "$wanted"; then
    if [ -n "$pinned" ]; then
      echo "update: cannot pull $pinned, which STRALGO_IMAGE in deploy/.env names. The instance is as it was" >&2
      exit 1
    fi
    echo "update: $wanted cannot be pulled. Building it here from this clone instead" >&2
    build
    return
  fi
  compose up -d --wait db
  has=$(in_image "$wanted")
  ran=$(in_database)
  if [ "$has" -lt "$ran" ]; then
    if [ -n "$pinned" ]; then
      echo "update: $pinned is older than the database ($has migrations, $ran run), which cannot go back. The instance is as it was" >&2
      exit 1
    fi
    echo "update: $wanted is older than the database ($has migrations, $ran run). Building it here from this clone instead" >&2
    build
    return
  fi
  [ -n "$pinned" ] || ${DOCKER:-docker} tag "$wanted" ghcr.io/maxitect/stralgo:latest
}

get_image
# The learner's images are built at home, where its profile is on (SPEC §10.9)
for service in $(compose config --services); do
  case $service in
    learner-weights | learner-gpu-weights) compose build "$service" ;;
  esac
done

# Notifications need a key pair. An instance that has neither half gets one here, made by the new image.
# The private key is written and never shown
if [ -f deploy/.env ] && ! grep -q '^VAPID_P[A-Z]*_KEY=.' deploy/.env; then
  keys=$(compose run --rm --no-deps -T --entrypoint node app --input-type=module -e \
    'import { generateVAPIDKeys } from "web-push";
     const { publicKey, privateKey } = generateVAPIDKeys();
     console.log(`VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}`);')
  printf '\n%s\n' "$keys" >>deploy/.env
  echo 'update: added a new VAPID key pair to deploy/.env'
fi

compose run --rm app job migrate
# Rows that are new in this version stay empty until a run holds them. A fresh install has nothing to rank yet
compose run --rm app job rebuild || echo 'update: rebuild failed, the rows are as the last run left them' >&2
# `app` alone first: a plain `up` waits for it to be healthy, which would outlast the 60 seconds below
compose up -d app

deadline=$(($(date +%s) + 60))
until compose exec -T app node -e "$check"; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo 'update: /health is not ok after 60 seconds' >&2
    compose logs --tail 20 app >&2
    exit 1
  fi
  sleep 2
done
compose up -d
echo 'update: /health is ok'
# The form for the first account is there only while none exists
if compose exec -T app node -e 'fetch("http://127.0.0.1:8080/setup").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))'; then
  echo 'update: no account yet. The code for the first one: compose logs app, the line with "one-time code"'
fi
echo "update: version $(compose exec -T app node -p 'require("./package.json").version') runs now"
