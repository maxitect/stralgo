#!/usr/bin/env bash
# Example: the curator agent as headless Claude Code (deploy/README.md, "Enabling the curator").
# The brief comes in on standard input, and the call goes out on standard output as one line of JSON: the reply, the
# searches and what was used. Nothing is written to disk, and web search is the agent's only tool.
# For the correction round, the searches, the seconds and the dollars that are left are its three arguments.
# It exits with the agent's status. The line of a failed call says so.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
CLAUDE_BIN=${CLAUDE_BIN:-claude}
NODE_BIN=${NODE_BIN:-node}
TIMEOUT_BIN=${TIMEOUT_BIN:-timeout}
CURATOR_PROMPT=${CURATOR_PROMPT:-$here/../prompt.md}
CURATOR_EXTRACT=${CURATOR_EXTRACT:-$here/../../src/sources/agent-output.ts}
CURATOR_MODEL=${CURATOR_MODEL:-claude-opus-5-6}
CURATOR_EFFORT=${CURATOR_EFFORT:-medium}
CURATOR_MAX_SEARCHES=${CURATOR_MAX_SEARCHES:-15}
# Kept back from the first round, so that a rejected pick can be replaced
CURATOR_CORRECTION_SEARCHES=${CURATOR_CORRECTION_SEARCHES:-3}
CURATOR_MAX_BUDGET_USD=${CURATOR_MAX_BUDGET_USD:-5}
CURATOR_TIMEOUT_SECONDS=${CURATOR_TIMEOUT_SECONDS:-1200}

left_searches=${1:-$CURATOR_MAX_SEARCHES}
left_seconds=${2:-$CURATOR_TIMEOUT_SECONDS}
left_usd=${3:-$CURATOR_MAX_BUDGET_USD}
searches=$left_searches
if [ "$#" -eq 0 ] && [ "$left_searches" -gt "$CURATOR_CORRECTION_SEARCHES" ]; then
  searches=$((left_searches - CURATOR_CORRECTION_SEARCHES))
fi
tool=WebSearch
if [ "$searches" -eq 0 ]; then tool=''; fi

prompt=$(cat "$CURATOR_PROMPT")
sent=$(cat)
started=$(date +%s)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"

# The plan sign-in, not a key
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN
export CLAUDE_CODE_MAX_WEB_SEARCHES_PER_SESSION=$searches

# The agent's error output is dropped: it can quote the brief
status=0
stream=$(printf '%s\n\nSearch limit: %s web searches.\n' "$sent" "$searches" |
  "$TIMEOUT_BIN" --kill-after=30 "$left_seconds" "$CLAUDE_BIN" \
    --print --safe-mode --restricted --strict-mcp-config --setting-sources '' \
    --tools "$tool" --allowedTools "$tool" --permission-mode dontAsk --permission-prompts none \
    --disable-slash-commands --no-session-persistence --no-chrome \
    --system-prompt "$prompt" --model "$CURATOR_MODEL" --effort "$CURATOR_EFFORT" \
    --max-budget-usd "$left_usd" --output-format stream-json --verbose 2>/dev/null) || status=$?

printf '%s\n' "$stream" | "$NODE_BIN" "$CURATOR_EXTRACT" "$CURATOR_PROMPT" "$status" "$started" \
  "$left_searches" "$left_seconds" "$left_usd" 3< <(printf '%s' "$sent")
if [ "$status" -ne 0 ]; then
  echo "run.sh: the agent failed with status $status" >&2
  exit "$status"
fi
