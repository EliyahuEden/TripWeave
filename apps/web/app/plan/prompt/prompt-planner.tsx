"use client";

import { ArrowRight, CalendarDays, Compass, MapPin, Sparkles } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DraftPlaces } from "../../draft-places";
import { PhotoCredit } from "../../public-shell";
import { blankTripPreferences, TripDateFields, TripPreferenceFields } from "../../trip-preferences";
import { ApiError, dateLabel, request, type DraftPlace, type JourneyDraft, type SamplePlace, type StarterBrief, type Trip } from "../../types";

type City = "lisbon" | "chengdu";
type Destination = { name: string; timezone: string | null; days?: number | null };
type CityMatch = { id: string; name: string; region: string; country: string; timezone: string };
type RouteStop = { id: string; name: string; timezone: string; days?: number; arrival_day: boolean; cityId?: string };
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
const resumeKey = "tripweave.prompt-brief";
const categories = ["Culture", "Nature", "Food", "Sightseeing"] as const;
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

function DestinationField({ number, value, onChange, onChoose }: {
  number: number; value: string; onChange: (name: string) => void; onChoose: (name: string, option: CityMatch) => void;
}) {
  const [matches, setMatches] = useState<CityMatch[]>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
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

  return <div className="prompt-city-field">
    <label>Destination {number}<input value={value} required maxLength={120} placeholder="City or country" autoComplete="off"
      onChange={event => { setMatches(undefined); setFailed(false); onChange(event.target.value); }} /></label>
    <button type="button" className="button quiet" disabled={busy || value.trim().length < 2} onClick={() => void lookup()}>
      {busy ? "Looking up cities…" : "Find matching cities"}</button>
    {failed && <p role="status">City lookup is unavailable. You can enter the destination and time zone.</p>}
    {matches && (matches.length ? <ul aria-label={`City matches for destination ${number}`}>{matches.map(option => {
      const label = Array.from(new Set([option.name, option.region, option.country].filter(Boolean))).join(", ");
      const simple = /^(Lisbon|Chengdu)$/i.test(option.name) ? `${option.name}, ${option.country}` : label;
      return <li key={option.id}><button type="button" className="button quiet" onClick={() => {
        onChoose(simple.length <= 120 ? simple : option.name.slice(0, 120), option); setMatches(undefined);
      }}><strong>{label}</strong><small>{option.timezone}</small></button></li>;
    })}</ul> : <p role="status">No matching city. You can enter the destination and time zone.</p>)}
  </div>;
}

