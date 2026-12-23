/** What falls: the weather's own pick, or none. */
export type SkyKind = 'snow' | 'rain'

/** The weather as last looked up. */
export type Sky = {
  /** What falls now, or null when it's dry. */
  kind: SkyKind | null
  /** Heavy snow, heavy rain or a thunderstorm. */
  isHeavy: boolean
  /** The place as the weather service named it. */
  place: string
  /** Found from the internet connection rather than a town the person set. */
  isFromConnection?: boolean
  /** A few words on the weather, such as "light snow". */
  words: string
  /** When it was looked up, in ms since the epoch. */
  at: number
}

/** The person's pick from /sky: follow the weather, force one, or none. */
export type SkyChoice = 'auto' | 'snow' | 'rain' | 'off'

/** What the surface module is handed: what falls and how much. */
export type FallProps = { kind: SkyKind; isHeavy: boolean }

declare module 'claude-code' {
  interface PluginState {
    'weather-sky': { sky: Sky | null; choice: SkyChoice; problem: string | null }
  }
}
