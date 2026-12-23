# Wind, Fog, Storms and Sleet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** weather-sky draws wind, fog, thunderstorms and sleet, all read from the one Open-Meteo request it already makes.

**Architecture:** `hooks/register.tsx` reads more weather codes into new kinds and adds `wind_speed_10m` to the request, turning it into a wind level. It hands `{ kind, isHeavy, wind }` to the one falling layer, `hooks/sky.tsx`, which learns to draw fog, sleet, wind drift and a storm glimmer. Shared types live in `types/index.d.ts`.

**Tech Stack:** TypeScript/TSX Claude Code mod (`claude-code` engine API), tests with `claude-code/testing` run by `claude plugin test`.

**Spec:** `docs/superpowers/specs/2026-12-23-more-weather-design.md`

## Global Constraints

- Nothing is drawn in clear, dry weather: codes 0–3 still draw nothing.
- No new service or request: `wind_speed_10m` joins `current=` in the existing Open-Meteo forecast call.
- Wind levels: calm < 12 km/h, breezy 12–29, windy 30–49, very windy 50+. Words: `breezy`, `windy`, `very windy`; nothing when calm.
- Wind always pushes left to right on screen.
- Codes: fog 45, 48; sleet 56, 57, 66, 67; storm 95, 96, 99; snow and rain otherwise as today; `HEAVY_CODES` unchanged.
- Storm glimmer: every 20–40 s, one tick (140 ms) of brighter drops. Never a full-screen flash; it is still drawn only while the existing tick runs (focused, no reduced motion).
- Keep the muted palette and sparse spacing; never draw over text (the existing Underlay/AbovePrompt placement stays as it is).
- Verify with `claude plugin test .` from the `weather-sky` folder. There is no TypeScript checker installed; keep the types right by hand.

## Review Focus

1. A `last` weather stored before this change has no `wind`: it must read as calm, not crash or draw `NaN` positions. (Test in Task 1.)
2. Open-Meteo answering without `wind_speed_10m`, or with a non-number: the weather still draws, calm. (Test in Task 1.)
3. Fog and sleet in the two-row strip outside fullscreen: still exactly 2 lines, nothing outside them. (Test in Task 2.)
4. A very windy day: drops that drift off the right edge come back on the left, never pile up or vanish. (Test in Task 2.)
5. `/sky` with a wrong word lists every valid word, including the new ones. (Test in Task 1.)

---

### Task 1: Read the new weather and wind, and accept the new `/sky` words

**Files:**
- Modify: `types/index.d.ts`
- Modify: `hooks/register.tsx`
- Modify: `hooks/sky.tsx` (tables only: new kinds borrow existing looks until Task 2)
- Modify: `README.md`
- Test: `hooks/sky.test.tsx`

**Interfaces:**
- Produces (in `types/index.d.ts`):
  - `type SkyKind = 'snow' | 'rain' | 'sleet' | 'fog' | 'storm'`
  - `type WindLevel = 0 | 1 | 2 | 3` (calm, breezy, windy, very windy)
  - `Sky` gains `wind?: WindLevel` (optional: stored weather from before has none)
  - `type SkyChoice = 'auto' | 'snow' | 'rain' | 'sleet' | 'fog' | 'storm' | 'off'`
  - `type FallProps = { kind: SkyKind; isHeavy: boolean; wind: WindLevel }`
- Produces (exported from `hooks/register.tsx`):
  - `skyOf(code: number, place: string, at: number, windKmh?: number): Sky` (missing or non-finite `windKmh` → wind 0)
  - `windLevelOf(kmh: number): WindLevel`
  - `fallOf(picked: SkyChoice, weather: Sky | null): FallProps | null`. A missing `weather.wind` → 0. Forced picks use `weather?.wind ?? 0`.

- [ ] **Step 1: Write the failing tests** in `hooks/sky.test.tsx`

Add a `weatherAt(code, wind?)` variant: when `wind` is given, the forecast answer is `{ current: { weather_code: code, wind_speed_10m: wind } }`. Leave the existing calls as they are (no wind field). Import `skyOf, windLevelOf, fallOf`.

