#!/usr/bin/env bash
# Example: one curator run from the host's own timer, with curator.runtime "host" (deploy/README.md, "Enabling the
# curator"). Brief, agent, ingest, rebuild. The brief and the picks stay in memory and pipes.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
COMPOSE_DIR=${COMPOSE_DIR:-$here/../../deploy}
DOCKER=${DOCKER:-docker}
FLOCK_BIN=${FLOCK_BIN:-flock}
LOCK_FILE=${LOCK_FILE:-${TMPDIR:-/tmp}/stralgo-curator.lock}
RUN_SH=${RUN_SH:-$here/run.sh}
# How to become the agent's user. Set it empty to run the agent as the current one
AGENT_USER=${AGENT_USER:-curator}
AS_AGENT=${AS_AGENT-sudo -n -H -u $AGENT_USER}

exec 9>"$LOCK_FILE"
"$FLOCK_BIN" -n 9 || { echo 'weekly.sh: another curator run holds the lock' >&2; exit 1; }

job() {
  local files=(-f "$COMPOSE_DIR/compose.yaml")
  if [ -f "$COMPOSE_DIR/local/compose.override.yaml" ]; then
    files+=(-f "$COMPOSE_DIR/local/compose.override.yaml")
  fi
  # $DOCKER may hold a command and its arguments, such as `sudo docker`
  $DOCKER compose "${files[@]}" exec -T scheduler /app/docker-entrypoint.sh job "$1"
}

brief=$(job curator-brief </dev/null)
picks=$(printf '%s\n' "$brief" | $AS_AGENT "$RUN_SH")
printf '%s\n' "$picks" | job curator-ingest
job rebuild </dev/null
