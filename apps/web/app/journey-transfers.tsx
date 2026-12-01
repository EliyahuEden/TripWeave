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

  return <section className="atlas-panel journey-transfers" aria-labelledby="journey-transfers-title">
    <div className="atlas-panel-heading">
      <h2 id="journey-transfers-title"><Ticket size={20} aria-hidden="true" /> Fixed transfers</h2>
      <Link className="button secondary" href={"/trips/" + trip.id + "/commitments"}>Open commitments <ArrowRight size={16} aria-hidden="true" /></Link>
    </div>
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
