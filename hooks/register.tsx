import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { FallProps, Sky, SkyChoice, SkyKind } from '../types'

// Looks up the weather where the person is, every half hour, and draws faint
// snow or rain behind the terminal while it's snowing or raining there.
// Weather by Open-Meteo (open-meteo.com): free, no account or key. With no town
// set, where the person is comes from their internet connection, by ipinfo.io.

/** True where the Location setting asks the mod to find the person. */
const isAuto = (location: string) => ['', 'auto'].includes(location.trim().toLowerCase())

const sky = atom({ plugin: 'weather-sky', key: 'sky' } as const, null)
const choice = atom({ plugin: 'weather-sky', key: 'choice' } as const, 'auto')
/** Why the last look-up failed, or null when it worked. */
const problem = atom({ plugin: 'weather-sky', key: 'problem' } as const, null)

const REFRESH_MS = 30 * 60 * 1000
const CHOICES: readonly SkyChoice[] = ['auto', 'snow', 'rain', 'off']

// WMO weather codes, as Open-Meteo reports them.
const SNOW_CODES = [71, 73, 75, 77, 85, 86]
const RAIN_CODES = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]
const HEAVY_CODES = [65, 67, 75, 82, 86, 95, 96, 99]
const WORDS: Record<number, string> = {
  0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast',
  45: 'fog', 48: 'freezing fog',
  51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle',
  56: 'freezing drizzle', 57: 'heavy freezing drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain',
  66: 'freezing rain', 67: 'heavy freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains',
  80: 'light showers', 81: 'showers', 82: 'heavy showers',
  85: 'snow showers', 86: 'heavy snow showers',
  95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with heavy hail',
}

/** Reads a weather code as what falls. */
export const skyOf = (code: number, place: string, at: number): Sky => ({
  isFromConnection: false,
  kind: SNOW_CODES.includes(code) ? 'snow' : RAIN_CODES.includes(code) ? 'rain' : null,
  isHeavy: HEAVY_CODES.includes(code),
  place,
  words: WORDS[code] ?? 'unknown weather',
  at,
})

type Place = { latitude: number; longitude: number; name: string; isFromConnection: boolean }

/** Where the internet connection is: usually the right town, off on a VPN. */
const placeFromConnection = async ($: EngineInterface): Promise<Place | null> => {
  const { ok, text } = await $.http.fetch('https://ipinfo.io/json', { timeoutMs: 15000 })
  if (!ok) {
    return null
  }
  const found = JSON.parse(text)
  const coords = typeof found?.loc === 'string' ? found.loc.split(',').map(Number) : []
  if (coords.length !== 2 || coords.some((n: number) => !Number.isFinite(n))) {
    return null
  }
  const name = [found.city, found.country].filter(part => typeof part === 'string' && part !== '').join(', ')

  return { latitude: coords[0], longitude: coords[1], name: name || 'your connection', isFromConnection: true }
}

const findPlace = async ($: EngineInterface, location: string): Promise<Place | null> => {
  if (isAuto(location)) {
    return placeFromConnection($)
  }
  const coords = location.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/)
  if (coords) {
    return { latitude: Number(coords[1]), longitude: Number(coords[2]), name: location.trim(), isFromConnection: false }
  }

  const url = `https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=${encodeURIComponent(location.trim())}`
  const { ok, text } = await $.http.fetch(url, { timeoutMs: 15000 })
  if (!ok) {
    return null
  }
  const found = JSON.parse(text)?.results?.[0]
  if (typeof found?.latitude !== 'number' || typeof found?.longitude !== 'number') {
    return null
  }

  return { latitude: found.latitude, longitude: found.longitude, name: String(found.name ?? location), isFromConnection: false }
}

/** Looks the weather up; resolves the reason when it can't, and keeps it for /sky. */
const lookUp = async ($: EngineInterface, location: string): Promise<string | undefined> => {
  const failed = await tryLookUp($, location)
  await update($, problem, () => failed ?? null)

  return failed
}

