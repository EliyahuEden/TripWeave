"use client";

import Image from "next/image";
import { Bookmark, MapPin, Search, Sparkles } from "lucide-react";
import { type FormEvent, useState } from "react";
import { type MapSuggestion } from "./place-finder";
import { placePhoto } from "./place-photography";
import { request, type Activity, type SamplePlace } from "./types";

type Point = { latitude: number; longitude: number };
type LivePlace = { provider_id: string; name: string; kind: string; latitude: number; longitude: number; category?: string | null;
  rating?: number | null; rating_count?: number | null; maps_url?: string | null };
type LiveResult = { available: boolean; places: LivePlace[]; message?: string | null };
/** One suggestion, from the sample catalog or a live Google search, with how it fits the selected day. */
type Suggestion = { place: MapSuggestion; live?: LivePlace; wiki?: boolean; km: number | null; fit: string | null };

const DAY_STARTS = 9 * 60, DAY_ENDS = 21 * 60;
const LIVE_KIND: Record<string, string | undefined> = { Food: "restaurant", Attractions: "attraction", Stays: "hotel" };

function straightLineKm(a: Point, b: Point) {
  const radians = (value: number) => value * Math.PI / 180;
  const angle = Math.sin(radians(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(radians(b.longitude - a.longitude) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, angle)));
}

