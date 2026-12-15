"use client";

import { ArrowDown, ArrowRight, ArrowUp, Camera, CalendarDays, ChevronDown, Compass, Heart, Landmark, MapPin, Minus, Plus, ShoppingBag, Sparkles, Trash2, Trees,
  Utensils, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { DraftPlaces } from "../../draft-places";
import { DestinationMap } from "../../destination-map";
import { DestinationShowcase } from "../../destination-showcase";
import { destinationPresets, type WorldPoint } from "../../destination-presets";
import { guideCity, journeyGuides } from "../../journey-guides";
import { DestinationPhotoCredit } from "../../destination-picture";
import { localDestinationPhoto } from "../../destination-photos";
import { PlannerShell } from "../../planner-shell";
import { TripShelf } from "../../trips/trip-library";
import { blankTripPreferences, TripDateFields, TripPreferenceFields } from "../../trip-preferences";
import { researchTerms, travelThemes, type TravelTheme } from "../../travel-interests";
import { ApiError, dateLabel, request, signedIn, type DraftPlace, type JourneyDraft, type SamplePlace, type StarterBrief, type Trip } from "../../types";

type City = "lisbon" | "chengdu";
type Destination = { name: string; timezone: string | null; days?: number | null };
type CityMatch = { id: string; name: string; region: string; country: string; timezone: string; latitude?: number; longitude?: number };
type RouteStop = { id: string; name: string; timezone: string; days?: number; arrival_day: boolean; cityId?: string;
  cityLabel?: string; cityMatches?: CityMatch[]; point?: WorldPoint };
type Brief = {
  destination: City | null;
  destinations: Destination[];
  start_date: string | null;
  end_date: string | null;
  duration_days?: number | null;
  travel_month?: string | null;
  pace: StarterBrief["pace"] | null;
  travelers: number | null;
  interests: StarterBrief["interests"];
  themes?: string[];
  must_visit: string[];
  protect_arrival: boolean;
  /** How the traveller wants their days, read from their words ("Friday: mostly shopping, no museums"). */
  wishes?: string[];
  questions: string[];
  interpretation: "local" | "model" | "local_fallback";
};

const destinations = {
  lisbon: { title: "Lisbon", country: "Portugal", image: "/lisbon.webp",
    example: "Plan three days in Lisbon from 2027-05-10 to 2027-05-12 for 2 travelers. Keep it relaxed with gardens and Belém Tower." },
  chengdu: { title: "Chengdu", country: "China", image: "/chengdu.jpg",
    example: "Plan 4 days in Chengdu starting May 12, 2027 for 2 travelers. I want a balanced pace, street food and Chengdu Panda Base." },
} as const;
/** "Beijing, China" → "Beijing" for the trip name, unless dropping the country makes two places look the same. */
function shortNames(names: string[]) {
  const short = names.map(name => name.split(",")[0].trim() || name);
  return new Set(short.map(name => name.toLowerCase())).size === short.length ? short : names;
}

// Example trips shown as cards. Each sets the prompt, and the photo follows the city it names.
const ideas = [
  { city: "Tokyo", title: "Tokyo, Kyoto and Osaka", meta: "10 days · trains between cities",
    prompt: "10 days in Japan: Tokyo, Kyoto and Osaka in April for a couple. Temples, gardens, street food and one day trip to Nara. Early starts." },
  { city: "Rome", title: "Rome for food lovers", meta: "4 days · balanced pace",
    prompt: "4 days in Rome in May for 2. Ancient sites in the mornings, long lunches, trattorias in Trastevere at night." },
  { city: "Lisbon", title: "Slow days in Lisbon", meta: "3 days · relaxed",
    prompt: destinations.lisbon.example, sample: "lisbon" as City },
  { city: "Chengdu", title: "Chengdu pandas and street food", meta: "4 days · balanced pace",
    prompt: destinations.chengdu.example, sample: "chengdu" as City },
] as const;

const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** What the page can read from the idea right away, before the full brief: shown as plain chips, never guessed. */
function spotted(text: string) {
  const lower = text.toLowerCase();
  const found: string[] = [];
  const days = lower.match(/(\d{1,2})\s*(?:-\s*)?(?:days?|nights?)/);
  if (days) found.push(`${days[1]} ${days[0].includes("night") ? "nights" : "days"}`);
  const month = months.find(name => word(name).test(lower));
  if (month) found.push(month[0].toUpperCase() + month.slice(1));
  else { const season = lower.match(/\b(spring|summer|autumn|fall|winter)\b/); if (season) found.push(season[1][0].toUpperCase() + season[1].slice(1)); }
  const group = lower.match(/\b(solo|couple|family|friends|for (\d{1,2})|(\d{1,2}) (?:people|travell?ers|adults))\b/);
  if (group) found.push(group[2] || group[3] ? `${group[2] || group[3]} travelers` : group[1][0].toUpperCase() + group[1].slice(1));
  for (const [stem, label] of [["food", "Food"], ["museum", "Museums"], ["temple", "Temples"], ["beach", "Beaches"], ["hik", "Hiking"],
    ["garden", "Gardens"], ["nightlife", "Nightlife"], ["shop", "Shopping"], ["art", "Art"], ["wine", "Wine"]] as const)
    if (new RegExp("\\b" + stem).test(lower)) found.push(label);
  return found.slice(0, 7);
}

const word = (value: string) => new RegExp("\\b" + value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b");

/** Cities from the preset list named in the idea, in the order they appear. */
function namedCities(text: string) {
  const lower = text.toLowerCase();
  return destinationPresets.map(city => ({ city, at: lower.search(word(city.name.toLowerCase())) }))
    .filter(item => item.at >= 0).sort((a, b) => a.at - b.at).map(item => item.city);
}
const categories = ["Culture", "Nature", "Food", "Sightseeing"] as const;
const visualInterests = [
  { value: "Culture", label: "Culture", icon: Landmark }, { value: "Nature", label: "Nature", icon: Trees },
  { value: "Food", label: "Food", icon: Utensils }, { value: "Sightseeing", label: "Sightseeing", icon: Camera },
  { value: "Shopping", label: "Shopping", icon: ShoppingBag },
] as const;
const WEEKDAY_WISH = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday):/;
const emptyBrief: Brief = { destination: null, destinations: [], start_date: null, end_date: null, pace: null, travelers: 1,
  interests: [], must_visit: [], protect_arrival: false, questions: [], interpretation: "local" };
const dayMs = 86400000;

function timezoneFor(name: string) {
  const city = name.split(",")[0].trim().toLowerCase();
  if (city === "lisbon" || city === "lisboa") return "Europe/Lisbon";
  if (city === "chengdu") return "Asia/Shanghai";
  return "";
}

function routeStops(values: Destination[]) {
  return values.map(value => ({ id: crypto.randomUUID(), name: value.name,
    timezone: value.timezone ?? timezoneFor(value.name), days: value.days ?? undefined, arrival_day: false }));
}

function cityName(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

function cityLabel(option: CityMatch) {
  return Array.from(new Set([option.name, option.region, option.country].filter(Boolean))).join(", ");
}

function chooseCity(stop: RouteStop, option: CityMatch, onlyMatch: boolean): RouteStop {
  const label = cityLabel(option);
  const name = onlyMatch && cityName(stop.name) === cityName(option.name) ? option.name
    : /^(Lisbon|Chengdu)$/i.test(option.name) ? `${option.name}, ${option.country}` : label;
  const point = option.latitude !== undefined && option.longitude !== undefined
    ? { name: option.name, lat: option.latitude, lon: option.longitude } : undefined;
  return { ...stop, name: name.length <= 120 ? name : option.name.slice(0, 120), timezone: option.timezone,
    cityId: option.id, cityLabel: label, cityMatches: undefined, point };
}

async function resolvePromptStop(stop: RouteStop): Promise<RouteStop> {
  if (stop.name.trim().length < 2) return stop;
  try {
    const matches = await request<CityMatch[]>(`/destinations/search?q=${encodeURIComponent(stop.name.trim())}`);
    const queryName = cityName(stop.name.split(",")[0]);
    const exact = matches.filter(option => cityName(option.name) === queryName);
    const choice = matches.length === 1 ? matches[0] : exact.length === 1 ? exact[0] : undefined;
    return choice ? chooseCity(stop, choice, matches.length === 1) : { ...stop, cityMatches: matches };
  } catch {
    return stop;
  }
}

function DestinationField({ number, value, automatic, initialMatches, onChange, onChoose }: {
  number: number; value: string; automatic?: boolean; initialMatches?: CityMatch[];
  onChange: (name: string) => void; onChoose: (option: CityMatch, onlyMatch: boolean) => void;
}) {
  const [matches, setMatches] = useState(initialMatches);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [edited, setEdited] = useState(false);
  const results = useRef<HTMLUListElement>(null);
  const current = useRef(value);
  useEffect(() => { current.current = value; });

  async function lookup() {
    const searched = value;
    setBusy(true); setFailed(false); setMatches(undefined);
    try {
      const options = await request<CityMatch[]>(`/destinations/search?q=${encodeURIComponent(searched.trim())}`);
      if (current.current === searched) setMatches(options);
    } catch { if (current.current === searched) setFailed(true); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!automatic || !edited || value.trim().length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setBusy(true);
      void request<CityMatch[]>(`/destinations/search?q=${encodeURIComponent(value.trim())}`, "GET", undefined, controller.signal)
        .then(result => { if (!controller.signal.aborted) setMatches(result); },
          () => { if (!controller.signal.aborted) setFailed(true); })
        .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    }, 290);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [value, automatic, edited]);

  return <div className="prompt-city-field">
    <label>Destination {number}<input value={value} required maxLength={120} placeholder="City or country" autoComplete="off"
      onKeyDown={event => {
        if (event.key === "Escape") { setMatches(undefined); setEdited(false); setBusy(false); }
        if (event.key === "ArrowDown" && results.current) {
          event.preventDefault();
          results.current.querySelector("button")?.focus();
        }
      }}
      onChange={event => { setMatches(undefined); setFailed(false); setBusy(false); setEdited(true); onChange(event.target.value); }} /></label>
    {!automatic && <button type="button" className="button quiet" disabled={busy || value.trim().length < 2} onClick={() => void lookup()}>
      {busy ? "Looking up cities…" : "Find matching cities"}</button>}
    {automatic && busy && <small role="status">Finding cities…</small>}
    {failed && <p role="status">City lookup is unavailable. You can enter the destination and time zone.</p>}
    {matches && (matches.length ? <ul ref={results} aria-label={`City matches for destination ${number}`}>{matches.map(option =>
      <li key={option.id}><button type="button" className="button quiet" onClick={() => {
        onChoose(option, matches.length === 1); setEdited(false); setMatches(undefined);
      }}><strong>{cityLabel(option)}</strong><small>{option.timezone}</small></button></li>
    )}</ul> : <p role="status">No matching city. You can enter the destination and time zone.</p>)}
  </div>;
}

export function PromptPlanner({ structured = false, initialDestination, signedOut = false }: {
  structured?: boolean; initialDestination?: (typeof destinationPresets)[number];
  /** The server saw no session cookie, so the trip shelf can show its signed-out state at once. */
  signedOut?: boolean;
}) {
  const router = useRouter();
  const resumeKey = structured ? "tripweave.structured-brief" : "tripweave.prompt-brief";
  const [prompt, setPrompt] = useState("");
  const [brief, setBrief] = useState<Brief | undefined>(structured ? emptyBrief : undefined);
  const [preferences, setPreferences] = useState(blankTripPreferences);
  const [route, setRoute] = useState<RouteStop[]>(structured && initialDestination ? [{
    id: "first", name: initialDestination.name + ", " + initialDestination.country,
    timezone: initialDestination.zone, arrival_day: false,
    point: { name: initialDestination.name, lat: initialDestination.lat, lon: initialDestination.lon },
  }] : []);
  const [panel, setPanel] = useState<"origin" | "where" | "when" | "prefs" | null>(null);
  const [query, setQuery] = useState("");
  const [lookup, setLookup] = useState<{ query: string; status: "busy" | "done" | "failed"; matches: CityMatch[] }>();
  const card = useRef<HTMLFormElement>(null);
  const suggestionList = useRef<HTMLUListElement>(null);
  const triggers = useRef<Record<string, HTMLElement | null>>({});
  const [places, setPlaces] = useState<DraftPlace[]>([]);
  const [undated, setUndated] = useState(structured);
  const [manual, setManual] = useState(false);
  const [draftLength, setDraftLength] = useState(6);
  const [travelMonth, setTravelMonth] = useState("");
  const [city, setCity] = useState<City>("lisbon");
  const [busy, setBusy] = useState<"reading" | "researching" | "creating">();
  const [aiPlanning, setAiPlanning] = useState(false);
  // The submit button waits for the answer, or a quick click would take the no-AI path and leave an empty draft.
  const [aiKnown, setAiKnown] = useState(false);
  const [error, setError] = useState("");
  const [needsAccount, setNeedsAccount] = useState(false);
  const [canUseModel, setCanUseModel] = useState(false);
  const [modelConsent, setModelConsent] = useState(false);
  const [catalog, setCatalog] = useState<SamplePlace[]>([]);
  const preferredPace = useRef<StarterBrief["pace"] | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const submission = useRef<{ body: string; key: string } | undefined>(undefined);
  const researched = useRef<{ key: string; places: DraftPlace[] } | undefined>(undefined);
  const cover = destinations[city];
  const reviewing = Boolean(brief);
  const startTime = brief?.start_date ? Date.parse(brief.start_date) : NaN;
  const length = undated ? draftLength : brief?.end_date ? (Date.parse(brief.end_date) - startTime) / dayMs + 1 : NaN;
  const lengthValid = Number.isInteger(length) && length >= 1 && length <= 60;
  const confirmations = route.map((stop, index) => ({ name: stop.name.trim(), timezone: stop.timezone.trim(), arrival_day: stop.arrival_day,
    days: lengthValid ? route.length === 1 ? length : stop.days ?? (Math.floor(length / route.length) + (index < length % route.length ? 1 : 0)) : stop.days ?? 1 }));
  const names = [...new Set(confirmations.map(item => item.name).filter(Boolean))];
  const uniqueNames = new Set(names.map(name => name.toLowerCase())).size === route.length;
  const canCreate = lengthValid && names.length > 0 && names.length === route.length &&
    uniqueNames && confirmations.every(stop => stop.timezone && stop.days > 0) && confirmations.reduce((total, stop) => total + stop.days, 0) === length;

  useEffect(() => {
    if (reviewing && !structured) heading.current?.focus();
  }, [reviewing, structured]);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(resumeKey);
      if (saved) {
        const value = JSON.parse(saved) as { brief: Brief; preferences: typeof blankTripPreferences; route?: RouteStop[]; places?: DraftPlace[];
          undated?: boolean; manual?: boolean; draftLength?: number; travelMonth?: string };
        if (value.brief) {
          // eslint-disable-next-line react-hooks/set-state-in-effect -- restores the saved draft from sessionStorage after mount, so the server and first client render match
          setBrief(value.brief);
          setCity(value.brief.destination ?? "lisbon");
          setPreferences(value.preferences ?? blankTripPreferences);
          setRoute(value.route ?? routeStops(value.brief.destinations ?? (value.brief.destination ?
            [{ name: destinations[value.brief.destination].title, timezone: null }] : [])));
          setPlaces(value.places ?? []);
          setUndated(value.undated ?? false);
          setManual(value.manual ?? false);
          setDraftLength(value.draftLength ?? 6);
          setTravelMonth(value.travelMonth ?? "");
        }
        sessionStorage.removeItem(resumeKey);
      }
      if (!saved && new URLSearchParams(window.location.search).get("start") === "undated") {
        setUndated(true);
        setManual(true);
        setBrief({ destination: null, destinations: [], start_date: null, end_date: null, pace: "balanced", travelers: 1,
          interests: [], must_visit: [], protect_arrival: false, questions: [], interpretation: "local" });
        setRoute(routeStops([{ name: "", timezone: null }]));
      }
    } catch { /* The planner works without browser storage. */ }
    let live = true;
    request<SamplePlace[]>("/sample/places").then(data => { if (live) setCatalog(data); }, () => {});
    request<{ available: boolean }>("/assistant/capabilities").then(data => { if (live) setAiPlanning(data.available); }, () => {})
      .finally(() => { if (live) setAiKnown(true); });
    // Saved pace and model help belong to an account; a visitor has neither, so they are not asked for.
    void signedIn().then(known => {
      if (!known || !live) return;
      request<{ pace: StarterBrief["pace"]; reuse_pace: boolean }>("/settings").then(data => {
        if (live && data.reuse_pace) {
          preferredPace.current = data.pace;
          if (structured) setBrief(current => current && !current.pace ? { ...current, pace: data.pace } : current);
        }
      }, () => {});
      request<{ model_assistance: boolean }>("/trip-briefs/capabilities").then(data => {
        if (live) setCanUseModel(data.model_assistance);
      }, () => {});
    }, () => {});
    return () => { live = false; };
  }, [resumeKey, structured]);

  function update(values: Partial<Brief>) {
    setBrief(current => current && { ...current, ...values });
    setError("");
  }

  // Giving focus back to the destination box must not reopen its own list, or Done would never close it.
  const returningFocus = useRef(false);
  const focusTrigger = useCallback((name: NonNullable<typeof panel>) => {
    requestAnimationFrame(() => {
      returningFocus.current = true;
      triggers.current[name]?.focus();
      returningFocus.current = false;
    });
  }, []);

  function closePanel(name: NonNullable<typeof panel>) {
    setPanel(current => current === name ? null : current);
    focusTrigger(name);
  }

  function addDestination(name: string, timezone: string, cityId?: string, point?: WorldPoint) {
    setRoute(current => {
      const kept = current.filter(stop => stop.name.trim());
      if (kept.length >= 10 || kept.some(stop => stop.name.trim().toLowerCase() === name.trim().toLowerCase())) return kept;
      return [...kept, { id: crypto.randomUUID(), name, timezone, arrival_day: false, cityId, point }];
    });
    setQuery("");
    setError("");
    requestAnimationFrame(() => triggers.current.where?.focus());
  }

  function removeDestination(id: string) {
    const removed = route.find(stop => stop.id === id);
    setRoute(current => current.filter(stop => stop.id !== id));
    if (removed) setPlaces(current => current.filter(place => place.destination !== removed.name.trim()));
  }

  useEffect(() => {
    const text = query.trim();
    if (!structured || text.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLookup({ query: text, status: "busy", matches: [] });
      request<CityMatch[]>(`/destinations/search?q=${encodeURIComponent(text)}`, "GET", undefined, controller.signal)
        .then(matches => { if (!controller.signal.aborted) setLookup({ query: text, status: "done", matches }); },
          () => { if (!controller.signal.aborted) setLookup({ query: text, status: "failed", matches: [] }); });
    }, 290);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, structured]);

  useEffect(() => {
    if (!panel) return;
    const anchor = () => card.current?.querySelector(`[data-panel="${panel}"]`);
    // Dismiss on click, not pointerdown: on phones the panels sit in the page flow, so closing one early
    // would move the button under the finger. Another panel's trigger toggles panels itself, and a control
    // that removed itself (a chip's remove button) no longer counts as outside.
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || !target.isConnected || anchor()?.contains(target)) return;
      if (Object.values(triggers.current).some(trigger => trigger?.contains(target))) return;
      setPanel(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const open = panel;
      setPanel(null);
      focusTrigger(open);
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("click", onClick); document.removeEventListener("keydown", onKey); };
  }, [panel, focusTrigger]);

  function moveDestination(index: number, offset: number) {
    setRoute(current => {
      const ordered = [...current];
      const [stop] = ordered.splice(index, 1);
      ordered.splice(index + offset, 0, stop);
      return ordered;
    });
  }

  async function interpret() {
    setBusy("reading");
    setError("");
    setNeedsAccount(false);
    const useModel = canUseModel && modelConsent;
    setModelConsent(false);
    try {
      const readLocally = () => request<Brief>("/trip-briefs/interpret", "POST", { prompt });
      let interpreted: Brief;
      if (useModel) {
        try { interpreted = await request<Brief>("/trip-briefs/model-interpret", "POST", { prompt, consent: true }); }
        catch (cause) {
          if (!(cause instanceof ApiError && [401, 403, 429, 503].includes(cause.status))) throw cause;
          interpreted = { ...await readLocally(), interpretation: "local_fallback" };
        }
      } else {
        interpreted = await readLocally();
      }
      const resolved = await Promise.all(routeStops(interpreted.destinations ?? []).map(resolvePromptStop));
      setBrief({ ...interpreted, pace: interpreted.pace ?? preferredPace.current ?? "balanced" });
      // Nightlife, scenic views and the like are themes on the trip form, not place categories.
      const themes = (interpreted.themes ?? []).filter((theme): theme is TravelTheme => theme in travelThemes);
      if (themes.length) setPreferences(current => ({ ...current, themes: [...new Set([...(current.themes ?? []), ...themes])] }));
      setRoute(resolved);
      setPlaces([]);
      setUndated(!interpreted.start_date && !interpreted.end_date);
      setDraftLength(interpreted.duration_days ?? 6);
      setTravelMonth(interpreted.travel_month ?? "");
      if (interpreted.destination) setCity(interpreted.destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read your trip idea.");
    } finally { setBusy(undefined); }
  }

  // Flexible dates: the AI still plans real days, so give the trip a placeholder start (the chosen month, else a month out).
  // The studio's "Choose dates" button changes it later.
  function placeholderDates(days: number) {
    const now = new Date();
    const month = Number(travelMonth);
    const start = month ? new Date(Date.UTC(now.getUTCMonth() + 1 >= month ? now.getUTCFullYear() + 1 : now.getUTCFullYear(), month - 1, 1)) :
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 30));
    const end = new Date(start.getTime() + (Math.max(days, 1) - 1) * dayMs);
    return { start_date: start.toISOString().slice(0, 10), end_date: end.toISOString().slice(0, 10) };
  }

  async function create(research = false, generate = true) {
    if (!brief || !canCreate) return;
    // An undated trip gets placeholder dates (the studio's "Choose dates" changes them), so the AI plans it too.
    const flexibleAi = aiPlanning && generate && undated && (structured || !manual);
    setBusy("creating");
    setError("");
    setNeedsAccount(false);
    const input = {
      name: (shortNames(names).join(" · ").slice(0, 115) + " trip").trim(),
      destinations: confirmations,
      ...(flexibleAi ? placeholderDates(draftLength) : { start_date: brief.start_date, end_date: brief.end_date }),
      placeholder_dates: flexibleAi,
      brief: {
        pace: brief.pace ?? "balanced", travelers: brief.travelers ?? 1, protect_arrival: brief.protect_arrival,
        interests: brief.interests, must_visit: brief.must_visit.filter(id => cityPlaces.some(place => place.id === id)),
        // The request itself, so the planner keeps to day wishes the form has no field for ("leave Friday evening free").
        notes: prompt.trim(),
        places: places.filter(place => names.includes(place.destination)),
      },
      preferences,
      generate,
    };
    const draftInput = { name: input.name, destinations: confirmations.map((stop, index) => ({ ...stop,
      arrival_day: stop.arrival_day || (index === 0 && brief.protect_arrival) })),
      preferences: { ...preferences, pace: input.brief.pace, interests: input.brief.interests },
      travel_month: travelMonth || null, travelers: input.brief.travelers };
    // With the live AI assistant on the server, a dated trip is created empty and the assistant plans every day in the studio.
    // "Create it myself" passes generate=false; the structured page also asks for research before generating.
    const aiPlan = aiPlanning && generate && (research || !structured) && (flexibleAi || (!undated && Boolean(brief.start_date)));
    const complete = research && structured && !aiPlan;
    const usesDraft = !aiPlan && (undated || complete);
    if (aiPlan) input.generate = false;
    async function asTraveler<T>(callback: () => Promise<T>) {
      try { return await callback(); }
      catch (cause) {
        if (!(cause instanceof ApiError && cause.status === 401)) throw cause;
        await request("/auth/guest", "POST");
        return callback();
      }
    }

    try {
      if (!usesDraft && !aiPlan && research && !input.brief.places.length && !cityPlaces.length) {
        const terms = researchTerms({ interests: brief.interests, themes: preferences.themes }).slice(0, 2);
        const researchKey = JSON.stringify([confirmations, terms]);
        if (researched.current?.key === researchKey) input.brief.places = [...researched.current.places];
        else {
          setBusy("researching");
          for (const stop of route) {
            if (input.brief.places.length >= 30) break;
            const destination = stop.name.trim();
            for (const keywords of terms.length ? terms : ["museum"]) {
              try {
                const result = await asTraveler(() => request<{ places: Omit<DraftPlace, "destination" | "duration_minutes">[] }>(
                  "/trip-briefs/place-references", "POST", { ...(stop.cityId ? { city_id: stop.cityId } : { article: destination }), keywords, match_titles: true }));
                for (const place of result.places.slice(0, 4)) {
                  if (input.brief.places.length === 30) break;
                  if (input.brief.places.some(item => item.destination === destination && item.name === place.name)) continue;
                  input.brief.places.push({ ...place, destination, duration_minutes: 60 });
                }
              } catch (cause) {
                if (cause instanceof ApiError && cause.status === 401) throw cause;
              }
            }
          }
          researched.current = { key: researchKey, places: input.brief.places };
          setBusy("creating");
        }
      }
      const body = JSON.stringify(usesDraft ? draftInput : input);
      if (submission.current?.body !== body) submission.current = { body, key: crypto.randomUUID() };
      const requestKey = submission.current.key;
      const trip = await asTraveler((): Promise<Trip | JourneyDraft> =>
        usesDraft ? request<JourneyDraft>("/journey-drafts", "POST", { ...draftInput, request_key: requestKey }) :
          request<Trip>("/trips/from-brief", "POST", { ...input, request_key: requestKey }));
      const studio = "/trips/" + trip.id + "/studio";
      if (usesDraft && research) {
        try {
          sessionStorage.setItem("tripweave.research-draft", trip.id);
          if (complete) {
            const mustVisits = cityPlaces.filter(place => input.brief.must_visit.includes(place.id)).flatMap(place => {
              const destination = names.find(name => place.id.startsWith("lisbon-") ? /^(?:lisbon|lisboa)(?:, portugal)?$/i.test(name) : /^chengdu(?:, china)?$/i.test(name));
              return destination ? [{ ...place, destination }] : [];
            });
            sessionStorage.setItem(`tripweave.plan-places:${trip.id}`, JSON.stringify([...input.brief.places, ...mustVisits]));
          }
        }
        catch { /* Planner can still start research manually. */ }
      }
      const draftQuery = new URLSearchParams();
      if (complete) draftQuery.set("plan", "full");
      if (complete && !undated && brief.start_date) draftQuery.set("start", brief.start_date);
      if (aiPlan) draftQuery.set("ai", "plan");
      router.push(studio + (draftQuery.size ? `?${draftQuery}` : usesDraft || !generate ? "" : "#draft-days"));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) setNeedsAccount(true);
      else setError(cause instanceof Error ? cause.message : "Could not generate drafts.");
      setBusy(undefined);
    }
  }

  const cityPlaces = catalog.filter(place => names.some(name => place.id.startsWith("lisbon-") ?
    /^(?:lisbon|lisboa)(?:, portugal)?$/i.test(name) : /^chengdu(?:, china)?$/i.test(name)));
  // The photo follows the first city the idea names; before anything is typed it shows the first example trip.
  const heroCity = namedCities(reviewing ? names.join(" · ") : prompt)[0] ??
    (!reviewing && !prompt.trim() ? destinationPresets.find(item => item.name === ideas[0].city) : undefined);
  const heroPhoto = heroCity && localDestinationPhoto(heroCity.name);
  const otherStops = reviewing ? names.length - 1 : 0;
  const photoCity = !reviewing || (names.length === 1 && Boolean(heroPhoto));
  const seen = brief ? [] : spotted(prompt);
  if (structured && brief) {
    const named = route.filter(stop => stop.name.trim());
    const guide = named.length === 1 ? journeyGuides.find(item => {
      const city = guideCity(item);
      return cityName(named[0].name.split(",")[0]) === cityName(city.name) && named[0].timezone === city.zone;
    }) : undefined;
    const text = query.trim();
    const found = lookup?.query === text ? lookup : undefined;
    const searching = text.length >= 2 && (!found || found.status === "busy");
    const monthName = (value: string) => new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2027, Number(value) - 1, 1)));
    const thisMonth = new Date().getMonth();
    const months = Array.from({ length: 12 }, (_, index) => String((thisMonth + index) % 12 + 1).padStart(2, "0"));
    const whenSummary = undated ? `Any dates${travelMonth ? " in " + monthName(travelMonth) : ""} · ${draftLength || "?"} ${draftLength === 1 ? "day" : "days"}` :
      brief.start_date && brief.end_date && lengthValid ? `${dateLabel(brief.start_date, { month: "short", day: "numeric" })} – ${dateLabel(brief.end_date, { month: "short", day: "numeric", year: "numeric" })} · ${length} ${length === 1 ? "day" : "days"}` :
      "Select dates";
    const preferenceCount = [preferences.companions, preferences.accommodation, preferences.rhythm, preferences.budget, preferences.instructions].filter(Boolean).length +
      brief.interests.length + (preferences.themes?.length ?? 0) + (brief.protect_arrival ? 1 : 0) + brief.must_visit.length;
    const blocker = !named.length ? "Add a destination to continue." : !lengthValid ? undated ? "Choose how many days you’ll travel." : "Choose a start and end date, up to 60 days." :
      !confirmations.every(stop => stop.timezone) ? "Add a time zone for each destination under Heading to." :
      !uniqueNames ? "Each destination can appear once." : !canCreate ? "Assign every trip day to a destination under Heading to." : "";
    const suggestions = destinationPresets.filter(city => city.continent !== "Antarctica" && !named.some(stop => stop.name.split(",")[0].trim().toLowerCase() === city.name.toLowerCase())).slice(0, 8);
    const choiceSet = <T extends string>(legend: string, options: readonly T[], value: T | "", onChange: (value: T | "") => void, clearable = true) =>
      <fieldset className="tp-choice"><legend>{legend}</legend><div className="tp-chips">
        {options.map(option => <button key={option} type="button" className="tp-chip" aria-pressed={value === option}
          onClick={() => onChange(clearable && value === option ? "" : option)}>{option}</button>)}
      </div></fieldset>;
    const toggle = (name: NonNullable<typeof panel>) => setPanel(current => current === name ? null : name);

    const wherePanel = <div className="tp-pop tp-pop-where" id="plan-where-panel" role="dialog" aria-label="Destinations">
      {text.length >= 2 ? <>
        <p className="tp-pop-title">{searching ? "Finding places…" : "Matching places"}</p>
        <ul className="tp-suggest" ref={suggestionList}>
          {found?.matches.map(option => {
            const label = cityLabel(option);
            return <li key={option.id}><button type="button" onClick={() => {
              const simple = /^(Lisbon|Chengdu)$/i.test(option.name) ? `${option.name}, ${option.country}` : label;
              addDestination(simple.length <= 120 ? simple : option.name.slice(0, 120), option.timezone, option.id,
                option.latitude !== undefined && option.longitude !== undefined ? { name: option.name, lat: option.latitude, lon: option.longitude } : undefined);
            }}><MapPin size={16} aria-hidden="true" /><span><strong>{label}</strong><small>{option.timezone}</small></span></button></li>;
          })}
          {!searching && <li><button type="button" onClick={() => addDestination(text.slice(0, 120), timezoneFor(text))}>
            <Plus size={16} aria-hidden="true" /><span><strong>Use “{text.slice(0, 60)}”</strong><small>You can add its time zone below</small></span></button></li>}
        </ul>
        {found?.status === "failed" && <p role="status" className="tp-pop-note">City lookup is unavailable. You can enter the destination and time zone.</p>}
        {found?.status === "done" && !found.matches.length && <p role="status" className="tp-pop-note">No matching city. You can enter the destination and time zone.</p>}
      </> : <>
        <p className="tp-pop-title">You might enjoy these places</p>
        <ul className="tp-suggest tp-suggest-photos" ref={suggestionList}>{suggestions.map(city => <li key={city.slug}>
          <button type="button" onClick={() => addDestination(city.name + ", " + city.country, city.zone, undefined, { name: city.name, lat: city.lat, lon: city.lon })}>
            <Image src={`/destinations/${city.slug}.webp`} alt="" width={44} height={44} /><span><strong>{city.name}</strong><small>{city.country}</small></span>
          </button></li>)}</ul>
        <Link className="tp-pop-credit" href="/photography">Photo credits</Link>
      </>}
      {named.length > 0 && <section className="tp-route-edit" aria-label="Route details">
        <h3>Your route</h3>
        <ol>{route.map((stop, index) => stop.name.trim() ? <li key={stop.id}>
          <span className="tp-route-index" aria-hidden="true">{index + 1}</span>
          <div className="tp-route-fields">
            <strong>{stop.name}</strong>
            <div className="tp-route-inputs">
              <label>Time zone for destination {index + 1}<input value={stop.timezone} maxLength={80} placeholder="e.g. Asia/Tokyo"
                onChange={event => setRoute(current => current.map(item => item.id === stop.id ? { ...item, timezone: event.target.value } : item))} /></label>
              {route.length > 1 && <label>Days at destination {index + 1}<input type="number" min={1} max={60} value={confirmations[index].days || ""}
                onChange={event => setRoute(current => current.map(item => item.id === stop.id ? { ...item, days: event.target.valueAsNumber || 0 } : item))} /></label>}
            </div>
            <label className="tp-check"><input type="checkbox" checked={stop.arrival_day} onChange={event => setRoute(current =>
              current.map(item => item.id === stop.id ? { ...item, arrival_day: event.target.checked } : item))} /> First day is a travel day</label>
          </div>
          <div className="tp-route-order">
            {route.length > 1 && <>
              <button type="button" className="tp-icon-button" aria-label={`Move destination ${index + 1} earlier`} disabled={index === 0} onClick={() => moveDestination(index, -1)}><ArrowUp size={15} aria-hidden="true" /></button>
              <button type="button" className="tp-icon-button" aria-label={`Move destination ${index + 1} later`} disabled={index === route.length - 1} onClick={() => moveDestination(index, 1)}><ArrowDown size={15} aria-hidden="true" /></button>
            </>}
            <button type="button" className="tp-icon-button" aria-label={`Remove destination ${index + 1}`} onClick={() => removeDestination(stop.id)}><Trash2 size={15} aria-hidden="true" /></button>
          </div>
        </li> : null)}</ol>
        {lengthValid && route.length > 1 && <p role="status" className="tp-pop-note">{confirmations.reduce((total, stop) => total + stop.days, 0)} of {length} trip days assigned.</p>}
      </section>}
      {!undated && named.length > 0 && <DraftPlaces destinations={names} places={places.filter(place => names.includes(place.destination))} onChange={setPlaces}
        cityIds={Object.fromEntries(route.flatMap(stop => stop.cityId ? [[stop.name.trim(), stop.cityId]] : []))} open={cityPlaces.length === 0} />}
      <div className="tp-pop-foot"><span className="tp-spacer" /><button type="button" className="button primary" onClick={() => closePanel("where")}>Done</button></div>
    </div>;

    const whenPanel = <div className="tp-pop tp-pop-when" id="plan-when-panel" role="dialog" aria-label="Dates and duration">
      <div className="tp-seg" role="radiogroup" aria-label="Date type">
        <label><input type="radio" name="date-mode" checked={!undated} onChange={() => setUndated(false)} /><span>Exact dates</span></label>
        <label><input type="radio" name="date-mode" checked={undated} onChange={() => setUndated(true)} /><span>I’m flexible</span></label>
      </div>
      {undated ? <>
        <div className="tp-pop-row">
          <h3 id="plan-days-title">Days</h3>
          <div className="tp-stepper">
            <button type="button" className="tp-icon-button" aria-label="Fewer days" disabled={draftLength <= 1} onClick={() => setDraftLength(value => Math.max(1, (value || 1) - 1))}><Minus size={15} aria-hidden="true" /></button>
            <label className="sr-only" htmlFor="plan-days">Trip duration (days)</label>
            <input id="plan-days" type="number" min={1} max={60} value={draftLength || ""} onChange={event => setDraftLength(event.target.valueAsNumber || 0)} />
            <button type="button" className="tp-icon-button" aria-label="More days" disabled={draftLength >= 60} onClick={() => setDraftLength(value => Math.min(60, (value || 0) + 1))}><Plus size={15} aria-hidden="true" /></button>
          </div>
        </div>
        <div className="tp-chip-grid" role="group" aria-labelledby="plan-days-title">
          {[1, 2, 3, 4, 5, 6, 7].map(days => <button key={days} type="button" className="tp-chip" aria-pressed={draftLength === days} onClick={() => setDraftLength(days)}>
            {days} {days === 1 ? "day" : "days"}</button>)}
        </div>
        {guide && <button type="button" className="tp-chip tp-duration-tip" aria-pressed={draftLength === guide.days.length}
          onClick={() => setDraftLength(guide.days.length)}>
          <Compass size={15} aria-hidden="true" /> Recommended for {guideCity(guide).name} · {guide.days.length} days
        </button>}
        <h3 id="plan-month-title">Month <small>optional</small></h3>
        <div className="tp-chip-grid" role="group" aria-label="Preferred travel month (optional)">
          <button type="button" className="tp-chip" aria-pressed={!travelMonth} onClick={() => setTravelMonth("")}>Any month</button>
          {months.map(value => <button key={value} type="button" className="tp-chip" aria-pressed={travelMonth === value} onClick={() => setTravelMonth(value)}>{monthName(value)}</button>)}
        </div>
      </> : <>
        <div className="tp-date-pair">
          <label>Start date<input type="date" value={brief.start_date ?? ""} onChange={event => update({ start_date: event.target.value || null })} /></label>
          <label>End date<input type="date" min={brief.start_date ?? undefined} value={brief.end_date ?? ""} onChange={event => update({ end_date: event.target.value || null })} /></label>
        </div>
        <p className="tp-pop-note">{lengthValid ? `${length} ${length === 1 ? "day" : "days"} on the calendar.` : "Choose dates up to 60 days apart."}</p>
      </>}
      <div className="tp-pop-foot"><span className="tp-spacer" /><button type="button" className="button primary" onClick={() => closePanel("when")}>Confirm</button></div>
    </div>;

    const prefsPanel = <div className="tp-pop tp-pop-prefs" id="plan-prefs-panel" role="dialog" aria-label="Travel preferences">
      <div className="tp-prefs-options">
        {choiceSet("Travel companions", ["Solo", "Couple", "Family", "Friends"] as const, preferences.companions, companions => {
          setPreferences({ ...preferences, companions });
          // Solo and Couple fix the headcount; Family and Friends need at least three, and keep a larger group.
          const count = { Solo: 1, Couple: 2 }[companions as string];
          if (count) update({ travelers: count });
          else if (companions && (brief.travelers ?? 1) < 3) update({ travelers: 3 });
        })}
        <div className="tp-pop-row">
          <h3>Travelers</h3>
          <div className="tp-stepper">
            <button type="button" className="tp-icon-button" aria-label="Fewer travelers" disabled={(brief.travelers ?? 1) <= 1} onClick={() => update({ travelers: Math.max(1, (brief.travelers ?? 1) - 1) })}><Minus size={15} aria-hidden="true" /></button>
            <label className="sr-only" htmlFor="plan-travelers">Travelers</label>
            <input id="plan-travelers" type="number" min={1} max={20} value={brief.travelers ?? ""} onChange={event => update({ travelers: event.target.valueAsNumber || null })} />
            <button type="button" className="tp-icon-button" aria-label="More travelers" disabled={(brief.travelers ?? 1) >= 20} onClick={() => update({ travelers: Math.min(20, (brief.travelers ?? 0) + 1) })}><Plus size={15} aria-hidden="true" /></button>
          </div>
        </div>
        <fieldset className="tp-choice"><legend>Travel style</legend><div className="tp-chips">
          {visualInterests.map(({ value, label, icon: Icon }) => <label key={value} className="tp-chip"><input type="checkbox" checked={brief.interests.includes(value)}
            onChange={event => update({ interests: event.target.checked ? [...brief.interests, value] : brief.interests.filter(item => item !== value) })} />
            <Icon size={15} aria-hidden="true" />{label}</label>)}
          {(Object.keys(travelThemes) as TravelTheme[]).map(theme => <label key={theme} className="tp-chip">
            <input type="checkbox" checked={preferences.themes?.includes(theme) ?? false} onChange={event => {
              const selected = preferences.themes ?? [];
              setPreferences({ ...preferences, themes: event.target.checked ? [...selected, theme] : selected.filter(item => item !== theme) });
            }} />{theme}</label>)}
        </div></fieldset>
        <fieldset className="tp-choice"><legend>Travel pace</legend><div className="tp-chips">
          {([["relaxed", "Relaxed"], ["balanced", "Balanced"], ["active", "Active"]] as const).map(([value, label]) =>
            <button key={value} type="button" className="tp-chip" aria-pressed={(brief.pace ?? "balanced") === value} onClick={() => update({ pace: value })}>{label}</button>)}
        </div></fieldset>
        {choiceSet("Accommodation", ["Hotel", "Apartment", "Hostel"] as const, preferences.accommodation, accommodation => setPreferences({ ...preferences, accommodation }))}
        {choiceSet("Day’s rhythm", ["Early starts", "Later starts", "Flexible"] as const, preferences.rhythm, rhythm => setPreferences({ ...preferences, rhythm }))}
        <label className="tp-check"><input type="checkbox" checked={brief.protect_arrival} onChange={event => update({ protect_arrival: event.target.checked })} /> Leave arrival day open</label>
        {!!cityPlaces.length && <fieldset className="tp-choice"><legend>Must-visit places <small>up to 3</small></legend><div className="tp-chips">
          {cityPlaces.map(place => <label key={place.id} className="tp-chip"><input type="checkbox" checked={brief.must_visit.includes(place.id)}
            disabled={brief.must_visit.length >= 3 && !brief.must_visit.includes(place.id)}
            onChange={event => update({ must_visit: event.target.checked ? [...brief.must_visit, place.id] : brief.must_visit.filter(id => id !== place.id) })} />{place.name}</label>)}
        </div></fieldset>}
        <label className="tp-field-stack">Budget range and currency<input value={preferences.budget} maxLength={120} placeholder="e.g. 900–1,200 EUR"
          onChange={event => setPreferences({ ...preferences, budget: event.target.value })} /></label>
        <label className="tp-field-stack">Other needs<textarea value={preferences.instructions} maxLength={600} rows={3} placeholder="Accessibility, dietary needs, anything else"
          onChange={event => setPreferences({ ...preferences, instructions: event.target.value })} />
          <small className="tp-count">{preferences.instructions.length}/600</small></label>
      </div>
      <div className="tp-pop-foot">
        <button type="button" className="tp-link-button" onClick={() => {
          setPreferences(current => ({ ...blankTripPreferences, origin: current.origin, themes: [] }));
          update({ interests: [], pace: preferredPace.current ?? "balanced", protect_arrival: false, must_visit: [] });
        }}>Clear</button>
        <span className="tp-spacer" />
        <button type="button" className="button primary" onClick={() => closePanel("prefs")}>Confirm</button>
      </div>
    </div>;

    return <PlannerShell active="plan" map={<><DestinationMap label="Trip destination map" points={named.flatMap(stop => stop.point ? [stop.point] : [])} />
      {!named.some(stop => stop.point) && <DestinationShowcase />}</>}>
      <form className="tp-plan-card" ref={card} onSubmit={event => { event.preventDefault(); setPanel(null); void create(true); }}>
        <div className="tp-plan-top">
          <h1>Plan a trip</h1>
          <Link className="tp-link-button" href="/plan/prompt"><Sparkles size={15} aria-hidden="true" /> Start from a prompt</Link>
        </div>
        <div className="tp-anchor tp-origin" data-panel="origin">
          <button type="button" className="tp-origin-button" ref={element => { triggers.current.origin = element; }} aria-expanded={panel === "origin"}
            aria-controls={panel === "origin" ? "plan-origin-panel" : undefined} onClick={() => toggle("origin")}>
            Starting from <strong>{preferences.origin || "Any"}</strong><ChevronDown size={15} aria-hidden="true" /></button>
          {preferences.origin && <button type="button" className="tp-icon-button tp-origin-clear" aria-label="Clear starting location"
            onClick={() => setPreferences({ ...preferences, origin: "" })}><X size={14} aria-hidden="true" /></button>}
          {panel === "origin" && <div className="tp-pop tp-pop-origin" id="plan-origin-panel" role="dialog" aria-label="Starting location">
            <label className="tp-field-stack">Starting location<input value={preferences.origin} maxLength={120} list="plan-origins" autoComplete="off"
              placeholder="City you’re leaving from" autoFocus onChange={event => setPreferences({ ...preferences, origin: event.target.value })}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); closePanel("origin"); } }} /></label>
            <datalist id="plan-origins">{destinationPresets.filter(city => city.continent !== "Antarctica").map(city => <option key={city.slug} value={city.name} />)}</datalist>
            <p className="tp-pop-note">Saved as a planning note; travel to your first stop isn’t booked or timed.</p>
            <div className="tp-pop-foot"><span className="tp-spacer" /><button type="button" className="button primary" onClick={() => closePanel("origin")}>Confirm</button></div>
          </div>}
        </div>
        <div className="tp-plan-fields">
          <div className="tp-anchor tp-field tp-field-where" data-panel="where" data-open={panel === "where" || undefined}>
            <label className="tp-field-label" htmlFor="plan-destination"><MapPin size={17} aria-hidden="true" /> Heading to</label>
            <div className="tp-field-value">
              {named.map(stop => <span key={stop.id} className="tp-dest-chip">{stop.name.split(",")[0]}
                <button type="button" aria-label={`Remove ${stop.name}`} onClick={() => removeDestination(stop.id)}><X size={13} aria-hidden="true" /></button></span>)}
              <input id="plan-destination" ref={element => { triggers.current.where = element; }} value={query} autoComplete="off" maxLength={120}
                placeholder={named.length ? "Add another stop" : "Country / City / Landmark"} role="combobox" aria-expanded={panel === "where"}
                aria-controls={panel === "where" ? "plan-where-panel" : undefined} aria-autocomplete="list" disabled={named.length >= 10}
                onFocus={() => { if (!returningFocus.current) setPanel("where"); }} onClick={() => setPanel("where")}
                onChange={event => { setQuery(event.target.value); setPanel("where"); }}
                onKeyDown={event => {
                  if (event.key === "ArrowDown") { event.preventDefault(); setPanel("where"); requestAnimationFrame(() => suggestionList.current?.querySelector("button")?.focus()); }
                  if (event.key === "Enter") {
                    event.preventDefault();
                    const first = found?.matches[0];
                    if (first) suggestionList.current?.querySelector("button")?.click();
                    else if (text.length >= 2 && !searching) addDestination(text.slice(0, 120), timezoneFor(text));
                  }
                  if (event.key === "Backspace" && !query && named.length) removeDestination(named[named.length - 1].id);
                }} />
            </div>
            {panel === "where" && wherePanel}
          </div>
          <div className="tp-anchor tp-field tp-field-when" data-panel="when" data-open={panel === "when" || undefined}>
            <button type="button" className="tp-field-button" ref={element => { triggers.current.when = element; }} aria-expanded={panel === "when"}
              aria-controls={panel === "when" ? "plan-when-panel" : undefined} onClick={() => toggle("when")}>
              <span className="tp-field-label"><CalendarDays size={17} aria-hidden="true" /> Date/Duration</span>
              <span className="tp-field-summary">{whenSummary}</span>
            </button>
            {panel === "when" && whenPanel}
          </div>
        </div>
        <div className="tp-plan-actions">
          <div className="tp-anchor tp-prefs" data-panel="prefs">
            <button type="button" className="tp-prefs-button" ref={element => { triggers.current.prefs = element; }} aria-expanded={panel === "prefs"}
              aria-controls={panel === "prefs" ? "plan-prefs-panel" : undefined} onClick={() => toggle("prefs")}>
              <Heart size={17} aria-hidden="true" /> Preferences{preferenceCount > 0 && <small>{preferenceCount} set</small>}
              <ChevronDown size={15} aria-hidden="true" className="tp-chevron" /></button>
            {panel === "prefs" && prefsPanel}
          </div>
          <span className="tp-spacer" />
          <button type="button" className="button secondary" disabled={Boolean(busy) || !canCreate} onClick={() => { setPanel(null); void create(false, false); }}>Create it myself</button>
          <button type="submit" className="button primary tp-ai-button" disabled={Boolean(busy) || !canCreate || !aiKnown}><Sparkles size={16} aria-hidden="true" /> {aiKnown && !aiPlanning ? "Draft days" : "Plan with AI"}</button>
        </div>
        <p className="tp-plan-hint" role="status">{busy ? busy === "researching" ? "Finding places for your trip…" : "Saving your trip brief…" :
          blocker || (aiPlanning ? "The AI assistant plans every day with real places, meals and a place to stay. You can keep its plan or go back." :
            "Plan with AI suggests places to visit, lunch and dinner for each stay day. You review the draft before saving it.")}</p>
        {error && <p role="alert" className="message error">{error}</p>}
        {needsAccount && <p className="tp-plan-hint">Sign in to save your trip. <Link href="/sign-in?next=%2Fplan" onClick={() => {
          try { sessionStorage.setItem(resumeKey, JSON.stringify({ brief, preferences, route, places, undated, manual, draftLength, travelMonth })); } catch { /* Sign-in remains available. */ }
        }}>Sign in</Link></p>}
      </form>
      <nav className="tp-plan-links" aria-label="Other ways to start">
        <Link href="/studio?start=manual">Advanced trip setup</Link><Link href="/studio?start=import">Import visits</Link>
        <Link href="/samples/lisbon">Lisbon sample</Link><Link href="/samples/chengdu">Chengdu sample</Link>
      </nav>
      <TripShelf signedOut={signedOut} />
    </PlannerShell>;
  }

  return <div className={structured ? "prompt-planner travel-create atlas-start-options" : "prompt-planner"}>
    <div className="prompt-editor">
      <header>
        <h1>{structured ? "Plan a trip" : "Plan a trip from a prompt"}</h1>
        {structured ? <Link className="travel-prompt-link" href="/plan/prompt"><Sparkles size={16} aria-hidden="true" /> Start from a prompt</Link> :
          <p>Say where, when and what you love, in your own words. Check the brief, then {!aiKnown ? "get your plan." : aiPlanning ? "the AI fills every day with real places, meals and travel times." : "get day-by-day drafts."}</p>}
      </header>
      {!structured && <ol className="prompt-steps" aria-label="Trip planning steps">
        <li aria-current={!brief ? "step" : undefined}><Sparkles size={17} aria-hidden="true" /> Describe</li>
        <li aria-current={brief ? "step" : undefined}><CalendarDays size={17} aria-hidden="true" /> Confirm</li>
        <li><Compass size={17} aria-hidden="true" /> {!aiKnown ? "Plan" : aiPlanning ? "Plan with AI" : "Compare drafts"}</li>
      </ol>}
      {!brief ? <form className="atlas-form prompt-intake" onSubmit={event => { event.preventDefault(); void interpret(); }}>
        <label>Your trip idea<textarea value={prompt} onChange={event => setPrompt(event.target.value)} required minLength={3}
          maxLength={600} rows={6} placeholder="Four days in Chengdu next spring, with a day for pandas and time to explore the food markets." /></label>
        {seen.length > 0 && <p className="prompt-spotted" aria-live="polite"><span>Picked up</span>
          {seen.map(item => <span key={item} className="prompt-spotted-chip">{item}</span>)}</p>}
        <div className="prompt-ideas" role="group" aria-label="Example trips">
          {ideas.map(idea => {
            const photo = localDestinationPhoto(idea.city);
            return <button type="button" key={idea.title} className="prompt-idea" aria-pressed={prompt === idea.prompt}
              onClick={() => { setPrompt(idea.prompt); if ("sample" in idea) setCity(idea.sample); setError(""); }}>
              {photo && <img src={photo.src} alt="" loading="lazy" />}
              <span><strong>{idea.title}</strong><small>{idea.meta}</small></span>
            </button>;
          })}
        </div>
        {canUseModel && <label className="prompt-checkbox">
          <input type="checkbox" checked={modelConsent} onChange={event => setModelConsent(event.target.checked)} />
          Send this prompt to the configured AI provider to help interpret pace and group size
        </label>}
        <button type="submit" className="button primary" disabled={Boolean(busy) || prompt.trim().length < 3}>Review trip brief <ArrowRight size={16} aria-hidden="true" /></button>
      </form> : <form className="atlas-form prompt-confirm" onSubmit={event => { event.preventDefault(); void create(structured || (undated && !manual)); }}>
        {!structured && <h2 ref={heading} tabIndex={-1}>Confirm your trip brief</h2>}
        {brief.interpretation === "local_fallback" && <p role="status">Model assistance was unavailable. Review the details interpreted locally.</p>}
        {brief.questions.length > 0 && <ul className="prompt-questions">{brief.questions.map(question => <li key={question}>{question}</li>)}</ul>}
        {(brief.wishes?.length ?? 0) > 0 && <section className="prompt-wishes" aria-labelledby="prompt-wishes-title">
          <h3 id="prompt-wishes-title">How you want your days</h3>
          <ul>{brief.wishes!.map(wish => <li key={wish}>{wish}</li>)}</ul>
          <p>The planner keeps to these. Ask the assistant to change them at any time.</p>
          {undated && brief.wishes!.some(wish => WEEKDAY_WISH.test(wish)) &&
            <p className="prompt-wishes-note">No dates yet, so a wish for a weekday falls on a placeholder day. Add dates to plan it on the right day.</p>}
        </section>}
        <fieldset className="prompt-route"><legend>Destinations in travel order</legend>
          {route.map((stop, index) => <div key={stop.id} className="prompt-stop">
            <div className="form-pair atlas-fields">
              {stop.cityLabel ? <div>
                <span className="tp-dest-chip">{stop.cityLabel}
                  <button type="button" aria-label={`Remove ${stop.cityLabel}`} onClick={() => removeDestination(stop.id)}>
                    <X size={13} aria-hidden="true" />
                  </button>
                </span>
              </div> : <DestinationField number={index + 1} value={stop.name} automatic={structured} initialMatches={stop.cityMatches}
                onChange={name => {
                  setRoute(current => current.map(item => item.id === stop.id ? { ...item, name, timezone: timezoneFor(name),
                    cityId: undefined, cityMatches: undefined, point: undefined } : item));
                }} onChoose={(option, onlyMatch) => {
                  setRoute(current => current.map(item => item.id === stop.id ? chooseCity(item, option, onlyMatch) : item));
                }} />}
              <label>Time zone for destination {index + 1}<input value={stop.timezone} required maxLength={80} placeholder="e.g. Asia/Tokyo"
                onChange={event => setRoute(current => current.map(item => item.id === stop.id ? { ...item, timezone: event.target.value } : item))} /></label>
            </div>
            <div className="prompt-stop-actions">
              {route.length > 1 && <label>Days at destination {index + 1}<input type="number" min={1} max={60} required value={confirmations[index].days || ""}
                onChange={event => setRoute(current => current.map(item => item.id === stop.id ? { ...item, days: event.target.valueAsNumber || 0 } : item))} /></label>}
              <label className="prompt-checkbox"><input type="checkbox" checked={stop.arrival_day} onChange={event => setRoute(current =>
                current.map(item => item.id === stop.id ? { ...item, arrival_day: event.target.checked } : item))} /> First day is a travel day</label>
              {route.length > 1 && <div className="prompt-stop-order">
                <button type="button" className="button quiet" aria-label={`Move destination ${index + 1} earlier`} disabled={index === 0} onClick={() => moveDestination(index, -1)}>Earlier</button>
                <button type="button" className="button quiet" aria-label={`Move destination ${index + 1} later`} disabled={index === route.length - 1} onClick={() => moveDestination(index, 1)}>Later</button>
              </div>}
              {!stop.cityLabel && (!structured || route.length > 1) && <button type="button" className="button quiet"
                aria-label={`Remove destination ${index + 1}`} onClick={() => removeDestination(stop.id)}>Remove</button>}
            </div>
          </div>)}
          <button type="button" className="button secondary" disabled={route.length >= 10} onClick={() => setRoute(current => [...current, { id: crypto.randomUUID(), name: "", timezone: "", arrival_day: false }])}>Add destination</button>
          {lengthValid && route.length > 1 && <p role="status">{confirmations.reduce((total, stop) => total + stop.days, 0)} of {length} trip days assigned.</p>}
        </fieldset>
        {structured ? <fieldset className="travel-date-mode"><legend>When are you going?</legend>
          <label><input type="radio" name="date-mode" checked={undated} onChange={() => setUndated(true)} />Flexible dates</label>
          <label><input type="radio" name="date-mode" checked={!undated} onChange={() => setUndated(false)} />Exact dates</label>
        </fieldset> : <label className="prompt-checkbox"><input type="checkbox" checked={undated} onChange={event => setUndated(event.target.checked)} /> Decide exact dates later</label>}
        {undated ? <div className="form-pair atlas-fields">
          <label>Trip duration (days)<input type="number" min={1} max={60} value={draftLength || ""} required
            onChange={event => setDraftLength(event.target.valueAsNumber || 0)} /></label>
          <label>Preferred travel month (optional)<select value={travelMonth} onChange={event => setTravelMonth(event.target.value)}>
            <option value="">Any month</option>{Array.from({length: 12}, (_, index) => <option key={index} value={String(index + 1).padStart(2, "0")}>
              {new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2027, index, 1)))}</option>)}
          </select></label>
        </div> : structured ? <div className="form-pair atlas-fields">
          <label>Start date<input type="date" required value={brief.start_date ?? ""} onChange={event => update({ start_date: event.target.value || null })} /></label>
          <label>End date<input type="date" required min={brief.start_date ?? undefined} value={brief.end_date ?? ""} onChange={event => update({ end_date: event.target.value || null })} /></label>
        </div> : <TripDateFields start={brief.start_date ?? ""} end={brief.end_date ?? ""} month={preferences.flexible_month}
          onChange={(start, end, month) => {
            update({ start_date: start || null, end_date: end || null });
            setPreferences(current => ({ ...current, flexible_month: month }));
          }} />}
        <div className="form-pair atlas-fields"><label>Travel pace<select value={brief.pace ?? "balanced"} onChange={event => update({ pace: event.target.value as StarterBrief["pace"] })}>
          <option value="relaxed">Relaxed</option><option value="balanced">Balanced</option><option value="active">Active</option></select></label>
        <label className="prompt-travelers">Travelers<input type="number" value={brief.travelers ?? 1} min={1} max={20} required
          onChange={event => update({ travelers: event.target.valueAsNumber || null })} /></label></div>
        <fieldset className="prompt-checks"><legend>Interests</legend>
          {(structured ? visualInterests : visualInterests.filter(item => categories.some(value => value === item.value))).map(({value, label, icon: Icon}) =>
            <label key={value}><input type="checkbox" checked={brief.interests.includes(value)}
              onChange={event => update({ interests: event.target.checked ? [...brief.interests, value] : brief.interests.filter(item => item !== value) })} />
              {structured && <Icon size={16} aria-hidden="true" />}{label}</label>)}
          {structured && (Object.keys(travelThemes) as TravelTheme[]).map(theme => <label key={theme}>
            <input type="checkbox" checked={preferences.themes?.includes(theme) ?? false} onChange={event => {
              const selected = preferences.themes ?? [];
              setPreferences({ ...preferences, themes: event.target.checked ? [...selected, theme] : selected.filter(item => item !== theme) });
            }} />{theme}
          </label>)}
        </fieldset>
        <label className="prompt-checkbox"><input type="checkbox" checked={brief.protect_arrival}
          onChange={event => update({ protect_arrival: event.target.checked })} /> Leave arrival day open</label>
        {!!cityPlaces.length && <details className="prompt-must-visits" open={brief.must_visit.length > 0 || undefined}>
          <summary>Must-visit places {brief.must_visit.length ? "(" + brief.must_visit.length + ")" : ""}</summary>
          <div className="prompt-checks">{cityPlaces.map(place => <label key={place.id}><input type="checkbox"
            checked={brief.must_visit.includes(place.id)} disabled={brief.must_visit.length >= 3 && !brief.must_visit.includes(place.id)}
            onChange={event => update({ must_visit: event.target.checked ? [...brief.must_visit, place.id] : brief.must_visit.filter(id => id !== place.id) })} />{place.name}</label>)}</div>
        </details>}
        {!undated && <DraftPlaces destinations={names} places={places.filter(place => names.includes(place.destination))} onChange={setPlaces}
          cityIds={Object.fromEntries(route.flatMap(stop => stop.cityId ? [[stop.name.trim(), stop.cityId]] : []))}
          open={names.length > 0 && cityPlaces.length === 0} />}
        <TripPreferenceFields value={preferences} onChange={setPreferences} />
        {aiPlanning && !structured && !manual && <p className="prompt-help">The AI assistant plans every day with real places, meals and a place to stay. You can keep its plan or go back.</p>}
        {(structured || (undated && !manual && !aiPlanning)) && <p className="prompt-help">{structured ? "Get a draft with places to visit, lunch, and dinner for each stay day. Review the draft before saving it." :
          "Plan with AI can search Wikipedia using your destinations and interests. You review suggested visits before they’re added."}</p>}
        {!structured && !canCreate && <p className="prompt-help" role="status">{
          !names.length ? "Pick a destination from the city matches above to continue." :
          !confirmations.every(stop => stop.timezone) ? "Choose the matching city from the list, or add a time zone for each destination." :
          !uniqueNames ? "Each destination can appear once." : !lengthValid ? "Choose how many days you’ll travel." :
          "Give every trip day a destination."}</p>}
        <div className="prompt-actions">
          {structured ? <button type="button" className="button secondary" disabled={Boolean(busy) || !canCreate}
            onClick={event => { if (event.currentTarget.form?.reportValidity()) void create(false, false); }}>Create it myself</button> :
            <button type="button" className="button quiet" disabled={Boolean(busy)} onClick={() => { setBrief(undefined); setError(""); setNeedsAccount(false); }}>Edit prompt</button>}
          {!structured && undated && !manual && <button type="button" className="button secondary" disabled={Boolean(busy) || !canCreate} onClick={() => void create()}>Start with a blank draft</button>}
          <button type="submit" className="button primary" disabled={Boolean(busy) || !canCreate || !aiKnown}>{structured || (aiPlanning && !undated) ? (aiKnown && !aiPlanning ? "Draft days" : "Plan with AI") : undated ? manual ? "Save editable draft" : (aiKnown && !aiPlanning ? "Draft days" : "Plan with AI") : places.length || cityPlaces.length ? "Generate drafts" : "Save trip brief"} <ArrowRight size={16} aria-hidden="true" /></button>
        </div>
      </form>}
      {busy && <p role="status">{busy === "reading" ? "Reading your trip idea…" : busy === "researching" ? "Finding places for your trip…" : "Saving your trip brief…"}</p>}
      {error && <p role="alert" className="message error">{error}</p>}
      {needsAccount && <p>Sign in to save your trip. <Link href={structured ? "/sign-in?next=%2Fplan" : "/sign-in?next=%2Fplan%2Fprompt"} onClick={() => {
        try { sessionStorage.setItem(resumeKey, JSON.stringify({ brief, preferences, route, places, undated, manual, draftLength, travelMonth })); } catch { /* Sign-in remains available. */ }
      }}>Sign in</Link></p>}
      {structured ? <nav className="travel-create-links" aria-label="Other ways to start">
        <Link href="/studio?start=manual">Advanced trip setup</Link><Link href="/studio?start=import">Import visits</Link>
        <Link href="/samples/lisbon">Lisbon sample</Link><Link href="/samples/chengdu">Chengdu sample</Link>
      </nav> : <Link className="prompt-back" href="/plan">Other ways to start</Link>}
    </div>
    <aside className="prompt-atlas" aria-label="Destination preview">
      {structured && <DestinationMap label="Trip destination map" points={route.flatMap(stop => stop.point ? [stop.point] : [])} />}
      {!structured && photoCity ? <div className="prompt-photo" key={heroCity?.slug ?? "any"}>
        <img src={heroPhoto?.src ?? "/travel-collection.webp"} alt="" />
        <div className="prompt-caption"><MapPin size={19} aria-hidden="true" /><div>
          <strong>{heroCity?.name ?? (prompt.trim() ? "Your trip" : "Anywhere you like")}</strong>
          <span>{heroCity ? heroCity.country + (otherStops > 0 ? ` · and ${otherStops} more stop${otherStops > 1 ? "s" : ""}` : "") : prompt.trim() ? "Review the brief to set the route" : "Name a city and the photo follows"}</span>
        </div></div>
      </div> : (!structured || names.length > 0) && <section className="prompt-route-preview" aria-label="Route preview">
        <h2>Your route</h2>
        <ol>{confirmations.map((stop, index) => {
          const start = confirmations.slice(0, index).reduce((sum, earlier) => sum + earlier.days, 0);
          const end = start + stop.days;
          const range = lengthValid && !undated && stop.days > 0 && end <= length ?
            [start, end - 1].map(day => dateLabel(new Date(startTime + day * dayMs).toISOString().slice(0, 10), { month: "short", day: "numeric" })) : [];
          return <li key={route[index].id}><strong>{stop.name || "Choose a destination"}</strong>
            <span>{undated ? `${stop.days} days` : range[0] && (range[0] === range[1] ? range[0] : range.join(" – "))}{stop.arrival_day ? " · Arrival day reserved for travel" : ""}</span></li>;
        })}</ol>
      </section>}
      {!structured && <div className="prompt-local-note"><Compass size={22} aria-hidden="true" />
        <p>{!aiKnown ? "Your plan uses your chosen destinations, dates and interests." : aiPlanning ? "The AI searches live places for your dates, checks opening hours, and says how to get from one stop to the next." :
          "Drafts use your chosen places and available sample catalogs. Opening hours and travel times stay unknown until evidence is added."}</p>
      </div>}
      {!structured && photoCity && heroPhoto && <p className="library-credits"><DestinationPhotoCredit photo={heroPhoto} /></p>}
    </aside>
  </div>;
}
