import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import { fallOf, skyOf, windLevelOf } from './register'

const UNDERLAY = {
  plugin: 'weather-sky',
  surface: 'terminal',
  component: 'Underlay',
  props: { columns: 60, rows: 20, isWorking: false, view: {} },
} as const

const STRIP = {
  plugin: 'weather-sky',
  surface: 'terminal',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 6,
    bodyColumns: 60,
    scroll: { offset: 0, bodyRows: 6 },
    view: {},
  },
} as const

/** Answers the two Open-Meteo calls: Galway, then the given weather code and, when given, wind in km/h. */
const weatherAt = (code: number, wind?: number) => (_: unknown, e: { url: string }) => ({
  value: {
    ok: true,
    status: 200,
    headers: {},
    text: e.url.includes('geocoding')
      ? JSON.stringify({ results: [{ name: 'Galway', latitude: 53.27, longitude: -9.05 }] })
      : JSON.stringify({ current: wind === undefined ? { weather_code: code } : { weather_code: code, wind_speed_10m: wind } }),
  },
})

type World = {
  /** What the store holds at the start. */
  store?: Readonly<Record<string, unknown>>
  /** Where the Mac says it is, as the helper prints it; left out, it can't say. */
  mac?: { latitude: number; longitude: number; name: string }
  /** Counts each run of the helper. */
  asked?: { mac: number }
}

/** Stands in for the engine beneath the mod: store, clock, commands, start, and a Mac that can't say where it is unless told. */
const world = (on: On, { store, mac, asked }: World = {}) => {
  mock.store(on, store)
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'sky' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.info', () => ({ value: { platform: 'macos' } }) as never)
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data' } }))
  on('process.run', ((_: unknown, e: { argv: readonly string[] }) => {
    if (e.argv.some(part => part.endsWith('locate.sh')) && asked) {
      asked.mac += 1
    }

    return {
      value: mac === undefined
        ? { exitCode: 1, stdout: '', stderr: 'denied\n' }
        : { exitCode: 0, stdout: `${JSON.stringify(mac)}\n`, stderr: '' },
    }
  }) as never)

  return clock
}

test('weather codes read as snow, rain, sleet, fog, storm or nothing', () => {
  expect(skyOf(73, 'X', 0).kind).toBe('snow')
  expect(skyOf(75, 'X', 0).isHeavy).toBe(true)
  expect(skyOf(61, 'X', 0).kind).toBe('rain')
  expect(skyOf(45, 'X', 0).kind).toBe('fog')
  expect(skyOf(48, 'X', 0).kind).toBe('fog')
  expect(skyOf(66, 'X', 0).kind).toBe('sleet')
  expect(skyOf(56, 'X', 0).kind).toBe('sleet')
  expect(skyOf(95, 'X', 0).kind).toBe('storm')
  expect(skyOf(95, 'X', 0).isHeavy).toBe(true)
  expect(skyOf(2, 'X', 0).kind).toBe(null)
  expect(skyOf(3, 'X', 0).words).toBe('overcast')
})

test('wind speeds read as levels', () => {
  expect([0, 11.9, 12, 29.9, 30, 49.9, 50, 120].map(windLevelOf)).toEqual([0, 0, 1, 1, 2, 2, 3, 3])
  expect(skyOf(61, 'X', 0, 35).wind).toBe(2)
  expect(skyOf(61, 'X', 0).wind).toBe(0)
  expect(skyOf(61, 'X', 0, Number.NaN).wind).toBe(0)
})

test('weather kept from before wind was read draws calm', () => {
  const old = { kind: 'rain', isHeavy: false, place: 'X', words: 'rain', at: 0 } as const
  expect(fallOf('auto', old)).toEqual({ kind: 'rain', isHeavy: false, wind: 0, amount: 'moderate' })
  expect(fallOf('fog', { ...old, wind: 3 })).toEqual({ kind: 'fog', isHeavy: false, wind: 3, amount: 'moderate' })
})

test('/sky says how windy it is', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(61, 20) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect((await $.command.run({ command: 'sky', args: '' })).text).toContain('light rain, breezy')
})

test('/sky takes the new words and lists them when it does not know one', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(2) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  for (const word of ['sleet', 'fog', 'storm']) {
    expect((await $.command.run({ command: 'sky', args: word })).text).toContain(`Showing ${word}`)
  }
  expect((await $.command.run({ command: 'sky', args: 'hail' })).text).toMatch(/snow, drizzle, rain, downpour, sleet, fog, storm, windy, gale, off, auto or refresh/)
})

