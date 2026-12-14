"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Archive, ArrowRight, CalendarDays, Grid2X2, List, Plus } from "lucide-react";
import { AtlasLoading } from "../atlas-feedback";
import { DestinationMap } from "../destination-map";
import { DestinationTripCard } from "../destination-picture";
import { destinationPresets, type WorldPoint } from "../destination-presets";
import { sampleHref, studioHref } from "../journey-routes";
import { PlannerShell } from "../planner-shell";
import { ApiError, dateRange, request, signedIn, type JourneyDraft, type TripSummary } from "../types";
import { SampleDates } from "../sample-dates";

type CollectionState = "loading" | "ready" | "sign-in" | "error";

/** Loads the signed-in traveler's trips, then their undated drafts. */
function useTripCollection(signedOut = false) {
  const [state, setState] = useState<CollectionState>(signedOut ? "sign-in" : "loading");
  const [trips, setTrips] = useState<TripSummary[]>([]);
  const [drafts, setDrafts] = useState<JourneyDraft[]>([]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (signedOut && !attempt) return;
    let active = true;
    signedIn().then(known => known ? request<TripSummary[]>("/trips") : Promise.reject(new ApiError(401, "Sign in."))).then(rows => {
      if (active) {
        setTrips(rows);
        setState("ready");
        request<JourneyDraft[]>("/journey-drafts").then(value => { if (active) setDrafts(value); }, () => {});
      }
    }, cause => {
      if (active) setState(cause instanceof ApiError && cause.status === 401 ? "sign-in" : "error");
    });
    return () => { active = false; };
  }, [attempt, signedOut]);
  return { state, trips, drafts, retry: () => { setState("loading"); setAttempt(value => value + 1); } };
}

function destinationPoints(names: string[]) {
  const places = [...new Set(names.map(name => name.split(",")[0].trim().toLowerCase()))];
  return places.flatMap<WorldPoint>(name => {
    const matched = destinationPresets.find(city => city.name.toLowerCase() === name);
    return matched ? [{ name: matched.name, lat: matched.lat, lon: matched.lon }] : [];
  });
}

const draftDays = (draft: JourneyDraft) => draft.destinations.reduce((total, city) => total + city.days, 0);
const cityCount = (count: number) => count + (count === 1 ? " city" : " cities");
const placeCount = (count: number) => count + (count === 1 ? " place" : " places");

function savedLabel(value: string) {
  const saved = new Date(value);
  const days = Math.floor((Date.now() - saved.getTime()) / 86400000);
  if (days < 1) return "Saved today";
  if (days < 2) return "Saved yesterday";
  return "Saved " + new Intl.DateTimeFormat("en", { month: "short", day: "numeric", ...(days > 300 ? { year: "numeric" } : {}) }).format(saved);
}

function DraftCard({ draft }: { draft: JourneyDraft }) {
  return <DestinationTripCard name={draft.destinations[0]?.name ?? ""} href={studioHref(draft.id)}>
    <div className="library-trip-content">
      <h2>{draft.name}</h2>
      <p><CalendarDays size={14} aria-hidden="true" /> {draftDays(draft)} days · Dates open · {cityCount(draft.destinations.length)}</p>
      <span className="library-role">Draft</span>
    </div>
  </DestinationTripCard>;
}

function TripCard({ trip, overview = false }: { trip: TripSummary; overview?: boolean }) {
  return <>
    <DestinationTripCard name={trip.destinations[0] ?? ""} href={studioHref(trip.id)}>
      <div className="library-trip-content">
        <h2>{trip.name}</h2>
        <p><CalendarDays size={14} aria-hidden="true" /> {dateRange(trip)}{trip.placeholder_dates && <> <SampleDates /></>}</p>
        <p className="library-trip-counts">{trip.place_count !== undefined && <>{placeCount(trip.place_count)} · </>}{cityCount(trip.destinations.length)}</p>
        <span className="library-role">{trip.archived ? "Archived" : trip.place_count === 0 && trip.role === "owner" ? "Empty trip" : trip.role === "viewer" ? "View only" : trip.role === "editor" ? "Shared trip" : "Your trip"}
          {trip.updated_at && <span className="library-saved"> · {savedLabel(trip.updated_at)}</span>}</span>
      </div>
    </DestinationTripCard>
    {overview && <Link className="library-overview" href={"/trips/" + trip.id + "/overview"}>Trip overview <ArrowRight size={14} aria-hidden="true" /></Link>}
  </>;
}

function EmptyState({ state, onRetry }: { state: CollectionState; onRetry: () => void }) {
  if (state === "error") return <div className="library-state"><p role="alert">We couldn’t load your trips. Try again.</p>
    <button className="button secondary" onClick={onRetry}>Retry</button></div>;
  return <div className="library-state">
    <p>{state === "sign-in" ? "Sign in to open your saved itineraries, or start planning a new trip." : "Your saved trips will appear here. Choose your dates and destinations to get started."}</p>
    <div className="journey-actions">
      <Link className="button primary" href={state === "sign-in" ? "/studio?auth=sign-in&next=%2Ftrips" : "/plan"}>
        {state === "sign-in" ? "Sign in" : "Plan a journey"}
      </Link>
      <Link className="button secondary" href={sampleHref("lisbon")}>Explore a sample</Link>
    </div>
  </div>;
}

