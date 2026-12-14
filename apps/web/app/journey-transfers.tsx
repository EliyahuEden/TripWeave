"use client";

import Link from "next/link";
import { ArrowRight, Ticket } from "lucide-react";
import { useEffect, useState } from "react";
import { commitmentLabel } from "./journey-details";
import { request, type Commitment, type Trip } from "./types";

export function JourneyTransfers({ trip }: { trip: Trip }) {
  const [items, setItems] = useState<Commitment[]>();
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    request<{ items: Commitment[] }>("/trips/" + trip.id + "/commitments").then(result => {
      if (active) {
        setError(false);
        setItems(result.items.filter(item => item.kind === "transfer"));
      }
    }, () => { if (active) setError(true); });
    return () => { active = false; };
  }, [trip.id, trip.revision]);

  const stays = trip.stages.filter(stage => stage.kind === "stay").sort((a, b) => a.start_date.localeCompare(b.start_date));
  const gaps = stays.slice(1).flatMap((to, i) => {
    const from = stays[i];
    if (from.destination === to.destination || items?.some(item =>
      item.departure_city === from.destination && item.arrival_city === to.destination &&
      item.start.day >= from.end_date && item.end.day <= to.start_date)) return [];
    return [<li key={to.start_date}>{from.destination} → {to.destination} · By {to.start_date} · Time unconfirmed</li>];
  });

  return <section className="atlas-panel journey-transfers" aria-labelledby="journey-transfers-title">
    <div className="atlas-panel-heading">
      <h2 id="journey-transfers-title"><Ticket size={20} aria-hidden="true" /> Fixed transfers</h2>
      <Link className="button secondary" href={"/trips/" + trip.id + "/commitments"}>Open commitments <ArrowRight size={16} aria-hidden="true" /></Link>
    </div>
    {items && !error && gaps.length > 0 && <div className="message" role="status">
      <strong>Leave time between cities</strong>
      <ul>{gaps}</ul>
      {trip.role !== "viewer" && !trip.archived && trip.destinations.length > 1 && new Set(trip.destinations.map(name => name.toLowerCase())).size === trip.destinations.length &&
        <a href="#intercity-heading">Review travel estimates</a>}
    </div>}
    {error ? <p role="alert">Could not load fixed transfers.</p> : !items ? <p role="status">Loading fixed transfers…</p> :
      !items.length ? <p className="atlas-muted">Add a commitment when you have a departure and arrival time.</p> :
        <ol className="intercity-legs" aria-label="Recorded transfers">{items.map(item => <li key={item.id}>
          <div><strong>{item.title}</strong>
            {item.departure_city && item.arrival_city && <span className="route-pair transfer-cities">
              {item.departure_city}<ArrowRight size={14} aria-hidden="true" />{item.arrival_city}
            </span>}
            <small>Depart {commitmentLabel(item.start)}</small>
            <small>Arrive {commitmentLabel(item.end)}</small>
            {item.location && <small>{item.location}</small>}
          </div>
          <strong>{item.duration_minutes} min<small>From entered times</small></strong>
        </li>)}</ol>}
  </section>;
}
