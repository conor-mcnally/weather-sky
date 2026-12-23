import type { ClientModule, ClientSurface } from 'claude-code'

import type { Amount, FallProps } from '../types'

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
  /** Falls and looks like snow; in sleet, every other drop. */
  isSnowy: boolean
  /** A gust's cells, its `@` included; 0 for anything that falls or drifts. */
  length: number
}

type Sim = {
  props: FallProps
  columns: number
  rows: number
  drops: Drop[]
  tick: number
  /** The tick a storm next glimmers at. */
  nextFlashTick: number
  /** This tick, a storm's drops are drawn brighter. */
  isFlashing: boolean
  /** Where heavy rain just landed on the bottom row, and for how many more ticks. */
  splashes: { col: number; ticks: number }[]
}

type State = { sim: Sim; frame: number }

const TICK_MS = 140

// Cells per drop: higher is sparser. Kept sparse on purpose, so it stays in the
// background.
const SPACING = { snow: 170, rain: 210, sleet: 190, fog: 260, storm: 210, gust: 0 } as const

const SNOW_GLYPHS = { near: '·', far: '.', big: '*' } as const
const RAIN_GLYPHS = { near: '│', far: '╵', big: '│' } as const
const DRIZZLE_GLYPHS = { near: ',', far: "'", big: ',' } as const
const SLANT_GLYPHS = { near: '╲', far: '╲', big: '╲' } as const
const FOG_GLYPHS = { near: '~', far: '-', big: '~' } as const

/** A storm's glimmer: lighter than the rain, still muted. */
const FLASH_COLOR = '#9fb4c8'

/** Ticks until a storm next glimmers: 20 to 40 seconds. */
const ticksToFlash = () => Math.round((20000 + Math.random() * 20000) / TICK_MS)

const COLORS = { snow: '#8d97a6', rain: '#5a7590', sleet: '#5a7590', fog: '#7d848c', storm: '#5a7590', gust: '#7d848c' } as const

/** Columns a tick the wind carries a rain drop, by wind level; snow goes half as far. */
const DRIFT = [0, 0.15, 0.4, 0.8] as const
/** Fog drifts a little even on a still day. */
const FOG_DRIFT = 0.1

// Cells per rain drop, by how hard it's raining.
// Heavy rain is kept cosy: thicker than rain, never a wall of it.
const RAIN_SPACING: Record<Amount, number> = { drizzle: 420, light: 300, moderate: 210, heavy: 120 }

/** Only some heavy drops splash as they land, so it's the odd splash, not a flicker. */
const SPLASH_CHANCE = 1 / 3

/** Splashes land on the bottom row, a `⁔` then a `˙`. */
const SPLASH_GLYPHS = ['˙', '⁔'] as const

const isFog = (sim: Sim) => sim.props.kind === 'fog'
/** How hard the rain in this sky falls: a storm always pours; sleet and the rest fall as everyday rain. */
const rainAmount = (sim: Sim): Amount =>
  sim.props.kind === 'storm' ? 'heavy' : sim.props.kind === 'rain' ? sim.props.amount : 'moderate'
const isGust = (sim: Sim) => sim.props.kind === 'gust'

/**
 * A cartoon gust, `~~~~~~~~@`, blowing left to right on one row: 8 to 14 cells
 * when windy, 15 to 20 at gale. Its x is the `@`'s column. A new one starts just
 * off the left edge, on a row no other gust is on, so two never run together.
 */
const newGust = (sim: Sim, isAnywhere: boolean, others: readonly Drop[]): Drop => {
  const taken = new Set(others.map(other => other.y))
  const free = Array.from({ length: sim.rows }, (_, row) => row).filter(row => !taken.has(row))
  const isGale = sim.props.wind >= 3
  const length = isGale ? 15 + Math.floor(Math.random() * 6) : 8 + Math.floor(Math.random() * 7)

  return {
    // Back on screen within a few ticks, so the sky never goes empty for long.
    x: isAnywhere ? Math.random() * sim.columns : -Math.random() * 12,
    y: free[Math.floor(Math.random() * free.length)] ?? Math.floor(Math.random() * sim.rows),
    speed: isGale ? 3 + Math.random() * 1.5 : 2 + Math.random(),
    sway: 0,
    phase: 0,
    isNear: true,
    isSnowy: false,
    length,
  }
}

