#!/bin/sh
# Updates the instance: pull, build, migrate, restart, check /health.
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

compose build

# Notifications need a key pair. An instance that has neither half gets one here, made by the image just built.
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
