"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight, CalendarDays, Compass, MapPin, Ticket } from "lucide-react";
import { useEffect, useState } from "react";
import { Alternatives, supportsStarter } from "../../../trip-alternatives";
import { SavedDayOptions } from "../../../saved-day-options";
import { placePhoto } from "../../../place-photography";
import { AtlasLoading } from "../../../atlas-feedback";
import { AtlasBreadcrumb, AtlasPage, atlasCity } from "../../../atlas-shell";
import { CollaborationPanel } from "../../../collaboration";
import { GroupPlanning } from "../../../group-planning";
import { IntercityRoute } from "../../../intercity-route";
import { ItineraryVersions } from "../../../itinerary-versions";
import { JourneyTransfers } from "../../../journey-transfers";
import { JourneyDetails } from "../../../journey-details";
import { studioHref, type TripViewName } from "../../../journey-routes";
import { PhotoCredit } from "../../../public-shell";
import { SampleDates } from "../../../sample-dates";
import { TripPlanning } from "../../../trip-planning";
import { TripStages } from "../../../trip-stages";
import { TripBudget } from "../../../trip-budget";
import { ApiError, dateLabel, dateRange, request, tripDays, type Commitment, type Trip } from "../../../types";

const sections = {
  overview: ["Trip overview", "See what’s planned and pick up where you left off."],
  stages: ["Route & stages", "Set which destination each date belongs to and mark travel or rest days."],
  planning: ["Schedule review", "Review itinerary suggestions, evidence and the planning trace."],
  alternatives: ["Trip alternatives", "Compare the visits and tradeoffs in each available plan."],
  conflicts: ["Schedule check", "Find timing conflicts and review possible fixes."],
  commitments: ["Commitments", "Keep track of the transfers and reservations you’ve already arranged."],
  sharing: ["People & sharing", "Manage access and share a read-only snapshot."],
  history: ["Trip history", "Review revisions and see who changed your itinerary."],
  budget: ["Budget", "Track expenses against a target in one currency."],
};

