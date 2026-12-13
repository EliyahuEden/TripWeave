"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { studioHref } from "./journey-routes";
import { dateLabel, request, tripDays, type Trip, type TripSummary } from "./types";

const shortDay = { weekday: "short", month: "short", day: "numeric" } as const;
const LEFT_BEHIND = "Hotels and locked bookings stay behind.";

function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await work(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not copy. Try again."); }
    finally { setBusy(false); }
  }
  return { busy, error, save };
}

/** Starts a new trip from this one: same cities, stages and stops, on new dates. */
export function CopyTrip({ trip }: { trip: Trip }) {
  const router = useRouter();
  const id = useId();
  const [name, setName] = useState(`${trip.name} (copy)`.slice(0, 120));
  const [start, setStart] = useState(trip.start_date);
  const { busy, error, save } = useSave();
  function submit(event: FormEvent) {
    event.preventDefault();
    void save(async () => {
      const copy = await request<Trip>(`/trips/${trip.id}/copy`, "POST", { name, start_date: start });
      router.push(studioHref(copy.id, copy.start_date));
    });
  }
  return <details className="copy-tool">
    <summary><Copy size={15} aria-hidden="true" /> Copy this trip</summary>
    <form onSubmit={submit}>
      <p>A new trip with the same cities and stops. {LEFT_BEHIND}</p>
      <label htmlFor={id + "-name"}>Name</label>
      <input id={id + "-name"} value={name} maxLength={120} required onChange={event => setName(event.target.value)} />
      <label htmlFor={id + "-start"}>First day</label>
      <input id={id + "-start"} type="date" value={start} required onChange={event => setStart(event.target.value)} />
      <button type="submit" className="button primary" disabled={busy || !name.trim() || !start}>Copy trip</button>
      {error && <p className="message error" role="alert">{error}</p>}
    </form>
  </details>;
}

/** Copies one day's stops into a day of this trip or another trip you can edit. */
export function CopyDay({ trip, day, trips, onTrip }: { trip: Trip; day: string; trips: TripSummary[]; onTrip: (trip: Trip) => void }) {
  const id = useId();
  const targets = [trip, ...trips.filter(entry => entry.id !== trip.id && entry.role !== "viewer" && !entry.archived && !entry.sample)];
  const [targetId, setTargetId] = useState(trip.id);
  const target = targets.find(entry => entry.id === targetId) ?? trip;
  const days = tripDays(target).filter(date => target.id !== trip.id || date !== day);
  const [targetDay, setTargetDay] = useState("");
  const chosen = days.includes(targetDay) ? targetDay : days[0] ?? "";
  const [done, setDone] = useState<{ tripId: string; name: string; day: string } | null>(null);
  const { busy, error, save } = useSave();
  function submit(event: FormEvent) {
    event.preventDefault();
    void save(async () => {
      // The trips list can be behind another tab's edits, so read the target's current revision first.
      const revision = target.id === trip.id ? trip.revision : (await request<Trip>(`/trips/${target.id}`)).revision;
      const saved = await request<Trip>(`/trips/${trip.id}/days/${day}/copy`, "POST",
        { target_trip_id: target.id, target_day: chosen, revision });
      if (saved.id === trip.id) onTrip(saved);
      setDone({ tripId: saved.id, name: saved.name, day: chosen });
    });
  }
  return <details className="copy-tool">
    <summary><Copy size={15} aria-hidden="true" /> Copy this day</summary>
    <form onSubmit={submit}>
      <p>Adds this day&apos;s stops to another day. {LEFT_BEHIND} Times are kept only on a day with no timed stops yet.</p>
      <label htmlFor={id + "-trip"}>Trip</label>
      <select id={id + "-trip"} value={target.id} onChange={event => { setTargetId(event.target.value); setTargetDay(""); }}>
        {targets.map(entry => <option key={entry.id} value={entry.id}>{entry.id === trip.id ? `${entry.name} (this trip)` : entry.name}</option>)}
      </select>
      <label htmlFor={id + "-day"}>Day</label>
      <select id={id + "-day"} value={chosen} onChange={event => setTargetDay(event.target.value)}>
        {days.map(date => <option key={date} value={date}>Day {tripDays(target).indexOf(date) + 1} · {dateLabel(date, shortDay)}</option>)}
      </select>
      <button type="submit" className="button primary" disabled={busy || !chosen}>Copy day</button>
      {done && <p role="status">Copied to {dateLabel(done.day, shortDay)}{done.tripId === trip.id ? "." : <> in {done.name}. <Link href={studioHref(done.tripId, done.day)}>Open it</Link></>}</p>}
      {error && <p className="message error" role="alert">{error}</p>}
    </form>
  </details>;
}
