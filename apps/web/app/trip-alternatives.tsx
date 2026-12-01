"use client";

import { useEffect, useState } from "react";
import { AtlasLoading } from "./atlas-feedback";
import { StarterWorkspace } from "./starter-workspace";
import { request, type SamplePlace, type Trip } from "./types";

export function supportsStarter(trip: Trip) {
  return !trip.archived && trip.role !== "viewer" && trip.timezone === "Europe/Lisbon" &&
    trip.destinations.length === 1 && ["lisbon", "lisbon, portugal"].includes(trip.destinations[0].toLowerCase());
}

export function Alternatives({ trip, onTrip }: { trip: Trip; onTrip: (trip: Trip) => void }) {
  const [places, setPlaces] = useState<SamplePlace[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    request<SamplePlace[]>("/sample/places").then(value => { if (current) setPlaces(value); },
      () => { if (current) setError(true); });
    return () => { current = false; };
  }, [attempt]);
  if (error) return <div className="atlas-panel"><p role="alert">Could not load places for comparison.</p>
    <button className="button secondary" onClick={() => { setError(false); setAttempt(attempt + 1); }}>Retry</button></div>;
  if (!places) return <AtlasLoading>Loading places for comparison…</AtlasLoading>;
  return <StarterWorkspace trip={trip} catalog={places} onTrip={onTrip} onRevision={revision => onTrip({ ...trip, revision })} busy={false} standalone />;
}
