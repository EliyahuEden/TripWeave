"use client";

import { CalendarDays, ListChecks, X } from "lucide-react";
import Link from "next/link";
import { studioHref } from "./journey-routes";
import { useRef, useState } from "react";
import { CoordinateMap } from "./coordinate-map";
import { dayLong, ScheduleProposalDetails, ScheduleResult } from "./planning-review";
import { PlanningWorkspace } from "./planning-workspace";
import { dateLabel, request, timezoneForDay, tripDays, type Feasibility, type ScheduleProposal, type Trip } from "./types";

export function TripPlanning({ trip, onTrip, view }: {
  trip: Trip; onTrip: (value: Trip) => void; view: "planning" | "conflicts";
}) {
  const dates = tripDays(trip);
  const [day, setDay] = useState(() => {
    const date = typeof window === "undefined" ? null : new URL(location.href).searchParams.get("day");
    return date && dates.includes(date) ? date : dates[0];
  });
  const [preview, setPreview] = useState<ScheduleProposal>();
  const [result, setResult] = useState<Feasibility>();
  const [proposal, setProposal] = useState<ScheduleProposal>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pin, setPin] = useState<string | null>(null);
  const pending = useRef(false);
  const base = "/trips/" + trip.id;
  const canEdit = trip.role !== "viewer" && !trip.archived;
  const previewChanges = new Map(preview?.changes.map(change => [change.activity_id, change]));
  const scheduled = trip.activities.filter(activity => activity.day === day).map(activity => {
    const change = previewChanges.get(activity.id);
    return change ? { ...activity, start_time: change.start_time, position: change.position } : activity;
  }).sort((a, b) => a.position - b.position);

  function openPreview(review: ScheduleProposal) {
    const first = trip.activities.find(item => item.id === review.changes[0]?.activity_id);
    if (first) setDay(first.day);
    setPreview(review);
    setPin(null);
    requestAnimationFrame(() => document.getElementById("dedicated-preview")?.focus());
  }

  async function run(action: () => Promise<void>, onError: (message: string) => void = setError) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Could not complete the planning request.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function apply(review: ScheduleProposal, action: "apply" | "undo", onSaved?: (revision: number) => void,
    onError?: (message: string) => void) {
    await run(async () => {
      const saved = await request<Trip>(base + "/schedule-proposals/" + review.id + "/" + action, "POST", {
        revision: action === "undo" ? trip.revision : review.revision,
      });
      onTrip(saved);
      setPreview(undefined);
      setProposal(undefined);
      setResult(undefined);
      setStatus(action === "undo" ? "Proposal undone." : "Proposal applied.");
      onSaved?.(saved.revision);
    }, onError);
  }

  function draft(routeDay?: string) {
    void run(async () => {
      setProposal(undefined);
      setPreview(undefined);
      setProposal(await request<ScheduleProposal>(base + "/schedule-proposals", "POST", {
        revision: trip.revision, ...(routeDay ? { route_day: routeDay } : {}),
      }));
    });
  }

  return <>
    <div className="atlas-panel planning-day-toolbar">
      <label><CalendarDays size={16} aria-hidden="true" /> Planning day
        <select value={day} onChange={event => { setDay(event.target.value); setPin(null); }}>
          {dates.map((date, index) => <option key={date} value={date}>
            Day {index + 1} · {dateLabel(date, { month: "short", day: "numeric" })}
          </option>)}
        </select>
      </label>
      <small>Activity times use {timezoneForDay(trip, day)}.</small>
      {view === "conflicts" && <div className="journey-actions">
        <button className="button primary" disabled={busy} onClick={() => void run(async () => {
          setProposal(undefined);
          setPreview(undefined);
          setResult(await request<Feasibility>(base + "/feasibility"));
        })}><ListChecks size={17} aria-hidden="true" /> Check schedule</button>
        {canEdit && <button className="button secondary" disabled={busy || scheduled.length < 2}
          onClick={() => draft(day)}>Compare day route</button>}
      </div>}
    </div>
    {error && <p className="message error" role="alert">{error}</p>}
    {status && <p className="message" role="status">{status}</p>}
    {view === "planning" ? <PlanningWorkspace standalone trip={trip} day={day} editable={canEdit} busy={busy}
      onPreview={openPreview} onApply={(review, action, saved, failure) => void apply(review, action, saved, failure)} /> :
      <div className="conflict-layout"><section className="atlas-panel conflict-day"><h2>{dateLabel(day, dayLong)}</h2>
        <ol aria-label="Saved activities on selected day">{trip.activities.filter(item => item.day === day).map(item => {
          const conflict = result?.diagnostics.some(d => d.severity === "conflict" && d.activity_ids.includes(item.id));
          return <li key={item.id} data-conflict={Boolean(conflict)} data-selected={pin === item.id}><Link href={studioHref(trip.id, day, item.id)}>
            <time>{item.start_time?.slice(0, 5) ?? "Any time"}</time><span><strong>{item.place.name}</strong><small>{item.duration_minutes} min{item.locked ? " · Locked" : ""}{conflict ? " · Conflict" : ""}</small></span></Link></li>;
        })}</ol>{!scheduled.length && <p>No saved activities on this day.</p>}</section>
      <section className="atlas-panel dedicated-check" aria-labelledby="dedicated-check-title">
        <h2 id="dedicated-check-title">Schedule conflicts and evidence</h2>
        {result ? <div className="check-result"><ScheduleResult result={result} activities={trip.activities} /></div> :
          <p className="atlas-muted">Check the full itinerary for overlaps, protected commitments and evidence gaps.</p>}
        {canEdit && result?.diagnostics.some(item => item.code === "overlap" || item.code === "timeline_out_of_order") && !proposal &&
          <button className="button secondary" disabled={busy} onClick={() => draft()}>Preview timing changes</button>}
        {proposal && <div className="check-result">
          <ScheduleProposalDetails proposal={proposal} activities={trip.activities} />
          {proposal.id && <div className="journey-actions">
            <button className="button secondary" disabled={busy} onClick={() => openPreview(proposal)}>Preview on trip</button>
            <button className="button primary" disabled={busy} onClick={() => void apply(proposal, "apply")}>
              {proposal.route ? "Apply route changes" : "Apply timing changes"}
            </button>
          </div>}
        </div>}
      </section>
      {!preview && scheduled.some(item => item.place.latitude !== null) && <div className="conflict-map"><CoordinateMap key={day} activities={scheduled} selected={pin} onSelect={setPin} />
        {pin && <Link className="button secondary" href={studioHref(trip.id, day, pin)}>Open selected stop in studio</Link>}</div>}
      </div>}
    {preview && <section className="atlas-panel dedicated-check" id="dedicated-preview" tabIndex={-1} aria-labelledby="dedicated-preview-title">
      <div className="atlas-panel-heading">
        <h2 id="dedicated-preview-title">Proposed day preview</h2>
        <button className="button quiet" onClick={() => setPreview(undefined)}><X size={16} aria-hidden="true" /> Close preview</button>
      </div>
      <div className="dedicated-preview-layout">
        <ol className="access-list" aria-label="Proposed stops">
          {scheduled.map(activity => <li key={activity.id}><button className="button quiet"
            aria-pressed={pin === activity.id} onClick={() => setPin(activity.id)}>{activity.start_time?.slice(0, 5) ?? "Any time"} · {activity.place.name}</button></li>)}
        </ol>
        <CoordinateMap key={day} activities={scheduled} onSelect={setPin} selected={pin} />
      </div>
    </section>}
  </>;
}