const mapsLink = (place: LivePlace) => place.maps_url ??
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.name)}&query_place_id=${encodeURIComponent(place.provider_id)}`;
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The day's free stretches between its timed stops, from 09:00 to 21:00. */
export function freeTime(stops: Activity[]): [number, number][] {
  const busy = stops.filter(stop => stop.start_time).map(stop => {
    const [hours, minutes] = stop.start_time!.split(":").map(Number);
    return [hours * 60 + minutes, hours * 60 + minutes + stop.duration_minutes] as [number, number];
  }).sort((a, b) => a[0] - b[0]);
  const free: [number, number][] = [];
  let from = DAY_STARTS;
  for (const [start, end] of busy) {
    if (start - from >= 30) free.push([from, Math.min(start, DAY_ENDS)]);
    from = Math.max(from, end);
  }
  if (DAY_ENDS - from >= 30) free.push([from, DAY_ENDS]);
  return free.filter(([start, end]) => end > start);
}

const topics = ["All places", "Food", "Attractions", "Stays"] as const;
type Topic = typeof topics[number];
const inTopic = (category: string, topic: Topic) => topic === "All places" || (topic === "Food" && category === "Food") ||
  (topic === "Stays" && category === "Stay") || (topic === "Attractions" && ["Sightseeing", "Culture", "Nature", "Shopping"].includes(category));

export function StudioDiscovery({ tripId, city, catalog, activity, dayStops, dayNumber, saved, editable, onMap, onAdd, onSave, onAsk }: {
  tripId: string; city?: string; catalog: SamplePlace[]; activity: Activity | undefined; dayStops: Activity[]; dayNumber: number;
  saved: string[]; editable: boolean; onMap: (place: MapSuggestion) => void; onAdd: (place: MapSuggestion) => void;
  onSave: (place: SamplePlace) => Promise<void>; onAsk?: (text: string) => void;
}) {
  const [topic, setTopic] = useState<Topic>("All places");
  const [hidden, setHidden] = useState<string[]>([]);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  const [live, setLive] = useState<LiveResult>();
  // Wikipedia references for the same words, asked for only when Google finds nothing (or is off).
  const [wiki, setWiki] = useState<MapSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [similar, setSimilar] = useState<MapSuggestion>();

  // Nearness is measured from the selected stop, a place being matched, or the day's stops.
  const located = (place?: { latitude?: number | null; longitude?: number | null }) =>
    place?.latitude != null && place.longitude != null ? { latitude: place.latitude, longitude: place.longitude } : null;
  const anchors = similar ? [located(similar)] : activity ? [located(activity.place)] : dayStops.map(stop => located(stop.place));
  const points = anchors.filter((point): point is Point => point !== null);
  const free = freeTime(dayStops);

  function rank(place: MapSuggestion, livePlace?: LivePlace, fromWiki = false): Suggestion {
    const here = located(place);
    const km = here && points.length ? Math.min(...points.map(point => straightLineKm(point, here))) : null;
    const gap = free.find(([start, end]) => end - start >= place.duration_minutes);
    return { place, live: livePlace, wiki: fromWiki, km, fit: gap ? `${clock(gap[0])}–${clock(gap[1])}` : null };
  }
  const text = searched.toLocaleLowerCase();
  const sample = catalog.filter(place => place.name !== activity?.place.name && place.name !== similar?.name &&
    (similar ? place.category === similar.category : inTopic(place.category, topic)) &&
    (!text || place.name.toLocaleLowerCase().includes(text) || place.category.toLocaleLowerCase().includes(text)))
    .map(place => rank({ ...place, source: "sample" }));
  const found = (live?.places ?? []).map(item => rank({ id: "live-" + item.provider_id, name: item.name,
    category: (item.category ?? "Sightseeing") as SamplePlace["category"], latitude: item.latitude, longitude: item.longitude,
    duration_minutes: item.category === "Food" ? 75 : 90, source: "manual", maps_url: mapsLink(item) }, item));
  // A place that fits the day's free time first, then the nearest; live places before samples when equal.
  const references = wiki.map(place => rank(place, undefined, true));
  const results = [...found, ...references, ...sample].sort((a, b) => Number(!a.fit) - Number(!b.fit) || (a.km ?? Infinity) - (b.km ?? Infinity));
  const suggestions = results.filter(({ place }) => !hidden.includes(place.id)).slice(0, searched || similar ? 8 : 4);

  // Text typed in the box also filters the sample places; a "find similar" search matches samples by category instead.
  async function search(value: string, near?: MapSuggestion) {
    setSearched(near ? "" : value.trim()); setError(""); setLive(undefined); setWiki([]);
    if (value.trim().length < 2) return;
    setSearching(true);
    try {
      const center = located(near) ?? points[0] ?? null;
      const result = await request<LiveResult>(`/trips/${tripId}/places/search`, "POST", {
        query: value.trim(), kind: LIVE_KIND[topic] ?? null, limit: 8, radius_meters: 3000,
        near: center ? { latitude: center.latitude, longitude: center.longitude } : null });
      setLive(result);
      if ((!result.available || !result.places.length) && city && !near) await searchWikipedia(value.trim());
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Live search is unavailable. Sample places are still shown."); }
    finally { setSearching(false); }
  }

  async function searchWikipedia(words: string) {
    try {
      const found = await request<{ anchor: string | null; places: (SamplePlace & { article_id: number })[] }>("/trip-briefs/place-references", "POST", { article: city, keywords: words });
      setWiki(found.places.map(item => ({ ...item, id: `article-${item.article_id}`, duration_minutes: 60, source: "manual" as const })));
    } catch { /* the fallback is a bonus: the sample places are still shown */ }
  }

  function findSimilar(place: MapSuggestion) {
    setSimilar(place); setQuery("");
    void search(place.category === "Food" ? "restaurants" : place.category === "Stay" ? "hotels" : `places like ${place.name}`, place);
  }

  // Open by default: this is the main way to find places. The Wikipedia lookup below is the second, closed source.
  return <details className="studio-discovery" open>
    <summary>Explore places</summary>
    <form className="studio-discovery-search" role="search" onSubmit={(event: FormEvent) => { event.preventDefault(); setSimilar(undefined); void search(query); }}>
      <label><span className="sr-only">Search places</span>
        <input maxLength={120} placeholder="Search places, e.g. ramen or rooftop bar" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <button type="submit" className="button secondary" disabled={searching} aria-label="Search"><Search size={15} aria-hidden="true" /></button>
    </form>
    <p>{similar ? `Places like ${similar.name}` : activity ? `Near ${activity.place.name}` : `For day ${dayNumber}, by free time and distance`}
      {similar && <> · <button type="button" className="link-button" onClick={() => { setSimilar(undefined); setLive(undefined); setSearched(""); }}>Back to suggestions</button></>}</p>
    {!similar && <div className="studio-filter-row" role="group" aria-label="Place suggestions">
      {topics.map(value => <button key={value} type="button" aria-pressed={topic === value} onClick={() => setTopic(value)}>{value}</button>)}
    </div>}
    {searching && <p role="status">Searching live places…</p>}
    {live && !live.available && <p role="status">{live.message ?? "Live place search is off on this server."} Showing sample places.</p>}
    {error && <p className="message error" role="alert">{error}</p>}
    {!suggestions.length && !searching && <p>{results.length ? "No more suggestions in this category." : topic === "Stays" ?
      "Hotel availability and prices are unavailable. You can record accommodation in Journey details." : "No matching places."}</p>}
    {!suggestions.length && !!results.length && <button type="button" className="button quiet"
      onClick={() => setHidden([])}>Restore hidden suggestions</button>}
    <ul>{suggestions.map(({ place, live: item, wiki, km, fit }) => {
      const photo = item ? null : placePhoto(place.name);
      return <li key={place.id}>
        <div className="studio-discovery-card">
          {photo && <Image src={photo.src} width={56} height={52} alt="" />}
          <div><strong>{place.name}</strong>
            <small>{place.category} · {item ? <>Google Maps{item.rating ? ` · ${item.rating.toFixed(1)} (${item.rating_count ?? 0})` : ""}</> : wiki ? "Wikipedia reference" : "Sample place"}</small>
            {(km !== null || fit) && <small>{[km !== null ? `${km.toFixed(1)} km straight-line` : "", fit ? `fits the free time ${fit}` : ""].filter(Boolean).join(" · ")}</small>}</div>
        </div>
        <div className="studio-discovery-actions">
          {place.latitude != null && <button type="button" className="button quiet" aria-label={`Map ${place.name}`}
            onClick={() => onMap(place)}><MapPin size={15} aria-hidden="true" /> Map</button>}
          {editable && <button type="button" className="button quiet" aria-label={`Add to day: ${place.name}`}
            onClick={() => onAdd(place)}>Add to day</button>}
          {editable && onAsk && <button type="button" className="button quiet" aria-label={`Ask AI about ${place.name}`}
            onClick={() => onAsk(`Does ${place.name} fit day ${dayNumber}? If it does, add it where it fits best; if not, say why and suggest a better day.`)}>
            <Sparkles size={15} aria-hidden="true" /> Ask AI</button>}
          <button type="button" className="button quiet" aria-label={`Find places like ${place.name}`} onClick={() => findSimilar(place)}>Find similar</button>
          {item && <a className="button quiet" href={mapsLink(item)} target="_blank" rel="noreferrer">Google Maps</a>}
          {wiki && <a className="button quiet" href={`https://en.wikipedia.org/?curid=${(place as { article_id?: number }).article_id}`} target="_blank" rel="noreferrer">Source</a>}
          {!item && !wiki && <button type="button" className="button quiet" disabled={Boolean(busy)} aria-pressed={saved.includes(place.id)}
            aria-label={saved.includes(place.id) ? `Saved: ${place.name}. Remove from saved places.` : `Save ${place.name} for later`} onClick={async () => {
              setBusy(place.id); setError("");
              try { await onSave(place as SamplePlace); }
              catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update saved places."); }
              finally { setBusy(undefined); }
            }}><Bookmark size={15} aria-hidden="true" /> {saved.includes(place.id) ? "Saved" : "Save"}</button>}
          <button type="button" className="button quiet" aria-label={`Hide suggestion for ${place.name}`}
            onClick={() => setHidden(current => [...current, place.id])}>Hide</button>
        </div>
      </li>;
    })}</ul>
  </details>;
}
