"use client";

import Link from "next/link";
import { SampleDates } from "../../../sample-dates";
import { Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { commitmentLabel } from "../../../journey-details";
import { studioHref } from "../../../journey-routes";
import { dateLabel, dateRange, request, timezoneForDay, tripDays, type Commitment, type Daylight, type Trip } from "../../../types";
import "./print.css";

const longDay = { weekday: "long", month: "long", day: "numeric" } as const;

/** The whole trip on paper: one day per page with times, stops, notes and bookings. A backup for when the phone is flat. */
export function PrintView({ id }: { id: string }) {
  const [trip, setTrip] = useState<Trip>();
  const [failed, setFailed] = useState(false);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [daylight, setDaylight] = useState<Daylight[]>([]);
  useEffect(() => {
    let active = true;
    request<Trip>("/trips/" + encodeURIComponent(id)).then(value => { if (active) setTrip(value); }, () => { if (active) setFailed(true); });
    request<{ items: Commitment[] }>(`/trips/${encodeURIComponent(id)}/commitments`).then(value => { if (active) setCommitments(value.items); }, () => {});
    request<Daylight[]>(`/trips/${encodeURIComponent(id)}/daylight`).then(value => { if (active) setDaylight(value); }, () => {});
    return () => { active = false; };
  }, [id]);

  if (!trip) return <main className="print-itinerary">
    <h1>Printable itinerary</h1>
    {failed ? <p role="alert">This trip could not be loaded. Check that you are signed in and have access to it.</p> :
      <p role="status">Loading your itinerary…</p>}
  </main>;

  return <main className="print-itinerary">
    <div className="print-actions">
      <Link className="button secondary" href={studioHref(trip.id, trip.start_date)}>Back to the studio</Link>
      <button type="button" className="button primary" onClick={() => window.print()}><Printer size={16} aria-hidden="true" /> Print or save as PDF</button>
    </div>
    <header>
      <h1>{trip.name}</h1>
      <p>{trip.destinations.join(" · ")} · {dateRange(trip)}{trip.placeholder_dates && <> <SampleDates /></>}</p>
    </header>
    {tripDays(trip).map((day, index) => {
      const stops = trip.activities.filter(stop => stop.day === day).sort((a, b) => a.position - b.position);
      const bookings = commitments.filter(item => item.active_days.includes(day));
      const stage = trip.stages.find(entry => entry.start_date <= day && day <= entry.end_date);
      const sun = daylight.find(item => item.date === day);
      return <section key={day} className="print-day" aria-labelledby={`print-${day}`}>
        <h2 id={`print-${day}`}>Day {index + 1} · {dateLabel(day, longDay)}</h2>
        <p className="print-meta">{stage ? stage.destination + " · " : ""}Times in {timezoneForDay(trip, day)}
          {sun?.sunrise && sun.sunset && ` · Sunrise ${sun.sunrise}, sunset ${sun.sunset}`}</p>
        {stops.length ? <ol className="print-stops">{stops.map(stop => <li key={stop.id}>
          <time>{stop.start_time?.slice(0, 5) ?? "Any time"}</time>
          <div><strong>{stop.place.name}</strong>
            <small>{stop.place.category} · {stop.duration_minutes} min{stop.locked ? " · Locked" : ""}</small>
            {stop.notes && <p>{stop.notes}</p>}</div>
        </li>)}</ol> : <p>Nothing planned yet.</p>}
        {bookings.length > 0 && <>
          <h3>Bookings and fixed times</h3>
          <ul className="print-bookings">{bookings.map(item => <li key={item.id}><strong>{item.title}</strong>
            <small>{commitmentLabel(item.start)} to {commitmentLabel(item.end)}</small>
            {item.location && <small>{item.location}</small>}{item.notes && <small>{item.notes}</small>}</li>)}</ul>
        </>}
      </section>;
    })}
    <footer>Printed from TripWeave. Sunrise and sunset are worked out for each city and can be a few minutes off.</footer>
  </main>;
}
