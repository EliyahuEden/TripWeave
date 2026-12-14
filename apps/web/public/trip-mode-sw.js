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
  for (const name of await caches.keys()) if (/^tw-(static|trips|tiles)-v\d+$/.test(name) && ![STATIC, TRIPS, TILES].includes(name)) await caches.delete(name);
  await self.clients.claim();
})()));

function fromTripMode(request) {
  try { return TRIP_MODE.test(new URL(request.referrer).pathname); } catch { return false; }
}

let generation = 0;
let blocked = false;

async function forgetTrips() {
  ++generation;
  blocked = true;
  await caches.delete(TRIPS).catch(() => {});
}

// The first navigation and its scripts may have loaded before installation.
async function prepareOffline(client, revision, assets) {
  const url = new URL(client.url);
  if (url.origin !== self.location.origin || !TRIP_MODE.test(url.pathname)) return false;
  const current = generation;
  const data = "/api/v1" + url.pathname.slice(0, -"/today".length);
  const store = await caches.open(TRIPS);
  const get = async path => {
    const response = await fetch(path, { cache: "no-store", credentials: "same-origin" });
    if (response.status === 401) await forgetTrips();
    if ([403, 404].includes(response.status) && path.startsWith(data)) await store.delete(path);
    if (!response.ok || response.redirected || generation !== current) throw new Error("Unavailable");
    return response;
  };
  const [page, trip, commitments] = await Promise.all([get(url.pathname), get(data), get(data + "/commitments")]);
  const saved = await trip.clone().json();
  if (saved.revision !== revision || !data.endsWith("/" + saved.id)) return false;
  const html = await page.clone().text();
  const scripts = [...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)].map(match => match[1]);
  if (!scripts.length) return false;
  const cache = await caches.open(STATIC);
  for (const asset of new Set([...scripts, ...assets])) {
    const path = new URL(asset, url);
    if (path.origin !== url.origin || !path.pathname.startsWith("/_next/static/")) continue;
    if (!await cache.match(path.href)) await cache.put(path.href, await get(path.href));
  }
  if (generation !== current) return false;
  await Promise.all([store.put(url.pathname, page), store.put(data, trip), store.put(data + "/commitments", commitments)]);
  const check = await store.match(data);
  if (!check || (await check.json()).revision !== revision || generation !== current) return false;
  blocked = false;
  return true;
}

self.addEventListener("message", event => {
  if (event.data?.type === "warm-trip" && event.source && event.ports[0]) {
    event.waitUntil(prepareOffline(event.source, event.data.revision, event.data.assets)
      .catch(() => false).then(ready => event.ports[0].postMessage(ready)));
  }
  if (event.data === "forget-trips") event.waitUntil(forgetTrips());
});

async function notifyStorageFailure() {
  for (const client of await self.clients.matchAll()) client.postMessage("offline-unavailable");
}

async function networkFirst(request, cacheName) {
  const current = generation;
  const store = await caches.open(cacheName).catch(() => null);
  const privateData = cacheName === TRIPS;
  let response;
  try {
    response = await fetch(request);
  } catch (error) {
    const saved = await store?.match(request, { ignoreSearch: request.mode === "navigate" });
    if (saved && (!privateData || (!blocked && current === generation))) return saved;
    throw error;
  }
  if (privateData && current !== generation) return new Response(null, { status: 401 });
  if (privateData && response.status === 401) await forgetTrips();
  if (privateData && [403, 404].includes(response.status)) await store?.delete(request).catch(() => {});
  if (!response.ok) return response;
  if (privateData && TRIP_DATA.test(new URL(request.url).pathname)) blocked = false;
  try {
    if (!store) throw new Error();
    if (privateData || await tripModeOpen()) await store.put(request, response.clone());
    if (!privateData) {
      const keys = await store.keys();
      for (const old of keys.slice(0, Math.max(0, keys.length - MAX_TILES))) await store.delete(old);
    }
  } catch {
    await notifyStorageFailure().catch(() => {});
  }
  return response;
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC).catch(() => null);
  const saved = await cache?.match(request).catch(() => null);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) await cache?.put(request, response.clone()).catch(() => {});
  return response;
}

// MapLibre loads tiles from worker threads, whose requests do not say which page they serve, so the map's files are
// saved while any trip mode window is open, and served from the cache whenever the network fails.
async function tripModeOpen() {
  const windows = await self.clients.matchAll({ type: "window" });
  return windows.some(client => { try { return TRIP_MODE.test(new URL(client.url).pathname); } catch { return false; } });
}

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin === self.location.origin && request.method === "POST" &&
      /^\/api\/v1\/auth\/(logout|login|signup|guest|complete\/.+)$/.test(url.pathname)) {
    event.respondWith((async () => {
      const result = await fetch(request);
      if (result.ok) await forgetTrips();
      return result;
    })());
    return;
  }
  if (request.method === "GET" && url.hostname === MAP_HOST) {
    event.respondWith(networkFirst(request, TILES));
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
