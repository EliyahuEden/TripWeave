"use client";

import { useEffect, useState } from "react";
import { Check, Plus, ThumbsDown, ThumbsUp } from "lucide-react";
import { ApiError, dateLabel, request, tripDays, type Trip } from "./types";

type Vote = "prefer" | "skip";
type Suggestion = {
  id: string;
  place: { name: string };
  duration_minutes: number;
  note: string;
  state: "pending" | "added" | "dismissed";
  prefer_count: number;
  skip_count: number;
  own_vote: Vote | null;
  suggested_by_you: boolean;
};
type GroupPlan = { suggestions: Suggestion[]; revision: number; archived: boolean; can_decide: boolean };

export function GroupPlanning({ trip, onTrip }: { trip: Trip; onTrip: (trip: Trip) => void }) {
  const root = "/trips/" + trip.id;
  const endpoint = root + "/suggestions";
  const [plan, setPlan] = useState<GroupPlan>();
  const [name, setName] = useState("");
  const [duration, setDuration] = useState("60");
  const [note, setNote] = useState("");
  const [day, setDay] = useState(trip.start_date);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const latest = await request<GroupPlan>(endpoint);
        if (active) {
          setPlan(latest);
          setRefreshError("");
        }
      } catch (cause) {
        if (active && cause instanceof ApiError && [401, 404].includes(cause.status)) {
          setPlan(undefined);
          setRefreshError("Your trip access ended. Sign in or return to My trips.");
          return;
        }
        if (active) setRefreshError("Could not refresh the shortlist. TripWeave will retry.");
      }
      if (active) timer = setTimeout(() => void refresh(), 8000);
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [endpoint, busy]);

  async function perform(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the change.");
    } finally {
      setBusy(false);
    }
  }

  function vote(item: Suggestion, choice: Vote) {
    void perform(async () => {
      const next = item.own_vote === choice ? null : choice;
      setPlan(await request<GroupPlan>(endpoint + "/" + item.id + "/vote", "PUT", { vote: next }));
      setStatus(next ? "Vote saved." : "Vote removed.");
    });
  }

  const dates = tripDays(trip);
  const selectedDay = dates.includes(day) ? day : trip.start_date;
  const pending = plan?.suggestions.filter(item => item.state === "pending").sort((a, b) =>
    (b.prefer_count - b.skip_count) - (a.prefer_count - a.skip_count)) ?? [];
  const decided = plan?.suggestions.filter(item => item.state !== "pending") ?? [];

  return <section className="atlas-panel group-planning" aria-labelledby="group-shortlist">
    <h2 id="group-shortlist">Group shortlist</h2>
    <p>Suggest places and vote on what to visit. Editors choose which places to add to the itinerary.</p>
    {error && <p className="message error" role="alert">{error}</p>}
    {refreshError && <p className="message error" role="alert">{refreshError}</p>}
    {status && <p role="status">{status}</p>}
    {!plan && !refreshError && <p role="status">Loading suggestions…</p>}
    {plan && !plan.archived && <form className="atlas-form group-suggest-form" onSubmit={event => {
      event.preventDefault();
      void perform(async () => {
        setPlan(await request<GroupPlan>(endpoint, "POST", {
          place: { name }, duration_minutes: Number(duration), note: note.trim(),
        }));
        setName(""); setNote(""); setStatus("Place suggested.");
      });
    }}>
      <label>Place name<input value={name} onChange={event => setName(event.target.value)} required maxLength={120} /></label>
      <label>Visit duration (minutes)<input type="number" min={1} max={1440} value={duration}
        onChange={event => setDuration(event.target.value)} required /></label>
      <label><span className="field-label">Why visit? <small>Optional</small></span><input value={note}
        onChange={event => setNote(event.target.value)} maxLength={400} /></label>
      <button className="button secondary" type="submit" disabled={busy}><Plus size={16} aria-hidden="true" /> Suggest place</button>
    </form>}
    {plan?.archived && <p>This trip is archived. You can review previous suggestions and decisions.</p>}
    {plan && !pending.length && <p>No places awaiting a decision.</p>}
    {plan?.can_decide && pending.length > 0 && <label className="group-plan-day">Day for new visits
      <select value={selectedDay} onChange={event => setDay(event.target.value)}>
        {dates.map(date => <option key={date} value={date}>{dateLabel(date, { weekday: "short", day: "numeric", month: "short" })}</option>)}
      </select>
    </label>}
    {!!pending.length && <ul className="group-suggestions">{pending.map(item => <li key={item.id}>
      <h3>{item.place.name}</h3>
      <small>{item.duration_minutes} min visit · {item.suggested_by_you ? "Suggested by you" : "Suggested by a trip member"}</small>
      {item.note && <p>{item.note}</p>}
      <div className="group-suggestion-actions">
        <button className="button secondary" type="button" disabled={busy || plan?.archived}
          aria-pressed={item.own_vote === "prefer"} onClick={() => vote(item, "prefer")}>
          <ThumbsUp size={15} aria-hidden="true" /> Prefer ({item.prefer_count})
        </button>
        <button className="button secondary" type="button" disabled={busy || plan?.archived}
          aria-pressed={item.own_vote === "skip"} onClick={() => vote(item, "skip")}>
          <ThumbsDown size={15} aria-hidden="true" /> Skip ({item.skip_count})
        </button>
        {plan?.can_decide && <>
          <button className="button primary" type="button" disabled={busy} onClick={() => void perform(async () => {
            setPlan(await request<GroupPlan>(endpoint + "/" + item.id + "/add", "POST",
              { revision: plan.revision, day: selectedDay }));
            setStatus("Added to the itinerary without a start time.");
            onTrip(await request<Trip>(root));
          })}><Check size={16} aria-hidden="true" /> Add to day</button>
          <button className="button quiet" type="button" disabled={busy} onClick={() => void perform(async () => {
            setPlan(await request<GroupPlan>(endpoint + "/" + item.id + "/dismiss", "POST", { revision: plan.revision }));
            setStatus("Suggestion dismissed.");
            onTrip(await request<Trip>(root));
          })}>Dismiss</button>
        </>}
      </div>
    </li>)}</ul>}
    {!!decided.length && <details><summary>Past decisions ({decided.length})</summary>
      <ul className="group-suggestions">{decided.map(item => <li key={item.id}>
        <strong>{item.place.name}</strong>
        <small>{item.state === "added" ? "Added to itinerary" : "Dismissed"} · {item.prefer_count} prefer · {item.skip_count} skip</small>
      </li>)}</ul>
    </details>}
  </section>;
}
