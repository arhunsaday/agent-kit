// spend-meter: what Claude Code costs, above the prompt, against a session, a daily and a monthly budget.
//
// The session cost is the host's own ledger (`$.session.usage().cost.usd`, what /cost totals). Only when the host
// keeps no ledger does the mod fall back to token counts times the list prices (prices.ts).
// Each session adds what it spends to a ledger every session on the machine shares (ledger.ts), which gives today
// and this month. 80% of a budget: a toast. 100%: a toast, or, with `onLimit: block`, the next prompt is held until
// the person cancels it or continues. The API's own `spend_limit`, when it reports one, is shown beside them.
// When the prompt cache may have gone cold, the header shows what the next message pays to write the context again.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

import type { HeldPrompt, ModelTokens, PlanLimit, Scope } from '../types'
import { byDay, byProject, cleanRecord, dailyAllowance, dayOf, daySum, monthOf, monthSum, prevMonth, projection, recordKey, toCsv, withSpend, type MonthRecord } from './ledger'
import { cleanBudget, crossed, fmtTokens, fmtUsd, fraction, parseUsd } from './money'
import { cacheWriteUsd, estimate, LIST_PRICES, parsePrices, type Price } from './prices'
import { band, tightest, type Row } from './view'

export { fmtUsd, fmtTokens, fraction, levelOf, crossed, cleanBudget, parseUsd } from './money'
export { trackCells, trackSvg } from './track'
export { parsePrices, estimate, cacheWriteUsd, LIST_PRICES } from './prices'
export { dayOf, dailyAllowance, projection, workdays, toCsv, withSpend, cleanRecord } from './ledger'

const spentAtom = atom({ plugin: 'spend-meter', key: 'spentUsd' } as const, null as number | null)
const turnAtom = atom({ plugin: 'spend-meter', key: 'turnUsd' } as const, null as number | null)
const turnsAtom = atom({ plugin: 'spend-meter', key: 'turns' } as const, 0)
const modelsAtom = atom({ plugin: 'spend-meter', key: 'models' } as const, {} as Record<string, ModelTokens>)
const budgetAtom = atom({ plugin: 'spend-meter', key: 'budgetUsd' } as const, 6)
const dayBudgetAtom = atom({ plugin: 'spend-meter', key: 'dayBudgetUsd' } as const, 0)
const dayAutoAtom = atom({ plugin: 'spend-meter', key: 'isDayBudgetAuto' } as const, false)
const monthBudgetAtom = atom({ plugin: 'spend-meter', key: 'monthBudgetUsd' } as const, 180)
const todayAtom = atom({ plugin: 'spend-meter', key: 'todayUsd' } as const, null as number | null)
const monthAtom = atom({ plugin: 'spend-meter', key: 'monthUsd' } as const, null as number | null)
const projectedAtom = atom({ plugin: 'spend-meter', key: 'projectedUsd' } as const, null as number | null)
const planAtom = atom({ plugin: 'spend-meter', key: 'planLimit' } as const, null as PlanLimit | null)
const warnedAtom = atom({ plugin: 'spend-meter', key: 'warned' } as const, [] as string[])
const ackAtom = atom({ plugin: 'spend-meter', key: 'acknowledged' } as const, [] as string[])
const heldAtom = atom({ plugin: 'spend-meter', key: 'held' } as const, null as HeldPrompt | null)
const collapsedAtom = atom({ plugin: 'spend-meter', key: 'isCollapsed' } as const, false)
const coldAtom = atom({ plugin: 'spend-meter', key: 'coldCacheUsd' } as const, null as number | null)
// In $.state, not the module, so a reload of the plugin's code does not forget a warm cache.
const cacheAtAtom = atom({ plugin: 'spend-meter', key: 'cacheAt' } as const, null as number | null)
const hostCacheAtom = atom({ plugin: 'spend-meter', key: 'hostCacheUsd' } as const, null as number | null)

const TTL_5M = 5 * 60_000
const TTL_1H = 60 * 60_000
const MAX_TRANSCRIPT_BYTES = 4 * 1024 * 1024 - 1024

