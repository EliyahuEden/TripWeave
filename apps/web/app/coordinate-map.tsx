"use client";

import { Crosshair, MapPin, Minus, Navigation, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { BelemBasemap, belemBounds, loadBelem, type Basemap } from "./belem-basemap";
import type { Activity } from "./types";

type Props = { activities: Activity[]; selected: string | null; onSelect: (id: string) => void };

export function CoordinateMap({ activities, selected, onSelect }: Props) {
  const heading = useId();
  const canvasRef = useRef<HTMLDivElement>(null);
  const selectedPin = useRef<HTMLButtonElement>(null);
  const [basemap, setBasemap] = useState<Basemap>();
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const points = activities.flatMap(({ place, id, position }) =>
    place.latitude === null || place.longitude === null ? [] :
      [{ place, id, position, y: place.latitude, x: place.longitude }]);
  const xMin = Math.min(...points.map(point => point.x));
  const xMax = Math.max(...points.map(point => point.x));
  const yMin = Math.min(...points.map(point => point.y));
  const yMax = Math.max(...points.map(point => point.y));
  const xScale = Math.max(xMax - xMin, 0.01);
  const yScale = Math.max(yMax - yMin, 0.01);
  const inBelem = points.length > 0 && xMin >= belemBounds.west && xMax <= belemBounds.east
    && yMin >= belemBounds.south && yMax <= belemBounds.north;
  const xMid = (xMin + xMax) / 2;
  const centerLatitude = (yMin + yMax) / 2;
  const mapHeight = yScale / .49;
  const fitLatitude = belemBounds.south + .54 * mapHeight;
  const lowestVisiblePin = fitLatitude - .42 * mapHeight;
  const yMid = inBelem && yMin > lowestVisiblePin &&
    fitLatitude + .46 * mapHeight <= belemBounds.north ? Math.max(fitLatitude, centerLatitude) : centerLatitude;
  const map = inBelem ? basemap : undefined;
  const active = points.find(point => point.id === selected);

  useEffect(() => {
    if (!inBelem) return;
    let live = true;
    loadBelem().then(data => { if (live) setBasemap(data); }, () => { /* The coordinate view remains available. */ });
    return () => { live = false; };
  }, [inBelem]);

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
  }, [selected]);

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
    <div className="panel-heading map-heading">
      <div><h2 id={heading}>Places map</h2><p>{points.length} mapped · {activities.length - points.length} without coordinates</p></div>
      <Navigation size={19} aria-hidden="true" />
    </div>
    <div className="map-canvas" ref={canvasRef} onPointerDown={startDrag} onPointerMove={moveDrag}
      onLostPointerCapture={() => { drag.current = null; }}>
      <div className="map-grid" style={{ backgroundPosition: `${pan.x}px ${pan.y}px`, backgroundSize: `${28 * zoom}px ${28 * zoom}px` }} />
      {map && <BelemBasemap data={map} xMid={xMid} yMid={yMid} xScale={xScale} yScale={yScale}
        zoom={zoom} offsetX={pan.x} offsetY={pan.y} />}
      <div className="map-north"><Navigation size={13} /> N</div>
      <div className="map-controls">
        <button type="button" aria-label="Zoom in" disabled={zoom >= 3 || !points.length} onClick={() => setZoom(Math.min(3, zoom + 0.35))}><Plus size={17} /></button>
        <button type="button" aria-label="Zoom out" disabled={zoom <= 0.65 || !points.length} onClick={() => setZoom(Math.max(0.65, zoom - 0.35))}><Minus size={17} /></button>
        <button type="button" aria-label="Fit places" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}><Crosshair size={15} /></button>
      </div>
      {points.length === 0 && <div className="map-empty"><MapPin size={22} /><span>Add a place with coordinates to see it here.</span></div>}
      {points.map(point => <button key={point.id} type="button" className="map-pin" ref={selected === point.id ? selectedPin : null} aria-label={`Show ${point.place.name} on itinerary, stop ${point.position + 1}`}
        aria-pressed={selected === point.id} onClick={() => onSelect(point.id)}
        style={{ left: `calc(${50 + (point.x - xMid) / xScale * 56 * zoom}% + ${pan.x}px)`,
          top: `calc(${46 - (point.y - yMid) / yScale * 49 * zoom}% + ${pan.y}px)` }}>
        {point.position + 1}
      </button>)}
      <div className="map-scale">{map ? <a href="https://www.openstreetmap.org/copyright"
        onPointerDown={event => event.stopPropagation()}>{String.fromCharCode(169)} OpenStreetMap contributors</a> : "Coordinate view"}</div>
    </div>
    <div className="map-caption">
      {active ? <><MapPin size={16} /><span><strong>{active.place.name}</strong><small>{active.y.toFixed(4)}, {active.x.toFixed(4)} · {active.place.source === "sample" ? "Sample coordinates" : "User-entered coordinates"}</small></span></>
        : <><MapPin size={16} /><span><strong>Select a pin to see its stop</strong><small>{map ? "Belém basemap. Routes are unavailable." : "Street and routing data unavailable"}</small></span></>}
    </div>
  </section>;
}
