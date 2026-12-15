"use client";

import { Crosshair, Layers, MapPin, Minus, Navigation, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { AtlasBasemap, belemBounds, loadBasemap, mapRegions, type Basemap } from "./atlas-basemap";
import { spreadPinElements } from "./map-loading";
import { StreetMap, type MapDayRoute } from "./street-map";
import type { Activity } from "./types";

type Props = { activities: Activity[]; selected: string | null; onSelect: (id: string) => void; previewIds?: string[]; referenceIds?: string[];
  dayColors?: Record<string, string>; routes?: MapDayRoute[]; routeCaption?: string;
  /** Real travel times are listed beside the day, so the map drops its rough per-leg walking labels. */
  routedLegs?: boolean };

export function CoordinateMap({ activities, selected, onSelect, previewIds = [], referenceIds = [], routes = [], routeCaption, dayColors, routedLegs = false }: Props) {
  const heading = useId();
  const canvasRef = useRef<HTMLDivElement>(null);
  const selectedPin = useRef<HTMLButtonElement>(null);
  const [basemaps, setBasemaps] = useState<Record<string, Basemap>>({});
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [street, setStreet] = useState(true);
  const [streetUnavailable, setStreetUnavailable] = useState(false);
  const hasGeometry = routes.some(route => route.geometry);
  const showStreet = !streetUnavailable && (street || hasGeometry);
  const [aspectRatio, setAspectRatio] = useState(1);
  const drag = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const points = activities.flatMap(({ place, id, position, day }) =>
    place.latitude === null || place.longitude === null ? [] :
      [{ place, id, position, day, y: place.latitude, x: place.longitude }]);
  const xMin = points.length ? Math.min(...points.map(point => point.x)) : 0;
  const xMax = points.length ? Math.max(...points.map(point => point.x)) : 0;
  const yMin = points.length ? Math.min(...points.map(point => point.y)) : 0;
  const yMax = points.length ? Math.max(...points.map(point => point.y)) : 0;
  const inBelem = points.length > 0 && xMin >= belemBounds.west && xMax <= belemBounds.east
    && yMin >= belemBounds.south && yMax <= belemBounds.north;
  const xMid = (xMin + xMax) / 2;
  const centerLatitude = (yMin + yMax) / 2;
  // Fit both axes using the same local distance scale so a narrow screen preserves street shapes.
  const longitudeFactor = Math.max(.01, Math.cos(centerLatitude * Math.PI / 180));
  const yScale = Math.max(yMax - yMin, (xMax - xMin) * longitudeFactor * .56 / (.49 * aspectRatio), .01);
  const xScale = yScale * aspectRatio * .49 / (.56 * longitudeFactor);
  const mapHeight = yScale / .49;
  const fitLatitude = belemBounds.south + .54 * mapHeight;
  const lowestVisiblePin = fitLatitude - .42 * mapHeight;
  const yMid = inBelem && yMin > lowestVisiblePin &&
    fitLatitude + .46 * mapHeight <= belemBounds.north ? Math.max(fitLatitude, centerLatitude) : centerLatitude;
  const regionKey = mapRegions.filter(region => points.some(point =>
    point.x >= region.west && point.x <= region.east && point.y >= region.south && point.y <= region.north))
    .map(region => region.id).join(",");
  const maps = mapRegions.filter(region => regionKey.split(",").includes(region.id) && basemaps[region.id]);
  const active = points.find(point => point.id === selected);
  const coordinateSource = active && (referenceIds.includes(active.id) ? "Wikipedia location reference" :
    active.id.startsWith("proposal-") ? "Proposed visit" : previewIds.includes(active.id) ? "Suggested location" : active.place.source === "sample" ? "Sample coordinates" : "User-entered coordinates");

  // Pins for places a few metres apart would sit on top of each other: move the drawing apart, never the place.
  const pinKey = points.map(point => point.id + point.x + point.y).join("|");
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) spreadPinElements(Array.from(canvas.querySelectorAll<HTMLElement>(".map-pin")));
  }, [pinKey, zoom, pan, aspectRatio, showStreet]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setAspectRatio(width / height);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [showStreet]);

  useEffect(() => {
    if (!regionKey) return;
    let live = true;
    for (const region of mapRegions.filter(region => regionKey.split(",").includes(region.id))) {
      loadBasemap(region).then(data => { if (live) setBasemaps(current => ({ ...current, [region.id]: data })); },
        () => { /* The coordinate view remains available. */ });
    }
    return () => { live = false; };
  }, [regionKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const pin = selectedPin.current;
    if (!canvas || !pin) return;
    // Keep a newly selected stop visible after the map has been panned or opened on mobile.
    function reveal() {
      if (!canvas || !pin || !canvas.clientWidth || !canvas.clientHeight) return;
      const { clientWidth: width, clientHeight: height } = canvas;
      const x = pin.offsetLeft;
      const y = pin.offsetTop;
      if (x < 20 || x > width - 56 || y < 20 || y > height - 35) {
        setPan(previous => ({ x: previous.x + width / 2 - x, y: previous.y + height / 2 - y }));
      }
    }
    const observer = new ResizeObserver(reveal);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [selected, showStreet]);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button") || !points.length) return;
    drag.current = { x: event.clientX, y: event.clientY, offsetX: pan.x, offsetY: pan.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    const { x, y, offsetX, offsetY } = drag.current;
    setPan({ x: event.clientX - x + offsetX, y: event.clientY - y + offsetY });
  }

  return <section className="map-panel" aria-labelledby={heading}>
    <div className="panel-heading map-heading tp-map-heading">
      <div className="sr-only"><h2 id={heading}>Places map</h2><p>{points.length} mapped · {activities.length - points.length} without coordinates</p></div>
      {points.length > 0 && !hasGeometry && <button className="tp-icon-button tp-map-layers" type="button" aria-pressed={street}
        title={street ? "Use local map" : "Open street map"} aria-label={street ? "Use local map" : "Open street map"} onClick={() => {
        setStreetUnavailable(false); setStreet(value => !value);
      }}><Layers size={17} aria-hidden="true" /></button>}
    </div>
    {streetUnavailable && <p className="studio-map-message" role="status">Street map unavailable. Showing the local map.</p>}
    {showStreet && points.length > 0 ? <StreetMap activities={activities} selected={selected} previewIds={previewIds} routes={routes} dayColors={dayColors} legLabels={!routedLegs} onSelect={onSelect} onUnavailable={() => {
      setStreet(false); setStreetUnavailable(true);
    }} /> : <div className="map-canvas" ref={canvasRef} onPointerDown={startDrag} onPointerMove={moveDrag}
      onLostPointerCapture={() => { drag.current = null; }}>
      <div className="map-grid" style={{ backgroundPosition: `${pan.x}px ${pan.y}px`, backgroundSize: `${28 * zoom}px ${28 * zoom}px` }} />
      {maps.map(region => <AtlasBasemap key={region.id} data={basemaps[region.id]} region={region} xMid={xMid}
        yMid={yMid} xScale={xScale} yScale={yScale} zoom={zoom} offsetX={pan.x} offsetY={pan.y} />)}
      <div className="map-north"><Navigation size={13} /> N</div>
      <div className="map-controls">
        <button type="button" aria-label="Zoom in" disabled={zoom >= 3 || !points.length} onClick={() => setZoom(Math.min(3, zoom + 0.35))}><Plus size={17} /></button>
        <button type="button" aria-label="Zoom out" disabled={zoom <= 0.65 || !points.length} onClick={() => setZoom(Math.max(0.65, zoom - 0.35))}><Minus size={17} /></button>
        <button type="button" aria-label="Fit places" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}><Crosshair size={15} /></button>
      </div>
      {points.length === 0 && <div className="map-empty"><MapPin size={22} /><span>{activities.length ? "These visits have no coordinates." : "No pins to show."}</span></div>}
      {points.map(point => <button key={point.id} type="button" className="map-pin" ref={selected === point.id ? selectedPin : null}
        data-preview={previewIds.includes(point.id) || undefined}
        aria-label={point.id.startsWith("proposal-") ? `Proposed day ${point.id.split("-")[1]}, stop ${point.position + 1}: ${point.place.name}` : previewIds.includes(point.id) ? `Preview ${point.place.name} suggestion` : `Show ${point.place.name} on itinerary, stop ${point.position + 1}`}
        aria-pressed={selected === point.id} onClick={() => onSelect(point.id)}
        style={{ ...(dayColors?.[point.day] ? { "--marker": dayColors[point.day] } as CSSProperties : {}), left: `calc(${50 + (point.x - xMid) / xScale * 56 * zoom}% + ${pan.x}px)`,
          top: `calc(${46 - (point.y - yMid) / yScale * 49 * zoom}% + ${pan.y}px)` }}>
        {previewIds.includes(point.id) && !point.id.startsWith("proposal-") ? <MapPin size={16} aria-hidden="true" /> : point.position + 1}
      </button>)}
      <div className="map-scale">{maps.length ? <a href="https://www.openstreetmap.org/copyright"
        onPointerDown={event => event.stopPropagation()}>{String.fromCharCode(169)} OpenStreetMap contributors</a> : "Coordinate view"}</div>
    </div>}
    <div className="map-caption" data-selected={Boolean(active) || undefined}>
      {active ? <><MapPin size={16} /><span><strong>{active.place.name}</strong><small>{active.y.toFixed(4)}, {active.x.toFixed(4)} · {coordinateSource}</small></span></>
        : !points.length ? <span>{activities.length ? "See visits without locations below." : "No mapped visits."}</span>
        : <><MapPin size={16} /><span><strong>Select a pin to see its stop</strong><small>{points.length} mapped · {showStreet ? (routeCaption ?? "Street map") : maps.length ?
          `Local basemap: ${maps.map(region => region.label).join(", ")}. Route geometry is unavailable.` :
          "Street and routing data unavailable"}</small></span></>}
    </div>
  </section>;
}
