#!/usr/bin/env bash
# Status line segment: ✓ tests 12s (-3s) · 4m ago. Reads the status line JSON on stdin; prints nothing without a run.
set -uo pipefail

dir="${XDG_STATE_HOME:-$HOME/.local/state}/test-pulse"
cwd=$(jq -r '.workspace.current_dir // .cwd // "."' 2>/dev/null)
file="$dir/$(printf '%s' "$cwd" | shasum | cut -c1-12).json"
[ -f "$file" ] || exit 0

read -r result seconds prev at < <(jq -r '[.result, .seconds, (.prev // "-"), .at] | @tsv' "$file")
ago=$(( $(date +%s) - at ))
if   (( ago < 90 ));   then when="${ago}s ago"
elif (( ago < 5400 )); then when="$((ago / 60))m ago"
else                        when="$((ago / 3600))h ago"
fi
delta=""
[ "$prev" != "-" ] && (( seconds != prev )) && delta=$(printf ' (%+ds)' "$((seconds - prev))")

if [ "$result" = pass ]; then printf '\033[32m✓\033[0m'; else printf '\033[31m✗\033[0m'; fi
printf ' tests %ss%s · %s\n' "$seconds" "$delta" "$when"
