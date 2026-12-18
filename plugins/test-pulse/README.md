# test-pulse

The last test run in your status line: result, duration and the change since the previous run.

```
✓ tests 12s (-3s) · 4m ago
```

Hooks on Bash record any test command (`npm/pnpm/yarn/bun test`, `pytest`, `vitest`, `jest`, `go test`, `cargo test`, `make test`, ...) in `~/.local/state/test-pulse/`, one file per project. A failing command (non-zero exit) is recorded as failed.

## Install

```
/plugin marketplace add arhunsaday/agent-kit
/plugin install test-pulse@arhun-plugins
```

## Status line

Plugins cannot set the status line, so call the segment from yours. It reads the status line JSON on stdin and prints nothing until a test has run:

```bash
# in your statusLine command script, where `input` holds the JSON it received
segment=$(printf '%s' "$input" | ~/.claude/plugins/marketplaces/arhun-plugins/plugins/test-pulse/scripts/statusline.sh)
[ -n "$segment" ] && printf ' | %s' "$segment"
```

Needs `jq`.
