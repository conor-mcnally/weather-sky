/** What the sky draws: falling snow, rain or sleet, drifting fog, a storm, or gusts on a dry, windy day. */
export type SkyKind = 'snow' | 'rain' | 'sleet' | 'fog' | 'storm' | 'gust'

/** How hard it's raining, from a fine drizzle to a downpour. */
export type Amount = 'drizzle' | 'light' | 'moderate' | 'heavy'

/** How hard the wind blows: calm, breezy, windy or very windy. */
export type WindLevel = 0 | 1 | 2 | 3

/** How the Location setting's auto found where the person is. */
export type FoundBy = 'mac' | 'connection'

/** The weather as last looked up. */
export type Sky = {
  /** What falls now, or null when it's dry. */
  kind: SkyKind | null
  /** Heavy snow, heavy rain or a thunderstorm. */
  isHeavy: boolean
  /** The place as the weather service named it. */
  place: string
  /** How auto found the place: the Mac's own location, or the internet connection; absent for a place the person set. */
  foundBy?: FoundBy
  /** How windy it is; absent on weather kept from before wind was read, which reads as calm. */
  wind?: WindLevel
  /** How hard it's raining; absent on weather kept from before amounts were read, which goes by isHeavy. */
  amount?: Amount
  /** A few words on the weather, such as "light snow". */
  words: string
  /** When it was looked up, in ms since the epoch. */
  at: number
}

/** The person's pick from /sky: follow the weather, force one, or none. */
export type SkyChoice = 'auto' | 'snow' | 'drizzle' | 'rain' | 'downpour' | 'sleet' | 'fog' | 'storm' | 'gust' | 'off'

/** What the surface module is handed: what falls, how much, and how windy it is. */
export type FallProps = { kind: SkyKind; isHeavy: boolean; wind: WindLevel; amount: Amount }

declare module 'claude-code' {
  interface PluginState {
    'weather-sky': { sky: Sky | null; choice: SkyChoice; wind: WindLevel | null; problem: string | null }
  }
}
