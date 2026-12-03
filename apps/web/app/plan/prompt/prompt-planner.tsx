"use client";

import { ArrowRight, Camera, CalendarDays, Compass, Landmark, MapPin, ShoppingBag, Sparkles, Trees, Utensils } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DraftPlaces } from "../../draft-places";
import { DestinationMap } from "../../destination-map";
import { destinationPresets, type WorldPoint } from "../../destination-presets";
import { PhotoCredit } from "../../public-shell";
import { blankTripPreferences, TripDateFields, TripPreferenceFields } from "../../trip-preferences";
import { researchTerms, travelThemes, type TravelTheme } from "../../travel-interests";
import { ApiError, dateLabel, request, type DraftPlace, type JourneyDraft, type SamplePlace, type StarterBrief, type Trip } from "../../types";

type City = "lisbon" | "chengdu";
type Destination = { name: string; timezone: string | null; days?: number | null };
type CityMatch = { id: string; name: string; region: string; country: string; timezone: string; latitude?: number; longitude?: number };
type RouteStop = { id: string; name: string; timezone: string; days?: number; arrival_day: boolean; cityId?: string; point?: WorldPoint };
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
  must_visit: string[];
  protect_arrival: boolean;
  questions: string[];
  interpretation: "local" | "model" | "local_fallback";
};

const destinations = {
  lisbon: { title: "Lisbon", country: "Portugal", image: "/lisbon.webp",
    example: "Plan three days in Lisbon from 2027-05-10 to 2027-05-12 for 2 travelers. Keep it relaxed with gardens and Belém Tower." },
  chengdu: { title: "Chengdu", country: "China", image: "/chengdu.jpg",
    example: "Plan 4 days in Chengdu starting May 12, 2027 for 2 travelers. I want a balanced pace, street food and Chengdu Panda Base." },
} as const;
const categories = ["Culture", "Nature", "Food", "Sightseeing"] as const;
const visualInterests = [
  { value: "Culture", label: "Culture", icon: Landmark }, { value: "Nature", label: "Nature", icon: Trees },
  { value: "Food", label: "Food", icon: Utensils }, { value: "Sightseeing", label: "Sightseeing", icon: Camera },
  { value: "Shopping", label: "Shopping", icon: ShoppingBag },
] as const;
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

function DestinationField({ number, value, automatic, onChange, onChoose }: {
  number: number; value: string; automatic?: boolean; onChange: (name: string) => void; onChoose: (name: string, option: CityMatch) => void;
}) {
  const [matches, setMatches] = useState<CityMatch[]>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [edited, setEdited] = useState(false);
  const results = useRef<HTMLUListElement>(null);
  const current = useRef(value);
  current.current = value;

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
    {matches && (matches.length ? <ul ref={results} aria-label={`City matches for destination ${number}`}>{matches.map(option => {
      const label = Array.from(new Set([option.name, option.region, option.country].filter(Boolean))).join(", ");
      const simple = /^(Lisbon|Chengdu)$/i.test(option.name) ? `${option.name}, ${option.country}` : label;
      return <li key={option.id}><button type="button" className="button quiet" onClick={() => {
        onChoose(simple.length <= 120 ? simple : option.name.slice(0, 120), option); setEdited(false); setMatches(undefined);
      }}><strong>{label}</strong><small>{option.timezone}</small></button></li>;
    })}</ul> : <p role="status">No matching city. You can enter the destination and time zone.</p>)}
  </div>;
}

