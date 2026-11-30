"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { studioHref, tripReturn } from "../../../journey-routes";
import { TripMode } from "../../../trip-mode";
import { ApiError, request, tripDays, type Trip } from "../../../types";

export function TodayView({ id, day }: { id: string; day?: string }) {
  const [trip, setTrip] = useState<Trip>();
  const [failure, setFailure] = useState<"auth" | "access" | "offline">();
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    request<Trip>("/trips/" + encodeURIComponent(id)).then(value => {
      if (active) setTrip(value);
    }, cause => {
      if (!active) return;
      setFailure(cause instanceof ApiError && cause.status === 401 ? "auth" :
        cause instanceof ApiError && [403, 404].includes(cause.status) ? "access" : "offline");
    });
    return () => { active = false; };
  }, [id, retry]);

  const returnPath = tripReturn("/trips/" + encodeURIComponent(id) + "/today" + (day ? "?day=" + encodeURIComponent(day) : ""));
  if (!trip) return <>
    <h1>Trip mode</h1>
    {failure === "auth" && <Link className="button primary" href={"/studio?auth=sign-in&next=" + encodeURIComponent(returnPath ?? "/trips")}>Sign in to open trip mode</Link>}
    {failure === "access" && <p role="alert">This trip is unavailable. Check your access under My trips.</p>}
    {failure === "offline" && <div className="journey-actions">
      <p role="alert">Could not load the live trip. If you downloaded an itinerary, open the saved file.</p>
      <button className="button secondary" onClick={() => { setFailure(undefined); setRetry(value => value + 1); }}>Retry</button>
    </div>}
    {!failure && <p role="status">Loading your itinerary…</p>}
  </>;

  const selected = day && tripDays(trip).includes(day) ? day : trip.start_date;
  return <>
    <div className="today-view-header">
      <div><h1>{trip.name}</h1><p className="journey-intro">Trip mode · {trip.destinations.join(" · ")}</p></div>
      <Link className="button secondary" href={studioHref(id, selected)}>Open planning studio</Link>
    </div>
    <TripMode trip={trip} selectedDay={selected} standalone />
  </>;
}
