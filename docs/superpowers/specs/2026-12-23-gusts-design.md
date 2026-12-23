# Gusts on dry, windy days

## Why

Wind only moved things that fall, so a dry, windy day showed nothing. Conor wants
cartoon gusts for plain wind: he's a visual person and wants to see the wind.

## Decided (Conor)

- The look: one-row curls, a tail of `~` with an `@` at the front, moving left to right
  (`~~~~~~~~~@`). Hook and swirl variants were tried and rejected.
- `/sky windy` and `/sky gale` on their own show gusts whatever the weather.
- In `/sky auto`, a dry day from "windy" (30 km/h) up shows gusts by itself. A calm or
  breezy dry day still shows nothing.

## Approaches

1. **A `gust` kind drawn by the existing falling layer** (picked): `fallOf` turns
   "dry and windy" into `{ kind: 'gust' }`, and `sky.tsx` draws gusts as multi-cell drops
   that move sideways. One layer, the same resting, sizing and strip rules.
2. **A separate gust layer stacked over the weather.** Would allow gusts over rain, but
   the agreed design keeps windy rain as slanted rain without gusts, and two layers means
   two copies of the resting logic.

## Builder's calls (Claude's)

- 3 gusts when windy, 4 at gale. Lengths 8–14 when windy, 15–20 at gale, `@` included.
  Speed 2–3 columns a tick when windy, 3–4.5 at gale (a few seconds across a wide window).
- Gusts start off the left edge on a random row and come back on a new row after leaving
  on the right. They are clipped at both edges, never wrapped.
- Colour: fog's grey `#7d848c`, dimmed like the rest.
- `/sky` says "Showing gusts, windy". The unknown-word message lists windy and gale.
- Rain, snow, sleet, fog and storms with wind stay as they are: no gusts on top.

## Plan (one task, test first)

Tests in `hooks/sky.test.tsx`:
- `fallOf`: dry + wind 2 → gust; dry + wind 1 → null; `('gust', calm, 2)` → gust wind 2;
  `('gust', calm, null)` → gust wind 2 (gusts are at least windy).
- Auto on a dry, windy day (`weatherAt(2, 35)`) draws `/~+@/`; a dry, breezy day draws no `sky`.
- `/sky windy` → "Showing gusts, windy" and draws gusts; `/sky gale` → "Showing gusts, gale".
- Gusts move left to right: on a row with one `@`, the `@` column grows after one tick.
- Windy gusts are at most 14 cells; at gale at least one is 15 or more.
- Gusts fit the two-row strip: 2 lines, each ≤ 60 columns.
- The unknown-word message lists windy and gale.

Then `types/index.d.ts` (`SkyKind` and `SkyChoice` gain `gust`), `hooks/register.tsx`
(`fallOf`, parsing `windy`/`gale`, wording), `hooks/sky.tsx` (gust drawing), README.
