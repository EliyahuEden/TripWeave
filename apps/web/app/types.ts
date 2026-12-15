import type { TravelTheme } from "./travel-interests";

export const categories = ["Sightseeing", "Food", "Nature", "Culture", "Stay", "Shopping", "Airport", "Train station", "Other"] as const;
export type Category = typeof categories[number];
export const placePriceLevels = ["Free", "Inexpensive", "Moderate", "Expensive", "Very expensive"] as const;

/** A day's cost level from Google's price levels (0-4) of its stops: their rounded average, or null under two levels. */
export function costLevel(activities: { place: { price_level?: number | null } }[]): { level: number; count: number } | null {
  const levels = activities.flatMap(activity => typeof activity.place.price_level === "number" ? [activity.place.price_level] : []);
  if (levels.length < 2) return null;
  return { level: Math.round(levels.reduce((sum, level) => sum + level, 0) / levels.length), count: levels.length };
}

export type TripPreferences = {
  origin: string;
  companions: "" | "Solo" | "Couple" | "Family" | "Friends";
  accommodation: "" | "Hotel" | "Apartment" | "Hostel";
  rhythm: "" | "Early starts" | "Later starts" | "Flexible";
  budget: string;
  instructions: string;
  pace: "" | StarterPace;
  interests: Category[];
  themes?: TravelTheme[];
  flexible_month: string | null;
};

export type DraftCity = { name: string; timezone: string; days: number; arrival_day: boolean };
export type DraftStop = PlaceInput & { id: string; day: number; duration_minutes: number; notes: string };
export type JourneyDraft = { id: string; name: string; revision: number; role: "owner" | "editor" | "viewer";
  destinations: DraftCity[]; stops: DraftStop[]; preferences: TripPreferences | null; travel_month: string | null; travelers: number };

export type TripInput = {
  name: string;
  destinations: string[];
  start_date: string;
  end_date: string;
  timezone: string;
  preferences?: TripPreferences | null;
};

export type TripSummary = TripInput & {
  id: string;
  /** The app chose the dates for a flexible request; the traveller has not yet. */
  placeholder_dates?: boolean;
  revision: number;
  sample: boolean;
  archived: boolean;
  role: "owner" | "editor" | "viewer";
  /** Only in the My trips list. */
  place_count?: number;
  updated_at?: string | null;
  daily_limit_minutes: number | null;
  preferred_daily_minutes: number | null;
};

export type PlaceInput = {
  name: string;
  /** Set when the place was found by search, so hours, photos and directions can follow it. */
  provider_place_id?: string;
  category: Category;
  latitude: number | null;
  longitude: number | null;
};

export type Place = PlaceInput & {
  source: "sample" | "manual";
  provider_place_id?: string;
  hours_status: "unknown" | "estimated" | "stale";
  recorded_at: string | null;
  typical_hours?: string;
  price_level?: number;
};

export type SamplePlace = PlaceInput & { id: string; duration_minutes: number };

export type ActivityDetails = {
  duration_minutes: number;
  start_time: string | null;
  locked: boolean;
  notes: string;
};

export type Activity = ActivityDetails & {
  id: string;
  day: string;
  position: number;
  place: Place;
};

export type TripStage = {
  destination: string; start_date: string; end_date: string; kind: "stay" | "travel" | "rest"; notes: string; timezone: string | null;
};

/** A time a move changed to keep the day in order. */
export type Retimed = { activity_id: string; name: string; old_start_time: string; start_time: string };
export type Trip = TripSummary & {
  /** Present only in the answer to a move. */
  retimed?: Retimed[];
  time_note?: string;
  stages: TripStage[];
  activity_starts: Record<string, string>;
  activities: Activity[];
  notes?: string;
  travel_time_status: "unknown" | "estimated" | "partially_estimated" | "stale";
};

export type Identity = { email: string | null; verification_required?: boolean };

export type Feasibility = {
  status: "feasible" | "infeasible" | "partially_verified";
  diagnostics: { code: string; severity: "conflict" | "uncertain" | "preference";
    day: string | null; activity_ids: string[] }[];
};

type Estimate = { source: string; status: "estimated" | "stale"; recorded_at: string; expires_at: string };
export type PlanningEvidence = {
  hours: (Estimate & { activity_id: string; opens_at: string | null; closes_at: string | null })[];
  transit: (Estimate & { from_id: string; to_id: string; minutes: number })[];
};

