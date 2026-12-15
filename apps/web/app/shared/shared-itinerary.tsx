"use client";

import Link from "next/link";
import { CalendarDays, Globe2, MapPin } from "lucide-react";
import { useEffect, useState } from "react";
import { LinkShell, linkToken, watchLinkChange } from "../link-shell";
import { ApiError, dateLabel, dateRange, request, tripDays } from "../types";
import { SampleDates } from "../sample-dates";

type Snapshot = {
  name: string; destinations: string[]; start_date: string; end_date: string; timezone: string; published_at: string;
  day_timezones?: Record<string, string>;
  placeholder_dates?: boolean;
  activities: { day: string; name: string; category: string; duration_minutes: number; start_time: string | null; unresolved_start?: boolean }[];
};

export function SharedItinerary() {
  const [trip, setTrip] = useState<Snapshot | null>(null);
  const [day, setDay] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    const stopWatching = watchLinkChange();
    const token = linkToken();
    if (!token) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reads browser-only state after mount, so the server and first client render match
      setLoading(false);
      return stopWatching;
    }
    request<Snapshot>("/shared-itinerary", "POST", { token }).then(
      result => { if (live) { setTrip(result); setDay(result.start_date); setLoading(false); } },
      cause => { if (live) { setError(cause instanceof ApiError && cause.status === 404 ? "" :
        "Could not load the itinerary. Refresh to try again."); setLoading(false); } },
    );
    return () => { live = false; stopWatching(); };
  }, []);

  if (!trip) return <LinkShell><section className="link-card" aria-labelledby="shared-title">
    <h1 id="shared-title">Shared itinerary</h1>
    {loading ? <p role="status">Loading itinerary…</p> :
      <p role={error ? "alert" : undefined}>{error || "This itinerary link is unavailable. Ask the trip owner for an updated link."}</p>}
    {!loading && <Link className="button secondary" href="/">Open TripWeave</Link>}
  </section></LinkShell>;

  const activities = trip.activities.filter(row => row.day === day);
  return <LinkShell>
    <div className="workbench-line"><span>Shared itinerary</span><span>Read-only snapshot</span></div>
    <section className="trip-banner" aria-labelledby="shared-title">
      <div className="banner-content">
        <span className="destination"><MapPin size={16} />{trip.destinations.join(" · ")}</span>
        <h1 id="shared-title">{trip.name}</h1>
        <div className="trip-meta"><span><CalendarDays size={16} />{dateRange(trip)}{trip.placeholder_dates && <> <SampleDates /></>}</span>
          <span><Globe2 size={16} />{trip.timezone}</span></div>
      </div>
    </section>
    <nav className="days" aria-label="Trip days">{tripDays(trip).map((value, index) =>
      <button type="button" key={value} aria-pressed={day === value} onClick={() => setDay(value)}>
        <span>Day {index + 1}</span><small>{dateLabel(value, { weekday: "short", month: "short", day: "numeric" })}</small>
      </button>)}</nav>
    <section className="timeline-panel" aria-labelledby="shared-day">
      <div className="panel-heading"><div><h2 id="shared-day">{dateLabel(day, { weekday: "long", month: "long", day: "numeric" })}</h2>
        <p>{activities.length} {activities.length === 1 ? "activity" : "activities"}</p></div></div>
      {!!activities.length ? <ol className="timeline shared-timeline">{activities.map((row, index) => <li key={index}>
        <span>{row.start_time?.slice(0, 5) ?? "Any time"}</span>
        <span><strong>{row.name}</strong><small>{row.category} · {row.duration_minutes} min{row.unresolved_start && " · Check local start time"}</small>
          <a className="shared-map-link" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(row.name + " " + (trip.destinations[0] ?? ""))}`}
            target="_blank" rel="noreferrer" aria-label={`Find ${row.name} on Google Maps, opens in a new tab`}>Find on Google Maps</a></span>
      </li>)}</ol> : <div className="empty-day"><strong>No activities planned</strong></div>}
    </section>
    <p className="shared-cta">Like this plan? <Link className="button primary" href="/plan">Plan your own trip</Link></p>
    <footer className="studio-footer"><span>Published {new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(trip.published_at))}</span>
      <span>Times shown in {trip.day_timezones?.[day] ?? trip.timezone}</span></footer>
  </LinkShell>;
}
