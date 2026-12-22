// The band: host elements and theme colours only, laid out as the other mods.

import type { Elements, RenderElement } from 'claude-code'

import type { HeldPrompt, PlanLimit, Scope } from '../types'
import { fmtUsd, fraction, LEVEL_COLOR, levelOf } from './money'
import { SVG_H, trackCells, trackSvg } from './track'

type Els = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button' | 'Raster'>
type DeskSvg = Elements['desktop']['Svg']

// The chevron as where-am-i, cache-warm and context-diet draw it: ▾ / ▸ on the terminal, the Lucide chip on the desktop.
const CHIP = 16
const chevronSvg = (isCollapsed: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${CHIP}" height="${CHIP}" viewBox="0 0 24 24"><style>.c{stroke:#C2C0B6}` +
  `@media (prefers-color-scheme:light){.c{stroke:#3D3D3A}}</style>` +
  `<path class="c" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="${isCollapsed ? 'm6 9 6 6 6-6' : 'm18 15-6-6-6 6'}"/></svg>`

function chevronFor(E: Els, isDesktop: boolean, isCollapsed: boolean, toggle: () => void): RenderElement {
  const { Box, Button } = E
  if (!isDesktop) return <Button key="collapse" plain dimColor label={isCollapsed ? '▸' : '▾'} onPress={toggle} />
  const Svg = (E as unknown as { Svg: DeskSvg }).Svg
  return (
    <Box key="collapse-cell" width={3} height={1} flexShrink={0} justifyContent="center" alignItems="center">
      <Svg source={chevronSvg(isCollapsed)} alt={isCollapsed ? 'expand the spend band' : 'collapse the spend band'} width={CHIP} height={CHIP} />
      <Box position="absolute" top={0} left={0} right={0} bottom={0} justifyContent="center" alignItems="center">
        <Button key="collapse" plain label={'  '} onPress={toggle} />
      </Box>
    </Box>
  )
}

const LABEL_W = 8
// the percent's own column, so the detail after it starts at the same place on every row
const PCT_W = 5

/** One budget row: what it covers, what it spent, what it may spend, and a dim note after. */
export type Row = { scope: Scope; label: string; spentUsd: number | null; budgetUsd: number; note?: string }

export type Model = {
  spentUsd: number | null
  turnUsd: number | null
  /** What the next message pays to re-cache the context, while the cache may be cold. */
  coldUsd: number | null
  turns: number
  rows: Row[]
  plan: PlanLimit | null
  held: HeldPrompt | null
  isCollapsed: boolean
  /** The terminal's background is light: the Raster track paints its own cells. */
  isLight: boolean
}

export type Actions = { toggle: () => void; cancel: () => void; proceed: () => void }

/** The budget closest to (or furthest past) its limit; the organization's limit counts. */
export function tightest(rows: Row[], plan: PlanLimit | null): { label: string; f: number; text: string } | null {
  let best: { label: string; f: number; text: string } | null = null
  for (const r of rows) {
    const f = fraction(r.spentUsd, r.budgetUsd)
    const label = r.label.toLowerCase()
    if (f !== null && (best === null || f > best.f)) best = { label, f, text: `${Math.round(f * 100)}% of ${fmtUsd(r.budgetUsd)} ${label}` }
  }
  if (plan && (best === null || plan.percentUsed / 100 > best.f)) best = { label: 'organization', f: plan.percentUsed / 100, text: `${Math.round(plan.percentUsed)}% of the organization limit` }
  return best
}

export function band(E: Els, m: Model, width: number, isDesktop: boolean, a: Actions): RenderElement {
  const { Box, Text, Button, Raster } = E
  const top = tightest(m.rows, m.plan)
  const color = LEVEL_COLOR[levelOf(top?.f ?? null)]
  const chevron = chevronFor(E, isDesktop, m.isCollapsed, a.toggle)
  const heldLabel = m.held ? m.rows.find(r => r.scope === m.held?.scope)?.label.toLowerCase() : undefined

  const header = (
    <Box flexDirection="row" columnGap={1}>
      <Text color={m.held ? 'error' : color}>{m.held ? '⚠' : '$'}</Text>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text wrap="truncate-end">
          <Text bold>{m.held ? `Budget reached${heldLabel ? ` (${heldLabel})` : ''}` : 'Spend'}</Text>
          <Text dimColor>
            {` · ${fmtUsd(m.spentUsd)} session${m.turnUsd !== null ? ` · ${fmtUsd(m.turnUsd)} last turn` : ''}${m.coldUsd !== null && m.coldUsd >= 0.01 ? ` · next ≥${fmtUsd(m.coldUsd)} (cold cache)` : ''}`}
          </Text>
          {m.isCollapsed && top ? <Text dimColor>{` · ${top.text}`}</Text> : null}
        </Text>
      </Box>
      {chevron}
    </Box>
  )
  if (m.isCollapsed) return <Box key="spend-meter" flexDirection="column">{header}</Box>

  const barW = Math.max(16, Math.min(32, width - 40))
  const Svg = isDesktop ? (E as unknown as { Svg: DeskSvg }).Svg : null
  const trackW = Math.max(120, Math.min(360, width * 8 - 420))
  // the knob carries what was spent; the organization reports a share only, so its knob stays bare
  const meter = (key: string, label: string, f: number, knob: string, detail: string) => {
    const lvl = levelOf(f)
    const figure = `${Math.round(f * 100)}%`
    return (
      <Box key={key} flexDirection="row" columnGap={1} alignItems="center">
        <Box width={LABEL_W} flexShrink={0}>
          <Text dimColor>{label}</Text>
        </Box>
        {Svg ? (
          <Svg source={trackSvg(f, trackW, lvl, knob)} alt={`${label}: ${figure}`} width={trackW} height={SVG_H} />
        ) : (
          <Raster key={`track-${key}`} columns={barW} rows={1} cells={trackCells(f, barW, lvl, m.isLight, knob)} />
        )}
        <Box width={PCT_W} flexShrink={0} justifyContent="flex-end">
          <Text color={LEVEL_COLOR[lvl]}>{figure}</Text>
        </Box>
        <Box flexShrink={1} minWidth={0}>
          <Text dimColor wrap="truncate-end">{detail}</Text>
        </Box>
      </Box>
    )
  }
  const lines: RenderElement[] = []
  for (const r of m.rows) {
    const f = fraction(r.spentUsd, r.budgetUsd)
    if (f !== null) lines.push(meter(r.scope, r.label, f, fmtUsd(r.spentUsd), `of ${fmtUsd(r.budgetUsd)}${r.note ? ` · ${r.note}` : ''}`))
  }
  if (m.plan) lines.push(meter('plan', 'Org', m.plan.percentUsed / 100, '', `organization limit${m.plan.resetsAt ? ` · resets ${m.plan.resetsAt.slice(0, 10)}` : ''}`))
  return (
    <Box key="spend-meter" flexDirection="column" rowGap={1}>
      <Box flexDirection="column">
        {header}
        {lines.length > 0 ? lines : <Text dimColor>{`No budget set · ${m.turns} turn${m.turns === 1 ? '' : 's'} · /spend-meter-budget month 180`}</Text>}
      </Box>
      {m.held ? (
        <Box flexDirection="row" columnGap={1}>
          <Button key="cancel" label="Cancel prompt" hotkey="c" variant="primary" autoFocus onPress={a.cancel} />
          <Button key="proceed" label="Continue anyway" hotkey="a" onPress={a.proceed} />
        </Box>
      ) : null}
    </Box>
  )
}
