import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { MockClock } from 'claude-code/testing'

import { cacheWriteUsd, cleanBudget, cleanRecord, crossed, dailyAllowance, estimate, fmtUsd, fraction, levelOf, LIST_PRICES, parsePrices, parseUsd, projection, toCsv, trackCells, trackSvg, ttlFromTranscript, withSpend, workdays } from './register'

const run = ($: Engine, command: string, args = '') =>
  $.command.run({ command, args, origin: { kind: 'composer' } as never, presentation: { isFullscreen: false, columns: 120 } })

const wait = (ms = 5) => new Promise(done => (globalThis as any).setTimeout(done, ms))
const BAND = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 100, scroll: { offset: 0, bodyRows: 12 }, view: {} }
const submit = ($: Engine, text: string) => $.prompt.submit({ text } as never)

// Friday 18 December 2026, noon local time.
const FRI_DEC_18 = new Date(2026, 11, 18, 12).getTime()

describe('figures', () => {
  test('money formatting and fractions', () => {
    expect(fmtUsd(null)).toBe('—')
    expect(fmtUsd(0.004)).toBe('<$0.01')
    expect(fmtUsd(1.234)).toBe('$1.23')
    expect(fraction(2.5, 5)).toBe(0.5)
    expect(fraction(2.5, 0)).toBeNull()
    expect(fraction(null, 5)).toBeNull()
    expect(levelOf(0.79)).toBe('ok')
    expect(levelOf(0.8)).toBe('near')
    expect(levelOf(1)).toBe('over')
  })

  test('the terminal track puts the knob, carrying the figure, at the head', () => {
    const cells = (b64: string) => {
      const w = new Uint32Array((Uint8Array as unknown as { fromBase64: (s: string) => Uint8Array }).fromBase64(b64).buffer)
      return Array.from({ length: w.length / 3 }, (_, i) => ({ ch: w[i * 3] ?? 0, bg: w[i * 3 + 2] ?? 0 }))
    }
    const half = cells(trackCells(0.5, 20, 'ok', false, '$2.50'))
    const text = (row: { ch: number }[]) => row.map(c => (c.ch >= 32 && c.ch < 127 ? String.fromCharCode(c.ch) : '.')).join('')
    expect(half).toHaveLength(20)
    expect(text(half)).toContain(' $2.50 ')
    const at = text(half).indexOf('$2.50')
    expect(Math.abs(at + 2.5 - 10)).toBeLessThanOrEqual(1.5)
    // the knob is in the level colour, #18883A
    expect(half[at]?.bg).toBe(0x18883a)
    // past the budget the knob sits at the end, in the over colour
    const over = cells(trackCells(3, 20, 'over', false, '$15'))
    expect(text(over).trimEnd().endsWith('$15')).toBe(true)
    expect(over[19]?.bg).toBe(0xc5353e)
    // a light terminal gets a lighter rail than a dark one
    expect(cells(trackCells(0, 20, 'ok', true, ''))[19]!.bg).toBeGreaterThan(cells(trackCells(0, 20, 'ok', false, ''))[19]!.bg)
  })

  test('the desktop track drops the figure when it is too narrow to carry it', () => {
    expect(trackSvg(0.4, 300, 'near', '$72')).toContain('>$72</text>')
    expect(trackSvg(0.4, 300, 'near', '$72')).toContain('#AD6400')
    expect(trackSvg(0.4, 120, 'near', '$72')).not.toContain('<text')
  })

  test('the desktop rail carries its dot field when empty, and leaves room above and below', () => {
    const empty = trackSvg(0, 300, 'ok', '$0.00')
    expect((empty.match(/class="g"/g) ?? []).length).toBeGreaterThan(50)
    expect(empty).not.toMatch(/class="t\d"/)
    const half = trackSvg(0.5, 300, 'ok', '$5.00')
    expect(half).toMatch(/class="t\d"/)
    expect(half).toContain('height="30" viewBox="0 0 300 30"')
    expect(half).toContain('<g transform="translate(0 4)">')
  })

  test('thresholds fire once, on the way past', () => {
    expect(crossed(0.5, 0.79)).toBeNull()
    expect(crossed(0.5, 0.8)).toBe('near')
    expect(crossed(0.85, 0.95)).toBeNull()
    expect(crossed(0.9, 1.01)).toBe('over')
    expect(crossed(null, 1.2)).toBe('over')
    expect(crossed(1.1, 1.3)).toBeNull()
  })

  test('budget input', () => {
    expect(parseUsd('$12.5')).toBe(12.5)
    expect(parseUsd('0')).toBe(0)
    expect(parseUsd('abc')).toBeNull()
    expect(parseUsd('')).toBeNull()
    expect(parseUsd(-3)).toBeNull()
    expect(cleanBudget('abc')).toBe(5)
    expect(cleanBudget(undefined, 0)).toBe(0)
  })

  test('the prices option keeps only well-formed rows', () => {
    expect(parsePrices(undefined)).toEqual({})
    expect(parsePrices('not json')).toEqual({})
    const t = parsePrices('{"m-1":{"input":3,"output":15,"cacheRead":0.3,"cacheWrite":3.75},"bad":{"input":"x"}}')
    expect(Object.keys(t)).toEqual(['m-1'])
    const tokens = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite: 1_000_000 }
    expect(Math.abs((estimate(t, "m-1-20260101", tokens) ?? 0) - 22.05)).toBeLessThan(1e-9)
    expect(estimate(t, 'other', tokens)).toBeNull()
    expect(estimate({}, 'm-1', tokens)).toBeNull()
  })

  test('re-caching is priced by the most specific row, the TTL and the prompt length', () => {
    // Opus 5.5: $4 input, so $5 a million on the 5-minute TTL and $8 on the hour.
    expect(cacheWriteUsd(LIST_PRICES, 'claude-opus-5-5', 1_000_000, true)).toBe(8)
    expect(cacheWriteUsd(LIST_PRICES, 'claude-opus-5-5', 1_000_000, false)).toBe(5)
    // a dated id is the 5.5 row, not Opus 5's ($10 on the hour)
    expect(cacheWriteUsd(LIST_PRICES, 'claude-opus-5-5-20261001', 1_000_000, true)).toBe(8)
    expect(cacheWriteUsd(LIST_PRICES, 'claude-opus-5', 1_000_000, true)).toBe(10)
    // Haiku 5.5 past 100k tokens pays $0.50 input instead of $0.10
    expect(Math.abs((cacheWriteUsd(LIST_PRICES, 'claude-haiku-5-5', 200_000, false) ?? 0) - 0.125)).toBeLessThan(1e-9)
    expect(Math.abs((cacheWriteUsd(LIST_PRICES, 'claude-haiku-5-5', 50_000, false) ?? 0) - 0.00625)).toBeLessThan(1e-9)
    // the option overrides a row
    const mine = { ...LIST_PRICES, ...parsePrices('{"claude-opus-5-5":{"input":1,"output":5}}') }
    expect(cacheWriteUsd(mine, 'claude-opus-5-5', 1_000_000, true)).toBe(2)
    expect(cacheWriteUsd(LIST_PRICES, 'gpt-x', 1_000_000, true)).toBeNull()
  })

  test('the cache TTL is read from the latest usage in the transcript that has one', () => {
    const line = (cc: Record<string, number>) => JSON.stringify({ message: { usage: { cache_creation: cc } } })
    expect(ttlFromTranscript([line({ ephemeral_5m_input_tokens: 9 }), line({ ephemeral_1h_input_tokens: 9 }), '{"partial'].join('\n'))).toBe(3_600_000)
    expect(ttlFromTranscript([line({ ephemeral_1h_input_tokens: 9 }), line({ ephemeral_5m_input_tokens: 9 })].join('\n'))).toBe(300_000)
    expect(ttlFromTranscript('{"message":{}}')).toBeNull()
  })
})

