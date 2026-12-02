"use client";

import { useEffect, useState } from "react";
import { ScheduleProposalDetails, ScheduleResult } from "./planning-review";
import { ApiError, dateLabel, request, tripDays, timezoneForDay, type Trip, type ScheduleProposal } from "./types";

type Option = { paces: ("standard" | "relaxed")[]; proposal: ScheduleProposal };
type AppliedSchedule = { id: string; revision: number };

export function SavedDayOptions({ trip, onTrip }: { trip: Trip; onTrip: (trip: Trip) => void }) {
  const dates = tripDays(trip);
  const firstFlexibleDay = trip.activities.find(activity => !activity.start_time)?.day ?? dates[0];
  const [selectedDay, setSelectedDay] = useState(firstFlexibleDay);
  const day = dates.includes(selectedDay) ? selectedDay : firstFlexibleDay;
  const [options, setOptions] = useState<Option[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [applied, setApplied] = useState<AppliedSchedule | null>(null);
  const root = "/trips/" + trip.id;
  const flexible = trip.activities.filter(activity => activity.day === day && !activity.start_time);
  const stale = options?.some(option => option.proposal.revision !== trip.revision);

  useEffect(() => {
    let current = true;
    request<AppliedSchedule | null>(root + "/schedule-options/applied").then(
      latest => { if (current) setApplied(latest); },
      () => { if (current) setError("Could not check your latest approval. Reload to recover the undo action."); },
    );
    return () => { current = false; };
  }, [root, trip.revision]);

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not complete the schedule comparison.");
      if (cause instanceof ApiError && cause.status === 409) {
        setOptions(undefined);
        try { onTrip(await request<Trip>(root)); }
        catch { setError("Trip changed. Reload this page to compare the current itinerary."); }
      }
    } finally {
      setBusy(false);
    }
  }

  return <section className="atlas-panel saved-day-options" aria-labelledby="saved-day-heading">
    <h2 id="saved-day-heading">Compare schedules for your saved stops</h2>
    <p>Standard uses the available time. Relaxed allows 15 extra minutes between visits and respects your preferred daily limit. Both keep existing start times.</p>
    <div className="planning-day-toolbar">
      <label>Schedule day<select value={day} disabled={busy} onChange={event => {
        setSelectedDay(event.target.value); setOptions(undefined); setError(""); setMessage("");
      }}>{dates.map(date => <option key={date} value={date}>{dateLabel(date, { weekday: "short", month: "short", day: "numeric" })}</option>)}</select></label>
      <small>{flexible.length ? flexible.length + " without a start time" : "No untimed visits"} · {timezoneForDay(trip, day)}</small>
      <button className="button secondary" disabled={busy || !flexible.length} onClick={() => void perform(async () => {
        setOptions(await request<Option[]>(root + "/schedule-options", "POST", { revision: trip.revision, day }));
      })}>Compare schedules</button>
    </div>
    {stale && <p role="status">Your itinerary changed. Compare schedules again to review the current options.</p>}
    {!stale && options && <div className="saved-day-grid">{options.map(({ paces, proposal }) => {
      const proposalId = proposal.id;
      const added = proposal.changes.filter(change => !change.old_start_time && change.start_time).length;
      const paceTitle = paces.map(pace => pace === "standard" ? "Standard" : "Relaxed").join(" and ");
      return <article key={paces[0]} aria-label={paceTitle}><h3>{paceTitle}</h3>
        {paces.length === 2 && <p>Both paces produced the same schedule.</p>}
        {proposal.id && <p>{added} newly timed {added === 1 ? "visit" : "visits"}</p>}
        <ScheduleProposalDetails proposal={proposal} activities={trip.activities} />
        {proposal.result.status !== "infeasible" && <details><summary>Full itinerary checks</summary><div className="check-result">
          <ScheduleResult result={proposal.result} activities={trip.activities} /></div></details>}
        {proposalId && <button className="button primary" disabled={busy}
          onClick={() => void perform(async () => {
            const saved = await request<Trip>(root + "/schedule-proposals/" + proposalId + "/apply", "POST", { revision: proposal.revision });
            onTrip(saved); setApplied({ id: proposalId, revision: saved.revision }); setOptions(undefined);
            setMessage("Schedule applied.");
          })}>{paces.length === 1 ? "Approve " + paces[0] + " schedule" : "Approve this schedule"}</button>}
      </article>;
    })}</div>}
    {error && <p role="alert" className="message error">{error}</p>}
    {message && <p role="status">{message}</p>}
    {applied?.revision === trip.revision && <button className="button secondary" disabled={busy} onClick={() => void perform(async () => {
      onTrip(await request<Trip>(root + "/schedule-proposals/" + applied.id + "/undo", "POST", { revision: applied.revision }));
      setApplied(null); setOptions(undefined); setMessage("Schedule undone.");
    })}>Undo applied schedule</button>}
  </section>;
}
