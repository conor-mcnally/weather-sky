import type { ClientModule, ClientSurface } from 'claude-code'

import type { FallProps } from '../types'

// The falling layer itself. It runs in the terminal's own drawing thread, on the
// terminal's frame clock, so the animation costs the hooks module nothing: the
// hooks module only hands it what falls and how much.

type Drop = {
  x: number
  y: number
  /** Rows a tick. */
  speed: number
  /** How far a snowflake sways side to side, in columns. */
  sway: number
  phase: number
  /** Nearer drops are drawn a little bolder. */
  isNear: boolean
}

type Sim = {
  props: FallProps
  columns: number
  rows: number
  drops: Drop[]
  tick: number
}

type State = { sim: Sim; frame: number }

const TICK_MS = 140

// Cells per drop: higher is sparser. Kept sparse on purpose, so it stays in the
// background.
const SPACING = { snow: 170, rain: 210, sleet: 210, fog: 170, storm: 210 } as const

const SNOW_GLYPHS = { near: '·', far: '.', big: '*' } as const
const RAIN_GLYPHS = { near: '│', far: '╵', big: '│' } as const
const GLYPHS = { snow: SNOW_GLYPHS, rain: RAIN_GLYPHS, sleet: RAIN_GLYPHS, fog: SNOW_GLYPHS, storm: RAIN_GLYPHS } as const

const COLORS = { snow: '#8d97a6', rain: '#5a7590', sleet: '#5a7590', fog: '#8d97a6', storm: '#5a7590' } as const

const newDrop = (sim: Sim, isAnywhere: boolean): Drop => {
  const isNear = Math.random() < 0.35
  const isRain = sim.props.kind === 'rain' || sim.props.kind === 'sleet' || sim.props.kind === 'storm'
  const speed = isRain
    ? (isNear ? 0.9 : 0.55) + Math.random() * 0.35
    : (isNear ? 0.22 : 0.12) + Math.random() * 0.1

  return {
    x: Math.random() * sim.columns,
    y: isAnywhere ? Math.random() * sim.rows : -Math.random() * 4,
    speed,
    sway: isRain ? 0 : 0.3 + Math.random() * 0.5,
    phase: Math.random() * Math.PI * 2,
    isNear,
  }
}

const seed = (sim: Sim) => {
  const spacing = SPACING[sim.props.kind] / (sim.props.isHeavy ? 2 : 1)
  const count = Math.min(400, Math.max(3, Math.round((sim.columns * sim.rows) / spacing)))
  sim.drops = []
  for (let i = 0; i < count; i++) {
    sim.drops.push(newDrop(sim, true))
  }
}

const step = (sim: Sim) => {
  sim.tick += 1
  for (let i = 0; i < sim.drops.length; i++) {
    const drop = sim.drops[i]
    if (drop === undefined) {
      continue
    }
    drop.y += drop.speed
    if (drop.y >= sim.rows) {
      sim.drops[i] = newDrop(sim, false)
    }
  }
}

const draw = (sim: Sim): string => {
  const glyphs = GLYPHS[sim.props.kind]
  const grid: string[][] = []
  for (let r = 0; r < sim.rows; r++) {
    grid.push(new Array<string>(sim.columns).fill(' '))
  }
  for (const drop of sim.drops) {
    const row = Math.floor(drop.y)
    if (row < 0 || row >= sim.rows) {
      continue
    }
    const sway = drop.sway * Math.sin(drop.phase + sim.tick * 0.12)
    const col = ((Math.round(drop.x + sway) % sim.columns) + sim.columns) % sim.columns
    const isBig = sim.props.isHeavy && drop.isNear && drop.phase < 1
    const line = grid[row]
    if (line === undefined) {
      continue
    }
    line[col] = isBig ? glyphs.big : drop.isNear ? glyphs.near : glyphs.far
  }

  return grid.map(line => line.join('')).join('\n')
}

const Fall: ClientModule<FallProps, State> = (props, surface: ClientSurface<State>) => {
  const { Box, Text } = surface.elements
  const columns = surface.columns
  const rows = surface.rows

  if (surface.state === undefined) {
    const sim: Sim = { props, columns, rows, drops: [], tick: 0 }
    seed(sim)
    surface.every(TICK_MS, () => {
      const current = surface.state
      // Rest while nobody is looking, or for someone who asked for less motion.
      if (current === undefined || !surface.isWindowFocused || surface.isMotionReduced) {
        return
      }
      step(current.sim)
      surface.setState({ sim: current.sim, frame: current.frame + 1 })
    })
    surface.setState({ sim, frame: 0 })

    return <Box />
  }

  const sim = surface.state.sim
  const isNewWeather = sim.props.kind !== props.kind || sim.props.isHeavy !== props.isHeavy
  const isResized = sim.columns !== columns || sim.rows !== rows
  sim.props = props
  sim.columns = columns
  sim.rows = rows
  if (isNewWeather || isResized) {
    seed(sim)
  }

  if (columns <= 0 || rows <= 0) {
    return <Box />
  }

  return (
    <Text color={COLORS[props.kind]} dimColor wrap="clip">
      {draw(sim)}
    </Text>
  )
}

export default Fall
