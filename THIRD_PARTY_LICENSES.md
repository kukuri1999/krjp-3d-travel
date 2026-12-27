# Third-party licences and data sources

Commercial-use audit of the Korea–Japan 3D travel planner. Last updated 2026-12-27.

This is an engineering record, not legal advice. Each entry says how far it was checked:

- **Checked**: read from the installed package, this repository or a live response on the date above.
- **Terms not re-read**: the licence is recorded as understood when the source was chosen. The
  provider's terms page was not opened during this audit. Read it before a commercial launch.

## Summary

| Area | Source | Licence | Commercial use | Status |
| --- | --- | --- | --- | --- |
| Libraries | npm packages | MIT, ISC, BSD, Apache-2.0 | Yes, keep the notices | Checked |
| Fonts | Pretendard, Pretendard JP | SIL OFL 1.1 | Yes | Terms not re-read |
| Coastlines | Natural Earth 1:10m | Public domain | Yes | Terms not re-read |
| Weather | MET Norway Locationforecast 2.0 | CC BY 4.0 | Yes, with credit and caching | Terms not re-read |
| Street map | OpenStreetMap tiles | Data ODbL | Low volume only, see below | Terms not re-read |
| Japan map and aerial photos | GSI Japan | CC BY 4.0 compatible | Yes, with credit | Terms not re-read |
| Place search | Nominatim | Data ODbL | Low volume only, see below | Terms not re-read |
| Exchange rate | Frankfurter | MIT, public reference rates | Yes | Terms not re-read |
| Routing | Built-in graph | Own data | Yes | Checked |

## npm packages

Versions and licences come from the installed packages.

### Direct production dependencies

| Package | Version | Licence |
| --- | --- | --- |
| `react`, `react-dom` | 18.3.1 | MIT |
| `three` | 0.169.0 | MIT |
| `@react-three/fiber` | 8.18.0 | MIT |
| `@react-three/drei` | 9.122.0 | MIT |
| `leaflet` | 1.9.4 | BSD-2-Clause |
| `lucide-react` | 0.468.0 | ISC |
| `lz-string` | 1.5.0 | MIT |
| `qrcode` | 1.5.4 | MIT |

### Transitive production dependencies

No GPL, AGPL, LGPL or non-commercial licence was found in the production tree. Besides MIT and ISC
packages it contains:

| Package | Version | Licence |
| --- | --- | --- |
| `@mediapipe/tasks-vision` | 0.10.17 | Apache-2.0 |
| `draco3d` | 1.5.9 | Apache-2.0 |
| `hls.js` | 1.7.5 | Apache-2.0 |
| `promise-worker-transferable` | 1.0.4 | Apache-2.0 |
| `@webgpu/types` | 0.1.74 | BSD-3-Clause |
| `ieee754` | 1.2.1 | BSD-3-Clause |
| `webgl-constants` | 1.1.1 | MIT |

`webgl-constants` (through drei and `detect-gpu`) has no `license` field in its `package.json`, so
licence scanners report it as unknown. Its `LICENSE` file is the MIT licence.

### Build tools whose output ships

| Package | Version | Licence | What ships |
| --- | --- | --- | --- |
| `tailwindcss`, `@tailwindcss/vite` | 4.3.5 | MIT | Generated CSS |
| `world-atlas` | 2.0.2 | ISC | Coastlines extracted into `src/data/geoPolygons.ts` |

Other development dependencies include `topojson-client` (ISC), `vite` and `@vitejs/plugin-react`
(MIT) and `typescript` (Apache-2.0).

## Fonts

Pretendard and Pretendard JP v1.3.9, SIL Open Font License 1.1, loaded from jsDelivr by
`index.html`. The OFL allows commercial use and embedding, but not selling the fonts on their own.

## Coastlines

Natural Earth 1:10m, public domain, taken from `world-atlas` (`countries-10m.json`). No credit is
required.

## Weather

MET Norway Locationforecast 2.0, CC BY 4.0, used in `src/utils/weather.ts`.

- **Credit**: show `weather.attribution` ("MET Norway (CC BY 4.0)") wherever the data appears.
- **Changes made**: hourly values are regrouped into nine conditions and cut to 48 hours. CC BY 4.0
  asks for changes to be indicated.
