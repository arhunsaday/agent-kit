// List prices, US dollars per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing
// (Claude API, global routing). Last checked: 2026-12-22. Update this table when the page changes.
//
// The session cost is the host's own ledger (`$.session.usage().cost.usd`, what /cost totals), so the table is not
// used for it. It prices what the host does not: the cold-cache estimate for the next message, and the session cost
// when the host keeps no ledger. The plugin option `prices` (JSON, same units) overrides a model's row.

import type { ModelTokens } from '../types'

export type Price = { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h: number }

// Cache writes are 1.25x the input price for the 5-minute TTL and 2x for the 1-hour one, on every model.
const row = (input: number, output: number, cacheRead: number): Price => ({ input, output, cacheRead, cacheWrite: input * 1.25, cacheWrite1h: input * 2 })

export const LIST_PRICES: Record<string, Price> = {
  'claude-fable-5-2': row(8, 40, 0.2),
  'claude-mythos-5-2': row(8, 40, 0.2),
  'claude-fable-5-1': row(10, 50, 0.25),
  'claude-mythos-5-1': row(10, 50, 0.25),
  'claude-fable-5': row(10, 50, 1),
  'claude-mythos-5': row(10, 50, 1),
  'claude-opus-5-6': row(4, 20, 0.2),
  'claude-opus-5-5': row(4, 20, 0.2),
  'claude-opus-5': row(5, 25, 0.5),
  'claude-opus-4-8': row(5, 25, 0.5),
  'claude-opus-4-7': row(5, 25, 0.5),
  'claude-opus-4-6': row(5, 25, 0.5),
  'claude-opus-4-5': row(5, 25, 0.5),
  'claude-opus-4-1': row(15, 75, 1.5),
  'claude-opus-4': row(15, 75, 1.5),
  'claude-sonnet-5-6': row(2, 10, 0.1),
  'claude-sonnet-5-5': row(2, 10, 0.1),
  'claude-sonnet-5': row(2, 10, 0.2),
  'claude-sonnet-4-6': row(3, 15, 0.3),
  'claude-sonnet-4-5': row(3, 15, 0.3),
  'claude-sonnet-4': row(3, 15, 0.3),
  'claude-haiku-5-5': row(0.1, 0.5, 0.01),
  'claude-haiku-4-5': row(1, 5, 0.1),
}

// A request whose prompt is past `above` tokens pays these prices instead.
const LONG_PROMPT: Record<string, { above: number; price: Price }> = {
  'claude-haiku-5-5': { above: 100_000, price: row(0.5, 2.5, 0.05) },
}

/** Reads the `prices` option; anything that is not a table of finite non-negative numbers is dropped. */
export function parsePrices(raw: unknown): Record<string, Price> {
  if (typeof raw !== 'string' || raw.trim() === '') return {}
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return {}
  }
  if (typeof json !== 'object' || json === null) return {}
  const out: Record<string, Price> = {}
  for (const [model, p] of Object.entries(json as Record<string, Record<string, unknown>>)) {
    const n = (k: string) => (typeof p?.[k] === 'number' && Number.isFinite(p[k] as number) && (p[k] as number) >= 0 ? (p[k] as number) : null)
    const input = n('input')
    const output = n('output')
    if (input === null || output === null) continue
    out[model] = { input, output, cacheRead: n('cacheRead') ?? input, cacheWrite: n('cacheWrite') ?? input, cacheWrite1h: n('cacheWrite1h') ?? input * 2 }
  }
  return out
}

/**
 * The table's row for a model id: the longest key the id contains, not followed by a digit, so "m-1" prices
 * "m-1-20260101" and "claude-opus-5" does not price "claude-opus-5-5" when that has its own row.
 */
function keyFor(table: Record<string, Price>, model: string): string | undefined {
  const id = model.toLowerCase()
  let best: string | undefined
  for (const k of Object.keys(table)) {
    const at = id.indexOf(k.toLowerCase())
    if (at < 0 || /\d/.test(id.charAt(at + k.length))) continue
    if (best === undefined || k.length > best.length) best = k
  }
  return best
}

/** Dollars for a token count at a price, or null when the model has no price. */
export function estimate(table: Record<string, Price>, model: string, t: Omit<ModelTokens, 'estimateUsd'>): number | null {
  const key = keyFor(table, model)
  const p = key ? table[key] : undefined
  if (!p) return null
  return (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + t.cacheWrite * p.cacheWrite) / 1_000_000
}

/** Dollars to write `tokens` of context to the prompt cache with this TTL, or null when the model has no price. */
export function cacheWriteUsd(table: Record<string, Price>, model: string, tokens: number, isHourTtl: boolean): number | null {
  const key = keyFor(table, model)
  const base = key ? table[key] : undefined
  if (!base || !key) return null
  const long = LONG_PROMPT[key]
  const p = long && tokens > long.above && table[key] === LIST_PRICES[key] ? long.price : base
  return (tokens * (isHourTtl ? p.cacheWrite1h : p.cacheWrite)) / 1_000_000
}
