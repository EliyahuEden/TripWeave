// Keeps trip mode usable without a connection once it has been opened online.
// Only trip mode pages, the data they load and the app's static files are kept; every other request goes to the network.
const STATIC = "tw-static-v1";
const TRIPS = "tw-trips-v1";
const TILES = "tw-tiles-v1";
const MAP_HOST = "tiles.openfreemap.org";
const MAX_TILES = 800; // about 30 MB of vector tiles: a few days of maps, not the whole region
const TRIP_MODE = /^\/trips\/[a-z0-9-]+\/today$/;
const TRIP_DATA = /^\/api\/v1\/trips\/[a-z0-9-]+(\/(commitments|forecast|weather|daylight))?$/;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (![STATIC, TRIPS, TILES].includes(name)) await caches.delete(name);
  await self.clients.claim();
})()));

function fromTripMode(request) {
  try { return TRIP_MODE.test(new URL(request.referrer).pathname); } catch { return false; }
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const saved = await cache.match(request, { ignoreSearch: request.mode === "navigate" });
    if (saved) return saved;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC);
  const saved = await cache.match(request);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

// MapLibre loads tiles from worker threads, whose requests do not say which page they serve, so the map's files are
// saved while any trip mode window is open, and served from the cache whenever the network fails.
async function tripModeOpen() {
  const windows = await self.clients.matchAll({ type: "window" });
  return windows.some(client => { try { return TRIP_MODE.test(new URL(client.url).pathname); } catch { return false; } });
}

async function mapFile(request) {
  const cache = await caches.open(TILES);
  try {
    const response = await fetch(request);
    if (response.ok && await tripModeOpen()) {
      await cache.put(request, response.clone());
      const keys = await cache.keys();
      for (const old of keys.slice(0, Math.max(0, keys.length - MAX_TILES))) await cache.delete(old);
    }
    return response;
  } catch (error) {
    const saved = await cache.match(request);
    if (saved) return saved;
    throw error;
  }
}

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === "GET" && url.hostname === MAP_HOST) {
    event.respondWith(mapFile(request));
    return;
  }
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && TRIP_MODE.test(url.pathname)) {
    event.respondWith(networkFirst(request, TRIPS));
  } else if (TRIP_DATA.test(url.pathname) && fromTripMode(request)) {
    event.respondWith(networkFirst(request, TRIPS));
  } else if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
  }
});
