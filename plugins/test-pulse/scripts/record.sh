#!/usr/bin/env bash
# Records the last test run of a project: result, duration, previous duration.
# Usage (hooks): record.sh start|pass|fail, hook JSON on stdin.
set -uo pipefail

TESTS='(^|[;&| ])(npm|pnpm|yarn|bun)( run)? test|(^|[;&| ])(pytest|vitest|jest|rspec|phpunit)( |$)|go test|cargo (test|nextest)|python3? -m (pytest|unittest)|(make|mvn|gradle|\./gradlew) test|claude plugin test'

dir="${XDG_STATE_HOME:-$HOME/.local/state}/test-pulse"
input=$(cat)
cwd=$(jq -r '.cwd' <<<"$input")
cmd=$(jq -r '.tool_input.command // ""' <<<"$input")
id=$(jq -r '.tool_use_id' <<<"$input")
[[ "$cmd" =~ $TESTS ]] || exit 0

key=$(printf '%s' "$cwd" | shasum | cut -c1-12)
mkdir -p "$dir"
now=$(date +%s)

if [ "$1" = start ]; then
  echo "$now" > "$dir/$id.start"
  exit 0
fi

started=$(cat "$dir/$id.start" 2>/dev/null || echo "$now"); rm -f "$dir/$id.start"
prev=$(jq -r '.seconds // empty' "$dir/$key.json" 2>/dev/null)
jq -n --arg result "$1" --argjson seconds "$((now - started))" --argjson prev "${prev:-null}" --argjson at "$now" \
  '{result: $result, seconds: $seconds, prev: $prev, at: $at}' > "$dir/$key.json"
