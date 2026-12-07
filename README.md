# Middy

Meeting up in Jabodetabek? Drop a pin for each person, choose **Motor** or **Mobil**, and Middy suggests a place everyone can reach by road.

- **Batasi jarak terjauh** keeps the longest trip as short as possible.
- **Jarak lebih merata** brings the shortest and longest trips closer together, even if that means driving farther overall.

Middy picks the best of the places it checks, not the best possible spot in Jabodetabek. It compares distance, not travel time, traffic, or toll costs.

## Run locally

You'll need Node.js 22.12 or newer and a [Valhalla](https://valhalla.github.io/valhalla/) server loaded with OpenStreetMap road data for Jabodetabek. The [Geofabrik Java extract](https://download.geofabrik.de/asia/indonesia/java/) covers the area.

```sh
npm ci
VALHALLA_URL=http://127.0.0.1:8002 npm run dev
```

Open the URL Vite prints. Click the map or use **Tambah pin** to add at least two starting points, or choose **Coba contoh** to try a meetup between Bekasi, Tangerang, and Bogor.

For a production build, run `npm run build`, then start the server with `VALHALLA_URL=http://127.0.0.1:8002 npm start`. For a public deployment, set up rate limits and follow the [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/) and [Photon's usage guidance](https://github.com/komoot/photon#public-demo-server).

## Tests

```sh
npm run check
npm test
npx playwright install chromium
npm run test:browser
```

Browser tests use a fake router and stub address lookup by default. To test against a running Valhalla server, run `MIDDY_LIVE_ROUTER=1 VALHALLA_URL=http://127.0.0.1:8002 npm run test:browser`. Set `MIDDY_LIVE_GEOCODER=1` to also test against Photon.

## Data and privacy

Map and routing data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the [ODbL](https://opendatacommons.org/licenses/odbl/). Middy sends address searches and coordinates from dropped pins to [Photon](https://github.com/komoot/photon), and starting coordinates to the configured Valhalla server for routing. Middy doesn't store starting points, and the share link includes only the meeting point.
