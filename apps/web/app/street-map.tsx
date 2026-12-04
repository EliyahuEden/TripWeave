"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as StreetCanvas, Marker, LngLatLike, GeoJSONSource, LngLatBounds, FitBoundsOptions } from "maplibre-gl";
import type { Activity } from "./types";

/** Keeps fitted stops clear of the floating chips at the top and the caption and attribution at the bottom. */
function fitOptions(box: HTMLElement): FitBoundsOptions {
  const frame = box.getBoundingClientRect();
  const pane = box.closest(".signature-map");
  // Chip rows wrap and the attribution expands on narrow maps, so measure what covers the map today.
  const toolbar = pane?.querySelector(".tp-map-toolbar")?.getBoundingClientRect();
  const lows = [...pane?.querySelectorAll(".map-caption, .maplibregl-ctrl-attrib") ?? []].map(item => item.getBoundingClientRect())
    .filter(rect => rect.height > 0 && rect.top > frame.top + frame.height / 2).map(rect => rect.top);
  const top = Math.max(112, toolbar ? toolbar.bottom - frame.top + 32 : 0);
  const bottom = Math.max(128, lows.length ? frame.bottom - Math.min(...lows) + 28 : 0);
  const fit = Math.min(1, Math.max(0, frame.height - 80) / (top + bottom));
  return { maxZoom: 15, duration: 0, padding: { top: top * fit, bottom: bottom * fit, left: 56, right: 64 } };
}

export function StreetMap({ activities, selected, previewIds, route, dayColors, onSelect, onUnavailable }: {
  activities: Activity[]; selected: string | null; previewIds: string[]; onSelect: (id: string) => void; onUnavailable: () => void;
  route?: [number, number][]; dayColors?: Record<string, string>;
}) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<StreetCanvas | null>(null);
  const library = useRef<typeof import("maplibre-gl") | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const pendingFit = useRef<LngLatBounds | null>(null);
  const handlers = useRef({ onSelect, onUnavailable });
  handlers.current = { onSelect, onUnavailable };
  // Markers are DOM elements and can be placed once the map exists; the route line waits for the style to finish loading.
  const [created, setCreated] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    let observer: ResizeObserver | undefined;
    const timeout = window.setTimeout(() => handlers.current.onUnavailable(), 12000);
    void import("maplibre-gl").then(module => {
      if (!active || !element.current) return;
      library.current = module;
      const instance = new module.Map({ container: element.current, style: "https://tiles.openfreemap.org/styles/liberty",
        center: [0, 20], zoom: 1, attributionControl: false, dragRotate: false, touchPitch: false, pitchWithRotate: false,
        scrollZoom: false, renderWorldCopies: false, canvasContextAttributes: { antialias: true } });
      map.current = instance;
      setCreated(true);
      instance.addControl(new module.NavigationControl({ showCompass: false }), "bottom-right");
      instance.addControl(new module.AttributionControl({ compact: true }), "bottom-right");
      // The style arriving proves the tile server is reachable; a slow first paint (a background tab) is not a failure.
      let styled = false;
      instance.once("styledata", () => { styled = true; window.clearTimeout(timeout); });
      // Without a style (offline, blocked tile host) the street map can never draw: use the local map at once.
      instance.on("error", () => { if (!styled && active) { window.clearTimeout(timeout); handlers.current.onUnavailable(); } });
      instance.once("load", () => {
        window.clearTimeout(timeout);
        if (active) setReady(true);
      });
      // On phones the map is built inside a hidden tab. Fit the stops again once it first gets a real size.
      observer = new ResizeObserver(() => {
        const target = pendingFit.current;
        if (!target || !element.current?.clientWidth || !element.current.clientHeight) return;
        pendingFit.current = null;
        instance.resize();
        instance.fitBounds(target, fitOptions(element.current));
      });
      observer.observe(element.current);
    }).catch(() => { if (active) handlers.current.onUnavailable(); });
    return () => { active = false; observer?.disconnect(); window.clearTimeout(timeout); map.current?.remove(); map.current = null; };
  }, []);

  const markerKey = JSON.stringify(activities.flatMap(activity => activity.place.longitude === null || activity.place.latitude === null ? [] : [{
    id: activity.id, name: activity.place.name, position: activity.position, coordinates: [activity.place.longitude, activity.place.latitude],
    preview: previewIds.includes(activity.id), color: dayColors?.[activity.day],
  }]));

  useEffect(() => {
    const instance = map.current;
    const module = library.current;
    if (!created || !instance || !module) return;
    const points = JSON.parse(markerKey) as { id: string; name: string; position: number; coordinates: LngLatLike; preview: boolean; color?: string }[];
    const bounds = new module.LngLatBounds();
    const entries = markers.current;
    for (const point of points) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "street-marker";
      if (point.color) button.style.setProperty("--marker", point.color);
      if (point.preview) button.dataset.preview = "true";
      button.textContent = point.preview ? "•" : String(point.position + 1);
      button.setAttribute("aria-label", point.preview ? `Preview ${point.name} suggestion` : `Show ${point.name} on itinerary, stop ${point.position + 1}`);
      button.addEventListener("click", () => handlers.current.onSelect(point.id));
      entries.set(point.id, new module.Marker({ element: button }).setLngLat(point.coordinates).addTo(instance));
      bounds.extend(point.coordinates);
    }
    const box = instance.getContainer();
    const sized = box.clientWidth > 0 && box.clientHeight > 0;
    pendingFit.current = points.length && !sized ? bounds : null;
    if (points.length && sized) instance.fitBounds(bounds, fitOptions(box));
    return () => { for (const marker of entries.values()) marker.remove(); entries.clear(); };
  }, [markerKey, created]);

  useEffect(() => {
    for (const [id, marker] of markers.current) marker.getElement().setAttribute("aria-pressed", String(id === selected));
    const focus = selected ? markers.current.get(selected) : undefined;
    if (focus) map.current?.easeTo({ center: focus.getLngLat(), duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350 });
  }, [markerKey, created, selected]);

  useEffect(() => {
    const instance = map.current;
    if (!ready || !instance) return;
    const source = instance.getSource<GeoJSONSource>("tripweave-walk");
    const data = route ? { type: "LineString" as const, coordinates: route } : { type: "FeatureCollection" as const, features: [] };
    if (source) source.setData(data);
    else if (route) {
      instance.addSource("tripweave-walk", { type: "geojson", data });
      instance.addLayer({ id: "tripweave-walk", type: "line", source: "tripweave-walk", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#245fd8", "line-width": 4, "line-dasharray": [1.6, 1.4] } });
    }
  }, [ready, route]);

  return <div className="street-map map-canvas" ref={element} aria-label="Interactive street map">
    {!ready && <p role="status" className="street-loading">Loading street map…</p>}
  </div>;
}
