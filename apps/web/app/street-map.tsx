"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as StreetCanvas, Marker, LngLatLike, GeoJSONSource, LngLatBounds, FitBoundsOptions } from "maplibre-gl";
import type { Activity } from "./types";
import { startWhenShown } from "./map-loading";
import { distanceLabel, walkEstimate } from "./walk-estimate";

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

export function StreetMap({ activities, selected, previewIds, route, dayColors, path = false, legLabels = true, onSelect, onUnavailable }: {
  activities: Activity[]; selected: string | null; previewIds: string[]; onSelect: (id: string) => void; onUnavailable: () => void;
  route?: [number, number][]; dayColors?: Record<string, string>;
  /** Join one day's stops in visiting order with a dashed line and rough walking minutes per leg. */
  path?: boolean;
  /** Label each straight leg with a rough walk; off when real travel times are shown elsewhere. */
  legLabels?: boolean;
}) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<StreetCanvas | null>(null);
  const library = useRef<typeof import("maplibre-gl") | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const pendingFit = useRef<LngLatBounds | null>(null);
  const loader = useRef<ReturnType<typeof startWhenShown>>(null);
  const handlers = useRef({ onSelect, onUnavailable });
  handlers.current = { onSelect, onUnavailable };
  // Markers are DOM elements and can be placed once the map exists; the route line waits for the style to finish loading.
  const [created, setCreated] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    let observer: ResizeObserver | undefined;
    let timeout: number | undefined;
    const stop = loader.current = element.current ? startWhenShown(element.current, () => {
    timeout = window.setTimeout(() => handlers.current.onUnavailable(), 12000);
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
    }) : null;
    return () => { active = false; stop?.stop(); observer?.disconnect(); window.clearTimeout(timeout); map.current?.remove(); map.current = null; };
  }, []);

  // Picking a stop means the map is about to be looked at: load it now rather than when it scrolls into view.
  useEffect(() => { if (selected) loader.current?.now(); }, [selected]);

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

  // The day's visiting order: straight dashed legs, each labelled with an estimated walk. A routed walk replaces it.
  const pathKey = JSON.stringify(path && !route ? activities
    .filter(activity => !previewIds.includes(activity.id) && activity.place.latitude !== null && activity.place.longitude !== null)
    .sort((a, b) => a.position - b.position).map(activity => [activity.place.longitude, activity.place.latitude]) : []);

  useEffect(() => {
    const instance = map.current;
    const module = library.current;
    if (!ready || !instance || !module) return;
    const stops = JSON.parse(pathKey) as [number, number][];
    const data = stops.length > 1 ? { type: "LineString" as const, coordinates: stops } : { type: "FeatureCollection" as const, features: [] };
    const source = instance.getSource<GeoJSONSource>("tripweave-path");
    if (source) source.setData(data);
    else if (stops.length > 1) {
      instance.addSource("tripweave-path", { type: "geojson", data });
      instance.addLayer({ id: "tripweave-path", type: "line", source: "tripweave-path", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#245fd8", "line-opacity": 0.85, "line-width": 3, "line-dasharray": [1.2, 1.6] } });
    }
    const labels = !legLabels ? [] : stops.slice(1).flatMap((to, index) => {
      const from = stops[index];
      const estimate = walkEstimate({ latitude: from[1], longitude: from[0] }, { latitude: to[1], longitude: to[0] });
      if (!estimate) return [];
      const label = document.createElement("span");
      label.className = "street-leg";
      // Past a comfortable walk the minutes mislead (people take transit), so show the distance instead.
      label.textContent = estimate.meters > 3000 ? distanceLabel(estimate.meters) : `~${estimate.minutes} min walk`;
      label.setAttribute("role", "img");
      label.setAttribute("aria-label", label.textContent);
      label.title = "Estimate from straight-line distance";
      return [new module.Marker({ element: label }).setLngLat([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]).addTo(instance)];
    });
    return () => { for (const label of labels) label.remove(); };
  }, [ready, pathKey, legLabels]);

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
