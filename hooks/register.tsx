import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Amount, FallProps, FoundBy, Sky, SkyChoice, SkyKind, WindLevel } from '../types'

// Looks up the weather where the person is, every 10 minutes, and draws faint
// snow, rain, sleet, fog or a storm behind the terminal while it's out there,
// leaning with the wind.
// Weather by Open-Meteo (open-meteo.com): free, no account or key. With no town
// set, where the person is comes from the Mac's own Location Services (by
// helper/locate.sh), or failing that from their internet connection, by ipinfo.io.

/** True where the Location setting asks the mod to find the person. */
const isAuto = (location: string) => ['', 'auto'].includes(location.trim().toLowerCase())

const sky = atom({ plugin: 'weather-sky', key: 'sky' } as const, null)
const choice = atom({ plugin: 'weather-sky', key: 'choice' } as const, 'auto')
/** A wind the person picked with /sky, over the real one; null follows the weather. */
const windPick = atom({ plugin: 'weather-sky', key: 'wind' } as const, null)
/** Why the last look-up failed, or null when it worked. */
const problem = atom({ plugin: 'weather-sky', key: 'problem' } as const, null)

// Open-Meteo refreshes current weather every 15 minutes: checking every 10 keeps
// the sky within a quarter hour or so of the window, rain stopping included.
const REFRESH_MS = 10 * 60 * 1000
// Where the person is changes rarely: found again hourly (and at each session's
// start), which keeps ipinfo.io well inside its free allowance.
const PLACE_MS = 60 * 60 * 1000
const CHOICES: readonly SkyChoice[] = ['auto', 'snow', 'drizzle', 'rain', 'downpour', 'sleet', 'fog', 'storm', 'gust', 'off']
const WORD_LIST = 'snow, drizzle, rain, downpour, sleet, fog, storm, windy, gale, off, auto or refresh'
/** On their own, these show gusts: /sky windy, /sky gale. */
const GUST_WORDS: Record<string, WindLevel> = { windy: 2, gale: 3 }

// WMO weather codes, as Open-Meteo reports them.
const SNOW_CODES = [71, 73, 75, 77, 85, 86]
const RAIN_CODES = [51, 53, 55, 61, 63, 65, 80, 81, 82]
// How hard it's raining: drizzle, light, (moderate), heavy.
const DRIZZLE_CODES = [51, 53, 55]
const LIGHT_RAIN_CODES = [61, 80]
const SLEET_CODES = [56, 57, 66, 67]
const FOG_CODES = [45, 48]
const STORM_CODES = [95, 96, 99]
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

/** Wind speed in km/h as a level: calm under 12, breezy to 30, windy to 50, very windy beyond. */
export const windLevelOf = (kmh: number): WindLevel => (kmh >= 50 ? 3 : kmh >= 30 ? 2 : kmh >= 12 ? 1 : 0)

const WIND_WORDS = ['', 'breezy', 'windy', 'very windy'] as const
/** What /sky says after the place, by how it was found. */
const FOUND_BY_WORDS: Record<FoundBy | 'setting', string> = {
  mac: " (from your Mac's location)",
  connection: ' (found from your internet connection)',
  setting: '',
}
/** The words /sky takes after an effect, by wind level. */
const WIND_PICKS = ['calm', 'breezy', 'windy', 'gale'] as const
const isWindLevel = (n: unknown): n is WindLevel => n === 0 || n === 1 || n === 2 || n === 3

const kindOf = (code: number): SkyKind | null =>
  SNOW_CODES.includes(code) ? 'snow'
  : RAIN_CODES.includes(code) ? 'rain'
  : SLEET_CODES.includes(code) ? 'sleet'
  : FOG_CODES.includes(code) ? 'fog'
  : STORM_CODES.includes(code) ? 'storm'
  : null

const amountOf = (code: number): Amount =>
  DRIZZLE_CODES.includes(code) ? 'drizzle'
  : LIGHT_RAIN_CODES.includes(code) ? 'light'
  : HEAVY_CODES.includes(code) ? 'heavy'
  : 'moderate'

/** Reads a weather code, and the wind when known, as what the sky draws. */
export const skyOf = (code: number, place: string, at: number, windKmh?: number): Sky => ({
  kind: kindOf(code),
  isHeavy: HEAVY_CODES.includes(code),
  amount: amountOf(code),
  wind: windKmh !== undefined && Number.isFinite(windKmh) ? windLevelOf(windKmh) : 0,
  place,
  words: WORDS[code] ?? 'unknown weather',
  at,
})

type Place = { latitude: number; longitude: number; name: string; foundBy?: FoundBy }

// The first run builds the helper app (about half a minute), and the person may
// take a while over the permission prompt; the helper itself gives up at a minute.
const MAC_TIMEOUT_MS = 150 * 1000