export function PromptPlanner({ structured = false, initialDestination }: {
  structured?: boolean; initialDestination?: (typeof destinationPresets)[number];
}) {
  const router = useRouter();
  const resumeKey = structured ? "tripweave.structured-brief" : "tripweave.prompt-brief";
  const [prompt, setPrompt] = useState("");
  const [brief, setBrief] = useState<Brief | undefined>(structured ? emptyBrief : undefined);
  const [preferences, setPreferences] = useState(blankTripPreferences);
  const [route, setRoute] = useState<RouteStop[]>(structured ? [{
    id: "first", name: initialDestination ? initialDestination.name + ", " + initialDestination.country : "",
    timezone: initialDestination?.zone ?? "", arrival_day: false, point: initialDestination,
  }] : []);
  const [places, setPlaces] = useState<DraftPlace[]>([]);
  const [undated, setUndated] = useState(structured);
  const [manual, setManual] = useState(false);
  const [draftLength, setDraftLength] = useState(6);
  const [travelMonth, setTravelMonth] = useState("");
  const [city, setCity] = useState<City>("lisbon");
  const [busy, setBusy] = useState<"reading" | "researching" | "creating">();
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
    request<{ pace: StarterBrief["pace"]; reuse_pace: boolean }>("/settings").then(data => {
      if (live && data.reuse_pace) {
        preferredPace.current = data.pace;
        if (structured) setBrief(current => current && !current.pace ? { ...current, pace: data.pace } : current);
      }
    }, () => {});
    request<{ model_assistance: boolean }>("/trip-briefs/capabilities").then(data => {
      if (live) setCanUseModel(data.model_assistance);
    }, () => {});
    return () => { live = false; };
  }, [resumeKey, structured]);

  function update(values: Partial<Brief>) {
    setBrief(current => current && { ...current, ...values });
    setError("");
  }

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
      setBrief({ ...interpreted, pace: interpreted.pace ?? preferredPace.current ?? "balanced" });
      setRoute(routeStops(interpreted.destinations ?? []));
      setPlaces([]);
      setUndated(!interpreted.start_date && !interpreted.end_date);
      setDraftLength(interpreted.duration_days ?? 6);
      setTravelMonth(interpreted.travel_month ?? "");
      if (interpreted.destination) setCity(interpreted.destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read your trip idea.");
    } finally { setBusy(undefined); }
  }

  async function create(research = false, generate = true) {
    if (!brief || !canCreate) return;
    setBusy("creating");
    setError("");
    setNeedsAccount(false);
    const input = {
      name: (names.join(" · ").slice(0, 115) + " trip").trim(),
      destinations: confirmations,
      start_date: brief.start_date,
      end_date: brief.end_date,
      brief: {
        pace: brief.pace ?? "balanced", travelers: brief.travelers ?? 1, protect_arrival: brief.protect_arrival,
        interests: brief.interests, must_visit: brief.must_visit.filter(id => cityPlaces.some(place => place.id === id)),
        places: places.filter(place => names.includes(place.destination)),
      },
      preferences,
      generate,
    };
    const draftInput = { name: input.name, destinations: confirmations.map((stop, index) => ({ ...stop,
      arrival_day: stop.arrival_day || (index === 0 && brief.protect_arrival) })),
      preferences: { ...preferences, pace: input.brief.pace, interests: input.brief.interests },
      travel_month: travelMonth || null, travelers: input.brief.travelers };
    const complete = research && structured;
    const usesDraft = undated || complete;
    async function asTraveler<T>(callback: () => Promise<T>) {
      try { return await callback(); }
      catch (cause) {
        if (!(cause instanceof ApiError && cause.status === 401)) throw cause;
        await request("/auth/guest", "POST");
        return callback();
      }
    }

    try {
      if (!usesDraft && research && !input.brief.places.length && !cityPlaces.length) {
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
      router.push(studio + (draftQuery.size ? `?${draftQuery}` : usesDraft || !generate ? "" : "#draft-days"));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) setNeedsAccount(true);
      else setError(cause instanceof Error ? cause.message : "Could not generate drafts.");
      setBusy(undefined);
    }
  }

  const cityPlaces = catalog.filter(place => names.some(name => place.id.startsWith("lisbon-") ?
    /^(?:lisbon|lisboa)(?:, portugal)?$/i.test(name) : /^chengdu(?:, china)?$/i.test(name)));
  const photoCity = !reviewing || (names.length === 1 && names[0].toLowerCase() === cover.title.toLowerCase());
  let offset = 0;
  return <div className={structured ? "prompt-planner travel-create atlas-start-options" : "prompt-planner"}>
    <div className="prompt-editor">
      <header>
        <h1>{structured ? "Plan a trip" : "Plan a trip from a prompt"}</h1>
        {structured ? <Link className="travel-prompt-link" href="/plan/prompt"><Sparkles size={16} aria-hidden="true" /> Start from a prompt</Link> :
          <p>Describe a trip to one city or several. Confirm the route and places before generating day-by-day drafts.</p>}
      </header>
      {!structured && <ol className="prompt-steps" aria-label="Trip planning steps">
        <li aria-current={!brief ? "step" : undefined}><Sparkles size={17} aria-hidden="true" /> Describe</li>
        <li aria-current={brief ? "step" : undefined}><CalendarDays size={17} aria-hidden="true" /> Confirm</li>
        <li><Compass size={17} aria-hidden="true" /> Compare drafts</li>
      </ol>}
      {!brief ? <form className="atlas-form prompt-intake" onSubmit={event => { event.preventDefault(); void interpret(); }}>
        <label>Your trip idea<textarea value={prompt} onChange={event => setPrompt(event.target.value)} required minLength={3}
          maxLength={600} rows={6} placeholder="Four days in Chengdu next spring, with a day for pandas and time to explore the food markets." /></label>
        <div className="prompt-examples" aria-label="Example prompts">
          {(["lisbon", "chengdu"] as const).map(item => <button type="button" key={item} className="button secondary"
            onClick={() => { setPrompt(destinations[item].example); setCity(item); setError(""); }}>
            <MapPin size={15} aria-hidden="true" /> Try {destinations[item].title}
          </button>)}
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
        <fieldset className="prompt-route"><legend>Destinations in travel order</legend>
          {route.map((stop, index) => <div key={stop.id} className="prompt-stop">
            <div className="form-pair atlas-fields">
              <DestinationField number={index + 1} value={stop.name} automatic={structured}
                onChange={name => {
                  setRoute(current => current.map(item => item.id === stop.id ? { ...item, name, timezone: timezoneFor(name), cityId: undefined, point: undefined } : item));
                }} onChoose={(name, option) => {
                  const point = option.latitude !== undefined && option.longitude !== undefined ?
                    { name: option.name, lat: option.latitude, lon: option.longitude } : undefined;
                  setRoute(current => current.map(item => item.id === stop.id ? { ...item, name, timezone: option.timezone, cityId: option.id, point } : item));
                }} />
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
              {(!structured || route.length > 1) && <button type="button" className="button quiet" aria-label={`Remove destination ${index + 1}`} onClick={() => {
                setRoute(current => current.filter(item => item.id !== stop.id));
                setPlaces(current => current.filter(place => place.destination !== stop.name.trim()));
              }}>Remove</button>}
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
        {(structured || (undated && !manual)) && <p className="prompt-help">{structured ? "Get a draft with places to visit, lunch, and dinner for each stay day. Review the draft before saving it." :
          "Plan with AI can search Wikipedia using your destinations and interests. You review suggested visits before they’re added."}</p>}
        <div className="prompt-actions">
          {structured ? <button type="button" className="button secondary" disabled={Boolean(busy) || !canCreate}
            onClick={event => { if (event.currentTarget.form?.reportValidity()) void create(false, false); }}>Create it myself</button> :
            <button type="button" className="button quiet" disabled={Boolean(busy)} onClick={() => { setBrief(undefined); setError(""); setNeedsAccount(false); }}>Edit prompt</button>}
          {!structured && undated && !manual && <button type="button" className="button secondary" disabled={Boolean(busy) || !canCreate} onClick={() => void create()}>Start with a blank draft</button>}
          <button type="submit" className="button primary" disabled={Boolean(busy) || !canCreate}>{structured ? "Plan with AI" : undated ? manual ? "Save editable draft" : "Plan with AI" : places.length || cityPlaces.length ? "Generate drafts" : "Save trip brief"} <ArrowRight size={16} aria-hidden="true" /></button>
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
      {!structured && photoCity ? <div className="prompt-photo" key={city}>
        <Image src={cover.image} alt="" fill sizes="(max-width: 900px) 100vw, 40vw" />
        <div className="prompt-caption"><MapPin size={19} aria-hidden="true" /><div><strong>{cover.title}</strong><span>{cover.country}</span></div></div>
      </div> : (!structured || names.length > 0) && <section className="prompt-route-preview" aria-label="Route preview">
        <h2>Your route</h2>
        <ol>{confirmations.map((stop, index) => {
          const start = offset;
          offset += stop.days;
          const range = lengthValid && !undated && stop.days > 0 && offset <= length ?
            [start, offset - 1].map(day => dateLabel(new Date(startTime + day * dayMs).toISOString().slice(0, 10), { month: "short", day: "numeric" })) : [];
          return <li key={route[index].id}><strong>{stop.name || "Choose a destination"}</strong>
            <span>{undated ? `${stop.days} days` : range[0] && (range[0] === range[1] ? range[0] : range.join(" – "))}{stop.arrival_day ? " · Arrival day reserved for travel" : ""}</span></li>;
        })}</ol>
      </section>}
      {!structured && <div className="prompt-local-note"><Compass size={22} aria-hidden="true" />
        <p>Drafts use your chosen places and available sample catalogs. Opening hours and travel times stay unknown until evidence is added.</p>
      </div>}
      {!structured && photoCity && <p className="library-credits"><PhotoCredit city={city} /></p>}
    </aside>
  </div>;
}
