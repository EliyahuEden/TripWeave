"use client";

import { useId, useState } from "react";
import { type TripPreferences } from "./types";

export const blankTripPreferences: TripPreferences = {
  origin: "", companions: "", accommodation: "", rhythm: "", budget: "", instructions: "",
  pace: "", interests: [], flexible_month: null,
};

export function TripDateFields({ start, end, month, onChange }: {
  start: string; end: string; month: string | null;
  onChange: (start: string, end: string, month: string | null) => void;
}) {
  const [flexible, setFlexible] = useState(Boolean(month));
  const [chosenMonth, setChosenMonth] = useState(month ?? "");
  const [duration, setDuration] = useState(4);
  const [error, setError] = useState("");

  function suggestDates() {
    setError("");
    const first = new Date(chosenMonth + "-01T00:00:00Z");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(chosenMonth) || !Number.isFinite(first.getTime()) || !Number.isInteger(duration) || duration < 1 || duration > 60) {
      setError("Choose a month and a trip duration of 1 to 60 days.");
      return;
    }
    const last = new Date(first.getTime());
    last.setUTCDate(duration);
    if (last.getUTCMonth() !== first.getUTCMonth()) {
      setError("Choose a duration that fits inside the selected month.");
      return;
    }
    onChange(first.toISOString().slice(0, 10), last.toISOString().slice(0, 10), chosenMonth);
  }

  return <div className="trip-dates-control">
    <div className="studio-filter-row" role="group" aria-label="Date selection mode">
      <button type="button" aria-pressed={!flexible} onClick={() => { setFlexible(false); setError(""); onChange(start, end, null); }}>Exact dates</button>
      <button type="button" aria-pressed={flexible} onClick={() => setFlexible(true)}>Flexible month</button>
    </div>
    {flexible && <div className="flex-date-controls">
      <div className="form-pair atlas-fields">
        <label>Travel month<input type="month" value={chosenMonth} onChange={event => setChosenMonth(event.target.value)} /></label>
        <label>Trip duration (days)<input type="number" min="1" max="60" value={duration || ""} onChange={event => setDuration(event.target.valueAsNumber)} /></label>
      </div>
      <button type="button" className="button secondary" onClick={suggestDates}>Fill planning dates</button>
      <p>Start with the first days in the month, then adjust them below before saving.</p>
    </div>}
    {error && <p className="message error" role="alert">{error}</p>}
    <div className="form-pair atlas-fields">
      <label>Start date<input type="date" name="start" value={start} required onChange={event => onChange(event.target.value, end, month)} /></label>
      <label>End date<input type="date" name="end" value={end} min={start || undefined} required onChange={event => onChange(start, event.target.value, month)} /></label>
    </div>
  </div>;
}

export function TripPreferenceFields({ value, onChange, includeSchedule = false }: {
  value: TripPreferences; onChange: (value: TripPreferences) => void; includeSchedule?: boolean;
}) {
  const origins = useId();
  function change(fields: Partial<TripPreferences>) { onChange({ ...value, ...fields }); }
  return <details className="trip-preferences-fields">
    <summary>Travel preferences</summary>
    <div className="form-pair atlas-fields">
      <label>Starting location<input value={value.origin} maxLength={120} list={origins}
        onChange={event => change({ origin: event.target.value })} autoComplete="off" /></label>
      <datalist id={origins}><option value="Lisbon" /><option value="Chengdu" /></datalist>
      <label>Travel companions<select value={value.companions} onChange={event => change({ companions: event.target.value as TripPreferences["companions"] })}>
        <option value="">Choose companions</option><option>Solo</option><option>Couple</option><option>Family</option><option>Friends</option></select></label>
    </div>
    <div className="form-pair atlas-fields">
      <label>Accommodation preference<select value={value.accommodation} onChange={event => change({ accommodation: event.target.value as TripPreferences["accommodation"] })}>
        <option value="">Any stay</option><option>Hotel</option><option>Apartment</option><option>Hostel</option></select></label>
      <label>Daily rhythm<select value={value.rhythm} onChange={event => change({ rhythm: event.target.value as TripPreferences["rhythm"] })}>
        <option value="">Any schedule</option><option>Flexible</option><option>Early starts</option><option>Later starts</option></select></label>
    </div>
    {includeSchedule && <>
      <label>Travel pace<select value={value.pace} onChange={event => change({ pace: event.target.value as TripPreferences["pace"] })}>
        <option value="">Choose pace</option><option value="relaxed">Relaxed</option><option value="balanced">Balanced</option><option value="active">Active</option></select></label>
      <fieldset className="trip-interest-fields"><legend>Interests</legend>
        {(["Culture", "Nature", "Food", "Sightseeing"] as const).map(item => <label key={item}><input type="checkbox" checked={value.interests.includes(item)}
          onChange={event => change({ interests: event.target.checked ? [...value.interests, item] : value.interests.filter(entry => entry !== item) })} />{item}</label>)}</fieldset>
    </>}
    <label>Budget range and currency<input value={value.budget} maxLength={120} onChange={event => change({ budget: event.target.value })} /></label>
    <label>Additional instructions<textarea value={value.instructions} maxLength={600} rows={2}
      onChange={event => change({ instructions: event.target.value })} /></label>
    <p>Saved with this trip for its members. Budget, stay, and rhythm are planning notes.</p>
  </details>;
}
