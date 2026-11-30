"use client";

import { Download, Navigation } from "lucide-react";
import { useEffect, useState } from "react";
import { dateLabel, tripDays, type Trip } from "./types";

const longDay = { weekday: "long", month: "long", day: "numeric" } as const;

function snapshot(trip: Trip) {
  const offline = document.implementation.createHTMLDocument(trip.name);
  const append = (parent: HTMLElement, tag: string, text: string) => {
    const element = offline.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
  };
  const style = offline.createElement("style");
  style.textContent = "body{max-width:44rem;margin:2rem auto;padding:0 1rem;font:16px/1.5 system-ui;color:#243a31}li{margin-block:.6rem}li p{white-space:pre-wrap}";
  offline.head.append(style);
  const charset = offline.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  const viewport = offline.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width, initial-scale=1";
  offline.head.prepend(charset, viewport);
  append(offline.body, "h1", trip.name);
  append(offline.body, "p", "Offline itinerary · Times shown in " + trip.timezone);
  for (const day of tripDays(trip)) {
    append(offline.body, "h2", dateLabel(day, longDay));
    const rows = trip.activities.filter(row => row.day === day);
    if (!rows.length) {
      append(offline.body, "p", "No activities planned.");
      continue;
    }
    const list = offline.createElement("ol");
    offline.body.append(list);
    for (const row of rows) {
      const item = append(list, "li", `${row.start_time?.slice(0, 5) ?? "Any time"} · ${row.place.name}`);
      if (row.notes) append(item, "p", row.notes);
    }
  }
  const url = URL.createObjectURL(new Blob(["<!doctype html>", offline.documentElement.outerHTML], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "tripweave-itinerary.html";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TripMode({ trip, selectedDay }: { trip: Trip; selectedDay: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: trip.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
    minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const value = (part: string) => parts.find(item => item.type === part)?.value ?? "";
  const date = `${value("year")}-${value("month")}-${value("day")}`;
  const clock = `${value("hour")}:${value("minute")}`;
  const today = date >= trip.start_date && date <= trip.end_date;
  const day = today ? date : selectedDay;
  const rows = trip.activities.filter(row => row.day === day);
  const next = rows.filter(row => row.start_time && (!today || row.start_time.slice(0, 5) >= clock))
    .sort((a, b) => (a.start_time ?? "").localeCompare(b.start_time ?? ""))[0];
  const place = next?.place;
  return <div className="access-panel">
    <section>
      <h3>{today ? "Today · " : ""}{dateLabel(day, longDay)}</h3>
      <p>Times shown in {trip.timezone}</p>
      {next ? <div className="created-link">
        <h3>{today ? "Next scheduled stop" : "First scheduled stop"}</h3>
        <p><strong>{next.start_time?.slice(0, 5)} · {next.place.name}</strong> · {next.duration_minutes} min</p>
        {place && place.latitude !== null && place.longitude !== null && <a className="button quiet"
          href={`https://www.openstreetmap.org/?mlat=${place.latitude}&mlon=${place.longitude}#map=17/${place.latitude}/${place.longitude}`}
          target="_blank" rel="noreferrer"><Navigation size={15} /> Open location</a>}
      </div> : <p>{rows.length ? "There are no upcoming scheduled stops." : "There are no activities planned for this day."}</p>}
      {!!rows.length && <ul className="access-list">{rows.map(row => <li key={row.id}>
        <span>{row.start_time?.slice(0, 5) ?? "Any time"} · {row.place.name}</span>
      </li>)}</ul>}
    </section>
    <section>
      <h3>Offline itinerary</h3>
      <p>Save a copy with all days and your activity notes. It opens in a browser without internet access.</p>
      <button type="button" className="button secondary" onClick={() => snapshot(trip)}>
        <Download size={16} /> Download itinerary
      </button>
    </section>
  </div>;
}
