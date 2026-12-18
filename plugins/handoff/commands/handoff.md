---
description: Write HANDOFF.md: state, decisions, next steps, from git and this session
argument-hint: "[file, default HANDOFF.md]"
allowed-tools: Bash(git status:*), Bash(git log:*), Bash(git diff:*), Bash(git branch:*), Write
---

Write a handoff brief to `$ARGUMENTS` (default `HANDOFF.md` at the repo root) so a fresh session or a teammate can continue without this conversation.

Git state:

- Branch: !`git branch --show-current`
- Status: !`git status --short`
- Diff stat vs upstream or main: !`git diff --stat @{upstream}... 2>/dev/null || git diff --stat main...`
- Recent commits: !`git log --oneline -10`

Use that plus what happened in this session. Sections, each short:

1. **State**: the goal, what is done, what is half-done (files and branch).
2. **Decisions**: each with the reason, and what was rejected.
3. **Next steps**: ordered, concrete, the first one runnable as-is. Include the command that checks it worked.
4. **Open questions / traps**: what surprised you, what is unverified.

Only write what you know; mark guesses as guesses. Do not commit the file.
