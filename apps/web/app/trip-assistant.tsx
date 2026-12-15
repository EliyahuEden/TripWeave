"use client";

import { ArrowLeftRight, Check, CircleAlert, ExternalLink, Hotel, Landmark, LoaderCircle, MapPin, Moon, Plus, Send, Sparkles, Square, Star, Sun, Sunrise, Undo2, Utensils } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { UnfinishedDays, type Unfinished } from "./assistant-unfinished";
import { placePhoto } from "./place-photography";
import { ApiError, dateLabel, placePriceLevels, request, type Activity, type Category, type Trip } from "./types";

/** A real place the assistant found (Google Places) or, when live search is off, a TripWeave sample place. */
export type PlaceCard = {
  ref: string; name: string; kind: string; source: string; latitude: number; longitude: number; provider_id?: string;
  address?: string | null; rating?: number | null; rating_count?: number | null; price_level?: number | null;
  summary?: string | null; open_now?: boolean | null; hours?: string[];
  photo?: { name: string; credits: { name: string; url: string | null }[] } | null;
  maps_url?: string | null; website?: string | null; category?: Category; duration_minutes?: number;
};
type TimeBlock = { period: "morning" | "afternoon" | "evening"; body: string; place_refs: string[] };
type Section = { title: string; body: string; place_refs: string[]; day?: number | null; time_blocks?: TimeBlock[] };
export type StopContext = { activity_id: string; intent: "nearby_food" | "alternatives" };
type Content = {
  replaces?: string;
  outline?: { days: OutlineDay[] };
  text: string; sections?: Section[]; suggestions?: string[]; places?: Record<string, PlaceCard>;
  changes?: string[]; warnings?: string[]; visit_checks?: string[]; step_free_check?: boolean;
  /** Double meals, tight transfers and missing requested kinds on the changed days. */
  day_notes?: string[];
  generated_by?: string; sample_places_only?: boolean;
  stop_context?: StopContext;
  /** Changes to the trip itself (dates, stages, a booking, the budget) that wait for the traveller. */
  trip_changes?: { id: string; kind: string; summary: string; status: "pending" | "applied" | "dismissed" }[];
  /** Set on a day planned side by side with others: the days this answer changed, which can be put back alone. */
  planned_days?: string[];
  /** What the change did to each day. "major" when it reworked what was already planned, shown for review. */
  review?: ChangeReview;
  /** A major change held on a private copy: the trip itself is unchanged until it is applied. */
  preview?: { status: "waiting" | "refined" | "dropped" | "applied"; base_revision: number };
};
type ReviewStop = { id?: string; category?: Category; minutes?: number; name: string; start: string | null; lat?: number | null; lon?: number | null };
type ChangeReview = { size: "small" | "major"; reasons: string[]; days: {
  day: number | null; date: string; added: ReviewStop[]; removed: ReviewStop[]; kept_locked: string[]; proposed?: ReviewStop[];
  edited?: { id: string; name: string; details: string[] }[];
  checks?: string[];
  departed?: { name: string; to_day: number }[];
  moved: { name: string; from_day: number | null; from: string | null; to_day: number | null; to: string | null }[] }[] };
export type ProposedDay = { id: string; date: string; stops: ReviewStop[]; removed: string[] };

function proposedStops(messages: AssistantMessage[]): ProposedDay[] {
  const held = [...messages].reverse().find(item => item.content.preview?.status === "waiting");
  return held?.content.review?.days.map(day => ({
    id: held.id, date: day.date, stops: day.proposed ?? day.added,
    removed: [...day.removed, ...(day.departed ?? [])].map(stop => stop.name),
  })) ?? [];
}

export type AssistantMessage = {
  id: string; role: "user" | "assistant"; content: Content; state: "applied" | "kept" | "undone" | null;
  base_revision: number | null; applied_revision: number | null; created_at: string;
};
type Status = { available: boolean; live_places: boolean; messages: AssistantMessage[]; unfinished?: Unfinished[] };
/** A candidate place the trip outline found, shown while the AI lays the trip out. */
type PoolCard = PlaceCard & { area: string; popularity: number };
type Pool = { places: PoolCard[]; count: number; areas: number };
// Days planned side by side tag their events with the day; `day_done` and `done` only come from that batch.
type DayOutcome = { date: string; status: "saved" | "free" | "partial" | "failed" | "waiting" | "unchanged"; reason: string };
type StreamEvent = ({ type: "user" | "message"; message: AssistantMessage } | { type: "step"; label: string } |
  { type: "itinerary"; revision: number; changes: string[] } | { type: "error"; message: string } |
  ({ type: "pool" } & Pool) | { type: "day_done"; ok: boolean; outcome?: DayOutcome } | { type: "done"; days: Record<string, boolean>; outcomes?: Record<string, DayOutcome> }) & { day?: number; replayed?: boolean; pending?: boolean };
type OutlineDay = { day: number; title: string; area: string; theme: string };
/** Where "Plan with AI" is: which day it is filling, of how many, and that day's outline title. */
/** `ready` is set while several days are planned at once: then `day` counts the days that are done. */
type PlanProgress = { day: number; total: number; title?: string; ready?: boolean };

const KIND_LABEL: Record<string, string> = {
  attraction: "Sight", museum: "Museum", park: "Park", restaurant: "Restaurant", cafe: "Café",
  nightlife: "Bar", shopping: "Shopping", hotel: "Hotel",
};
const KIND_ICON: Record<string, typeof MapPin> = { restaurant: Utensils, cafe: Utensils, nightlife: Utensils, hotel: Hotel, museum: Landmark, attraction: Landmark };
const periods = { morning: { label: "Morning", icon: Sunrise }, afternoon: { label: "Afternoon", icon: Sun },
  evening: { label: "Evening", icon: Moon } };

export function matchesPlaceCard(activity: Activity, card: PlaceCard) {
  if (card.provider_id && card.source !== "sample") return activity.place.provider_place_id === card.provider_id;
  return activity.place.source === "sample" && activity.place.name === card.name &&
    activity.place.latitude === card.latitude && activity.place.longitude === card.longitude;
}

function photoUrl(card: PlaceCard, width = 192) {
  return card.photo ? `/api/v1/places/photo?name=${encodeURIComponent(card.photo.name)}&width=${width}` : null;
}

function bookingUrl(card: PlaceCard) {
  return `https://www.booking.com/searchresults.html?ss=${encodeURIComponent(`${card.name} ${card.address ?? ""}`.trim())}`;
}

/** Reads the assistant's newline-delimited JSON stream one event at a time. */
async function* readEvents(response: Response): AsyncGenerator<StreamEvent> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (value) buffer += value;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) yield JSON.parse(line) as StreamEvent;
    }
    if (done) {
      if (buffer.trim()) yield JSON.parse(buffer) as StreamEvent;
      return;
    }
  }
}