describe('the calendar', () => {
  test('working days: December 2026 has 23, and a Saturday still counts as one', () => {
    expect(workdays(new Date(2026, 11, 1, 12).getTime())).toEqual({ elapsed: 1, left: 23, total: 23 })
    expect(workdays(FRI_DEC_18)).toEqual({ elapsed: 14, left: 10, total: 23 })
    // Saturday 19: Monday 21 to Thursday 31 are 9 working days, plus the Saturday itself.
    expect(workdays(new Date(2026, 11, 19, 12).getTime())).toEqual({ elapsed: 15, left: 10, total: 24 })
  })

  test('the daily allowance shares what is left over the working days left', () => {
    expect(dailyAllowance(180, 0, new Date(2026, 11, 1, 12).getTime())).toBe(7.82)
    expect(dailyAllowance(180, 100, FRI_DEC_18)).toBe(8)
    expect(dailyAllowance(180, 200, FRI_DEC_18)).toBe(0)
    expect(dailyAllowance(0, 0, FRI_DEC_18)).toBe(0)
  })

  test('the projection runs the pace of the working days so far to the end of the month', () => {
    expect(Math.round(projection(140, FRI_DEC_18))).toBe(230)
  })
})

describe('the ledger', () => {
  test('spend adds to one session and day; junk is dropped on read', () => {
    let r = cleanRecord({ days: { '2026-12-18': { a: 1, bad: -2, worse: 'x' }, 'not-a-day': { a: 3 } }, projects: { a: 'web', b: 7 } })
    expect(r).toEqual({ days: { '2026-12-18': { a: 1 } }, projects: { a: 'web' } })
    r = withSpend(r, '2026-12-18', 'a', 'web', 0.5)
    r = withSpend(r, '2026-12-18', 'b', 'api', 2)
    expect(r.days['2026-12-18']).toEqual({ a: 1.5, b: 2 })
    expect(r.projects).toEqual({ a: 'web', b: 'api' })
  })

  test('the CSV escapes project names and sorts by day', () => {
    const csv = toCsv([{ days: { '2026-12-18': { s2: 2 }, '2026-12-17': { s1: 1.23456 } }, projects: { s1: 'a,b', s2: 'say "hi"' } }])
    expect(csv).toBe('date,project,session,usd\n2026-12-17,"a,b",s1,1.2346\n2026-12-18,"say ""hi""",s2,2.0000\n')
  })
})

