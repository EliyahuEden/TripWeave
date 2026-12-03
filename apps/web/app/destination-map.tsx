"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as MapCanvas, Marker } from "maplibre-gl";
import type { WorldPoint } from "./destination-presets";

export function DestinationMap({ points, label }: { points: WorldPoint[]; label: string }) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<MapCanvas>(null);
  const library = useRef<typeof import("maplibre-gl")>(null);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const markerKey = JSON.stringify(points);

  useEffect(() => {
    let active = true;
    const timeout = window.setTimeout(() => { if (active) setUnavailable(true); }, 9000);
    void import("maplibre-gl").then(module => {
      if (!active || !element.current) return;
      const instance = new module.Map({ container: element.current, style: "https://tiles.openfreemap.org/styles/positron",
        center: [13, 32], zoom: 1, scrollZoom: false, dragRotate: false, touchPitch: false, renderWorldCopies: false,
        attributionControl: false });
      library.current = module;
      map.current = instance;
      instance.addControl(new module.NavigationControl({ showCompass: false }), "top-right");
      instance.addControl(new module.AttributionControl({ compact: true }), "bottom-right");
      instance.once("load", () => {
        window.clearTimeout(timeout);
        if (active) { setUnavailable(false); setReady(true); }
      });
    }).catch(() => { if (active) setUnavailable(true); });
    return () => { active = false; window.clearTimeout(timeout); map.current?.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const instance = map.current;
    const module = library.current;
    if (!ready || !instance || !module) return;
    const places = JSON.parse(markerKey) as WorldPoint[];
    const markers: Marker[] = [];
    const bounds = new module.LngLatBounds();
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600;
    for (const [index, place] of places.entries()) {
      const pin = document.createElement("span");
      pin.className = "destination-map-pin";
      pin.textContent = String(index + 1);
      pin.title = place.name;
      markers.push(new module.Marker({ element: pin }).setLngLat([place.lon, place.lat]).addTo(instance));
      bounds.extend([place.lon, place.lat]);
    }
    if (places.length === 1) instance.easeTo({ center: [places[0].lon, places[0].lat], zoom: 6, duration });
    else if (places.length > 1) instance.fitBounds(bounds, { maxZoom: 6, padding: 40, duration });
    else instance.easeTo({ center: [13, 32], zoom: 1, duration });
    return () => { for (const marker of markers) marker.remove(); };
  }, [markerKey, ready]);

  return <section className="destination-map" aria-label={label} data-ready={ready}>
    <div ref={element} className="destination-map-live" />
    {!ready && <div className="destination-map-fallback" aria-hidden="true">
      {points.map(({ name, lat, lon }) => <span key={name} title={name} style={{ left: (lon + 180) / 3.6 + "%", top: (90 - lat) / 1.8 + "%" }} />)}
    </div>}
    {!ready && <a className="destination-map-credit" href="https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/">Natural Earth</a>}
    {unavailable && !ready && <p className="destination-map-status" role="status">Interactive map unavailable</p>}
  </section>;
}