test('snow where the person is falls behind the window', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(73) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // The look-up runs unawaited: let it finish.
  await clock.settle()

  const ui = await $.ui.mount(UNDERLAY)
  await ui.resize({ columns: 60, rows: 20 })
  await ui.advance(2000)
  const drawn = await ui.find({ type: 'Text', in: 'sky' })
  expect(drawn?.text ?? '').toMatch(/[.·]/)
  expect((drawn?.text ?? '').split('\n')).toHaveLength(20)
  await ui.unmount()
})

test('with no town set, the place comes from the connection', async ($, on) => {
  on('http.fetch', ((_: unknown, e: { url: string }) => ({
    value: {
      ok: true,
      status: 200,
      headers: {},
      text: e.url.includes('ipinfo')
        ? JSON.stringify({ city: 'Galway', country: 'IE', loc: '53.27,-9.05' })
        : JSON.stringify({ current: { weather_code: 73 } }),
    },
  })) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  const ui = await $.ui.mount(UNDERLAY)
  await ui.resize({ columns: 60, rows: 20 })
  await ui.advance(2000)
  expect((await ui.find({ type: 'Text', in: 'sky' }))?.text ?? '').toMatch(/[.·]/)
  await ui.unmount()
})

test('a dry day draws nothing', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(2) as never)
  // Nothing sits beneath: the engine's own answer stands in as an empty Box.
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)

    return <Box key="engine" />
  })
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // The look-up runs unawaited: let it finish.
  await clock.settle()

  const ui = await $.ui.mount(UNDERLAY)
  expect(await ui.find({ key: 'sky' })).toBeUndefined()
  await ui.unmount()
})

test('outside fullscreen, rain falls in a strip above the prompt', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(63) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // The look-up runs unawaited: let it finish.
  await clock.settle()

  const ui = await $.ui.mount({ ...STRIP, viewport: { columns: 60, rows: 30, isFullscreen: false } })
  await ui.resize({ columns: 60, rows: 2 })
  await ui.advance(2000)
  const drawn = await ui.find({ type: 'Text', in: 'sky-strip' })
  expect((drawn?.text ?? '').split('\n')).toHaveLength(2)
  await ui.unmount()
})

