"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { blankTripPreferences, TripDateFields, TripPreferenceFields } from "./trip-preferences";
import { X } from "lucide-react";
import { categories, request, type Activity, type ActivityDetails, type PlaceInput, type SamplePlace, type TripInput } from "./types";

export function Dialog({ title, children, onClose, busy }: { title: string; children: ReactNode; onClose: () => void; busy: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>("[data-dialog-initial], input:not([type=hidden]), textarea")?.focus();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener !== document.body) {
        window.requestAnimationFrame(() => {
          if (opener.isConnected && !document.querySelector("dialog[open]")) opener.focus();
        });
      }
    };
  }, []);
  return <dialog ref={ref} aria-labelledby="dialog-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><h2 id="dialog-title">{title}</h2><button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose} disabled={busy}><X size={20} /></button></header>
    {children}
  </dialog>;
}

export function TripForm({ trip, onSave, busy, action, defaultZone }: {
  trip?: TripInput; defaultZone?: string; onSave: (value: TripInput) => void; busy: boolean; action: string;
}) {
  const [start, setStart] = useState(trip?.start_date ?? "");
  const [end, setEnd] = useState(trip?.end_date ?? "");
  const [destinations, setDestinations] = useState<string[]>(trip?.destinations ?? []);
  const [destinationIdea, setDestinationIdea] = useState("");
  const destinationList = useId();
  function addDestinations(text: string) {
    // Typed or pasted text can hold several places, one per line; a comma stays inside a name, as in "Lisbon, Portugal".
    const names = text.split("\n").map(name => name.trim()).filter(Boolean);
    setDestinations(current => names.reduce((list, name) => list.length < 10 && !list.some(item => item.toLowerCase() === name.toLowerCase())
      ? [...list, name] : list, current));
    setDestinationIdea("");
  }
  const [preferences, setPreferences] = useState(trip?.preferences ?? blankTripPreferences);
  const [zone, setZone] = useState(trip?.timezone || defaultZone || Intl.DateTimeFormat().resolvedOptions().timeZone);
  const zoneTyped = useRef(Boolean(trip));
  const first = destinations[0];
  // The trip's time zone follows its first destination, until the traveller types their own.
  useEffect(() => {
    if (!first || zoneTyped.current) return;
    let live = true;
    const name = first.split(",")[0].trim().toLowerCase();
    request<{ name: string; timezone: string }[]>("/destinations/search?q=" + encodeURIComponent(first)).then(found => {
      const match = found.find(city => city.name.toLowerCase() === name) ?? found[0];
      if (live && match && !zoneTyped.current) setZone(match.timezone);
    }, () => {});
    return () => { live = false; };
  }, [first]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    // A destination still in the box when the form is sent counts too, so nobody loses the one they just typed.
    const pending = destinationIdea.trim();
    const names = pending && !destinations.some(name => name.toLowerCase() === pending.toLowerCase()) ? [...destinations, pending] : destinations;
    onSave({
      name: String(data.get("name")), destinations: names.slice(0, 10),
      start_date: String(data.get("start")), end_date: String(data.get("end")), timezone: String(data.get("timezone")).trim(),
      preferences,
    });
  }
  return <form onSubmit={submit}>
    <label>Trip name<input name="name" defaultValue={trip?.name} required maxLength={120} data-dialog-initial /></label>
    <div className="destination-field">
      <label htmlFor={destinationList + "-input"}>Destinations</label>
      {destinations.length > 0 && <ul className="destination-chips" aria-label="Added places">{destinations.map(name =>
        <li key={name}>{name}<button type="button" aria-label={"Remove " + name}
          onClick={() => setDestinations(current => current.filter(item => item !== name))}><X size={14} aria-hidden="true" /></button></li>)}</ul>}
      <div className="destination-add">
        <input id={destinationList + "-input"} list={destinationList} value={destinationIdea} maxLength={120} autoComplete="off"
          placeholder={destinations.length ? "Add another destination" : "City or country"} required={!destinations.length}
          disabled={destinations.length >= 10} onChange={event => setDestinationIdea(event.target.value)}
          onPaste={event => {
            const text = event.clipboardData.getData("text");
            if (text.includes("\n")) { event.preventDefault(); addDestinations(text); }
          }}
          onKeyDown={event => {
            if (event.key === "Enter" && destinationIdea.trim()) { event.preventDefault(); addDestinations(destinationIdea); }
          }} />
        <button type="button" className="button secondary" disabled={!destinationIdea.trim()} onClick={() => addDestinations(destinationIdea)}>Add destination</button>
      </div>
      <datalist id={destinationList}><option value="Lisbon" /><option value="Chengdu" /></datalist>
    </div>
    <TripDateFields start={start} end={end} month={preferences.flexible_month} onChange={(start, end, month) => {
      setStart(start); setEnd(end); setPreferences(current => ({ ...current, flexible_month: month }));
    }} />
    <label>Trip time zone<input name="timezone" value={zone} onChange={event => { zoneTyped.current = true; setZone(event.target.value); }}
      maxLength={80} required placeholder="Asia/Shanghai" list="time-zone-options" autoComplete="off" /></label>
    <TimeZoneOptions />
    <TripPreferenceFields value={preferences} onChange={setPreferences} includeSchedule />
    <button className="button primary form-submit" disabled={busy}>{action}</button>
  </form>;
}

