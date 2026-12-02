"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, CalendarDays, Grid2X2, List, MapPin } from "lucide-react";
import { AtlasLoading } from "../atlas-feedback";
import { atlasCity } from "../atlas-shell";
import { sampleHref, studioHref } from "../journey-routes";
import { PhotoCredit } from "../public-shell";
import { ApiError, dateRange, request, type JourneyDraft, type TripSummary } from "../types";

export function TripLibrary() {
  const [state, setState] = useState<"loading" | "ready" | "sign-in" | "error">("loading");
  const [trips, setTrips] = useState<TripSummary[]>([]);
  const [drafts, setDrafts] = useState<JourneyDraft[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState("all");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [sort, setSort] = useState("recent");
  useEffect(() => {
    let active = true;
    request<TripSummary[]>("/trips").then(rows => {
      if (active) {
        setTrips(rows);
        setState("ready");
        request<JourneyDraft[]>("/journey-drafts").then(value => { if (active) setDrafts(value); }, () => {});
      }
    }, cause => {
      if (active) setState(cause instanceof ApiError && cause.status === 401 ? "sign-in" : "error");
    });
    return () => { active = false; };
  }, [attempt]);

  if (state === "loading") return <AtlasLoading>Loading your trips…</AtlasLoading>;
  if (state === "error") return <div className="library-state"><p role="alert">We couldn’t load your trips. Try again.</p>
    <button className="button secondary" onClick={() => { setState("loading"); setAttempt(value => value + 1); }}>Retry</button></div>;
  if (state === "sign-in" || (!trips.length && !drafts.length)) return <div className="library-state">
    <p>{state === "sign-in" ? "Sign in to open your saved itineraries, or start planning a new trip." : "Your saved trips will appear here. Choose your dates and destinations to get started."}</p>
    <div className="journey-actions">
      <Link className="button primary" href={state === "sign-in" ? "/studio?auth=sign-in&next=%2Ftrips" : "/plan"}>
        {state === "sign-in" ? "Sign in" : "Plan a journey"}
      </Link>
      <Link className="button secondary" href={sampleHref("lisbon")}>Explore a sample</Link>
    </div>
  </div>;

  const filtered = filter === "drafts" ? [] : trips.filter(trip => filter === "all" || trip.archived === (filter === "archived"));
  const visibleDrafts = filter === "all" || filter === "drafts" ? drafts : [];
  if (sort === "date") filtered.sort((a, b) => a.start_date.localeCompare(b.start_date));
  if (sort === "name") filtered.sort((a, b) => a.name.localeCompare(b.name));

  return <>
    <div className="library-controls">
      <div className="library-filters" role="group" aria-label="Trip status">
        {[["all", "All trips"], ["active", "Active"], ["archived", "Archived"], ...(drafts.length ? [["drafts", "Drafts"]] : [])].map(([value, label]) =>
          <button type="button" className="button secondary" key={value} aria-pressed={filter === value}
            onClick={() => setFilter(value)}>{label}</button>)}
      </div>
      <div className="library-display"><label>Sort by <select value={sort} onChange={event => setSort(event.target.value)}>
        <option value="recent">Newest trip dates</option><option value="date">Trip date</option><option value="name">Trip name</option>
      </select></label>
        <div className="atlas-segment" role="group" aria-label="Trip display">
          <button aria-label="Grid view" aria-pressed={layout === "grid"} onClick={() => setLayout("grid")}><Grid2X2 size={17} /></button>
          <button aria-label="List view" aria-pressed={layout === "list"} onClick={() => setLayout("list")}><List size={17} /></button>
        </div>
      </div>
    </div>
    {!filtered.length && !visibleDrafts.length && <p role="status">No trips match this filter.</p>}
    <ul className="library-list" data-layout={layout}>{visibleDrafts.map(draft => <li key={draft.id}>
      <Link className="library-trip" href={studioHref(draft.id)}>
        <div className="library-art"><MapPin size={40} strokeWidth={1.2} aria-hidden="true" /></div>
        <div className="library-trip-content"><span className="library-role">Draft</span><h2>{draft.name}</h2>
          <p>{draft.destinations.map(city => city.name).join(" · ")}</p>
          <div><span><CalendarDays size={15} aria-hidden="true" /> {draft.destinations.reduce((total, city) => total + city.days, 0)} days · Dates open</span><ArrowUpRight size={20} aria-hidden="true" /></div>
        </div>
      </Link>
    </li>)}{filtered.map(trip => {
      const city = atlasCity(trip.destinations);
      const photo = city === "lisbon" ? "/lisbon.webp" : city === "chengdu" ? "/chengdu.jpg" : null;
      return <li key={trip.id}>
        <Link className="library-trip" href={studioHref(trip.id)}>
          <div className="library-art">{photo ? <Image src={photo} alt="" fill sizes="(max-width: 700px) 100vw, 420px" /> :
            <MapPin size={40} strokeWidth={1.2} aria-hidden="true" />}</div>
          <div className="library-trip-content">
            <span className="library-role">{trip.archived ? "Archived" : trip.role === "viewer" ? "View only" : trip.role === "editor" ? "Shared trip" : "Your trip"}</span>
            <h2>{trip.name}</h2>
            <p>{trip.destinations.join(" · ")}</p>
            <div><span><CalendarDays size={15} aria-hidden="true" /> {dateRange(trip)}</span><ArrowUpRight size={20} aria-hidden="true" /></div>
          </div>
        </Link>
        <Link className="library-overview" href={"/trips/" + trip.id + "/overview"}>Trip overview <ArrowUpRight size={15} aria-hidden="true" /></Link>
      </li>;
    })}</ul>
    {filtered.some(trip => atlasCity(trip.destinations) === "chengdu") && <p className="library-credits"><PhotoCredit city="chengdu" /></p>}
  </>;
}