const tryLookUp = async ($: EngineInterface, location: string): Promise<string | undefined> => {
  try {
    const place = await findPlace($, location)
    if (place === null) {
      return isAuto(location) ? "couldn't work out where you are from your connection" : `couldn't find "${location}"`
    }
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=weather_code`
    const { ok, status, text } = await $.http.fetch(url, { timeoutMs: 15000 })
    if (!ok) {
      return `the weather service answered ${status}`
    }
    const code = JSON.parse(text)?.current?.weather_code
    if (typeof code !== 'number') {
      return 'the weather service sent no weather code'
    }
    const next = { ...skyOf(code, place.name, await $.clock.now()), isFromConnection: place.isFromConnection }
    await update($, sky, () => next)
    await $.store.set('last', { location, sky: next })

    return undefined
  } catch (error) {
    return `the lookup failed (${error instanceof Error ? error.message : String(error)})`
  }
}

/** What to draw now, from the person's pick and the weather. */
const fallOf = (picked: SkyChoice, weather: Sky | null): FallProps | null => {
  if (picked === 'off') {
    return null
  }
  if (picked === 'snow' || picked === 'rain') {
    return { kind: picked, isHeavy: false }
  }
  const kind: SkyKind | null = weather?.kind ?? null

  return kind === null ? null : { kind, isHeavy: weather?.isHeavy ?? false }
}

const describe = (picked: SkyChoice, weather: Sky | null, now: number, failed: string | null): string => {
  const shown = fallOf(picked, weather)
  const weatherLine =
    weather === null
      ? 'No weather looked up yet.'
      : `${weather.place}${weather.isFromConnection ? ' (found from your internet connection)' : ''}: ${weather.words}, checked ${Math.max(0, Math.round((now - weather.at) / 60000))} min ago.`
  const showing = shown === null ? 'nothing' : `${shown.isHeavy ? 'heavy ' : ''}${shown.kind}`
  const pick = picked === 'auto' ? 'following the weather' : `set to ${picked} with /sky`

  const failedLine = failed === null ? '' : `\nThe last weather check failed: ${failed}.`

  return `${weatherLine}\nShowing ${showing} (${pick}).${failedLine}`
}

export const register: Register = (on, options) => {
  const location = typeof options.location === 'string' ? options.location : 'auto'

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'sky',
      description: 'Weather sky: show the weather, or pick snow, rain, off, auto or refresh',
      argumentHint: '[snow|rain|off|auto|refresh]',
    })

    const stored = await $.store.get('choice')
    if (typeof stored === 'string' && (CHOICES as readonly string[]).includes(stored)) {
      await update($, choice, () => stored as SkyChoice)
    }

    // Show the last weather at once, while a fresh look-up runs.
    const last = (await $.store.get('last')) as { location?: string; sky?: Sky } | undefined
    if (last?.location === location && last.sky) {
      const kept = last.sky
      await update($, sky, () => kept)
    }

    void lookUp($, location)
    $.clock.every(REFRESH_MS, () => void lookUp($, location))

    return next(e)
  })

  on('command.run', { command: 'sky' }, async ($, e) => {
    const word = e.args.trim().toLowerCase()

    if (word === 'refresh') {
      const failed = await lookUp($, location)
      const now = await $.clock.now()
      const head = failed ? `Couldn't refresh: ${failed}.\n` : ''

      return { text: head + describe(await read($, choice), await read($, sky), now, null) }
    }

    if (word !== '') {
      if (!(CHOICES as readonly string[]).includes(word)) {
        return { text: 'Use /sky with snow, rain, off, auto or refresh, or with nothing to see the weather.' }
      }
      const picked = word as SkyChoice
      await update($, choice, () => picked)
      await $.store.set('choice', picked)
    }

    // No weather yet: look it up now, so the answer says what went wrong.
    if ((await read($, sky)) === null) {
      await lookUp($, location)
    }

    const help = isAuto(location)
      ? '\nWrong place? Set your town under weather-sky in /config.'
      : ''

    return { text: describe(await read($, choice), await read($, sky), await $.clock.now(), await read($, problem)) + help }
  })

  // Behind the whole window, in the fullscreen layout.
  on('ui.render', { component: 'Underlay' }, async ($, e, next) => {
    const fall = fallOf(await read($, choice), await read($, sky))
    if (fall === null || e.surface !== 'terminal') {
      return next(e)
    }
    const { Box, Client } = $.ui.resolve(e)

    return (
      <Box width="100%" height="100%">
        <Client key="sky" module="./sky.tsx" props={fall} width="100%" height="100%" />
      </Box>
    )
  })

  // Outside the fullscreen layout there is no underlay: a thin strip above the
  // prompt instead.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const fall = fallOf(await read($, choice), await read($, sky))
    if (fall === null || e.surface !== 'terminal' || e.viewport?.isFullscreen !== false) {
      return next(e)
    }
    const { Client } = $.ui.resolve(e)

    return <Client key="sky-strip" module="./sky.tsx" props={fall} width={e.props.bodyColumns} height={2} />
  })
}