function PlaceTile({ card, days, preferredDay, visits, editable, busy, onAdd, onMap, replacement, onReplace }: {
  card: PlaceCard; days: string[]; preferredDay?: string; visits: Activity[];
  editable: boolean; busy: boolean; onAdd: (card: PlaceCard, day: string) => void; onMap: (card: PlaceCard, day: string) => void;
  replacement?: Activity; onReplace: (card: PlaceCard) => void;
}) {
  const [choice, setDay] = useState("");
  const day = days.includes(choice) ? choice : preferredDay ?? days[0] ?? "";
  const inItinerary = visits.some(activity => activity.day === day && matchesPlaceCard(activity, card));
  const samplePhoto = card.source === "sample" ? placePhoto(card.name) : undefined;
  const image = photoUrl(card) ?? samplePhoto?.src;
  const Icon = KIND_ICON[card.kind] ?? MapPin;
  const credit = card.photo?.credits[0];
  return <li className="ta-place">
    <div className="ta-place-photo" data-empty={!image || undefined}>
      {image ? <img src={image} alt="" width={84} height={84} loading="lazy" decoding="async" /> : <Icon size={22} aria-hidden="true" />}
    </div>
    <div className="ta-place-body">
      <h4>{card.name}</h4>
      <p className="ta-place-meta">
        <span>{KIND_LABEL[card.kind] ?? "Place"}</span>
        {card.rating != null && <span className="ta-rating"><Star size={12} aria-hidden="true" />
          {card.rating.toFixed(1)}{card.rating_count != null && <span className="ta-count"> ({card.rating_count.toLocaleString("en")})</span>}</span>}
        {card.price_level != null && <span>{placePriceLevels[card.price_level]}</span>}
        {card.open_now != null && <span className={card.open_now ? "ta-open" : "ta-closed"}>{card.open_now ? "Open now" : "Closed now"}</span>}
      </p>
      {card.summary && <p className="ta-place-summary">{card.summary}</p>}
      <div className="ta-place-actions">
        {editable && days.length > 0 && !replacement && <div className="ta-add">
          <label><span className="sr-only">Day for {card.name}</span>
            <select value={day} onChange={event => setDay(event.target.value)} disabled={busy}>
              {days.map((date, index) => <option key={date} value={date}>Day {index + 1} · {dateLabel(date, { month: "short", day: "numeric" })}</option>)}
            </select></label>
          {inItinerary ? <span className="ta-place-added"><Check size={14} aria-hidden="true" /> In itinerary</span> :
            <button type="button" className="ta-add-button" disabled={busy || !day} onClick={() => onAdd(card, day)}>
              <Plus size={14} aria-hidden="true" /> Add</button>}
        </div>}
        {editable && replacement && !inItinerary && <button type="button" className="ta-add-button" disabled={busy}
          aria-label={`Replace ${replacement.place.name} with ${card.name}`} onClick={() => onReplace(card)}>
          <ArrowLeftRight size={14} aria-hidden="true" /> Replace stop
        </button>}
        {day && Number.isFinite(card.latitude) && Number.isFinite(card.longitude) &&
          <button type="button" className="ta-map-button" aria-label={`Show ${card.name} on map`} onClick={() => onMap(card, day)}>
            <MapPin size={14} aria-hidden="true" /> Show on map
          </button>}
        {card.kind === "hotel" && <a href={bookingUrl(card)} target="_blank" rel="noreferrer">Check prices <ExternalLink size={12} aria-hidden="true" /></a>}
        {card.maps_url && <a href={card.maps_url} target="_blank" rel="noreferrer">Google Maps <ExternalLink size={12} aria-hidden="true" /></a>}
      </div>
      {credit && <p className="ta-credit">Photo: {credit.url ? <a href={credit.url} target="_blank" rel="noreferrer">{credit.name}</a> : credit.name}</p>}
      {samplePhoto && <p className="ta-credit">Photo: <a href={samplePhoto.file} target="_blank" rel="noreferrer">{samplePhoto.author}</a>
        {" · "}<a href={samplePhoto.url} target="_blank" rel="noreferrer">{samplePhoto.license}</a></p>}
    </div>
  </li>;
}

/** "day 2", or "days 1 and 2" for an answer that also changed another day. */
function dayNumbers(days: string[], dates: string[]) {
  const numbers = dates.map(date => days.indexOf(date) + 1).filter(Boolean).sort((a, b) => a - b);
  if (numbers.length < 2) return numbers.length ? `day ${numbers[0]}` : "this plan";
  return `days ${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`;
}

const PREVIEW_STATUS = { waiting: " proposed: not on your itinerary yet", refined: " proposed, then refined below",
  dropped: " proposed, not applied" } as const;

/** A reworked plan, day by day: what was added, removed and moved, and the bookings that stayed put. */
type SelectProposal = (messageId: string, date: string, stopId: string) => void;

/** Days a stop moves between are applied together or not at all; each date maps to the dates it is tied to. */
function linkedDays(review: ChangeReview): Record<string, string[]> {
  const date = new Map(review.days.map(day => [day.day, day.date]));
  const links: Record<string, Set<string>> = {};
  for (const day of review.days) for (const move of day.moved) {
    const from = date.get(move.from_day), to = date.get(move.to_day);
    if (from && to && from !== to) { (links[from] ??= new Set()).add(to); (links[to] ??= new Set()).add(from); }
  }
  return Object.fromEntries(Object.entries(links).map(([key, value]) => [key, [...value]]));
}