/** On a dry day with the given wind, forces a kind with /sky and mounts the sky: big underlay, or the strip. */
const forced = async ($: Engine, on: On, word: string, wind: number, where: 'underlay' | 'strip') => {
  on('http.fetch', weatherAt(2, wind) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  await $.command.run({ command: 'sky', args: word })
  if (where === 'strip') {
    const ui = await $.ui.mount({ ...STRIP, viewport: { columns: 60, rows: 30, isFullscreen: false } })
    await ui.resize({ columns: 60, rows: 2 })

    return { ui, key: 'sky-strip' }
  }
  const ui = await $.ui.mount(UNDERLAY)
  await ui.resize({ columns: 120, rows: 40 })

  return { ui, key: 'sky' }
}

const cells = (text: string) => text.replace(/[\s]/g, '').length

test('fog drifts in the background, sideways', { options: { location: 'Galway' } }, async ($, on) => {
  const { ui, key } = await forced($, on, 'fog', 0, 'underlay')
  await ui.advance(2000)
  const text = (await ui.find({ type: 'Text', in: key }))?.text ?? ''
  expect(text).toMatch(/[~-]/)
  expect(text).not.toMatch(/[│╵.·]/)
  expect(text.split('\n')).toHaveLength(40)
  await ui.unmount()
})

test('sleet mixes rain and snow', { options: { location: 'Galway' } }, async ($, on) => {
  const { ui, key } = await forced($, on, 'sleet', 0, 'underlay')
  await ui.advance(2000)
  const text = (await ui.find({ type: 'Text', in: key }))?.text ?? ''
  expect(text).toMatch(/[│╵]/)
  expect(text).toMatch(/[.·]/)
  await ui.unmount()
})

test('windy rain slants', { options: { location: 'Galway' } }, async ($, on) => {
  const { ui, key } = await forced($, on, 'rain', 35, 'underlay')
  await ui.advance(2000)
  expect((await ui.find({ type: 'Text', in: key }))?.text ?? '').toMatch(/╲/)
  await ui.unmount()
})

test('calm rain falls straight', { options: { location: 'Galway' } }, async ($, on) => {
  const { ui, key } = await forced($, on, 'rain', 0, 'underlay')
  await ui.advance(2000)
  const text = (await ui.find({ type: 'Text', in: key }))?.text ?? ''
  expect(text).toMatch(/[│╵]/)
  expect(text).not.toMatch(/╲/)
  await ui.unmount()
})

test('a gale carries drops round, not away', { options: { location: 'Galway' } }, async ($, on) => {
  const { ui, key } = await forced($, on, 'rain', 80, 'underlay')
  await ui.advance(2000)
  const before = cells((await ui.find({ type: 'Text', in: key }))?.text ?? '')
  await ui.advance(28000)
  const after = cells((await ui.find({ type: 'Text', in: key }))?.text ?? '')
  expect(before).toBeGreaterThan(0)
  expect(after).toBeGreaterThan(before * 0.5)
  expect(after).toBeLessThan(before * 1.5)
  await ui.unmount()
})

for (const word of ['fog', 'sleet']) {
  test(`${word} stays in the two-row strip`, { options: { location: 'Galway' } }, async ($, on) => {
    const { ui, key } = await forced($, on, word, 35, 'strip')
    await ui.advance(2000)
    const lines = ((await ui.find({ type: 'Text', in: key }))?.text ?? '').split('\n')
    expect(lines).toHaveLength(2)
    for (const line of lines) {
      expect([...line].length).toBeLessThanOrEqual(60)
    }
    await ui.unmount()
  })
}

/** Steps the sky's clock one tick at a time for `ms`, and gives the times (ms) at which it drew undimmed. */
const glimmers = async (ui: { advance: (ms: number) => Promise<void>; find: (q: { type: string; in: string }) => Promise<{ props: Record<string, unknown> } | undefined> }, key: string, ms: number) => {
  const times: number[] = []
  for (let t = 140; t <= ms; t += 140) {
    await ui.advance(140)
    if ((await ui.find({ type: 'Text', in: key }))?.props.dimColor === false) {
      times.push(t)
    }
  }

  return times
}

test('a storm glimmers now and then, and only briefly', { options: { location: 'Galway' }, timeoutMs: 20000 }, async ($, on) => {
  const { ui, key } = await forced($, on, 'storm', 0, 'underlay')
  const times = await glimmers(ui, key, 45000)
  expect(times.length).toBeGreaterThanOrEqual(1)
  let last = 0
  for (const t of times) {
    expect(t - last).toBeGreaterThanOrEqual(20000)
    last = t
  }
  await ui.unmount()
})

test('rain never glimmers', { options: { location: 'Galway' }, timeoutMs: 20000 }, async ($, on) => {
  const { ui, key } = await forced($, on, 'rain', 0, 'underlay')
  expect(await glimmers(ui, key, 45000)).toEqual([])
  await ui.unmount()
})

test('a storm pours like heavy rain', { options: { location: 'Galway' } }, async ($, on) => {
  const storm = await forced($, on, 'storm', 0, 'underlay')
  await storm.ui.advance(2000)
  const stormCells = cells((await storm.ui.find({ type: 'Text', in: storm.key }))?.text ?? '')
  await storm.ui.unmount()
  await $.command.run({ command: 'sky', args: 'rain' })
  const rain = await $.ui.mount(UNDERLAY)
  await rain.resize({ columns: 120, rows: 40 })
  await rain.advance(2000)
  const rainCells = cells((await rain.find({ type: 'Text', in: 'sky' }))?.text ?? '')
  expect(stormCells).toBeGreaterThan(rainCells * 1.3)
  await rain.unmount()
})

test('a glimmer goes out when the window loses focus mid-flash', { options: { location: 'Galway' }, timeoutMs: 20000 }, async ($, on) => {
  const { ui, key } = await forced($, on, 'storm', 0, 'underlay')
  let isLit = false
  for (let t = 0; t < 45000 && !isLit; t += 140) {
    await ui.advance(140)
    isLit = (await ui.find({ type: 'Text', in: key }))?.props.dimColor === false
  }
  expect(isLit).toBe(true)
  await ui.setWindowFocused(false)
  await ui.advance(5000)
  expect((await ui.find({ type: 'Text', in: key }))?.props.dimColor).not.toBe(false)
  await ui.unmount()
})

test('a wind word after the effect overrides the real wind', () => {
  const calm = { kind: 'rain', isHeavy: false, place: 'X', words: 'rain', at: 0, wind: 0 } as const
  expect(fallOf('rain', calm, 2)).toEqual({ kind: 'rain', isHeavy: false, wind: 2, amount: 'moderate' })
  expect(fallOf('auto', { ...calm, wind: 1 }, null)).toEqual({ kind: 'rain', isHeavy: false, wind: 1, amount: 'moderate' })
  expect(fallOf('auto', { ...calm, wind: 1 }, 3)).toEqual({ kind: 'rain', isHeavy: false, wind: 3, amount: 'moderate' })
})

test('/sky rain windy slants the rain on a calm day', { options: { location: 'Galway' } }, async ($, on) => {
  const { ui, key } = await forced($, on, 'rain windy', 0, 'underlay')
  await ui.advance(2000)
  expect((await ui.find({ type: 'Text', in: key }))?.text ?? '').toMatch(/╲/)
  await ui.unmount()
})

test('/sky says which wind it was given, and drops it when given none', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(2, 0) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect((await $.command.run({ command: 'sky', args: 'storm gale' })).text).toContain('Showing storm, gale (')
  expect((await $.command.run({ command: 'sky', args: 'storm' })).text).toContain('Showing storm (')
})

