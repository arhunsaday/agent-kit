import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { cleanBudget, cleanRecord, crossed, dailyAllowance, estimate, fmtUsd, fraction, levelOf, parsePrices, parseUsd, projection, toCsv, trackCells, trackSvg, withSpend, workdays } from './register'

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

  test('the fallback table is empty until configured and never guesses', () => {
    expect(parsePrices(undefined)).toEqual({})
    expect(parsePrices('not json')).toEqual({})
    const t = parsePrices('{"m-1":{"input":3,"output":15,"cacheRead":0.3,"cacheWrite":3.75},"bad":{"input":"x"}}')
    expect(Object.keys(t)).toEqual(['m-1'])
    const tokens = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite: 1_000_000 }
    expect(Math.abs((estimate(t, "m-1-20260101", tokens) ?? 0) - 22.05)).toBeLessThan(1e-9)
    expect(estimate(t, 'other', tokens)).toBeNull()
    expect(estimate({}, 'm-1', tokens)).toBeNull()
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

async function start($: Engine, on: any, opts: { surfaces?: string[]; store?: Record<string, unknown> } = {}) {
  toasts = []
  modelSet = []
  written = {}
  on('command.register', () => ({ value: { command: 'x' } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: opts.surfaces ?? ['terminal'] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1_000_000 }, rateLimits: limits, cost: { usd: spent } } }))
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
  mock.clock(on, { now: FRI_DEC_18 })
  mock.store(on, opts.store)
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  on('ui.toast', (_: any, e: any) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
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
    expect(await again.find({ type: 'Text', text: /20% of \$5\.00 session/ })).toBeDefined()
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

  test('a spent month holds the next prompt; Cancel drops it, Continue sends it and stops asking', { options: { monthBudgetUsd: 10, budgetUsd: 0 } }, async ($, on) => {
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

  test('in warn mode a spent budget only toasts', { options: { onLimit: 'warn' } }, async ($, on) => {
    reset()
    await start($, on)
    await turn($, 6)
    expect(toasts.join()).toMatch(/Session budget reached/)
    expect(toasts.join()).not.toMatch(/asks first/)
    expect(((await submit($, 'x')) as any).text).toBe('x')
  })

  test('with no screen, a spent budget drops the prompt at once', async ($, on) => {
    reset()
    await start($, on, { surfaces: [] })
    await turn($, 6)
    expect(((await submit($, 'x')) as any).drop).toMatch(/nobody is here/)
  })

  test('past 80% of a budget an Opus session moves to Sonnet, once', async ($, on) => {
    reset()
    model = 'claude-opus-5-5'
    await start($, on)
    await turn($, 4.2)
    expect(modelSet).toEqual(['sonnet'])
    expect(toasts.join()).toMatch(/switched to Sonnet/)
    await turn($, 0.5)
    expect(modelSet).toEqual(['sonnet'])
  })

  test('a Sonnet session is left alone', async ($, on) => {
    reset()
    await start($, on)
    await turn($, 4.2)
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
