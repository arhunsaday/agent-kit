# spend-meter

What Claude Code costs, above the prompt, against a session, a daily and a monthly budget. It is built for usage-based plans with a monthly limit that resets on the 1st.

```
$ Spend · $3.91 session · $0.18 last turn                  ▾
Session ⠁⠉⠋⠛⠿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿ $3.91  ░  65% of $6.00
Today   ⠁⠉⠋⠛⠿ $3.20 ░░░░░░░░░░░░░░  38% of $8.50 · from the month
Month   ⠁⠉⠋⠛⠿⣿⣿⣿⣿ $103 ░░░░░░░░░  57% of $180 · $214 projected
Org     ⠁⠉⠋⠛⠿⣿⣿⣿⣿⣿⣿● ░░░░░░░░░░░  52% organization limit · resets 2027-01-01
```

- **Today and Month add up every session on the machine** (terminal, desktop app, worktrees) that runs the mod, through a ledger they share.
- **Daily budget from the month**: unless you set one, today may spend what is left of the month divided by the working days left (Monday to Friday, plus today).
- **Projection**: the month's total if the rest of its working days spend as the ones so far did.
- **Org** is the organization's spend limit as the API reports it (`spend_limit`), shown only when it does.
- **80%** of a budget: a toast, once. **100%**: a toast with `onLimit: warn` (the default). With `onLimit: block`, the next prompt is held: **Cancel prompt** drops it; **Continue anyway** sends it and stops asking about the budgets spent now (the day's again tomorrow, the month's next month). A session with no screen (`claude -p`, a scheduled task) drops the prompt instead.
- **Switch to Sonnet**: past `switchToSonnetAt` (80%) of the tightest budget, an Opus session moves to Sonnet once, with a toast; `/model opus` goes back.
- **Cold cache**: when the prompt cache may have expired (no request since start, a reload, `/clear`, `/compact` or a model switch, or none for longer than its TTL), the header adds `next ≥$X (cold cache)`: what the next message pays just to write the context to the cache again, before its answer. A resume and a model switch use the host's own figure. "Last turn" shows once a turn has finished.
- **Costly turn**: a toast when one turn costs `turnAlertUsd` ($1) or more. **Large context**: a toast once a session past `contextAlertTokens` (200k), since the whole context is re-read on every request.
- The chevron, or `/spend-meter-collapse`, folds the band to one line. The choice is kept across sessions.

## Install

```
/plugin marketplace add arhunsaday/agent-kit
/plugin install spend-meter@arhun-plugins
```

The budgets start at $6 a session and $180 a month; each day gets its share of what is left of the month. Set the month to your plan's limit:

```
/spend-meter-budget month 250
```

## Where the numbers come from

The session cost is the host's own ledger, `$.session.usage().cost.usd`, which is what `/cost` totals: list prices, an estimate and not the bill. A turn's cost is the ledger before and after it. Tokens by model (input, output, cache read, cache write) come from each finished turn and are listed by `/spend-meter`.

Each session adds what its ledger grows by to a record of the month in the plugin's store (`month:YYYY-MM`: dollars by local day and session id, and each session's project folder). Writes are versioned, so parallel sessions never lose each other's spend. After a `/clear` the session's total starts over and keeps counting; after a resume, the total it brings was counted by the process that spent it. Records older than last month are deleted.

`hooks/prices.ts` holds the Claude API list prices (last checked 2026-12-22, from the pricing page it links). They price the cold-cache estimate: the context the next request re-sends, times the model's cache-write price for the TTL in use (5 minutes or 1 hour, read from the transcript or the last model switch). When the host keeps no ledger, they also price the session from those tokens. The `prices` option overrides a model's row, for negotiated rates; a model with no price shows no estimate and adds nothing.

## Limits

- Today and Month count only Claude Code sessions on this machine that run the mod. claude.ai chats, other machines and sessions without the mod are not in them. Your plan's usage page is the reference; Org, when the API reports it, is the closest figure here.
- The session ledger covers subagents' calls the host counts; the "last turn" figure is the main loop's turn only.
- The cold-cache figure is a floor: the answer's own tokens come on top. After a reload the mod has not seen the last request, so it shows the figure even if the cache is still warm.
- The 100% question holds a prompt in the band; a prompt a plugin or a command submits is not held, and a turn already running is not stopped.
- Days are local calendar days.
- Each budget is a track drawn as plan-progress draws its bars: a pill rail, a dotted fill that warms towards the head, and a knob in the level colour (green, amber past 80%, red past 100%) carrying what was spent. The terminal paints it in Raster cells, tinted for the `/config` theme; the desktop draws it as an SVG.

## Commands and options

| Command | Does |
|---|---|
| `/spend-meter` | Session, today, month, projection, the last days, projects this month, tokens by model |
| `/spend-meter-budget [session\|day\|month] <dollars>` | Sets a budget (0 = off; `day auto` follows the month). No scope means the session. Remembered. |
| `/spend-meter-mode block\|warn` | What a spent budget does. Remembered. |
| `/spend-meter-export [path]` | Writes this month and the last to CSV (`date,project,session,usd`), by default `~/spend-meter-<date>.csv` |
| `/spend-meter-collapse` | Folds or opens the band |

| Option | Default | |
|---|---|---|
| `budgetUsd` | 6 | Session budget; 0 = off |
| `dayBudgetUsd` | 0 | Daily budget; 0 = from the monthly budget |
| `monthBudgetUsd` | 180 | Monthly budget; 0 = off |
| `onLimit` | `warn` | `warn` or `block` |
| `switchToSonnetAt` | 80 | % of the tightest budget; 0 = never |
| `turnAlertUsd` | 1 | Costly turn alert; 0 = off |
| `contextAlertTokens` | 200000 | Large context alert; 0 = off |
| `prices` | empty | Price overrides by model (JSON, dollars per million tokens) |

A command's value is stored and wins over the option.

Develop with `claude --plugin-dir plugins/spend-meter`, test with `claude plugin test plugins/spend-meter`.
