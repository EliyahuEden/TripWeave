"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as StreetCanvas, Marker, LngLatLike, GeoJSONSource } from "maplibre-gl";
import type { Activity } from "./types";

export function StreetMap({ activities, selected, previewIds, route, onSelect, onUnavailable }: {
  activities: Activity[]; selected: string | null; previewIds: string[]; onSelect: (id: string) => void; onUnavailable: () => void;
  route?: [number, number][];
}) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<StreetCanvas | null>(null);
  const library = useRef<typeof import("maplibre-gl") | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const handlers = useRef({ onSelect, onUnavailable });
  handlers.current = { onSelect, onUnavailable };
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    const timeout = window.setTimeout(() => handlers.current.onUnavailable(), 12000);
    void import("maplibre-gl").then(module => {
      if (!active || !element.current) return;
      library.current = module;
      const instance = new module.Map({ container: element.current, style: "https://tiles.openfreemap.org/styles/positron",
        center: [0, 20], zoom: 1, attributionControl: false, dragRotate: false, touchPitch: false, pitchWithRotate: false,
        scrollZoom: false, renderWorldCopies: false, canvasContextAttributes: { antialias: true } });
      map.current = instance;
      instance.addControl(new module.NavigationControl({ showCompass: false }), "top-right");
      instance.addControl(new module.AttributionControl({ compact: true }), "bottom-right");
      instance.once("load", () => {
        window.clearTimeout(timeout);
        if (active) setReady(true);
      });
    }).catch(() => { if (active) handlers.current.onUnavailable(); });
    return () => { active = false; window.clearTimeout(timeout); map.current?.remove(); map.current = null; };
  }, []);

  const markerKey = JSON.stringify(activities.flatMap(activity => activity.place.longitude === null || activity.place.latitude === null ? [] : [{
    id: activity.id, name: activity.place.name, position: activity.position, coordinates: [activity.place.longitude, activity.place.latitude],
    preview: previewIds.includes(activity.id),
  }]));

  useEffect(() => {
    const instance = map.current;
    const module = library.current;
    if (!ready || !instance || !module) return;
    const points = JSON.parse(markerKey) as { id: string; name: string; position: number; coordinates: LngLatLike; preview: boolean }[];
    const bounds = new module.LngLatBounds();
    const entries = markers.current;
    for (const point of points) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "street-marker";
      button.textContent = point.preview ? "•" : String(point.position + 1);
      button.setAttribute("aria-label", point.preview ? `Preview ${point.name} suggestion` : `Show ${point.name} on itinerary, stop ${point.position + 1}`);
      button.addEventListener("click", () => handlers.current.onSelect(point.id));
      entries.set(point.id, new module.Marker({ element: button }).setLngLat(point.coordinates).addTo(instance));
      bounds.extend(point.coordinates);
    }
    if (points.length) instance.fitBounds(bounds, { maxZoom: 15, padding: 44, duration: 0 });
    return () => { for (const marker of entries.values()) marker.remove(); entries.clear(); };
  }, [markerKey, ready]);

  useEffect(() => {
    for (const [id, marker] of markers.current) marker.getElement().setAttribute("aria-pressed", String(id === selected));
    const focus = selected ? markers.current.get(selected) : undefined;
    if (focus) map.current?.easeTo({ center: focus.getLngLat(), duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350 });
  }, [markerKey, ready, selected]);

  useEffect(() => {
    const instance = map.current;
    if (!ready || !instance) return;
    const source = instance.getSource<GeoJSONSource>("tripweave-walk");
    const data = route ? { type: "LineString" as const, coordinates: route } : { type: "FeatureCollection" as const, features: [] };
    if (source) source.setData(data);
    else if (route) {
      instance.addSource("tripweave-walk", { type: "geojson", data });
      instance.addLayer({ id: "tripweave-walk", type: "line", source: "tripweave-walk", paint: { "line-color": "#16685e", "line-width": 4 } });
    }
  }, [ready, route]);

  return <div className="street-map map-canvas" ref={element} aria-label="Interactive street map">
    {!ready && <p role="status" className="street-loading">Loading street map…</p>}
  </div>;
}
