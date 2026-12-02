"use client";

import { useState } from "react";
import { ApiError, request, type DraftPlace } from "./types";

type Reference = Omit<DraftPlace, "destination" | "duration_minutes"> & { article_id: number };
type References = { anchor: string | null; anchor_url: string | null; places: Reference[] };
const categories = ["Sightseeing", "Food", "Nature", "Culture", "Stay", "Shopping", "Other"] as const;
const articleUrl = (id: number) => `https://en.wikipedia.org/?curid=${id}`;

export function DraftPlaces({ destinations, places, onChange, open, cityIds }: {
  destinations: string[]; places: DraftPlace[]; onChange: (places: DraftPlace[]) => void; open?: boolean; cityIds?: Record<string, string>;
}) {
  const [selected, setSelected] = useState("");
  const destination = destinations.includes(selected) ? selected : destinations[0] ?? "";
  const [query, setQuery] = useState<string>();
  const [keywords, setKeywords] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState<DraftPlace["category"]>("Sightseeing");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [duration, setDuration] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ destination: string; data: References }>();
  const displayed = result?.destination === destination ? result.data : undefined;
  const cityId = query === undefined ? cityIds?.[destination] : undefined;

  async function search() {
    const article = (query ?? destination).trim();
    if (!article) return;
    setBusy(true);
    setResult(undefined);
    setError("");
    const load = () => request<References>("/trip-briefs/place-references", "POST", {
      ...(cityId ? { city_id: cityId } : { article }), keywords: keywords.trim() || null,
    });
    try {
      let data: References;
      try { data = await load(); }
      catch (cause) {
        if (!(cause instanceof ApiError && cause.status === 401)) throw cause;
        await request("/auth/guest", "POST");
        data = await load();
      }
      setResult({ destination, data });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Place references are unavailable."); }
    finally { setBusy(false); }
  }

  function add(place: DraftPlace) {
    setError("");
    if (places.length >= 30) { setError("The brief can include up to 30 places."); return; }
    if (places.some(item => item.destination === place.destination && item.name.toLowerCase() === place.name.toLowerCase())) {
      setError("This place is already in the brief for that destination."); return;
    }
    onChange([...places, place]);
    setName("");
    setLatitude(""); setLongitude("");
  }

  return <details className="draft-place-inputs" open={open || undefined}>
    <summary>Places to try{places.length ? ` (${places.length})` : ""}</summary>
    {!destination ? <p>Add a destination before choosing places.</p> : <>
      <label>Place destination<select value={destination} onChange={event => {
        setSelected(event.target.value); setQuery(undefined); setName(""); setError("");
        setLatitude(""); setLongitude("");
      }}>{destinations.map(item => <option key={item}>{item}</option>)}</select></label>
      <div className="form-pair atlas-fields">
        <label>Visit duration (minutes)<input type="number" min={5} max={240} value={duration || ""}
          onChange={event => setDuration(event.target.valueAsNumber)} /></label>
        <label>Visit category<select value={category} onChange={event => setCategory(event.target.value as DraftPlace["category"])}>
          {categories.map(item => <option key={item}>{item}</option>)}
        </select></label>
      </div>
      <label>Name of place to try<input maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
      <details><summary>Map coordinates (optional)</summary><div className="form-pair atlas-fields">
        <label>Latitude<input type="number" step="any" min={-90} max={90} value={latitude} onChange={event => setLatitude(event.target.value)} /></label>
        <label>Longitude<input type="number" step="any" min={-180} max={180} value={longitude} onChange={event => setLongitude(event.target.value)} /></label>
      </div></details>
      <button type="button" className="button secondary" disabled={!name.trim() || !Number.isInteger(duration) || duration < 5 || duration > 240}
        onClick={() => {
          if (Boolean(latitude) !== Boolean(longitude) || Math.abs(Number(latitude)) > 90 || Math.abs(Number(longitude)) > 180) {
            setError("Enter both valid coordinates or leave them blank."); return;
          }
          add({ name: name.trim(), destination, category, duration_minutes: duration,
            latitude: latitude ? Number(latitude) : null, longitude: longitude ? Number(longitude) : null });
        }}>Add place to brief</button>
      <details><summary>Search Wikipedia for nearby places</summary>
        {cityIds?.[destination] && query === undefined ? <p>Search near {destination} · <button type="button" className="button quiet" onClick={() => setQuery("")}>Use an article instead</button></p> :
          <label>Destination article<input maxLength={120} value={query ?? destination} onChange={event => setQuery(event.target.value)} /></label>}
        <label>Place or interest (optional)<input maxLength={120} value={keywords} placeholder="e.g. art museum"
          onChange={event => setKeywords(event.target.value)} /></label>
        <p>Search sends the selected city coordinates or article title and any keywords to Wikipedia. Choose places you want to visit and check public access.</p>
        <button type="button" className="button secondary" disabled={busy || !(query ?? destination).trim()} onClick={() => void search()}>
          {busy ? "Searching…" : "Search for places"}</button>
        {displayed && (!displayed.anchor ? <p role="status">No unambiguous location found. Try a more specific article title.</p> : <>
          <p role="status">Near <a href={displayed.anchor_url ?? undefined} target="_blank" rel="noreferrer">{displayed.anchor}</a>
            {displayed.places.length ? "" : " · No nearby articles found"}</p>
          <ul>{displayed.places.map(item => <li key={item.article_id}>
            <a href={articleUrl(item.article_id)} target="_blank" rel="noreferrer">{item.name}</a>
            <button type="button" className="button quiet" aria-label={`Add ${item.name} to brief`}
              disabled={!Number.isInteger(duration) || duration < 5 || duration > 240 || places.some(place => place.destination === destination && place.name === item.name)}
              onClick={() => add({ ...item, destination, category, duration_minutes: duration })}>Add</button>
          </li>)}</ul>
        </>)}
      </details>
    </>}
    {error && <p className="message error" role="alert">{error}</p>}
    {!!places.length && <ul aria-label="Selected places">{places.map((place, index) => <li key={place.destination + "/" + place.name}>
      <span><strong>{place.name}</strong> · {place.destination} · {place.duration_minutes} min</span>
      <button type="button" className="button quiet" aria-label={`Remove ${place.name} from ${place.destination}`}
        onClick={() => onChange(places.filter((_, item) => item !== index))}>Remove</button>
    </li>)}</ul>}
  </details>;
}
