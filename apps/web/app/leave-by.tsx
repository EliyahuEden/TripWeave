"use client";

import { Navigation } from "lucide-react";
import { useEffect, useState } from "react";
import { request, type Activity, type DayRoutes } from "./types";
import { walkEstimate } from "./walk-estimate";

const modeWords = { walk: "walk", transit: "by transit", drive: "drive" } as const;
const LONGEST_WALK_GUESS = 25; // minutes: past this a straight-line walk guess is too rough to plan a departure on

/** When to leave the stop before the next one to reach it on time, for today only. Google's travel time when the server
 * has routing (shown as text with its credit and a directions link), otherwise a walking estimate for a short hop. */
export function LeaveBy({ tripId, day, revision, from, to }: {
  tripId: string; day: string; revision: number; from?: Activity; to: Activity;
}) {
  const [routes, setRoutes] = useState<DayRoutes | null>(null);
  useEffect(() => {
    let active = true;
    request<DayRoutes>(`/trips/${tripId}/day-routes?day=${day}`).then(value => { if (active) setRoutes(value); }, () => {});
    return () => { active = false; };
  }, [tripId, day, revision]);

  if (!from || !to.start_time) return null;
  const leg = routes?.available ? routes.legs.find(item => item.from_id === from.id && item.to_id === to.id) : undefined;
  const guess = leg ? null : walkEstimate(from.place, to.place);
  const minutes = leg?.minutes ?? (guess && guess.minutes <= LONGEST_WALK_GUESS ? guess.minutes : null);
  if (minutes === null) return null;
  const [hours, mins] = to.start_time.split(":").map(Number);
  const leave = Math.floor((hours * 60 + mins - minutes) / 5) * 5; // rounded down to five minutes, so it is never late
  if (leave < 0) return null;
  const clock = `${String(Math.floor(leave / 60)).padStart(2, "0")}:${String(leave % 60).padStart(2, "0")}`;
  return <p className="leave-by">
    <Navigation size={15} aria-hidden="true" />
    <span>Leave {from.place.name} by <strong>{clock}</strong> · {minutes} min {modeWords[leg?.mode ?? "walk"]}
      {leg ? <> · <a href={leg.directions_url} target="_blank" rel="noreferrer">Google Maps</a></> : " (estimate)"}</span>
  </p>;
}
