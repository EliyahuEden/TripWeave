// A major change held for approval, day by day: what is added, removed and moved, and what stays put.
import { MapPin } from "lucide-react";
import type { Category } from "./types";

export type ReviewStop = { id?: string; category?: Category; minutes?: number; name: string; start: string | null; lat?: number | null; lon?: number | null };
export type ChangeReview = { size: "small" | "major"; reasons: string[]; days: {
  day: number | null; date: string; added: ReviewStop[]; removed: (ReviewStop & { id?: string })[]; kept_locked: string[]; proposed?: ReviewStop[];
  edited?: { id: string; name: string; details: string[] }[];
  checks?: string[];
  departed?: { name: string; to_day: number }[];
  moved: { name: string; from_day: number | null; from: string | null; to_day: number | null; to: string | null }[] }[] };

export type SelectProposal = (messageId: string, date: string, stopId: string) => void;

/** Days a stop moves between are applied together or not at all; each date maps to the dates it is tied to. */
export function linkedDays(review: ChangeReview): Record<string, string[]> {
  const date = new Map(review.days.map(day => [day.day, day.date]));
  const links: Record<string, Set<string>> = {};
  for (const day of review.days) for (const move of day.moved) {
    const from = date.get(move.from_day), to = date.get(move.to_day);
    if (from && to && from !== to) { (links[from] ??= new Set()).add(to); (links[to] ??= new Set()).add(from); }
  }
  return Object.fromEntries(Object.entries(links).map(([key, value]) => [key, [...value]]));
}

export function ChangeReviewList({ review, message, onLocate, skipped, onToggle, leftOut, onToggleStop }: {
  review: ChangeReview; message: { id: string; content: { preview?: { status?: string } } }; onLocate: SelectProposal;
  skipped?: string[]; onToggle?: (date: string) => void;
  /** Stops of this proposal the traveller has left out (a new stop not added, a removal not made). */
  leftOut?: string[]; onToggleStop?: (id: string) => void;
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
          {onToggleStop && stop.id && day.added.some(item => item.id === stop.id) && <label className="ta-stop-choice">
            <input type="checkbox" checked={!leftOut?.includes(stop.id)} onChange={() => onToggleStop(stop.id!)} /> Add</label>}
          {stop.lat == null || stop.lon == null ? " · No location" : message.content.preview?.status === "waiting" &&
            <button type="button" className="ta-review-map" aria-label={`Show ${stop.name} on map, stop ${index + 1}`}
              onClick={() => onLocate(message.id, day.date, stop.id ?? String(index))}><MapPin size={13} aria-hidden="true" /></button>}
        </li>)}
      </ol>}
      <ul>
        {day.edited?.map(item => <li key={item.id}>{item.name} · {item.details.join(", ")}</li>)}
        {day.departed?.map((item, i) => <li key={"out" + i}>{item.name} moved to day {item.to_day}</li>)}
        {!day.proposed && day.added.map(item => <li key={"a" + (item.id ?? item.name)} data-kind="added"><span>Added</span> {item.name}{at(item.start)}
          {onToggleStop && item.id && <label className="ta-stop-choice"><input type="checkbox" checked={!leftOut?.includes(item.id)}
            onChange={() => onToggleStop(item.id!)} /> Add</label>}</li>)}
        {day.moved.map(item => <li key={"m" + item.name} data-kind="moved"><span>Moved</span> {item.name}:
          {item.from_day !== item.to_day ? ` day ${item.from_day}${at(item.from)} → day ${item.to_day}${at(item.to)}` : `${at(item.from)} →${at(item.to)}`}
          </li>)}
        {day.removed.map(item => <li key={"r" + item.name} data-kind="removed"><span>Removed</span> {item.name}{at(item.start)}
          {onToggleStop && item.id && <label className="ta-stop-choice"><input type="checkbox" checked={!leftOut?.includes(item.id)}
            onChange={() => onToggleStop(item.id!)} /> Remove</label>}</li>)}
        {day.kept_locked.map(name => <li key={"l" + name} data-kind="kept"><span>Kept</span> {name} (booked)</li>)}
      </ul>
      {!!day.checks?.length && <ul className="ta-review-checks" aria-label="To check before applying">
        {day.checks.map(check => <li key={check}>{check}</li>)}</ul>}
    </section>)}
  </div>;
}
