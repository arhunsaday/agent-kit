---
description: Yesterday / today / blockers from git log and Claude transcripts
argument-hint: "[days back, default: last working day]"
allowed-tools: Bash(python3 "${CLAUDE_PLUGIN_ROOT}/scripts/standup.py":*)
---

Activity since the last working day (commits by me, and the first prompts of my Claude sessions in this project):

!`python3 "${CLAUDE_PLUGIN_ROOT}/scripts/standup.py" $ARGUMENTS`

Turn it into a standup, in the language I wrote in, at most 8 lines:

- **Yesterday**: what shipped or moved, grouped by theme, not by commit.
- **Today**: the likely next steps, from open branches and unfinished sessions.
- **Blockers**: only real ones seen in the activity; write "none" otherwise.
