import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { frontmatterModel, isCostly } from './register'

let spawned: { model?: string; description: string }[] = []
let asked: string[] = []
let answer: string | null = 'Run on Sonnet'
let listed: { id: string; description: string; status: string }[] = []
let files: Record<string, string> = {}
let env: Record<string, string> = {}
let surfaces = ['terminal']

function setup(on: any) {
  spawned = []
  asked = []
  mock.clock(on, { now: Date.UTC(2026, 11, 18, 12) })
  on('agent.spawn', (_: any, e: any) => {
    spawned.push({ model: e.model, description: e.description })
    return { model: e.model ?? e.parentModel, agentId: `a${spawned.length}` }
  })
  on('agent.list', () => ({ value: listed }))
  on('session.surfaces', () => ({ value: surfaces }))
  on('session.root', () => ({ value: '/repos/web-app' }))
  on('env.get', (_: any, e: any) => ({ value: env[e.name] }))
  on('fs.read', (_: any, e: any) => (e.path in files ? { value: files[e.path] } : { error: { code: 'ENOENT', message: 'no such file' } }))
  on('tool.call', { tool: 'AskUserQuestion' }, (_: any, e: any) => {
    const q = e.questions[0]
    asked.push(q.question)
    if (answer === null) return { deny: 'dismissed' }
    return { result: { questions: e.questions, answers: { [q.question]: answer } } }
  })
}

function reset(over: Partial<{ answer: string | null; listed: typeof listed; files: typeof files; env: typeof env; surfaces: string[] }> = {}) {
  answer = over.answer === undefined ? 'Run on Sonnet' : over.answer
  listed = over.listed ?? []
  files = over.files ?? {}
  env = over.env ?? {}
  surfaces = over.surfaces ?? ['terminal']
}

const spawn = ($: Engine, fields: Record<string, unknown>) =>
  $.agent.spawn({ prompt: 'Look around.', description: 'look around', subagentType: 'general-purpose', parentModel: 'claude-sonnet-5-5', ...fields } as never) as Promise<any>

const busy = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, description: `job ${i}`, status: 'running' }))

describe('figures', () => {
  test('the frontmatter model and what counts as costly', () => {
    expect(frontmatterModel('---\nname: reviewer\nmodel: opus\n---\nBody')).toBe('opus')
    expect(frontmatterModel('---\nname: x\nmodel: "claude-opus-5-5" # pinned\n---')).toBe('claude-opus-5-5')
    expect(frontmatterModel('model: opus\n')).toBeUndefined()
    expect(isCostly('claude-opus-5-5')).toBe(true)
    expect(isCostly('fable')).toBe(true)
    expect(isCostly('claude-sonnet-5-5')).toBe(false)
    expect(isCostly('haiku')).toBe(false)
  })
})

describe('the parallel limit', () => {
  test('a spawn past three running is refused with a reason Claude reads', async ($, on) => {
    reset({ listed: busy(3) })
    setup(on)
    const r = await spawn($, { description: 'one more' })
    expect(r.deny).toMatch(/3 sub-agents are already running and the limit is 3/)
    expect(spawned).toEqual([])
  })

  test('finished agents do not count, and spawns made at once are counted one after another', async ($, on) => {
    reset({ listed: [{ id: 'r1', description: 'old', status: 'completed' }] })
    setup(on)
    const rs = await Promise.all([1, 2, 3, 4].map(i => spawn($, { description: `job ${i}` })))
    expect(rs.filter(r => r.deny).length).toBe(1)
    expect(spawned.length).toBe(3)
  })

  test('0 turns the limit off', { options: { maxParallel: 0 } }, async ($, on) => {
    reset({ listed: busy(5) })
    setup(on)
    expect((await spawn($, {})).deny).toBeUndefined()
  })
})

describe('Opus and Fable', () => {
  test('a Sonnet spawn passes without a question', async ($, on) => {
    reset()
    setup(on)
    await spawn($, { model: 'sonnet' })
    expect(asked).toEqual([])
    expect(spawned[0]?.model).toBe('sonnet')
  })

  test('"Run on Sonnet" moves an Opus spawn to Sonnet', async ($, on) => {
    reset()
    setup(on)
    const r = await spawn($, { model: 'opus', description: 'review the diff' })
    expect(asked).toEqual(['Start the sub-agent "review the diff" on Opus?'])
    expect(r.model).toBe('sonnet')
  })

  test('"Opus for this session" stops asking', async ($, on) => {
    reset({ answer: 'Opus for this session' })
    setup(on)
    await spawn($, { model: 'opus' })
    await spawn($, { model: 'claude-opus-5-5' })
    expect(asked.length).toBe(1)
    expect(spawned.map(s => s.model)).toEqual(['opus', 'claude-opus-5-5'])
  })

  test('Cancel refuses the spawn, and so does a dismissed question', async ($, on) => {
    reset({ answer: 'Cancel' })
    setup(on)
    expect((await spawn($, { model: 'fable' })).deny).toMatch(/not started on fable: the user pressed Cancel/)
    answer = null
    expect((await spawn($, { model: 'opus' })).deny).toMatch(/dismissed/)
    expect(spawned).toEqual([])
  })

  test("an agent's definition decides its model when the call names none", async ($, on) => {
    reset({ files: { '/repos/web-app/.claude/agents/reviewer.md': '---\nname: reviewer\nmodel: opus\n---\nReview.' } })
    setup(on)
    const r = await spawn($, { subagentType: 'reviewer' })
    expect(asked.length).toBe(1)
    expect(r.model).toBe('sonnet')
  })

  test('a built-in agent inherits the parent: an Opus session asks', async ($, on) => {
    reset()
    setup(on)
    await spawn($, { parentModel: 'claude-opus-5-5' })
    expect(asked.length).toBe(1)
  })

  test('with no one to ask, the spawn moves to Sonnet', async ($, on) => {
    reset({ surfaces: [] })
    setup(on)
    const r = await spawn($, { model: 'opus' })
    expect(asked).toEqual([])
    expect(r.model).toBe('sonnet')
  })

  test('onOpus "sonnet" moves without asking', { options: { onOpus: 'sonnet' } }, async ($, on) => {
    reset()
    setup(on)
    expect((await spawn($, { model: 'opus' })).model).toBe('sonnet')
    expect(asked).toEqual([])
  })

  test('onOpus "allow" lets Opus run', { options: { onOpus: 'allow' } }, async ($, on) => {
    reset()
    setup(on)
    expect((await spawn($, { model: 'opus' })).model).toBe('opus')
  })

  test('workflow agents and resumed runs pass untouched, past the limit too', async ($, on) => {
    reset({ listed: busy(3) })
    setup(on)
    expect((await spawn($, { model: 'opus', workflow: { runId: 'w1' } })).model).toBe('opus')
    expect((await spawn($, { model: 'opus', resume: 'a9' })).model).toBe('opus')
    expect(asked).toEqual([])
  })
})
