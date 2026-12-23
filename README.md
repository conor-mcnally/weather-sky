# weather-sky

A Claude Code mod that makes your terminal feel a little more like home: when it's snowing, raining, sleeting, foggy or stormy where you are, a faint version of it drifts behind the conversation. Drizzle is a few fine specks; heavy rain falls in steady, thin streaks with the odd splash along the bottom, cosy rather than busy. Rain and snow lean with the wind, fog drifts slowly sideways, and a storm glimmers now and then. On a dry but windy day, little cartoon gusts (`~~~~~~~@`) blow across instead. On a calm or breezy dry day it shows nothing at all.

- In Claude Code's fullscreen layout, the weather shows in the empty space behind the conversation and never covers any text.
- Outside the fullscreen layout, it shows in a thin strip, two rows tall, above the prompt.
- In the wind, rain slants and snow drifts sideways; `/sky` says when it's breezy, windy or very windy.
- It's sparse and muted on purpose. It rests while the window isn't focused, holds still for anyone who asks their terminal for reduced motion, and hides while a dialog or question is open.

## Install

At the prompt of a terminal session:

```
/plugin install weather-sky --marketplace conor-mcnally/weather-sky
```

Answer `y` to add the marketplace, then press Enter to install it for your user.

From a shell:

```
claude plugin install weather-sky --marketplace conor-mcnally/weather-sky
```

## Use

| Command | What it does |
| --- | --- |
| `/sky` | Shows the weather where you are and what's on screen |
| `/sky snow`, `/sky drizzle`, `/sky rain`, `/sky downpour`, `/sky sleet`, `/sky fog` or `/sky storm` | Shows that effect whatever the weather, for a preview or just because |
| `/sky windy` or `/sky gale` | Shows gusts whatever the weather |
| `/sky rain windy` | Adds a wind to any effect: `calm`, `breezy`, `windy` or `gale`. Leave it off to follow the real wind |
| `/sky off` | Turns it off |
| `/sky auto` | Follows the weather again (the default) |
| `/sky refresh` | Checks the weather now |

Your choice is remembered across sessions. The weather is checked when a session starts and every 10 minutes after that, so when the rain stops the sky clears within a quarter of an hour or so (Open-Meteo itself updates every 15 minutes). Where you are is looked up again once an hour.

## Location

The **Location** setting (under weather-sky in `/config`) is `auto` by default:

- **auto** finds you from your internet connection: your IP address is sent to [ipinfo.io](https://ipinfo.io). It's usually right to the town or city, but it can be well off on a VPN or a mobile hotspot.
- **A town or city** (such as `Galway`) or **coordinates** (`53.27,-9.05`) set the place yourself, and nothing goes to ipinfo.io.

Either way, the place is sent to [Open-Meteo](https://open-meteo.com), a free weather service with no account or key, to look up the current weather and wind.

## How it works

`hooks/register.tsx` looks up the weather and decides what falls. `hooks/sky.tsx` draws it: it runs in the terminal's own drawing thread, on the terminal's frame clock, so the animation costs nothing between frames.

## License

MIT. See [LICENSE](LICENSE).
