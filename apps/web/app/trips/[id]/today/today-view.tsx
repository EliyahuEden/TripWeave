"use client";

import Link from "next/link";
import Image from "next/image";
import { AtlasBreadcrumb, AtlasPage, atlasCity } from "../../../atlas-shell";
import { PhotoCredit } from "../../../public-shell";
import { useEffect, useState } from "react";
import { studioHref, tripReturn } from "../../../journey-routes";
import { TripMode } from "../../../trip-mode";
import { ApiError, request, tripDays, type Trip } from "../../../types";

export function TodayView({ id, day }: { id: string; day?: string }) {
  const [trip, setTrip] = useState<Trip>();
  const [failure, setFailure] = useState<"auth" | "access" | "offline">();
  const [retry, setRetry] = useState(0);
  const [storageFailed, setStorageFailed] = useState(false);
  const [readyRevision, setReadyRevision] = useState<number>();
  const [online, setOnline] = useState(true);

  useEffect(() => {
    // Production only: in development the app's files change on every edit, so a kept copy would go stale.
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator)
      navigator.serviceWorker.register("/trip-mode-sw.js").catch(() => { /* trip mode still works online */ });
    const storage = (event: MessageEvent) => { if (event.data === "offline-unavailable") setStorageFailed(true); };
    navigator.serviceWorker?.addEventListener("message", storage);
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { navigator.serviceWorker?.removeEventListener("message", storage); window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);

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

  const revision = trip?.revision;
  useEffect(() => {
    if (revision == null || !online || !navigator.onLine || process.env.NODE_ENV !== "production") return;
    let active = true;
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => { if (active) setStorageFailed(true); }, 30000);
    channel.port1.onmessage = event => {
      if (!active) return;
      clearTimeout(timer);
      setStorageFailed(!event.data);
      if (event.data) setReadyRevision(revision);
    };
    if ("serviceWorker" in navigator) void navigator.serviceWorker.ready.then(registration => {
      if (!active) return;
      const assets = performance.getEntriesByType("resource").map(entry => entry.name)
        .filter(path => path.startsWith(location.origin + "/_next/static/"));
      registration.active?.postMessage({ type: "warm-trip", revision, assets }, [channel.port2]);
    }).catch(() => { if (active) setStorageFailed(true); });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reports whether this browser can store the offline copy; unknown until it is asked
    else setStorageFailed(true);
    return () => { active = false; clearTimeout(timer); channel.port1.close(); };
  }, [revision, online, id]);

  const returnPath = tripReturn("/trips/" + encodeURIComponent(id) + "/today" + (day ? "?day=" + encodeURIComponent(day) : ""));
  if (!trip) return <AtlasPage active="today">
    <div className="today-view">
    <h1>Trip mode</h1>
    {failure === "auth" && <Link className="button primary" href={"/studio?auth=sign-in&next=" + encodeURIComponent(returnPath ?? "/trips")}>Sign in to open trip mode</Link>}
    {failure === "access" && <p role="alert">This trip is unavailable. Check your access under My trips.</p>}
    {failure === "offline" && <div className="journey-actions">
      <p role="alert">Could not load the trip. Reconnect to prepare offline access or open your downloaded itinerary.</p>
      <button className="button secondary" onClick={() => { setFailure(undefined); setRetry(value => value + 1); }}>Retry</button>
    </div>}
    {!failure && <p role="status">Loading your itinerary…</p>}
    </div>
  </AtlasPage>;

  const selected = day && tripDays(trip).includes(day) ? day : trip.start_date;
  const city = atlasCity(trip.destinations);
  return <AtlasPage active="today" tripId={trip.id} canManage={trip.role !== "viewer"}>
    <div className="today-view">
    <AtlasBreadcrumb tripName={trip.name}>Trip mode</AtlasBreadcrumb>
    {online && !storageFailed && process.env.NODE_ENV === "production" && <p className="atlas-muted" role="status">
      {readyRevision === revision ? "Itinerary ready offline" : "Preparing offline access…"} · <a href="#travel-offline">Download a copy</a>
    </p>}
    {storageFailed && <p role="alert">Offline saving failed. Download a copy before you go.</p>}
    {!online && <p className="today-offline" role="status">You are offline. This is the copy saved on this device the last time trip mode was opened, so recent changes may be missing.</p>}
    <div className={"atlas-trip-header today-view-header" + (city ? " with-photo" : "")}>
      {city && <Image src={city === "lisbon" ? "/lisbon.webp" : "/chengdu.jpg"} alt="" fill sizes="(max-width: 720px) 100vw, 760px" />}
      <div><h1>{trip.name}</h1><p>Trip mode · {trip.destinations.join(" · ")}</p></div>
      <Link className="button secondary" href={studioHref(id, selected)}>Open planning studio</Link>
    </div>
    <TripMode trip={trip} selectedDay={selected} initialDay={day && day === selected ? day : undefined} standalone
      onTrip={online ? setTrip : undefined} />
    {city && <p className="library-credits"><PhotoCredit city={city} /></p>}
    </div>
  </AtlasPage>;
}
