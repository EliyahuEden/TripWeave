"use client";

import { useEffect, useState, type FormEvent } from "react";
import { dateLabel, dateRange, request, timezoneForDay, type Commitment, type CommitmentCategory, type Trip } from "./types";

type Detail = { revision: number; items: Commitment[] };
export type Change = { revision: number; action: string; actor: string; recorded_at: string; detail?: string };

const commitmentCategories: Record<CommitmentCategory, string> = {
  flight: "Flight", train: "Train", road: "Road", ferry: "Ferry", lodging: "Lodging check-in",
  dining: "Dining", activity: "Activity", other: "Other",
};

export const historyActions: Record<string, string> = {
  "trip.created": "Created the trip", "sample.created": "Copied a sample trip",
  "itinerary.version_restored": "Restored an itinerary revision",
  "trip.intercity_evidence_updated": "Updated intercity estimates",
  "trip.intercity_order_applied": "Changed the city order",
  "trip.stages_updated": "Updated destination stages",
  "trip.updated": "Changed trip details", "trip.archived": "Archived the trip", "trip.restored": "Restored the trip",
  "activity.created": "Added an activity", "activity.updated": "Edited an activity", "activity.moved": "Moved an activity",
  "activity.deleted": "Removed an activity", "brief.updated": "Saved the planning brief",
  "commitment.created": "Added a fixed commitment", "commitment.deleted": "Removed a fixed commitment",
  "proposal.applied": "Approved a proposal", "proposal.undone": "Undid a proposal",
  "member.role_changed": "Changed a member’s role", "member.removed": "Removed a member",
  "suggestion.dismissed": "Dismissed a place suggestion",
  "planning.limits_updated": "Updated planning limits", "planning.hours_saved": "Saved an opening-hours estimate",
  "planning.transit_saved": "Saved a travel estimate", "planning.estimate_removed": "Removed an estimate",
};

export function commitmentLabel(endpoint: Commitment["start"]) {
  return dateLabel(endpoint.day, { month: "short", day: "numeric" }) + " · " + endpoint.time.slice(0, 5) + " " + endpoint.timezone;
}

