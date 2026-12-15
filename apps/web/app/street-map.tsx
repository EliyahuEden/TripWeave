"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as StreetCanvas, Marker, LngLatLike, GeoJSONSource, LngLatBounds, FitBoundsOptions } from "maplibre-gl";
import type { Activity } from "./types";
import { ignoreMissingIcons, spreadMarkers, startWhenShown } from "./map-loading";
import { distanceLabel, walkEstimate } from "./walk-estimate";

export type MapPoint = [number, number];
export type MapDayRoute = {
  color?: string; points: (MapPoint | null)[]; geometry?: MapPoint[];
  walkingMinutes?: number[]; dayLabel?: string;
  /** How each leg (points[i] to points[i + 1]) is travelled, from Google Maps times. Used for labels only. */
  legs?: ({ mode: "walk" | "transit" | "drive"; text: string } | null)[];
};

// Provider times are text only. Only the independent walking service supplies geometry.
const LINE_KINDS = {
  route: { width: 4 },
  line: { width: 3, dash: [1.2, 1.6] },
} as const;

/** Keeps fitted stops clear of the floating chips at the top and the caption and attribution at the bottom. */
/** The base map's own shops, cafés and sights crowd and hide the trip's numbered stops, so only transit stays. */
function hideBasePlaces(instance: StreetCanvas) {
  for (const layer of instance.getStyle().layers ?? [])
    if (layer.id.startsWith("poi") && layer.id !== "poi_transit") instance.setLayoutProperty(layer.id, "visibility", "none");
}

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