export function PromptPlanner() {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const [brief, setBrief] = useState<Brief>();
  const [preferences, setPreferences] = useState(blankTripPreferences);
  const [route, setRoute] = useState<RouteStop[]>([]);
  const [places, setPlaces] = useState<DraftPlace[]>([]);
  const [undated, setUndated] = useState(false);
  const [manual, setManual] = useState(false);
  const [draftLength, setDraftLength] = useState(6);
  const [travelMonth, setTravelMonth] = useState("");
  const [city, setCity] = useState<City>("lisbon");
  const [busy, setBusy] = useState<"reading" | "creating">();
  const [error, setError] = useState("");
  const [needsAccount, setNeedsAccount] = useState(false);
  const [canUseModel, setCanUseModel] = useState(false);
  const [modelConsent, setModelConsent] = useState(false);
  const [catalog, setCatalog] = useState<SamplePlace[]>([]);
  const preferredPace = useRef<StarterBrief["pace"] | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const submission = useRef<{ body: string; key: string } | undefined>(undefined);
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
    if (reviewing) heading.current?.focus();
  }, [reviewing]);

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
      if (live && data.reuse_pace) preferredPace.current = data.pace;
    }, () => {});
    request<{ model_assistance: boolean }>("/trip-briefs/capabilities").then(data => {
      if (live) setCanUseModel(data.model_assistance);
    }, () => {});
    return () => { live = false; };
  }, []);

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

  async function create(research = false) {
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
    };
    const draftInput = { name: input.name, destinations: confirmations.map((stop, index) => ({ ...stop,
      arrival_day: stop.arrival_day || (index === 0 && brief.protect_arrival) })),
      preferences: { ...preferences, pace: input.brief.pace, interests: input.brief.interests },
      travel_month: travelMonth || null, travelers: input.brief.travelers };
    const body = JSON.stringify(undated ? draftInput : input);
    if (submission.current?.body !== body) submission.current = { body, key: crypto.randomUUID() };
    const requestKey = submission.current.key;
    const save = () => undated ? request<JourneyDraft>("/journey-drafts", "POST", { ...draftInput, request_key: requestKey }) :
      request<Trip>("/trips/from-brief", "POST", { ...input, request_key: requestKey });
    try {
      let trip: Trip | JourneyDraft;
      try { trip = await save(); }
      catch (cause) {
        if (!(cause instanceof ApiError && cause.status === 401)) throw cause;
        await request("/auth/guest", "POST");
        trip = await save();
      }
      const studio = "/trips/" + trip.id + "/studio";
      if (undated && research) {
        try { sessionStorage.setItem("tripweave.research-draft", trip.id); }
        catch { /* Planner can still start research manually. */ }
      }
      router.push(studio + (undated ? "" : "#draft-days"));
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
  return <div className="prompt-planner">
    <div className="prompt-editor">
      <header>
        <h1>Plan a trip from a prompt</h1>
        <p>Describe a trip to one city or several. Confirm the route and places before generating day-by-day drafts.</p>
      </header>
      <ol className="prompt-steps" aria-label="Trip planning steps">
        <li aria-current={!brief ? "step" : undefined}><Sparkles size={17} aria-hidden="true" /> Describe</li>
        <li aria-current={brief ? "step" : undefined}><CalendarDays size={17} aria-hidden="true" /> Confirm</li>
        <li><Compass size={17} aria-hidden="true" /> Compare drafts</li>
      </ol>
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
      </form> : <form className="atlas-form prompt-confirm" onSubmit={event => { event.preventDefault(); void create(undated && !manual); }}>
        <h2 ref={heading} tabIndex={-1}>Confirm your trip brief</h2>
        {brief.interpretation === "local_fallback" && <p role="status">Model assistance was unavailable. Review the details interpreted locally.</p>}
        {brief.questions.length > 0 && <ul className="prompt-questions">{brief.questions.map(question => <li key={question}>{question}</li>)}</ul>}
        <label className="prompt-checkbox"><input type="checkbox" checked={undated} onChange={event => setUndated(event.target.checked)} /> Decide exact dates later</label>
        {undated ? <div className="form-pair atlas-fields">
          <label>Trip duration (days)<input type="number" min={1} max={60} value={draftLength || ""} required
            onChange={event => setDraftLength(event.target.valueAsNumber || 0)} /></label>
          <label>Preferred travel month (optional)<select value={travelMonth} onChange={event => setTravelMonth(event.target.value)}>
            <option value="">Any month</option>{Array.from({length: 12}, (_, index) => <option key={index} value={String(index + 1).padStart(2, "0")}>
              {new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2027, index, 1)))}</option>)}
          </select></label>
        </div> : <TripDateFields start={brief.start_date ?? ""} end={brief.end_date ?? ""} month={preferences.flexible_month}
          onChange={(start, end, month) => {
            update({ start_date: start || null, end_date: end || null });
            setPreferences(current => ({ ...current, flexible_month: month }));
          }} />}
        <fieldset className="prompt-route"><legend>Destinations in travel order</legend>
          {route.map((stop, index) => <div key={stop.id} className="prompt-stop">
            <div className="form-pair atlas-fields">
              <DestinationField number={index + 1} value={stop.name}
                onChange={name => {
                  setRoute(current => current.map(item => item.id === stop.id ? { ...item, name, timezone: timezoneFor(name), cityId: undefined } : item));
                }} onChoose={(name, option) => {
                  setRoute(current => current.map(item => item.id === stop.id ? { ...item, name, timezone: option.timezone, cityId: option.id } : item));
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
              <button type="button" className="button quiet" aria-label={`Remove destination ${index + 1}`} onClick={() => {
                setRoute(current => current.filter(item => item.id !== stop.id));
                setPlaces(current => current.filter(place => place.destination !== stop.name.trim()));
              }}>Remove</button>
            </div>
          </div>)}
          <button type="button" className="button secondary" disabled={route.length >= 10} onClick={() => setRoute(current => [...current, { id: crypto.randomUUID(), name: "", timezone: "", arrival_day: false }])}>Add destination</button>
          {lengthValid && route.length > 1 && <p role="status">{confirmations.reduce((total, stop) => total + stop.days, 0)} of {length} trip days assigned.</p>}
        </fieldset>
        <label>Travel pace<select value={brief.pace ?? "balanced"} onChange={event => update({ pace: event.target.value as StarterBrief["pace"] })}>
          <option value="relaxed">Relaxed</option><option value="balanced">Balanced</option><option value="active">Active</option></select></label>
        <label className="prompt-travelers">Travelers<input type="number" value={brief.travelers ?? 1} min={1} max={20} required
          onChange={event => update({ travelers: event.target.valueAsNumber || null })} /></label>
        <fieldset className="prompt-checks"><legend>Interests</legend>
          {categories.map(item => <label key={item}><input type="checkbox" checked={brief.interests.includes(item)}
            onChange={event => update({ interests: event.target.checked ? [...brief.interests, item] : brief.interests.filter(value => value !== item) })} />{item}</label>)}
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
        {undated && !manual && <p className="prompt-help">Plan with AI sends your cities and place search terms to Wikipedia. Review the suggested visits in Planner before adding them.</p>}
        <div className="prompt-actions">
          <button type="button" className="button quiet" disabled={Boolean(busy)} onClick={() => { setBrief(undefined); setError(""); setNeedsAccount(false); }}>Edit prompt</button>
          {undated && !manual && <button type="button" className="button secondary" disabled={Boolean(busy) || !canCreate} onClick={() => void create()}>Start with a blank draft</button>}
          <button type="submit" className="button primary" disabled={Boolean(busy) || !canCreate}>{undated ? manual ? "Save editable draft" : "Plan with AI" : places.length || cityPlaces.length ? "Generate drafts" : "Save trip brief"} <ArrowRight size={16} aria-hidden="true" /></button>
        </div>
      </form>}
      {busy && <p role="status">{busy === "reading" ? "Reading your trip idea…" : "Saving your trip brief…"}</p>}
      {error && <p role="alert" className="message error">{error}</p>}
      {needsAccount && <p>Sign in to save your brief and generate drafts. <Link href="/sign-in?next=%2Fplan%2Fprompt" onClick={() => {
        try { sessionStorage.setItem(resumeKey, JSON.stringify({ brief, preferences, route, places, undated, manual, draftLength, travelMonth })); } catch { /* Sign-in remains available. */ }
      }}>Sign in</Link></p>}
      <Link className="prompt-back" href="/plan">Other ways to start</Link>
    </div>
    <aside className="prompt-atlas" aria-label="Destination preview">
      {photoCity ? <div className="prompt-photo" key={city}>
        <Image src={cover.image} alt="" fill sizes="(max-width: 900px) 100vw, 40vw" />
        <div className="prompt-caption"><MapPin size={19} aria-hidden="true" /><div><strong>{cover.title}</strong><span>{cover.country}</span></div></div>
      </div> : <section className="prompt-route-preview" aria-label="Route preview">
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
      <div className="prompt-local-note"><Compass size={22} aria-hidden="true" />
        <p>Drafts use your chosen places and available sample catalogs. Opening hours and travel times stay unknown until evidence is added.</p>
      </div>
      {photoCity && <p className="library-credits"><PhotoCredit city={city} /></p>}
    </aside>
  </div>;
}
