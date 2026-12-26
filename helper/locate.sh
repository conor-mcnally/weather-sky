#!/bin/sh
# Prints where this Mac is, as one line of JSON (see where.swift), from Location
# Services. Builds WeatherSkyLocation.app into the data folder ($1) the first
# time, and again only when where.swift or Info.plist change: a rebuilt app may
# be asked for permission afresh. Needs the Xcode command line tools (swiftc).
set -eu

here=$(cd "$(dirname "$0")" && pwd)
data=${1:-"$HOME/Library/Application Support/weather-sky"}
app="$data/WeatherSkyLocation.app"
stamp="$app/Contents/Resources/source.sha"
want=$(cat "$here/where.swift" "$here/Info.plist" | /usr/bin/shasum | cut -c1-40)

if [ ! -x "$app/Contents/MacOS/where" ] || [ "$(cat "$stamp" 2>/dev/null || true)" != "$want" ]; then
  [ -x /usr/bin/swiftc ] || { echo "no swiftc: install the Xcode command line tools" >&2; exit 1; }
  /bin/mkdir -p "$data"
  build=$(/usr/bin/mktemp -d "$data/build.XXXXXX")
  trap '/bin/rm -rf "$build"' EXIT
  /bin/mkdir -p "$build/WeatherSkyLocation.app/Contents/MacOS" "$build/WeatherSkyLocation.app/Contents/Resources"
  /usr/bin/swiftc -O "$here/where.swift" -o "$build/WeatherSkyLocation.app/Contents/MacOS/where" >&2
  /bin/cp "$here/Info.plist" "$build/WeatherSkyLocation.app/Contents/Info.plist"
  echo "$want" > "$build/WeatherSkyLocation.app/Contents/Resources/source.sha"
  /usr/bin/codesign --force --sign - "$build/WeatherSkyLocation.app" >&2
  /bin/rm -rf "$app"
  /bin/mv "$build/WeatherSkyLocation.app" "$app"
fi

out=$(/usr/bin/mktemp)
err=$(/usr/bin/mktemp)
/usr/bin/open -W -n --stdout "$out" --stderr "$err" "$app"
if [ -s "$out" ]; then
  /bin/cat "$out"
  /bin/rm -f "$out" "$err"
else
  /bin/cat "$err" >&2
  /bin/rm -f "$out" "$err"
  exit 1
fi