test('/sky names the wind words when it does not know one', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(2, 0) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect((await $.command.run({ command: 'sky', args: 'rain hurricane' })).text).toMatch(/calm, breezy, windy or gale/)
})

test('a dry, windy day reads as gusts; a breezy one as nothing', () => {
  const dry = { kind: null, isHeavy: false, place: 'X', words: 'clear sky', at: 0 } as const
  expect(fallOf('auto', { ...dry, wind: 2 })).toEqual({ kind: 'gust', isHeavy: false, wind: 2, amount: 'moderate' })
  expect(fallOf('auto', { ...dry, wind: 1 })).toBe(null)
  expect(fallOf('gust', { ...dry, wind: 0 }, 3)).toEqual({ kind: 'gust', isHeavy: false, wind: 3, amount: 'moderate' })
  expect(fallOf('gust', { ...dry, wind: 0 }, null)).toEqual({ kind: 'gust', isHeavy: false, wind: 2, amount: 'moderate' })
})

test('gusts blow across a dry, windy day', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(1, 35) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount(UNDERLAY)
  await ui.resize({ columns: 120, rows: 40 })
  await ui.advance(2000)
  expect((await ui.find({ type: 'Text', in: 'sky' }))?.text ?? '').toMatch(/~+@/)
  await ui.unmount()
})

test('a dry, breezy day still draws nothing', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(1, 20) as never)
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)

    return <Box key="engine" />
  })
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount(UNDERLAY)
  expect(await ui.find({ key: 'sky' })).toBeUndefined()
  await ui.unmount()
})

test('/sky windy and /sky gale show gusts on a calm day', { options: { location: 'Galway' } }, async ($, on) => {
  const { ui, key } = await forced($, on, 'windy', 0, 'underlay')
  expect((await $.command.run({ command: 'sky', args: '' })).text).toContain('Showing gusts, windy (')
  // Look over a few seconds: now and then, for a tick, every gust's head is off screen.
  let isSeen = false
  for (let t = 0; t < 3000 && !isSeen; t += 140) {
    await ui.advance(140)
    isSeen = /~+@/.test((await ui.find({ type: 'Text', in: key }))?.text ?? '')
  }
  expect(isSeen).toBe(true)
  expect((await $.command.run({ command: 'sky', args: 'gale' })).text).toContain('Showing gusts, gale (')
  await ui.unmount()
})

/** The column of the one `@` on each row that has exactly one. */
const heads = (text: string) => {
  const found = new Map<number, number>()
  text.split('\n').forEach((line, row) => {
    const chars = [...line]
    if (chars.filter(c => c === '@').length === 1) {
      found.set(row, chars.indexOf('@'))
    }
  })

  return found
}

