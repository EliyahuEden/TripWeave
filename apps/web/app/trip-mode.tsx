"use client";

import Image from "next/image";
import { placePhoto } from "./place-photography";
import Link from "next/link";
import { CalendarDays, Check, Clock3, Download, LockKeyhole, Navigation, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { TripForecast } from "./trip-forecast";
import { LeaveBy } from "./leave-by";
import { SampleDates } from "./sample-dates";
import { RunningLate } from "./running-late";
import { useDoneStops } from "./done-stops";
import { DaylightLine } from "./daylight";
import { StreetMap } from "./street-map";
import { commitmentLabel } from "./journey-details";
import { dateLabel, request, timezoneForDay, tripDays, type Commitment, type Daylight, type Trip } from "./types";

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
  append(offline.body, "p", "Offline itinerary");
  for (const day of tripDays(trip)) {
    append(offline.body, "h2", dateLabel(day, longDay) + " · " + timezoneForDay(trip, day));
    const rows = trip.activities.filter(row => row.day === day);
    if (!rows.length) {
      append(offline.body, "p", "No activities planned.");
      continue;
    }
    const list = offline.createElement("ol");
    offline.body.append(list);
    for (const row of rows) {
      const item = append(list, "li", `${row.start_time?.slice(0, 5) ?? "Any time"} · ${row.place.name}`);
      if (row.start_time && !trip.activity_starts[row.id]) append(item, "p", "Check local start time");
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
      if (item.departure_city && item.arrival_city) append(entry, "p", item.departure_city + " to " + item.arrival_city);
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

/** A link out to turn-by-turn directions; no route is drawn here, as Google's rules ask. */
function DirectionsLink({ place }: { place: Trip["activities"][number]["place"] }) {
  if (place.latitude === null || place.longitude === null) return null;
  const target = place.provider_place_id ?
    `destination=${place.latitude},${place.longitude}&destination_place_id=${encodeURIComponent(place.provider_place_id)}` :
    `destination=${place.latitude},${place.longitude}`;
  return <a className="button quiet" href={`https://www.google.com/maps/dir/?api=1&${target}`} target="_blank" rel="noreferrer">
    <Navigation size={15} aria-hidden="true" /> Directions<span className="sr-only"> to {place.name}, opens Google Maps</span></a>;
}

function localDate(now: Date, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(now);
    return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
  } catch (cause) {
    if (cause instanceof RangeError) return null;
    throw cause;
  }
}

export function TripMode({ trip, selectedDay, standalone = false, initialDay, onTrip }: {
  trip: Trip; selectedDay: string; standalone?: boolean; initialDay?: string;
  /** Given only where the trip may be edited and is online: lets "Running late" save. */
  onTrip?: (trip: Trip) => void;
}) {
  const [viewDay, setViewDay] = useState(initialDay);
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
  const { done, toggle } = useDoneStops(trip.id);
  const [daylight, setDaylight] = useState<{ tripId: string; days: Daylight[] }>();
  useEffect(() => {
    let active = true;
    request<Daylight[]>(`/trips/${trip.id}/daylight`).then(days => { if (active) setDaylight({ tripId: trip.id, days }); }, () => {});
    return () => { active = false; };
  }, [trip.id]);
  // Offline, the map shows only the tiles saved on an earlier visit; with none it says so and the list below remains.
  const [mapOff, setMapOff] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const dates = tripDays(trip);
  const dateInZone = new Map<string, string | null>();
  const activeDates = dates.filter(day => {
    const zone = timezoneForDay(trip, day);
    if (!dateInZone.has(zone)) dateInZone.set(zone, localDate(now, zone));
    return dateInZone.get(zone) === day;
  });
  const day = viewDay && dates.includes(viewDay) ? viewDay :
    activeDates.includes(selectedDay) ? selectedDay : activeDates[0] ?? selectedDay;
  const today = activeDates.includes(day);
  const rows = trip.activities.filter(row => row.day === day);
  const nowMinute = Math.floor(now.getTime() / 60000) * 60000;
  const timed = rows.filter(row => trip.activity_starts[row.id])
    .sort((a, b) => trip.activity_starts[a.id].localeCompare(trip.activity_starts[b.id]));
  // Once a stop is ticked off, the day runs from there: the next stop is the first open one after it, even if you are
  // early or its time has passed, and "Leave by" counts from the stop you ticked.
  const lastDone = today ? timed.filter(row => done.has(row.id)).at(-1) : undefined;
  const next = lastDone ? timed.slice(timed.indexOf(lastDone) + 1).find(row => !done.has(row.id)) :
    timed.find(row => !done.has(row.id) && (!today || Date.parse(trip.activity_starts[row.id]) >= nowMinute));
  const ordered = [...rows].sort((a, b) => a.position - b.position);
  const before = lastDone ?? (next ? ordered[ordered.findIndex(row => row.id === next.id) - 1] : undefined);
  const flexible = ordered.filter(row => !row.start_time && !done.has(row.id));
  const first = flexible[0];
  const fixed = commitments.filter(item => item.active_days.includes(day));
  const mapped = ordered.filter(row => row.place.latitude !== null && row.place.longitude !== null);
  const place = next?.place;
  const stage = trip.stages.find(entry => entry.start_date <= day && day <= entry.end_date);
  const photo = place?.source === "sample" && placePhoto(place.name);
  return <div className="access-panel trip-day-panel">
    <div className="trip-day-controls">
      <p className="local-clock"><Clock3 size={16} aria-hidden="true" /><span>Local time<strong>{dateInZone.get(timezoneForDay(trip, day)) ? new Intl.DateTimeFormat(undefined, { timeZone: timezoneForDay(trip, day), hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now) /* 24-hour, like every stop time */ : "Unavailable"}</strong></span></p>
      <label>Day in trip<select value={day} onChange={event => setViewDay(event.target.value)}>
        {dates.map(value => <option key={value} value={value}>{dateLabel(value, longDay)}{activeDates.includes(value) ? " (today)" : ""}</option>)}
      </select></label>
      {!standalone && <Link className="button secondary" href={`/trips/${trip.id}/today?day=${day}`}>Open full trip mode</Link>}
    </div>
    <section id={standalone ? "travel-day" : undefined}>
      <h2>{today ? "Today · " : ""}{dateLabel(day, longDay)}</h2>
      {trip.placeholder_dates && <p><SampleDates /> Choose your dates in the planning studio.</p>}
      <p>{stage && stage.destination + " / "}{stage?.kind === "travel" ? "Travel day / " :
        stage?.kind === "rest" ? "Rest day / " : ""}Times shown in {timezoneForDay(trip, day)}</p>
      {next ? <div className="created-link next-stop-card">
        <h3>{today ? "Next scheduled stop" : "First scheduled stop"}</h3>
        {standalone && photo && <Image className="next-stop-image" src={photo.src} alt="" width={640} height={150} />}
        <div className="next-stop-heading"><time>{next.start_time?.slice(0, 5)}</time><div><strong>{next.place.name}</strong><small>{next.duration_minutes} min{next.locked ? " · Locked" : ""}</small></div></div>
        {today && <LeaveBy tripId={trip.id} day={day} revision={trip.revision} from={before} to={next} />}
        {today && onTrip && <RunningLate trip={trip} day={day} next={next} onTrip={onTrip} />}
        {today && <button type="button" className="button secondary" onClick={() => toggle(next.id)}>
          <Check size={15} aria-hidden="true" /> Done at {next.place.name}</button>}
        {next.notes && <p className="trip-note">{next.notes}</p>}
        {place && <DirectionsLink place={place} />}
      </div> : first ? <div className="created-link next-stop-card">
        <h3>{flexible.length} flexible {flexible.length === 1 ? "visit" : "visits"}</h3>
        <strong>{first.place.name}</strong>
        <div className="journey-actions">
          <DirectionsLink place={first.place} />
          <a href="#day-visits">See all visits</a>
        </div>
      </div> : <p>{rows.length && rows.every(row => done.has(row.id)) ? "All visits complete." : rows.length ? "There are no upcoming scheduled stops." : "There are no activities planned for this day."}</p>}
      <DaylightLine day={daylight?.tripId === trip.id ? daylight.days.find(item => item.date === day) : undefined} />
      <TripForecast key={trip.id} tripId={trip.id} day={day} />
      {mapped.length > 0 && !mapOff && <section className="trip-day-map" aria-label="Map of this day">
        <StreetMap key={day} activities={mapped} selected={next?.id ?? null} previewIds={[]} routes={[]}
          onSelect={() => {}} onUnavailable={() => setMapOff(true)} />
      </section>}
      {!!rows.length && <ul id="day-visits" className="access-list">{rows.map(row => <li key={row.id} data-done={done.has(row.id) || undefined}>
        {today && <button type="button" className="done-toggle" aria-pressed={done.has(row.id)} onClick={() => toggle(row.id)}
          aria-label={`Done at ${row.place.name}`}><Check size={16} aria-hidden="true" /></button>}
        <span>{row.start_time?.slice(0, 5) ?? "Any time"} · {row.place.name}
          {row.start_time && !trip.activity_starts[row.id] && <small>Check local start time</small>}
          {row.locked && <small><LockKeyhole size={13} aria-hidden="true" /> Locked commitment</small>}
          {row.notes && <small className="trip-note">{row.notes}</small>}
        </span>
      </li>)}</ul>}
    </section>
    <section id={standalone ? "travel-commitments" : undefined}>
      <h2>Fixed commitments</h2>
      {commitmentStatus === "loading" && <p role="status">Loading commitments…</p>}
      {commitmentStatus === "unavailable" && <p>Commitments could not be loaded.</p>}
      {commitmentStatus === "ready" && fixed.length === 0 &&
        <p>No fixed commitments for this day.</p>}
      <ul className="access-list">{fixed.map(item =>
        <li key={item.id}><span><strong>{item.title}</strong><small>{commitmentLabel(item.start)} to {commitmentLabel(item.end)}</small>
          {item.departure_city && item.arrival_city && <small>{item.departure_city} to {item.arrival_city}</small>}
          {item.location && <small>{item.location}</small>}{item.notes && <small className="trip-note">{item.notes}</small>}</span></li>)}</ul>
    </section>
    <section id={standalone ? "travel-offline" : undefined}>
      <h2>Offline itinerary</h2>
      <p>Save a private copy with all days, your activity notes, and any loaded commitments. It opens in a browser without internet access.</p>
      <button type="button" className="button secondary" disabled={commitmentStatus === "loading"} onClick={() => snapshot(trip, commitments)}>
        <Download size={16} /> Download itinerary
      </button>
      <Link className="button quiet" href={`/trips/${trip.id}/print`}><Printer size={16} aria-hidden="true" /> Print itinerary</Link>
    </section>
    {standalone && <nav className="travel-dock" aria-label="Day of travel"><a href="#travel-day"><CalendarDays size={17} /> Day plan</a><a href="#travel-commitments"><LockKeyhole size={16} /> Commitments</a><a href="#travel-offline"><Download size={16} /> Offline</a></nav>}
  </div>;
}
