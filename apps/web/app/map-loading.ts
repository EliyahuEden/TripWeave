/**
 * Runs `start` once `element` is on screen (or close to it) and the page has finished loading.
 * The map library is large: waiting keeps it off the network while the page's own content and data load,
 * and a map in a hidden tab (List view on phones) never downloads it at all.
 * `now()` skips the wait (someone picked a stop, so the map is about to be looked at); `stop()` cleans up.
 */
export function startWhenShown(element: HTMLElement, start: () => void, settleMs = 0): { now: () => void; stop: () => void } {
  let cancelled = false;
  let idle: number | undefined;
  let timer: number | undefined;
  let started = false;
  const run = () => { if (cancelled || started) return; started = true; observer.disconnect(); start(); };
  const begin = () => {
    if (cancelled) return;
    // `settleMs`: a calm moment first, for a map that is not the page's main content. The library is about a megabyte,
    // and parsing it while the page's own text is still painting makes a slow phone wait for it.
    const go = () => {
      if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(run, { timeout: 1200 });
      else timer = window.setTimeout(run, 150);
    };
    if (settleMs) timer = window.setTimeout(go, settleMs); else go();
  };
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    if (document.readyState === "complete") begin();
    else window.addEventListener("load", begin, { once: true });
  }, { rootMargin: "200px" });
  observer.observe(element);
  return { now: run, stop: () => {
    cancelled = true;
    observer.disconnect();
    window.removeEventListener("load", begin);
    if (idle !== undefined) window.cancelIdleCallback(idle);
    window.clearTimeout(timer);
  } };
}

/** The OpenFreeMap style names a few icons its sprite sheet lacks (ferry terminals, offices). MapLibre warns once per icon;
 * giving it an empty one draws nothing, which is what it draws anyway, and keeps the console free for real problems. */
export function ignoreMissingIcons(map: { on: (type: "styleimagemissing", listener: (event: { id: string }) => void) => unknown;
  hasImage: (id: string) => boolean; addImage: (id: string, image: { width: number; height: number; data: Uint8Array }) => void }) {
  map.on("styleimagemissing", ({ id }) => {
    if (!map.hasImage(id)) map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
  });
}

const PIN_GAP = 28; // a touch target is 24 px; pins closer than this are pushed apart on screen

/** Pins for places a few metres apart sit on top of each other at city zoom, so only the top one can be tapped. Each pin that
 * overlaps an earlier one is moved to the nearest free spot around it. Only the drawing moves, never the place. */
export function spreadMarkers(map: { project: (lngLat: [number, number]) => { x: number; y: number } },
  markers: Iterable<{ getLngLat: () => { lng: number; lat: number }; getElement: () => HTMLElement }>) {
  const placed: { x: number; y: number }[] = [];
  const free = (x: number, y: number) => placed.every(other => Math.hypot(other.x - x, other.y - y) >= PIN_GAP);
  for (const marker of markers) {
    const { lng, lat } = marker.getLngLat();
    const at = map.project([lng, lat]);
    let spot = { x: at.x, y: at.y };
    if (!free(spot.x, spot.y)) {
      search: for (let ring = 1; ring <= 3; ring++) {
        for (let step = 0; step < 8 * ring; step++) {
          const angle = (step / (8 * ring)) * Math.PI * 2;
          const x = at.x + Math.cos(angle) * PIN_GAP * ring, y = at.y + Math.sin(angle) * PIN_GAP * ring;
          if (free(x, y)) { spot = { x, y }; break search; }
        }
      }
    }
    placed.push(spot);
    marker.getElement().style.translate = spot.x === at.x && spot.y === at.y ? "" : `${spot.x - at.x}px ${spot.y - at.y}px`;
  }
}

/** The same spreading for pins that are plain elements (the local map used when street tiles cannot load). */
export function spreadPinElements(pins: HTMLElement[]) {
  for (const pin of pins) pin.style.translate = "";
  const placed: { x: number; y: number }[] = [];
  const free = (x: number, y: number) => placed.every(other => Math.hypot(other.x - x, other.y - y) >= PIN_GAP);
  for (const pin of pins) {
    const box = pin.getBoundingClientRect();
    const at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    let spot = at;
    if (!free(at.x, at.y)) {
      search: for (let ring = 1; ring <= 3; ring++) {
        for (let step = 0; step < 8 * ring; step++) {
          const angle = (step / (8 * ring)) * Math.PI * 2;
          const x = at.x + Math.cos(angle) * PIN_GAP * ring, y = at.y + Math.sin(angle) * PIN_GAP * ring;
          if (free(x, y)) { spot = { x, y }; break search; }
        }
      }
    }
    placed.push(spot);
    if (spot !== at) pin.style.translate = `${spot.x - at.x}px ${spot.y - at.y}px`;
  }
}