function ChangeReviewList({ review, message, onLocate, skipped, onToggle }: {
  review: ChangeReview; message: AssistantMessage; onLocate: SelectProposal;
  skipped?: string[]; onToggle?: (date: string) => void;
}) {
  const at = (time: string | null) => time ? ` ${time}` : "";
  const links = linkedDays(review);
  return <div className="ta-review">
    {review.days.map(day => <section key={day.date} aria-label={`Changes on day ${day.day ?? day.date}`}>
      <h4>Day {day.day ?? day.date}</h4>
      {onToggle && review.days.length > 1 && <label className="ta-day-choice"><input type="checkbox" checked={!skipped?.includes(day.date)}
        onChange={() => onToggle(day.date)} /> Apply this day{links[day.date] ? " (with the day a stop moves to or from)" : ""}</label>}
      {day.proposed && day.proposed.length > 0 && <ol aria-label="Visit order">
        {day.proposed.map((stop, index) => <li key={stop.id ?? index}>
          {day.added.some(item => item.id && item.id === stop.id) && <span>Added </span>}
          {stop.name}{at(stop.start)}
          {stop.lat == null || stop.lon == null ? " · No location" : message.content.preview?.status === "waiting" &&
            <button type="button" className="ta-review-map" aria-label={`Show ${stop.name} on map, stop ${index + 1}`}
              onClick={() => onLocate(message.id, day.date, stop.id ?? String(index))}><MapPin size={13} aria-hidden="true" /></button>}
        </li>)}
      </ol>}
      <ul>
        {day.edited?.map(item => <li key={item.id}>{item.name} · {item.details.join(", ")}</li>)}
        {day.departed?.map((item, i) => <li key={"out" + i}>{item.name} moved to day {item.to_day}</li>)}
        {!day.proposed && day.added.map(item => <li key={"a" + (item.id ?? item.name)} data-kind="added"><span>Added</span> {item.name}{at(item.start)}</li>)}
        {day.moved.map(item => <li key={"m" + item.name} data-kind="moved"><span>Moved</span> {item.name}:
          {item.from_day !== item.to_day ? ` day ${item.from_day}${at(item.from)} → day ${item.to_day}${at(item.to)}` : `${at(item.from)} →${at(item.to)}`}
          </li>)}
        {day.removed.map(item => <li key={"r" + item.name} data-kind="removed"><span>Removed</span> {item.name}{at(item.start)}</li>)}
        {day.kept_locked.map(name => <li key={"l" + name} data-kind="kept"><span>Kept</span> {name} (booked)</li>)}
      </ul>
      {!!day.checks?.length && <ul className="ta-review-checks" aria-label="To check before applying">
        {day.checks.map(check => <li key={check}>{check}</li>)}</ul>}
    </section>)}
  </div>;
}

const TRIP_CHANGE_LABEL: Record<string, string> = { dates: "Dates", commitment: "Booking", budget: "Budget", stages: "Cities" };

