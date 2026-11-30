"use client";

import { useState, type FormEvent } from "react";
import { dateLabel, request, type Feasibility, type Trip } from "./types";

type Preview = {
  id: string | null;
  revision: number;
  issues: string[];
  result: Feasibility | null;
  rows: { day: string; start_time: string | null; duration_minutes: number; name: string; locked: boolean }[];
};

export function ItineraryImport({ trip, onTrip, onBusy }: {
  trip: Trip; onTrip: (trip: Trip) => void; onBusy: (busy: boolean) => void;
}) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [pending, setPending] = useState(false);
  const [applied, setApplied] = useState<number>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const root = "/trips/" + trip.id;

  async function perform(action: () => Promise<void>) {
    setPending(true);
    onBusy(true);
    setError("");
    setMessage("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The import could not finish."); }
    finally { setPending(false); onBusy(false); }
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void perform(async () => {
      setPreview(await request<Preview>(root + "/import-preview", "POST", { text, revision: trip.revision }));
    });
  }

  return <div className="paste-import">
    <form onSubmit={review}>
      <label>Tab-separated file <small>optional</small><input type="file" accept=".tsv,.txt,text/tab-separated-values,text/plain"
        disabled={pending || Boolean(applied)} onChange={async event => {
          const file = event.currentTarget.files?.[0];
          if (!file) return;
          setError("");
          setPreview(undefined);
          try {
            if (file.size > 24_000) throw new Error("Choose a file of 6,000 characters or fewer.");
            const content = await file.text();
            if (content.length > 6_000) throw new Error("Choose a file of 6,000 characters or fewer.");
            setText(content);
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not read that file.");
          }
        }} /></label>
      <label>Paste itinerary rows<textarea rows={5} maxLength={6000} required value={text} disabled={pending || Boolean(applied)}
        onChange={event => { setText(event.target.value); setPreview(undefined); }} /></label>
      <p>Paste tab-separated rows with date (YYYY-MM-DD), start time (HH:MM or a dash), duration in minutes, and place name. Add a fifth column with “fixed” to lock a timed visit.</p>
      <p>Visits are appended in the pasted order. Hours, locations and travel times remain unknown unless you add evidence later.</p>
      <button className="button secondary" disabled={pending || Boolean(applied)}>Preview import</button>
    </form>
    {preview && <>
      {preview.issues.length > 0 && <ul role="alert">{preview.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
      {preview.rows.length > 0 && <ol className="paste-import-rows" aria-label="Imported visits preview">
        {preview.rows.map((row, index) => <li key={index}><strong>{row.name}</strong>
          <small>{dateLabel(row.day, { month: "short", day: "numeric" })} · {row.start_time?.slice(0, 5) ?? "Flexible"} · {row.duration_minutes} min{row.locked ? " · Locked on approval" : ""}</small>
        </li>)}
      </ol>}
      {preview.result?.status === "infeasible" && <p role="alert">The import conflicts with the itinerary. Check order, overlapping times, and daily limits before previewing again.</p>}
      {preview.id && !applied && <button className="button primary" disabled={pending || preview.revision !== trip.revision}
        onClick={() => void perform(async () => {
          const updated = await request<Trip>(root + "/schedule-proposals/" + preview.id + "/apply", "POST", { revision: preview.revision });
          onTrip(updated);
          setApplied(updated.revision);
          setMessage("Imported visits added.");
        })}>Approve import</button>}
      {preview.id && applied === trip.revision && <button className="button secondary" disabled={pending}
        onClick={() => void perform(async () => {
          onTrip(await request<Trip>(root + "/schedule-proposals/" + preview.id + "/undo", "POST", { revision: trip.revision }));
          setApplied(undefined);
          setPreview(undefined);
          setMessage("Imported visits removed.");
        })}>Undo import</button>}
    </>}
    {error && <p className="message error" role="alert">{error}</p>}
    {message && <p className="message" role="status">{message}</p>}
  </div>;
}
