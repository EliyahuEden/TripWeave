import { dateLabel, type Activity, type Feasibility, type ScheduleProposal } from "./types";

export const dayLong = { weekday: "long", month: "long", day: "numeric" } as const;
const descriptions: Record<string, string> = {
  overlaps_fixed_commitment: "Overlaps a fixed reservation or transfer.",
  fixed_commitments_overlap: "Fixed reservations or transfers overlap.",
  locked_activity_changed: "A locked activity changed.", empty_itinerary: "Add activities to check the itinerary.",
  outside_trip_dates: "The day is outside the trip dates.", daily_limit_exceeded: "The day exceeds its activity limit.",
  pace_preference_exceeded: "The day exceeds the preferred pace.", invalid_duration: "Set a positive duration.",
  start_unknown: "Set a start time to check the schedule.", local_time_ambiguous_or_missing: "Choose a time outside the clock change.",
  activity_past_day_end: "The activity ends after midnight.", opening_hours_unverified: "Opening hours are unverified.",
  outside_opening_hours: "The activity falls outside opening hours.", overlap: "Activities overlap.",
  cross_day_order: "The prior itinerary day finishes after this stop starts.",
  timeline_out_of_order: "The itinerary order conflicts with the start times.",
  travel_time_unverified: "Travel time between these stops is unverified.",
  insufficient_travel_time: "There is too little time to travel between these stops.",
  outside_estimated_hours: "The visit falls outside the estimated opening hours.",
  insufficient_estimated_travel_time: "The estimated travel time is longer than the gap between stops.",
};

const unavailable = {
  protected_day: "This day is reserved for travel or rest. Choose a stay day to schedule these visits.",
  missing_travel: "Add a current travel estimate for each leg of the existing route to compare it.",
  missing_starts: "Set distinct start times and order the day by start time before comparing routes.",
  route_too_large: "Route comparisons support up to 12 activities per day.",
  no_improvement: "No route saves 10 minutes while keeping the day's commitments.",
};

export function ScheduleResult({ result, activities }: { result: Feasibility; activities: Activity[] }) {
  const names = new Map(activities.map(activity => [activity.id, activity.place.name]));
  return <>
    <strong data-status={result.status}>{result.status === "infeasible" ? "Schedule conflicts" :
      result.status === "feasible" ? "Schedule feasible" : "Partially verified"}</strong>
    <ul className="diagnostic-list">{[...result.diagnostics].sort((a, b) => Number(b.severity === "conflict") - Number(a.severity === "conflict")).map((item, index) => {
      const labels = item.activity_ids.map(id => names.get(id)).filter(Boolean);
      return <li key={index} data-severity={item.severity}><small>{item.severity === "conflict" ? "Conflict" : item.severity === "preference" ? "Preference" : "Uncertain"}</small><span>{labels.length ? `${labels.join(" → ")} · ` : item.day ? `${dateLabel(item.day, dayLong)} · ` : ""}
        {descriptions[item.code] || item.code}</span></li>;
    })}</ul>
  </>;
}

export function ScheduleProposalDetails({ proposal, activities, onInspect }: {
  proposal: ScheduleProposal; activities: Activity[]; onInspect?: (activityId: string) => void;
}) {
  const pending = (proposal.unscheduled_ids ?? []).map(id => activities.find(activity => activity.id === id)?.place.name).filter(Boolean);
  const pendingText = pending.length ? <p>Still unscheduled · {pending.join(", ")}.
    {proposal.unavailable !== "protected_day" && " Review the available hours, travel times, and daily limits."}</p> : null;
  if (!proposal.id) {
    return <>
      <p>{proposal.unavailable ? unavailable[proposal.unavailable] : proposal.result.status === "infeasible" ?
        "Some conflicts need a manual edit." : pending.length ? "No new visits fit the available evidence." : "No timing changes are needed."}</p>
      {pendingText}
      {proposal.result.status === "infeasible" && <ScheduleResult result={proposal.result} activities={activities} />}
    </>;
  }
  const names = new Map(activities.map(activity => [activity.id, activity.place.name]));
  return <>
    <p>{proposal.result.status === "partially_verified" ?
      "The proposal has no known hard conflicts. Some travel facts remain unverified." : "The proposed schedule passed its checks."}</p>
    {pendingText}
    {proposal.route && <p className="route-comparison"><strong>
      {proposal.route_source ? "Estimated travel" : proposal.route.estimated ? "Estimated transit" : "Transit"}{" "}
      {proposal.route.before_minutes} min → {proposal.route.after_minutes} min</strong> · {dateLabel(proposal.route.day, dayLong)}
      {" · "}{proposal.route_source || "Uses the existing start times"}</p>}
    {onInspect ? <ul className="studio-proposal-list" aria-label="Proposed itinerary changes">
      {proposal.changes.map(change => <li key={change.activity_id}>
        <strong>{names.get(change.activity_id) ?? "Activity from an earlier revision"}</strong>
        <dl>
          <div><dt>Saved schedule</dt><dd>{change.old_day && `${dateLabel(change.old_day, dayLong)} · `}{change.old_start_time?.slice(0, 5) ?? "Any time"} · Stop {change.old_position + 1}</dd></div>
          <div><dt>Proposed schedule</dt><dd>{change.day && `${dateLabel(change.day, dayLong)} · `}{change.start_time?.slice(0, 5) ?? "Any time"} · Stop {change.position + 1}</dd></div>
        </dl>
        {names.has(change.activity_id) && <button className="button quiet" type="button" onClick={() => onInspect(change.activity_id)}
          aria-label={`Inspect stop: ${names.get(change.activity_id)}`}>Inspect stop</button>}
      </li>)}
    </ul> : <div className="proposal-comparison">
      <table>
        <caption className="visually-hidden">Proposed itinerary changes</caption>
        <thead><tr><th scope="col">Activity</th><th scope="col">Saved schedule</th><th scope="col">Proposed schedule</th></tr></thead>
        <tbody>{proposal.changes.map(change => <tr key={change.activity_id}>
          <th scope="row">{names.get(change.activity_id) ?? "Activity from an earlier revision"}</th>
          <td>{change.old_day && `${dateLabel(change.old_day, dayLong)} · `}{change.old_start_time?.slice(0, 5) ?? "Any time"}<small>Stop {change.old_position + 1}</small></td>
          <td>{change.day && `${dateLabel(change.day, dayLong)} · `}{change.start_time?.slice(0, 5) ?? "Any time"}<small>Stop {change.position + 1}</small></td>
        </tr>)}</tbody>
      </table>
    </div>}
  </>;
}
