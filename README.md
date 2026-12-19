# Powder Planner

A personal ski conditions and 15-day snow forecast app for picking where and when to ski.

- **Trip finder:** ranks your resorts by their best 3-day snow window in the next 10 days and lists storm days.
- **Resort pages:** current weather, recent snow, snowpack vs. median, a 15-day day/overnight forecast, totals over 3/5/7/10/15 days by model, snow quality and density estimates, freezing level, confidence, and how the forecast has changed run to run.
- **Your list:** favorite, hide and add resorts (saved in your browser).

## Data
| Source | What | How |
|---|---|---|
| Open-Meteo | ECMWF, GFS, GEM, JMA, ICON forecasts at mid-mountain elevation | Daily job + live in the browser on Refresh |
| USDA NRCS SNOTEL | Snow depth, snow water, % of median, observed new snow | Daily job (nearest station within 40 km) |
| NOAA NWS | Gridded snowfall forecast (~7 days) | Daily job |
| Resort sites | Lift status, terrain, webcams | Linked from each resort page |

Snowfall is recomputed from each model's precipitation with a temperature-based snow-to-liquid ratio. Everything is tagged on the page as Observed, Forecast or Estimate.

## How it runs
`.github/workflows/update.yml` runs `scripts/update.mjs` at 12 PM Pacific, saves `data/latest.json` and `data/history/`, and publishes the site with GitHub Pages. Run it any time from the Actions tab (Run workflow).

GitHub often starts scheduled runs hours late or skips them, so every scheduled run (the hourly lift ones too) checks whether the daily forecast update is due: after noon Pacific with none yet today, or whenever the last forecast is more than 25 hours old. If GitHub's Pages publish step hiccups, the workflow waits a minute and tries once more.

To add a resort to the daily job (SNOTEL, NOAA, history), add it to `resorts.json`. Optional `snotel` field pins a station triplet, e.g. `"snotel": "766:UT:SNTL"`.

## Lift and run status

`scripts/lifts.mjs` reads each resort's own public feed or page, with no sign-in:

- Mammoth, Snow Summit, Bear Mountain, Palisades Tahoe, Solitude: Alterra's MountainPowder feed
- Heavenly: the terrain status data on its lift status page
- Alta: the status data on its lift and terrain page
- Big Sky, Brighton: Boyne Resorts' facilities feed
- Snowbasin: the lift and trail tables on its mountain report

Snowbird and Jackson Hole put a bot check in front of their pages, and Taos's page doesn't publish winter status in a readable form, so those link out instead. Lift status refreshes hourly from about 7 AM to 5 PM Pacific (published without a commit) and with the 12 PM data run.
