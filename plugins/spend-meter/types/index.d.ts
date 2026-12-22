// Contract for spend-meter: the values it keeps in $.state.

/** Token counts for one model, summed over the session (the API's four counts). */
export type ModelTokens = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** Dollars the fallback price table gave these tokens; null when the host's own cost is used. */
  estimateUsd: number | null
}

/** What a budget covers: this session, today across sessions, or this month across sessions. */
export type Scope = 'session' | 'day' | 'month'

/** A prompt held because a budget is spent. */
export type HeldPrompt = {
  id: string
  scope: Scope
  spentUsd: number
  budgetUsd: number
}

/** The organization's spend limit as the API reports it (`spend_limit`), when it does. */
export type PlanLimit = {
  percentUsed: number
  resetsAt: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'spend-meter': {
      /** Session cost in dollars, or null before any reading. */
      spentUsd: number | null
      /** What the last finished turn cost; null before one has. */
      turnUsd: number | null
      /** Finished turns this session. */
      turns: number
      /** Token counts by model id. */
      models: Record<string, ModelTokens>
      /** The session budget in dollars; 0 is none. */
      budgetUsd: number
      /** Today's budget in dollars, set or derived from the monthly one; 0 is none. */
      dayBudgetUsd: number
      /** Today's budget is derived from the monthly one (what is left over the working days left). */
      isDayBudgetAuto: boolean
      /** The monthly budget in dollars; 0 is none. */
      monthBudgetUsd: number
      /** Spent today by every session on this machine that runs the mod; null before a reading. */
      todayUsd: number | null
      /** Spent this calendar month, as today is. */
      monthUsd: number | null
      /** The month's total at the pace of its working days so far; null before a reading. */
      projectedUsd: number | null
      /** The organization's spend limit, when the API reports one. */
      planLimit: PlanLimit | null
      /** Toasts already shown this session, by key (`day:2026-12-19:near`, `switch`, ...). */
      warned: string[]
      /** Budgets the person chose to go past (`session`, `day:2026-12-19`, `month:2026-12`); no more questions for them. */
      acknowledged: string[]
      /** The prompt waiting for an answer at 100%. */
      held: HeldPrompt | null
      /** Folded to one line (the chevron, /spend-meter-collapse); mirrored to $.store. */
      isCollapsed: boolean
      /** What the next message pays to write the context to the prompt cache while the cache may be cold; null while it is warm or the price is unknown. */
      coldCacheUsd: number | null
      /** When the main loop last sent a request; null since start, /clear, /compact or a model switch. Kept here so a reload remembers it. */
      cacheAt: number | null
      /** The host's own re-caching figure from a resume or model switch; null after the next turn. */
      hostCacheUsd: number | null
    }
  }
}
