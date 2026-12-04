/**
 * Runs `start` once `element` is on screen (or close to it) and the page has finished loading.
 * The map library is large: waiting keeps it off the network while the page's own content and data load,
 * and a map in a hidden tab (List view on phones) never downloads it at all.
 * `now()` skips the wait (someone picked a stop, so the map is about to be looked at); `stop()` cleans up.
 */
export function startWhenShown(element: HTMLElement, start: () => void): { now: () => void; stop: () => void } {
  let cancelled = false;
  let idle: number | undefined;
  let timer: number | undefined;
  let started = false;
  const run = () => { if (cancelled || started) return; started = true; observer.disconnect(); start(); };
  const begin = () => {
    if (cancelled) return;
    if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(run, { timeout: 1200 });
    else timer = window.setTimeout(run, 150);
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
