# handoff

`/handoff` writes `HANDOFF.md` from the git state and the session: where things stand, the decisions and why, the next steps, the traps. Start the next session (or hand it to a teammate) with "read HANDOFF.md".

## Install

```
/plugin marketplace add arhunsaday/agent-kit
/plugin install handoff@arhun-plugins
```

## Use

| Command | Does |
|---|---|
| `/handoff [file]` | Writes the brief to `HANDOFF.md` (or `file`) at the repo root; never commits it |
