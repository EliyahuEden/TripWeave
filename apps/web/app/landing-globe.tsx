"use client";

import Link from "next/link";
import { ArrowUpRight, Crosshair, Landmark } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { continents, destinationPresets } from "./destination-presets";
import type { mountGlobe } from "./globe-scene";

type Destination = (typeof destinationPresets)[number];

export function LandingGlobe() {
  const host = useRef<HTMLDivElement>(null);
  const controls = useRef(new Map<string, HTMLButtonElement>());
  const scene = useRef<ReturnType<typeof mountGlobe>>(null);
  const selected = useRef<Destination | undefined>(undefined);
  const [destination, setDestination] = useState<Destination>();
  const [ready, setReady] = useState(false);
  const [continent, setContinent] = useState<(typeof continents)[number]>("Europe");
  const featured = destinationPresets.filter(city => city.continent === continent);

  useEffect(() => {
    let active = true;
    const element = host.current;
    if (!element || !("WebGL2RenderingContext" in window)) return;
    let inView = false;
    let cancelPending: (() => void) | undefined;
    function load() {
      cancelPending = undefined;
      if (!active || !inView) return;
      void import("./globe-scene").then(({ mountGlobe }) => {
        if (!active || !inView || !element) return;
        scene.current = mountGlobe(element, {
          drawMarkers(points) {
            for (const point of points) {
              const button = controls.current.get(point.slug);
              if (!button) continue;
              button.style.left = point.x + "%";
              button.style.top = point.y + "%";
              button.style.width = point.width + "%";
              button.style.height = point.height + "%";
              button.style.setProperty("--marker-depth", String(point.depth));
              button.hidden = !point.visible;
            }
          },
          onReady: () => { if (active) setReady(true); },
          onError: () => { if (active) setReady(false); },
        });
        observer.disconnect();
        if (selected.current) scene.current.focus(selected.current);
      }).catch(() => { if (active) setReady(false); });
    }
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      if (inView && !cancelPending && !scene.current) {
        if (typeof window.requestIdleCallback === "function") {
          const idle = window.requestIdleCallback(load, { timeout: 1200 });
          cancelPending = () => window.cancelIdleCallback(idle);
        } else {
          const timer = window.setTimeout(load, 200);
          cancelPending = () => window.clearTimeout(timer);
        }
      }
    }, { threshold: .12 });
    observer.observe(element);
    return () => {
      active = false;
      observer.disconnect();
      cancelPending?.();
      scene.current?.dispose();
      scene.current = null;
    };
  }, []);

  function choose(city: Destination) {
    selected.current = city;
    setDestination(city);
    setContinent(city.continent);
    scene.current?.focus(city);
  }

  return <section className="landing-globe" aria-label="Explore destinations">
    <div ref={host} className="globe-stage" data-ready={ready}>
      <div className="globe-poster" aria-hidden="true" />
      <div className="globe-markers" aria-label="Globe destinations" hidden={!ready}>
        {destinationPresets.map(city => <button className="globe-marker" type="button" key={city.slug}
          ref={button => { if (button) controls.current.set(city.slug, button); else controls.current.delete(city.slug); }}
          data-city={city.slug}
          aria-label={`${city.landmark}, ${city.name}`} aria-pressed={city === destination} onClick={() => choose(city)} hidden>
          <span className="globe-marker-label">{city.landmark}</span>
        </button>)}
      </div>
    </div>
    <div className="globe-discover">
      {destination ? <div className="globe-selection" aria-live="polite">
        <Landmark size={20} aria-hidden="true" /><div><strong>{destination.name}</strong><span>{destination.landmark}</span></div>
        <Link href={`/plan?destination=${destination.slug}`}>Plan this trip <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </div> : <p className="globe-caption"><Crosshair size={15} aria-hidden="true" />
        {ready ? "Drag the globe or choose a city" : "Choose a city to explore"}</p>}
      <div className="globe-continents" role="group" aria-label="Continents">
        {continents.map(region => <button key={region} type="button" aria-pressed={region === continent} onClick={() => {
          setContinent(region);
          setDestination(undefined);
          const first = destinationPresets.find(city => city.continent === region);
          if (first) { selected.current = first; scene.current?.focus(first); }
        }}>{region}</button>)}
      </div>
      <div className="globe-destinations" role="group" aria-label={`Destinations in ${continent}`}>
        {featured.map(city => <button type="button" key={city.slug} aria-pressed={city === destination}
          title={city.landmark} onClick={() => choose(city)}>{city.name}</button>)}
      </div>
      <a className="globe-credit" href="https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/">Earth imagery · NASA</a>
    </div>
  </section>;
}
