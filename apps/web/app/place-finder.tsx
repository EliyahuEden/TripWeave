"use client";

import { useState } from "react";
import { request, type PlaceInput, type SamplePlace } from "./types";

export type MapSuggestion = SamplePlace & { article_id?: number; source?: "manual" | "sample" };
type ReferencePlace = PlaceInput & { article_id: number };
type PlaceResults = { anchor: string | null; places: ReferencePlace[] };

export function PlaceFinder({ city, onMap, onAdd, onSave }: {
  city: string; onMap: (place: MapSuggestion) => void; onAdd?: (place: MapSuggestion) => void;
  onSave?: (place: MapSuggestion) => Promise<void>;
}) {
  const [anchor, setAnchor] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<PlaceInput["category"]>("Sightseeing");
  const [results, setResults] = useState<PlaceResults>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  async function search() {
    setPending(true); setResults(undefined); setError("");
    try {
      setResults(await request<PlaceResults>("/trip-briefs/place-references", "POST", {
        article: anchor.trim() || city, keywords: query.trim() || (category === "Food" ? "restaurant" : category === "Stay" ? "hotel" : null),
      }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not look up places."); }
    finally { setPending(false); }
  }

  return <details className="studio-discovery">
    <summary>Find nearby places</summary>
    <form className="atlas-form" onSubmit={event => { event.preventDefault(); void search(); }}>
      <label>Search near<input maxLength={120} placeholder={city} value={anchor} onChange={event => setAnchor(event.target.value)} /></label>
      <label>Place or interest<input maxLength={120} placeholder="e.g. Romanian food" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <label>Place type<select value={category} onChange={event => setCategory(event.target.value as PlaceInput["category"])}>
        <option value="Sightseeing">Attractions</option><option value="Food">Food</option><option value="Stay">Hotels</option>
        <option value="Shopping">Shopping</option><option value="Culture">Culture</option><option value="Nature">Nature</option>
      </select></label>
      <p>Search sends this location and keywords to Wikipedia. Check public access before visiting.</p>
      <button className="button secondary" disabled={pending}>{pending ? "Searching…" : "Find places"}</button>
    </form>
    {error && <p role="alert" className="message error">{error}</p>}
    {results && <><p role="status">{results.anchor ? `${results.places.length} references near ${results.anchor}.` : "Choose a more specific destination or landmark article."}</p>
      <ul>{results.places.map(hit => {
        const item: MapSuggestion = { ...hit, id: `article-${hit.article_id}`, category, duration_minutes: 60, source: "manual" };
        return <li key={item.id}><strong>{hit.name}</strong><small>Wikipedia reference · 60 min suggested</small><div className="studio-discovery-actions">
          <a href={`https://en.wikipedia.org/?curid=${hit.article_id}`} className="button quiet" target="_blank" rel="noreferrer">Source</a>
          <button className="button quiet" type="button" aria-label={`Map ${hit.name}`} onClick={() => onMap(item)}>Map</button>
          {onAdd && <button className="button quiet" type="button" aria-label={`Add to day: ${hit.name}`} onClick={() => onAdd(item)}>Add to day</button>}
          {onSave && <button className="button quiet" type="button" disabled={saving || saved.includes(hit.article_id)} onClick={async () => {
            setSaving(true); setError("");
            try { await onSave(item); setSaved(previous => [...previous, hit.article_id]); }
            catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the place."); }
            finally { setSaving(false); }
          }}>{saved.includes(hit.article_id) ? "Saved to trip shortlist" : "Save to trip shortlist"}</button>}
        </div></li>;
      })}</ul>
    </>}
  </details>;
}
