"use client";

import { useEffect, useState } from "react";
import { History, RotateCcw } from "lucide-react";
import { historyActions, type Change } from "./journey-details";
import { ScheduleResult, dayLong } from "./planning-review";
import { dateLabel, request, type Activity, type Feasibility, type Trip } from "./types";

type Version = { revision: number; trip_revision: number; timezone_matches: boolean; result: Feasibility; activities: Activity[] };

function scheduleLabel(activity: Activity) {
  return dateLabel(activity.day, dayLong) + " · " + (activity.start_time?.slice(0, 5) ?? "Any time") +
    " · " + activity.duration_minutes + " min";
}

export function ItineraryVersions({ trip, onTrip }: { trip: Trip; onTrip: (trip: Trip) => void }) {
  const [versions, setVersions] = useState<number[]>();
  const [changes, setChanges] = useState<Map<number, Change>>(new Map());
  const [selected, setSelected] = useState<Version>();
  const [failure, setFailure] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const path = "/trips/" + trip.id + "/versions";

  useEffect(() => {
    let active = true;
    request<number[]>(path).then(revisions => { if (active) setVersions(revisions); },
      cause => { if (active) setFailure(cause instanceof Error ? cause.message : "Could not load itinerary checkpoints."); });
    // What changed and when makes a checkpoint recognisable; without it the list is only numbers, so a failure here is quiet.
    request<Change[]>("/trips/" + trip.id + "/history").then(
      list => { if (active) setChanges(new Map(list.map(change => [change.revision, change]))); }, () => undefined);
    return () => { active = false; };
  }, [path, trip.id, trip.revision]);

  async function view(version: number) {
    setFailure("");
    setStatus("");
    setConfirm(false);
    setSelected(undefined);
    setPending(true);
    try { setSelected(await request<Version>(path + "/" + version)); }
    catch (cause) { setFailure(cause instanceof Error ? cause.message : "Could not preview this checkpoint."); }
    finally { setPending(false); }
  }

  async function restore(version: Version) {
    setPending(true);
    setFailure("");
    try {
      const saved = await request<Trip>(path + "/" + version.revision + "/restore", "POST", { revision: version.trip_revision });
      onTrip(saved);
      setSelected(undefined);
      setConfirm(false);
      setStatus("Itinerary restored as revision " + saved.revision + ".");
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Could not restore this checkpoint.");
    } finally { setPending(false); }
  }

  const before = new Map(trip.activities.map(activity => [activity.id, activity]));
  const after = new Map(selected?.activities.map(activity => [activity.id, activity]));
  const added = selected?.activities.filter(activity => !before.has(activity.id)) ?? [];
  const removed = selected ? trip.activities.filter(activity => !after.has(activity.id)) : [];
  const moved = selected?.activities.filter(activity => {
    const old = before.get(activity.id);
    return old && (old.day !== activity.day || old.start_time !== activity.start_time || old.position !== activity.position ||
      old.duration_minutes !== activity.duration_minutes || old.locked !== activity.locked || old.notes !== activity.notes);
  }) ?? [];
  const changed = added.length + removed.length + moved.length;

  return <section className="atlas-panel version-panel" aria-labelledby="versions-heading">
    <h2 id="versions-heading">Itinerary checkpoints</h2>
    <p className="atlas-muted">Review a saved itinerary and restore its activities as a new revision.</p>
    {!versions && !failure && <p role="status">Loading checkpoints…</p>}
    {versions?.length === 0 && <p>Checkpoints appear here after you edit this itinerary.</p>}
    {(versions?.length ?? 0) > 0 && !selected && !pending && <p className="atlas-muted">Select a revision to see what restoring it would change.</p>}
    {/* The review column only appears once a revision is picked, so an empty half-width panel never sits beside the list. */}
    {(versions?.length ?? 0) > 0 && <div className="version-layout" data-reviewing={Boolean(selected) || pending}>
      <ul className="version-list" aria-label="Saved itinerary checkpoints">
        {versions?.map(version => <li key={version}><button type="button" className="button secondary"
          aria-pressed={selected?.revision === version} disabled={pending} onClick={() => void view(version)}>
          <History size={15} aria-hidden="true" /><span className="version-label">Revision {version}
            {changes.get(version) && <small>{changes.get(version)!.detail ?? historyActions[changes.get(version)!.action] ?? "Changed the trip"} · {
              new Date(changes.get(version)!.recorded_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
            }</small>}</span>
        </button></li>)}
      </ul>
      {(selected || pending) && <div className="version-review" aria-busy={pending}>
        {selected ? <>
          <h3>Revision {selected.revision}</h3>
          {!selected.timezone_matches && <p>This version used a different time zone for an activity day.</p>}
          {changed ? <div className="version-diff">
            {added.length > 0 && <div><strong>Restored visits</strong><ul>{added.map(item =>
              <li key={item.id}><span>{item.place.name}</span><small>{scheduleLabel(item)}</small></li>)}</ul></div>}
            {removed.length > 0 && <div className="removed-visits"><strong>Removed visits</strong><ul>{removed.map(item =>
              <li key={item.id}><span>{item.place.name}</span><small>{scheduleLabel(item)}</small></li>)}</ul></div>}
            {moved.length > 0 && <div className="changed-visits"><strong>Changed visits</strong><ul>{moved.map(item => {
              const old = before.get(item.id)!;
              return <li key={item.id}>{item.place.name}
                <small>Current · {scheduleLabel(old)} · Stop {old.position + 1}{old.locked ? " · Locked" : ""}</small>
                <small>Restored · {scheduleLabel(item)} · Stop {item.position + 1}{item.locked ? " · Locked" : ""}</small>
                {old.notes !== item.notes && <small>{item.notes ? "Restored note · " + item.notes : "Note removed"}</small>}
              </li>;
            })}</ul></div>}
          </div> : <p>This checkpoint matches the current itinerary.</p>}
          <div className="check-result"><ScheduleResult result={selected.result} activities={[...trip.activities, ...selected.activities]} /></div>
          {!trip.archived && selected.timezone_matches && selected.result.status !== "infeasible" && changed > 0 &&
            (confirm ? <div className="journey-actions">
              <button type="button" className="button primary" disabled={pending} onClick={() => void restore(selected)}>Confirm restoration</button>
              <button type="button" className="button secondary" disabled={pending} onClick={() => setConfirm(false)}>Cancel</button>
            </div> : <button type="button" className="button secondary" disabled={pending} onClick={() => setConfirm(true)}>
              <RotateCcw size={16} aria-hidden="true" /> Restore this revision
            </button>)}
        </> : <p className="atlas-muted">Checking checkpoint…</p>}
      </div>}
    </div>}
    {failure && <p className="message error" role="alert">{failure}</p>}
    {status && <p className="message" role="status">{status}</p>}
  </section>;
}
