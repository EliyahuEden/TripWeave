"use client";

import { useState } from "react";
import { BedDouble, Heart, Landmark, MapPin, MapPinned, Plane, Search, ShoppingBag, Ticket, TrainFront, Utensils, type LucideIcon } from "lucide-react";
import { CoordinateMap } from "./coordinate-map";
import type { MapSuggestion } from "./place-finder";
import { dateLabel, request, type Activity, type Category, type Commitment, type PlanningEvidence, type RouteLeg, type SamplePlace } from "./types";
import { distanceLabel, durationLabel } from "./walk-estimate";

const filters = ["All stops", "Attractions", "Hotels", "Food", "Shopping", "Airports", "Train stations", "Saved", "Reservations"] as const;
type Filter = typeof filters[number];
const filterIcons: Record<Filter, LucideIcon> = {
  "All stops": MapPinned, Attractions: Landmark, Hotels: BedDouble, Food: Utensils, Shopping: ShoppingBag,
  Airports: Plane, "Train stations": TrainFront, Saved: Heart, Reservations: Ticket,
};
const searchable: Partial<Record<Filter, Category>> = {
  Attractions: "Sightseeing", Hotels: "Stay", Food: "Food", Shopping: "Shopping", Airports: "Airport", "Train stations": "Train station",
};

export type DayTravelLeg = { from: Activity; to: Activity; estimate?: PlanningEvidence["transit"][number]; routed?: RouteLeg };
const modeWords = { walk: "walk", transit: "by transit", drive: "drive" } as const;
type WalkingRoute = { coordinates: [number, number][]; duration_seconds: number; distance_meters: number };

function matches(activity: Activity, filter: Filter, savedNames: Set<string>) {
  switch (filter) {
    case "All stops": return true;
    case "Attractions": return ["Sightseeing", "Culture", "Nature"].includes(activity.place.category);
    case "Hotels": return activity.place.category === "Stay";
    case "Food": return activity.place.category === "Food";
    case "Shopping": return activity.place.category === "Shopping";
    case "Airports": return activity.place.category === "Airport";
    case "Train stations": return activity.place.category === "Train station";
    case "Saved": return activity.place.source === "sample" && savedNames.has(activity.place.name);
    case "Reservations": return activity.locked;
  }
}

