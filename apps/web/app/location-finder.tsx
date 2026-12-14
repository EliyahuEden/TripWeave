"use client";

import { ArrowLeft, ExternalLink, MapPin, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError, dateLabel, request, type Activity, type PlaceInput, type Trip } from "./types";

/** What an editor needs to give a saved visit a place on the map. */
export type Locate = { trip: Trip; cityFor: (date: string) => string; onSaved: (trip: Trip, notice: string) => void };

type Match = { key: string; name: string; detail: string; latitude: number; longitude: number; provider_place_id?: string;
  source: { label: string; url: string } };
type LiveResult = { available: boolean; places: { provider_id: string; name: string; address?: string | null; latitude: number; longitude: number; maps_url?: string | null }[] };
type ReferenceResult = { places: (PlaceInput & { article_id: number })[] };

/** Google Places when the server has it; otherwise Wikipedia's located articles near the city. */
async function findMatches(tripId: string, name: string, city: string): Promise<Match[]> {
  const live = await request<LiveResult>(`/trips/${tripId}/places/search`, "POST", { query: `${name} ${city}`.trim().slice(0, 120), limit: 6 })
    .catch(() => null);
  if (live?.available && live.places.length) return live.places.map(place => ({
    key: place.provider_id, name: place.name, detail: place.address ?? "Address not listed",
    latitude: place.latitude, longitude: place.longitude, provider_place_id: place.provider_id,
    source: { label: "Google Maps", url: place.maps_url ?? `https://www.google.com/maps/search/?api=1&query=${place.latitude},${place.longitude}` },
  }));
  const found = await request<ReferenceResult>("/trip-briefs/place-references", "POST", { article: city, keywords: name.slice(0, 120) });
  return found.places.flatMap(place => place.latitude == null || place.longitude == null ? [] : [{
    key: String(place.article_id), name: place.name, detail: `${place.latitude.toFixed(4)}, ${place.longitude.toFixed(4)}`,
    latitude: place.latitude, longitude: place.longitude,
    source: { label: "Wikipedia reference", url: `https://en.wikipedia.org/?curid=${place.article_id}` },
  }]);
}

function Finder({ stop, locate, onClose }: { stop: Activity; locate: Locate; onClose: () => void }) {
  const city = locate.cityFor(stop.day);
  const [query, setQuery] = useState(stop.place.name);
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [chosen, setChosen] = useState<Match | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [chosen]);

  async function search() {
    setPending(true);
    setProblem("");
    setMatches(null);
    try { setMatches(await findMatches(locate.trip.id, query.trim(), city)); }
    catch (cause) { setProblem(cause instanceof Error ? cause.message : "Could not search for places."); }
    finally { setPending(false); }
  }

  async function confirm(match: Match) {
    setPending(true);
    setProblem("");
    try {
      const saved = await request<Trip>(`/trips/${locate.trip.id}/activities/${stop.id}/location`, "PUT", {
        revision: locate.trip.revision, latitude: match.latitude, longitude: match.longitude, provider_place_id: match.provider_place_id ?? null,
      });
      locate.onSaved(saved, `Location added for ${stop.place.name}`);
    } catch (cause) {
      // A collaborator edited the trip first: show their version before asking again.
      if (cause instanceof ApiError && cause.status === 409) {
        const latest = await request<Trip>(`/trips/${locate.trip.id}`).catch(() => null);
        if (latest) locate.onSaved(latest, "Trip updated");
        setProblem("Your trip changed. Check this visit, then confirm again.");
      } else setProblem(cause instanceof Error ? cause.message : "Could not save the location.");
      setPending(false);
    }
  }

  return <div className="tp-locate-finder" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
    {chosen ? <>
      <h4 ref={heading} tabIndex={-1}>Use this place for {stop.place.name}?</h4>
      <p><strong>{chosen.name}</strong><br />{chosen.detail}</p>
      <p className="tp-locate-note">Your visit keeps its name, time, length, notes and lock. Only its place on the map is added.</p>
      <div className="tp-locate-actions">
        <button type="button" className="button primary" disabled={pending} onClick={() => void confirm(chosen)}>
          {pending ? "Saving…" : "Use this location"}</button>
        <button type="button" className="button secondary" disabled={pending} onClick={() => setChosen(null)}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to matches</button>
        <a href={chosen.source.url} target="_blank" rel="noreferrer">Check on {chosen.source.label} <ExternalLink size={12} aria-hidden="true" /></a>
      </div>
    </> : <>
      <h4 ref={heading} tabIndex={-1}>Find {stop.place.name}</h4>
      <form onSubmit={event => { event.preventDefault(); void search(); }}>
        <label><span className="sr-only">Place to look for near {city}</span>
          <input value={query} maxLength={100} required minLength={2} onChange={event => setQuery(event.target.value)} /></label>
        <button type="submit" className="button secondary" disabled={pending}><Search size={14} aria-hidden="true" /> {pending ? "Searching…" : "Search"}</button>
      </form>
      {matches && !matches.length && <p role="status">No match near {city}. Try another name, or add the area or street.</p>}
      {matches && matches.length > 0 && <ul aria-label={`Matches near ${city}`}>
        {matches.map(match => <li key={match.key}>
          <button type="button" className="tp-locate-match" onClick={() => setChosen(match)}>
            <strong>{match.name}</strong><span>{match.detail}</span></button>
          <a href={match.source.url} target="_blank" rel="noreferrer">{match.source.label}</a>
        </li>)}
      </ul>}
    </>}
    {problem && <p role="alert" className="message error">{problem}</p>}
    <button type="button" className="tp-link-button" onClick={onClose}>Cancel</button>
  </div>;
}

/** The saved visits the map cannot show. Editors can find each one a place; everyone can open it in the itinerary. */
export function MissingVisits({ stops, locate, dates, onView }: {
  stops: Activity[]; locate?: Locate; dates: string[]; onView: (stop: Activity) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  function close() {
    setOpen(null);
    requestAnimationFrame(() => opener.current?.focus());
  }
  return <ul className="tp-locate" aria-label="Visits without a location">
    {stops.map(stop => <li key={stop.id}>
      <div className="tp-locate-row">
        <MapPin size={16} aria-hidden="true" />
        <p><strong>{stop.place.name}</strong>
          <span>Day {dates.indexOf(stop.day) + 1} · {dateLabel(stop.day, { month: "short", day: "numeric" })}
            {stop.start_time ? ` · ${stop.start_time.slice(0, 5)}` : ""}</span></p>
        {locate && <button type="button" className="button secondary" aria-expanded={open === stop.id}
          aria-label={`Find a location for ${stop.place.name}`} onClick={event => { opener.current = event.currentTarget; setOpen(open === stop.id ? null : stop.id); }}>
          Find on map</button>}
        <button type="button" className="tp-link-button" aria-label={`View ${stop.place.name} in itinerary`} onClick={() => onView(stop)}>View</button>
      </div>
      {locate && open === stop.id && <Finder stop={stop} locate={locate} onClose={close} />}
    </li>)}
  </ul>;
}