/** One part of a transit journey from Google Maps: a walk, or a ride on one line between two named stops. */
export type RouteStep = { mode: "walk" | "ride"; minutes: number; line?: string | null; board?: string | null; alight?: string | null;
  stops?: number | null; headsign?: string | null; departs?: string | null };
export type RouteLeg = {
  from_id: string; to_id: string; mode: "walk" | "transit" | "drive"; minutes: number; meters: number;
  lines: string[]; typical: boolean; directions_url: string; steps?: RouteStep[];
};
export type DayRoutes = { available: boolean; source: string | null; legs: RouteLeg[]; message: string | null };

export type ScheduleProposal = {
  id: string | null;
  revision: number;
  result: Feasibility;
  route: { day: string; before_minutes: number; after_minutes: number; estimated: boolean } | null;
  route_source?: string | null;
  unscheduled_ids?: string[];
  unavailable: "missing_travel" | "missing_starts" | "route_too_large" | "no_improvement" | "protected_day" | null;
  changes: { activity_id: string; old_start_time: string | null; start_time: string | null;
    old_position: number; position: number; old_day?: string; day?: string }[];
};

export type EvidenceReview = {
  checked_at: string;
  truncated: boolean;
  rows: {
    kind: "opening_hours" | "travel_time";
    day: string;
    activity_ids: string[];
    confidence: "unknown" | "estimated" | "verified";
    source: "saved_estimate" | "google_maps" | null;
  }[];
};

export type PlanningRun = {
  id: string;
  state: "queued" | "running" | "review" | "complete" | "needs_input" | "cancelled" | "stale" | "failed";
  revision: number;
  prompt: string;
  day: string | null;
  created_at: string;
  updated_at: string;
  kind?: "command" | "starter";
  follow_up_to?: string | null;
  progress?: string[];
  interpreter: "local-rules-v1" | "openai-structured-v1" | "provider-tool-v2";
  applied_revision: number | null;
  reverted_revision: number | null;
  output: {
    intent: { version: 1; action: "check" | "repair" | "route" | "build" | "move" | "focus"; day: string | null; pace: "standard" | "relaxed" | null } | null;
    model_usage?: { model: string; input_tokens: number; output_tokens: number; estimated_usd?: string | null } | null;
    check: Feasibility | null;
    proposal: ScheduleProposal | null;
    message: string | null;
    evidence_review?: EvidenceReview | null;
    variants?: StarterVariant[];
    trace: {
      tool: "load_run_context" | "interpret_request" | "model_dispatch" | "load_trip_evidence" | "lookup_places" | "routing_evidence" | "opening_evidence"
        | "check_schedule" | "repair_schedule" | "compare_route" | "build_schedule" | "research_validation" | "stage_proposal";
      outcome: "ok" | "needs_input" | "unavailable" | "proposal_ready" | "failed";
      elapsed_ms: number;
      provider?: string | null;
      policy_version?: string | null;
      evidence_count?: number | null;
    }[];
  } | null;
};

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function request<T>(path: string, method = "GET", payload?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/v1" + path, {
    method,
    signal,
    ...(payload ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {}),
  });
  if (response.status === 204) return undefined as T;
  // A crashed or unreachable server answers with plain text; show a readable message instead of a JSON parse error.
  const body = await response.json().catch(() => {
    throw new ApiError(response.status, response.ok ? "The server sent an unreadable answer. Try again." :
      response.status >= 500 ? "Something went wrong on our side. Try again in a moment." : "The request could not be completed.");
  });
  if (!response.ok) {
    const detail = typeof body.detail === "string" ? body.detail :
      body.detail?.map((issue: { msg: string }) => issue.msg.replace(/^Value error, /, "")).join(" ");
    throw new ApiError(response.status, detail || "The request could not be completed.");
  }
  return body;
}

export function tripDays(trip: Pick<TripInput, "start_date" | "end_date">): string[] {
  const day = new Date(trip.start_date + "T00:00:00Z");
  const end = new Date(trip.end_date + "T00:00:00Z");
  const dates = [];
  for (; day <= end; day.setUTCDate(day.getUTCDate() + 1)) dates.push(day.toISOString().slice(0, 10));
  return dates;
}

export function timezoneForDay(trip: Pick<Trip, "stages" | "timezone">, day: string) {
  return trip.stages.find(stage => stage.start_date <= day && day <= stage.end_date)?.timezone ?? trip.timezone;
}

export function dateLabel(value: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" }).format(new Date(value + "T00:00:00Z"));
}

