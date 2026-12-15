"use client";

import { useState, type FormEvent } from "react";
import { tripDays, type Trip } from "./types";

/** Delete or archive a trip, for its owner. Deleting asks once more before it happens. */
export function TripDangerZone({ trip, busy, onDelete, onArchive }: {
  trip: Trip; busy: boolean; onDelete: () => void; onArchive: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return <>
    {confirming ? <div role="alert">
      <p>Delete “{trip.name}” for good? {trip.activities.length ? `Its ${trip.activities.length} stops and ` : "Its "}history go too, and people you shared it with lose access.</p>
      <button type="button" className="button secondary danger" disabled={busy} onClick={onDelete}>Delete forever</button>
      <button type="button" className="button quiet" disabled={busy} onClick={() => setConfirming(false)}>Keep trip</button>
    </div> : <button type="button" className="button quiet danger" disabled={busy} onClick={() => setConfirming(true)}>Delete trip</button>}
    <button type="button" className="button quiet danger" disabled={busy} onClick={onArchive}>Archive trip</button>
  </>;
}

/** Replaces a flexible trip's placeholder dates: every stop keeps its day number. */
export function ChooseDatesForm({ trip, busy, onChoose }: { trip: Trip; busy: boolean; onChoose: (start: string) => void }) {
  return <form onSubmit={(event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onChoose(String(new FormData(event.currentTarget).get("start")));
  }}>
    <p className="atlas-muted">Every stop keeps its day number. The trip stays {tripDays(trip).length} days long.</p>
    <label>Start date<input type="date" name="start" required /></label>
    <button className="button primary form-submit" disabled={busy}>Use these dates</button>
  </form>;
}