/** Where the Mac is, from Location Services; null off a Mac, without permission, or with no fix. */
const placeFromMac = async ($: EngineInterface): Promise<Place | null> => {
  try {
    const { platform } = await $.session.info()
    if (platform !== 'macos') {
      return null
    }
    const data = (await $.process.hookEnv()).CLAUDE_PLUGIN_DATA
    const argv = ['/bin/sh', `${$.plugin.root}/helper/locate.sh`, ...(data ? [data] : [])]
    const { exitCode, stdout } = await $.process.run(argv, { timeoutMs: MAC_TIMEOUT_MS })
    if (exitCode !== 0) {
      return null
    }
    const found = JSON.parse(stdout)
    if (![found?.latitude, found?.longitude].every(n => typeof n === 'number' && Number.isFinite(n))) {
      return null
    }
    const name = typeof found.name === 'string' && found.name !== '' ? found.name : 'your Mac'

    return { latitude: found.latitude, longitude: found.longitude, name, foundBy: 'mac' }
  } catch {
    return null
  }
}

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

  return { latitude: coords[0], longitude: coords[1], name: name || 'your connection', foundBy: 'connection' }
}

const findPlace = async ($: EngineInterface, location: string): Promise<Place | null> => {
  if (isAuto(location)) {
    return (await placeFromMac($)) ?? placeFromConnection($)
  }
  const coords = location.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/)
  if (coords) {
    return { latitude: Number(coords[1]), longitude: Number(coords[2]), name: location.trim() }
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

  return { latitude: found.latitude, longitude: found.longitude, name: String(found.name ?? location) }
}

/** The place last found, for the Location setting it was found for, and when. */
type KeptPlace = { value: { location: string; place: Place; at: number } | null }

/** The place for the setting: the one kept, while under an hour old, or found afresh. */
const placeFor = async ($: EngineInterface, location: string, kept: KeptPlace): Promise<Place | null> => {
  const now = await $.clock.now()
  const last = kept.value
  if (last !== null && last.location === location && now - last.at < PLACE_MS) {
    return last.place
  }
  const place = await findPlace($, location)
  kept.value = place === null ? null : { location, place, at: now }

  return place
}

/** Looks the weather up; resolves the reason when it can't, and keeps it for /sky. */
const lookUp = async ($: EngineInterface, location: string, kept: KeptPlace): Promise<string | undefined> => {
  const failed = await tryLookUp($, location, kept)
  await update($, problem, () => failed ?? null)

  return failed
}