const COMMANDS = [
  { name: 'spend-meter', description: 'Cost of this session, today and this month, by day, project and model' },
  { name: 'spend-meter-budget', description: 'Set a budget: /spend-meter-budget [session|day|month] <dollars> (day auto: from the month)' },
  { name: 'spend-meter-mode', description: 'At a spent budget: block (hold the next prompt) or warn (a toast only)' },
  { name: 'spend-meter-export', description: 'Write this month and the last one to a CSV file: date, project, session, dollars' },
  { name: 'spend-meter-collapse', description: 'Spend band: fold it to one line, or open it again' },
]

const LABEL: Record<Scope, string> = { session: 'Session', day: 'Today', month: 'Month' }
const STORE_KEY: Record<Scope, string> = { session: 'budgetUsd', day: 'dayBudgetUsd', month: 'monthBudgetUsd' }
const isScope = (s: string): s is Scope => s === 'session' || s === 'day' || s === 'month'

/** The key one budget's toasts and its "continue anyway" are kept under: the day's and the month's start over with the calendar. */
const scopeKey = (scope: Scope, day: string) => (scope === 'session' ? 'session' : scope === 'day' ? `day:${day}` : `month:${monthOf(day)}`)

async function usageNow($: EngineInterface): Promise<{ usd: number | null; limits: SessionRateLimit[]; tokens: number | null }> {
  try {
    const u = await $.session.usage()
    return { usd: typeof u.cost?.usd === 'number' ? u.cost.usd : null, limits: u.rateLimits ?? [], tokens: typeof u.context?.tokens === 'number' ? u.context.tokens : null }
  } catch {
    return { usd: null, limits: [], tokens: null }
  }
}

/** The TTL a response was cached with, from the transcript's latest usage that says. */
export function ttlFromTranscript(text: string): number | null {
  const lines = text.split('\n')
  for (let i = lines.length - 1, seen = 0; i >= 0 && seen < 400; i--, seen++) {
    const line = lines[i]
    if (!line || !line.includes('cache_creation')) continue
    try {
      const cc = (JSON.parse(line) as { message?: { usage?: { cache_creation?: Record<string, number> } } }).message?.usage?.cache_creation
      if (!cc) continue
      if ((cc['ephemeral_1h_input_tokens'] ?? 0) > 0) return TTL_1H
      if ((cc['ephemeral_5m_input_tokens'] ?? 0) > 0) return TTL_5M
    } catch {
      // a partial line; keep looking
    }
  }
  return null
}

async function toastOnce($: EngineInterface, key: string, text: string) {
  if ((await read($, warnedAtom)).includes(key)) return
  await update($, warnedAtom, l => [...l, key])
  $.ui.toast(text)
}

// What this module instance keeps: settings read at session.start (a reload starts the module over and reads them
// again) and how far this process has added to the shared ledger.
const m = {
  dayConfigured: 0,
  onLimit: 'warn' as 'block' | 'warn',
  switchAt: 80,
  baseline: null as number | null,
  sidSeen: null as string | null,
  project: '',
  // the /config theme: the terminal track paints its own cells, so it needs to know a light background
  isLight: false,
  chain: Promise.resolve() as Promise<void>,
  prices: {} as Record<string, Price>,
  // The prompt cache's TTL and the context the next request re-sends.
  ttlMs: TTL_1H,
  contextTokens: null as number | null,
}

/** When the main loop last sent a request: null since start, /clear, /compact or a model switch, so it may be cold. */
const setCacheAt = ($: EngineInterface, at: number | null) => update($, cacheAtAtom, () => at)
/** The host's own figure for re-caching (resume, model switch); it wins over the table until the next turn. */
const setHostCache = ($: EngineInterface, usd: number | null) => update($, hostCacheAtom, () => usd)

/** What the next message pays to write the context to the cache when the cache may be cold; null while it is warm. */
async function refreshCold($: EngineInterface) {
  const [now, cacheAt, hostUsd] = await Promise.all([$.clock.now(), read($, cacheAtAtom), read($, hostCacheAtom)])
  const isCold = cacheAt === null || now - cacheAt >= m.ttlMs
  let usd: number | null = null
  if (isCold) {
    usd = hostUsd
    if (usd === null && m.contextTokens) usd = cacheWriteUsd(m.prices, await $.session.model().catch(() => ''), m.contextTokens, m.ttlMs === TTL_1H)
  }
  if (usd !== (await read($, coldAtom))) await update($, coldAtom, () => usd)
}

