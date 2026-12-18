# standup

`/standup` drafts yesterday / today / blockers from your commits (all branches, by your git user) and the first prompt of each Claude session in this project since the last working day (Monday looks back to Friday).

## Install

```
/plugin marketplace add arhunsaday/agent-kit
/plugin install standup@arhun-plugins
```

## Use

| Command | Does |
|---|---|
| `/standup [days]` | Last working day by default; `/standup 3` looks back three days |

Needs `python3` and `git`. Transcripts are read from `~/.claude/projects/` and never leave your machine except in the prompt Claude receives.