const tryLookUp = async ($: EngineInterface, location: string, kept: KeptPlace): Promise<string | undefined> => {
  try {
    const place = await placeFor($, location, kept)
    if (place === null) {
      return isAuto(location) ? "couldn't work out where you are, from your Mac or your connection" : `couldn't find "${location}"`
    }
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=weather_code,wind_speed_10m`
    const { ok, status, text } = await $.http.fetch(url, { timeoutMs: 15000 })
    if (!ok) {
      return `the weather service answered ${status}`
    }
    const current = JSON.parse(text)?.current
    const code = current?.weather_code
    if (typeof code !== 'number') {
      return 'the weather service sent no weather code'
    }
    const windKmh = typeof current?.wind_speed_10m === 'number' ? current.wind_speed_10m : undefined
    const next = { ...skyOf(code, place.name, await $.clock.now(), windKmh), foundBy: place.foundBy }
    await update($, sky, () => next)
    await $.store.set('last', { location, sky: next })

    return undefined
  } catch (error) {
    return `the lookup failed (${error instanceof Error ? error.message : String(error)})`
  }
}

/**
 * What to draw now, from the person's pick, the weather, and a wind they picked
 * (null: the real wind). Weather kept from before wind was read draws calm.
 */
export const fallOf = (picked: SkyChoice, weather: Sky | null, pickedWind: WindLevel | null = null): FallProps | null => {
  const wind: WindLevel = pickedWind ?? weather?.wind ?? 0
  if (picked === 'off') {
    return null
  }
  if (picked === 'gust') {
    // Gusts are at least windy.
    return { kind: 'gust', isHeavy: false, wind: wind >= 2 ? wind : 2, amount: 'moderate' }
  }
  if (picked === 'drizzle') {
    return { kind: 'rain', isHeavy: false, wind, amount: 'drizzle' }
  }
  if (picked === 'downpour') {
    return { kind: 'rain', isHeavy: true, wind, amount: 'heavy' }
  }
  if (picked !== 'auto') {
    // A storm always pours.
    return { kind: picked, isHeavy: false, wind, amount: picked === 'storm' ? 'heavy' : 'moderate' }
  }
  // Nothing falling: gusts from windy up, nothing on a calm or breezy day.
  const kind: SkyKind | null = weather?.kind ?? (wind >= 2 ? 'gust' : null)
  if (kind === null) {
    return null
  }
  const isHeavy = weather?.isHeavy ?? false
  const amount: Amount = kind === 'storm' ? 'heavy' : (weather?.amount ?? (isHeavy ? 'heavy' : 'moderate'))

  return { kind, isHeavy, wind, amount }
}

const RAIN_NAMES: Record<Amount, string> = { drizzle: 'drizzle', light: 'light rain', moderate: 'rain', heavy: 'heavy rain' }

/** What /sky calls what's on screen. */
const nameOf = (shown: FallProps): string =>
  shown.kind === 'rain' ? RAIN_NAMES[shown.amount]
  : shown.kind === 'gust' ? 'gusts'
  : shown.kind === 'storm' ? 'storm'
  : `${shown.isHeavy ? 'heavy ' : ''}${shown.kind}`

const describe = (picked: SkyChoice, weather: Sky | null, now: number, failed: string | null, pickedWind: WindLevel | null): string => {
  const shown = fallOf(picked, weather, pickedWind)
  const weatherLine =
    weather === null
      ? 'No weather looked up yet.'
      : `${weather.place}${FOUND_BY_WORDS[weather.foundBy ?? 'setting']}: ${weather.words}${weather.wind ? `, ${WIND_WORDS[weather.wind]}` : ''}, checked ${Math.max(0, Math.round((now - weather.at) / 60000))} min ago.`
  const showing =
    shown === null ? 'nothing' : `${nameOf(shown)}${pickedWind === null ? '' : `, ${WIND_PICKS[pickedWind]}`}`
  const pick = picked === 'auto' ? 'following the weather' : `set to ${picked} with /sky`

  const failedLine = failed === null ? '' : `\nThe last weather check failed: ${failed}.`

  return `${weatherLine}\nShowing ${showing} (${pick}).${failedLine}`
}

export const register: Register = (on, options) => {
  const location = typeof options.location === 'string' ? options.location : 'auto'
  const kept: KeptPlace = { value: null }

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'sky',
      description: `Weather sky: show the weather, or pick ${WORD_LIST}`,
      argumentHint: '[snow|drizzle|rain|downpour|sleet|fog|storm|windy|gale|off|auto|refresh] [calm|breezy|windy|gale]',
    })

    // Every session starts following the weather: a /sky pick lasts the session.
    // Picks were once kept across sessions; clear any left from then.
    await $.store.delete('choice')
    await $.store.delete('wind')

    // Show the last weather at once, while a fresh look-up runs.
    const last = (await $.store.get('last')) as { location?: string; sky?: Sky } | undefined
    if (last?.location === location && last.sky) {
      const kept = last.sky
      await update($, sky, () => kept)
    }

    void lookUp($, location, kept)
    $.clock.every(REFRESH_MS, () => void lookUp($, location, kept))

    return next(e)
  })

  on('command.run', { command: 'sky' }, async ($, e) => {
    const [typed = '', typedWind, ...rest] = e.args.trim().toLowerCase().split(/\s+/)
    // /sky windy and /sky gale on their own are gusts with that wind.
    const gustWind = GUST_WORDS[typed]
    if (gustWind !== undefined && typedWind !== undefined) {
      return { text: `Use /sky ${typed} on its own for gusts, or a wind word after another effect, such as /sky rain ${typed}.` }
    }
    const word = gustWind === undefined ? typed : 'gust'
    const windWord = gustWind === undefined ? typedWind : typed

    if (word === 'refresh') {
      // Someone refreshing may well have moved: find where they are afresh too.
      kept.value = null
      const failed = await lookUp($, location, kept)
      const now = await $.clock.now()
      const head = failed ? `Couldn't refresh: ${failed}.\n` : ''

      return { text: head + describe(await read($, choice), await read($, sky), now, null, await read($, windPick)) }
    }

    if (word !== '') {
      if (!(CHOICES as readonly string[]).includes(word)) {
        return { text: `Use /sky with ${WORD_LIST}, or with nothing to see the weather.` }
      }
      const wind = windWord === undefined ? null : (WIND_PICKS as readonly string[]).indexOf(windWord)
      if (wind === -1 || rest.length > 0 || (wind !== null && word === 'off')) {
        return { text: 'Add calm, breezy, windy or gale after the effect, such as /sky rain windy, or nothing to follow the real wind.' }
      }
      const picked = word as SkyChoice
      const pickedWind = isWindLevel(wind) ? wind : null
      await update($, choice, () => picked)
      await update($, windPick, () => pickedWind)
    }

    // No weather yet: look it up now, so the answer says what went wrong.
    if ((await read($, sky)) === null) {
      await lookUp($, location, kept)
    }

    const help = isAuto(location)
      ? '\nWrong place? Set your town under weather-sky in /config.'
      : ''

    return { text: describe(await read($, choice), await read($, sky), await $.clock.now(), await read($, problem), await read($, windPick)) + help }
  })

  // Behind the whole window, in the fullscreen layout.
  on('ui.render', { component: 'Underlay' }, async ($, e, next) => {
    const fall = fallOf(await read($, choice), await read($, sky), await read($, windPick))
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
    const fall = fallOf(await read($, choice), await read($, sky), await read($, windPick))
    if (fall === null || e.surface !== 'terminal' || e.viewport?.isFullscreen !== false) {
      return next(e)
    }
    const { Client } = $.ui.resolve(e)

    return <Client key="sky-strip" module="./sky.tsx" props={fall} width={e.props.bodyColumns} height={2} />
  })
}
