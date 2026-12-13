# Routes and public transport

TripWeave shows travel between stops in three ways. Each needs something different to run beyond a test server.

| What | Where it comes from | Cost | What it needs at larger scale |
|---|---|---|---|
| Walking line drawn on the map | OSRM (OpenStreetMap data) | Free | Your own OSRM server (below) |
| Times by foot, transit and car, with the lines and stops of each ride | Google Routes API, on the server | Paid per leg, inside the daily cap | Nothing new; watch the cap |
| The exact route on Google's own map | Google Maps Embed API, in the browser | Free | A browser key (below) |

Google route data is never drawn on our OpenStreetMap map. Times and transit steps are shown as text with Google Maps
credit. The exact path is shown on Google's own map, in an embed, or in Google Maps through the Directions link.

## Walking routes from your own OSRM server

Today walking routes come from the free shared server run by FOSSGIS (`routing.openstreetmap.de`). It is meant for light
use. The API caches each route for six hours and each failure for one minute, but real traffic needs its own server.

1. Download an OpenStreetMap extract for the regions you serve. For example, Europe from Geofabrik is about 30 GB; a
   single country is far smaller.
2. Prepare it with the foot profile:

   ```sh
   docker run -t -v "$PWD:/data" osrm/osrm-backend osrm-extract -p /opt/foot.lua /data/region-latest.osm.pbf
   docker run -t -v "$PWD:/data" osrm/osrm-backend osrm-partition /data/region-latest.osrm
   docker run -t -v "$PWD:/data" osrm/osrm-backend osrm-customize /data/region-latest.osrm
   ```

3. Run it:

   ```sh
   docker run -d -p 5000:5000 -v "$PWD:/data" osrm/osrm-backend osrm-routed --algorithm mld /data/region-latest.osrm
   ```

4. Point the API at it. Nothing else changes:

   ```sh
   TRIPWEAVE_WALK_ROUTING_URL=http://localhost:5000/route/v1/foot
   ```

Memory is the main cost: a country needs a few GB of RAM, and all of Europe needs tens of GB. Prepare the data again when
you want newer maps; monthly is usually enough.

## Transit and timing from Google

The server asks the Google Routes API for each leg of a day, with the departure time the day's schedule gives it. For
transit, it reads each ride: the line, where to get on and off, the number of stops and the direction. The studio lists
them under the leg, for example "Tram 28 from Sé to Estrela, 9 stops, towards Campo Ourique". The server key in
`apps/api/.env.local` already covers this.

Each leg is charged against `TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS` through `TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS`, and
legs are cached, so a busy day of viewing costs one lookup per leg. Raise the cap in Google Cloud and in `.env.local`
together if many travellers use it.

## The exact route on Google's map

With a browser key, each Google-timed leg gets a "Show route map" button. It opens Google's own embedded map with the
walking, transit or driving route between the two stops. The Maps Embed API has no usage charge.

1. In the same Google Cloud project, enable the **Maps Embed API**.
2. Create a **new** API key. Do not reuse the server key, which must stay secret.
3. Restrict the new key:
   - Application restrictions: **Websites**, with your site's address (for local use, `http://localhost:3000/*`).
   - API restrictions: **Maps Embed API** only.
4. Put it in `apps/web/.env.local` (git-ignored), then build the web app again:

   ```sh
   NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY=your-browser-key
   ```

This key is visible to anyone who opens the page, which is why it is restricted to one free API and your own site.
Without it, the button is not shown and the Directions link opens the same route in Google Maps.
