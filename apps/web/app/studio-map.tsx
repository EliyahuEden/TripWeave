"use client";

import { useEffect, useState } from "react";
import { BedDouble, Footprints, Heart, Landmark, MapPin, MapPinned, Plane, Search, ShoppingBag, Ticket, TrainFront, Utensils, type LucideIcon } from "lucide-react";
import { CoordinateMap } from "./coordinate-map";
import type { MapSuggestion } from "./place-finder";
import { dateLabel, request, type Activity, type Category, type Commitment, type PlanningEvidence, type RouteLeg, type SamplePlace } from "./types";
import { distanceLabel, durationLabel, walkEstimate } from "./walk-estimate";
import { StopPhoto, StopPhotoCredit } from "./stop-photo";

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

const MAX_AUTO_WALK_METERS = 2500;

export function StudioMap({ activities, day, dates, overview, allowRouting, selected, suggestion, references = [], saved, catalog, commitments, legs, dayColors, onDay, onSelect, onAdd, onDiscover, onAsk }: {
  activities: Activity[]; day: string; dates: string[]; selected: string | null; suggestion?: MapSuggestion;
  overview: boolean;
  allowRouting: boolean;
  saved: string[]; catalog: SamplePlace[]; commitments: Commitment[]; onDay: (day: string) => void;
  legs: DayTravelLeg[];
  references?: MapSuggestion[];
  dayColors?: Record<string, string>;
  onDiscover?: (category: Category) => void;
  onSelect: (id: string | null) => void; onAdd?: (place: MapSuggestion) => void;
  /** Sends a question about the selected stop to the AI assistant. */
  onAsk?: (activity: Activity) => void;
}) {
  const [requested, setRequested] = useState<Filter>("All stops");
  const [walk, setWalk] = useState<{ key: string; route: WalkingRoute }>();
  const [routing, setRouting] = useState(false);
  const [routeError, setRouteError] = useState("");
  const [hiddenKey, setHiddenKey] = useState("");
  const orderedPoints = activities.flatMap(({place}) => place.latitude === null || place.longitude === null ? [] :
    [[place.longitude, place.latitude] as [number, number]]);
  const readyForRoute = allowRouting && !overview && activities.length >= 2 && activities.length <= 12 && orderedPoints.length === activities.length;
  const routeKey = JSON.stringify([day, activities.map(activity => activity.id), orderedPoints]);
  const activeRoute = readyForRoute && walk?.key === routeKey && hiddenKey !== routeKey ? walk.route : undefined;
  // A walking route only makes sense when every leg is a short walk; longer days keep straight lines.
  const walkable = readyForRoute && activities.every((stop, index) => {
    const leg = index ? walkEstimate(activities[index - 1].place, stop.place) : null;
    return !leg || leg.meters <= MAX_AUTO_WALK_METERS;
  });
  const [failedKey, setFailedKey] = useState("");
  useEffect(() => {
    if (!walkable || walk?.key === routeKey || failedKey === routeKey || hiddenKey === routeKey) return;
    let current = true;
    setRouting(true);
    setRouteError("");
    request<WalkingRoute>("/walking-route", "POST", { stops: orderedPoints }).then(route => {
      if (current) setWalk({ key: routeKey, route });
    }, cause => {
      if (!current) return;
      setFailedKey(routeKey);
      setRouteError(cause instanceof Error ? cause.message : "Could not load a walking route.");
    }).finally(() => { if (current) setRouting(false); });
    return () => { current = false; };
    // orderedPoints is part of routeKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walkable, routeKey, walk?.key, failedKey, hiddenKey]);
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
    {readyForRoute && <div className="map-route-label" role="status">
      {activeRoute ? <>
        <strong><Footprints size={15} aria-hidden="true" /> Walking · {durationLabel(Math.ceil(activeRoute.duration_seconds / 60))} · {(activeRoute.distance_meters / 1000).toFixed(1)} km</strong>
        <small>Follows streets for this stop order. <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noreferrer">Routing by OSRM / FOSSGIS</a> · <a href={`https://www.openstreetmap.org/edit?lat=${orderedPoints[0][1]}&lon=${orderedPoints[0][0]}&zoom=16`} target="_blank" rel="noreferrer">Fix the map</a></small>
        <button className="button quiet" type="button" onClick={() => setHiddenKey(routeKey)}>Hide route</button>
      </> : routing ? <small>Finding the walking route…</small> : <>
        <strong>Straight-line estimate</strong>
        <small>{routeError ? "A street route is unavailable right now. Dashed lines join the stops in order." :
          !walkable ? "Stops are too far apart to walk. Dashed lines join them in order." : "Route hidden. Dashed lines join the stops in order."}</small>
        {(hiddenKey === routeKey || (routeError && walkable)) && <button className="button quiet" type="button"
          onClick={() => { setHiddenKey(""); setFailedKey(""); }}>{routeError ? "Try again" : "Show walking route"}</button>}
      </>}
    </div>}
    {!overview && legs.length > 0 && <details className="studio-map-legs">
      <summary>Travel between stops ({legs.some(leg => leg.routed) ? `${legs.filter(leg => leg.routed).length} live times` : `${legs.filter(leg => leg.estimate?.status === "estimated").length} current estimates`})</summary>
      <ol>{legs.map(leg => <li key={leg.to.id}>
        <button type="button" className="button quiet" onClick={() => onSelect(leg.to.id)}>
          {leg.from.place.name} → {leg.to.place.name}
        </button>
        <small>{leg.routed ? `${durationLabel(leg.routed.minutes)} ${modeWords[leg.routed.mode]} · ${distanceLabel(leg.routed.meters)}${leg.routed.lines.length ? " · " + leg.routed.lines.join(", ") : ""} · Google Maps` : leg.estimate ? `${leg.estimate.minutes} min · ${leg.estimate.status === "stale" ? "Stale estimate" : "Estimated"} · ${leg.estimate.source}` : "Travel time unknown"}</small>
      </li>)}</ol>
    </details>}
    {active && !pinnedPlace && <div className="map-stop-card" role="region" aria-label={`Selected stop: ${active.place.name}`}>
      <StopPhoto activity={active} icon={<MapPin size={20} aria-hidden="true" />} />
      <div><strong>{active.place.name}</strong>
        <small>{[active.start_time?.slice(0, 5), active.duration_minutes ? durationLabel(active.duration_minutes) : null, active.place.category].filter(Boolean).join(" · ")}</small>
        <StopPhotoCredit activity={active} />
      </div>
      <div className="map-stop-actions">
        {active.place.latitude !== null && active.place.longitude !== null &&
          <a className="button secondary" target="_blank" rel="noreferrer"
            href={`https://www.google.com/maps/dir/?api=1&destination=${active.place.latitude},${active.place.longitude}`}>Directions</a>}
        {onAsk && <button className="button secondary" type="button" onClick={() => onAsk(active)}>Ask AI</button>}
        <button className="button quiet" type="button" onClick={() => onSelect(null)}>Close</button>
      </div>
    </div>}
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
