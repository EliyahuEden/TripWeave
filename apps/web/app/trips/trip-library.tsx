"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, CalendarDays, MapPin } from "lucide-react";
import { sampleHref, studioHref } from "../journey-routes";
import { PhotoCredit } from "../public-shell";
import { ApiError, dateRange, request, type TripSummary } from "../types";

export function TripLibrary() {
  const [state, setState] = useState<"loading" | "ready" | "sign-in" | "error">("loading");
  const [trips, setTrips] = useState<TripSummary[]>([]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    request<TripSummary[]>("/trips").then(rows => {
      if (active) {
        setTrips(rows);
        setState("ready");
      }
    }, cause => {
      if (active) setState(cause instanceof ApiError && cause.status === 401 ? "sign-in" : "error");
    });
    return () => { active = false; };
  }, [attempt]);

  if (state === "loading") return <p role="status" className="journey-intro">Loading your trips…</p>;
  if (state === "error") return <div className="library-state"><p role="alert">We couldn’t load your trips. Try again.</p>
    <button className="button secondary" onClick={() => { setState("loading"); setAttempt(value => value + 1); }}>Retry</button></div>;
  if (state === "sign-in" || !trips.length) return <div className="library-state">
    <p>{state === "sign-in" ? "Sign in to open your saved itineraries, or start planning a new trip." : "Your saved trips will appear here. Choose your dates and destinations to get started."}</p>
    <div className="journey-actions">
      <Link className="button primary" href={state === "sign-in" ? "/studio?auth=sign-in&next=%2Ftrips" : "/plan"}>
        {state === "sign-in" ? "Sign in" : "Plan a journey"}
      </Link>
      <Link className="button secondary" href={sampleHref("lisbon")}>Explore a sample</Link>
    </div>
  </div>;

  return <>
    <p className="journey-intro">Open a saved itinerary to continue planning.</p>
    <ul className="library-list">{trips.map(trip => {
      const photo = trip.sample && trip.destinations.includes("Lisbon, Portugal") ? "/lisbon.webp" :
        trip.sample && trip.destinations.includes("Chengdu, China") ? "/chengdu.jpg" : null;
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
      </li>;
    })}</ul>
    {trips.some(trip => trip.sample && ["Lisbon, Portugal", "Chengdu, China"].some(city => trip.destinations.includes(city))) && <p className="library-credits">
      {trips.some(trip => trip.sample && trip.destinations.includes("Lisbon, Portugal")) && <><PhotoCredit city="lisbon" />{" "}</>}
      {trips.some(trip => trip.sample && trip.destinations.includes("Chengdu, China")) && <PhotoCredit city="chengdu" />}
    </p>}
  </>;
}
