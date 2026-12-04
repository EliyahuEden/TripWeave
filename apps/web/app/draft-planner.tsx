"use client";

import Link from "next/link";
import { ArrowDown, ArrowUp, CalendarDays, Check, ExternalLink, Footprints, LoaderCircle, MapPin, Pencil, Plus, Redo2, RefreshCw, Route, Search, Share2,
  Sparkles, Trash2, Undo2 } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { CollaborationPanel } from "./collaboration";
import { CoordinateMap } from "./coordinate-map";
import { DraftPlaces } from "./draft-places";
import { Dialog } from "./forms";
import { planDestination } from "./full-itinerary";
import { ItineraryChat, type ItineraryChange } from "./itinerary-chat";
import { StudioLayout, type StudioView } from "./studio-layout";
import { StudioMenu } from "./studio-menu";
import { categoryIcons, dayColor } from "./planner-theme";
import { researchTerms, travelThemes } from "./travel-interests";
import { ApiError, categories, dateLabel, request, type Activity, type DraftPlace, type DraftStop, type JourneyDraft } from "./types";

type Calendar = { start_date: string; end_date: string; dates: string[]; revision: number };
type ResearchProgress = { city: string; status: "searching" | "found" | "unlocated" | "empty" | "full" | "unavailable" }[];
type CityMatch = { id: string; name: string; region: string; country: string; country_code: string; timezone: string };
const referencePattern = /^Location reference: (https:\/\/en\.wikipedia\.org\/\?curid=\d+)$/;
const searchTopics: Record<string, string> = { museum: "Museums", garden: "Gardens", park: "Parks", restaurant: "Restaurants",
  market: "Markets", church: "Churches", landmark: "Landmarks",
  ...Object.fromEntries(Object.entries(travelThemes).map(([name, keyword]) => [keyword, name])) };
const normalizePlace = (value: string) => value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").trim();

function calendarDays(draft: JourneyDraft) {
  return draft.destinations.flatMap(city => Array.from({ length: city.days }, (_, index) => ({
    name: city.name, timezone: city.timezone, protected: index === 0 && city.arrival_day,
  })));
}

