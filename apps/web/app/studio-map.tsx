"use client";

import { useEffect, useState } from "react";
import { BedDouble, Footprints, Heart, Landmark, MapPin, MapPinned, Plane, Search, ShoppingBag, Ticket, TrainFront, Utensils, type LucideIcon } from "lucide-react";
import { CoordinateMap } from "./coordinate-map";
import type { MapDayRoute, MapPoint } from "./street-map";
import type { MapSuggestion } from "./place-finder";
import type { ProposedStop } from "./trip-assistant";
import { dateLabel, request, type Activity, type Category, type Commitment, type PlanningEvidence, type RouteLeg, type SamplePlace } from "./types";
import { distanceLabel, durationLabel, walkEstimate } from "./walk-estimate";
import { StopPhoto, StopPhotoCredit } from "./stop-photo";
import { PlaceArea } from "./place-area";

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
type WalkingRoute = { coordinates: MapPoint[]; duration_seconds: number; distance_meters: number;
  legs?: { duration_seconds: number; distance_meters: number }[] };

function routeStops(activities: Activity[]) {
  const ordered = [...activities].sort((a, b) => a.position - b.position);
  const points = ordered.map(({ place }) => place.latitude === null || place.longitude === null ? null :
    [place.longitude, place.latitude] as MapPoint);
  return { points, key: JSON.stringify([ordered.map(item => item.id), points]) };
}

/** A short on-map label for a Google Maps leg: "Walk 8 min", "Metro 1 · 23 min", "Drive 14 min". */
function legText(leg: RouteLeg) {
  const time = durationLabel(leg.minutes);
  if (leg.mode === "transit") return (leg.lines.length ? leg.lines.slice(0, 2).join(", ") : "Transit") + " · " + time;
  return (leg.mode === "walk" ? "Walk " : "Drive ") + time;
}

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