export function JourneyDetails({ trip, editable, onTrip, onBusy, view, headingLevel = 3 }: {
  /** 2 on a page under its h1; 3 inside a dialog under its h2. */
  headingLevel?: 2 | 3;
  view?: "commitments" | "history"; trip: Trip; editable: boolean; onTrip: (trip: Trip) => void; onBusy: (value: boolean) => void;
}) {
  const Heading = `h${headingLevel}` as const;
  const base = "/trips/" + trip.id;
  const [detail, setDetail] = useState<Detail>();
  const [history, setHistory] = useState<Change[]>();
  const [olderAvailable, setOlderAvailable] = useState(false);
  const [kind, setKind] = useState<Commitment["kind"]>("transfer");
  const [category, setCategory] = useState("");
  const [filter, setFilter] = useState("");
  const [confirm, setConfirm] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([view !== "history" ? request<Detail>(base + "/commitments") : undefined,
      (view === "history" || (editable && view !== "commitments")) ? request<Change[]>(base + "/history") : undefined]).then(
      ([result, changes]) => { if (active) { setDetail(result); setHistory(changes); setOlderAvailable(changes?.length === 25); } },
      cause => { if (active) setError(cause instanceof Error ? cause.message : "Could not load journey details."); },
    );
    return () => { active = false; };
  }, [base, editable, trip.revision, view]);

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
        revision: trip.revision, title: data.get("title"), kind, category: category || null,
        departure_city: data.get("departure-city") || null, arrival_city: data.get("arrival-city") || null,
        location: data.get("location"), notes: data.get("notes"), start: endpoint("start"), end: endpoint("end"),
      });
      onTrip({ ...trip, revision: added.revision });
      form.reset();
      setKind("transfer");
      setCategory("");
    });
  }

  return <div className="access-panel journey-details" data-section={view}>
    {!view && <section aria-labelledby="journey-details-overview">
      <Heading id="journey-details-overview">{trip.name}</Heading>
      <p>{trip.destinations.join(" · ")} · {dateRange(trip)}</p>
    </section>}
    {view !== "history" && <section aria-labelledby="commitment-list-title">
      <Heading id="commitment-list-title">Fixed commitments</Heading>
      <p>Enter transfers and reservations you already know. Their time windows are protected during schedule checks.</p>
      {!detail && !error && <p role="status">Loading commitments…</p>}
      {detail?.items.length === 0 && <p>No fixed commitments added.</p>}
      {view === "commitments" && Boolean(detail?.items.length) && <div className="commitment-filter">
        <label>Filter commitments<select value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="">All commitments</option>
          {(Object.keys(commitmentCategories) as CommitmentCategory[]).filter(key => detail?.items.some(item => item.category === key))
            .map(key => <option key={key} value={key}>{commitmentCategories[key]}</option>)}
          {detail?.items.some(item => !item.category) && <option value="uncategorized">Uncategorized</option>}
        </select></label>
      </div>}
      <ul className="access-list">
        {detail?.items.filter(item => !filter || (item.category ?? "uncategorized") === filter).map(item => <li key={item.id}>
          <div><strong>{item.title}</strong><small>{item.category ? commitmentCategories[item.category] : item.kind === "transfer" ? "Transfer" : "Reservation"} · User-entered</small>
            {item.departure_city && item.arrival_city && <small>{item.departure_city} to {item.arrival_city} / {item.duration_minutes} min from entered times</small>}
            <small>Start · {commitmentLabel(item.start)}</small><small>End · {commitmentLabel(item.end)}</small>
            {item.location && <small>Location · {item.location}</small>}
            {item.notes && <small className="trip-note">{item.notes}</small>}</div>
          {editable && (confirm === item.id ? <div className="journey-actions">
            <button className="button quiet" onClick={() => setConfirm(undefined)}>Keep</button>
            <button className="button secondary danger" disabled={pending} onClick={() => void perform(async () => {
              onTrip(await request<Trip>(base + "/commitments/" + item.id, "DELETE", { revision: trip.revision }));
              setConfirm(undefined);
              setFilter("");
            })}>Remove commitment</button>
          </div> : <button className="button quiet" onClick={() => setConfirm(item.id)}>Remove</button>)}
        </li>)}
      </ul>
    </section>}
    {view !== "history" && editable && <details>
      <summary>Add a fixed commitment</summary>
      <form onSubmit={add}>
        <label>Commitment name<input name="title" maxLength={120} required placeholder="Train to Porto" /></label>
        <div className="form-pair">
          <label>Type<select name="kind" value={kind} onChange={event => {
            setKind(event.target.value as Commitment["kind"]); setCategory("");
          }}><option value="transfer">Transfer</option><option value="reservation">Reservation</option></select></label>
          <label>Category<select value={category} onChange={event => setCategory(event.target.value)}>
            <option value="">Choose a category</option>
            {(kind === "transfer" ? ["flight", "train", "road", "ferry", "other"] as const :
              ["lodging", "dining", "activity", "other"] as const).map(key => <option key={key} value={key}>{commitmentCategories[key]}</option>)}
          </select></label>
        </div>
        {kind === "transfer" && new Set(trip.destinations).size > 1 && <fieldset>
          <legend>Journey cities (optional)</legend>
          <div className="form-pair">
            <label>Departure city<select name="departure-city">
              <option value="">Choose a city</option>{[...new Set(trip.destinations)].map(city => <option key={city}>{city}</option>)}
            </select></label>
            <label>Arrival city<select name="arrival-city">
              <option value="">Choose a city</option>{[...new Set(trip.destinations)].map(city => <option key={city}>{city}</option>)}
            </select></label>
          </div>
        </fieldset>}
        <label>Location or station<input name="location" maxLength={180} /></label>
        <label>Commitment notes<textarea name="notes" maxLength={400} rows={2} /></label>
        {category === "lodging" && <p>Enter the check-in time window so your overnight stay leaves room for daytime activities.</p>}
        {(["start", "end"] as const).map(endpoint => <fieldset key={endpoint}>
          <legend>{endpoint === "start" ? "Departure or start" : "Arrival or end"}</legend>
          <div className="form-pair">
            <label>{endpoint === "start" ? "Start date" : "End date"}<input name={endpoint + "-date"} type="date" defaultValue={trip.start_date} required /></label>
            <label>{endpoint === "start" ? "Start time" : "End time"}<input name={endpoint + "-time"} type="time" required /></label>
          </div>
          <label>{endpoint === "start" ? "Start timezone" : "End timezone"}<input name={endpoint + "-zone"} defaultValue={timezoneForDay(trip, trip.start_date)} required /></label>
        </fieldset>)}
        <button className="button primary" disabled={pending}>Save commitment</button>
      </form>
    </details>}
    {(view === "history" || (editable && !view)) && <details open={view === "history" || undefined}>
      <summary>Revision history</summary>
      {!history && !error && <p role="status">Loading history...</p>}
      <ol className="access-list">{history?.map(change => <li key={change.revision}>
        <div><strong>{change.detail ?? historyActions[change.action] ?? "Changed the trip"}</strong>
          <small>{change.actor} · Revision {change.revision} · {new Date(change.recorded_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}</small></div>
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
