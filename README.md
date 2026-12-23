# VFR arrival planner

Tells you which runway to expect at a Canadian aerodrome and how to join the circuit, using live wind. Set up for Kitchener (CYKF) to Goderich (CYGD).

**This is a preflight planning aid.** Check the CFS, NOTAMs and a full weather briefing. The windsock and the traffic on frequency decide the runway.

## Run it

Needs Node 22.18 or newer.

    npm install     (first time only)
    npm start

Open http://127.0.0.1:5310. Stop it with Ctrl+C. To change the port, edit `server.port` in `config/settings.json`.

    npm test            tests, using saved real responses, no network needed
    npm run typecheck

## Use it

Enter a departure, a destination and your ETA in local time. The app works out when to leave from the winds aloft. Departures can be Canadian or US; destinations must be Canadian, because the joining procedure is.

- If the current wind and the forecast at your ETA pick different runways, both are shown.
- The runway buttons show the full plan for any other paved runway.
- "Try a different wind" is for what-if checks. The result is labelled as not live.

## Verify the circuit data (do this first)

Circuit direction, circuit height, the radio frequency and the 5 NM radio area are **assumed**, and the app warns about them until you confirm them.

1. Look up the aerodrome in the current Canada Flight Supplement (CFS). In the PRO section, look for right-hand circuits (for example "Rgt hand circuits Rwy 14") and any special circuit height.
2. In the app, show each runway, choose Left-hand or Right-hand, and tick "Direction confirmed in the CFS". This is saved to `data/airports.json`. Changing the direction clears the tick.
3. In `data/airports.json`, correct `circuitHeightFt` and `radio` if needed, and set their `verified` to `true`.
4. Reload the page. The warning goes away for what you verified.

Repeat this with each new CFS edition.

**Also unverified: the joining procedure.** It follows Transport Canada AIM RAC 4.5.2(a), but the only full text that could be read was the October 2009 edition. Transport Canada's site refuses automated requests. Compare RAC 4.5.2 in the current AIM with the notes at the top of `shared/circuit.ts`, then update `AIM_CITATION` there.

## Settings

`config/settings.json` holds your aircraft, call sign, wind limits, runway limits and the circuit distances used on the map. Edits apply on the next plan. The call sign is a sample, so change it to yours.

The circuit distances are planning assumptions, not published values: downwind 0.9 NM from the runway, base 0.75 NM past the threshold, descent point 2.5 NM out on the upwind side, and route-arounds crossing the extended centreline at least 5 NM out. For Goderich, some of these points are over Lake Huron.

## Add or correct an airport

Any Canadian airport in OurAirports works without setup, with unverified left-hand circuits. To confirm or correct one, add it to `data/airports.json`. Every field is optional:

    "CYOS": {
      "circuits": { "18": { "direction": "left", "verified": true } },
      "circuitHeightFt": { "aboveAerodrome": 1000, "verified": true }
    }

The CYGD entry shows every field. To refresh OurAirports, download `airports.csv`, `runways.csv` and `airport-frequencies.csv` from https://ourairports.com/data/ into `data/ourairports/`.

## Data sources

| Data | Source |
|---|---|
| Observed wind | aviationweather.gov METAR, then the NOAA text file, then Environment Canada. Goderich uses station CWGD |
| Newest wind | Environment Canada minute data, shown beside the METAR. You are warned if it picks another runway |
| Forecast and winds aloft | Open-Meteo: Canadian HRDPS 2.5 km model, then the coarser regional model, labelled |
| Nearby METARs and TAF | aviationweather.gov, context only, never used as the destination's wind |
| Airports and runways | OurAirports, with your corrections on top. Disagreements are listed at the bottom of the page |
| Goderich runway positions | OpenStreetMap |
| Magnetic variation | World Magnetic Model 2025, valid to the end of 2029 (`magvar`) |

No API keys are needed. Weather is cached for 2 minutes and forecasts for 10.

## How the runway is chosen

- Wind and runway maths are in degrees true. Headings you fly are shown in magnetic.
- Limits apply to gusts as well as steady wind. Ends within limits are ranked by steady headwind.
- Ends within 3 kt of the best headwind are a close call, and the longest is preferred.
- Under 5 kt including gusts, wind does not decide: the longest runway with the simplest join is shown.
- Variable wind of 5 kt or more assumes the worst case. With a 0 kt tailwind limit, that rejects every runway.
- Variable wind under 5 kt does not apply the wind limits, and shows a caution. A steady light tailwind still rejects that end.
- An observation older than 90 minutes is not used, and the result is labelled forecast-only.

## Known limitations

- It does not decide whether the flight is legal or safe VFR. It flags IFR reports from nearby stations, but does not check ceilings, visibility, NOTAMs, airspace, terrain, daylight, runway condition or performance.
- Destinations without a weather station on the field get a forecast-only result.
- The high-resolution forecast reaches about two days ahead and the regional model about three. Past that there is no forecast.
- Forecast wind is for the hour nearest your ETA. The gust is the highest in the hour containing it.
- The leave-by time ignores climb, taxi and circuit time.
- Circuit headings have no wind correction. Displaced thresholds are not considered.
- At airports with a control tower, the plan applies only when the tower is closed.
- OurAirports has errors, especially runway headings and end positions. Outside Goderich, compare runway details with the CFS.
- Maps need an internet connection.