test('gusts blow left to right', { options: { location: 'Galway' } }, async ($, on) => {
  const { ui, key } = await forced($, on, 'windy', 0, 'underlay')
  await ui.advance(1400)
  // Compare tick to tick for a few seconds, on rows that kept one gust head across the tick.
  let compared = 0
  let before = heads((await ui.find({ type: 'Text', in: key }))?.text ?? '')
  for (let t = 0; t < 3000; t += 140) {
    await ui.advance(140)
    const after = heads((await ui.find({ type: 'Text', in: key }))?.text ?? '')
    for (const row of [...before.keys()].filter(row => after.has(row))) {
      expect(after.get(row) ?? 0).toBeGreaterThan(before.get(row) ?? 0)
      compared += 1
    }
    before = after
  }
  expect(compared).toBeGreaterThan(0)
  await ui.unmount()
})

const gustLengths = (text: string) => [...text.matchAll(/~+@/g)].map(m => [...m[0]].length)

test('gale gusts are longer than windy ones', { options: { location: 'Galway' } }, async ($, on) => {
  const windy = await forced($, on, 'windy', 0, 'underlay')
  await windy.ui.advance(2000)
  const windyLengths = gustLengths((await windy.ui.find({ type: 'Text', in: windy.key }))?.text ?? '')
  expect(windyLengths.length).toBeGreaterThan(0)
  expect(Math.max(...windyLengths)).toBeLessThanOrEqual(14)
  await windy.ui.unmount()
  await $.command.run({ command: 'sky', args: 'gale' })
  const gale = await $.ui.mount(UNDERLAY)
  await gale.resize({ columns: 120, rows: 40 })
  let longest = 0
  for (let t = 0; t < 4000; t += 140) {
    await gale.advance(140)
    longest = Math.max(longest, ...gustLengths((await gale.find({ type: 'Text', in: 'sky' }))?.text ?? ''), 0)
  }
  expect(longest).toBeGreaterThanOrEqual(15)
  expect(longest).toBeLessThanOrEqual(20)
  await gale.unmount()
})

test('gusts stay in the two-row strip', { options: { location: 'Galway' } }, async ($, on) => {
  const { ui, key } = await forced($, on, 'gale', 0, 'strip')
  await ui.advance(2000)
  const lines = ((await ui.find({ type: 'Text', in: key }))?.text ?? '').split('\n')
  expect(lines).toHaveLength(2)
  for (const line of lines) {
    expect([...line].length).toBeLessThanOrEqual(60)
  }
  await ui.unmount()
})

test('a real thunderstorm is called a storm, not a heavy storm', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(95) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const text = (await $.command.run({ command: 'sky', args: '' })).text
  expect(text).toContain('Showing storm (')
  expect(text).not.toContain('heavy storm')
})

test('rain codes read as drizzle, light rain, rain or heavy rain', () => {
  expect([51, 53, 55].map(code => skyOf(code, 'X', 0).amount)).toEqual(['drizzle', 'drizzle', 'drizzle'])
  expect([61, 80].map(code => skyOf(code, 'X', 0).amount)).toEqual(['light', 'light'])
  expect([63, 81].map(code => skyOf(code, 'X', 0).amount)).toEqual(['moderate', 'moderate'])
  expect([65, 82].map(code => skyOf(code, 'X', 0).amount)).toEqual(['heavy', 'heavy'])
  expect(skyOf(51, 'X', 0).kind).toBe('rain')
})

test('drizzle and downpour previews, and rain kept from before amounts', () => {
  const old = { kind: 'rain', isHeavy: true, place: 'X', words: 'heavy rain', at: 0 } as const
  expect(fallOf('auto', old)).toEqual({ kind: 'rain', isHeavy: true, wind: 0, amount: 'heavy' })
  expect(fallOf('drizzle', null)).toEqual({ kind: 'rain', isHeavy: false, wind: 0, amount: 'drizzle' })
  expect(fallOf('downpour', null)).toEqual({ kind: 'rain', isHeavy: true, wind: 0, amount: 'heavy' })
  expect(fallOf('storm', null)).toEqual({ kind: 'storm', isHeavy: false, wind: 0, amount: 'heavy' })
})

test('/sky names the rain it shows', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(61) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect((await $.command.run({ command: 'sky', args: '' })).text).toContain('Showing light rain (')
  expect((await $.command.run({ command: 'sky', args: 'drizzle' })).text).toContain('Showing drizzle (')
  expect((await $.command.run({ command: 'sky', args: 'downpour' })).text).toContain('Showing heavy rain (')
})

/** What the forced sky draws after `ms`. */
const drawnAfter = async ($: Engine, on: On, word: string, ms = 2000) => {
  const { ui, key } = await forced($, on, word, 0, 'underlay')
  await ui.advance(ms)
  const text = (await ui.find({ type: 'Text', in: key }))?.text ?? ''
  await ui.unmount()

  return text
}