/** The most recent trips, shown under the planning form. */
export function TripShelf({ signedOut = false }: { signedOut?: boolean }) {
  // Without a session cookie there are no trips to load, so the signed-out text is in the first paint, not after a request.
  const { state, trips, drafts, retry } = useTripCollection(signedOut);
  // Trips with stops come first, so trips started and never filled do not push the real ones off the shelf.
  const active = trips.filter(trip => !trip.archived).sort((a, b) => Number(a.place_count === 0) - Number(b.place_count === 0));
  const shown = [...drafts.map(draft => ({ draft })), ...active.map(trip => ({ trip }))].slice(0, 6);
  return <section className="tp-shelf" aria-labelledby="shelf-title">
    <div className="tp-shelf-head">
      <h2 id="shelf-title">My trips</h2>
      {shown.length > 0 && <Link className="tp-link-button" href="/trips">All trips <ArrowRight size={15} aria-hidden="true" /></Link>}
    </div>
    {state === "loading" ? <AtlasLoading>Loading your trips…</AtlasLoading> :
      !shown.length ? <EmptyState state={state} onRetry={retry} /> :
      <ul className="library-list" data-layout="grid">{shown.map(item => "draft" in item ?
        <li key={item.draft.id}><DraftCard draft={item.draft} /></li> :
        <li key={item.trip.id}><TripCard trip={item.trip} /></li>)}</ul>}
  </section>;
}

/** The My trips page: filters and trip cards beside a map of their destinations. */
export function TripLibrary() {
  const { state, trips, drafts, retry } = useTripCollection();
  const [mapOpen, setMapOpen] = useState(false);
  const [filter, setFilter] = useState("all");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [sort, setSort] = useState("recent");

  const filtered = filter === "drafts" ? [] : trips.filter(trip => filter === "all" || trip.archived === (filter === "archived"));
  const visibleDrafts = filter === "all" || filter === "drafts" ? drafts : [];
  const points = destinationPoints([...filtered.flatMap(trip => trip.destinations), ...visibleDrafts.flatMap(draft => draft.destinations.map(city => city.name))]);
  if (sort === "date") filtered.sort((a, b) => a.start_date.localeCompare(b.start_date));
  if (sort === "name") filtered.sort((a, b) => a.name.localeCompare(b.name));
  const empty = state !== "ready" || (!trips.length && !drafts.length);
  const unused = trips.filter(trip => !trip.archived && trip.role === "owner" && trip.place_count === 0);
  const [tidy, setTidy] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const [tidied, setTidied] = useState(0);

  async function archiveUnused() {
    setTidy("busy");
    const results = await Promise.allSettled(unused.map(trip =>
      request("/trips/" + trip.id + "/archive", "POST", { revision: trip.revision })));
    const archived = results.filter(result => result.status === "fulfilled").length;
    setTidied(archived);
    setTidy(archived === unused.length ? "done" : "failed");
    retry();
  }

  return <PlannerShell active="trips" className={mapOpen && points.length ? "library-map-open" : ""}
    map={<DestinationMap points={points} label="Saved trip destinations" />}>
    <header className="tp-library-head">
      <div><h1 id="library-title">My trips</h1><p>Your saved journeys and drafts, with their destinations on the map.</p></div>
      <Link className="button primary" href="/plan"><Plus size={17} aria-hidden="true" /> Create a journey</Link>
    </header>
    {!empty && points.length > 0 && <button type="button" className="button secondary library-map-toggle"
      aria-expanded={mapOpen} onClick={() => setMapOpen(value => !value)}>{mapOpen ? "Hide map" : "Show map"}</button>}
    {state === "loading" ? <AtlasLoading>Loading your trips…</AtlasLoading> : empty ? <EmptyState state={state} onRetry={retry} /> : <>
      <div className="library-controls">
        <div className="library-filters" role="group" aria-label="Trip status">
          {[["all", "All trips"], ["active", "Active"], ["archived", "Archived"], ...(drafts.length ? [["drafts", "Drafts"]] : [])].map(([value, label]) =>
            <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
        </div>
        <div className="library-display">
          <label>Sort by <select value={sort} onChange={event => setSort(event.target.value)}>
            <option value="recent">Newest trip dates</option><option value="date">Trip date</option><option value="name">Trip name</option>
          </select></label>
          <div className="atlas-segment" role="group" aria-label="Trip display">
            <button type="button" aria-label="Grid view" title="Grid view" aria-pressed={layout === "grid"} onClick={() => setLayout("grid")}><Grid2X2 size={16} aria-hidden="true" /></button>
            <button type="button" aria-label="List view" title="List view" aria-pressed={layout === "list"} onClick={() => setLayout("list")}><List size={16} aria-hidden="true" /></button>
          </div>
        </div>
      </div>
      {unused.length >= 2 && <div className="library-tidy">
        <p>{unused.length} of your trips have no stops yet.</p>
        <button type="button" className="button secondary" disabled={tidy === "busy"} onClick={archiveUnused}>
          <Archive size={16} aria-hidden="true" /> Archive empty trips</button>
      </div>}
      {(tidy === "done" || tidy === "failed") && <p role="status" className="tp-empty-line">
        {tidied === 1 ? "Archived 1 empty trip." : `Archived ${tidied} empty trips.`} {tidy === "failed" ? "Some could not be archived; try again. " : ""}They are under Archived, where you can restore them.</p>}
      {!filtered.length && !visibleDrafts.length && <p role="status" className="tp-empty-line">No trips match this filter.</p>}
      <ul className="library-list" data-layout={layout}>
        {visibleDrafts.map(draft => <li key={draft.id}><DraftCard draft={draft} /></li>)}
        {filtered.map(trip => <li key={trip.id}><TripCard trip={trip} overview /></li>)}
      </ul>
    </>}
  </PlannerShell>;
}
