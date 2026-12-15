"use client";

import {
  ArrowDown, ArrowLeftRight, ArrowUp, Car, Copy, Footprints, GripVertical, LockKeyhole, MoreHorizontal, Pencil, TrainFront,
  Trash2, Utensils,
} from "lucide-react";
import { useState, type DragEvent, type MutableRefObject } from "react";
import { PlaceArea } from "./place-area";
import { categoryIcons } from "./planner-theme";
import { StopPhoto, StopPhotoCredit } from "./stop-photo";
import type { DayTravelLeg } from "./studio-map";
import type { StopContext } from "./trip-assistant";
import { placePriceLevels, type Activity, type DayCheck, type PlanningEvidence, type RouteLeg, type RouteStep, type Trip } from "./types";
import { distanceLabel, durationLabel, walkEstimate } from "./walk-estimate";

/** What a stop card can ask the studio to do. */
export type StopActions = {
  select: (id: string | null) => void;
  clear: () => void;
  edit: (activity: Activity) => void;
  update: (method: string, suffix: string, data: object, message: string, after?: (value: Trip) => void) => unknown;
  moveTo: (id: string, date: string, position: number) => void;
  ask: (text: string, context?: StopContext) => void;
  drop: (event: DragEvent, date: string, position: number) => void;
  dragStart: (id: string) => void;
  dragEnd: () => void;
};