/** Visible cells, over a few runs, since drops are random. */
const meanCells = async ($: Engine, word: string) => {
  let total = 0
  for (let i = 0; i < 4; i++) {
    await $.command.run({ command: 'sky', args: word })
    const ui = await $.ui.mount(UNDERLAY)
    await ui.resize({ columns: 120, rows: 40 })
    await ui.advance(2000)
    total += cells((await ui.find({ type: 'Text', in: 'sky' }))?.text ?? '')
    await ui.unmount()
  }

  return total / 4
}

test('drizzle is fine, slight and sparse', { options: { location: 'Galway' } }, async ($, on) => {
  const text = await drawnAfter($, on, 'drizzle')
  expect(text).toMatch(/[,']/)
  expect(text).not.toMatch(/[│╵┃╲]/)
  expect(await meanCells($, 'drizzle')).toBeLessThan((await meanCells($, 'rain')) * 0.75)
})

/** How many drops are drawn two rows long: a `│` with another right above it. */
const streaks = (text: string) => {
  const lines = text.split('\n').map(line => [...line])
  let found = 0
  for (let r = 1; r < lines.length; r++) {
    lines[r]?.forEach((c, col) => {
      if (c === '│' && lines[r - 1]?.[col] === '│') {
        found += 1
      }
    })
  }

  return found
}

test('a downpour streams down in long, thin streaks, cosy rather than busy', { options: { location: 'Galway' } }, async ($, on) => {
  const text = await drawnAfter($, on, 'downpour')
  expect(streaks(text)).toBeGreaterThan(2)
  expect(text).not.toMatch(/┃/)
  const rain = await meanCells($, 'rain')
  const downpour = await meanCells($, 'downpour')
  expect(downpour).toBeGreaterThan(rain * 1.3)
  // Streaks draw nearer drops twice, so cells run ahead of drops; the old, busy downpour drew about 4 times rain's.
  expect(downpour).toBeLessThan(rain * 3)
})

test('a downpour splashes on the bottom row, and only there', { options: { location: 'Galway' }, timeoutMs: 20000 }, async ($, on) => {
  const { ui, key } = await forced($, on, 'downpour', 0, 'underlay')
  let splashes = 0
  for (let t = 0; t < 3000; t += 140) {
    await ui.advance(140)
    const lines = ((await ui.find({ type: 'Text', in: key }))?.text ?? '').split('\n')
    splashes += [...(lines[39] ?? '')].filter(c => c === '⁔' || c === '˙').length
    for (const line of lines.slice(0, 39)) {
      expect(line).not.toMatch(/[⁔˙]/)
    }
  }
  expect(splashes).toBeGreaterThan(0)
  // The odd splash, not a constant flicker: on average well under one a tick.
  expect(splashes / (3000 / 140)).toBeLessThan(1.5)
  await ui.unmount()
})

test('everyday rain never splashes', { options: { location: 'Galway' } }, async ($, on) => {
  expect(await drawnAfter($, on, 'rain', 3000)).not.toMatch(/[⁔˙]/)
})

for (const word of ['drizzle', 'downpour']) {
  test(`${word} stays in the two-row strip`, { options: { location: 'Galway' } }, async ($, on) => {
    const { ui, key } = await forced($, on, word, 0, 'strip')
    await ui.advance(2000)
    const lines = ((await ui.find({ type: 'Text', in: key }))?.text ?? '').split('\n')
    expect(lines).toHaveLength(2)
    for (const line of lines) {
      expect([...line].length).toBeLessThanOrEqual(60)
    }
    await ui.unmount()
  })
}

for (const where of ['underlay', 'strip'] as const) test(`two gusts never share a row (${where})`, { options: { location: 'Galway' }, timeoutMs: 20000 }, async ($, on) => {
  const { ui, key } = await forced($, on, 'gale', 0, where)
  for (let t = 0; t < 10000; t += 140) {
    await ui.advance(140)
    for (const line of ((await ui.find({ type: 'Text', in: key }))?.text ?? '').split('\n')) {
      expect((line.match(/~+@?/g) ?? []).length).toBeLessThanOrEqual(1)
    }
  }
  await ui.unmount()
})

/** Answers Open-Meteo with whatever `now.code` holds when asked, so a test can change the weather. */
const changingWeather = (now: { code: number }) => (_: unknown, e: { url: string }) => weatherAt(now.code)(_, e)

test('when the rain stops, the sky clears within 10 minutes', { options: { location: 'Galway' } }, async ($, on) => {
  const now = { code: 63 }
  on('http.fetch', changingWeather(now) as never)
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)

    return <Box key="engine" />
  })
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount(UNDERLAY)
  expect(await ui.find({ key: 'sky' })).toBeDefined()

  now.code = 1
  await clock.advance(10 * 60 * 1000)
  expect(await ui.find({ key: 'sky' })).toBeUndefined()
  await ui.unmount()
})