/** Suggestions for time zone fields; the field stays free text so an unlisted zone can still be typed. */
export function TimeZoneOptions() {
  const zones = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return <datalist id="time-zone-options">{zones.map(zone => <option key={zone} value={zone} />)}</datalist>;
}

export type NewActivity = ActivityDetails & ({ place: PlaceInput } | { sample_id: string });

export function ActivityForm({ activity, catalog, onAdd, onEdit, busy, presetPlace, tripId }: {
  tripId?: string; activity?: Activity; catalog: SamplePlace[]; presetPlace?: string; onAdd: (value: NewActivity) => void;
  onEdit: (value: ActivityDetails) => void; busy: boolean;
}) {
  const [sampleId, setSampleId] = useState(presetPlace ?? "");
  const [duration, setDuration] = useState(activity?.duration_minutes ??
    catalog.find(place => place.id === presetPlace)?.duration_minutes ?? 60);
  const [start, setStart] = useState(activity?.start_time?.slice(0, 5) || "");
  const [locked, setLocked] = useState(activity?.locked ?? false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<PlaceInput["category"]>("Other");
  const [coordinates, setCoordinates] = useState<{ latitude: string; longitude: string }>({ latitude: "", longitude: "" });
  const [picked, setPicked] = useState<{ id: string; address?: string | null }>();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ provider_id: string; name: string; latitude: number; longitude: number; category?: string | null;
    address?: string | null; rating?: number | null }[]>();
  const [searching, setSearching] = useState(false);
  const [searchNote, setSearchNote] = useState("");

  async function search() {
    if (!tripId || query.trim().length < 2) return;
    setSearching(true);
    setSearchNote("");
    try {
      const result = await request<{ available: boolean; places: NonNullable<typeof found>; message?: string | null }>(
        `/trips/${tripId}/places/search`, "POST", { query: query.trim(), limit: 6, radius_meters: 8000 });
      setFound(result.places);
      if (!result.available) setSearchNote((result.message ?? "Place search is off.") + " Enter the place below.");
      else if (!result.places.length) setSearchNote("No places found. Try another name, or enter it below.");
    } catch (cause) {
      setSearchNote((cause instanceof Error ? cause.message : "Search is unavailable.") + " You can still enter the place below.");
    } finally { setSearching(false); }
  }

  function choose(place: NonNullable<typeof found>[number]) {
    const kind = (place.category ?? "Sightseeing") as PlaceInput["category"];
    setName(place.name);
    setCategory(kind);
    setCoordinates({ latitude: String(place.latitude), longitude: String(place.longitude) });
    setPicked({ id: place.provider_id, address: place.address });
    setDuration(kind === "Food" ? 75 : 90);
    setFound(undefined);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const details = { duration_minutes: duration, start_time: start || null, locked, notes: String(data.get("notes") || "") };
    if (activity) onEdit(details);
    else if (sampleId) onAdd({ ...details, sample_id: sampleId });
    else onAdd({ ...details, place: {
      name: String(data.get("place")), category: data.get("category") as PlaceInput["category"],
      latitude: data.get("latitude") ? Number(data.get("latitude")) : null,
      longitude: data.get("longitude") ? Number(data.get("longitude")) : null,
      ...(picked ? { provider_place_id: picked.id } : {}),
    } });
  }
  return <form onSubmit={submit}>
    {activity ? <p className="form-description">{activity.place.name}</p> : <>
      {tripId && !sampleId && <div className="place-search" role="search">
        <label>Search for a place<input value={query} maxLength={120} placeholder="e.g. Livraria Lello, or ramen near the hotel" data-dialog-initial
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void search(); } }} /></label>
        <button type="button" className="button secondary" disabled={searching || query.trim().length < 2} onClick={() => void search()}>
          {searching ? "Searching…" : "Search"}</button>
        {searchNote && <p role="status">{searchNote}</p>}
        {found && found.length > 0 && <ul className="place-search-results" aria-label="Places found">{found.map(place => <li key={place.provider_id}>
          <button type="button" className="button quiet" onClick={() => choose(place)}>
            <strong>{place.name}</strong><small>{[place.category, place.rating ? `${place.rating.toFixed(1)} ★` : "", place.address].filter(Boolean).join(" · ")}</small>
          </button></li>)}</ul>}
        {picked && <p role="status">Chosen from Google Maps: <strong>{name}</strong>{picked.address ? ` · ${picked.address}` : ""}</p>}
      </div>}
      <label>Place source<select value={sampleId} onChange={event => {
        setSampleId(event.target.value);
        setDuration(catalog.find(place => place.id === event.target.value)?.duration_minutes ?? 60);
      }}>
        <option value="">Enter a place manually</option>
        {catalog.map(place => <option value={place.id} key={place.id}>{place.name} (sample)</option>)}
      </select></label>
      {!sampleId && <>
        <div className="form-pair">
          <label>Place name<input name="place" required maxLength={120} value={name}
            onChange={event => { setName(event.target.value); setPicked(undefined); }} /></label>
          <label>Category<select name="category" value={category} onChange={event => setCategory(event.target.value as PlaceInput["category"])}>{categories.map(category => <option key={category}>{category}</option>)}</select></label>
        </div>
        <div className="form-pair">
          <label>Latitude <small>optional</small><input type="number" step="any" min="-90" max="90" name="latitude" value={coordinates.latitude}
            onChange={event => { setCoordinates({ ...coordinates, latitude: event.target.value }); setPicked(undefined); }} /></label>
          <label>Longitude <small>optional</small><input type="number" step="any" min="-180" max="180" name="longitude" value={coordinates.longitude}
            onChange={event => { setCoordinates({ ...coordinates, longitude: event.target.value }); setPicked(undefined); }} /></label>
        </div>
      </>}
    </>}
    <div className="form-pair">
      <label>Duration (minutes)<input type="number" value={duration || ""} onChange={event => setDuration(Number(event.target.value))}
        min="1" max="1440" required disabled={activity?.locked} /></label>
      <label>Start time <small>optional</small><input type="time" value={start} onChange={event => {
        setStart(event.target.value);
        if (!event.target.value) setLocked(false);
      }} required={locked} disabled={activity?.locked} /></label>
    </div>
    <label className="checkbox"><input type="checkbox" checked={locked} disabled={!start} onChange={event => setLocked(event.target.checked)} /> Lock the scheduled start</label>
    <label>Notes<textarea name="notes" defaultValue={activity?.notes} maxLength={2000} rows={2} /></label>
    <button className="button primary form-submit" disabled={busy}>{activity ? "Save activity" : "Add activity"}</button>
  </form>;
}
