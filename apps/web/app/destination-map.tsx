"use client";

import { useEffect, useRef, useState } from "react";
import { ignoreMissingIcons, startWhenShown } from "./map-loading";
import type { Map as MapCanvas, Marker } from "maplibre-gl";
import type { WorldPoint } from "./destination-presets";

export function DestinationMap({ points, label }: { points: WorldPoint[]; label: string }) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<MapCanvas>(null);
  const library = useRef<typeof import("maplibre-gl")>(null);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const markerKey = JSON.stringify(points);
  // The still map shows the same dots, so the live one (a megabyte of MapLibre) waits until it adds something: places to
  // zoom to, or a visitor who starts using the page. Someone who only reads it never downloads the library.
  const [wanted, setWanted] = useState(false);
  if (points.length > 0 && !wanted) setWanted(true);
  useEffect(() => {
    if (wanted) return;
    const wake = () => setWanted(true);
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const name of events) window.addEventListener(name, wake, { once: true, passive: true });
    // The whole map box, since the still picture sits on top of the live map's container.
    const target = element.current?.parentElement;
    target?.addEventListener("pointerenter", wake, { once: true });
    return () => {
      for (const name of events) window.removeEventListener(name, wake);
      target?.removeEventListener("pointerenter", wake);
    };
  }, [wanted]);

  useEffect(() => {
    if (!wanted) return;
    let active = true;
    let timeout: number | undefined;
    const stop = element.current ? startWhenShown(element.current, () => {
    timeout = window.setTimeout(() => { if (active) setUnavailable(true); }, 9000);
    void import("maplibre-gl").then(maplibre => {
      if (!active || !element.current) return;
      const instance = new maplibre.Map({ container: element.current, style: "https://tiles.openfreemap.org/styles/liberty",
        center: [13, 32], zoom: 1, scrollZoom: false, dragRotate: false, touchPitch: false, renderWorldCopies: false,
        attributionControl: false });
      library.current = maplibre;
      map.current = instance;
      ignoreMissingIcons(instance);
      instance.addControl(new maplibre.NavigationControl({ showCompass: false }), "bottom-right");
      instance.addControl(new maplibre.AttributionControl({ compact: true }), "bottom-right");
      // The style arriving proves the tile server is reachable; a slow first paint (a background tab) is not a failure.
      instance.once("styledata", () => window.clearTimeout(timeout));
      instance.once("load", () => {
        window.clearTimeout(timeout);
        if (active) { setUnavailable(false); setReady(true); }
      });
    }).catch(() => { if (active) setUnavailable(true); });
    }, 1000) : undefined;
    return () => { active = false; stop?.stop(); window.clearTimeout(timeout); map.current?.remove(); map.current = null; };
  }, [wanted]);

  useEffect(() => {
    const instance = map.current;
    const maplibre = library.current;
    if (!ready || !instance || !maplibre) return;
    const places = JSON.parse(markerKey) as WorldPoint[];
    const markers: Marker[] = [];
    const bounds = new maplibre.LngLatBounds();
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600;
    for (const [index, place] of places.entries()) {
      const pin = document.createElement("span");
      pin.className = "destination-map-pin";
      const number = document.createElement("b");
      number.textContent = String(index + 1);
      const name = document.createElement("span");
      name.textContent = place.name;
      pin.append(number, name);
      markers.push(new maplibre.Marker({ element: pin }).setLngLat([place.lon, place.lat]).addTo(instance));
      bounds.extend([place.lon, place.lat]);
    }
    if (places.length === 1) instance.easeTo({ center: [places[0].lon, places[0].lat], zoom: 6, duration });
    else if (places.length > 1) instance.fitBounds(bounds, { maxZoom: 6, padding: { top: 70, bottom: 70, left: 90, right: 90 }, duration });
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