test('the weather is checked every 10 minutes, where you are only hourly', async ($, on) => {
  const asked = { ipinfo: 0, weather: 0 }
  on('http.fetch', ((_: unknown, e: { url: string }) => {
    const isIpinfo = e.url.includes('ipinfo')
    asked[isIpinfo ? 'ipinfo' : 'weather'] += 1

    return {
      value: {
        ok: true,
        status: 200,
        headers: {},
        text: isIpinfo
          ? JSON.stringify({ city: 'Galway', country: 'IE', loc: '53.27,-9.05' })
          : JSON.stringify({ current: { weather_code: 63 } }),
      },
    }
  }) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  await clock.advance(2 * 60 * 60 * 1000)
  // At the start and every 10 minutes for two hours: 13 checks; where you are at the start and each hour.
  expect(asked.weather).toBe(13)
  expect(asked.ipinfo).toBe(3)
})

test("with no town set, the Mac's own location comes first", async ($, on) => {
  const asked = { ipinfo: 0, at: '' }
  on('http.fetch', ((_: unknown, e: { url: string }) => {
    if (e.url.includes('ipinfo')) {
      asked.ipinfo += 1
    } else {
      asked.at = e.url
    }

    return { value: { ok: true, status: 200, headers: {}, text: JSON.stringify({ current: { weather_code: 53 } }) } }
  }) as never)
  const clock = world(on, { mac: { latitude: 54.79, longitude: -7.49, name: 'Strabane, GB' } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(asked.ipinfo).toBe(0)
  expect(asked.at).toContain('latitude=54.79&longitude=-7.49')
  expect((await $.command.run({ command: 'sky', args: '' })).text).toContain("Strabane, GB (from your Mac's location): drizzle")
})

test("when the Mac can't say where it is, the connection does", async ($, on) => {
  on('http.fetch', ((_: unknown, e: { url: string }) => ({
    value: {
      ok: true,
      status: 200,
      headers: {},
      text: e.url.includes('ipinfo')
        ? JSON.stringify({ city: 'Belfast', country: 'GB', loc: '54.60,-5.93' })
        : JSON.stringify({ current: { weather_code: 53 } }),
    },
  })) as never)
  const clock = world(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect((await $.command.run({ command: 'sky', args: '' })).text).toContain('Belfast, GB (found from your internet connection): drizzle')
})

test('a town in the setting never asks the Mac', { options: { location: 'Galway' } }, async ($, on) => {
  const asked = { mac: 0 }
  on('http.fetch', weatherAt(53) as never)
  const clock = world(on, { mac: { latitude: 54.79, longitude: -7.49, name: 'Strabane, GB' }, asked })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(asked.mac).toBe(0)
  expect((await $.command.run({ command: 'sky', args: '' })).text).toContain('Galway: drizzle')
})

test('every session starts following the weather, whatever was picked last time', { options: { location: 'Galway' } }, async ($, on) => {
  on('http.fetch', weatherAt(1, 5) as never)
  const clock = world(on, { store: { choice: 'gust', wind: 2 } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const text = (await $.command.run({ command: 'sky', args: '' })).text
  expect(text).toContain('following the weather')
  const ui = await $.ui.mount(UNDERLAY)
  expect(await ui.find({ key: 'sky' })).toBeUndefined()
  await ui.unmount()
})

test('/sky refresh finds where you are again, not just the weather', async ($, on) => {
  const asked = { mac: 0 }
  on('http.fetch', weatherAt(53) as never)
  const clock = world(on, { mac: { latitude: 54.79, longitude: -7.49, name: 'Strabane, GB' }, asked })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(asked.mac).toBe(1)
  await $.command.run({ command: 'sky', args: 'refresh' })
  expect(asked.mac).toBe(2)
})