```tsx
test('weather codes read as snow, rain, sleet, fog, storm or nothing', () => {
  expect(skyOf(73, 'X', 0).kind).toBe('snow')
  expect(skyOf(61, 'X', 0).kind).toBe('rain')
  expect(skyOf(45, 'X', 0).kind).toBe('fog')
  expect(skyOf(48, 'X', 0).kind).toBe('fog')
  expect(skyOf(66, 'X', 0).kind).toBe('sleet')
  expect(skyOf(56, 'X', 0).kind).toBe('sleet')
  expect(skyOf(95, 'X', 0).kind).toBe('storm')
  expect(skyOf(95, 'X', 0).isHeavy).toBe(true)
  expect(skyOf(2, 'X', 0).kind).toBe(null)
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
  expect((await $.command.run({ command: 'sky' })).text).toContain('light rain, breezy')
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
```

Replace the old `weather codes read as snow, rain or nothing` test with the first test above. If `$.command.run` in the kit needs another field (check `CommandRunArgs` in `.claude-plugin/types/claude-code/index.d.ts`), add it. Don't change what the tests assert.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `claude plugin test .`
Expected: the five new tests FAIL (`windLevelOf`/`fallOf` not exported, kinds read as rain/null). The four drawing tests still pass.

- [ ] **Step 3: Implement in `types/index.d.ts` and `hooks/register.tsx`**

- Update the types as in Interfaces.
- `FOG_CODES`, `SLEET_CODES` and `STORM_CODES` per Global Constraints. Take 56, 57, 66, 67 and 95, 96, 99 out of `RAIN_CODES`.
- Forecast URL `current=weather_code,wind_speed_10m`. Pass `current.wind_speed_10m` to `skyOf` when it's a number.
- `CHOICES` becomes the new `SkyChoice` list. `argumentHint` is `[snow|rain|sleet|fog|storm|off|auto|refresh]`. The description and the unknown-word message read "snow, rain, sleet, fog, storm, off, auto or refresh".
- In `describe`, the weather words get `, <wind words>` appended when the wind isn't calm: `Galway: light rain, breezy, checked 0 min ago.`
- Export `fallOf` and `windLevelOf`.

- [ ] **Step 4: Keep `hooks/sky.tsx` drawing every kind**

