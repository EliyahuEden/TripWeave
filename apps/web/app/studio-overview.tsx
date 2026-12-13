"use client";

import Link from "next/link";
import { ArrowRight, Ticket } from "lucide-react";
import { Fragment, type CSSProperties } from "react";
import { CopyTrip } from "./copy-tools";
import { PackingHints } from "./packing-hints";
import { StudioNotes } from "./studio-notes";
import { dateLabel, type Commitment, type DayWeather, type Trip } from "./types";

/** Every day at a glance: its stops in order, stops still without a time, packing hints and the trip's private notes. */
export function StudioOverview({ trip, dates, dayColors, weatherDays, preview, editable, busy, onDay, onStop, onNotes }: {
  trip: Trip; dates: string[]; dayColors: Record<string, string>; weatherDays?: DayWeather[]; preview: boolean; editable: boolean;
  busy: boolean; onDay: (date: string) => void; onStop: (id: string, date: string) => void; onNotes: (notes: string) => Promise<boolean>;
}) {
  return <section className="timeline-panel signature-overview tp-overview" aria-label="Itinerary overview">
    <h2>Overview</h2>
    <ol className="tp-overview-days">{dates.map(date => {
      const names = trip.activities.filter(item => item.day === date).sort((a, b) => a.position - b.position).map(item => item.place.name);
      const stage = trip.stages.find(item => date >= item.start_date && date <= item.end_date);
      return <li key={date}><button type="button" onClick={() => onDay(date)} style={{ "--day": dayColors[date] } as CSSProperties}>
        <strong><span className="tp-day-mark" aria-hidden="true" />{dateLabel(date, { weekday: "short", month: "short", day: "numeric" })} · {stage?.destination ?? trip.destinations[0]}
          {stage && stage.kind !== "stay" && <small> · {stage.kind === "travel" ? "Travel day" : "Rest day"}</small>}</strong>
        <span className="tp-chain">{names.length ? names.map((name, index) => <Fragment key={index}>
          {index > 0 && <ArrowRight size={13} aria-label="then" />}<span>{name}</span></Fragment>) : "No activities planned"}</span>
      </button></li>;
    })}</ol>
    {weatherDays && <PackingHints days={weatherDays} />}
    {!preview && <CopyTrip trip={trip} />}
    <section className="tp-overview-section" aria-labelledby="unplanned-title">
      <h3 id="unplanned-title">To be planned</h3>
      {trip.activities.some(item => !item.start_time) ? <ul className="tp-unplanned">
        {trip.activities.filter(item => !item.start_time).map(item => <li key={item.id}>
          <button type="button" className="button quiet" onClick={() => onStop(item.id, item.day)}>
            <span>{item.place.name}</span><small>{dateLabel(item.day, { month: "short", day: "numeric" })}</small></button>
        </li>)}
      </ul> : <p className="tp-overview-empty">Stops without a start time will appear here.</p>}
    </section>
    <StudioNotes key={trip.id} notes={trip.notes ?? ""} editable={editable} busy={busy} onSave={onNotes} />
  </section>;
}

/** Transfers and reservations already arranged, which schedule checks keep fixed. */
export function StudioBookings({ tripId, preview, commitments }: { tripId: string; preview: boolean; commitments: Commitment[] }) {
  return <section className="tp-bookings" aria-label="Bookings">
    <h2>Bookings</h2>
    <p>Transfers and reservations you have already arranged. Schedule checks keep their times fixed.</p>
    {preview ? <p>Sample trips have no bookings.</p> : commitments.length ? <ul>{commitments.map(item => <li key={item.id}>
      <span className="tp-booking-icon"><Ticket size={17} aria-hidden="true" /></span>
      <span><strong>{item.title}</strong><small>{dateLabel(item.trip_day, { weekday: "short", month: "short", day: "numeric" })} · {item.start.time.slice(0, 5)} {item.start.timezone} · {item.category ?? item.kind}</small></span>
    </li>)}</ul> : <p className="tp-empty-line">No transfers or reservations yet.</p>}
    {!preview && <Link className="button secondary" href={"/trips/" + tripId + "/commitments"}><Ticket size={15} aria-hidden="true" /> Manage commitments</Link>}
  </section>;
}
