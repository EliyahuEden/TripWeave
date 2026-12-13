// Keeps trip mode usable without a connection once it has been opened online.
// Only trip mode pages, the data they load and the app's static files are kept; every other request goes to the network.
const STATIC = "tw-static-v1";
const TRIPS = "tw-trips-v1";
const TRIP_MODE = /^\/trips\/[a-z0-9-]+\/today$/;
const TRIP_DATA = /^\/api\/v1\/trips\/[a-z0-9-]+(\/(commitments|forecast|weather))?$/;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (![STATIC, TRIPS].includes(name)) await caches.delete(name);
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

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && TRIP_MODE.test(url.pathname)) {
    event.respondWith(networkFirst(request, TRIPS));
  } else if (TRIP_DATA.test(url.pathname) && fromTripMode(request)) {
    event.respondWith(networkFirst(request, TRIPS));
  } else if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
  }
});
