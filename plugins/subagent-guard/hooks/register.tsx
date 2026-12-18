// subagent-guard: keeps sub-agents from multiplying the bill. Each one rebuilds and re-reads its own context, at
// its model's price. A spawn past `maxParallel` running agents is refused with a reason Claude reads; a spawn that
// would run on Opus or Fable asks first, or moves to Sonnet. Workflow agents and resumed runs pass: the person
// started those on purpose.

import type { AgentSpawnInput, EngineInterface, Register } from 'claude-code'

export type OnOpus = 'ask' | 'sonnet' | 'allow'
type Decision = { spawn: AgentSpawnInput } | { deny: string }

const COSTLY = /opus|fable|mythos|^best$/i
const ACTIVE = new Set(['pending', 'running', 'waiting'])
// Agents that carry no definition file of the person's own: they run on the call's model, else the parent's.
const BUILT_IN = new Set(['general-purpose', 'Explore', 'Plan', 'fork', 'teammate', 'statusline-setup', 'claude-code-guide'])

// What this module instance keeps: one decision at a time, the spawns admitted but not yet listed by the engine,
// and whether the person chose Opus for the rest of the session.
const m = {
  queue: Promise.resolve() as Promise<unknown>,
  admitted: [] as { description: string; at: number }[],
  isCostlyAllowed: false,
}

/** The `model:` of an agent definition's frontmatter, if it names one. */
export function frontmatterModel(text: string): string | undefined {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  return fm ? /^model:\s*["']?([^\s"'#]+)/m.exec(fm[1] ?? '')?.[1] : undefined
}

export const isCostly = (model: string): boolean => COSTLY.test(model)

export const onOpusFrom = (v: unknown): OnOpus => (v === 'sonnet' || v === 'allow' ? v : 'ask')

/** What the agent would run on: the call's model, else its definition's, else CLAUDE_CODE_SUBAGENT_MODEL, else the parent's. */
async function modelOf($: EngineInterface, e: AgentSpawnInput): Promise<string> {
  if (e.model) return e.model
  if (!BUILT_IN.has(e.subagentType) && !e.subagentType.includes(':')) {
    const root = await $.session.root().catch(() => undefined)
    const home = await $.env.get('HOME').catch(() => undefined)
    for (const dir of [root && `${root}/.claude/agents`, home && `${home}/.claude/agents`]) {
      if (!dir) continue
      const text = await $.fs.read(`${dir}/${e.subagentType}.md`).catch(() => undefined)
      if (typeof text !== 'string') continue
      const model = frontmatterModel(text)
      if (model && model !== 'inherit') return model
      break
    }
  }
  const forced = await $.env.get('CLAUDE_CODE_SUBAGENT_MODEL').catch(() => undefined)
  return forced && forced !== 'inherit' ? forced : e.parentModel
}

/** Agents running now, plus the ones admitted in the last seconds that the engine does not list yet. */
async function running($: EngineInterface): Promise<number> {
  const now = await $.clock.now()
  const listed = (await $.agent.list().catch(() => [])).filter(a => ACTIVE.has(a.status))
  m.admitted = m.admitted.filter(a => now - a.at < 10_000 && !listed.some(l => l.description === a.description))
  return listed.length + m.admitted.length
}

/** The question dialog: Sonnet, the costly model once, for the session, or no. */
async function ask($: EngineInterface, e: AgentSpawnInput, model: string): Promise<'sonnet' | 'costly' | { no: string }> {
  if ((await $.session.surfaces()).length === 0) return 'sonnet'
  const name = /fable|mythos/i.test(model) ? 'Fable' : 'Opus'
  const options = ['Run on Sonnet', `Run on ${name}`, `${name} for this session`, 'Cancel']
  let answer: string
  try {
    answer = await $.ui.ask(`Start the sub-agent "${e.description}" on ${name}?`, { header: 'Sub-agent', options })
  } catch {
    return { no: 'the question was dismissed' }
  }
  if (answer === options[0]) return 'sonnet'
  if (answer === options[2]) m.isCostlyAllowed = true
  if (answer === options[1] || answer === options[2]) return 'costly'
  return { no: answer === options[3] ? 'the user pressed Cancel' : `the user answered: ${answer}` }
}

async function decide($: EngineInterface, e: AgentSpawnInput, maxParallel: number, onOpus: OnOpus): Promise<Decision> {
  if (maxParallel > 0) {
    const n = await running($)
    if (n >= maxParallel) {
      return { deny: `subagent-guard: ${n} sub-agents are already running and the limit is ${maxParallel}. Wait for one to finish, or do this part in the main session.` }
    }
  }
  let spawn = e
  if (!e.fork && onOpus !== 'allow' && !m.isCostlyAllowed) {
    const model = await modelOf($, e)
    if (isCostly(model)) {
      const choice = onOpus === 'sonnet' ? 'sonnet' : await ask($, e, model)
      if (typeof choice === 'object') return { deny: `subagent-guard: not started on ${model}: ${choice.no}. Do this part in the main session, or ask the user.` }
      if (choice === 'sonnet') {
        spawn = { ...e, model: 'sonnet' }
        $.ui.log(`subagent-guard: "${e.description}" runs on Sonnet instead of ${model}.`)
      }
    }
  }
  m.admitted.push({ description: e.description, at: await $.clock.now() })
  return { spawn }
}

export const register: Register = (on, options) => {
  const maxParallel = Math.max(0, Math.floor(Number(options.maxParallel ?? 3) || 0))
  const onOpus = onOpusFrom(options.onOpus)

  on('agent.spawn', async ($, e, next) => {
    if (e.workflow || e.resume) return next(e)
    // One decision at a time, so parallel calls are counted one after another and asked one after another.
    const turn = m.queue.then(() => decide($, e, maxParallel, onOpus))
    m.queue = turn.catch(() => undefined)
    const d = await turn
    return 'deny' in d ? { deny: d.deny } : next(d.spawn)
  })
}