export function StreetMap({ activities, selected, previewIds, routes, dayColors, legLabels = true, onSelect, onUnavailable }: {
  activities: Activity[]; selected: string | null; previewIds: string[]; onSelect: (id: string) => void; onUnavailable: () => void;
  routes: MapDayRoute[]; dayColors?: Record<string, string>;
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
  useEffect(() => { handlers.current = { onSelect, onUnavailable }; });
  // Markers are DOM elements and can be placed once the map exists; the route line waits for the style to finish loading.
  const [created, setCreated] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    let observer: ResizeObserver | undefined;
    let timeout: number | undefined;
    const stop = loader.current = element.current ? startWhenShown(element.current, () => {
    timeout = window.setTimeout(() => handlers.current.onUnavailable(), 12000);
    void import("maplibre-gl").then(maplibre => {
      if (!active || !element.current) return;
      library.current = maplibre;
      const instance = new maplibre.Map({ container: element.current, style: "https://tiles.openfreemap.org/styles/liberty",
        center: [0, 20], zoom: 1, attributionControl: false, dragRotate: false, touchPitch: false, pitchWithRotate: false,
        scrollZoom: false, renderWorldCopies: false, canvasContextAttributes: { antialias: true } });
      map.current = instance;
      ignoreMissingIcons(instance);
      setCreated(true);
      instance.addControl(new maplibre.NavigationControl({ showCompass: false }), "bottom-right");
      instance.addControl(new maplibre.AttributionControl({ compact: true }), "bottom-right");
      // The style arriving proves the tile server is reachable; a slow first paint (a background tab) is not a failure.
      let styled = false;
      instance.once("styledata", () => { styled = true; window.clearTimeout(timeout); });
      // Without a style (offline, blocked tile host) the street map can never draw: use the local map at once.
      instance.on("error", () => { if (!styled && active) { window.clearTimeout(timeout); handlers.current.onUnavailable(); } });
      instance.once("load", () => {
        window.clearTimeout(timeout);
        hideBasePlaces(instance);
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
    const maplibre = library.current;
    if (!created || !instance || !maplibre) return;
    const points = JSON.parse(markerKey) as { id: string; name: string; position: number; coordinates: LngLatLike; preview: boolean; color?: string }[];
    const bounds = new maplibre.LngLatBounds();
    const entries = markers.current;
    for (const point of points) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "street-marker";
      if (point.color) button.style.setProperty("--marker", point.color);
      if (point.preview) button.dataset.preview = "true";
      const proposed = point.id.startsWith("proposal-");
      button.textContent = point.preview && !proposed ? "•" : String(point.position + 1);
      button.setAttribute("aria-label", proposed ? `Proposed day ${point.id.split("-")[1]}, stop ${point.position + 1}: ${point.name}` : point.preview ? `Preview ${point.name} suggestion` : `Show ${point.name} on itinerary, stop ${point.position + 1}`);
      button.addEventListener("click", () => handlers.current.onSelect(point.id));
      entries.set(point.id, new maplibre.Marker({ element: button }).setLngLat(point.coordinates).addTo(instance));
      bounds.extend(point.coordinates);
    }
    const box = instance.getContainer();
    const sized = box.clientWidth > 0 && box.clientHeight > 0;
    pendingFit.current = points.length && !sized ? bounds : null;
    if (points.length && sized) instance.fitBounds(bounds, fitOptions(box));
    const spread = () => spreadMarkers(instance, entries.values());
    spread();
    instance.on("zoomend", spread);
    return () => { instance.off("zoomend", spread); for (const marker of entries.values()) marker.remove(); entries.clear(); };
  }, [markerKey, created]);

  useEffect(() => {
    for (const [id, marker] of markers.current) marker.getElement().setAttribute("aria-pressed", String(id === selected));
    const focus = selected ? markers.current.get(selected) : undefined;
    if (focus) map.current?.easeTo({ center: focus.getLngLat(), duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350 });
  }, [markerKey, created, selected]);

  const routeKey = JSON.stringify(routes);
  useEffect(() => {
    const instance = map.current;
    const maplibre = library.current;
    if (!ready || !instance || !maplibre) return;
    const days = JSON.parse(routeKey) as MapDayRoute[];
    const data = { type: "FeatureCollection" as const, features: days.flatMap(day => {
      const color = day.color ?? "#245fd8";
      if (day.geometry) return [{ type: "Feature" as const, geometry: { type: "LineString" as const, coordinates: day.geometry },
        properties: { color, kind: "route" } }];
      return day.points.slice(1).flatMap((to, index) => {
        const from = day.points[index];
        return from && to ? [{ type: "Feature" as const, geometry: { type: "LineString" as const, coordinates: [from, to] },
          properties: { color, kind: "line" } }] : [];
      });
    }) };
    const source = instance.getSource<GeoJSONSource>("tripweave-routes");
    if (source) source.setData(data);
    else if (data.features.length) {
      instance.addSource("tripweave-routes", { type: "geojson", data });
      for (const [kind, style] of Object.entries(LINE_KINDS)) {
        instance.addLayer({ id: "tripweave-" + kind, type: "line", source: "tripweave-routes",
          filter: ["==", ["get", "kind"], kind], layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": ["get", "color"], "line-opacity": 0.9, "line-width": style.width,
            ...("dash" in style ? { "line-dasharray": [...style.dash] } : {}) } });
      }
    }
    const addLabel = (text: string, title: string, point: MapPoint, color?: string) => {
      const label = document.createElement("span");
      label.className = "street-leg";
      label.textContent = text;
      label.setAttribute("role", "img");
      label.setAttribute("aria-label", text);
      label.title = title;
      if (color) label.style.borderColor = color;
      return new maplibre.Marker({ element: label }).setLngLat(point).addTo(instance);
    };
    const labels = days.flatMap(day => {
      if (day.dayLabel) {
        const point = day.points.find((from, index) => from && day.points[index + 1]);
        return point ? [addLabel(day.dayLabel, "Route for " + day.dayLabel, point, day.color).setOffset([0, 26])] : [];
      }
      return day.points.slice(1).flatMap((to, index) => {
        const from = day.points[index];
        if (!from || !to) return [];
        const center: MapPoint = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
        const minutes = day.walkingMinutes?.[index];
        const leg = day.legs?.[index];
        if (leg && !day.geometry) return [addLabel(leg.text, "Travel time from Google Maps", center, leg.mode === "drive" ? "#5b6576" : day.color)];
        if (day.geometry) return minutes == null ? [] : [addLabel(`~${minutes} min walk`, "Walking estimate by OSRM / FOSSGIS", center, day.color)];
        if (!legLabels) return [];
        const estimate = walkEstimate({ latitude: from[1], longitude: from[0] }, { latitude: to[1], longitude: to[0] });
        if (!estimate) return [];
        const text = estimate.meters > 3000 ? distanceLabel(estimate.meters) : `~${estimate.minutes} min walk`;
        return [addLabel(text, "Estimate from straight-line distance", center, day.color)];
      });
    });
    // In a dense cluster the labels sit on top of each other and of the pins: keep the first of any that would overlap,
    // and show the rest again as the map zooms in. Boxes use each label's own size, since transit labels run long.
    const PIN = 16; // half a pin plus a little air
    const declutter = () => {
      const kept: { x: number; y: number; w: number; h: number }[] = [];
      const pins = days.flatMap(day => day.points.flatMap(point => point ? [instance.project(point)] : []));
      for (const label of labels) {
        const element = label.getElement();
        const spot = instance.project(label.getLngLat());
        const offset = label.getOffset();
        const box = { x: spot.x + offset.x, y: spot.y + offset.y, w: (element.offsetWidth || 84) / 2, h: (element.offsetHeight || 22) / 2 };
        const clash = kept.some(other => Math.abs(other.x - box.x) < other.w + box.w + 4 && Math.abs(other.y - box.y) < other.h + box.h + 2) ||
          pins.some(pin => Math.abs(pin.x - box.x) < box.w + PIN && Math.abs(pin.y - box.y) < box.h + PIN);
        element.style.visibility = clash ? "hidden" : "";
        if (!clash) kept.push(box);
      }
    };
    declutter();
    instance.on("zoomend", declutter);
    instance.on("resize", declutter);
    return () => { instance.off("zoomend", declutter); instance.off("resize", declutter); for (const label of labels) label.remove(); };
  }, [ready, routeKey, legLabels]);

  return <div className="street-map map-canvas" ref={element} aria-label="Interactive street map">
    {!ready && <p role="status" className="street-loading">Loading street map…</p>}
  </div>;
}
