import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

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

/** Stands in for the engine beneath the mod: store, clock, commands, start. */
const world = (on: On) => {
  mock.store(on)
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'sky' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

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
  expect(fallOf('auto', old)).toEqual({ kind: 'rain', isHeavy: false, wind: 0 })
  expect(fallOf('fog', { ...old, wind: 3 })).toEqual({ kind: 'fog', isHeavy: false, wind: 3 })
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
  expect((await $.command.run({ command: 'sky', args: 'hail' })).text).toMatch(/snow, rain, sleet, fog, storm, off, auto or refresh/)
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