async function setTtl($: EngineInterface, ttlMs: number) {
  m.ttlMs = ttlMs
  await $.store.set('cacheTtlMs', ttlMs)
}

async function learnTtl($: EngineInterface, transcriptPath: string | undefined) {
  if (!transcriptPath) return
  try {
    if ((await $.fs.stat(transcriptPath)).size > MAX_TRANSCRIPT_BYTES) return
    const text = await $.fs.read(transcriptPath)
    const ttl = ttlFromTranscript(typeof text === 'string' ? text : '')
    if (ttl !== null && ttl !== m.ttlMs) {
      await setTtl($, ttl)
      await refreshCold($)
    }
  } catch {
    // unreadable: the stored TTL stands
  }
}

/** Every budget with its figures, the session's first. */
async function rows($: EngineInterface): Promise<Row[]> {
  const [spent, budget, today, dayBudget, isAuto, month, monthBudget, projected] = await Promise.all([
    read($, spentAtom), read($, budgetAtom), read($, todayAtom), read($, dayBudgetAtom), read($, dayAutoAtom), read($, monthAtom), read($, monthBudgetAtom), read($, projectedAtom),
  ])
  return [
    { scope: 'session', label: LABEL.session, spentUsd: spent, budgetUsd: budget },
    { scope: 'day', label: LABEL.day, spentUsd: today, budgetUsd: dayBudget, note: isAuto ? 'from the month' : undefined },
    { scope: 'month', label: LABEL.month, spentUsd: month, budgetUsd: monthBudget, note: projected !== null && monthBudget > 0 ? `${fmtUsd(projected)} projected` : undefined },
  ]
}

/** A budget's 80% and 100% toasts, on the way past them, then the switch to Sonnet if it is due. */
async function check($: EngineInterface, scope: Scope, before: number | null, after: number | null, budget: number, day: string) {
  const hit = crossed(fraction(before, budget), fraction(after, budget))
  if (!hit) return
  const key = scopeKey(scope, day)
  if (hit === 'over') {
    await update($, warnedAtom, l => (l.includes(`${key}:near`) ? l : [...l, `${key}:near`]))
    $.ui.toast(`${LABEL[scope]} budget reached: ${fmtUsd(after)} of ${fmtUsd(budget)}.${m.onLimit === 'block' ? ' The next prompt asks first.' : ''}`)
  } else {
    await toastOnce($, `${key}:near`, `80% of the ${fmtUsd(budget)} ${LABEL[scope].toLowerCase()} budget spent (${fmtUsd(after)}).`)
  }
  await maybeSwitch($)
}

/** Past `switchToSonnetAt`% of the tightest budget, an Opus (or Fable) session moves to Sonnet, once. */
async function maybeSwitch($: EngineInterface) {
  if (!(m.switchAt > 0)) return
  const top = tightest(await rows($), await read($, planAtom))
  if (!top || top.f < m.switchAt / 100 || (await read($, warnedAtom)).includes('switch')) return
  const model = await $.session.model().catch(() => '')
  if (!/opus|fable|mythos|best/i.test(model)) return
  await update($, warnedAtom, l => [...l, 'switch'])
  let isSwitched = false
  try {
    const row = (await $.config.list()).find(r => r.key === 'model')
    if (row) {
      const value = row.options?.find(o => /sonnet/i.test(o) && !/\[1m\]/i.test(o)) ?? 'sonnet'
      isSwitched = !(await $.config.set({ key: 'model', value })).deny
    }
  } catch {
    isSwitched = false
  }
  $.ui.toast(
    isSwitched
      ? `${top.text}: switched to Sonnet for the rest of the session. /model opus goes back.`
      : `${top.text}: /model sonnet costs half as much as Opus.`,
  )
}

