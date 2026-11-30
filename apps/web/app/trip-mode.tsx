"use client";

import Link from "next/link";
import { Download, LockKeyhole, Navigation } from "lucide-react";
import { useEffect, useState } from "react";
import { TripForecast } from "./trip-forecast";
import { commitmentLabel } from "./journey-details";
import { dateLabel, request, tripDays, type Commitment, type Trip } from "./types";

const longDay = { weekday: "long", month: "long", day: "numeric" } as const;

function snapshot(trip: Trip, commitments: Commitment[]) {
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
  append(offline.body, "p", "Saved " + new Date().toISOString() + " · Trip revision " + trip.revision + ". Check the live itinerary for changes.");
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
      if (row.locked) append(item, "p", "Locked commitment");
      if (row.notes) append(item, "p", row.notes);
    }
  }
  if (commitments.length) {
    append(offline.body, "h2", "Fixed commitments");
    const list = offline.createElement("ul");
    offline.body.append(list);
    for (const item of commitments) {
      const entry = append(list, "li", item.title + " · " + commitmentLabel(item.start) + " to " + commitmentLabel(item.end));
      if (item.location) append(entry, "p", item.location);
      if (item.notes) append(entry, "p", item.notes);
    }
  }
  const url = URL.createObjectURL(new Blob(["<!doctype html>", offline.documentElement.outerHTML], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "tripweave-itinerary.html";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TripMode({ trip, selectedDay, standalone = false }: { trip: Trip; selectedDay: string; standalone?: boolean }) {
  const [viewDay, setViewDay] = useState<string>();
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [commitmentStatus, setCommitmentStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  useEffect(() => {
    let active = true;
    request<{ items: Commitment[] }>("/trips/" + trip.id + "/commitments").then(result => {
      if (active) { setCommitments(result.items); setCommitmentStatus("ready"); }
    }, () => { if (active) setCommitmentStatus("unavailable"); });
    return () => { active = false; };
  }, [trip.id, trip.revision]);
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
  const dates = tripDays(trip);
  const tripIsNow = date >= trip.start_date && date <= trip.end_date;
  const day = viewDay && dates.includes(viewDay) ? viewDay : tripIsNow ? date : selectedDay;
  const today = day === date;
  const rows = trip.activities.filter(row => row.day === day);
  const next = rows.filter(row => row.start_time && (!today || row.start_time.slice(0, 5) >= clock))
    .sort((a, b) => (a.start_time ?? "").localeCompare(b.start_time ?? ""))[0];
  const place = next?.place;
  const stage = trip.stages.find(entry => entry.start_date <= day && day <= entry.end_date);
  return <div className="access-panel trip-day-panel">
    <div className="trip-day-controls">
      <label>Day in trip<select value={day} onChange={event => setViewDay(event.target.value)}>
        {dates.map(value => <option key={value} value={value}>{dateLabel(value, longDay)}{value === date ? " (today)" : ""}</option>)}
      </select></label>
      {!standalone && <Link className="button secondary" href={`/trips/${trip.id}/today?day=${day}`}>Open full trip mode</Link>}
    </div>
    <section>
      <h3>{today ? "Today · " : ""}{dateLabel(day, longDay)}</h3>
      <p>{stage && stage.destination + " / "}{stage?.kind === "travel" ? "Travel day / " :
        stage?.kind === "rest" ? "Rest day / " : ""}Times shown in {trip.timezone}</p>
      <TripForecast key={trip.id + day} tripId={trip.id} day={day} />
      {next ? <div className="created-link">
        <h3>{today ? "Next scheduled stop" : "First scheduled stop"}</h3>
        <p><strong>{next.start_time?.slice(0, 5)} · {next.place.name}</strong> · {next.duration_minutes} min</p>
        {next.notes && <p className="trip-note">{next.notes}</p>}
        {place && place.latitude !== null && place.longitude !== null && <a className="button quiet"
          href={`https://www.openstreetmap.org/?mlat=${place.latitude}&mlon=${place.longitude}#map=17/${place.latitude}/${place.longitude}`}
          target="_blank" rel="noreferrer"><Navigation size={15} /> Open location</a>}
      </div> : <p>{rows.length ? "There are no upcoming scheduled stops." : "There are no activities planned for this day."}</p>}
      {!!rows.length && <ul className="access-list">{rows.map(row => <li key={row.id}>
        <span>{row.start_time?.slice(0, 5) ?? "Any time"} · {row.place.name}
          {row.locked && <small><LockKeyhole size={13} aria-hidden="true" /> Locked commitment</small>}
          {row.notes && <small className="trip-note">{row.notes}</small>}
        </span>
      </li>)}</ul>}
    </section>
    <section>
      <h3>Fixed commitments</h3>
      {commitmentStatus === "loading" && <p role="status">Loading commitments…</p>}
      {commitmentStatus === "unavailable" && <p>Commitments could not be loaded.</p>}
      {commitmentStatus === "ready" && !commitments.some(item => item.trip_day <= day && item.through_day >= day) &&
        <p>No fixed commitments for this day.</p>}
      <ul className="access-list">{commitments.filter(item => item.trip_day <= day && item.through_day >= day).map(item =>
        <li key={item.id}><span><strong>{item.title}</strong><small>{commitmentLabel(item.start)} to {commitmentLabel(item.end)}</small>
          {item.location && <small>{item.location}</small>}{item.notes && <small className="trip-note">{item.notes}</small>}</span></li>)}</ul>
    </section>
    <section>
      <h3>Offline itinerary</h3>
      <p>Save a private copy with all days, your activity notes, and any loaded commitments. It opens in a browser without internet access.</p>
      <button type="button" className="button secondary" disabled={commitmentStatus === "loading"} onClick={() => snapshot(trip, commitments)}>
        <Download size={16} /> Download itinerary
      </button>
    </section>
  </div>;
}
