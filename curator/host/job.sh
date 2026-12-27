# Sourced by due.sh and weekly.sh: how they run a job of the app, and how they become the agent's user.
COMPOSE_DIR=${COMPOSE_DIR:-$here/../../deploy}
DOCKER=${DOCKER:-docker}
FLOCK_BIN=${FLOCK_BIN:-flock}
# How to become the agent's user. Set it empty to run the agent as the current one. `sudo` resets the environment, so
# the agent's variables go inside it: 'sudo -n -H -u curator env CLAUDE_BIN=...'. Never a token or a key: the process
# list shows them
AGENT_USER=${AGENT_USER:-curator}
AS_AGENT=${AS_AGENT-sudo -n -H -u $AGENT_USER}

job() {
  local files=(-f "$COMPOSE_DIR/compose.yaml")
  if [ -f "$COMPOSE_DIR/local/compose.override.yaml" ]; then
    files+=(-f "$COMPOSE_DIR/local/compose.override.yaml")
  fi
  # $DOCKER may hold a command and its arguments, such as `sudo docker`
  $DOCKER compose "${files[@]}" exec -T scheduler /app/docker-entrypoint.sh job "$1" 9>&-
}