/** Today, the month, today's budget and the projection, from the shared ledger; toasts on the way past. */
async function refresh($: EngineInterface, record?: MonthRecord) {
  const now = await $.clock.now()
  const day = dayOf(now)
  const r = record ?? cleanRecord(await $.store.get(recordKey(monthOf(day))))
  const today = daySum(r, day)
  const month = monthSum(r)
  const monthBudget = await read($, monthBudgetAtom)
  const isAuto = !(m.dayConfigured > 0) && monthBudget > 0
  const dayBudget = m.dayConfigured > 0 ? m.dayConfigured : dailyAllowance(monthBudget, month - today, now)
  const [beforeToday, beforeMonth] = await Promise.all([read($, todayAtom), read($, monthAtom)])
  await update($, todayAtom, () => today)
  await update($, monthAtom, () => month)
  await update($, dayBudgetAtom, () => dayBudget)
  await update($, dayAutoAtom, () => isAuto)
  await update($, projectedAtom, () => projection(month, now))
  await check($, 'day', beforeToday, today, dayBudget, day)
  await check($, 'month', beforeMonth, month, monthBudget, day)
}

/** Adds one session's spend to its cell of the shared record, retrying while another session writes. */
async function addSpend($: EngineInterface, day: string, sid: string, delta: number): Promise<MonthRecord> {
  const key = recordKey(monthOf(day))
  for (let i = 0; i < 8; i++) {
    const held = await $.store.get(key, { isVersioned: true })
    const next = withSpend(cleanRecord(held.value), day, sid, m.project, delta)
    if ((await $.store.set(key, next, { ifVersion: held.version })).isSet) return next
  }
  throw new Error('spend-meter: the ledger stayed busy')
}

async function recordNow($: EngineInterface, usd: number) {
  const sid = await $.session.id()
  // A new id: /clear started the total over (it fell), or a resume brought one already counted (it did not).
  if (m.sidSeen !== null && sid !== m.sidSeen) m.baseline = usd < (m.baseline ?? 0) ? 0 : usd
  m.sidSeen = sid
  if (m.baseline === null) m.baseline = usd
  const delta = usd >= m.baseline ? usd - m.baseline : usd
  m.baseline = usd
  if (delta > 0) await refresh($, await addSpend($, dayOf(await $.clock.now()), sid, delta))
  else await refresh($)
}

/** One write at a time, in order. */
function record($: EngineInterface, usd: number): Promise<void> {
  m.chain = m.chain.then(() => recordNow($, usd)).catch(() => undefined)
  return m.chain
}

/** Moves the session figure, checks the session budget and adds the spend to the shared ledger. */
async function setSpent($: EngineInterface, usd: number) {
  const before = await read($, spentAtom)
  await update($, spentAtom, () => usd)
  await check($, 'session', before, usd, await read($, budgetAtom), dayOf(await $.clock.now()))
  await record($, usd)
}

async function setPlan($: EngineInterface, limits: SessionRateLimit[]) {
  const s = limits.find(l => l.kind === 'spend_limit')
  if (!s) return
  const before = await read($, planAtom)
  await update($, planAtom, () => ({ percentUsed: s.percentUsed, resetsAt: s.resetsAt ?? null }))
  const hit = crossed(before ? before.percentUsed / 100 : null, s.percentUsed / 100)
  if (hit === 'over') await toastOnce($, 'plan:over', `The organization's spend limit is reached (${Math.round(s.percentUsed)}%).`)
  else if (hit === 'near') await toastOnce($, 'plan:near', `${Math.round(s.percentUsed)}% of the organization's spend limit used.`)
  if (hit) await maybeSwitch($)
}

/** The spent budgets nobody chose to go past, the month's first, then the day's, then the session's. */
async function spentBudgets($: EngineInterface): Promise<{ scope: Scope; spent: number; budget: number; key: string }[]> {
  const day = dayOf(await $.clock.now())
  const acked = await read($, ackAtom)
  const all = await rows($)
  const out: { scope: Scope; spent: number; budget: number; key: string }[] = []
  for (const scope of ['month', 'day', 'session'] as const) {
    const r = all.find(x => x.scope === scope)
    const f = r ? fraction(r.spentUsd, r.budgetUsd) : null
    const key = scopeKey(scope, day)
    if (r && f !== null && f >= 1 && !acked.includes(key)) out.push({ scope, spent: r.spentUsd ?? 0, budget: r.budgetUsd, key })
  }
  return out
}