export function DraftPlanner({ initial, onConfirmed }: { initial: JourneyDraft; onConfirmed: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [layout, setLayout] = useState<StudioView>("all");
  const [day, setDay] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [places, setPlaces] = useState<DraftPlace[]>([]);
  const [saving, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [modal, setModal] = useState<"dates" | "sharing" | null>(null);
  const [calendar, setCalendar] = useState<Calendar>();
  const [start, setStart] = useState("");
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [undo, setUndo] = useState<DraftStop[][]>([]);
  const [redo, setRedo] = useState<DraftStop[][]>([]);
  const [proposed, setProposed] = useState<DraftStop[]>();
  const [researching, setResearching] = useState(false);
  const [researchStopped, setResearchStopped] = useState(false);
  const [progress, setProgress] = useState<ResearchProgress>([]);
  const [researchScope, setResearchScope] = useState<"trip" | "day">("day");
  const research = useRef<AbortController | null>(null);
  const [editing, setEditing] = useState<DraftStop>();
  const root = "/trips/" + draft.id;
  const previewKey = `tripweave.itinerary-preview:${draft.id}`;
  const editable = draft.role !== "viewer";
  const [topic, setTopic] = useState(() => researchTerms(initial.preferences)[0] ?? "museum");
  const busy = saving || researching;
  const days = calendarDays(draft);
  const current = days[day - 1];
  const displayed = ((proposed && [...draft.stops, ...proposed]) || draft.stops).filter(stop => stop.day === day);
  const pins = displayed.map<Activity>((stop, position) => ({ id: stop.id, day: String(day), position, duration_minutes: stop.duration_minutes,
    start_time: null, locked: false, notes: stop.notes, place: { ...stop, source: "manual", hours_status: "unknown", recorded_at: null } }));

  async function refresh() {
    try {
      const latest = await request<JourneyDraft>(root + "/draft");
      setDraft(latest);
      setDay(value => Math.min(value, calendarDays(latest).length));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) { onConfirmed(); return; }
      throw cause;
    }
  }

  async function act(action: () => Promise<void>) {
    setBusy(true); setError("");
    try { await action(); return true; }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the draft.");
      if (cause instanceof ApiError && cause.status === 409) {
        setCalendar(undefined); setProposed(undefined); setUndo([]); setRedo([]);
        await refresh().catch(() => undefined);
      }
      return false;
    } finally { setBusy(false); }
  }

  async function save(stops: DraftStop[]) {
    const value = await request<JourneyDraft>(root + "/draft", "PUT", {
      name: draft.name, destinations: draft.destinations, stops, preferences: draft.preferences,
      travel_month: draft.travel_month, travelers: draft.travelers, revision: draft.revision,
    });
    setDraft(value);
  }

  function update(stops: DraftStop[], remaining?: DraftStop[]) {
    return act(async () => {
      await save(stops);
      setUndo(previous => [...previous.slice(-19), draft.stops]);
      setRedo([]);
      setProposed(remaining?.length ? remaining : undefined);
      setEditing(undefined);
    });
  }

  function move(stop: DraftStop, direction: number) {
    const first = draft.stops.indexOf(stop);
    const next = displayed[displayed.indexOf(stop) + direction];
    if (!next) return;
    const reordered = [...draft.stops];
    const other = reordered.indexOf(next);
    [reordered[first], reordered[other]] = [reordered[other], reordered[first]];
    void update(reordered, proposed);
  }

  async function applyChat(change: ItineraryChange) {
    if (change.kind === "add") {
      const newStop: DraftStop = { id: crypto.randomUUID(), day: change.day, name: change.name, category: change.category,
        latitude: null, longitude: null, duration_minutes: change.category === "Food" ? 45 : 60, notes: "" };
      if (draft.stops.length + (proposed?.length ?? 0) >= 180) return false;
      const saved = await update([...draft.stops, newStop], proposed);
      if (saved) showVisit(newStop);
      return saved;
    }
    const editStops = (stops: DraftStop[]) => change.kind === "remove" ? stops.filter(stop => stop.id !== change.stop.id) :
      stops.map(stop => stop.id === change.stop.id ? { ...stop, day: change.day } : stop);
    if (proposed?.some(stop => stop.id === change.stop.id)) {
      const preview = editStops(proposed);
      setProposed(preview.length ? preview : undefined);
      if (change.kind === "move") setDay(change.day);
      return true;
    }
    const saved = await update(editStops(draft.stops), proposed);
    if (saved && change.kind === "move") setDay(change.day);
    return saved;
  }

  function buildPreview(pool: DraftPlace[]) {
    const limit = { relaxed: 2, balanced: 3, active: 4 }[draft.preferences?.pace || "balanced"];
    const counts = days.map((_, index) => draft.stops.filter(stop => stop.day === index + 1).length);
    const minutes = days.map((_, index) => draft.stops.filter(stop => stop.day === index + 1)
      .reduce((sum, stop) => sum + stop.duration_minutes, 0));
    const next: DraftStop[] = [];
    for (const place of pool) {
      if (draft.stops.length + next.length >= 180) break;
      if ([...draft.stops, ...next].some(stop => days[stop.day - 1]?.name === place.destination &&
        stop.name.toLowerCase() === place.name.toLowerCase())) continue;
      const options = days.map((value, index) => ({ ...value, index }))
        .filter(value => !value.protected && value.name === place.destination && counts[value.index] < limit &&
          minutes[value.index] + place.duration_minutes <= 1440)
        .sort((a, b) => counts[a.index] - counts[b.index]);
      if (!options.length) continue;
      const index = options[0].index;
      counts[index]++;
      minutes[index] += place.duration_minutes;
      next.push({ id: crypto.randomUUID(), day: index + 1, name: place.name, category: place.category,
        latitude: place.latitude, longitude: place.longitude, duration_minutes: place.duration_minutes,
        notes: place.article_id ? `Location reference: https://en.wikipedia.org/?curid=${place.article_id}` : "" });
    }
    return next;
  }

  async function researchPlan(scope: "trip" | "day", retry = false, terms = [topic], full = false, chosen: DraftPlace[] = []) {
    if (!editable || saving || research.current) return;
    const controller = new AbortController();
    research.current = controller;
    const { signal } = controller;
    setResearchScope(scope);
    setResearching(true);
    setResearchStopped(false);
    if (!retry) {
      setProgress([]);
      setProposed(undefined);
    }
    setError("");
    const cities = draft.destinations.filter(city => (retry ? progress.some(entry => entry.city === city.name && entry.status === "unavailable") :
      scope === "trip" || city.name === current.name) &&
      days.some(date => date.name === city.name && !date.protected));
    let requestsLeft = full ? 6 : Infinity;
    let firstResult = true;
    const suggestions = retry ? [...(proposed ?? [])] : [];
    try {
      for (const city of cities) {
        if (signal.aborted) return;
        setProgress(entries => retry ? entries.map(item => item.city === city.name ? { ...item, status: "searching" } : item) :
          [...entries, { city: city.name, status: "searching" }]);
        let status: ResearchProgress[number]["status"] = "unavailable";
        try {
          const lookup = requestsLeft ? await request<CityMatch[]>(`/destinations/search?q=${encodeURIComponent(city.name)}`, "GET", undefined, signal)
            .catch(cause => { if (!full) throw cause; return []; }) : [];
          const [name, ...qualifiers] = city.name.split(",").map(normalizePlace);
          const matches = lookup.filter(item => normalizePlace(item.name) === name && item.timezone === city.timezone &&
            qualifiers.filter(Boolean).every(part => [item.region, item.country, item.country_code]
              .some(field => normalizePlace(field).startsWith(part))));
          const collected = new Map<string, Omit<DraftPlace, "duration_minutes" | "destination">>();
          let located = false;
          let successful = false;
          if (matches.length <= 1) {
            for (const keywords of (full ? terms.slice(0, Math.max(1, Math.floor(6 / cities.length))) : terms)) {
              if (!requestsLeft || signal.aborted) break;
              requestsLeft--;
              try {
                const result = await request<{ anchor: string | null; places: Omit<DraftPlace, "duration_minutes" | "destination">[] }>(
                  "/trip-briefs/place-references", "POST", { ...(matches.length === 1 ? { city_id: matches[0].id } : { article: city.name }),
                    keywords, match_titles: !full || keywords !== "restaurant" }, signal);
                successful = true;
                located ||= Boolean(result.anchor);
                for (const place of result.places) {
                  if (place.latitude !== null && place.longitude !== null) {
                    const key = normalizePlace(place.name);
                    const restaurant = /\b(restaurant|cafe|bistro|tavern|brasserie|bakery)\b/i.test(key);
                    const category = full && place.category === "Other" ? restaurant ? "Food" : "Sightseeing" : place.category;
                    if (full && keywords === "restaurant" && category !== "Food") continue;
                    if (!collected.has(key)) collected.set(key, { ...place, category });
                  }
                }
              } catch { if (signal.aborted) return; }
            }
          }
          if (signal.aborted) return;
          const room = 180 - draft.stops.length - suggestions.length;
          const visits = full ? planDestination(draft, draft.destinations.indexOf(city), [...collected.values()], chosen).slice(0, room)
            : buildPreview([...collected.values()].slice(0, Math.min(12, room))
              .map(place => ({ ...place, destination: city.name, duration_minutes: 60 })));
          suggestions.push(...visits);
          status = visits.length ? "found" : matches.length > 1 ? "unlocated" : !successful ? "unavailable" :
            !located ? "unlocated" : collected.size ? "full" : "empty";
          if (visits.length) {
            setProposed([...suggestions]);
            if (firstResult) {
              firstResult = false;
              setDay(visits[0].day);
              setSelected(visits[0].id);
            }
          }
        } catch { if (signal.aborted) return; }
        setProgress(entries => entries.map(item => item.city === city.name ? { ...item, status } : item));
      }
      if (!suggestions.length) setProposed([]);
    } finally {
      if (!signal.aborted) setResearching(false);
      if (research.current === controller) research.current = null;
    }
  }

  const startFromPrompt = useEffectEvent(() => {
    const query = new URLSearchParams(window.location.search);
    const requestedStart = query.get("start");
    if (requestedStart && /^\d{4}-\d{2}-\d{2}$/.test(requestedStart)) setStart(requestedStart);
    const full = query.get("plan") === "full";
    let chosen: DraftPlace[] = [];
    try {
      const cached = JSON.parse(sessionStorage.getItem(previewKey) ?? "null") as { start?: string; revision: number; stops?: DraftStop[] } | null;
      if (cached?.revision === draft.revision && cached.stops?.length) setProposed(cached.stops);
      if (!requestedStart && cached?.start) setStart(cached.start);
      if (sessionStorage.getItem("tripweave.research-draft") !== initial.id) return;
      sessionStorage.removeItem("tripweave.research-draft");
      const chosenKey = `tripweave.plan-places:${initial.id}`;
      chosen = JSON.parse(sessionStorage.getItem(chosenKey) ?? "[]") as DraftPlace[];
      sessionStorage.removeItem(chosenKey);
    } catch { if (!full) return; }
    finally { setPreviewLoaded(true); }
    if (window.matchMedia("(max-width: 1179px)").matches) setLayout("assistant");
    const initialTerms = researchTerms(draft.preferences).slice(0, full ? 2 : 3);
    const terms = initialTerms.length ? initialTerms : [topic];
    void researchPlan("trip", false, full ? [...new Set([...terms, "restaurant"])] : terms, full, chosen);
  });

  useEffect(() => {
    // Let Strict Mode replay the mount before consuming the one-time consent.
    const kickoff = window.setTimeout(() => startFromPrompt(), 0);
    return () => {
      window.clearTimeout(kickoff);
      research.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!previewLoaded) return;
    try {
      if (proposed?.length || start) sessionStorage.setItem(previewKey, JSON.stringify({ start, stops: proposed, revision: draft.revision }));
      else sessionStorage.removeItem(previewKey);
    } catch { /* The current view remains editable. */ }
  }, [previewLoaded, previewKey, start, proposed, draft.revision]);

  function cancelResearch() {
    research.current?.abort();
    research.current = null;
    setResearching(false);
    setResearchStopped(true);
    setProgress(entries => entries.filter(item => item.status !== "searching"));
  }

  function showVisit(stop: DraftStop) {
    setDay(stop.day);
    setSelected(stop.id);
  }

  function reviewDates(event: FormEvent) {
    event.preventDefault();
    void act(async () => setCalendar(await request<Calendar>(root + "/draft/preview", "POST", { start_date: start, revision: draft.revision })));
  }

  const month = draft.travel_month && new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" })
    .format(new Date(Date.UTC(2027, Number(draft.travel_month) - 1, 1)));
  const color = dayColor(day - 1);
  const isProposed = (stop: DraftStop) => proposed?.includes(stop) ?? false;
  const findFood = (stop: DraftStop, city: string) => stop.category === "Food" && stop.latitude === null ?
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${stop.name} ${city}`)}` : null;

  const title = <>
    <Link className="tp-brand-mark" href="/" aria-label="TripWeave home"><Route size={20} aria-hidden="true" /></Link>
    <StudioMenu />
    <div className="tp-trip-title">
      <h1>{draft.name}</h1>
      <span className="tp-trip-dates"><CalendarDays size={15} aria-hidden="true" />
        {days.length} {days.length === 1 ? "day" : "days"} · {draft.travelers} {draft.travelers === 1 ? "traveler" : "travelers"}{month && ` · ${month}`}</span>
      <span className="tp-save-state" role="status"><span className="status-dot" data-draft /> Draft · {draft.destinations.map(city => city.name).join(" · ")}</span>
    </div>
  </>;

  const actions = <>
    <button className="tp-icon-button" type="button" disabled={busy} aria-label="Refresh draft" title="Refresh draft"
      onClick={() => void act(async () => { await refresh(); setUndo([]); setRedo([]); setProposed(undefined); })}><RefreshCw size={17} aria-hidden="true" /></button>
    {draft.role === "owner" && <button className="tp-icon-button" type="button" aria-label="Share draft" title="Share draft"
      onClick={() => setModal("sharing")}><Share2 size={17} aria-hidden="true" /></button>}
    {editable && <button className="button primary tp-new-trip" type="button" disabled={busy || Boolean(proposed?.length)}
      onClick={() => { setCalendar(undefined); setModal("dates"); }}><CalendarDays size={16} aria-hidden="true" /> <span className="tp-new-trip-label">Choose dates</span></button>}
  </>;

  const assistant = editable ? <ItineraryChat days={days} current={day} stops={[...draft.stops, ...(proposed ?? [])]} editable={editable} busy={busy}
    revision={draft.revision} onApply={applyChat}>
    <div className="tp-assistant-tools">
      <section className="tp-draft-research" aria-labelledby="draft-research-title">
        <h2 id="draft-research-title"><Search size={17} aria-hidden="true" /> Find more places</h2>
        <p>Search Wikipedia near your destination and review places you’d like to add.</p>
        <label className="atlas-form draft-research-topic">Search category
          <select value={topic} disabled={busy} onChange={event => { setTopic(event.target.value); setProgress([]); }}>
            {Object.entries(searchTopics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {(researching || progress.length > 0) && <ul className="draft-research-progress" aria-label="Destination research" aria-live="polite">
          {progress.map(entry => <li key={entry.city} data-status={entry.status}>
            {entry.status === "searching" ? <LoaderCircle size={15} aria-hidden="true" /> : entry.status === "found" ?
              <Check size={15} aria-hidden="true" /> : <MapPin size={15} aria-hidden="true" />}
            <span><strong>{entry.city}</strong><small>{{ searching: "Searching place references", found: "Suggestions ready",
              empty: "No nearby Wikipedia matches. Try another search category.",
              unlocated: "Couldn’t pinpoint this destination. Try searching for a nearby city under Places to try.",
              full: "Matches found. There’s no space for additional suggested stops at this pace.",
              unavailable: "Research unavailable. You can retry." }[entry.status]}</small></span>
          </li>)}
        </ul>}
        {researching && <button className="button quiet" type="button" onClick={cancelResearch}>Stop research</button>}
        {researchStopped && <p role="status">Research stopped. You can review any visits already found or start again.</p>}
        {proposed && <section className="draft-proposal" aria-label="Suggested draft visits">
          {proposed.length ? <><h3><Sparkles size={17} aria-hidden="true" /> Suggested itinerary</h3>
            <p>Review the locations and suggested visit lengths. Opening hours and travel times still need checking.</p>
            <div className="journey-actions">
              <button className="button primary" type="button" disabled={busy} onClick={() => update([...draft.stops, ...proposed])}>Add proposed visits</button>
              <button className="button quiet" type="button" disabled={busy} onClick={() => setProposed(undefined)}>Discard preview</button>
            </div>
            <ul>{proposed.map(stop => <li key={stop.id} data-selected={selected === stop.id}>
              <button className="button quiet draft-proposal-place" type="button" onClick={() => showVisit(stop)}
                aria-pressed={selected === stop.id}><strong>{stop.name}</strong><small>Day {stop.day} · {days[stop.day - 1].name} · {stop.duration_minutes} min suggested</small></button>
              <div className="draft-proposal-actions">
                <button className="button quiet" type="button" aria-label={`Map ${stop.name}`} onClick={() => {
                  showVisit(stop);
                  if (layout !== "all" || window.matchMedia("(max-width: 1179px)").matches) setLayout("map");
                }}><MapPin size={14} aria-hidden="true" /></button>
                <button className="button quiet" type="button" disabled={busy} aria-label={`Add ${stop.name}`}
                  onClick={() => update([...draft.stops, stop], proposed.filter(item => item.id !== stop.id))}>Add visit</button>
                <button className="button quiet" type="button" disabled={busy} aria-label={`Dismiss ${stop.name}`}
                  onClick={() => { const rest = proposed.filter(item => item.id !== stop.id); setProposed(rest.length ? rest : undefined); }}>Dismiss</button>
                {referencePattern.test(stop.notes) &&
                  <a className="button quiet" href={stop.notes.match(referencePattern)?.[1]} target="_blank" rel="noreferrer"
                    aria-label={`Wikipedia source for ${stop.name}`}><ExternalLink size={14} aria-hidden="true" /></a>}
                {findFood(stop, days[stop.day - 1].name) && <a className="button quiet" target="_blank" rel="noreferrer"
                  href={findFood(stop, days[stop.day - 1].name)!} aria-label={`Find ${stop.name}`}>Find food nearby</a>}
              </div>
            </li>)}</ul>
          </> : !progress.length && <p>No visits could be added to the available days.</p>}
        </section>}
        {!researching && <div className="journey-actions">
          <button className="button secondary" disabled={busy} type="button" onClick={() => void researchPlan(researchScope,
            !researchStopped && progress.some(entry => entry.status === "unavailable"))}>
            {!researchStopped && progress.some(entry => entry.status === "unavailable") ? "Retry research" : "Research and suggest visits"}
          </button>
          {draft.destinations.length > 1 && researchScope === "day" && <button className="button quiet" disabled={busy} type="button"
            onClick={() => void researchPlan("trip")}>Research whole trip</button>}
        </div>}
      </section>
      <section className="tp-draft-research" aria-label="Places to try">
        <DraftPlaces destinations={draft.destinations.map(city => city.name)} places={places} onChange={setPlaces} />
        <button className="button quiet" type="button" disabled={busy || !places.length} onClick={() => {
          const preview = buildPreview(places);
          setProposed(preview);
          if (preview.length) showVisit(preview[0]);
        }}>Suggest a day plan from selected places</button>
      </section>
    </div>
  </ItineraryChat> : undefined;

  const itinerary = <>
    <div className="tp-day-strip">
      <nav className="days tp-day-pills" aria-label="Trip days">{days.map((_, index) =>
        <button key={index} type="button" aria-pressed={day === index + 1} style={{ "--day": dayColor(index) } as CSSProperties}
          onClick={() => { setDay(index + 1); setSelected(null); }}>Day {index + 1}</button>)}</nav>
    </div>
    <section className="timeline-panel tp-day" aria-labelledby="draft-day-title" style={{ "--day": color } as CSSProperties}>
      <div className="panel-heading tp-day-head">
        <div><h2 id="draft-day-title">Day {day} · {current.name}{displayed.length > 0 &&
          <span className="tp-day-names"> · {displayed.map(stop => stop.name).join(" · ")}</span>}</h2>
          <p>{current.protected ? "Travel day" : `${displayed.length} ${displayed.length === 1 ? "visit" : "visits"}`} · Draft days get dates when you choose them</p></div>
      </div>
      {editable && <div className="tp-day-tools">
        <span className="tp-spacer" />
        <button type="button" className="tp-icon-button" aria-label="Undo" title="Undo" disabled={busy || !undo.length || Boolean(proposed?.length)}
          onClick={() => void act(async () => { await save(undo.at(-1)!); setUndo(undo.slice(0, -1)); setRedo([...redo, draft.stops]); })}>
          <Undo2 size={16} aria-hidden="true" /></button>
        <button type="button" className="tp-icon-button" aria-label="Redo" title="Redo" disabled={busy || !redo.length || Boolean(proposed?.length)}
          onClick={() => void act(async () => { await save(redo.at(-1)!); setRedo(redo.slice(0, -1)); setUndo([...undo, draft.stops]); })}>
          <Redo2 size={16} aria-hidden="true" /></button>
        {!current.protected && <button className="button secondary tp-add" type="button" disabled={busy} onClick={() => setEditing({ id: crypto.randomUUID(), day,
          name: "", duration_minutes: 60, category: "Sightseeing", notes: "", latitude: null, longitude: null })}><Plus size={15} aria-hidden="true" /> Add a stop</button>}
      </div>}
      {displayed.length ? <ol className="timeline tp-timeline">{displayed.map((stop, index) => {
        const Icon = categoryIcons[stop.category];
        const food = !isProposed(stop) && findFood(stop, current.name);
        const tools = editable && !isProposed(stop);
        return <li key={stop.id} data-active={selected === stop.id} data-proposed={isProposed(stop) || undefined}>
          {index > 0 && <div className="studio-transit tp-leg"><Footprints size={14} aria-hidden="true" /><span>Travel time unknown</span></div>}
          <div className="activity-row tp-stop">
            <span className="activity-number tp-stop-index" aria-hidden="true">{index + 1}</span>
            <div className="tp-stop-card" data-tools={tools || food ? "" : undefined}>
              <button className="activity-select" type="button" aria-pressed={selected === stop.id} onClick={() => setSelected(stop.id)}>
                <span className="category-icon" data-category={stop.category}><Icon size={22} aria-hidden="true" /></span>
                <span className="activity-label"><strong>{stop.name}</strong>
                  <small>{stop.category} <span>·</span> Suggested visit: {stop.duration_minutes} min</small>
                  {isProposed(stop) && <small className="tp-proposed-tag">Proposed · not saved yet</small>}</span>
              </button>
              {(tools || food) && <div className="tp-stop-tools">
                {food && <a className="tp-text-button" target="_blank" rel="noreferrer" href={food} aria-label={`Find ${stop.name}`}>Find food nearby</a>}
                <span className="tp-spacer" />
                {tools && <>
                  <button className="tp-icon-button" type="button" disabled={busy} aria-label={`Edit ${stop.name}`} title="Edit stop"
                    onClick={() => setEditing(stop)}><Pencil size={15} aria-hidden="true" /></button>
                  <button className="tp-icon-button" type="button" disabled={busy || index === 0} aria-label={`Move ${stop.name} earlier`} title="Earlier"
                    onClick={() => move(stop, -1)}><ArrowUp size={15} aria-hidden="true" /></button>
                  <button className="tp-icon-button" type="button" disabled={busy || !draft.stops.includes(displayed[index + 1])} aria-label={`Move ${stop.name} later`}
                    title="Later" onClick={() => move(stop, 1)}><ArrowDown size={15} aria-hidden="true" /></button>
                  <button className="tp-icon-button danger" type="button" disabled={busy} aria-label={`Remove ${stop.name}`} title="Remove stop"
                    onClick={() => update(draft.stops.filter(item => item.id !== stop.id), proposed)}><Trash2 size={15} aria-hidden="true" /></button>
                </>}
              </div>}
            </div>
          </div>
        </li>;
      })}</ol> : <div className="empty-day"><CalendarDays size={24} aria-hidden="true" />
        <strong>{current.protected ? "Travel day" : "No visits yet"}</strong>
        <span>{current.protected ? "Arrival days stay open for getting there." : editable ? "Add places from the assistant or enter a stop." : "No visits planned yet."}</span></div>}
    </section>
  </>;

  return <>
    <a href="#itinerary" className="skip-link">Skip to itinerary</a>
    <div className="tp-app">
    <main className="tp-app-main" id="itinerary">
      {error && !modal && <p className="message error tp-banner-message" role="alert">{error}</p>}
      <StudioLayout view={layout} onView={setLayout} title={title} actions={actions} assistant={assistant} itinerary={itinerary}
        map={<CoordinateMap key={day} activities={pins} selected={selected} onSelect={setSelected} dayColors={{ [String(day)]: color }}
          previewIds={proposed?.map(stop => stop.id)}
          referenceIds={displayed.filter(stop => referencePattern.test(stop.notes)).map(stop => stop.id)} />} />
      {modal === "sharing" && <Dialog title="Share draft" busy={busy} onClose={() => setModal(null)}><CollaborationPanel
        trip={{...draft, destinations: draft.destinations.map(city => city.name)}} draft refreshDraft={refresh} busy={busy} onBusy={setBusy} /></Dialog>}
      {modal === "dates" && <Dialog title="Choose travel dates" busy={busy} onClose={() => setModal(null)}>
        <form onSubmit={reviewDates} className="atlas-form">
          <label>Start date<input required type="date" value={start} onChange={event => { setStart(event.target.value); setCalendar(undefined); }} /></label>
          <button className="button secondary" disabled={busy}>Preview calendar</button>
        </form>
        {error && <p role="alert" className="message error">{error}</p>}
        {calendar && <><ol>{calendar.dates.map((date, index) => <li key={date}>Day {index + 1} · {dateLabel(date, {month:"short",day:"numeric",year:"numeric"})} · {days[index].name}{days[index].protected ? " · Travel day" : ""}</li>)}</ol>
          <button className="button primary" type="button" disabled={busy} onClick={() => void act(async () => {
            await request(root + "/draft/confirm", "POST", { start_date: calendar.start_date, revision: calendar.revision });
            onConfirmed();
          })}>Confirm dates</button></>}
      </Dialog>}
      {editing && <Dialog title={draft.stops.some(stop => stop.id === editing.id) ? "Edit draft stop" : "Add a draft stop"} busy={busy} onClose={() => setEditing(undefined)}>
        <form className="atlas-form" onSubmit={event => {
          event.preventDefault();
          const exists = draft.stops.some(stop => stop.id === editing.id);
          update(exists ? draft.stops.map(stop => stop.id === editing.id ? editing : stop) : [...draft.stops, editing], proposed);
        }}>
          <label>Stop name<input required maxLength={120} value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} /></label>
          <label>Day<select value={editing.day} onChange={e => setEditing({ ...editing, day: Number(e.target.value) })}>
            {days.map((value, index) => !value.protected && <option key={index} value={index + 1}>Day {index + 1} · {value.name}</option>)}
          </select></label>
          <label>Visit duration (minutes)<input required type="number" min={5} max={240} value={editing.duration_minutes || ""}
            onChange={e => setEditing({ ...editing, duration_minutes: e.target.valueAsNumber })} /></label>
          <label>Category<select value={editing.category} onChange={e => setEditing({ ...editing, category: e.target.value as DraftStop["category"] })}>
            {categories.map(category => <option key={category}>{category}</option>)}
          </select></label>
          <label>Notes<textarea maxLength={1000} value={editing.notes} onChange={e => setEditing({ ...editing, notes: e.target.value })} /></label>
          <div className="journey-actions"><button className="button primary" disabled={busy}>Save stop</button>
            {draft.stops.some(stop => stop.id === editing.id) && <button type="button" className="button quiet danger" disabled={busy}
              onClick={() => update(draft.stops.filter(stop => stop.id !== editing.id), proposed)}>Remove stop</button>}</div>
          {error && <p role="alert" className="message error">{error}</p>}
        </form>
      </Dialog>}
    </main>
    </div>
  </>;
}