export function TripDashboard({ id, view }: { id: string; view: TripViewName }) {
  const [trip, setTrip] = useState<Trip>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [signIn, setSignIn] = useState(false);
  const [count, setCount] = useState<number>();
  useEffect(() => {
    let current = true;
    request<Trip>("/trips/" + id).then(value => { if (current) setTrip(value); }, cause => {
      if (!current) return;
      setSignIn(cause instanceof ApiError && cause.status === 401);
      setFailure(cause instanceof Error ? cause.message : "Could not open the trip.");
    });
    if (view === "overview") request<{ items: Commitment[] }>("/trips/" + id + "/commitments").then(
      result => { if (current) setCount(result.items.length); }, () => { /* Keep the count hidden if unavailable. */ },
    );
    return () => { current = false; };
  }, [id, view]);

  const [title, intro] = sections[view];
  const canManage = Boolean(trip && trip.role !== "viewer");
  const canCompareStops = trip && canManage && !trip.archived && trip.activities.length > 0;
  const canCompareCities = trip && trip.destinations.length > 1 &&
    new Set(trip.destinations.map(city => city.toLowerCase())).size === trip.destinations.length;
  const hasStarter = trip && supportsStarter(trip);
  const blocked = (view === "budget" || view === "history") && !canManage;
  const next = "/trips/" + id + "/" + view;
  // Only the overview gets the city photo; tool pages are work screens and start with a short title bar.
  const city = trip && view === "overview" ? atlasCity(trip.destinations) : null;
  return <AtlasPage active={view} tripId={trip?.id} canManage={canManage}>
    <AtlasBreadcrumb tripName={trip?.name}>{title}</AtlasBreadcrumb>
    {!trip ? <div className="atlas-panel">
      {failure ? <><p role="alert">{failure}</p>{signIn && <Link className="button primary"
        href={"/sign-in?next=" + encodeURIComponent(next)}>Sign in</Link>}</> : <AtlasLoading>Loading your trip…</AtlasLoading>}
    </div> : <>
      <header className={"atlas-trip-header" + (city ? " with-photo" : "") + (view === "overview" ? "" : " tool-header")}>
        {city && <Image src={city === "lisbon" ? "/lisbon.webp" : "/chengdu.jpg"} alt="" fill sizes="(max-width: 780px) 100vw, 1000px" />}
        <div>
          <h1 className={view === "overview" && trip.name.length > 42 ? "long-trip-name" : undefined}>{view === "overview" ? trip.name : title}</h1>
          {view === "overview" && trip.name.length > 42 && <details className="trip-full-name"><summary>Full trip name</summary>{trip.name}</details>}
          <p>{view === "overview" ? intro : trip.name}</p>
          <ul className="atlas-trip-meta">
            <li><CalendarDays size={16} aria-hidden="true" />{dateRange(trip)}{trip.placeholder_dates && <> <SampleDates /></>}</li>
            <li><MapPin size={16} aria-hidden="true" />{trip.destinations.join(" · ")}</li>
          </ul>
        </div>
        <div className="journey-actions"><Link className="button primary" href={studioHref(id)}>Open studio <ArrowRight size={16} aria-hidden="true" /></Link>
          {view === "overview" && <Link className="button secondary" href={`/trips/${id}/sharing`}>People &amp; sharing</Link>}</div>
      </header>
      {view !== "overview" && <p className="atlas-page-intro">{intro}</p>}
      {blocked ? <div className="atlas-panel"><p>Editor access is required for this page.</p></div> : <>
        {view === "overview" && <>
          <dl className="atlas-metrics">
            <div><CalendarDays size={20} /><dt>Trip days</dt><dd>{tripDays(trip).length}</dd></div>
            <div><Compass size={20} /><dt>Saved activities</dt><dd>{trip.activities.length}</dd></div>
            <div><MapPin size={20} /><dt>Destinations</dt><dd>{trip.destinations.length}</dd></div>
            {count !== undefined && <div><Ticket size={20} /><dt>Fixed commitments</dt><dd>{count}</dd></div>}
          </dl>
          <section className="atlas-panel" aria-labelledby="at-a-glance">
            <h2 id="at-a-glance">Itinerary at a glance</h2>
            <ul className="overview-days">{tripDays(trip).map((day, index) => {
              const activities = trip.activities.filter(item => item.day === day);
              const stage = trip.stages.find(item => day >= item.start_date && day <= item.end_date);
              const picture = activities.find(item => item.place.source === "sample" && placePhoto(item.place.name));
              return <li key={day}><Link href={studioHref(id, day)}>
                {picture && <Image src={placePhoto(picture.place.name)!.src} width={225} height={85} alt="" className="overview-photo" />}
                <small>Day {index + 1}{stage && " / " + stage.destination}{stage?.kind === "travel" ? " / Travel" : stage?.kind === "rest" ? " / Rest" : ""}</small>
                <strong>{dateLabel(day, { weekday: "long", month: "short", day: "numeric" })}</strong>
                <span>{activities.map(item => item.place.name).join(" · ") || "No activities planned"}</span>
                <ArrowRight size={17} aria-hidden="true" />
              </Link></li>;
            })}</ul>
          </section>
          <details className="atlas-panel"><summary>Route &amp; stages</summary><TripStages trip={trip} onTrip={setTrip} />
            {canCompareCities && <Link href={`/trips/${id}/stages`}>Compare city order and transfers</Link>}</details>
          {canManage && <details className="atlas-panel"><summary>Budget</summary><TripBudget trip={trip} /></details>}
        </>}
        {view === "alternatives" && <>
          {canCompareStops && <SavedDayOptions key={trip.id} trip={trip} onTrip={setTrip} />}
          {hasStarter && <Alternatives trip={trip} onTrip={setTrip} />}
          {!hasStarter && canCompareCities && <IntercityRoute trip={trip} onTrip={setTrip} />}
          {!canCompareStops && !hasStarter && !canCompareCities && <section className="atlas-panel atlas-empty">
            <Compass aria-hidden="true" /><h2>Plan comparisons</h2><p>Editors can add flexible visits in the studio and compare schedules here. Multi-city trips can also compare city orders using saved travel estimates.</p>
            <Link className="button secondary" href={studioHref(id)}>View your itinerary</Link>
          </section>}
        </>}
        {view === "history" && <ItineraryVersions trip={trip} onTrip={setTrip} />}
        {(view === "commitments" || view === "history") && <section className="atlas-panel">
          <JourneyDetails trip={trip} editable={canManage && !trip.archived} onTrip={setTrip} onBusy={setBusy} view={view} headingLevel={2} />
        </section>}
        {view === "sharing" && <>
          {trip.role === "owner" && <section className="atlas-panel">
            <CollaborationPanel showCover headingLevel={2} trip={trip} busy={busy} onBusy={setBusy} refreshTrip={setTrip} />
          </section>}
          <GroupPlanning key={trip.id} trip={trip} onTrip={setTrip} />
        </>}
        {(view === "planning" || view === "conflicts") && <TripPlanning trip={trip} onTrip={setTrip} view={view} />}
        {view === "stages" && <>
          {canCompareCities && <IntercityRoute trip={trip} onTrip={setTrip} />}
          <TripStages trip={trip} onTrip={setTrip} />
          <JourneyTransfers trip={trip} />
        </>}
        {view === "budget" && <TripBudget trip={trip} />}
      </>}
      {city && <p className="library-credits"><PhotoCredit city={city} /></p>}
    </>}
  </AtlasPage>;
}
