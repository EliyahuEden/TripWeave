"use client";

import { CalendarDays, Plus, Route, Trash2 } from "lucide-react";
import { useState } from "react";
import { dateRange, request, tripDays, type Trip, type TripStage } from "./types";

const stageNames = { stay: "Stay", travel: "Travel day", rest: "Rest day" };

export function TripStages({ trip, onTrip }: { trip: Trip; onTrip: (value: Trip) => void }) {
  const [draft, setDraft] = useState<{ base: TripStage[]; items: TripStage[] }>();
  const stages = draft?.items ?? trip.stages;
  const conflict = draft !== undefined && JSON.stringify(draft.base) !== JSON.stringify(trip.stages);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const canEdit = !trip.archived && trip.role !== "viewer";
  const dates = tripDays(trip);

  function editStages(items: TripStage[]) {
    setDraft(value => ({ base: value?.base ?? trip.stages, items }));
  }

  function change(index: number, values: Partial<TripStage>) {
    editStages(stages.map((stage, position) => position === index ? { ...stage, ...values } : stage));
  }

  function addStage() {
    const day = dates.find(date => stages.every(stage => date < stage.start_date || date > stage.end_date)) ?? trip.start_date;
    editStages([...stages, { destination: trip.destinations[0], start_date: day, end_date: day, kind: "stay", notes: "", timezone: null }]);
  }

  function splitDays() {
    if (trip.destinations.length > dates.length) return;
    editStages(trip.destinations.map((destination, index) => {
      const start = Math.floor(index * dates.length / trip.destinations.length);
      const end = Math.floor((index + 1) * dates.length / trip.destinations.length) - 1;
      return { destination, start_date: dates[start], end_date: dates[end], kind: "stay", notes: "", timezone: null };
    }));
    setStatus("Suggested date split. Review it before saving.");
  }

  async function save() {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const saved = await request<Trip>("/trips/" + trip.id + "/stages", "PUT", { stages, revision: trip.revision });
      onTrip(saved);
      setDraft(undefined);
      setStatus("Journey stages saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save journey stages.");
    } finally { setBusy(false); }
  }

  return <section className="atlas-panel" aria-labelledby="stages-heading">
    <div className="atlas-panel-heading">
      <h2 id="stages-heading">Journey stages</h2>
      {canEdit && <div className="journey-actions">
        <button type="button" className="button secondary" onClick={splitDays}
          disabled={busy || stages.length > 0 || dates.length < trip.destinations.length}><Route size={16} /> Split days across destinations</button>
        <button type="button" className="button primary" onClick={addStage} disabled={busy || stages.length >= dates.length}><Plus size={16} /> Add stage</button>
      </div>}
    </div>
    <p className="atlas-muted">Assign destinations to dates. The planner leaves travel and rest days open when it schedules new visits.</p>
    {conflict && <div className="atlas-feedback">
      <p className="message error" role="alert">The saved stages changed while you were editing.</p>
      <button className="button secondary" type="button" onClick={() => setDraft(undefined)}>Use saved stages</button>
    </div>}
    <form className="atlas-form atlas-stage-form" onSubmit={event => { event.preventDefault(); if (!conflict) void save(); }}>
      {!stages.length && <p>No stages saved.</p>}
      {stages.map((stage, index) => canEdit ? <fieldset className="stage-fields" disabled={busy} key={index}>
        <legend>Stage {index + 1}</legend>
        <div className="atlas-fields">
          <label>Destination<select value={stage.destination} onChange={event => change(index, { destination: event.target.value })}>
            {trip.destinations.map((destination, position) => <option key={position}>{destination}</option>)}
          </select></label>
          <label>Day type<select value={stage.kind} onChange={event => change(index, { kind: event.target.value as TripStage["kind"] })}>
            {(Object.keys(stageNames) as TripStage["kind"][]).map(kind => <option key={kind} value={kind}>{stageNames[kind]}</option>)}
          </select></label>
          <label>First day<input type="date" value={stage.start_date} min={trip.start_date} max={trip.end_date} required
            onChange={event => change(index, { start_date: event.target.value })} /></label>
          <label>Last day<input type="date" value={stage.end_date} min={stage.start_date} max={trip.end_date} required
            onChange={event => change(index, { end_date: event.target.value })} /></label>
        </div>
        <div><label>Stage time zone<input value={stage.timezone ?? ""} maxLength={80}
          placeholder={trip.timezone} onChange={event => change(index, { timezone: event.target.value || null })}
          aria-describedby={"stage-timezone-hint-" + index} /></label>
          <small id={"stage-timezone-hint-" + index}>Use an IANA zone such as Asia/Tokyo. Leave blank to use the trip default.</small></div>
        <label>Stage notes<textarea rows={2} value={stage.notes} maxLength={300} placeholder="Accommodation, luggage or transfer details"
          onChange={event => change(index, { notes: event.target.value })} /></label>
        <button type="button" className="button quiet" onClick={() => {
          editStages(stages.filter((_, position) => position !== index));
        }}><Trash2 size={15} aria-hidden="true" /> Remove stage {index + 1}</button>
      </fieldset> : <div className="atlas-panel" key={index}>
        <h3>{stage.destination} · {stageNames[stage.kind]}</h3>
        <p><CalendarDays size={16} /> {dateRange(stage)} · {stage.timezone ?? trip.timezone}</p>
        {stage.notes && <p>{stage.notes}</p>}
      </div>)}
      {canEdit && <button className="button primary" disabled={busy || !draft || conflict}>Save stages</button>}
    </form>
    {status && <p className="message" role="status">{status}</p>}
    {error && <p className="message error" role="alert">{error}</p>}
  </section>;
}
