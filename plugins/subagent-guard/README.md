# subagent-guard

Keeps sub-agents from multiplying the bill. Each sub-agent rebuilds and re-reads its own context at its model's price, so four Opus sub-agents in parallel cost about four Opus sessions. On a usage-based plan with a monthly limit, that is where a day's budget goes.

The mod watches every spawn of the Agent tool and does two things:

- **A parallel limit.** Past 3 sub-agents running at once (`maxParallel`), a spawn is refused. Claude reads the reason ("3 sub-agents are already running and the limit is 3") and waits, or does the part in the main session. Spawns made in one go are counted one after another, so a batch of six gets three through.
- **A question before Opus or Fable.** A sub-agent that would run on Opus, Fable or Mythos opens the question dialog: Run on Sonnet, Run on Opus, Opus for this session, or Cancel. Cancel refuses the spawn with a reason Claude reads. With no screen to ask on (headless, `-p`), it runs on Sonnet.

The model is the one the sub-agent would really run on: the call's `model`, else the `model:` of its definition in `.claude/agents/` or `~/.claude/agents/`, else `CLAUDE_CODE_SUBAGENT_MODEL`, else the parent session's. A built-in agent on an Opus session therefore asks.

Workflow agents and resumed runs pass untouched: the person started those on purpose. Forks keep the parent's model and skip the model question; they still count towards the limit.

## Options

| Option | Default | |
|---|---|---|
| `maxParallel` | `3` | Sub-agents running at once; `0` turns the limit off. |
| `onOpus` | `ask` | `ask`: the question first; `sonnet`: moves to Sonnet without asking; `allow`: runs as asked. |

## Install

```
/plugin install subagent-guard --marketplace arhunsaday/agent-kit
```

## Limits

- Agents that plugins define (`plugin:agent`) are not read for a `model:`; they count by the call's model, `CLAUDE_CODE_SUBAGENT_MODEL` or the parent's.
- If a hook of the mod fails (an engine error), Claude Code skips it and the spawn goes ahead: the guard fails open.
- It counts the agents of this session only, not other sessions on the machine. [spend-meter](../spend-meter) covers spend across sessions.
