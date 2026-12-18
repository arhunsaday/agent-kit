// The ledger every session on this machine shares: one record per calendar month in the plugin's store
// (`month:YYYY-MM`), dollars by local day and session id, plus each session's project name. A session adds
// only to its own cell, through a versioned write, so parallel sessions (terminal, desktop, worktrees) never
// lose each other's spend.

export type MonthRecord = {
  /** Local day (YYYY-MM-DD) → session id → dollars spent that day by that session. */
  days: Record<string, Record<string, number>>
  /** Session id → project folder name. */
  projects: Record<string, string>
}

const pad = (n: number) => String(n).padStart(2, '0')

/** The local calendar day of a moment, YYYY-MM-DD. */
export const dayOf = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export const monthOf = (day: string): string => day.slice(0, 7)

export const recordKey = (month: string): string => `month:${month}`

/** The month before `month` (YYYY-MM). */
export const prevMonth = (month: string): string => {
  const [y = 0, m = 1] = month.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`
}

/** Reads a stored record; anything that is not a day, a session and a non-negative amount is dropped. */
export function cleanRecord(v: unknown): MonthRecord {
  const r: MonthRecord = { days: {}, projects: {} }
  if (!v || typeof v !== 'object') return r
  const o = v as { days?: unknown; projects?: unknown }
  if (o.days && typeof o.days === 'object') {
    for (const [day, by] of Object.entries(o.days as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !by || typeof by !== 'object') continue
      for (const [sid, usd] of Object.entries(by as Record<string, unknown>)) {
        if (typeof usd === 'number' && Number.isFinite(usd) && usd >= 0) (r.days[day] ??= {})[sid] = usd
      }
    }
  }
  if (o.projects && typeof o.projects === 'object') {
    for (const [sid, name] of Object.entries(o.projects as Record<string, unknown>)) if (typeof name === 'string') r.projects[sid] = name
  }
  return r
}

/** The record with `delta` dollars added to one session's day. */
export function withSpend(r: MonthRecord, day: string, sid: string, project: string, delta: number): MonthRecord {
  const by = { ...(r.days[day] ?? {}) }
  by[sid] = Math.round(((by[sid] ?? 0) + delta) * 1e6) / 1e6
  return { days: { ...r.days, [day]: by }, projects: project ? { ...r.projects, [sid]: project } : r.projects }
}

const total = (by: Record<string, number>) => Object.values(by).reduce((a, b) => a + b, 0)

export const daySum = (r: MonthRecord, day: string): number => total(r.days[day] ?? {})

export const monthSum = (r: MonthRecord): number => Object.values(r.days).reduce((a, by) => a + total(by), 0)

/** Days with their totals, oldest first. */
export const byDay = (r: MonthRecord): [string, number][] =>
  Object.keys(r.days)
    .sort()
    .map(day => [day, daySum(r, day)])

/** Projects with their totals, most expensive first; a session with no name counts as `other`. */
export function byProject(r: MonthRecord): [string, number][] {
  const sums: Record<string, number> = {}
  for (const by of Object.values(r.days)) for (const [sid, usd] of Object.entries(by)) sums[r.projects[sid] ?? 'other'] = (sums[r.projects[sid] ?? 'other'] ?? 0) + usd
  return Object.entries(sums).sort((a, b) => b[1] - a[1])
}

const isWorkday = (d: Date) => d.getDay() !== 0 && d.getDay() !== 6

/**
 * Working days (Monday to Friday) of the month of `ms`: those up to today, those from today on, and all.
 * Today always counts in both, a weekend day included, so a Saturday at work still gets an allowance.
 */
export function workdays(ms: number): { elapsed: number; left: number; total: number } {
  const t = new Date(ms)
  const y = t.getFullYear()
  const m = t.getMonth()
  const today = t.getDate()
  const last = new Date(y, m + 1, 0).getDate()
  let elapsed = 0
  let left = 0
  let all = 0
  for (let d = 1; d <= last; d++) {
    if (!isWorkday(new Date(y, m, d))) continue
    all++
    if (d <= today) elapsed++
    if (d >= today) left++
  }
  if (!isWorkday(t)) {
    elapsed++
    left++
    all++
  }
  return { elapsed, left, total: all }
}

/** What today may spend so the month lands on its budget: what is left, shared over the working days left. */
export function dailyAllowance(monthBudget: number, spentBeforeToday: number, ms: number): number {
  if (!(monthBudget > 0)) return 0
  return Math.max(0, Math.floor(((monthBudget - spentBeforeToday) / workdays(ms).left) * 100) / 100)
}

/** The month's total if the rest of its working days spend as the ones so far did. */
export function projection(monthSpent: number, ms: number): number {
  const { elapsed, total: all } = workdays(ms)
  return (monthSpent / elapsed) * all
}

const csvField = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

/** One row per day, project and session, oldest first. */
export function toCsv(records: MonthRecord[]): string {
  const rows: [string, string, string, string][] = []
  for (const r of records) {
    for (const day of Object.keys(r.days).sort()) {
      for (const [sid, usd] of Object.entries(r.days[day] ?? {})) rows.push([day, r.projects[sid] ?? 'other', sid, usd.toFixed(4)])
    }
  }
  rows.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])))
  return ['date,project,session,usd', ...rows.map(row => row.map(csvField).join(','))].join('\n') + '\n'
}