let spent = 0
let toasts: string[] = []
let sid = 'sess-a'
let model = 'claude-sonnet-5-5'
let limits: { kind: string; percentUsed: number; resetsAt?: string }[] = []
let modelSet: unknown[] = []
let written: Record<string, string> = {}
let contextTokens: number | undefined
let clock: MockClock

async function start($: Engine, on: any, opts: { surfaces?: string[]; store?: Record<string, unknown> } = {}) {
  toasts = []
  modelSet = []
  written = {}
  on('command.register', () => ({ value: { command: 'x' } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: opts.surfaces ?? ['terminal'] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1_000_000, tokens: contextTokens }, rateLimits: limits, cost: { usd: spent } } }))
  on('session.id', () => ({ value: sid }))
  on('session.root', () => ({ value: '/repos/web-app' }))
  on('session.model', () => ({ value: model }))
  on('config.list', () => ({ value: [{ key: 'model', label: 'Model', kind: 'choice', value: model, options: ['opus', 'sonnet', 'sonnet[1m]', 'haiku'], provider: { plugin: 'engine', tier: 'core' } }] }))
  on('config.set', (_: any, e: any) => {
    modelSet.push(e.value)
    return { value: e.value }
  })
  on('fs.write', (_: any, e: any) => {
    written[e.path] = e.text
    return { value: undefined }
  })
  clock = mock.clock(on, { now: FRI_DEC_18 })
  mock.store(on, opts.store)
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  on('ui.toast', (_: any, e: any) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('classic.SessionStart', () => ({}))
  on('classic.PostModelSwitch', () => ({}))
  on('process.run', async () => {
    await wait()
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  await $.session.start({ cwd: '/repos/web-app', surface: 'terminal', isInteractive: true })
}

async function turn($: Engine, usd: number) {
  const base = spent
  await $.turn.start({ text: 'hi', turnId: 't' } as never)
  spent = base + usd
  await $.turn.complete({ answer: 'ok', durationMs: 5, isAborted: false, turnId: 't', reason: 'answer', usage: { model: 'm-1', input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 } } as never)
}

const band = ($: Engine) => $.ui.mount({ plugin: 'spend-meter', surface: 'terminal', component: 'AbovePrompt', props: BAND as never })

/** Mounts the band until the held prompt's button shows. */
async function heldBand($: Engine, key: string) {
  for (let i = 0; i < 80; i++) {
    const m = await band($)
    if (await m.find({ key })) return m
    await m.unmount()
    await wait()
  }
  throw new Error(`no ${key} button`)
}

function reset() {
  spent = 0
  sid = 'sess-a'
  model = 'claude-sonnet-5-5'
  limits = []
  contextTokens = undefined
}

describe('the meter', () => {
  test('a turn moves the session and last-turn figures and /spend-meter lists tokens by model', async ($, on) => {
    reset()
    await start($, on)
    await turn($, 0.42)
    const ui = await band($)
    expect(await ui.find({ type: 'Text', text: /\$0\.42 session/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /\$0\.42 last turn/ })).toBeDefined()
    // Claude Code stacks the plugins' rows itself: the band replaces its own row rather than stacking on it.
    expect(await ui.keepsBeneath()).toBe(false)
    await ui.unmount()
    const r = JSON.stringify(await run($, 'spend-meter'))
    expect(toasts).toEqual([])
    expect(r).toContain('m-1: in 10 · out 20 · cache read 30 · cache write 40')
  })

  test('before a turn there is no last-turn figure', async ($, on) => {
    reset()
    spent = 3
    await start($, on)
    const ui = await band($)
    expect(await ui.find({ type: 'Text', text: /\$3\.00 session/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /last turn/ })).toBeUndefined()
    await ui.unmount()
    expect(JSON.stringify(await run($, 'spend-meter'))).not.toContain('last turn')
  })

  test('the budgets default to $6 a session and $180 a month, the day following the month', async ($, on) => {
    reset()
    await start($, on)
    // $180 over the 10 working days left on Friday 18 December
    expect(JSON.stringify(await run($, 'spend-meter-budget'))).toContain('session $6.00 · day $18.00 (from the month) · month $180')
  })

  test('a cold cache shows what the next message pays to re-cache the context; a turn warms it', async ($, on) => {
    reset()
    // Sonnet 5.5 writes the hour cache at $4 a million: 500k tokens are $2.
    contextTokens = 500_000
    await start($, on)
    const cold = await band($)
    expect(await cold.find({ type: 'Text', text: /next ≥\$2\.00 \(cold cache\)/ })).toBeDefined()
    await cold.unmount()
    await turn($, 0.1)
    const warm = await band($)
    expect(await warm.find({ type: 'Text', text: /cold cache/ })).toBeUndefined()
    await warm.unmount()
    // an hour without a request and it may be cold again, with no event to say so
    await clock.advance(61 * 60_000)
    const later = await band($)
    expect(await later.find({ type: 'Text', text: /next ≥\$2\.00 \(cold cache\)/ })).toBeDefined()
    await later.unmount()
  })

  test('a reload of the plugin keeps a warm cache warm', async ($, on) => {
    reset()
    contextTokens = 500_000
    await start($, on)
    await turn($, 0.39)
    // a reload starts the module over and raises session.start again; $.state stays
    await $.session.start({ cwd: '/repos/web-app', surface: 'terminal', isInteractive: true })
    const ui = await band($)
    expect(await ui.find({ type: 'Text', text: /\$0\.39 last turn/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /cold cache/ })).toBeUndefined()
    await ui.unmount()
  })

  test("a resume says whether the cache expired, and the host's figure wins over the table", async ($, on) => {
    reset()
    contextTokens = 500_000
    await start($, on)
    await $.classic.SessionStart({ source: 'resume', seconds_since_last_response: 120, prompt_cache_likely_expired: false, context_tokens: 100_000, estimated_cache_write_usd: 0.8 } as never)
    const warm = await band($)
    expect(await warm.find({ type: 'Text', text: /cold cache/ })).toBeUndefined()
    await warm.unmount()
    await $.classic.SessionStart({ source: 'resume', seconds_since_last_response: 7200, prompt_cache_likely_expired: true, context_tokens: 100_000, estimated_cache_write_usd: 0.8 } as never)
    const cold = await band($)
    expect(await cold.find({ type: 'Text', text: /next ≥\$0\.80 \(cold cache\)/ })).toBeDefined()
    await cold.unmount()
  })

  test('a model switch forfeits the cache and sets the TTL the estimate uses', async ($, on) => {
    reset()
    await start($, on)
    await turn($, 0.1)
    await $.classic.PostModelSwitch({ from_model: 'claude-opus-5-5', to_model: 'claude-sonnet-5-5', requested_model: 'sonnet', source: 'command', context_tokens: 400_000, prompt_cache_warm: true, cache_ttl: '5m', estimated_cache_write_usd: 1.5, pricing: 'catalog' } as never)
    const switched = await band($)
    expect(await switched.find({ type: 'Text', text: /next ≥\$1\.50/ })).toBeDefined()
    await switched.unmount()
    await turn($, 0.1)
    // six minutes on the 5-minute TTL: 400k tokens at Sonnet 5.5's $2.50 a million are $1
    await clock.advance(6 * 60_000)
    const cooled = await band($)
    expect(await cooled.find({ type: 'Text', text: /next ≥\$1\.00 \(cold cache\)/ })).toBeDefined()
    await cooled.unmount()
  })

  test('the chevron folds the band to one line', async ($, on) => {
    reset()
    await start($, on)
    await turn($, 1)
    const ui = await band($)
    expect(await ui.find({ type: 'Text', text: /^Session/ })).toBeDefined()
    await ui.press({ key: 'collapse' })
    await wait(20)
    await ui.unmount()
    const again = await band($)
    expect(await again.find({ type: 'Text', text: /^Session/ })).toBeUndefined()
    expect(await again.find({ type: 'Text', text: /17% of \$6\.00 session/ })).toBeDefined()
    await again.unmount()
    expect(JSON.stringify(await run($, 'spend-meter-collapse'))).toContain('expanded')
  })

  test('/spend-meter-budget sets each budget and refuses what is not an amount', async ($, on) => {
    reset()
    await start($, on)
    expect(JSON.stringify(await run($, 'spend-meter-budget', '10'))).toContain('Session budget set to $10.00')
    expect(JSON.stringify(await run($, 'spend-meter-budget', 'month 180'))).toContain('Month budget set to $180')
    expect(JSON.stringify(await run($, 'spend-meter-budget', 'day auto'))).toContain('from the month')
    expect(JSON.stringify(await run($, 'spend-meter-budget', 'day abc'))).toContain('Not an amount')
    expect(JSON.stringify(await run($, 'spend-meter-budget', '0'))).toContain('Session budget turned off')
  })

  test('today and the month add up every session on the machine, and the day budget follows the month', { options: { monthBudgetUsd: 180, budgetUsd: 0 } }, async ($, on) => {
    reset()
    // Another session spent $5 today and $95 earlier this month.
    await start($, on, { store: { 'month:2026-12': { days: { '2026-12-18': { other: 5 }, '2026-12-02': { other: 95 } }, projects: { other: 'api' } } } })
    await turn($, 3)
    const r = JSON.stringify(await run($, 'spend-meter'))
    expect(r).toContain('Today $8.00 of $8.50 (from the month)')
    expect(r).toContain('month $103')
    expect(r).toContain('Projects this month: api $100 · web-app $3.00')
    // The $8.50 a day is ($180 - $95) over the 10 working days left; $8 of it is 94%.
    expect(toasts.join()).toMatch(/80% of the \$8\.50 today budget/)
  })

  test('/clear starts the total over and a resume brings one already counted: neither is lost or counted twice', async ($, on) => {
    reset()
    await start($, on)
    await turn($, 2)
    sid = 'sess-b'
    spent = 0
    await turn($, 0.5)
    // A resume swaps in a total already counted; the engine measures it before the next turn.
    sid = 'sess-c'
    spent = 40
    await turn($, 0)
    await turn($, 1)
    const r = JSON.stringify(await run($, 'spend-meter'))
    expect(r).toContain('Today $3.50')
  })

  test('a spent month holds the next prompt; Cancel drops it, Continue sends it and stops asking', { options: { monthBudgetUsd: 10, budgetUsd: 0, onLimit: 'block' } }, async ($, on) => {
    reset()
    await start($, on)
    await turn($, 8.5)
    expect(toasts.join()).toMatch(/80% of the \$10\.00 month budget/)
    await turn($, 2)
    expect(toasts.join()).toMatch(/Month budget reached/)
    const first = submit($, 'go on')
    const ui = await heldBand($, 'cancel')
    expect(await ui.find({ type: 'Text', text: /Budget reached \(month\)/ })).toBeDefined()
    await ui.press({ key: 'cancel' })
    expect(((await first) as any).drop).toMatch(/not sent.*month budget/)
    await ui.unmount()

    const second = submit($, 'go on')
    const ui2 = await heldBand($, 'proceed')
    await ui2.press({ key: 'proceed' })
    expect(((await second) as any).text).toBe('go on')
    await ui2.unmount()
    expect(((await submit($, 'again')) as any).text).toBe('again')
  })

  test('by default a spent budget only toasts', async ($, on) => {
    reset()
    await start($, on)
    await turn($, 6)
    expect(toasts.join()).toMatch(/Session budget reached/)
    expect(toasts.join()).not.toMatch(/asks first/)
    expect(((await submit($, 'x')) as any).text).toBe('x')
  })

  test('with no screen, a spent budget drops the prompt at once', { options: { onLimit: 'block' } }, async ($, on) => {
    reset()
    await start($, on, { surfaces: [] })
    await turn($, 6)
    expect(((await submit($, 'x')) as any).drop).toMatch(/nobody is here/)
  })

  test('past 80% of a budget an Opus session moves to Sonnet, once', async ($, on) => {
    reset()
    model = 'claude-opus-5-5'
    await start($, on)
    await turn($, 5)
    expect(modelSet).toEqual(['sonnet'])
    expect(toasts.join()).toMatch(/switched to Sonnet/)
    await turn($, 0.5)
    expect(modelSet).toEqual(['sonnet'])
  })

  test('a Sonnet session is left alone', async ($, on) => {
    reset()
    await start($, on)
    await turn($, 5)
    expect(modelSet).toEqual([])
  })

  test('a costly turn toasts', async ($, on) => {
    reset()
    await start($, on)
    await turn($, 0.3)
    expect(toasts.join()).not.toMatch(/That turn cost/)
    await turn($, 1.2)
    expect(toasts.join()).toMatch(/That turn cost \$1\.20/)
  })

  test("the organization's spend limit shows when the API reports one", async ($, on) => {
    reset()
    limits = [{ kind: 'five_hour', percentUsed: 10 }, { kind: 'spend_limit', percentUsed: 85, resetsAt: '2027-01-01T00:00:00Z' }]
    await start($, on)
    await turn($, 0.1)
    const ui = await band($)
    expect(await ui.find({ type: 'Text', text: /organization limit · resets 2027-01-01/ })).toBeDefined()
    await ui.unmount()
    expect(toasts.join()).toMatch(/85% of the organization's spend limit/)
  })

  test('/spend-meter-export writes one row per day, project and session', async ($, on) => {
    reset()
    await start($, on, { store: { 'month:2026-11': { days: { '2026-11-30': { old: 4 } }, projects: { old: 'api' } } } })
    await turn($, 1.5)
    expect(JSON.stringify(await run($, 'spend-meter-export', '/tmp/out.csv'))).toContain('Wrote 2 rows')
    expect(written['/tmp/out.csv']).toBe('date,project,session,usd\n2026-11-30,api,old,4.0000\n2026-12-18,web-app,sess-a,1.5000\n')
  })
})

describe('surfaces', () => {
  for (const surface of ['terminal', 'desktop'] as const) {
    test(`every budget row draws on the ${surface}`, { options: { monthBudgetUsd: 180 } }, async ($, on) => {
      reset()
      limits = [{ kind: 'spend_limit', percentUsed: 40 }]
      await start($, on)
      await turn($, 2)
      const ui = await $.ui.mount({ plugin: 'spend-meter', surface, component: 'AbovePrompt', props: BAND as never })
      for (const label of [/^Session/, /^Today/, /^Month/, /^Org/]) expect(await ui.find({ type: 'Text', text: label })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /projected/ })).toBeDefined()
      await ui.unmount()
    })
  }
})