/** One stop of the studio's day timeline: the travel leg from the stop before, the card, and its details when open. */
export function StudioStop({ activity, index, activities, leg, routedSource, hours, active, day, dayIndex, dates, trip,
  canEdit, timelineEditable, busy, aiReady, preview, timelinePreview, dragId, actions, checks }: {
  activity: Activity; index: number; activities: Activity[]; leg?: DayTravelLeg; routedSource: string;
  hours?: PlanningEvidence["hours"][number]; active: boolean; day: string; dayIndex: number; dates: string[]; trip: Trip;
  canEdit: boolean; timelineEditable: boolean; busy: boolean; aiReady: boolean; preview: boolean; timelinePreview: boolean;
  dragId: MutableRefObject<string | null>; actions: StopActions; checks: DayCheck[];
}) {
  const Icon = categoryIcons[activity.place.category];
  const transit = leg?.estimate;
  const real = leg?.routed;
  const rough = index > 0 && !transit ? walkEstimate(activities[index - 1].place, activity.place) : null;
  // A routed time beats the straight-line guess: say nothing when it fits, and quote it when it does not.
  const transfer = checks.find(item => item.kind === "transfer" && item.other_id === activities[index - 1]?.id);
  const routedFits = Boolean(real && transfer?.gap_minutes != null && real.minutes <= transfer.gap_minutes);
  const meal = checks.find(item => item.kind === "second_meal");
  return <li key={activity.id} data-active={active} data-stop={activity.id}
    onDragOver={event => { if (canEdit && dragId.current) event.preventDefault(); }}
    onDrop={event => { if (canEdit) actions.drop(event, day, activity.position); }}>
    {index > 0 && (real ? <RoutedLeg leg={real} source={routedSource} from={activities[index - 1].place} to={activity.place} /> :
      <div className="studio-transit tp-leg"><Footprints size={14} aria-hidden="true" />
      <span>{transit ? <>{transit.minutes} min · {transit.status === "stale" ? "Stale estimate" : "Estimated from previous stop"}<small>{transit.source}</small></> :
        rough ? <>About {rough.minutes} min walk · {distanceLabel(rough.meters)}<small title="Straight-line distance with a detour allowance">estimate</small></> : "Travel time unknown"}</span>
    </div>)}
    {transfer && !routedFits && <p className="tp-stop-check" data-kind="transfer">{real
      ? `${transfer.gap_minutes} min free for a ${durationLabel(real.minutes)} trip (${routedSource}). Start later or pick somewhere closer.`
      : transfer.message}</p>}
    <div className="activity-row tp-stop">
      <span className="activity-number tp-stop-index" aria-hidden="true">{activity.position + 1}</span>
      <div className="tp-stop-card">
        <button type="button" className="activity-select" aria-expanded={active} aria-describedby="stop-keys"
          onClick={() => actions.select(active ? null : activity.id)}>
          <StopPhoto activity={activity} icon={<Icon size={22} />} />
          <span className="activity-label"><strong>{activity.place.name}</strong>
            <PlaceArea activity={activity} className="tp-stop-area" />
            <small className="activity-time"><span className="tp-stop-clock">{activity.start_time?.slice(0, 5) || "Any time"}</span>
              {activity.locked && <LockKeyhole size={12} aria-label="Locked start" />}<span aria-hidden="true">·</span>{activity.place.category}</small>
            <small>Suggested visit: {durationLabel(activity.duration_minutes)}</small>
            {hours?.status === "estimated" && <small className="tp-stop-hours">{hours.opens_at === null ? "Closed (estimate)" :
              `Open ${hours.opens_at.slice(0, 5)}–${hours.closes_at?.slice(0, 5)} (estimate)`}</small>}
            {hours?.status !== "estimated" && activity.place.typical_hours &&
              <small className="tp-stop-hours">Typical hours: {activity.place.typical_hours} · Google Maps</small>}
            {activity.place.price_level !== undefined && activity.place.price_level !== null &&
              <small>Price level: {placePriceLevels[activity.place.price_level]} · Google Maps</small>}
          </span>
          <MoreHorizontal size={18} className="row-chevron" aria-hidden="true" />
        </button>
        <StopPhotoCredit activity={activity} onPhoto />
        {timelineEditable && <span className="drag-handle" draggable={canEdit} aria-hidden="true"
          onDragStart={event => {
            actions.dragStart(activity.id);
            event.dataTransfer.setData("text/plain", activity.id);
            event.dataTransfer.effectAllowed = "move";
          }} onDragEnd={() => actions.dragEnd()}>
          <GripVertical size={16} />
        </span>}
      </div>
    </div>
    {meal && <div className="tp-stop-check" data-kind="meal"><p>{meal.message}</p>
      {timelineEditable && aiReady && !activity.locked && <button type="button" className="button quiet" disabled={busy}
        onClick={() => actions.ask(`Find alternatives to ${activity.place.name} on day ${dayIndex + 1}.`,
          { intent: "alternatives", activity_id: activity.id })}><ArrowLeftRight size={14} aria-hidden="true" /> Find something else</button>}
    </div>}
    {active && <div className="activity-detail">
      {activity.notes && <p>{activity.notes}</p>}
      {!preview && !timelinePreview && activity.start_time && !trip.activity_starts[activity.id] &&
        <p>Check local start time before traveling.</p>}
      <small>{activity.place.source === "sample" ? "Sample place" : activity.place.provider_place_id ? "Place from Google Maps" : "Manual entry"}{activity.place.hours_status === "estimated" ? " · Estimated hours" :
        activity.place.hours_status === "stale" ? " · Hours estimate is stale" : activity.place.typical_hours ? "" : " · Opening hours unknown"}</small>
      {hours?.status === "estimated" && <small>{hours.opens_at === null ? "Estimated closed" :
        `Estimated opening ${hours.opens_at.slice(0, 5)}–${hours.closes_at?.slice(0, 5)}`} · {hours.source}</small>}
      {activity.place.provider_place_id && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(activity.place.name)}&query_place_id=${encodeURIComponent(activity.place.provider_place_id)}`}
        target="_blank" rel="noreferrer">Check hours and admission on Google Maps</a>}
      {timelineEditable && aiReady && <div className="activity-actions tp-stop-ai" role="group" aria-label="AI suggestions for this stop">
        {activity.place.latitude !== null && activity.place.longitude !== null &&
          <button type="button" className="button quiet" disabled={busy} onClick={() => actions.ask(
            `Find food nearby for ${activity.place.name} on day ${dayIndex + 1}.`, { intent: "nearby_food", activity_id: activity.id },
          )}><Utensils size={14} aria-hidden="true" /> Find food nearby</button>}
        {!activity.locked &&
          <button type="button" className="button quiet" disabled={busy} onClick={() => actions.ask(
            `Find alternatives to ${activity.place.name} on day ${dayIndex + 1}.`, { intent: "alternatives", activity_id: activity.id },
          )}><ArrowLeftRight size={14} aria-hidden="true" /> Find alternatives</button>}
      </div>}
      {timelineEditable && <div className="activity-actions">
        <button type="button" className="button quiet" onClick={() => actions.edit(activity)} disabled={busy}><Pencil size={14} /> Edit</button>
        <button type="button" className="icon-button" aria-label="Duplicate activity" disabled={busy} onClick={() => {
          const { name, category, latitude, longitude } = activity.place;
          actions.update("POST", "", { day, duration_minutes: activity.duration_minutes, notes: activity.notes,
            place: { name, category, latitude, longitude } }, "Activity duplicated", saved => {
            const duplicate = saved.activities.filter(item => item.day === day).at(-1);
            if (duplicate) actions.select(duplicate.id);
          });
        }}><Copy size={15} aria-hidden="true" /></button>
        <button type="button" className="icon-button" aria-label="Move activity up" disabled={busy || activity.position === 0}
          onClick={() => actions.moveTo(activity.id, day, activity.position - 1)}><ArrowUp size={16} /></button>
        <button type="button" className="icon-button" aria-label="Move activity down" disabled={busy || activity.position === activities.length - 1}
          onClick={() => actions.moveTo(activity.id, day, activity.position + 1)}><ArrowDown size={16} /></button>
        <select aria-label="Move activity to another day" value="" disabled={busy || activity.locked || dates.length < 2}
          onChange={event => actions.moveTo(activity.id, event.target.value, trip.activities.filter(item => item.day === event.target.value).length)}>
          <option value="" disabled>Move to day…</option>
          {dates.map((date, index) => date === day ? null : <option key={date} value={date}>Day {index + 1}</option>)}
        </select>
        <button type="button" className="icon-button danger" aria-label="Remove activity" disabled={busy || activity.locked}
          onClick={() => actions.update("DELETE", "/" + activity.id, {}, "Activity removed", () => actions.clear())}><Trash2 size={16} /></button>
      </div>}
    </div>}
  </li>;
}

const legModes = {
  walk: { Icon: Footprints, label: "walk" },
  transit: { Icon: TrainFront, label: "by transit" },
  drive: { Icon: Car, label: "drive" },
} as const;

/** One leg between stops with a routed travel time, its lines, and a link to step-by-step directions. */
// A browser key restricted to the Maps Embed API (free to use). Without one, a leg links out to Google Maps instead.
const EMBED_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY;
const EMBED_MODES = { walk: "walking", transit: "transit", drive: "driving" } as const;
type Located = { latitude: number | null; longitude: number | null };

function rideLabel(step: RouteStep) {
  return [step.line ?? "Transit", step.board && `from ${step.board}`, step.alight && `to ${step.alight}`,
    step.stops ? `${step.stops} ${step.stops === 1 ? "stop" : "stops"}` : "", step.headsign && `towards ${step.headsign}`].filter(Boolean).join(" ");
}

function RoutedLeg({ leg, source, from, to }: { leg: RouteLeg; source: string; from: Located; to: Located }) {
  const { Icon, label } = legModes[leg.mode];
  const [showMap, setShowMap] = useState(false);
  const placed = from.latitude != null && from.longitude != null && to.latitude != null && to.longitude != null;
  const embed = EMBED_KEY && placed ? `https://www.google.com/maps/embed/v1/directions?key=${encodeURIComponent(EMBED_KEY)}` +
    `&origin=${from.latitude},${from.longitude}&destination=${to.latitude},${to.longitude}&mode=${EMBED_MODES[leg.mode]}` : null;
  return <div className="studio-transit tp-leg" data-mode={leg.mode}><Icon size={14} aria-hidden="true" />
    <span><span className="tp-leg-main"><strong>{durationLabel(leg.minutes)}</strong> {label} · {distanceLabel(leg.meters)}</span>
      {leg.lines.length > 0 && <span className="tp-leg-lines">{leg.lines.join(", ")}</span>}
      <small title={leg.typical ? "Timetables for this date are not published yet, so this uses the same weekday and time in a week with timetables." : undefined}>
        {source}{leg.typical ? " · typical timetable" : ""}</small></span>
    <a className="tp-leg-directions" href={leg.directions_url} target="_blank" rel="noreferrer" tabIndex={-1} data-card-link>Directions</a>
    {leg.mode === "transit" && (leg.steps?.length ?? 0) > 0 && <ol className="tp-leg-steps" aria-label="Transit steps">
      {leg.steps!.map((step, index) => <li key={index} data-mode={step.mode}>
        {step.mode === "walk" ? `Walk ${durationLabel(step.minutes)}` : <>{step.departs && <time>{step.departs}</time>} {rideLabel(step)} · {durationLabel(step.minutes)}</>}
      </li>)}
    </ol>}
    {embed && <button type="button" className="tp-leg-map-toggle" aria-expanded={showMap} onClick={() => setShowMap(!showMap)}>
      {showMap ? "Hide route map" : "Show route map"}</button>}
    {embed && showMap && <iframe className="tp-leg-map" title={`Google Maps route, ${label}`} src={embed} loading="lazy"
      referrerPolicy="no-referrer-when-downgrade" allowFullScreen />}
  </div>;
}