export function StudioMap({ activities, day, dates, overview, allowRouting, selected, suggestion, references = [], proposed = [], saved, catalog, commitments, legs, dayColors, onDay, onSelect, onAdd, onDiscover, onAsk }: {
  activities: Activity[]; day: string; dates: string[]; selected: string | null; suggestion?: MapSuggestion;
  overview: boolean;
  allowRouting: boolean;
  saved: string[]; catalog: SamplePlace[]; commitments: Commitment[]; onDay: (day: string) => void;
  legs: DayTravelLeg[];
  references?: MapSuggestion[];
  /** Stops an AI change waiting for review would add on this day: shown as pins, never joined into the day's route. */
  proposed?: ProposedStop[];
  dayColors?: Record<string, string>;
  onDiscover?: (category: Category) => void;
  onSelect: (id: string | null) => void; onAdd?: (place: MapSuggestion) => void;
  /** Sends a question about the selected stop to the AI assistant. */
  onAsk?: (activity: Activity) => void;
}) {
  const [requested, setRequested] = useState<Filter>("All stops");
  const [walks, setWalks] = useState<Record<string, { key: string; route?: WalkingRoute; error?: string; hidden?: boolean }>>({});
  const [routing, setRouting] = useState(false);
  const byDay = new Map<string, Activity[]>();
  for (const activity of activities) {
    const stops = byDay.get(activity.day);
    if (stops) stops.push(activity);
    else byDay.set(activity.day, [activity]);
  }
  const { points, key: routeKey } = routeStops(byDay.get(day) ?? []);
  const orderedPoints = points.filter(point => point !== null);
  const readyForRoute = allowRouting && !overview && activities.length >= 2 && activities.length <= 12 && orderedPoints.length === activities.length;
  const activeWalk = readyForRoute && walks[day]?.key === routeKey ? walks[day] : undefined;
  const activeRoute = activeWalk?.hidden ? undefined : activeWalk?.route;
  // A day whose legs are all short walks gets its street route on its own; longer days keep straight lines.
  const ordered = [...(byDay.get(day) ?? [])].sort((a, b) => a.position - b.position);
  const walkable = readyForRoute && ordered.every((stop, index) => {
    const leg = index ? walkEstimate(ordered[index - 1].place, stop.place) : null;
    return !leg || leg.meters <= MAX_AUTO_WALK_METERS;
  });
  async function loadWalk() {
    setRouting(true);
    setWalks(current => ({ ...current, [day]: { key: routeKey } }));
    try {
      const route = await request<WalkingRoute>("/walking-route", "POST", { stops: orderedPoints });
      setWalks(current => ({ ...current, [day]: { key: routeKey, route } }));
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : "Could not load a walking route.";
      setWalks(current => ({ ...current, [day]: { key: routeKey, error } }));
    }
    finally { setRouting(false); }
  }
  useEffect(() => {
    if (!walkable || routing || walks[day]?.key === routeKey) return;
    void loadWalk();
    // orderedPoints is part of routeKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walkable, day, routeKey]);
  const savedNames = new Set(catalog.filter(place => saved.includes(place.id)).map(place => place.name));
  const ideaId = suggestion && "preview-" + suggestion.id;
  const isIdea = selected === ideaId;
  const active = activities.find(item => item.id === selected);
  const savedIdea = requested === "Saved" && suggestion && saved.includes(suggestion.id);
  const filter = (active && !matches(active, requested, savedNames)) ||
    (isIdea && !savedIdea && suggestion?.category !== searchable[requested]) ? "All stops" : requested;
  // While an AI change waits for review, the selected day's line follows its proposed order instead of the current one.
  const proposedOrder = overview || filter !== "All stops" ? [] : proposed.filter(stop => stop.date === day);
  const proposedRoute: MapDayRoute[] = proposedOrder.length > 1 ? [{ color: "#2fbdb8",
    points: proposedOrder.map(stop => [stop.longitude, stop.latitude] as MapPoint) }] : [];
  const routes: MapDayRoute[] = filter === "All stops" ? [...proposedRoute, ...[...byDay].filter(([date]) => !proposedRoute.length || date !== day).flatMap(([date, stops]) => {
    const { points, key } = routeStops(stops);
    if (!points.some((point, index) => point && points[index + 1])) return [];
    const walk = walks[date]?.key === key && !walks[date].hidden ? walks[date].route : undefined;
    const ordered = [...stops].sort((a, b) => a.position - b.position);
    const modes = date === day && !overview ? ordered.slice(1).map((to, index) => {
      const routed = legs.find(leg => leg.from.id === ordered[index].id && leg.to.id === to.id)?.routed;
      return routed ? { mode: routed.mode, text: legText(routed) } : null;
    }) : undefined;
    return [{ color: dayColors?.[date], points, geometry: walk?.coordinates, legs: modes?.some(Boolean) ? modes : undefined,
      walkingMinutes: walk?.legs?.map(leg => Math.ceil(leg.duration_seconds / 60)),
      dayLabel: overview ? dateLabel(date, { month: "short", day: "numeric" }) : undefined }];
  })] : [];
  const hasWalkingRoute = routes.some(route => route.geometry);
  const hasModes = routes.some(route => route.legs && !route.geometry);
  const routeCaption = proposedRoute.length ? "Dashed line: the proposed order, not applied yet" : hasModes ? "Dots: walk · Solid: public transport · Grey: drive · Times: Google Maps" : hasWalkingRoute ? routes.every(route => route.geometry) ? "Walking routes are estimates" :
    "Solid lines show walking routes. Dashed lines show stop order." : routes.length ? "Dashed lines show stop order" : undefined;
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
  const shownProposed = overview || filter !== "All stops" ? [] :
    proposed.filter(stop => stop.added && stop.date === day && !visible.some(activity => activity.place.name === stop.name));
  for (const stop of shownProposed) {
    const id = "preview-proposed-" + stop.name;
    previewIds.push(id);
    visible.push({ id, day, position: 0, start_time: stop.start ? stop.start + ":00" : null, duration_minutes: 60, locked: false, notes: "",
      place: { name: stop.name, category: "Sightseeing", latitude: stop.latitude, longitude: stop.longitude, source: "sample",
        hours_status: "unknown", recorded_at: null } as Activity["place"] });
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
        <label className="tp-map-day">Map day<select id="studio-map-day" value={overview ? "" : day} onChange={event => onDay(event.target.value)}>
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
      onSelect={onSelect} routes={routes} routeCaption={routeCaption}
      routedLegs={!overview && legs.length > 0 && legs.every(leg => leg.routed)} />
    <div className="tp-map-dock">
    {(shownProposed.length > 0 || proposedRoute.length > 0) && <p className="studio-map-message tp-map-proposed" role="status">
      <MapPin size={14} aria-hidden="true" />
      {shownProposed.length > 0 && <>{shownProposed.length === 1 ? "1 proposed stop" : `${shownProposed.length} proposed stops`} shown as pins.</>}
      {proposedRoute.length > 0 && " The dashed line shows the proposed order."} Not on your itinerary until you apply the change.</p>}
    {readyForRoute && !proposedRoute.length && <div className="map-route-label" role="status">
      {activeRoute ? <>
        <strong title="Follows streets for this stop order"><Footprints size={15} aria-hidden="true" /> Walking · {durationLabel(Math.ceil(activeRoute.duration_seconds / 60))} · {(activeRoute.distance_meters / 1000).toFixed(1)} km</strong>
        <button className="tp-link-button" type="button" onClick={() => setWalks(current => ({ ...current, [day]: { ...current[day], key: routeKey, hidden: true } }))}>Hide route</button>
        <small><a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noreferrer">OSRM / FOSSGIS</a> · <a href={`https://www.openstreetmap.org/edit?lat=${orderedPoints[0][1]}&lon=${orderedPoints[0][0]}&zoom=16`} target="_blank" rel="noreferrer">Fix the map</a></small>
      </> : routing ? <small>Finding the walking route…</small> : <>
        {/* Say which case this is: the lines are never streets here, and "too far to walk" must not offer a walking route as if it were normal. */}
        <strong title="Lines join the stops in order">{activeWalk?.error ? "Street route unavailable" : activeWalk?.hidden ? "Walking route hidden" : "Lines show stop order"}</strong>
        <small>{!activeWalk?.error && !activeWalk?.hidden && !walkable ? "Some stops are too far apart to walk" : "Lines join the stops in order"}</small>
        {activeWalk?.hidden && activeWalk.route ? <button className="tp-link-button" type="button"
          onClick={() => setWalks(current => ({ ...current, [day]: { ...current[day], key: routeKey, hidden: false } }))}>Show walking route</button> :
          (activeWalk?.error || !walkable) && <button className="tp-link-button" type="button" onClick={() => void loadWalk()}>
            {activeWalk?.error ? "Try again" : "Walk it anyway"}</button>}
      </>}
    </div>}
    {overview && hasWalkingRoute && <p className="studio-map-message tp-route-credit">
      <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noreferrer">Routing by OSRM / FOSSGIS</a>
      {routes.flatMap(route => {
        const start = route.geometry?.[0];
        return start ? [<a key={route.dayLabel} href={`https://www.openstreetmap.org/edit?lat=${start[1]}&lon=${start[0]}&zoom=16`}
          target="_blank" rel="noreferrer">Fix the map · {route.dayLabel}</a>] : [];
      })}
    </p>}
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
        <PlaceArea activity={active} />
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
      {onAdd && !pinnedPlace.viewOnly && <button className="button secondary" type="button" onClick={() => onAdd(pinnedPlace)}>Add {pinnedPlace.name} to day</button>}
    </div>}
    {!!info.length && <div className="studio-map-message"><strong>Recorded reservations without coordinates</strong>
      <ul>{info.map(item => <li key={item.id}>{item.title}</li>)}</ul></div>}
    </div>
  </>;
}