export function StudioMap({ activities, day, dates, overview, allowRouting, selected, suggestion, references = [], saved, catalog, commitments, legs, dayColors, onDay, onSelect, onAdd, onDiscover }: {
  activities: Activity[]; day: string; dates: string[]; selected: string | null; suggestion?: MapSuggestion;
  overview: boolean;
  allowRouting: boolean;
  saved: string[]; catalog: SamplePlace[]; commitments: Commitment[]; onDay: (day: string) => void;
  legs: DayTravelLeg[];
  references?: MapSuggestion[];
  dayColors?: Record<string, string>;
  onDiscover?: (category: Category) => void;
  onSelect: (id: string | null) => void; onAdd?: (place: MapSuggestion) => void;
}) {
  const [requested, setRequested] = useState<Filter>("All stops");
  const [walk, setWalk] = useState<{ key: string; route: WalkingRoute }>();
  const [routing, setRouting] = useState(false);
  const [routeError, setRouteError] = useState("");
  const orderedPoints = activities.flatMap(({place}) => place.latitude === null || place.longitude === null ? [] :
    [[place.longitude, place.latitude] as [number, number]]);
  const readyForRoute = allowRouting && !overview && activities.length >= 2 && activities.length <= 12 && orderedPoints.length === activities.length;
  const routeKey = JSON.stringify([day, activities.map(activity => activity.id), orderedPoints]);
  const activeRoute = readyForRoute && walk?.key === routeKey ? walk.route : undefined;
  const savedNames = new Set(catalog.filter(place => saved.includes(place.id)).map(place => place.name));
  const ideaId = suggestion && "preview-" + suggestion.id;
  const isIdea = selected === ideaId;
  const active = activities.find(item => item.id === selected);
  const savedIdea = requested === "Saved" && suggestion && saved.includes(suggestion.id);
  const filter = (active && !matches(active, requested, savedNames)) ||
    (isIdea && !savedIdea && suggestion?.category !== searchable[requested]) ? "All stops" : requested;
  const visible = activities.filter(item => matches(item, filter, savedNames));
  const previewIds: string[] = [];
  const ideas = suggestion ? [suggestion, ...references.filter(place => place.id !== suggestion.id)] : references;
  const extra: MapSuggestion[] = filter === "Saved" ? catalog.filter(place => saved.includes(place.id)) :
    ideas.filter(place => filter === "All stops" || searchable[filter] === place.category);
  for (const place of extra) {
    if (visible.some(activity => activity.place.name === place.name)) continue;
    const id = "preview-" + place.id;
    previewIds.push(id);
    visible.push({ id, day, position: 0, start_time: null, duration_minutes: place.duration_minutes, locked: false,
      notes: "", place: { ...place, source: place.id === suggestion?.id ? suggestion.source ?? "sample" : "sample", hours_status: "unknown", recorded_at: null } });
  }
  const pinnedPlace = selected?.startsWith("preview-") ? extra.find(place => "preview-" + place.id === selected) : undefined;
  const searchCategory = searchable[filter];
  const info = filter === "Reservations" ? commitments.filter(item => item.kind === "reservation") : [];
  const markerLabel = filter === "Reservations" ? "reservation markers" : filter === "Saved" ? "saved places" : filter.toLowerCase();
  return <>
    <div className="studio-map-toolbar tp-map-toolbar">
      <div className="studio-filter-row tp-map-chips" role="group" aria-label="Map categories">
        {filters.map(item => {
          const Icon = filterIcons[item];
          return <button key={item} type="button" data-filter={item.toLowerCase().replace(/\s+/g, "-")} aria-pressed={item === filter} onClick={() => {
            if (selected) onSelect(null);
            setRequested(item);
          }}><Icon size={15} aria-hidden="true" />{item}</button>;
        })}
      </div>
      <div className="tp-map-subbar">
        <label className="tp-map-day">Map day<select value={overview ? "" : day} onChange={event => onDay(event.target.value)}>
          <option value="">Trip overview</option>
          {dates.map((date, index) => <option key={date} value={date}>Day {index + 1} · {dateLabel(date, { month: "short", day: "numeric" })}</option>)}
        </select></label>
        {onDiscover && searchCategory && <button className="tp-map-pill" type="button" onClick={() => onDiscover(searchCategory)}>
          <Search size={15} aria-hidden="true" /> Find {filter.toLowerCase()} nearby</button>}
      </div>
      {filter !== "All stops" && !visible.length && <p className="studio-map-message" role="status">No {markerLabel} {overview ? "in this trip" : "on this day"}.</p>}
    </div>
    <CoordinateMap key={overview ? "overview" : day} activities={visible} previewIds={previewIds} dayColors={dayColors}
      referenceIds={extra.filter(place => place.article_id).map(place => "preview-" + place.id)} selected={selected}
      onSelect={onSelect} route={activeRoute?.coordinates} path={!overview}
      routedLegs={!overview && legs.length > 0 && legs.every(leg => leg.routed)} />
    <div className="tp-map-dock">
    {readyForRoute && <details className="studio-map-legs" open={activeRoute ? true : undefined}>
      <summary>Walking route preview</summary>
      <p>Preview sends the day’s mapped stop coordinates to the OpenStreetMap routing service. The result is an estimate for this stop order.</p>
      {routeError && <p role="alert" className="message error">{routeError}</p>}
      {activeRoute ? <>
        <p>{Math.ceil(activeRoute.duration_seconds / 60)} min estimated · {(activeRoute.distance_meters / 1000).toFixed(1)} km</p>
        <p><a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noreferrer">Routing by OSRM / FOSSGIS</a> · <a href={`https://www.openstreetmap.org/edit?lat=${orderedPoints[0][1]}&lon=${orderedPoints[0][0]}&zoom=16`} target="_blank" rel="noreferrer">Fix the map</a></p>
        <button className="button quiet" type="button" onClick={() => setWalk(undefined)}>Clear route</button>
      </> : <button className="button secondary" type="button" disabled={routing} onClick={async () => {
        setRouting(true); setRouteError("");
        try { setWalk({ key: routeKey, route: await request<WalkingRoute>("/walking-route", "POST", { stops: orderedPoints }) }); }
        catch (cause) { setRouteError(cause instanceof Error ? cause.message : "Could not load a walking route."); }
        finally { setRouting(false); }
      }}>{routing ? "Finding a route…" : "Preview walking route"}</button>}
    </details>}
    {!overview && legs.length > 0 && <details className="studio-map-legs">
      <summary>Travel between stops ({legs.some(leg => leg.routed) ? `${legs.filter(leg => leg.routed).length} live times` : `${legs.filter(leg => leg.estimate?.status === "estimated").length} current estimates`})</summary>
      <ol>{legs.map(leg => <li key={leg.to.id}>
        <button type="button" className="button quiet" onClick={() => onSelect(leg.to.id)}>
          {leg.from.place.name} → {leg.to.place.name}
        </button>
        <small>{leg.routed ? `${durationLabel(leg.routed.minutes)} ${modeWords[leg.routed.mode]} · ${distanceLabel(leg.routed.meters)}${leg.routed.lines.length ? " · " + leg.routed.lines.join(", ") : ""} · Google Maps` : leg.estimate ? `${leg.estimate.minutes} min · ${leg.estimate.status === "stale" ? "Stale estimate" : "Estimated"} · ${leg.estimate.source}` : "Travel time unknown"}</small>
      </li>)}</ol>
    </details>}
    {pinnedPlace && <div className="map-idea-card">
      <MapPin size={20} aria-hidden="true" /><div><strong>{pinnedPlace.name}</strong>
        <small>{pinnedPlace.category} · {pinnedPlace.duration_minutes} min suggested</small>
        {pinnedPlace.article_id && <a href={`https://en.wikipedia.org/?curid=${pinnedPlace.article_id}`} target="_blank" rel="noreferrer">Wikipedia reference</a>}
      </div>
      {onAdd && <button className="button secondary" type="button" onClick={() => onAdd(pinnedPlace)}>Add {pinnedPlace.name} to day</button>}
    </div>}
    {!!info.length && <div className="studio-map-message"><strong>Recorded reservations without coordinates</strong>
      <ul>{info.map(item => <li key={item.id}>{item.title}</li>)}</ul></div>}
    </div>
  </>;
}
