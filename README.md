# Brolly SG

One glanceable answer before you leave the house in Singapore: **bring an umbrella**, **wear a mask**, or **good to go**.

Brolly SG is a small web app that turns live government weather data into a single verdict for your home or your workplace. There is no signup, no backend, no API key and no tracking. It runs entirely in your browser.

**Live app: <https://4everhero.github.io/brolly-sg/>**

## What it shows

- **Verdict card:** the one answer, with the reason underneath.
- **Next 2 hours:** NEA's 2-hour forecast for your area.
- **Air (PSI):** the 24-hour PSI for the nearest region, with the PM2.5 reading.
- **Temperature:** the reading from the nearest weather station.

### How the verdict is decided

| Condition | Verdict |
|---|---|
| Forecast mentions rain, showers or thunder | Bring an umbrella (heavy and thundery weather adds "maybe wait it out") |
| PSI above 100, or the forecast is hazy | Wear a mask |
| Anything else | Good to go (adds "bring water" at 33 °C and above) |

Rain takes priority over the mask, and the mask over "good to go". "Slightly Hazy" does not trigger the mask on its own.

The app does not guess. If the feed has no forecast for your area, or the saved data is too old to trust, it says so instead of giving a verdict.

## Run it locally

You need Python 3 (already on macOS and most Linux) or any other static file server. There is nothing to install.

```bash
git clone https://github.com/4everhero/brolly-sg.git
cd brolly-sg
python3 -m http.server 8766
```

Then open <http://localhost:8766>.

The app must be served over `http://localhost` or `https`. Opening `index.html` straight from disk will not work, because the service worker and the data requests need a proper origin.

## How to use it

1. **First visit:** a dialog asks for your **Home** and **Work** areas. Pick the areas nearest to where you live and work. "Use my location for Home" fills in the nearest area for you (the browser will ask for permission; skip it if you prefer to pick by hand).
2. **Read the verdict.** Use the **Home** and **Work** tabs to switch between your two places. Left and right arrow keys also switch tabs.
3. **Refresh:** tap the refresh button (↻). Data is cached for 5 minutes, and the app refreshes itself when you come back to the tab.
4. **Change places later:** tap the gear button (⚙), pick new areas and press **Save**.

Your choices are saved only in your browser's local storage. Nothing is sent anywhere except the requests to data.gov.sg.

### Area names

Areas use NEA's own list of 47 forecast areas, so downtown is called **City** (not "Downtown Core").

## Install it on your phone

Brolly SG is a progressive web app, so you can add it to your home screen. Open the [live app](https://4everhero.github.io/brolly-sg/) on your phone, since installing needs **https** (a service worker will not register over plain http, except on localhost).

- **iPhone (Safari):** Share, then **Add to Home Screen**.
- **Android (Chrome):** menu, then **Install app** or **Add to Home screen**.

Once installed, it opens full screen and loads the app shell even with a poor connection. Weather data itself still needs a connection. If you are offline, it shows the last saved data with its age, and stops showing a verdict once that data is older than the forecast window.

## Where the data comes from

All data is from the National Environment Agency through [data.gov.sg](https://data.gov.sg) real-time APIs. They are free and need no key.

| Feed | Endpoint |
|---|---|
| 2-hour weather forecast | `https://api-open.data.gov.sg/v2/real-time/api/two-hr-forecast` |
| PSI | `https://api-open.data.gov.sg/v2/real-time/api/psi` |
| Air temperature | `https://api-open.data.gov.sg/v2/real-time/api/air-temperature` |

Anonymous callers are **rate limited** (the API answers "too many requests" and asks you to wait about 10 seconds). Brolly SG copes with this by caching responses for 5 minutes, fetching one feed at a time, retrying after the wait, and falling back to saved data. If you build something heavier on top of these feeds, sign up for a free API key on data.gov.sg.

## Project layout

| File | Purpose |
|---|---|
| `index.html` | Page structure and the settings dialog |
| `styles.css` | Styling, with light and dark themes |
| `app.js` | Fetching, caching, the verdict logic and rendering |
| `sw.js` | Service worker that caches the app shell (network first, 3 second timeout) |
| `manifest.webmanifest` | Install details for the home screen |
| `icon.svg`, `icon-*.png` | App icons (the 180 px one is the iPhone icon) |
| `build-artifact.py` | Builds `brolly-artifact.html` (see below) |
| `brolly-artifact.html` | Single-file version for publishing as a Claude artifact |

It is plain HTML, CSS and JavaScript. There is no build step and no dependencies.

## The artifact version

`brolly-artifact.html` is a single-file build made for publishing as a [Claude](https://claude.ai) artifact. Artifact sandboxes block network calls to other sites, so this version **cannot reach live data**. It tries the live feed first and otherwise shows a snapshot, clearly labelled "Demo data" with the date and time it was taken. Do not use that version to decide about today's weather.

To rebuild it after changing the source files:

```bash
python3 build-artifact.py
```

The script fetches a fresh snapshot (this takes about 15 seconds because of the rate limit), then combines `index.html`, `styles.css` and `app.js` into one file. It needs Python 3 and no extra packages.

## Troubleshooting

- **"Cannot load data":** check your connection and tap refresh. If you just refreshed several times, wait a minute and try again.
- **"Server is busy":** you hit the rate limit. The app is showing saved data. Wait about a minute, then refresh.
- **"Data too old":** you have been offline longer than the forecast is valid. Reconnect and tap refresh.
- **"No forecast right now":** NEA has no forecast for your area at the moment. Try again in a few minutes, or pick a neighbouring area.
- **Seeing old files after an update:** the service worker is network first, so a normal reload picks up changes. If a browser still shows a stale version, clear the site data once.

## Hosting your own copy

The live app is served by GitHub Pages straight from the `main` branch, with no build step. To host your own copy, fork or clone the repo, then in the repository's **Settings, Pages**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`. All paths in the app are relative, so it works under a repo sub-path like `/brolly-sg/`.

## Known limits

- The verdict uses NEA's **24-hour PSI**, not an hourly reading, so a sudden short haze spike may not show up.
- The forecast is per area for the next 2 hours, not for your exact street.
- The Home and Work tabs show conditions at those places. The app does not look at your route between them.

## License

No license has been chosen yet. Until one is added, the default is that all rights are reserved.
