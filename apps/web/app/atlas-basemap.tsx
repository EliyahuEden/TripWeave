"use client";

import { useEffect, useRef } from "react";

type Point = [number, number];
export type Basemap = Record<"green" | "water" | "street" | "major" | "path", Point[][]> & { river?: Point[][] };
export const belemBounds = { west: -9.222, south: 38.688, east: -9.193, north: 38.709 };
export const mapRegions = [
  { id: "belem", label: "Belém", ...belemBounds },
  { id: "chengdu-center", label: "Central Chengdu", west: 104.037, south: 30.651, east: 104.075, north: 30.682 },
  { id: "chengdu-panda", label: "Chengdu Panda Base", west: 104.135, south: 30.728, east: 104.157, north: 30.752 },
] as const;
type MapRegion = typeof mapRegions[number];

const cache = new Map<string, Promise<Basemap>>();
export function loadBasemap(region: MapRegion) {
  const cached = cache.get(region.id);
  if (cached) return cached;
  const loaded = fetch("/maps/" + region.id + ".json").then(response => {
    if (!response.ok) throw new Error("Local map data is unavailable.");
    return response.json() as Promise<Basemap>;
  }).catch(error => {
    cache.delete(region.id);
    throw error;
  });
  cache.set(region.id, loaded);
  return loaded;
}

export function AtlasBasemap({ data, region, xMid, yMid, xScale, yScale, zoom, offsetX, offsetY }: {
  data: Basemap; region: MapRegion; xMid: number; yMid: number; xScale: number; yScale: number;
  zoom: number; offsetX: number; offsetY: number;
}) {
  const element = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = element.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    function paint() {
      if (!canvas || !context) return;
      const { clientWidth: width, clientHeight: height } = canvas;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const x = (longitude: number) => width * (.50 + (longitude - xMid) / xScale * .56 * zoom) + offsetX;
      const y = (latitude: number) => height * (.46 - (latitude - yMid) / yScale * .49 * zoom) + offsetY;
      context.beginPath();
      context.rect(x(region.west), y(region.north), x(region.east) - x(region.west),
        y(region.south) - y(region.north));
      context.clip();
      context.fillStyle = "#eee8d8";
      context.fillRect(0, 0, width, height);
      context.lineCap = "round";
      context.lineJoin = "round";
      for (const style of [
        { kind: "green", color: "#cddabc" }, { kind: "water", color: "#add3d6" },
        { kind: "river", color: "#93c3cb", width: 3.0 },
        { kind: "path", color: "#d3c4ab", width: .85 },
        { kind: "street", color: "#d8cdb9", width: 2.9 }, { kind: "street", color: "#fffcf4", width: 1.8 },
        { kind: "major", color: "#c4ad87", width: 4.4 }, { kind: "major", color: "#fff3cb", width: 3.2 },
      ] as const) {
        context.beginPath();
        for (const points of data[style.kind] ?? []) {
          const [first, ...rest] = points;
          context.moveTo(x(first[0]), y(first[1]));
          for (const [longitude, latitude] of rest) context.lineTo(x(longitude), y(latitude));
          if (!("width" in style)) context.closePath();
        }
        if (style.width !== undefined) {
          context.strokeStyle = style.color;
          context.lineWidth = style.width;
          context.stroke();
        } else {
          context.fillStyle = style.color;
          context.fill();
        }
      }
    }
    paint();
    const resize = new ResizeObserver(paint);
    resize.observe(canvas);
    return () => resize.disconnect();
  }, [data, region, xMid, yMid, xScale, yScale, zoom, offsetX, offsetY]);
  return <canvas ref={element} className="belem-basemap" aria-hidden="true" />;
}