function Answer({ onLocate, message, days, visits, editable, busy, onAdd, onMap, onReplace, onUndoDay, onUndo, skipped, onToggle, onChange }: {
  message: AssistantMessage; days: string[]; visits: Activity[]; editable: boolean; busy: boolean;
  onAdd: (card: PlaceCard, day: string) => void; onMap: (card: PlaceCard, day: string) => void; onReplace: (card: PlaceCard) => void;
  onLocate: SelectProposal; onUndoDay: () => void; onUndo?: () => void;
  skipped?: string[]; onToggle?: (date: string) => void;
  onChange?: (changeId: string, apply: boolean) => void;
}) {
  const { content } = message;
  const places = content.places ?? {};
  const google = Object.values(places).some(card => card.source === "google-maps-platform");
  const anchor = visits.find(visit => visit.id === content.stop_context?.activity_id);
  const checks = [...(content.visit_checks ?? []), ...(content.day_notes ?? [])];
  const replacement = content.stop_context?.intent === "alternatives" && !anchor?.locked ? anchor : undefined;
  function cards(refs: string[], preferredDay?: string) {
    return refs.length > 0 && <ul className="ta-places">
      {refs.map(ref => places[ref] && <PlaceTile key={ref} card={places[ref]} days={days} preferredDay={anchor?.day ?? preferredDay}
        visits={visits} editable={editable} busy={busy} onAdd={onAdd} onMap={onMap} replacement={replacement} onReplace={onReplace} />)}
    </ul>;
  }
  return <article className="ta-answer">
    {content.preview && content.preview.status !== "applied" ? <p className="ta-lead">{content.preview.status === "waiting" ? "Proposed changes · Awaiting your approval" : content.preview.status === "dropped" ? "Proposal declined" : "Proposal revised below"}</p>
      : content.text && <p className="ta-lead">{content.text}</p>}
    {content.changes && content.changes.length > 0 && <div className="ta-changes" data-undone={message.state === "undone" || undefined}>
      <p>{message.state === "undone" ? <Undo2 size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
        {" "}{content.changes.length === 1 ? "1 change" : `${content.changes.length} changes`}{message.state === "undone" ? content.planned_days ? " undone: back as it was" : " undone: previous version restored"
          : content.preview && content.preview.status !== "applied" ? PREVIEW_STATUS[content.preview.status] : " to your itinerary"}</p>
      {content.preview?.status === "waiting" ? null : <ul>{content.changes.slice(0, 8).map((line, index) => <li key={index}>{line}</li>)}
        {content.changes.length > 8 && <li>and {content.changes.length - 8} more</li>}</ul>}
      {content.planned_days && message.state !== "undone" && editable &&
        <button type="button" className="button quiet ta-undo-day" disabled={busy} onClick={onUndoDay}>
          <Undo2 size={14} aria-hidden="true" /> Undo {dayNumbers(days, content.planned_days)}</button>}
      {onUndo && editable && <button type="button" className="button quiet ta-undo-day" disabled={busy} onClick={onUndo}>
        <Undo2 size={14} aria-hidden="true" /> Return to previous version</button>}
    </div>}
    {content.trip_changes && content.trip_changes.length > 0 && <ul className="ta-trip-changes" aria-label="Changes to the trip">
      {content.trip_changes.map(change => <li key={change.id} data-status={change.status}>
        <p><strong>{TRIP_CHANGE_LABEL[change.kind] ?? "Trip change"}</strong> {change.summary}</p>
        {change.status === "pending" ? editable && <div className="ta-trip-change-actions">
          <button type="button" className="button primary" disabled={busy} onClick={() => onChange?.(change.id, true)}>Apply</button>
          <button type="button" className="button quiet" disabled={busy} onClick={() => onChange?.(change.id, false)}>Dismiss</button></div>
          : <p className="ta-trip-change-state">{change.status === "applied" ? "Applied" : "Dismissed"}</p>}
      </li>)}
    </ul>}
    {content.review?.size === "major" && message.state !== "undone" && content.preview?.status !== "dropped" && content.preview?.status !== "refined" &&
      <ChangeReviewList review={content.review} message={message} onLocate={onLocate}
        skipped={message.content.preview?.status === "waiting" ? skipped : undefined}
        onToggle={message.content.preview?.status === "waiting" ? onToggle : undefined} />}
    {content.preview?.status === "waiting" && !!content.changes?.length &&
      <details className="ta-visit-checks">
        <summary>How the proposal changed</summary>
        <ul>{content.changes.map((change, index) => <li key={index}>{change}</li>)}</ul>
      </details>}
    {message.state !== "undone" && (checks.length > 0 || content.step_free_check) && (
      <details className="ta-visit-checks">
        <summary>Schedule checks{checks.length ? ` · ${checks.length} to review` : ""}</summary>
        {checks.length > 0 && <ul>{checks.map(issue => <li key={issue}>{issue}</li>)}</ul>}
        {content.step_free_check && <p>Verify step-free access along the route and on transit.</p>}
      </details>
    )}
    {(content.sections ?? []).map((section, index) => {
      const preferredDay = section.day ? days[section.day - 1] : undefined;
      return <section key={index} className="ta-section">
        <h3>{preferredDay && <span className="ta-day-label">Day {section.day} · </span>}
          {preferredDay ? section.title.replace(/^Day \d+\s*[—–:·-]\s*/i, "") : section.title}</h3>
        {section.body && <p>{section.body}</p>}
        {cards(section.place_refs, preferredDay)}
        {section.time_blocks?.map(block => {
          const { label, icon: Icon } = periods[block.period];
          return <section className="ta-time-block" key={block.period} aria-label={label}>
            <h4><Icon size={16} aria-hidden="true" />{label}</h4>
            {block.body && <p>{block.body}</p>}
            {cards(block.place_refs, preferredDay)}
          </section>;
        })}
      </section>;
    })}
    {!!content.generated_by && <p className="ta-footnote">
      <Sparkles size={12} aria-hidden="true" /> Generated by AI. Check hours and prices before you go.
      {content.sample_places_only && " Live place search is off, so only TripWeave sample places were used."}
      {google && " Place details from Google Maps."}
    </p>}
  </article>;
}

/** "Laying out your trip" or "Day 3 of 7 · Asakusa & Ueno", with a bar that fills as days are planned. */
function progressLabel(progress: PlanProgress) {
  const label = progress.ready ? `${progress.day} of ${progress.total} days ready`
    : progress.day === 0 ? "Laying out your trip" : `Day ${progress.day} of ${progress.total}`;
  return progress.title ? `${label}, ${progress.title}` : label;
}

function PlanMeter({ progress }: { progress: PlanProgress }) {
  const label = progressLabel(progress);
  return <div className="ta-meter">
    <p><strong>{progress.ready || progress.day === 0 ? label : `Day ${progress.day} of ${progress.total}`}</strong>{progress.title && <span> · {progress.title}</span>}</p>
    {/* The bar has one more step than there are days (the layout), so it needs words: 3 of 8 would read as 38%. */}
    <progress max={progress.total + 1} value={progress.day} aria-label="Trip planning progress" aria-valuetext={label} />
  </div>;
}

/** The places the outline found, best first, to look through while the AI groups them into days. */
const PoolPreview = memo(function PoolPreview({ pool }: { pool: Pool }) {
  return <section className="ta-pool" aria-label="Places found for your trip">
    <p>Found {pool.count} places in {pool.areas} {pool.areas === 1 ? "area" : "areas"}. The most popular:</p>
    <ul>
      {pool.places.slice(0, 12).map(card => {
        const image = photoUrl(card, 240);
        return <li key={card.ref}>
          <div className="ta-pool-photo">{image ? <img src={image} alt="" width={120} height={84} loading="lazy" decoding="async" /> :
            <Landmark size={20} aria-hidden="true" />}</div>
          <strong>{card.name}</strong>
          {card.rating != null && <span className="ta-rating"><Star size={11} aria-hidden="true" /><span className="sr-only">Rated </span>{card.rating.toFixed(1)}
            {card.rating_count != null && <span className="ta-count"> ({card.rating_count.toLocaleString("en")}<span className="sr-only"> ratings</span>)</span>}</span>}
          {image && card.photo?.credits[0] && <small className="ta-credit">Photo: {card.photo.credits[0].url
            ? <a href={card.photo.credits[0].url} target="_blank" rel="noreferrer">{card.photo.credits[0].name}</a> : card.photo.credits[0].name}</small>}
        </li>;
      })}
    </ul>
    <p className="ta-credit">Place details from Google Maps.</p>
  </section>;
});

export function TripAssistant({ trip, editable, busy, currentDay, onTrip, onAvailability, onOff, onShowPlace, onProposal, onLocate, autoPlan, onAutoPlanned, fallback, children }: {
  trip: Trip; editable: boolean; busy: boolean; currentDay: number;
  /** Called with the saved trip whenever the assistant changed it. */
  onTrip: (trip: Trip, notice: string) => void;
  /** Tells the studio whether the live assistant can take requests. */
  onAvailability?: (available: boolean) => void;
  /** True once the server is known to have no AI, so the panel can say what it really is. */
  onOff?: (off: boolean) => void;
  onLocate: SelectProposal;
  onShowPlace: (card: PlaceCard, day: string) => void;
  /** Called with the stops a change waiting for review would add (empty when nothing waits). */
  onProposal?: (stops: ProposedDay[]) => void;
  /** Opened from "Plan with AI": ask for a full plan built from the trip's preferences, once. */
  autoPlan?: boolean;
  onAutoPlanned?: () => void;
  /** Shown instead when the AI assistant isn't set up on the server. */
  fallback: ReactNode;
  children?: ReactNode;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [steps, setSteps] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [unfinished, setUnfinished] = useState<Unfinished[]>([]);
  // Days "Plan with AI" never got a request through for: the server has no record of them.
  const [unsent, setUnsent] = useState<number[]>([]);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const [pool, setPool] = useState<Pool | null>(null);
  const [progress, setProgress] = useState<PlanProgress | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLInputElement>(null);
  const tripId = trip.id;
  const sample = tripId.startsWith("sample");
  const days = trip.start_date && trip.end_date ? dayList(trip.start_date, trip.end_date) : [];

  useEffect(() => {
    if (sample) return;
    let active = true;
    request<Status>(`/trips/${tripId}/assistant`).then(value => {
      if (!active) return;
      setStatus(value);
      setMessages(value.messages);
      setUnfinished(value.unfinished ?? []);
    }).catch(() => { if (active) setStatus({ available: false, live_places: false, messages: [] }); });
    return () => { active = false; };
  }, [tripId, sample]);

  // Reading this costs nothing: the server compares what was asked with what is saved, and never calls the model.
  const readUnfinished = useCallback(() => {
    if (sample) return;
    request<Status>(`/trips/${tripId}/assistant`).then(value => setUnfinished(value.unfinished ?? []), () => {});
  }, [tripId, sample]);
  // Edits here or by a collaborator, a second tab's run, and coming back online can each change what is still open.
  useEffect(() => { readUnfinished(); }, [trip.revision, readUnfinished]);
  useEffect(() => {
    window.addEventListener("focus", readUnfinished);
    window.addEventListener("online", readUnfinished);
    return () => { window.removeEventListener("focus", readUnfinished); window.removeEventListener("online", readUnfinished); };
  }, [readUnfinished]);
  const running = unfinished.some(item => item.status === "running");
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(readUnfinished, 5000);
    return () => window.clearInterval(timer);
  }, [running, readUnfinished]);

  // Bring the newest message (or the progress card) into view: its top, so a long answer reads from the start.
  // The planning tools below the conversation stay out of the way.
  const toBottom = useCallback(() => requestAnimationFrame(() => {
    const element = scroller.current;
    const last = element?.querySelector(".ta-log")?.lastElementChild;
    if (!element || !last) return;
    const offset = last.getBoundingClientRect().top - element.getBoundingClientRect().top - 12;
    element.scrollTo({ top: element.scrollTop + offset, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }), []);

  useEffect(() => { toBottom(); }, [messages.length, steps.length, toBottom]);

  const available = Boolean(status?.available) && !sample;
  useEffect(() => { onAvailability?.(available && editable); }, [available, editable, onAvailability]);
  const off = Boolean(status) && !status?.available && !sample;
  useEffect(() => { onOff?.(off); }, [off, onOff]);
  const proposal = JSON.stringify(proposedStops(messages));
  useEffect(() => { onProposal?.(JSON.parse(proposal)); }, [proposal, onProposal]);

  // Other parts of the studio (the day's "Find a place to stay" row) ask through a window event.
  const sendRef = useRef<(text: string, stopContext?: StopContext) => void>(() => {});
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<string | { text: string; context: StopContext }>).detail;
      if (typeof detail === "string") sendRef.current(detail);
      else if (typeof detail?.text === "string") sendRef.current(detail.text, detail.context);
    };
    window.addEventListener("tripweave:ask", listener);
    return () => window.removeEventListener("tripweave:ask", listener);
  }, []);

  const refreshQueue = useRef<{ active?: Promise<void>; again: boolean }>({ again: false });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function refresh() {
    const queue = refreshQueue.current;
    queue.again = true;
    if (!queue.active) queue.active = (async () => {
      while (queue.again && mounted.current) {
        queue.again = false;
        const saved = await request<Trip>(`/trips/${tripId}`);
        if (mounted.current && saved.id === tripId) onTrip(saved, "Itinerary updated by AI");
      }
    })().finally(() => { queue.active = undefined; });
    return queue.active;
  }
  const busyRef = useRef(false);
  const inFlight = useRef<AbortController | null>(null);
  const stopped = useRef(false); // Stop also ends the rest of a whole-trip plan
  function stop() {
    stopped.current = true;
    inFlight.current?.abort();
  }
  // The newest answer when a request starts: from then on its undo lives on the message, not in the bar.
  const [superseded, setSuperseded] = useState<string>();
  // Days of a held proposal the traveller has left out; reset for each new proposal.
  const [skipped, setSkipped] = useState<{ id: string; dates: string[] }>();
  function toggleDay(date: string) {
    const held = messages.findLast(item => item.content.preview?.status === "waiting");
    if (!held?.content.review) return;
    const tied = [date, ...(linkedDays(held.content.review)[date] ?? [])];
    setSkipped(current => {
      const dates = current?.id === held.id ? current.dates : [];
      return { id: held.id, dates: dates.includes(date) ? dates.filter(item => !tied.includes(item)) : [...new Set([...dates, ...tied])] };
    });
  }
  const retries = useRef(new Map<string, string>());

  /** Sends one request and resolves true when the assistant answered without an error. */
  async function send(text: string, stopContext?: StopContext, extra?: { day?: number; queued_days?: number[] }): Promise<boolean> {
    const value = text.trim();
    if (!value) return false;
    return stream(`/api/v1/trips/${tripId}/assistant/messages`, { text: value, stop_context: stopContext, ...extra }, stopContext);
  }

  /** Runs one assistant stream (a chat request or the trip outline) and shows its progress. */
  async function stream(path: string, body: object | null, stopContext?: StopContext, onAnswer?: (message: AssistantMessage) => void,
    onEvent?: (event: StreamEvent) => void): Promise<boolean> {
    if (!mounted.current || !editable || !available) return false;
    if (busyRef.current || saving || busy) {
      if (stopContext) setProblem("Wait for the current change to finish, then try again.");
      return false;
    }
    busyRef.current = true;
    const controller = inFlight.current = new AbortController();
    setSuperseded(messages.at(-1)?.id);
    let failed = false;
    setPrompt("");
    setProblem("");
    setWorking(true);
    setSteps([]);
    setPool(null);
    let changed = false;
    let terminal = false;
    const batch = path.endsWith("/plan-days");
    const original = body && "text" in body && typeof body.text === "string" ? body.text : "";
    let replayed = false;
    let pending = false;
    let slot = "";
    try {
      // Keep only an opaque digest and request key across an ambiguous disconnect or reload.
      // The queue of later days is left out: it shrinks between attempts at the same request.
      const same = body && "queued_days" in body ? { ...body, queued_days: undefined } : body;
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([path, same])));
      slot = "tw-request-" + Array.from(new Uint8Array(digest)).join("-");
      let key = retries.current.get(slot);
      try { key ??= sessionStorage.getItem(slot) ?? undefined; } catch { /* memory fallback */ }
      key ??= crypto.randomUUID();
      retries.current.set(slot, key);
      try { sessionStorage.setItem(slot, key); } catch { /* memory fallback */ }
      const response = await fetch(path, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify({ ...body, request_key: key }) : undefined,
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => ({}));
        throw new ApiError(response.status, typeof body.detail === "string" ? body.detail : "The assistant couldn’t answer. Try again.");
      }
      for await (const event of readEvents(response)) {
        onEvent?.(event);
        replayed ||= !!event.replayed;
        pending ||= !!event.pending;
        if (event.replayed) {
          terminal = true;
          continue;
        }
        if (batch ? event.type === "done" : event.type === "message" || event.type === "error") terminal = true;
        if (event.type === "user") setMessages(current => [...current, event.message]);
        else if (event.type === "step") setSteps(current => [...current, event.day ? `Day ${event.day}: ${event.label}` : event.label]);
        else if (event.type === "itinerary") {
          changed = true;
          void refresh().catch(() => {});
          setSteps(current => [...current, changeLabel(event.changes ?? [])]);
        }
        else if (event.type === "pool") setPool({ places: event.places, count: event.count, areas: event.areas });
        else if (event.type === "message") {
          const replacement = event.message.content.replaces;
          setMessages(current => [...current.map(item => item.id === replacement && item.content.preview ?
            { ...item, content: { ...item.content, preview: { ...item.content.preview, status: "refined" as const } } } : item), event.message]);
          onAnswer?.(event.message);
        }
        else if (event.type === "error") { failed = true; setProblem(event.message); }
      }
      if (!terminal && !failed) throw new Error("Incomplete response");
      if (replayed) {
        const [history] = await Promise.all([request<Status>(`/trips/${tripId}/assistant`), refresh()]);
        setMessages(history.messages);
      }
      if (!pending) {
        retries.current.delete(slot);
        try { sessionStorage.removeItem(slot); } catch { /* memory fallback */ }
      }
    } catch (cause) {
      failed = true;
      const [history, saved] = await Promise.allSettled([request<Status>(`/trips/${tripId}/assistant`), refresh()]);
      if (history.status === "fulfilled") setMessages(history.value.messages);
      // A stopped request is over: asking the same thing again is a new request.
      if (controller.signal.aborted) {
        retries.current.delete(slot);
        try { sessionStorage.removeItem(slot); } catch { /* memory fallback */ }
      }
      setProblem(controller.signal.aborted ? "Stopped. Anything already saved is kept." :
        cause instanceof ApiError ? cause.message : saved.status === "fulfilled" && history.status === "fulfilled"
        ? "The response was interrupted. Check the refreshed trip before sending again."
        : "The response was interrupted. Reload to check what was saved before trying again.");
    } finally {
      if (changed) await refresh().catch(() => {
        failed = true;
        setProblem("Could not refresh your trip. Reload before making another change.");
      });
      if (failed && original) setPrompt(current => current || original);
      busyRef.current = false;
      setWorking(false);
      setSteps([]);
      setPool(null);
      readUnfinished();
    }
    return !failed;
  }

  sendRef.current = (text, context) => void send(text, context);

  const planned = useRef(false);
  useEffect(() => {
    if (!autoPlan || planned.current || !available || !editable || busy || saving) return;
    planned.current = true;
    stopped.current = false;
    onAutoPlanned?.();
    // A long trip is planned a few days at a time, so each request finishes and no day (or city) is left empty.
    void (async () => {
      // A trip of several days is laid out first, one area per day, from the city's most popular places, so the days
      // don't zigzag across the city. If that fails, the days are still planned, each on its own.
      let outline: OutlineDay[] = [];
      if (!trip.activities.length && days.length > 1 && status?.live_places) {
        setProgress({ day: 0, total: days.length });
        await stream(`/api/v1/trips/${tripId}/assistant/outline`, null, undefined, message => { outline = message.content.outline?.days ?? []; });
      }
      if (stopped.current) { setProgress(null); return; }
      const requests = planRequests(trip, days.length);
      if (outline.length && requests.length > 1) {
        // With an outline every day already has its area and places, so the days are planned side by side.
        const ready = new Set<number>();
        setProgress({ day: 0, total: days.length, ready: true });
        const complete = await stream(`/api/v1/trips/${tripId}/assistant/plan-days`, { days: requests.map(item => ({ day: item.numbers[0], text: item.text })) },
          undefined, undefined, event => {
            if (event.type === "day_done" && event.day) {
              if (event.ok) ready.add(event.day);
            }
            else if (event.type === "done") {
              ready.clear();
              for (const [day, ok] of Object.entries(event.days)) if (ok) ready.add(Number(day));
            } else return;
            setProgress({ day: ready.size, total: days.length, ready: true });
          });
        const missing = requests.map(item => item.numbers[0]).filter(n => !ready.has(n));
        if (!complete && missing.length && !stopped.current) setProblem(current => current + " Check unfinished days: " + missing.join(", ") + ".");
      } else {
        for (const { text, numbers } of requests) {
          setProgress({ day: numbers[0], total: days.length, title: outline.find(day => day.day === numbers[0])?.title });
          const later = requests.map(item => item.numbers[0]).filter(number => number > numbers[0]);
          if (!await send(text, undefined, later.length ? { queued_days: later } : undefined)) break;
        }
      }
      const latest = await request<Trip>(`/trips/${tripId}`).catch(() => null);
      if (latest) setUnsent(days.flatMap((day, index) => {
        if (latest.stages.some(stage => stage.kind !== "stay" && day >= stage.start_date && day <= stage.end_date)) return [];
        return latest.activities.some(item => item.day === day && item.place.category !== "Stay") ? [] : [index + 1];
      }));
      else setProblem("Reload your trip to check which days were saved.");
      setProgress(null);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlan, status, editable, trip, days.length, onAutoPlanned]);

  async function actOnDay(item: Unfinished) {
    if (item.next === "review") {
      const review = document.getElementById("pending-review");
      review?.scrollIntoView({ block: "nearest" });
      review?.focus();
      return;
    }
    if (item.next === "answer") {
      setPrompt(current => current || `For day ${item.day}: `);
      requestAnimationFrame(() => composer.current?.focus());
      return;
    }
    const saved = await request<Trip>(`/trips/${tripId}`).catch(() => null);
    if (!saved) { setProblem("Reload to check this day before trying again."); return; }
    if (saved.revision !== trip.revision) {
      await refresh().catch(() => {});
      setProblem("Your trip changed. Review it before trying again.");
      return;
    }
    const empty = !saved.activities.some(activity => activity.day === item.date);
    await send(empty ? emptyDayRequest(trip, item.day, days.length) : finishDayRequest(item), undefined, { day: item.day });
  }

  async function leaveDay(item: Unfinished) {
    setUnsent(current => current.filter(number => number !== item.day));
    setUnfinished(current => current.filter(entry => entry.date !== item.date));
    // A day the server never heard of has nothing to forget there.
    await request(`/trips/${tripId}/assistant/unfinished/${item.date}/dismiss`, "POST").catch(() => {});
  }

  async function decide(message: AssistantMessage, keep: boolean) {
    setSaving(true);
    setProblem("");
    try {
      if (message.content.preview?.status === "waiting") {
        if (keep) {
          const left = skipped?.id === message.id ? skipped.dates : [];
          const days = left.length ? (message.content.review?.days ?? []).map(day => day.date).filter(date => !left.includes(date)) : undefined;
          const done = await request<{ message: AssistantMessage; trip: Trip }>(`/trips/${tripId}/assistant/messages/${message.id}/apply`, "POST", { revision: trip.revision, days });
          onTrip(done.trip, "Changes applied");
          setMessages(current => current.map(item => item.id === message.id ? done.message : item));
        } else {
          const dropped = await request<AssistantMessage>(`/trips/${tripId}/assistant/messages/${message.id}/discard`, "POST");
          setMessages(current => current.map(item => item.id === dropped.id ? dropped : item));
          readUnfinished();
        }
      } else if (keep) {
        const kept = await request<AssistantMessage>(`/trips/${tripId}/assistant/messages/${message.id}/keep`, "POST");
        setMessages(current => current.map(item => item.id === kept.id ? kept : item));
      } else {
        const saved = await request<Trip>(`/trips/${tripId}/assistant/messages/${message.id}/undo`, "POST", { revision: trip.revision });
        onTrip(saved, "Previous version restored");
        setMessages(current => current.map(item => item.id === message.id ? { ...item, state: "undone" } : item));
      }
    } catch (cause) {
      setProblem(cause instanceof ApiError ? cause.message : "That didn’t save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function decideTripChange(message: AssistantMessage, changeId: string, apply: boolean) {
    setSaving(true);
    setProblem("");
    try {
      const path = `/trips/${tripId}/assistant/messages/${message.id}/changes/${changeId}/`;
      if (apply) {
        const done = await request<{ message: AssistantMessage; trip: Trip }>(path + "apply", "POST", { revision: trip.revision });
        onTrip(done.trip, "Change applied");
        setMessages(current => current.map(item => item.id === message.id ? done.message : item));
      } else {
        const saved = await request<AssistantMessage>(path + "dismiss", "POST");
        setMessages(current => current.map(item => item.id === message.id ? saved : item));
      }
    } catch (cause) {
      setProblem(cause instanceof ApiError ? cause.message : "That didn’t save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function undoDay(message: AssistantMessage) {
    setSaving(true);
    setProblem("");
    try {
      const saved = await request<Trip>(`/trips/${tripId}/assistant/messages/${message.id}/undo-day`, "POST", { revision: trip.revision });
      const named = dayNumbers(days, message.content.planned_days ?? []);
      onTrip(saved, `${named[0].toUpperCase()}${named.slice(1)} ${named.startsWith("days") ? "are" : "is"} back as before`);
      setMessages(current => current.map(item => item.id === message.id ? { ...item, state: "undone" } : item));
    } catch (cause) {
      setProblem(cause instanceof ApiError ? cause.message : "That didn’t save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function addPlace(card: PlaceCard, day: string, messageId: string) {
    setSaving(true);
    setProblem("");
    try {
      onTrip(await request<Trip>(`/trips/${tripId}/assistant/places/${card.ref.toLowerCase()}/add`, "POST",
        { revision: trip.revision, day, message_id: messageId }),
        `${card.name} added`);
    } catch (cause) {
      setProblem(cause instanceof ApiError ? cause.message : "The place couldn’t be added. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function replacePlace(card: PlaceCard, messageId: string) {
    setSaving(true);
    setProblem("");
    try {
      const result = await request<{ trip: Trip; message: AssistantMessage }>(
        `/trips/${tripId}/assistant/places/${card.ref.toLowerCase()}/replace`, "POST",
        { revision: trip.revision, message_id: messageId },
      );
      onTrip(result.trip, "Stop replaced");
      setMessages(current => [...current, result.message]);
    } catch (cause) {
      setProblem(cause instanceof ApiError ? cause.message : "The stop couldn’t be replaced. Try again.");
    } finally {
      setSaving(false);
    }
  }

  if (sample || !status?.available) return <>{status || sample ? fallback : <div className="ta-loading" aria-busy="true" />}</>;

  const recent = [...messages].reverse();
  const last = recent.find(item => item.role === "assistant");
  const held = recent.find(item => item.content.preview?.status === "waiting");
  const newest = messages.at(-1);
  const heldLeft = held && skipped?.id === held.id ? skipped.dates : [];
  const pending = held ?? (newest?.state === "applied" && newest.applied_revision === trip.revision && newest.id !== superseded ? newest : undefined);
  const starters = [
    `Plan every day of my trip with plenty to do`,
    `Find great local food near day ${currentDay}’s stops`,
    `Suggest hotels in a central, walkable area`,
    `Make day ${currentDay} more relaxed`,
  ];
  const suggestions = working ? [] : messages.length ? (last?.content.suggestions ?? []) : starters;
  const locked = busy || saving || working;
  const visited = (date: string) => trip.activities.some(item => item.day === date && item.place.category !== "Stay");
  const open: Unfinished[] = [...unfinished, ...unsent.filter(number => days[number - 1] && !visited(days[number - 1])
    && !unfinished.some(item => item.day === number)).map(number => ({ date: days[number - 1], day: number, status: "unchanged" as const,
    next: "plan" as const, reason: "No visits saved", unmet: [] }))]
    // Days with nothing on them come first: only the first two show without opening the list.
    .sort((a, b) => Number(visited(a.date)) - Number(visited(b.date)) || a.day - b.day);

  return <section className="tp-chat ta-chat" aria-label="AI trip assistant">
    {!working && <UnfinishedDays items={open} ready={days.filter(visited).length} total={days.length} busy={locked} editable={editable}
      onAct={item => void actOnDay(item)} onDismiss={item => void leaveDay(item)} />}
    <div className="tp-chat-scroll" ref={scroller}>
      <h2 className="sr-only">Plan with the AI assistant</h2>
      {!messages.length && !working && <div className="ta-welcome">
        <p className="ta-welcome-title">Plan with TripWeave AI</p>
        <p>Ask for a full itinerary, food, sights or a place to stay. I search real places{status.live_places ? "" : " (sample places only on this server)"} and update your days directly, and you can always go back.</p>
      </div>}
      <div className="ta-log" role="log" aria-label="Conversation" aria-live="polite">
        {messages.map(message => message.role === "user"
          ? <p key={message.id} className="ta-question">{message.content.text}</p>
          : <Answer onLocate={onLocate} key={message.id} message={message} days={days} visits={trip.activities} editable={editable}
            busy={locked} onAdd={(card, day) => void addPlace(card, day, message.id)} onMap={onShowPlace}
            onReplace={card => void replacePlace(card, message.id)} onUndoDay={() => void undoDay(message)}
            skipped={skipped?.id === message.id ? skipped.dates : []} onToggle={toggleDay}
            onChange={(changeId, apply) => void decideTripChange(message, changeId, apply)}
            onUndo={message.id !== pending?.id && message.state === "applied" && message.applied_revision === trip.revision
              ? () => void decide(message, false) : undefined} />)}
      </div>
      {/* Outside the log: its live region would read out every place tile. The status line says the step instead. */}
      {working && <div className="ta-progress" aria-label="Assistant is working">
          <p className="sr-only" role="status">{progress ? progressLabel(progress) + ". " : ""}{steps.at(-1) ?? "Starting"}</p>
          {progress && <PlanMeter progress={progress} />}
          <ol>
            {steps.map((label, index) => <li key={index} data-done={index < steps.length - 1 || undefined}>
              {index < steps.length - 1 ? <Check size={14} aria-hidden="true" /> : <LoaderCircle size={14} className="ta-spin" aria-hidden="true" />}
              {label}</li>)}
            {!steps.length && <li><LoaderCircle size={14} className="ta-spin" aria-hidden="true" /> Starting</li>}
          </ol>
          {pool ? <PoolPreview pool={pool} /> : <div className="ta-skeleton" aria-hidden="true"><span /><span /><span /></div>}
        </div>}
      {problem && <p role="alert" className="ta-problem"><CircleAlert size={15} aria-hidden="true" /> {problem}</p>}
      {suggestions.length > 0 && <ul className="tp-chat-suggestions ta-suggestions" aria-label="Suggested requests">
        {suggestions.map(text => <li key={text}><button type="button" disabled={locked || !editable} onClick={() => void send(text)}>
          <span>{text}</span><Send size={15} aria-hidden="true" /></button></li>)}
      </ul>}
      {children}
    </div>
    {pending && pending.content.review?.size === "major" && (held || !pending.content.preview) ? <div className="ta-decision" id="pending-review" tabIndex={-1} data-major="" role="region" aria-label="Review the AI's changes">
      <p><strong>Review these changes</strong> {pending.content.review.reasons.join(", ")}. {held
        ? "Your itinerary stays as it is until you apply them."
        : "Your itinerary shows them now."}</p>
      <div>
        <button type="button" className="button secondary" disabled={locked} onClick={() => void decide(pending, false)}>
          Keep my current plan</button>
        <button type="button" className="button secondary" disabled={locked} onClick={() => {
          setPrompt(held ? "In this proposal, " : "Keep these changes, but ");
          requestAnimationFrame(() => composer.current?.focus());
        }}>Refine</button>
        <button type="button" className="button primary" disabled={locked || (held ? heldLeft.length >= (held.content.review?.days.length ?? 0) : false)} onClick={() => void decide(pending, true)}>
          {held ? (heldLeft.length ? `Apply ${(held.content.review?.days.length ?? 0) - heldLeft.length} of ${held.content.review?.days.length} days` : "Apply changes") : "Keep changes"}</button>
      </div>
    </div> : pending && <div className="ta-decision" role="region" aria-label="Itinerary updated by AI">
      <p><strong>Itinerary updated</strong> {pending.content.changes?.length ?? 0} {pending.content.changes?.length === 1 ? "change" : "changes"}</p>
      <div>
        <button type="button" className="button secondary" disabled={locked} onClick={() => void decide(pending, false)}>
          Return to previous version</button>
        <button type="button" className="button primary" disabled={locked} onClick={() => void decide(pending, true)}>Keep new version</button>
      </div>
    </div>}
    <form onSubmit={(event: FormEvent) => { event.preventDefault(); void send(prompt); }} className="tp-chat-composer">
      <label><span className="sr-only">Message the AI assistant</span>
        <input placeholder={editable ? "Ask for places or changes" : "Only trip editors can use the assistant"} required maxLength={2000}
          ref={composer} value={prompt} disabled={!editable} onChange={event => setPrompt(event.target.value)} /></label>
      {working ? <button key="stop" className="tp-send" type="button" onClick={stop} aria-label="Stop" title="Stop">
        <Square size={14} aria-hidden="true" /></button> :
        <button key="send" className="tp-send" type="submit" disabled={locked || !editable || !prompt.trim()} aria-label="Send message">
          <Send size={16} aria-hidden="true" /></button>}
    </form>
  </section>;
}

const PACE: Record<string, string> = { relaxed: "relaxed", balanced: "balanced", active: "packed" };

// One day per request: with two, the model sometimes replied "days 3-4 are planned" having saved only day 3.
// Each day still shows up in the itinerary as soon as it is saved.
const CHUNK_DAYS = 1;

/** A progress line for a saved change, e.g. "Day 2 is ready: 7 stops added". */
function changeLabel(changes: string[]) {
  const days = [...new Set(changes.flatMap(change => [...change.matchAll(/\bday (\d+)\b/gi)].map(match => Number(match[1]))))].sort((a, b) => a - b);
  const stops = changes.filter(change => change.startsWith("Added")).length;
  const what = stops ? `${stops} ${stops === 1 ? "stop" : "stops"} added` : `${changes.length} ${changes.length === 1 ? "change" : "changes"} saved`;
  if (!days.length) return `Saved: ${what}`;
  return `${days.length === 1 ? "Day " + days[0] : "Days " + days.join(", ")}: ${what}`;
}

/** The requests "Plan with AI" sends, spelled out so the traveller sees exactly what was asked. */
function planRequests(trip: Trip, days: number) {
  const p = trip.preferences;
  const likes = [...(p?.interests ?? []), ...(p?.themes ?? [])];
  const wishes = [
    p?.companions && `Travelling: ${p.companions.toLowerCase()}.`,
    p?.pace && `Pace: ${PACE[p.pace] ?? p.pace}.`,
    likes.length && `We like ${likes.join(", ").toLowerCase()}.`,
    p?.rhythm && `Day rhythm: ${p.rhythm.toLowerCase()}.`,
    p?.budget && `Budget: ${p.budget}.`,
    p?.instructions,
  ].filter(Boolean).join(" ");
  const stay = `Include lunch and dinner each day${p?.accommodation ? ` and add a ${p.accommodation.toLowerCase()} to stay in as the last stop of the day` : " and add a hotel to stay in as the last stop of the day"}.`;
  const range = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, index) => first + index);
  if (days <= CHUNK_DAYS) return [{ numbers: range(1, days),
    text: `Plan every day of my ${days}-day trip to ${trip.destinations.join(" and ")} with plenty to do each day. ${wishes} ${stay}`.slice(0, 1900) }];
  // Where to stay is asked on the first day in each city only, so the same hotel search isn't repeated every day.
  const dates = dayList(trip.start_date, trip.end_date);
  const arrivals = new Set([dates[0], ...trip.stages.map(stage => stage.start_date)]);
  const meals = "Include lunch and dinner.";
  return range(1, days).map(number => ({ numbers: [number],
    text: `Plan day ${number} of my ${days}-day trip to ${trip.destinations.join(", ")}, using that day's city from the itinerary. `
      + `Fill day ${number} completely and leave the other days alone. ${wishes} ${arrivals.has(dates[number - 1]) ? stay : meals}`.slice(0, 1800) }));
}

const ASK: Record<string, string> = {
  "No lunch yet": "lunch", "No dinner yet": "dinner", "Nothing to see or do yet": "things to see",
  "Needs more to see or do": "more to see", "No food stop yet": "a food stop", "No place to stay yet": "a place to stay",
};

/** Asks only for what a partly planned day lacks. Worded as additions: "no dinner" would read as a wish for none. */
function finishDayRequest(item: Unfinished) {
  const wanted = item.unmet.map(line => ASK[line]).filter(Boolean).map(what => `add ${what}`);
  return `Complete day ${item.day} only. ${wanted.length ? `Please ${wanted.join(", ")}. ` : ""}`
    + "Keep the existing stops and leave all other days alone.";
}

/** The follow-up for a day a planning request left empty. */
function emptyDayRequest(trip: Trip, number: number, days: number) {
  return `Day ${number} of my ${days}-day trip to ${trip.destinations.join(", ")} is still empty. Plan day ${number} completely, `
    + `using its city from the itinerary, with lunch and dinner, and leave the other days alone.`;
}

function dayList(start: string, end: string) {
  const days: string[] = [];
  for (const day = new Date(start + "T00:00:00Z"), last = new Date(end + "T00:00:00Z"); day <= last; day.setUTCDate(day.getUTCDate() + 1)) {
    days.push(day.toISOString().slice(0, 10));
  }
  return days;
}