Extend `SPACING`, `GLYPHS` and `COLORS` (and `newDrop`'s `isRain`) so `sleet` and `storm` borrow rain's entries and `fog` borrows snow's. That way nothing is `undefined` before Task 2. Wind is ignored here.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `claude plugin test .`
Expected: all tests PASS.

- [ ] **Step 6: Update `README.md`**

The intro mentions fog, sleet and storms. The Use table gets `/sky sleet`, `/sky fog` and `/sky storm` next to the snow and rain row. Add one line saying rain and snow lean with the wind.

- [ ] **Step 7: Commit**

```bash
git add -- types/index.d.ts hooks/register.tsx hooks/sky.tsx hooks/sky.test.tsx README.md
git commit -m "Read fog, sleet, storms and wind from the weather" -- types/index.d.ts hooks/register.tsx hooks/sky.tsx hooks/sky.test.tsx README.md
```

---

### Task 2: Draw fog, sleet and wind

**Files:**
- Modify: `hooks/sky.tsx`
- Test: `hooks/sky.test.tsx`

**Interfaces:**
- Consumes: `FallProps = { kind: SkyKind; isHeavy: boolean; wind: WindLevel }` from Task 1, and `/sky <word>` to force a kind.

**Looks (pinned so the tests can check them):**
- **Windy rain** (`wind >= 2`, kinds rain, sleet and storm) draws its rain drops as `╲`. Calm and breezy rain keep `│`/`╵`.
- **Fog** draws `~` (near) and `-` (far) in a grey around `#7d848c`. Its marks move sideways only, never down. Base drift is about 0.1 columns a tick, plus the wind's. Spacing is sparser than snow (around 260 cells a mark).
- **Sleet** alternates by drop index: even drops behave and look like rain, odd drops like snow (speed, sway, glyphs).
- **Wind drift:** each tick `x += DRIFT[wind]`, with `DRIFT = [0, 0.15, 0.4, 0.8]` for rain-like drops and half that for snow-like drops. `x` wraps modulo `columns`, so nothing leaves for good. These numbers are the builder's to tune.

- [ ] **Step 1: Write the failing tests**

Add a `driven(word, wind, mount)` helper. It sets up `weatherAt(2, wind)` (dry, so only the forced pick draws), starts the session, settles, runs `/sky <word>`, mounts and resizes the given surface, advances 2000 ms and returns the `Text` drawn `in` the Client. Use a 120×40 underlay so there are enough drops for the glyph checks to be stable.

```tsx
test('fog drifts in the background, sideways', ...)          // text matches /[~-]/, has 40 lines
test('sleet mixes rain and snow', ...)                       // text matches /[│╵]/ and /[.·]/
test('windy rain slants, calm rain falls straight', ...)     // wind 35: matches /╲/; wind 0: no ╲
test('a gale carries drops round, not away', ...)            // wind 80, rain: after 30000 ms the drop count on screen (non-space cells) is still > 0 and within ±50% of the count at 2000 ms
test('fog and sleet stay in the two-row strip', ...)         // STRIP mount, resize 60×2, both kinds: exactly 2 lines, each ≤ 60 columns
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `claude plugin test .`
Expected: fog (no `~`), sleet (no snow glyphs) and windy rain (no `╲`) FAIL. The others may pass already.

- [ ] **Step 3: Implement in `hooks/sky.tsx`**

Replace Task 1's borrowed table entries with real ones. Give `Drop` `isSnowy: boolean`, set in `newDrop` from kind and index. That one flag picks speed, sway, glyph and drift, so sleet needs no other branch. Fog drops spawn anywhere (`x` and `y` random) and are recycled only by wrapping horizontally. Reseeding on kind or heaviness change stays as it is. A wind change only changes the drift and doesn't reseed.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `claude plugin test .`
Expected: all tests PASS. Run it 3 times; all three pass (the drops are random).

- [ ] **Step 5: Commit**

```bash
git commit -m "Draw fog, sleet and wind" -- hooks/sky.tsx hooks/sky.test.tsx
```

---

### Task 3: The storm glimmer

**Files:**
- Modify: `hooks/sky.tsx`
- Test: `hooks/sky.test.tsx`

**Interfaces:**
- Consumes: `FallProps.kind === 'storm'` from Task 1. Storm draws as heavy rain (Task 2's rain look, spacing halved as for `isHeavy`), whatever `isHeavy` says.

- [ ] **Step 1: Write the failing tests**

```tsx
test('a storm glimmers now and then, and only briefly', ...)
// /sky storm, 120×40 underlay. Advance 140 ms at a time for 45000 ms. At each
// step read the Text in 'sky'. Expect at least 1 step where props.dimColor is
// false. Expect no two consecutive steps both undimmed. Expect every undimmed
// step to be ≥ 20000 ms after the previous one.
test('rain never glimmers', ...)
// same loop with /sky rain: props.dimColor is never false.
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `claude plugin test .`
Expected: `a storm glimmers...` FAILS (never undimmed).

- [ ] **Step 3: Implement in `hooks/sky.tsx`**

`Sim` gains `nextFlashTick: number` and `isFlashing: boolean`. At seed, and after each flash, `nextFlashTick = tick + round((20000 + random * 20000) / TICK_MS)`. `step` sets `isFlashing = kind === 'storm' && tick >= nextFlashTick` and moves `nextFlashTick` on when it flashes. While flashing, draw the `Text` without `dimColor` and in `#9fb4c8` (lighter than rain's `#5a7590`, still muted). Only the drops change; the background stays empty.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `claude plugin test .`
Expected: all tests PASS, three runs in a row.

- [ ] **Step 5: Commit**

```bash
git commit -m "Let storms glimmer now and then" -- hooks/sky.tsx hooks/sky.test.tsx
```
