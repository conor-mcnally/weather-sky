# More weather: wind, fog, storms and sleet

## Why

weather-sky should feel more like the weather outside the window. Today it only
knows snow and rain, light or heavy, and draws nothing for everything else.
These four additions make it closer to the real sky while it stays faint, sparse
and in the background.

## Goals

- **Wind**: rain slants and snow drifts sideways, more as the wind picks up. A calm
  day looks exactly as it does today. `/sky` says how windy it is.
- **Fog**: a few faint marks drifting slowly sideways, sparser than snow.
- **Storms**: heavy rain plus, every 20–40 seconds, a split-second brightening of
  the drops. A faint glimmer, never a full-screen flash.
- **Sleet**: a mix of rain and snow drops for the freezing drizzle and freezing
  rain codes.
- `/sky fog`, `/sky storm` and `/sky sleet` preview them, like `/sky snow` does now.

## Non-goals and anti-goals

- Nothing in clear, dry weather: "on a dry day it shows nothing at all" stays true.
- No new service, key or privacy change: everything comes from the Open-Meteo
  request already made.
- Never cover text, never move with reduced motion, never draw while unfocused.
  Anything that grabs attention, such as a bright or full-screen flash, counts as a
  failure even if it works.

## Approaches

1. **Extend the existing look-up and the one falling layer** (picked). Ask
   Open-Meteo for `wind_speed_10m` alongside `weather_code`, add the new kinds to
   the code tables, and teach `sky.tsx` to draw them. One request, one client
   module, and the existing rules (focus, reduced motion, strip vs underlay) apply
   for free.
2. **A separate client module per effect.** Cleaner files, but each module would
   repeat the resting, sizing and seeding logic, and fog plus wind or storm plus
   wind would need two layers stacked.
3. **Use hourly forecast or precipitation amounts for intensity.** Richer, but a
   bigger response and more to get wrong. That's a step beyond "a little more".

## Decided

- Wind, fog, storms and sleet, as above (Conor).
- All from the one existing Open-Meteo call (Conor approved the design).

## Builder's calls (Claude's, open to change)

- `SkyKind` becomes `snow | rain | sleet | fog | storm`. Codes: fog 45, 48; sleet
  56, 57, 66, 67; storm 95, 96, 99; the rest as today. Heavy codes are unchanged.
- Wind is passed to the drawing as a level, not a speed: calm under 12 km/h,
  breezy 12–29, windy 30–49, very windy 50+. The words go after the weather in
  `/sky`, such as "light rain, breezy", and nothing is added when it's calm.
- Wind always pushes the same way on screen (left to right). Compass direction
  means nothing in a terminal.
- Previews (`/sky snow` etc.) use the real wind when it's known, otherwise calm.
- A stored `last` weather from before this change has no wind: read it as calm.
- Glyphs, colours, speeds and the exact density for fog and sleet are left to the
  builder, within the existing muted palette and spacing.
- Tests in `hooks/sky.test.tsx`: the new codes in `skyOf`, the wind levels, each new
  kind drawn in the underlay and the strip, and `/sky` accepting the new words.
