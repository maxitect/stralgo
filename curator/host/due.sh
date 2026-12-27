#!/usr/bin/env bash
# Example: what the server's own timer starts every few minutes, for the AI features that Claude Code runs
# (deploy/README.md, "Claude Code on the server"). It asks the app what there is to do for each. The app answers with
# nothing while a feature is off, set to another provider or not due, and then no agent is started. All of it stays in
# memory and pipes.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/job.sh"
LOCK_FILE=${DUE_LOCK_FILE:-${XDG_RUNTIME_DIR:-$HOME}/stralgo-due.lock}
NODE_BIN=${NODE_BIN:-node}
ASK=${ASK:-$here/ask.ts}
WEEKLY_SH=${WEEKLY_SH:-$here/weekly.sh}

exec 9>>"$LOCK_FILE"
# The run before is still at work, which is no failure
"$FLOCK_BIN" -n 9 || exit 0

failed=0
for feature in dossier-refresh categories; do
  if ! asks=$(job "$feature:ask" </dev/null); then
    echo "due.sh: $feature could not be asked about" >&2
    failed=1
    continue
  fi
  [ -n "$asks" ] || continue
  answers=$(printf '%s\n' "$asks" | $AS_AGENT "$NODE_BIN" "$ASK" 9>&-) || echo "due.sh: the agent failed at $feature" >&2
  # Also without an answer, so that the app knows. The requests go first: they are what the app gave out
  printf '%s\n%s\n' "$asks" "$answers" | job "$feature:take" || failed=1
done
"$WEEKLY_SH" 9>&- || failed=1
exit "$failed"