export const register: Register = (on, options) => {
  const prices: Record<string, Price> = { ...LIST_PRICES, ...parsePrices(options.prices) }
  m.prices = prices
  const decisions = new Map<string, 'cancel' | 'proceed'>()
  let turnBase: number | null = null
  let fallbackTotal = 0
  let usedFallback = false
  let holder: string | null = null
  const turnAlertUsd = cleanBudget(options.turnAlertUsd, 1)
  const contextAlertTokens = Math.max(0, Number(options.contextAlertTokens ?? 200000) || 0)
  m.switchAt = Math.max(0, Math.min(100, Number(options.switchToSonnetAt ?? 80) || 0))

  on('session.start', async ($, e, next) => {
    for (const c of COMMANDS) await $.command.register(c)
    const [session, day, month, mode, ttl] = await Promise.all([$.store.get('budgetUsd'), $.store.get('dayBudgetUsd'), $.store.get('monthBudgetUsd'), $.store.get('onLimit'), $.store.get('cacheTtlMs')])
    await update($, budgetAtom, () => cleanBudget(session ?? options.budgetUsd, 6))
    await update($, monthBudgetAtom, () => cleanBudget(month ?? options.monthBudgetUsd, 180))
    m.dayConfigured = cleanBudget(day ?? options.dayBudgetUsd, 0)
    m.ttlMs = ttl === TTL_5M ? TTL_5M : TTL_1H
    m.onLimit = (mode ?? options.onLimit) === 'block' ? 'block' : 'warn'
    if ((await $.store.get('isCollapsed')) === true) await update($, collapsedAtom, () => true)
    const theme = (await $.config.list().catch(() => [])).find(row => row.key === 'theme')
    m.isLight = /light/i.test(String(theme?.value ?? ''))
    m.project = (await $.session.root().catch(() => '')).split('/').filter(Boolean).pop() ?? ''
    m.sidSeen = await $.session.id().catch(() => null)
    const { usd, limits, tokens } = await usageNow($)
    m.baseline = usd ?? 0
    m.contextTokens = tokens
    if (usd !== null) await update($, spentAtom, () => usd)
    await setPlan($, limits)
    // Records older than last month are not read again.
    const keep = prevMonth(monthOf(dayOf(await $.clock.now())))
    for (const k of await $.store.keys()) if (k.startsWith('month:') && k.slice(6) < keep) await $.store.delete(k).catch(() => undefined)
    await refresh($).catch(() => undefined)
    await refreshCold($).catch(() => undefined)
    // The cache goes cold while nothing happens, so the estimate has to appear without an event.
    $.clock.every(15_000, () => void refreshCold($).catch(() => undefined))
    return next(e)
  })

  // A resume says how long ago the last response was, and the host prices re-caching it; /clear and /compact start
  // a new prefix, so nothing is cached for it yet.
  on('classic.SessionStart', async ($, e, next) => {
    if (e.source === 'resume' || e.source === 'fork') {
      const now = await $.clock.now()
      await setCacheAt($, e.prompt_cache_likely_expired || typeof e.seconds_since_last_response !== 'number' ? null : now - e.seconds_since_last_response * 1000)
      if (typeof e.context_tokens === 'number' && e.context_tokens > 0) m.contextTokens = e.context_tokens
      await setHostCache($, typeof e.estimated_cache_write_usd === 'number' ? e.estimated_cache_write_usd : null)
    } else if (e.source === 'clear' || e.source === 'compact') {
      await setCacheAt($, null)
      await setHostCache($, null)
    }
    await refreshCold($).catch(() => undefined)
    void learnTtl($, e.transcript_path)
    return next(e)
  }).catch((_$, e, next) => next(e))

  // A switch forfeits the cache; the host says the TTL and what re-caching costs on the new model.
  on('classic.PostModelSwitch', async ($, e, next) => {
    await setTtl($, e.cache_ttl === '5m' ? TTL_5M : TTL_1H).catch(() => undefined)
    await setCacheAt($, null)
    if (e.context_tokens > 0) m.contextTokens = e.context_tokens
    await setHostCache($, e.estimated_cache_write_usd)
    await refreshCold($).catch(() => undefined)
    return next(e)
  }).catch((_$, e, next) => next(e))

  on('classic.Stop', ($, e, next) => {
    void learnTtl($, e.transcript_path)
    return next(e)
  }).catch((_$, e, next) => next(e))

  // Live figures: the engine raises this when the ledger grows, a rate-limit window moves or the context fills.
  on('session.measure', async ($, e, next) => {
    if (typeof e.cost?.usd === 'number') await setSpent($, e.cost.usd).catch(() => undefined)
    if (e.changed.includes('rateLimits')) await setPlan($, e.rateLimits).catch(() => undefined)
    const tokens = e.context.tokens
    if (typeof tokens === 'number' && tokens !== m.contextTokens) {
      m.contextTokens = tokens
      await refreshCold($).catch(() => undefined)
    }
    if (contextAlertTokens > 0 && typeof tokens === 'number' && tokens >= contextAlertTokens) {
      await toastOnce($, 'context', `The context holds ${fmtTokens(tokens)} tokens, re-read on every request: /compact, or a new session for the next task.`)
    }
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      turnBase = (await usageNow($)).usd
      await setCacheAt($, await $.clock.now())
      await setHostCache($, null)
      await refreshCold($).catch(() => undefined)
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const u = e.usage
    let turnUsd: number | null = null
    const after = (await usageNow($)).usd
    if (after !== null && turnBase !== null) turnUsd = Math.max(0, after - turnBase)

    let estimateUsd: number | null = null
    if (u) {
      const t = { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens }
      estimateUsd = after === null ? estimate(prices, u.model, t) : null
      await update($, modelsAtom, m => {
        const old = m[u.model] ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimateUsd: null }
        return {
          ...m,
          [u.model]: {
            input: old.input + t.input,
            output: old.output + t.output,
            cacheRead: old.cacheRead + t.cacheRead,
            cacheWrite: old.cacheWrite + t.cacheWrite,
            estimateUsd: estimateUsd === null ? old.estimateUsd : (old.estimateUsd ?? 0) + estimateUsd,
          },
        }
      })
    }
    if (after !== null) {
      await setSpent($, after)
    } else if (estimateUsd !== null) {
      usedFallback = true
      fallbackTotal += estimateUsd
      turnUsd = estimateUsd
      await setSpent($, fallbackTotal)
    }
    if (turnUsd !== null) {
      await update($, turnAtom, () => turnUsd)
      if (turnAlertUsd > 0 && turnUsd >= turnAlertUsd) {
        $.ui.toast(`That turn cost ${fmtUsd(turnUsd)}. A long context is re-read on every request: /compact, or a new session for the next task.`)
      }
    }
    await update($, turnsAtom, n => n + 1)
    turnBase = null
    await setCacheAt($, await $.clock.now())
    await refreshCold($).catch(() => undefined)
    return next(e)
  })

  // At 100% the next prompt waits for an answer (block) or goes on (warn). Commands, plugin prompts and queued ones pass.
  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta || e.origin?.kind === 'plugin' || m.onLimit === 'warn') return next(e)
    const spentNow = await spentBudgets($)
    const over = spentNow[0]
    if (!over) return next(e)
    const what = `${fmtUsd(over.spent)} of the ${fmtUsd(over.budget)} ${LABEL[over.scope].toLowerCase()} budget`

    if ((await $.session.surfaces()).length === 0) {
      return { drop: `spend-meter: ${what} is spent; nobody is here to confirm, so the prompt was not sent.` }
    }
    for (;;) {
      if ((next as { signal?: AbortSignal }).signal?.aborted) return { drop: 'spend-meter: the prompt was stopped before it was confirmed.' }
      if (holder === null && (await read($, heldAtom)) === null) break
      await $.process.run(['sleep', '0.25'])
    }
    const id = `p${await $.clock.now()}`
    holder = id
    try {
      await update($, heldAtom, () => ({ id, scope: over.scope, spentUsd: over.spent, budgetUsd: over.budget }))
      while (!decisions.has(id) && !(next as { signal?: AbortSignal }).signal?.aborted) await $.process.run(['sleep', '0.25'])
      const d = decisions.get(id) ?? 'cancel'
      decisions.delete(id)
      await update($, heldAtom, () => null)
      if (d === 'cancel') return { drop: `spend-meter: not sent. ${what} is spent. /spend-meter-budget ${over.scope} raises it.` }
      // Going on past one spent budget goes on past every budget spent now.
      await update($, ackAtom, l => [...l, ...spentNow.map(b => b.key)])
      return next(e)
    } finally {
      holder = null
      await update($, heldAtom, h => (h && h.id === id ? null : h)).catch(() => undefined)
    }
  })

  on('command.run', { command: 'spend-meter' }, async $ => {
    await m.chain
    await refresh($).catch(() => undefined)
    const now = await $.clock.now()
    const r = cleanRecord(await $.store.get(recordKey(monthOf(dayOf(now)))))
    const [spentUsd, turn, turns, models, budget, today, dayBudget, isAuto, month, monthBudget, projected, plan] = await Promise.all([
      read($, spentAtom), read($, turnAtom), read($, turnsAtom), read($, modelsAtom), read($, budgetAtom), read($, todayAtom), read($, dayBudgetAtom), read($, dayAutoAtom), read($, monthAtom), read($, monthBudgetAtom), read($, projectedAtom), read($, planAtom),
    ])
    const of = (b: number) => (b > 0 ? ` of ${fmtUsd(b)}` : '')
    const lines = [
      `Session ${fmtUsd(spentUsd)}${of(budget)}${turn !== null ? ` · last turn ${fmtUsd(turn)}` : ''} · ${turns} turn${turns === 1 ? '' : 's'}`,
      `Today ${fmtUsd(today)}${of(dayBudget)}${isAuto ? ' (from the month)' : ''} · month ${fmtUsd(month)}${of(monthBudget)} · ${fmtUsd(projected)} projected · at a spent budget: ${m.onLimit}`,
    ]
    if (plan) lines.push(`Organization spend limit: ${Math.round(plan.percentUsed)}% used${plan.resetsAt ? ` · resets ${plan.resetsAt.slice(0, 10)}` : ''}`)
    const days = byDay(r).slice(-7)
    if (days.length) lines.push(`Last days: ${days.map(([d, usd]) => `${d.slice(5)} ${fmtUsd(usd)}`).join(' · ')}`)
    const projects = byProject(r).slice(0, 5)
    if (projects.length) lines.push(`Projects this month: ${projects.map(([p, usd]) => `${p} ${fmtUsd(usd)}`).join(' · ')}`)
    lines.push(usedFallback ? 'Cost: estimated at list prices (the host reported no cost).' : 'Cost: the session ledger, as /cost totals it; an estimate at list prices, not the bill.')
    for (const [model, t] of Object.entries(models)) {
      lines.push(`${model}: in ${fmtTokens(t.input)} · out ${fmtTokens(t.output)} · cache read ${fmtTokens(t.cacheRead)} · cache write ${fmtTokens(t.cacheWrite)}${t.estimateUsd !== null ? ` · ~${fmtUsd(t.estimateUsd)}` : ''}`)
    }
    lines.push('Today and month count the Claude Code sessions on this machine that run spend-meter; claude.ai chats and other machines are not in them.')
    return { text: lines.join('\n') }
  })

  on('command.run', { command: 'spend-meter-budget' }, async ($, e) => {
    const words = String(e.args ?? '').trim().split(/\s+/).filter(Boolean)
    const scope: Scope = words[0] && isScope(words[0]) ? words[0] : 'session'
    const raw = words[0] && isScope(words[0]) ? words[1] : words[0]
    if (raw === undefined) {
      const [s, d, mo] = await Promise.all([read($, budgetAtom), read($, dayBudgetAtom), read($, monthBudgetAtom)])
      const show = (b: number) => (b > 0 ? fmtUsd(b) : 'off')
      return { text: `Budgets: session ${show(s)} · day ${show(d)}${m.dayConfigured > 0 ? '' : mo > 0 ? ' (from the month)' : ''} · month ${show(mo)}. Usage: /spend-meter-budget month 180, /spend-meter-budget day auto, /spend-meter-budget 5` }
    }
    const usd = scope === 'day' && raw === 'auto' ? 0 : parseUsd(raw)
    if (usd === null) return { text: `Not an amount: ${raw}. Usage: /spend-meter-budget [session|day|month] <dollars>` }
    if (scope === 'session') await update($, budgetAtom, () => usd)
    if (scope === 'month') await update($, monthBudgetAtom, () => usd)
    if (scope === 'day') m.dayConfigured = usd
    const key = scopeKey(scope, dayOf(await $.clock.now()))
    await update($, warnedAtom, l => l.filter(w => !w.startsWith(key) && w !== 'switch'))
    await update($, ackAtom, l => l.filter(k => k !== key))
    await $.store.set(STORE_KEY[scope], usd)
    await refresh($).catch(() => undefined)
    if (scope === 'day' && usd === 0) return { text: (await read($, monthBudgetAtom)) > 0 ? `Day budget: ${fmtUsd(await read($, dayBudgetAtom))}, from the month.` : 'Day budget off (it follows the month once a monthly budget is set).' }
    return { text: usd > 0 ? `${LABEL[scope]} budget set to ${fmtUsd(usd)}.` : `${LABEL[scope]} budget turned off.` }
  })

  on('command.run', { command: 'spend-meter-mode' }, async ($, e) => {
    const arg = String(e.args ?? '').trim()
    if (arg !== 'block' && arg !== 'warn') return { text: `At a spent budget: ${m.onLimit}. Usage: /spend-meter-mode block|warn` }
    m.onLimit = arg
    await $.store.set('onLimit', arg)
    return { text: arg === 'block' ? 'A spent budget holds the next prompt until you answer.' : 'A spent budget shows a toast; prompts go on.' }
  })

  on('command.run', { command: 'spend-meter-export' }, async ($, e) => {
    await m.chain
    const day = dayOf(await $.clock.now())
    const months = [prevMonth(monthOf(day)), monthOf(day)]
    const records = await Promise.all(months.map(async m => cleanRecord(await $.store.get(recordKey(m)))))
    const arg = String(e.args ?? '').trim()
    const path = arg || `${(await $.env.get('HOME')) ?? '.'}/spend-meter-${day}.csv`
    const csv = toCsv(records)
    await $.fs.write(path, csv)
    return { text: `Wrote ${csv.trim().split('\n').length - 1} rows (${months.join(' and ')}) to ${path}.` }
  })

  on('command.run', { command: 'spend-meter-collapse' }, async $ => {
    const isCollapsed = !(await read($, collapsedAtom))
    await update($, collapsedAtom, () => isCollapsed)
    await $.store.set('isCollapsed', isCollapsed)
    return { text: isCollapsed ? 'Spend band collapsed to one line.' : 'Spend band expanded.' }
  })

  on('config.set', { key: 'theme' }, async ($, e, next) => {
    const r = await next(e)
    if (r.deny === undefined) m.isLight = /light/i.test(String(r.value))
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || e.props.view.agentId !== undefined) return next(e)
    const [spentUsd, turnUsd, turns, held, isCollapsed, plan, all, coldUsd] = await Promise.all([
      read($, spentAtom), read($, turnAtom), read($, turnsAtom), read($, heldAtom), read($, collapsedAtom), read($, planAtom), rows($), read($, coldAtom),
    ])
    if (spentUsd === null && !held) return next(e)
    const E = $.ui.resolve(e)
    // Claude Code asks each plugin for its own row and stacks the rows itself, so the band is the whole answer.
    return band(
      E as Parameters<typeof band>[0],
      { spentUsd, turnUsd, coldUsd, turns, rows: all, plan, held, isCollapsed, isLight: m.isLight },
      e.props.bodyColumns,
      e.surface !== 'terminal',
      {
        toggle: () => {
          void (async () => {
            const was = await read($, collapsedAtom)
            await update($, collapsedAtom, () => !was)
            await $.store.set('isCollapsed', !was)
          })()
        },
        cancel: () => held && decisions.set(held.id, 'cancel'),
        proceed: () => held && decisions.set(held.id, 'proceed'),
      },
    )
  })
}
