"use client";

import { useEffect, useRef } from "react";

type Point = [number, number];
export type Basemap = Record<"green" | "water" | "street" | "major" | "path", Point[][]>;
export const belemBounds = { west: -9.222, south: 38.688, east: -9.193, north: 38.709 };

let cached: Promise<Basemap> | undefined;
export function loadBelem() {
  cached ??= fetch("/maps/belem.json").then(response => {
    if (!response.ok) throw new Error("The Belém basemap is unavailable.");
    return response.json() as Promise<Basemap>;
  }).catch(error => {
    cached = undefined;
    throw error;
  });
  return cached;
}

export function BelemBasemap({ data, xMid, yMid, xScale, yScale, zoom, offsetX, offsetY }: {
  data: Basemap; xMid: number; yMid: number; xScale: number; yScale: number;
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
      context.rect(x(belemBounds.west), y(belemBounds.north), x(belemBounds.east) - x(belemBounds.west),
        y(belemBounds.south) - y(belemBounds.north));
      context.clip();
      context.fillStyle = "#eee8d8";
      context.fillRect(0, 0, width, height);
      context.lineCap = "round";
      context.lineJoin = "round";
      for (const style of [
        { kind: "green", color: "#cddabc" }, { kind: "water", color: "#add3d6" },
        { kind: "path", color: "#d3c4ab", width: .85 },
        { kind: "street", color: "#d8cdb9", width: 2.9 }, { kind: "street", color: "#fffcf4", width: 1.8 },
        { kind: "major", color: "#c4ad87", width: 4.4 }, { kind: "major", color: "#fff3cb", width: 3.2 },
      ] as const) {
        context.beginPath();
        for (const points of data[style.kind]) {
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
  }, [data, xMid, yMid, xScale, yScale, zoom, offsetX, offsetY]);
  return <canvas ref={element} className="belem-basemap" aria-hidden="true" />;
}
