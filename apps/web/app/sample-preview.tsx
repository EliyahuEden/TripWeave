"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, MapPin } from "lucide-react";
import Link from "next/link";
import { CoordinateMap } from "./coordinate-map";
import { studioHref } from "./journey-routes";
import { dateLabel, request, tripDays, type Trip } from "./types";

export function SamplePreview() {
  const [trip, setTrip] = useState<Trip>();
  const [day, setDay] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    request<Trip>("/sample/lisbon").then(value => {
      if (active) {
        setTrip(value);
        setDay(value.start_date);
      }
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);

  return <div className="sample-preview">
    <div className="sample-preview-header">
      <div><span><MapPin size={14} aria-hidden="true" /> Lisbon, Portugal</span><h3>{trip?.name ?? "Lisbon itinerary"}</h3></div>
      <Link className="button secondary" href={studioHref("sample-lisbon", day || undefined, selected)}>Open sample <ArrowUpRight size={15} aria-hidden="true" /></Link>
    </div>
    {trip ? <>
      <div className="sample-preview-days" role="group" aria-label="Sample days">
        {tripDays(trip).map((date, index) => <button key={date} type="button" className="button secondary"
          aria-pressed={day === date} onClick={() => { setDay(date); setSelected(null); }}>
          Day {index + 1} <span>{dateLabel(date, { month: "short", day: "numeric" })}</span>
        </button>)}
      </div>
      <div className="sample-preview-columns">
        <ol aria-label="Sample activities">
          {trip.activities.filter(row => row.day === day).map(row => <li key={row.id}>
            <button type="button" aria-pressed={selected === row.id} onClick={() => setSelected(row.id)}>
              <span className="sample-stop-number">{row.position + 1}</span>
              <span><strong>{row.place.name}</strong><small>{row.place.category} · {row.duration_minutes} min sample visit</small></span>
            </button>
          </li>)}
        </ol>
        <CoordinateMap key={day} activities={trip.activities.filter(row => row.day === day)} selected={selected} onSelect={setSelected} />
      </div>
    </> : <p className="sample-preview-message" role="status">
      {failed ? "The preview is unavailable. You can still open the sample." : "Loading the Lisbon sample…"}
    </p>}
  </div>;
}
