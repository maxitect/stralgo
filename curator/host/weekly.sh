#!/usr/bin/env bash
# Example: one curator run by Claude Code (deploy/README.md, "Claude Code on the server"), started by due.sh or by a
# timer of its own. Brief, agent, one correction if the picks need it, ingest, rebuild. All of it stays in memory and
# pipes. The app gives the brief once a week, and only while the curator is on and left to this script.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/job.sh"
LOCK_FILE=${LOCK_FILE:-${XDG_RUNTIME_DIR:-$HOME}/stralgo-curator.lock}
RUN_SH=${RUN_SH:-$here/run.sh}

exec 9>>"$LOCK_FILE"
"$FLOCK_BIN" -n 9 || { echo 'weekly.sh: another curator run holds the lock' >&2; exit 1; }

brief=$(job curator:ask </dev/null)
# Off, left to the Claude API, or the week's run is done
[ -n "$brief" ] || exit 0
if ! calls=$(printf '%s\n' "$brief" | $AS_AGENT "$RUN_SH" 9>&-); then
  # Nothing is taken in, and what the agent did stays readable
  [ -z "$calls" ] || printf '%s\n' "$calls" | job curator-trace || true
  echo 'weekly.sh: the agent failed' >&2
  exit 1
fi

# What is left of the run on the first line, and what to tell the agent after it. Nothing when the reply stands
correction=$(printf '%s\n' "$calls" | job curator-check) || correction=''
if [ -n "$correction" ]; then
  read -r searches seconds usd <<<"${correction%%$'\n'*}"
  # The first round stands without it
  second=$(printf '%s\n%s\n' "$brief" "${correction#*$'\n'}" |
    $AS_AGENT "$RUN_SH" "$searches" "$seconds" "$usd" 9>&-) || echo 'weekly.sh: the correction failed' >&2
  calls+=$'\n'$second
fi

printf '%s\n' "$calls" | job curator-ingest
job rebuild </dev/null
