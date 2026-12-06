// The band: host elements and theme colours only, laid out as the other mods.

import type { Elements, RenderElement } from 'claude-code'

import type { Offender } from './diet'

type Els = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button'>
type DeskSvg = Elements['desktop']['Svg']

// The chevron as where-am-i and cache-warm draw it: ▾ / ▸ on the terminal, the Lucide chip on the desktop.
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
      <Svg source={chevronSvg(isCollapsed)} alt={isCollapsed ? 'expand the context band' : 'collapse the context band'} width={CHIP} height={CHIP} />
      <Box position="absolute" top={0} left={0} right={0} bottom={0} justifyContent="center" alignItems="center">
        <Button key="collapse" plain label={'  '} onPress={toggle} />
      </Box>
    </Box>
  )
}

export type Model = {
  percent: number | null
  threshold: number
  offenders: Offender[]
  isCollapsed: boolean
}

export type Actions = { toggle: () => void; compact: () => void }

export function band(E: Els, m: Model, isDesktop: boolean, a: Actions): RenderElement {
  const { Box, Text, Button } = E
  const isOver = m.percent !== null && m.percent >= m.threshold
  const color = isOver ? 'warning' : 'suggestion'
  const chevron = chevronFor(E, isDesktop, m.isCollapsed, a.toggle)
  const n = m.offenders.length

  const header = (
    <Box flexDirection="row" columnGap={1}>
      <Text color={color}>{'◐'}</Text>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text wrap="truncate-end">
          <Text bold>Context diet</Text>
          <Text dimColor>
            {`${m.percent === null ? '' : ` · ${m.percent}% of the window`}${n ? ` · ${n} offender${n === 1 ? '' : 's'}` : ''}${isOver ? ` · over ${m.threshold}%` : ''}`}
          </Text>
        </Text>
      </Box>
      {chevron}
    </Box>
  )
  if (m.isCollapsed) return <Box key="context-diet" flexDirection="column">{header}</Box>

  return (
    <Box key="context-diet" flexDirection="column" rowGap={1}>
      <Box flexDirection="column">
        {header}
        {m.offenders.map(o => (
          <Box flexDirection="row" columnGap={1}>
            <Text color="warning">{'▪'}</Text>
            <Box flexShrink={1} minWidth={0}>
              <Text wrap="truncate-end">
                <Text>{o.label}</Text>
                <Text dimColor>{` · ${o.detail}`}</Text>
              </Text>
            </Box>
          </Box>
        ))}
      </Box>
      {isOver ? (
        <Box flexDirection="row" columnGap={1}>
          <Button key="compact" label="Compact" hotkey="c" variant="primary" onPress={a.compact} />
        </Box>
      ) : null}
    </Box>
  )
}