export function dateRange(trip: Pick<TripInput, "start_date" | "end_date">) {
  return trip.start_date === trip.end_date
    ? dateLabel(trip.start_date, { month: "short", day: "numeric", year: "numeric" })
    : new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
        .formatRange(new Date(trip.start_date + "T00:00:00Z"), new Date(trip.end_date + "T00:00:00Z"));
}


export type CommitmentCategory = "flight" | "train" | "road" | "ferry" | "lodging" | "dining" | "activity" | "other";

export type Commitment = {
  category: CommitmentCategory | null; location: string; notes: string;
  departure_city: string | null; arrival_city: string | null; duration_minutes: number; active_days: string[];
  id: string; kind: "transfer" | "reservation"; title: string; trip_day: string; through_day: string;
  start: { day: string; time: string; timezone: string };
  end: { day: string; time: string; timezone: string };
};

export type StarterPace = "balanced" | "relaxed" | "active";
export type DraftPlace = Omit<SamplePlace, "id"> & { destination: string; article_id?: number | null };
export type StarterBrief = {
  pace: StarterPace;
  travelers: number;
  protect_arrival: boolean;
  interests: Category[];
  must_visit: string[];
  notes: string;
  places?: DraftPlace[];
};

export type StarterVariant = {
  id: string;
  pace: StarterPace;
  result: Feasibility;
  applied_revision?: number | null;
  reverted_revision?: number | null;
  visits: {
    catalog_id: string; name: string; day: string; duration_minutes: number;
    reason: "must_visit" | "interest" | "catalog";
    destination?: string | null;
    place?: DraftPlace | null;
  }[];
};

/** True when this browser has a session. Pages use it to skip account requests that would only fail for visitors. */
export function signedIn(): Promise<boolean> {
  // A failed request rejects: an API outage must not look like being signed out.
  return request<{ signed_in: boolean }>("/auth/session").then(value => value.signed_in);
}

/** One day's forecast from MET Norway (high, low, rain between 08:00 and 20:00). */
/** Sunrise and sunset in a day's city, local time; null where the sun doesn't rise or set that day. */
export type Daylight = { date: string; city: string; sunrise: string | null; sunset: string | null };
export type DayWeather = { date: string; city: string; high_c: number; low_c: number; rain_mm: number; source: "MET Norway" };

const OUTDOOR = /\b(park|gardens?|viewpoint|lookout|miradouro|beach|hike|trail|zoo|botanical|promenade|waterfront)\b/i;
/** A stop that is worse in the rain: nature, or a park, garden, viewpoint or beach by name. */
export function isOutdoor(stop: Activity) {
  return stop.place.category === "Nature" || OUTDOOR.test(stop.place.name);
}

/** On a rainy day (3 mm or more) with two or more outdoor stops, the dry day in the same city with the fewest. */
export function drySwap(day: string, activities: Activity[], weather: DayWeather[]) {
  const sky = weather.find(item => item.date === day);
  const outdoor = activities.filter(stop => stop.day === day && isOutdoor(stop)).length;
  if (!sky || sky.rain_mm < 3 || outdoor < 2) return null;
  const count = (date: string) => activities.filter(stop => stop.day === date && isOutdoor(stop)).length;
  const dry = weather.filter(item => item.date !== day && item.city === sky.city && item.rain_mm < 1)
    .sort((a, b) => count(a.date) - count(b.date) || a.date.localeCompare(b.date))[0];
  return { outdoor, rain: sky.rain_mm, dry: dry && count(dry.date) < outdoor ? dry : undefined };
}

/** What to pack, from the forecast alone (never from guesses about places). Empty without a forecast. */
export function packingHints(days: DayWeather[]): string[] {
  if (!days.length) return [];
  const hints: string[] = [];
  const wet = days.filter(day => day.rain_mm >= 1).length;
  const low = Math.min(...days.map(day => day.low_c));
  const high = Math.max(...days.map(day => day.high_c));
  if (wet) hints.push(`Rain on ${wet} of ${days.length} forecast ${days.length === 1 ? "day" : "days"}: pack an umbrella or a rain jacket.`);
  if (low <= 8) hints.push(`Lows of ${low} °C: bring a warm layer.`);
  if (high >= 28) hints.push(`Highs of ${high} °C: bring sun cream, a hat and water.`);
  return hints;
}

/** Something worth a look on a saved day: two sit-down meals at once, or too little time between two stops. */
export type DayCheck = {
  date: string; kind: "second_meal" | "transfer"; activity_id: string; other_id: string; message: string; gap_minutes: number | null;
};
