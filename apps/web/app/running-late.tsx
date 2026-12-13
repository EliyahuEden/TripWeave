"use client";

import { Clock3, Undo2 } from "lucide-react";
import { useState } from "react";
import { request, type Activity, type Trip } from "./types";

const STEPS = [15, 30, 60];

/** "Running late?": moves the next stop and the rest of today's unlocked stops later in one save, with an Undo. */
export function RunningLate({ trip, day, next, onTrip }: { trip: Trip; day: string; next: Activity; onTrip: (trip: Trip) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ before: number; after: number; text: string } | null>(null);
  if (trip.role === "viewer") return null;

  async function save(work: () => Promise<Trip>, after: (saved: Trip) => void) {
    setBusy(true);
    setError("");
    try {
      const saved = await work();
      onTrip(saved);
      after(saved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function delay(minutes: number) {
    void save(() => request<Trip>(`/trips/${trip.id}/days/${day}/delay`, "POST", { from_id: next.id, minutes, revision: trip.revision }),
      saved => {
        const moved = saved.activities.filter(stop => stop.day === day &&
          trip.activities.find(old => old.id === stop.id)?.start_time !== stop.start_time).length;
        const kept = saved.activities.filter(stop => stop.day === day && stop.locked && stop.start_time && next.start_time &&
          stop.start_time > next.start_time).length;
        setDone({ before: trip.revision, after: saved.revision, text: `Moved ${moved} ${moved === 1 ? "stop" : "stops"} ${minutes} min later.` +
          (kept ? ` ${kept} locked ${kept === 1 ? "stop keeps its" : "stops keep their"} time.` : "") });
      });
  }

  function undo() {
    if (!done) return;
    void save(() => request<Trip>(`/trips/${trip.id}/versions/${done.before}/restore`, "POST", { revision: trip.revision }),
      () => setDone(null));
  }

  return <div className="running-late">
    {done && done.after === trip.revision ? <p role="status">{done.text}
      <button type="button" className="button quiet" disabled={busy} onClick={undo}><Undo2 size={14} aria-hidden="true" /> Undo</button></p> :
      <div role="group" aria-label="Running late">
        <span><Clock3 size={15} aria-hidden="true" /> Running late?</span>
        {STEPS.map(minutes => <button key={minutes} type="button" className="button quiet" disabled={busy}
          onClick={() => delay(minutes)}>+{minutes} min</button>)}
      </div>}
    {error && <p className="message error" role="alert">{error}</p>}
  </div>;
}