const driftOf = (sim: Sim, drop: Drop): number => {
  const wind = DRIFT[sim.props.wind] ?? 0
  if (isFog(sim)) {
    return FOG_DRIFT + wind / 2
  }

  return drop.isSnowy ? wind / 2 : wind
}

/** Rows a tick: drizzle drifts down, a downpour falls steadily, a little faster than rain. */
const rainSpeed = (amount: Amount, isNear: boolean): number =>
  amount === 'drizzle' ? (isNear ? 0.4 : 0.25) + Math.random() * 0.15
  : amount === 'heavy' ? (isNear ? 1.0 : 0.65) + Math.random() * 0.3
  : (isNear ? 0.9 : 0.55) + Math.random() * 0.35

const newDrop = (sim: Sim, isAnywhere: boolean, index: number): Drop => {
  const isNear = Math.random() < 0.35
  const kind = sim.props.kind
  const isSnowy = kind === 'snow' || (kind === 'sleet' && index % 2 === 1)
  const speed = isFog(sim)
    ? 0
    : isSnowy
      ? (isNear ? 0.22 : 0.12) + Math.random() * 0.1
      : rainSpeed(rainAmount(sim), isNear)

  return {
    x: Math.random() * sim.columns,
    // Fog never falls, so it starts anywhere and stays on its row.
    y: isAnywhere || isFog(sim) ? Math.random() * sim.rows : -Math.random() * 4,
    speed,
    sway: isSnowy ? 0.3 + Math.random() * 0.5 : 0,
    phase: Math.random() * Math.PI * 2,
    isNear,
    isSnowy,
    length: 0,
  }
}

const seed = (sim: Sim) => {
  const kind = sim.props.kind
  const spacing =
    kind === 'rain' || kind === 'storm' ? RAIN_SPACING[rainAmount(sim)] : SPACING[kind] / (sim.props.isHeavy ? 2 : 1)
  sim.nextFlashTick = sim.tick + ticksToFlash()
  sim.isFlashing = false
  sim.splashes = []
  if (isGust(sim)) {
    sim.drops = []
    // One gust a row at most: never more gusts than rows.
    const count = Math.min(sim.props.wind >= 3 ? 4 : 3, sim.rows)
    for (let i = 0; i < count; i++) {
      sim.drops.push(newGust(sim, true, sim.drops))
    }

    return
  }
  const count = Math.min(400, Math.max(3, Math.round((sim.columns * sim.rows) / spacing)))
  sim.drops = []
  for (let i = 0; i < count; i++) {
    sim.drops.push(newDrop(sim, true, i))
  }
}

const step = (sim: Sim) => {
  sim.tick += 1
  // One tick of brighter drops now and then; never the whole window.
  sim.isFlashing = sim.props.kind === 'storm' && sim.tick >= sim.nextFlashTick
  if (sim.isFlashing) {
    sim.nextFlashTick = sim.tick + ticksToFlash()
  }
  sim.splashes = sim.splashes.map(splash => ({ ...splash, ticks: splash.ticks - 1 })).filter(splash => splash.ticks > 0)
  const isSplashing = rainAmount(sim) === 'heavy'
  for (let i = 0; i < sim.drops.length; i++) {
    const drop = sim.drops[i]
    if (drop === undefined) {
      continue
    }
    if (isGust(sim)) {
      // Blown off the right edge, its tail too: a new one on another row.
      drop.x += drop.speed
      if (drop.x - drop.length + 1 >= sim.columns) {
        sim.drops[i] = newGust(sim, false, sim.drops.filter(other => other !== drop))
      }
      continue
    }
    drop.y += drop.speed
    // The wind carries drops off the right edge and back in on the left.
    drop.x = sim.columns > 0 ? (drop.x + driftOf(sim, drop)) % sim.columns : drop.x
    if (drop.y >= sim.rows) {
      // Heavy rain lands with a splash, on the bottom row only.
      if (isSplashing && !drop.isSnowy && sim.columns > 0 && Math.random() < SPLASH_CHANCE) {
        sim.splashes.push({ col: Math.floor(drop.x) % sim.columns, ticks: 2 })
      }
      sim.drops[i] = newDrop(sim, false, i)
    }
  }
}

