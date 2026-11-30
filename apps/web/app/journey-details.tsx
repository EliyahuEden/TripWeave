"use client";

import { useEffect, useState, type FormEvent } from "react";
import { dateLabel, dateRange, request, type Commitment, type Trip } from "./types";

type Detail = { revision: number; items: Commitment[] };
type Change = { revision: number; action: string; actor: string; recorded_at: string };

const actions: Record<string, string> = {
  "trip.created": "Created the trip", "sample.created": "Copied a sample trip",
  "trip.updated": "Changed trip details", "trip.archived": "Archived the trip", "trip.restored": "Restored the trip",
  "activity.created": "Added an activity", "activity.updated": "Edited an activity", "activity.moved": "Moved an activity",
  "activity.deleted": "Removed an activity", "brief.updated": "Saved the planning brief",
  "commitment.created": "Added a fixed commitment", "commitment.deleted": "Removed a fixed commitment",
  "proposal.applied": "Approved a proposal", "proposal.undone": "Undid a proposal",
  "member.role_changed": "Changed a member’s role", "member.removed": "Removed a member",
  "planning.limits_updated": "Updated planning limits", "planning.hours_saved": "Saved an opening-hours estimate",
  "planning.transit_saved": "Saved a travel estimate", "planning.estimate_removed": "Removed an estimate",
};

export function commitmentLabel(endpoint: Commitment["start"]) {
  return dateLabel(endpoint.day, { month: "short", day: "numeric" }) + " · " + endpoint.time.slice(0, 5) + " " + endpoint.timezone;
}

export function JourneyDetails({ trip, editable, onTrip, onBusy }: {
  trip: Trip; editable: boolean; onTrip: (trip: Trip) => void; onBusy: (value: boolean) => void;
}) {
  const base = "/trips/" + trip.id;
  const [detail, setDetail] = useState<Detail>();
  const [history, setHistory] = useState<Change[]>();
  const [olderAvailable, setOlderAvailable] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([request<Detail>(base + "/commitments"), editable ? request<Change[]>(base + "/history") : undefined]).then(
      ([result, changes]) => { if (active) { setDetail(result); setHistory(changes); setOlderAvailable(changes?.length === 25); } },
      cause => { if (active) setError(cause instanceof Error ? cause.message : "Could not load journey details."); },
    );
    return () => { active = false; };
  }, [base, editable, trip.revision]);

  async function perform(action: () => Promise<void>) {
    setPending(true);
    onBusy(true);
    setError("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the commitment."); }
    finally { setPending(false); onBusy(false); }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const endpoint = (field: string) => ({
      day: data.get(field + "-date"), time: data.get(field + "-time"), timezone: data.get(field + "-zone"),
    });
    void perform(async () => {
      const added = await request<Commitment & { revision: number }>(base + "/commitments", "POST", {
        revision: trip.revision, title: data.get("title"), kind: data.get("kind"), start: endpoint("start"), end: endpoint("end"),
      });
      onTrip({ ...trip, revision: added.revision });
      form.reset();
    });
  }

  return <div className="access-panel journey-details">
    <section aria-labelledby="journey-details-overview">
      <h3 id="journey-details-overview">{trip.name}</h3>
      <p>{trip.destinations.join(" · ")} · {dateRange(trip)}</p>
    </section>
    <section aria-labelledby="commitment-list-title">
      <h3 id="commitment-list-title">Fixed commitments</h3>
      <p>Enter transfers and reservations you already know. Their time windows are protected during schedule checks.</p>
      {!detail && !error && <p role="status">Loading commitments…</p>}
      {detail?.items.length === 0 && <p>No fixed commitments added.</p>}
      <ul className="access-list">
        {detail?.items.map(item => <li key={item.id}>
          <div><strong>{item.title}</strong><small>{item.kind === "transfer" ? "Transfer" : "Reservation"} · User-entered</small>
            <small>Start · {commitmentLabel(item.start)}</small><small>End · {commitmentLabel(item.end)}</small></div>
          {editable && (confirm === item.id ? <div className="journey-actions">
            <button className="button quiet" onClick={() => setConfirm(undefined)}>Keep</button>
            <button className="button secondary danger" disabled={pending} onClick={() => void perform(async () => {
              onTrip(await request<Trip>(base + "/commitments/" + item.id, "DELETE", { revision: trip.revision }));
              setConfirm(undefined);
            })}>Remove commitment</button>
          </div> : <button className="button quiet" onClick={() => setConfirm(item.id)}>Remove</button>)}
        </li>)}
      </ul>
    </section>
    {editable && <details>
      <summary>Add a fixed commitment</summary>
      <form onSubmit={add}>
        <label>Commitment name<input name="title" maxLength={120} required placeholder="Train to Porto" /></label>
        <label>Type<select name="kind"><option value="transfer">Transfer</option><option value="reservation">Reservation</option></select></label>
        {(["start", "end"] as const).map(endpoint => <fieldset key={endpoint}>
          <legend>{endpoint === "start" ? "Departure or start" : "Arrival or end"}</legend>
          <div className="form-pair">
            <label>{endpoint === "start" ? "Start date" : "End date"}<input name={endpoint + "-date"} type="date" defaultValue={trip.start_date} required /></label>
            <label>{endpoint === "start" ? "Start time" : "End time"}<input name={endpoint + "-time"} type="time" required /></label>
          </div>
          <label>{endpoint === "start" ? "Start timezone" : "End timezone"}<input name={endpoint + "-zone"} defaultValue={trip.timezone} required /></label>
        </fieldset>)}
        <button className="button primary" disabled={pending}>Save commitment</button>
      </form>
    </details>}
    {editable && <details>
      <summary>Revision history</summary>
      <ol className="access-list">{history?.map(change => <li key={change.revision}>
        <div><strong>{actions[change.action] ?? "Changed the trip"}</strong>
          <small>{change.actor} · Revision {change.revision} · {new Date(change.recorded_at).toLocaleString()}</small></div>
      </li>)}</ol>
      {history?.length && olderAvailable ? <button className="button secondary" disabled={pending}
        onClick={() => void perform(async () => {
          const older = await request<Change[]>(base + "/history?before=" + history.at(-1)?.revision);
          setHistory([...history, ...older]);
          setOlderAvailable(older.length === 25);
        })}>Load older revisions</button> : null}
    </details>}
    {error && <p className="message error" role="alert">{error}</p>}
  </div>;
}
