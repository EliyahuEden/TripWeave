"use client";

import { useEffect, useState, type FormEvent } from "react";
import { dateLabel, request, type Activity, type PlanningEvidence } from "./types";

type Props = {
  url: string;
  day: string;
  timezone: string;
  revision: number;
  activities: Activity[];
  editable: boolean;
  busy: boolean;
  onChange: (path: string, method: "PUT" | "DELETE", data: object) => void;
};

export function PlanningEvidenceEditor({ url, day, timezone, revision, activities, editable, busy, onChange }: Props) {
  const [selectedMode, setMode] = useState<"hours" | "transit">("transit");
  const mode = activities.length < 2 ? "hours" : selectedMode;
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [evidence, setEvidence] = useState<PlanningEvidence | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const selectedHours = evidence?.hours.find(row => row.activity_id === first);
  const selectedTransit = evidence?.transit.find(row => row.from_id === first && row.to_id === second);
  const current = mode === "hours" ? selectedHours : selectedTransit;
  const path = mode === "hours" ? "/hours/" + first : "/transit/" + first + "/" + second;
  const names = new Map(activities.map(row => [row.id, row.place.name]));

  useEffect(() => {
    let active = true;
    request<PlanningEvidence>(url).then(value => {
      if (active) { setEvidence(value); setError(""); }
    }, cause => {
      if (active) setError(cause instanceof Error ? cause.message : "Could not load planning evidence.");
    });
    return () => { active = false; };
  }, [url, revision, retry]);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const source = String(form.get("source"));
    const closed = form.has("closed");
    const fields = mode === "hours" ? {
      opens_at: closed ? null : String(form.get("opens")), closes_at: closed ? null : String(form.get("closes")),
    } : { minutes: Number(form.get("minutes")) };
    onChange(path, "PUT", { source, ...fields });
  }

  return <div className="evidence-body">
    <p className="form-description">Estimates for {dateLabel(day, { weekday: "long", month: "short", day: "numeric" })}.
      Enter opening hours in {timezone}. Estimates expire after 30 days.</p>
    {error && <div><p className="message error" role="alert">{error}</p>
      <button type="button" className="button secondary" onClick={() => setRetry(retry + 1)}>Retry evidence</button></div>}
    {!evidence && !error && <p className="form-description" role="status">Loading estimates…</p>}
    {evidence && <div className="evidence-content">
      <div>
        <ul className="evidence-list">
          {evidence.hours.map(row => <li key={row.activity_id}>
            <strong>{names.get(row.activity_id)} · {row.opens_at === null ? "Closed" : `${row.opens_at.slice(0, 5)}–${row.closes_at?.slice(0, 5)}`}</strong>
            <span>{row.status === "stale" ? "Stale estimate" : "Estimated hours"} · {row.source}</span>
          </li>)}
          {evidence.transit.map(row => <li key={row.from_id + row.to_id}>
            <strong>{names.get(row.from_id)} → {names.get(row.to_id)} · {row.minutes} min</strong>
            <span>{row.status === "stale" ? "Stale estimate" : "Estimated transit"} · {row.source}</span>
          </li>)}
        </ul>
        {!evidence.hours.length && !evidence.transit.length && <p className="form-description">Opening hours and travel times are unknown for this day.</p>}
      </div>
      {editable && activities.length > 0 && <form className="evidence-form" onSubmit={save}>
        <div className="form-pair">
          <label>Estimate type<select value={mode} onChange={event => setMode(event.target.value === "hours" ? "hours" : "transit")}>
            {activities.length > 1 && <option value="transit">Travel time</option>}
            <option value="hours">Opening hours</option>
          </select></label>
          <label>{mode === "hours" ? "Activity" : "From activity"}<select value={first} required onChange={event => {
            setFirst(event.target.value);
            if (event.target.value === second) setSecond("");
          }}>
            <option value="" disabled>Choose an activity</option>
            {activities.map(row => <option key={row.id} value={row.id}>{row.place.name}</option>)}
          </select></label>
        </div>
        {mode === "transit" && <label>To activity<select value={second} required onChange={event => setSecond(event.target.value)}>
          <option value="" disabled>Choose an activity</option>
          {activities.filter(row => row.id !== first).map(row => <option key={row.id} value={row.id}>{row.place.name}</option>)}
        </select></label>}
        <div key={path + revision} className="evidence-fields">
          {mode === "transit" ? <label>Travel minutes<input name="minutes" type="number" min="0" max="1440" required defaultValue={selectedTransit?.minutes} /></label> :
            <HoursFields selectedHours={selectedHours} />}
          <label>Source<input name="source" placeholder="e.g. My notes from the venue" maxLength={120} required defaultValue={current?.source} /></label>
        </div>
        <div className="evidence-actions">
          <button className="button secondary" disabled={busy || !first || (mode === "transit" && !second)}>Save estimate</button>
          {current && <button type="button" className="button quiet danger" disabled={busy} onClick={() => onChange(path, "DELETE", {})}>Remove estimate</button>}
        </div>
      </form>}
    </div>}
  </div>;
}

function HoursFields({ selectedHours }: { selectedHours: PlanningEvidence["hours"][number] | undefined }) {
  const [closed, update] = useState(selectedHours?.opens_at === null);
  return <>
    <label className="evidence-checkbox"><input type="checkbox" name="closed" checked={closed} onChange={event => update(event.target.checked)} /> Expected to be closed that day</label>
    {!closed && <div className="form-pair">
      <label>Opens at<input name="opens" type="time" required defaultValue={selectedHours?.opens_at?.slice(0, 5)} /></label>
      <label>Closes at<input name="closes" type="time" required defaultValue={selectedHours?.closes_at?.slice(0, 5)} /></label>
    </div>}
  </>;
}