const glyphsOf = (sim: Sim, drop: Drop) =>
  isFog(sim) ? FOG_GLYPHS
  : drop.isSnowy ? SNOW_GLYPHS
  : rainAmount(sim) === 'drizzle' ? DRIZZLE_GLYPHS
  : sim.props.wind >= 2 ? SLANT_GLYPHS
  : RAIN_GLYPHS

const draw = (sim: Sim): string => {
  const grid: string[][] = []
  for (let r = 0; r < sim.rows; r++) {
    grid.push(new Array<string>(sim.columns).fill(' '))
  }
  for (const drop of sim.drops) {
    const row = Math.floor(drop.y)
    if (row < 0 || row >= sim.rows) {
      continue
    }
    if (drop.length > 0) {
      // A gust: its `@` at x, its tail to the left, cut at both edges.
      const gustLine = grid[row]
      const head = Math.floor(drop.x)
      for (let k = 0; k < drop.length && gustLine !== undefined; k++) {
        const col = head - k
        if (col >= 0 && col < sim.columns) {
          gustLine[col] = k === 0 ? '@' : '~'
        }
      }
      continue
    }
    const sway = drop.sway * Math.sin(drop.phase + sim.tick * 0.12)
    const col = ((Math.round(drop.x + sway) % sim.columns) + sim.columns) % sim.columns
    const isBig = sim.props.isHeavy && drop.isNear && drop.phase < 1
    const line = grid[row]
    if (line === undefined) {
      continue
    }
    const glyphs = glyphsOf(sim, drop)
    const glyph = isBig ? glyphs.big : drop.isNear ? glyphs.near : glyphs.far
    line[col] = glyph
    // In a downpour the nearer drops stream two rows long, thin, along the slant when windy.
    if (rainAmount(sim) === 'heavy' && drop.isNear && !drop.isSnowy && row > 0) {
      const above = grid[row - 1]
      const aboveCol = glyphs === SLANT_GLYPHS ? col - 1 : col
      if (above !== undefined && aboveCol >= 0 && above[aboveCol] === ' ') {
        above[aboveCol] = glyph
      }
    }
  }
  const bottom = grid[sim.rows - 1]
  for (const splash of sim.splashes) {
    if (bottom !== undefined && splash.col >= 0 && splash.col < sim.columns) {
      bottom[splash.col] = SPLASH_GLYPHS[splash.ticks - 1] ?? '˙'
    }
  }

  return grid.map(line => line.join('')).join('\n')
}

const Fall: ClientModule<FallProps, State> = (props, surface: ClientSurface<State>) => {
  const { Box, Text } = surface.elements
  const columns = surface.columns
  const rows = surface.rows

  if (surface.state === undefined) {
    const sim: Sim = { props, columns, rows, drops: [], tick: 0, nextFlashTick: 0, isFlashing: false, splashes: [] }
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
  // Gusts change shape with the wind, so a new wind brings new gusts.
  const isNewWeather =
    sim.props.kind !== props.kind ||
    sim.props.isHeavy !== props.isHeavy ||
    sim.props.amount !== props.amount ||
    (props.kind === 'gust' && sim.props.wind !== props.wind)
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
  // A glimmer caught as the window loses focus, or as motion is reduced, goes out.
  const isLit = sim.isFlashing && surface.isWindowFocused && !surface.isMotionReduced

  return (
    <Text color={isLit ? FLASH_COLOR : COLORS[props.kind]} dimColor={!isLit} wrap="clip">
      {draw(sim)}
    </Text>
  )
}

export default Fall