- **Load**: a full refresh is 8 requests, in batches of 3 with 120 ms between them. Results are kept
  in the browser for 45 minutes, or 5 minutes when a zone failed. The browser's HTTP cache follows
  the `Expires` header.
- **Privacy**: only the fixed coordinates of the 8 zones are sent, never those of a trip.
- **Identification**: a web page cannot set its own `User-Agent`. At scale, set
  `VITE_WEATHER_PROXY_URL` to a server that sends an identifying one and caches responses.

## Map tiles

| Layer | Source | Credit shown |
| --- | --- | --- |
| Detailed roads (default) | `tile.openstreetmap.org` | © OpenStreetMap contributors |
| GSI map | `cyberjapandata.gsi.go.jp/xyz/std` | 出典：国土地理院 (CC BY 4.0) |
| Aerial photos | `cyberjapandata.gsi.go.jp/xyz/seamlessphoto` | 出典：国土地理院 (CC BY 4.0) |

- **OpenStreetMap**: the data is ODbL. The public tile servers are a donated service without any
  guarantee. For a commercial site with real traffic, set `VITE_OSM_TILE_URL` to a commercial or
  self-hosted tile server.
- **GSI Japan**: both layers are made for Japan. In live checks, detailed tiles over Seoul came back
  as 404 or practically empty, so these layers show no useful detail in Korea.

## Place search

Nominatim, with OpenStreetMap data under ODbL, used in `src/utils/geo.ts`.

- Searches run only when the user submits one, never while typing.
- The last 50 answers are kept in the browser for 24 hours.
- The search text goes to the Nominatim server.
- For commercial scale, set `VITE_GEOCODER_URL` to a Nominatim-compatible `/search` endpoint.

## Exchange rate

Frankfurter (`api.frankfurter.dev`), open source under MIT, publishes the reference rates of central
banks such as the ECB. They are for information only and not meant for transactions.

## Routing

`src/data/realRoutes.ts` contains the project's own road and rail graph: 542 nodes and 668 edges,
counted from the code. Earlier texts that mention 363 nodes and 447 edges are out of date. Travel
times are estimates from typical speeds.

By default, no routing request leaves the browser. Set `VITE_OSRM_BASE_URL` to use a self-hosted or
licensed OSRM server for walks, cars and buses. OSRM routes usually come from OpenStreetMap data, so
the ODbL credit applies to them.

Links to Google Maps open the public website. No Google API, tile or key is used.

## Configuration for commercial operation

All variables are optional and read at build time. They end up in the public bundle, so never put a
secret in them.

| Variable | Value |
| --- | --- |
| `VITE_WEATHER_PROXY_URL` | Forecast proxy. Receives `?lat=…&lon=…` and returns the MET Norway JSON |
| `VITE_OSM_TILE_URL` | Tile template with `{z}`, `{x}` and `{y}` |
| `VITE_OSM_TILE_ATTRIBUTION` | Extra credit of that tile host, as HTML. OpenStreetMap stays credited |
| `VITE_SATELLITE_TILE_URL` | Imagery template with `{z}`, `{x}` and `{y}` |
| `VITE_SATELLITE_TILE_ATTRIBUTION` | Credit of that imagery, as HTML. Replaces the GSI credit |
| `VITE_GEOCODER_URL` | Nominatim-compatible search endpoint |
| `VITE_OSRM_BASE_URL` | OSRM server without a path, e.g. `https://osrm.example.com` |

## Removed or avoided in this audit

| Service | Decision | Reason |
| --- | --- | --- |
| Esri World Street Map and World Imagery | Removed | Commercial use needs an ArcGIS licence |
| Public OSRM demo server | Removed | Demo service, not for commercial or production use |
| Open-Meteo free tier | Not adopted | The free tier is limited to non-commercial use |

## Open items before a commercial launch

1. Read the current terms of every source marked "Terms not re-read".
2. Check the GSI tile list for extra credits. Some layers, `seamlessphoto` in particular, may name
   other data sources at low zoom levels, and the app shows only the general GSI credit.
3. Publish the library notices. MIT, BSD, ISC and Apache-2.0 require the copyright and licence text
   to accompany copies, and the build does not generate a complete notice file yet.
4. Move OpenStreetMap tiles and Nominatim to a commercial or self-hosted provider once traffic is
   more than light.
