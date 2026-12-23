#!/usr/bin/env bash
# Example: the curator agent as headless Claude Code (deploy/README.md, "Enabling the curator").
# The brief comes in on standard input and the JSON object goes out on standard output. Nothing is written to disk,
# and web search is the agent's only tool.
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
CURATOR_MAX_BUDGET_USD=${CURATOR_MAX_BUDGET_USD:-5}
CURATOR_TIMEOUT_SECONDS=${CURATOR_TIMEOUT_SECONDS:-1200}

prompt=$(cat "$CURATOR_PROMPT")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"

# The plan sign-in, not a key
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN
export CLAUDE_CODE_MAX_WEB_SEARCHES_PER_SESSION=$CURATOR_MAX_SEARCHES

# The agent's error output is dropped: it can quote the brief
status=0
reply=$({ cat; printf '\nSearch limit: %s web searches.\n' "$CURATOR_MAX_SEARCHES"; } |
  "$TIMEOUT_BIN" --kill-after=30 "$CURATOR_TIMEOUT_SECONDS" "$CLAUDE_BIN" \
    --print --safe-mode --restricted --strict-mcp-config --setting-sources '' \
    --tools WebSearch --allowedTools WebSearch --permission-mode dontAsk --permission-prompts none \
    --disable-slash-commands --no-session-persistence --no-chrome \
    --system-prompt "$prompt" --model "$CURATOR_MODEL" --effort "$CURATOR_EFFORT" \
    --max-budget-usd "$CURATOR_MAX_BUDGET_USD" --output-format text 2>/dev/null) || status=$?
if [ "$status" -ne 0 ]; then
  echo "run.sh: the agent failed with status $status" >&2
  exit "$status"
fi

printf '%s' "$reply" | "$NODE_BIN" "$CURATOR_EXTRACT"
