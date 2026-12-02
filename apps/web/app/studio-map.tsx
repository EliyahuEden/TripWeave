"use client";

import { useState } from "react";
import { CoordinateMap } from "./coordinate-map";
import type { MapSuggestion } from "./place-finder";
import { dateLabel, request, type Activity, type Commitment, type PlanningEvidence, type SamplePlace } from "./types";

const filters = ["All stops", "Attractions", "Hotels", "Food", "Shopping", "Airports", "Train stations", "Saved", "Reservations"] as const;
type Filter = typeof filters[number];

export type DayTravelLeg = { from: Activity; to: Activity; estimate?: PlanningEvidence["transit"][number] };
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

export function StudioMap({ activities, day, dates, overview, allowRouting, selected, suggestion, saved, catalog, commitments, legs, onDay, onSelect, onAdd }: {
  activities: Activity[]; day: string; dates: string[]; selected: string | null; suggestion?: MapSuggestion;
  overview: boolean;
  allowRouting: boolean;
  saved: string[]; catalog: SamplePlace[]; commitments: Commitment[]; onDay: (day: string) => void;
  legs: DayTravelLeg[];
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
  const filter = (active && !matches(active, requested, savedNames)) || (isIdea && !savedIdea) ? "All stops" : requested;
  const visible = activities.filter(item => matches(item, filter, savedNames));
  const previewIds: string[] = [];
  const extra = filter === "Saved" ? catalog.filter(place => saved.includes(place.id)) : suggestion && filter === "All stops" ? [suggestion] : [];
  for (const place of extra) {
    if (visible.some(activity => activity.place.name === place.name)) continue;
    const id = "preview-" + place.id;
    previewIds.push(id);
    visible.push({ id, day, position: 0, start_time: null, duration_minutes: place.duration_minutes, locked: false,
      notes: "", place: { ...place, source: place.id === suggestion?.id ? suggestion.source ?? "sample" : "sample", hours_status: "unknown", recorded_at: null } });
  }
  const pinnedPlace = selected === ideaId ? suggestion : selected?.startsWith("preview-") ? catalog.find(place => "preview-" + place.id === selected) : undefined;
  const info = filter === "Reservations" ? commitments.filter(item => item.kind === "reservation") : [];
  const markerLabel = filter === "Reservations" ? "reservation markers" : filter === "Saved" ? "saved places" : filter.toLowerCase();
  return <>
    <div className="studio-map-toolbar">
      <label>Map day<select value={overview ? "" : day} onChange={event => onDay(event.target.value)}>
        <option value="">Trip overview</option>
        {dates.map((date, index) => <option key={date} value={date}>Day {index + 1} · {dateLabel(date, { month: "short", day: "numeric" })}</option>)}
      </select></label>
      <div className="studio-filter-row" role="group" aria-label="Map categories">
        {filters.map(item => <button key={item} type="button" aria-pressed={item === filter} onClick={() => {
          if (selected) onSelect(null);
          setRequested(item);
        }}>{item}</button>)}
      </div>
    </div>
    {filter !== "All stops" && !visible.length && <p className="studio-map-message" role="status">No {markerLabel} {overview ? "in this trip" : "on this day"}.</p>}
    <CoordinateMap key={overview ? "overview" : day} activities={visible} previewIds={previewIds} selected={selected}
      onSelect={onSelect} route={activeRoute?.coordinates} />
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
      <summary>Travel between stops ({legs.filter(leg => leg.estimate?.status === "estimated").length} current estimates)</summary>
      <ol>{legs.map(leg => <li key={leg.to.id}>
        <button type="button" className="button quiet" onClick={() => onSelect(leg.to.id)}>
          {leg.from.place.name} → {leg.to.place.name}
        </button>
        <small>{leg.estimate ? `${leg.estimate.minutes} min · ${leg.estimate.status === "stale" ? "Stale estimate" : "Estimated"} · ${leg.estimate.source}` : "Travel time unknown"}</small>
      </li>)}</ol>
    </details>}
    {pinnedPlace && onAdd && <p className="studio-map-message"><button className="button secondary" type="button"
      onClick={() => onAdd(pinnedPlace)}>Add {pinnedPlace.name} to day</button></p>}
    {!!info.length && <div className="studio-map-message"><strong>Recorded reservations without coordinates</strong>
      <ul>{info.map(item => <li key={item.id}>{item.title}</li>)}</ul></div>}
  </>;
}
