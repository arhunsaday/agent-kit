// The band: host elements and theme colours only, laid out as the other mods.

import type { Elements, RenderElement } from 'claude-code'

import type { HeldPrompt } from '../types'
import { bar, fmtUsd, fraction, LEVEL_COLOR, levelOf } from './money'

type Els = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button'>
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

// The desktop track as plan-progress draws its own: a pill on a grey track, a soft fill and a knob in the state colour.
const TRACK_H = 22
const FIGURE_SPACE = String.fromCharCode(0x2007)
const LEVEL_HEX = { ok: '#18883A', near: '#AD6400', over: '#C5353E' } as const

function trackSvg(f: number, W: number, hex: string): string {
  const H = TRACK_H
  const KW = 8
  const x = Math.max(0, Math.min(1, f)) * (W - KW)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs><clipPath id="pill"><rect width="${W}" height="${H}" rx="${H / 2}"/></clipPath>` +
    `<linearGradient id="fill" x1="0" x2="${(x + KW).toFixed(1)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${hex}" stop-opacity=".05"/><stop offset="1" stop-color="${hex}" stop-opacity=".33"/></linearGradient></defs>` +
    `<g clip-path="url(#pill)"><rect width="${W}" height="${H}" fill="#808080" fill-opacity=".16"/><rect width="${(x + KW).toFixed(1)}" height="${H}" fill="url(#fill)"/></g>` +
    `<rect x="${x.toFixed(1)}" width="${KW}" height="${H}" rx="${H / 2}" fill="${hex}"/></svg>`
  )
}

export type Model = {
  spentUsd: number | null
  turnUsd: number | null
  turns: number
  budgetUsd: number
  held: HeldPrompt | null
  isCollapsed: boolean
}

export type Actions = { toggle: () => void; cancel: () => void; proceed: () => void }

export function band(E: Els, m: Model, width: number, isDesktop: boolean, a: Actions): RenderElement {
  const { Box, Text, Button } = E
  const f = fraction(m.spentUsd, m.budgetUsd)
  const color = LEVEL_COLOR[levelOf(f)]
  const chevron = chevronFor(E, isDesktop, m.isCollapsed, a.toggle)
  const pctNum = f === null ? 0 : Math.round(f * 100)
  const pct = f === null ? '' : `${pctNum}% of ${fmtUsd(m.budgetUsd)}`

  const header = (
    <Box flexDirection="row" columnGap={1}>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text wrap="truncate-end">
          <Text color={m.held ? 'error' : color}>{m.held ? '⚠ ' : '$ '}</Text>
          <Text bold>{m.held ? 'Budget reached' : 'Spend'}</Text>
          <Text dimColor>{` · ${fmtUsd(m.spentUsd)} session · ${fmtUsd(m.turnUsd)} last turn`}</Text>
          {m.isCollapsed && pct ? <Text dimColor>{` · ${pct}`}</Text> : null}
        </Text>
      </Box>
      {chevron}
    </Box>
  )
  if (m.isCollapsed) return <Box key="spend-meter" flexDirection="column">{header}</Box>

  const b = bar(f ?? 0, Math.max(10, Math.min(25, width - 24)))
  const Svg = isDesktop ? (E as unknown as { Svg: DeskSvg }).Svg : null
  const trackW = Math.max(120, Math.min(520, width * 8 - 220))
  return (
    <Box key="spend-meter" flexDirection="column" rowGap={1}>
      <Box flexDirection="column">
        {header}
        {f === null ? (
          <Text dimColor>{`No budget set · ${m.turns} turn${m.turns === 1 ? '' : 's'} · /spend-meter-budget 5`}</Text>
        ) : (
          <Box flexDirection="row" columnGap={1} alignItems="center">
            <Text dimColor>{'Budget'}</Text>
            {Svg ? (
              <Svg source={trackSvg(f, trackW, LEVEL_HEX[levelOf(f)])} alt={`Budget: ${pct}`} width={trackW} height={TRACK_H} />
            ) : (
              <Text>
                <Text color={color}>{b.filled}</Text>
                <Text dimColor>{b.empty}</Text>
              </Text>
            )}
            <Text color={color}>{`${String(pctNum).padStart(3, FIGURE_SPACE)}%`}</Text>
            <Text dimColor>{`of ${fmtUsd(m.budgetUsd)}`}</Text>
          </Box>
        )}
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
