"use client";

import { useState } from "react";
import { request, type PlaceInput, type SamplePlace } from "./types";

export type MapSuggestion = SamplePlace & { article_id?: number; source?: "manual" | "sample"; viewOnly?: boolean; maps_url?: string };
type ReferencePlace = PlaceInput & { article_id: number };
type ReferenceSuggestion = MapSuggestion & { article_id: number };
type PlaceResults = { anchor: string | null; places: ReferencePlace[] };
const searchTerms: Partial<Record<PlaceInput["category"], string>> = {
  Food: "restaurant", Stay: "hotel", Shopping: "market", Airport: "airport", "Train station": "railway station",
  Culture: "museum", Nature: "park",
};

export function PlaceFinder({ city, suggestedCategory, onMap, onAdd, onSave, onResults }: {
  city: string; onMap: (place: MapSuggestion) => void; onAdd?: (place: MapSuggestion) => void;
  onSave?: (place: MapSuggestion) => Promise<void>;
  suggestedCategory?: PlaceInput["category"];
  onResults?: (places: MapSuggestion[]) => void;
}) {
  const [anchor, setAnchor] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<PlaceInput["category"]>(suggestedCategory ?? "Sightseeing");
  const [results, setResults] = useState<{ anchor: string | null; places: ReferenceSuggestion[] }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  async function search() {
    setPending(true); setResults(undefined); setError("");
    onResults?.([]);
    try {
      const result = await request<PlaceResults>("/trip-briefs/place-references", "POST", {
        article: anchor.trim() || city, keywords: query.trim() || searchTerms[category] || null,
      });
      const places = result.places.map<ReferenceSuggestion>(hit => ({ ...hit, id: `article-${hit.article_id}`, category, duration_minutes: 60, source: "manual" }));
      setResults({ anchor: result.anchor, places });
      onResults?.(places);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not look up places."); }
    finally { setPending(false); }
  }

  return <details className="studio-discovery" open={suggestedCategory ? true : undefined} id="studio-place-search">
    <summary>Find nearby places <small>(Wikipedia)</small></summary>
    <form className="atlas-form" onSubmit={event => { event.preventDefault(); void search(); }}>
      <label>Search near<input maxLength={120} placeholder={city} value={anchor} onChange={event => setAnchor(event.target.value)} /></label>
      <label>Place or interest<input maxLength={120} placeholder="e.g. Romanian food" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <label>Place type<select value={category} onChange={event => setCategory(event.target.value as PlaceInput["category"])}>
        <option value="Sightseeing">Attractions</option><option value="Food">Food</option><option value="Stay">Hotels</option>
        <option value="Shopping">Shopping</option><option value="Culture">Culture</option><option value="Nature">Nature</option>
        <option value="Airport">Airports</option><option value="Train station">Train stations</option>
      </select></label>
      <p>Search sends this location and keywords to Wikipedia. Check public access before visiting.</p>
      <button className="button secondary" disabled={pending}>{pending ? "Searching…" : "Find places"}</button>
    </form>
    {error && <p role="alert" className="message error">{error}</p>}
    {results && <><p role="status">{results.anchor ? `${results.places.length} references near ${results.anchor}.` : "Choose a more specific destination or landmark article."}</p>
      <ul>{results.places.map(item => <li key={item.id}><strong>{item.name}</strong><small>Wikipedia reference · 60 min suggested</small><div className="studio-discovery-actions">
          <a href={`https://en.wikipedia.org/?curid=${item.article_id}`} className="button quiet" target="_blank" rel="noreferrer">Source</a>
          <button className="button quiet" type="button" aria-label={`Map ${item.name}`} onClick={() => onMap(item)}>Map</button>
          {onAdd && <button className="button quiet" type="button" aria-label={`Add to day: ${item.name}`} onClick={() => onAdd(item)}>Add to day</button>}
          {onSave && <button className="button quiet" type="button" disabled={saving || saved.includes(item.article_id)} onClick={async () => {
            setSaving(true); setError("");
            try { await onSave(item); setSaved(previous => [...previous, item.article_id]); }
            catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the place."); }
            finally { setSaving(false); }
          }}>{saved.includes(item.article_id) ? "Saved to trip shortlist" : "Save to trip shortlist"}</button>}
        </div></li>)}</ul>
    </>}
  </details>;
}
