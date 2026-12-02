"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { ArrowUpRight, Coffee, Footprints, MapPin, Route } from "lucide-react";
import { CoordinateMap } from "./coordinate-map";
import { DraftPlaces } from "./draft-places";
import { Dialog } from "./forms";
import { placePhoto } from "./place-photography";
import { ScheduleResult } from "./planning-review";
import { dateLabel, dateRange, request, tripDays, type Activity, type PlanningRun, type SamplePlace, type StarterBrief, type StarterVariant, type Trip } from "./types";

const initial: StarterBrief = { pace: "balanced", travelers: 2, protect_arrival: false, interests: [], must_visit: [], notes: "" };
const stages: Record<string, string> = {
  read_brief: "Read your saved brief",
  find_sample_places: "Load place candidates and saved visits",
  build_drafts: "Build pace options",
  validate_drafts: "Check saved constraints and draft feasibility",
};
const names = { relaxed: "Relaxed", balanced: "Balanced", active: "Active" };
const paceDescriptions = { relaxed: "Fewer visits per day", balanced: "A moderate pace", active: "More room for visits" };
const reasons = { must_visit: "Must visit", interest: "Matches an interest", catalog: "From the sample catalog" };
const interests = ["Sightseeing", "Culture", "Nature", "Food"] as const;

function running(run?: PlanningRun) {
  return run?.state === "queued" || run?.state === "running";
}

export function StarterWorkspace({ trip, catalog, onTrip, onRevision, busy, standalone = false, onVisit }: {
  trip: Trip; catalog: SamplePlace[]; onTrip: (trip: Trip) => void; onRevision: (revision: number) => void; busy: boolean; standalone?: boolean;
  onVisit?: (place: SamplePlace, day: string) => void;
}) {
  const root = "/trips/" + trip.id;
  const usableDestinations = [...new Set(trip.stages.filter(stage => stage.kind === "stay").map(stage => stage.destination))];
  const destinations = trip.stages.length ? usableDestinations : trip.destinations;
  const lisbon = destinations.some(name => /^(?:lisbon|lisboa)(?:, portugal)?$/i.test(name));
  const chengdu = destinations.some(name => /^chengdu(?:, china)?$/i.test(name));
  const city = trip.destinations.length === 1 ? trip.destinations[0].split(",")[0] : null;
  const cover = lisbon ? "/places/lisbon-monastery.webp" : chengdu ? "/places/pandas.webp" : undefined;
  const cityPlaces = catalog.filter(place => place.id.startsWith("lisbon-") ? lisbon : chengdu);
  const [brief, setBrief] = useState<StarterBrief>(initial);
  const [run, setRun] = useState<PlanningRun>();
  const [editBrief, setEditBrief] = useState(false);
  const [choice, setChoice] = useState("");
  const [mapDay, setMapDay] = useState("");
  const [mapStop, setMapStop] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [single, setSingle] = useState<StarterVariant["visits"][number]>();
  const [singleDay, setSingleDay] = useState("");
  const [lastVisit, setLastVisit] = useState<{ id: string; revision: number }>();
  const draftMap = useRef<HTMLDetailsElement>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const requestKey = useRef<{ revision: number; key: string } | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([
      request<{ brief: StarterBrief | null }>(root + "/starter-brief"),
      request<PlanningRun[]>(root + "/starter-runs"),
      request<{ pace: StarterBrief["pace"]; reuse_pace: boolean }>("/settings").catch(() => undefined),
    ]).then(([saved, history, preferences]) => {
      if (!live) return;
      setBrief(saved.brief ?? { ...initial, interests: trip.preferences?.interests ?? [],
        pace: trip.preferences?.pace || (preferences?.reuse_pace ? preferences.pace : initial.pace) });
      setRun(history[0]);
      setLoading(false);
    }, cause => {
      if (!live) return;
      setError(cause instanceof Error ? cause.message : "Could not load the planning brief.");
    });
    return () => { live = false; };
  }, [root, attempt]);

  const activeRun = running(run) ? run?.id : undefined;
  useEffect(() => {
    if (!activeRun) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const updated = await request<PlanningRun>(root + "/planning-runs/" + activeRun);
        if (!live) return;
        setRun(updated);
        if (!running(updated)) return;
      } catch (cause) {
        if (!live) return;
        setError(cause instanceof Error ? cause.message : "Could not read draft progress.");
      }
      timer = setTimeout(poll, 650);
    }
    timer = setTimeout(poll, 400);
    return () => { live = false; clearTimeout(timer); };
  }, [root, activeRun]);

  async function perform(action: () => Promise<void>) {
    setPending(true);
    setError("");
    setMessage("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not finish. Try again."); }
    finally { setPending(false); }
  }

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void perform(async () => {
      const saved = await request<{ revision: number }>(root + "/starter-brief", "PUT", { ...brief, revision: trip.revision });
      if (saved.revision !== trip.revision) onRevision(saved.revision);
      if (requestKey.current?.revision !== saved.revision) requestKey.current = { revision: saved.revision, key: crypto.randomUUID() };
      setRun(await request<PlanningRun>(root + "/starter-runs", "POST", {
        revision: saved.revision, request_key: requestKey.current.key,
      }));
      requestKey.current = null;
      setEditBrief(false);
      setChoice("");
      setMapDay("");
      setMapStop(null);
    });
  }

  const variants = run?.output?.variants ?? [];
  const variant = variants.find(item => item.id === choice) ?? variants[0];
  const dates = [...new Set(variant?.visits.map(visit => visit.day))].sort();
  const busiestDay = dates.reduce<string | undefined>((best, date) => {
    const count = variant?.visits.filter(visit => visit.day === date).length ?? 0;
    const bestCount = variant?.visits.filter(visit => visit.day === best).length ?? 0;
    return count > bestCount ? date : best;
  }, undefined);
  const shownDay = dates.includes(mapDay) ? mapDay : busiestDay;
  const controlsDisabled = loading || pending || busy || Boolean(activeRun);
  const appliedHere = Boolean(variant?.applied_revision && !variant.reverted_revision);
  const allLocations = variant?.visits.flatMap<Activity>((visit, position) => {
    const place = visit.place ?? catalog.find(item => item.id === visit.catalog_id);
    return place ? [{
      id: visit.catalog_id, position, day: visit.day, duration_minutes: visit.duration_minutes,
      start_time: null, locked: false, notes: "", place: { ...place, source: visit.place ? "manual" : "sample", hours_status: "unknown", recorded_at: null },
    }] : [];
  }) ?? [];
  const locations = allLocations.filter(visit => visit.day === shownDay).map((visit, position) => ({ ...visit, position }));
  const approvedOther = variants.some(item => item.id !== variant?.id && item.applied_revision && !item.reverted_revision);
  const canApprove = Boolean(variant && run?.revision === trip.revision && !appliedHere && !approvedOther);
  const unplanned = trip.destinations.length > 1 ? destinations.filter(name =>
    !variant?.visits.some(visit => visit.destination === name) && !trip.activities.some(item => trip.stages.some(stage =>
      stage.destination === name && stage.kind === "stay" && item.day >= stage.start_date && item.day <= stage.end_date))) : [];

  const comparing = standalone && Boolean(variant);
  return <section className="planning-workspace starter-workspace" data-comparing={comparing && !editBrief} data-has-drafts={Boolean(variant)} aria-labelledby="starter-heading">
    <div className="panel-heading"><div>
      <h2 id="starter-heading" tabIndex={-1}>{city ? `Draft your ${city} days` : "Draft visits for your route"}</h2>
      <p>Build flexible visits from your selected places and available sample catalogs.</p>
    </div>{comparing ? <button type="button" className="button secondary" aria-expanded={editBrief} onClick={() => setEditBrief(!editBrief)}>{editBrief ? "Close brief" : "Edit planning brief"}</button> : <MapPin size={19} aria-hidden="true" />}</div>
    <div className="planning-layout">
      <div className="planning-entry" hidden={comparing && !editBrief}>
        {loading && !error ? <p role="status">Loading the planning brief…</p> : loading ? <button className="button secondary" onClick={() => {
          setError("");
          setAttempt(value => value + 1);
        }}>Reload planning brief</button> : <form className="planning-form starter-form" onSubmit={generate}>
          <fieldset className="pace-picker"><legend>Preferred pace</legend><div>
            {(["relaxed", "balanced", "active"] as const).map(pace => {
              const Icon = { relaxed: Coffee, balanced: Route, active: Footprints }[pace];
              return <label key={pace}><input type="radio" name="pace" checked={brief.pace === pace}
                onChange={() => setBrief({ ...brief, pace })} /><Icon size={19} aria-hidden="true" /><strong>{names[pace]}</strong><small>{paceDescriptions[pace]}</small></label>;
            })}
          </div></fieldset>
          <label className="starter-check"><input type="checkbox" checked={brief.protect_arrival}
            onChange={event => setBrief({ ...brief, protect_arrival: event.target.checked })} /> Leave arrival day open</label>
          <fieldset><legend>Interests</legend><div className="starter-checks">
            {interests.map(item => <label key={item} className="starter-check"><input type="checkbox" checked={brief.interests.includes(item)}
              onChange={event => setBrief({ ...brief, interests: event.target.checked ? [...brief.interests, item] : brief.interests.filter(value => value !== item) })} />{item}</label>)}
          </div></fieldset>
          {!!cityPlaces.length && <fieldset><legend>Must-visit places</legend>
            {cityPlaces.map(place => <label key={place.id} className="starter-check">
              <input type="checkbox" checked={brief.must_visit.includes(place.id)}
                disabled={brief.must_visit.length >= 3 && !brief.must_visit.includes(place.id)}
                onChange={event => setBrief({ ...brief, must_visit: event.target.checked ? [...brief.must_visit, place.id] : brief.must_visit.filter(value => value !== place.id) })} /> {place.name}
            </label>)}
          </fieldset>}
          <DraftPlaces destinations={destinations} places={brief.places ?? []} onChange={places => setBrief({ ...brief, places })}
            open={!cityPlaces.length} />
          <details><summary>Group details</summary>
            <label>Travelers<input type="number" min="1" max="20" required value={brief.travelers}
              onChange={event => setBrief({ ...brief, travelers: event.target.valueAsNumber })} /></label>
            <label>Notes for your trip editors<textarea value={brief.notes} rows={2} maxLength={400}
              onChange={event => setBrief({ ...brief, notes: event.target.value })} /></label>
            <small>Group size and notes are saved for reference. This starter uses the pace, dates and place choices above.</small>
          </details>
          <button className="button primary" disabled={controlsDisabled || (!cityPlaces.length && !brief.places?.length)}>Save brief and generate drafts <ArrowUpRight size={16} aria-hidden="true" /></button>
        </form>}
      </div>
      <div className="planning-output check-result">
        {activeRun && <>
          <p role="status">{run?.state === "queued" ? "Waiting for the planning worker…" : "Preparing your drafts…"}</p>
          <button className="button quiet" disabled={pending} onClick={() => void perform(async () => {
            setRun(await request<PlanningRun>(root + "/planning-runs/" + activeRun + "/cancel", "POST"));
          })}>Cancel draft run</button>
        </>}
        {Boolean(run?.progress?.length) && <details className="starter-progress" open={Boolean(activeRun) || undefined}>
          <summary>Planning stages</summary>
          <ol>{run?.progress?.map(stage => <li key={stage}>{stages[stage] ?? stage}</li>)}</ol>
        </details>}
        {run?.output?.message && <p>{run.output.message}</p>}
        {run?.state === "cancelled" && <p role="status">Draft run canceled.</p>}
        {variant ? <>
          <div className="starter-variants draft-cards" role="group" aria-label="Draft options">
            {variants.map(item => {
              const photos = item.visits.map(visit => placePhoto(visit.name)).filter(photo => photo !== undefined);
              const photo = item.pace === "active" ? photos.at(-1) : photos[0];
              return <button key={item.id} type="button" className="button secondary" aria-pressed={variant.id === item.id}
              onClick={() => { setChoice(item.id); setMapDay(""); setMapStop(null); }}>
                {comparing && (photo?.src || cover) && <Image className="variant-photo" src={photo?.src ?? cover!} width={300} height={100} alt="" />}
                <span className="draft-icon" aria-hidden="true">{item.pace === "relaxed" ? <Coffee /> : item.pace === "balanced" ? <Route /> : <Footprints />}</span><strong>{names[item.pace]}</strong><span>{paceDescriptions[item.pace]}</span>
                <small>{item.visits.length} {item.visits.length === 1 ? "visit" : "visits"} / {new Set(item.visits.map(visit => visit.day)).size} planned days</small>
              <small>{item.visits.reduce((sum, visit) => sum + visit.duration_minutes, 0)} min of visits</small>
              </button>;
            })}
          </div>
          <p>Opening hours and travel times are unknown. These drafts suggest days using estimated visit durations.</p>
          {!!unplanned.length && <p className="message">No visits in this draft for {unplanned.join(", ")}. Add places or adjust available time in those destinations.</p>}
          <div className="draft-day-preview"><div className="draft-timeline">
          {dates.map(date => <section key={date} className="starter-day">
            <h3>{dateLabel(date, { weekday: "short", month: "short", day: "numeric" })}{trip.destinations.length > 1 && ` · ${variant.visits.find(visit => visit.day === date)?.destination ?? ""}`}</h3>
            <ul>{variant.visits.filter(visit => visit.day === date).map(visit => <li key={visit.catalog_id}>
              <button type="button" className="draft-place-button" aria-pressed={shownDay === date && mapStop === visit.catalog_id}
                onClick={() => {
                  if (draftMap.current) draftMap.current.open = true;
                  setMapDay(date);
                  setMapStop(visit.catalog_id);
                  const place = catalog.find(item => item.id === visit.catalog_id);
                  if (onVisit && place) onVisit(place, date);
                }}><strong>{visit.name}</strong>
                <small>{visit.duration_minutes} min · {visit.place ? visit.place.article_id ? "Wikipedia reference" : "Your place" : reasons[visit.reason]}</small></button>
              {visit.place?.article_id && <a className="button quiet draft-add-visit" target="_blank" rel="noreferrer"
                href={`https://en.wikipedia.org/?curid=${visit.place.article_id}`}>Source</a>}
              {canApprove && <button type="button" className="button quiet draft-add-visit"
                aria-label={`Add one visit: ${visit.name}`} disabled={controlsDisabled}
                onClick={() => { setError(""); setSingle(visit); setSingleDay(date); }}>Add one visit</button>}
            </li>)}</ul>
          </section>)}
          </div>
          <details className="starter-map" ref={draftMap} open={standalone || undefined}>
            <summary>Preview draft on the map</summary>
            <div className="starter-variants" role="group" aria-label="Draft map days">
              {dates.map(date => <button key={date} className="button secondary" type="button" aria-pressed={shownDay === date}
                onClick={() => { setMapDay(date); setMapStop(null); }}>{dateLabel(date, { month: "short", day: "numeric" })}</button>)}
            </div>
            <CoordinateMap key={shownDay} activities={locations} selected={mapStop} onSelect={setMapStop} />
          </details>
          </div>
          <details className="starter-checks-detail"><summary>Feasibility and evidence</summary>
            <ScheduleResult result={variant.result} activities={allLocations} />
          </details>
          {appliedHere ? <>
            <p>This draft was added to your itinerary.</p>
            {variant.applied_revision === trip.revision && <button className="button secondary" disabled={controlsDisabled}
              onClick={() => void perform(async () => {
                onTrip(await request<Trip>(root + "/schedule-proposals/" + variant.id + "/undo", "POST", { revision: trip.revision }));
                setRun(await request<PlanningRun>(root + "/planning-runs/" + run?.id));
                setMessage("Draft additions removed.");
              })}>Undo draft additions</button>}
          </> : approvedOther || run?.revision !== trip.revision ? <p>This draft is out of date. Generate a new draft to apply changes.</p> :
            <button className="button primary" disabled={controlsDisabled} onClick={() => void perform(async () => {
              onTrip(await request<Trip>(root + "/schedule-proposals/" + variant.id + "/apply", "POST", { revision: trip.revision }));
              setRun(await request<PlanningRun>(root + "/planning-runs/" + run?.id));
              setMessage("Draft visits added to your itinerary.");
            })}>Approve and add visits</button>}
          {lastVisit?.revision === trip.revision && <div className="draft-single-status">
            <p role="status">One visit added. Generate a new draft to review the remaining places.</p>
            <button className="button secondary" type="button" disabled={controlsDisabled} onClick={() => void perform(async () => {
              onTrip(await request<Trip>(root + "/schedule-proposals/" + lastVisit.id + "/undo", "POST", { revision: trip.revision }));
              setLastVisit(undefined);
              setMessage("Visit removed.");
            })}>Undo visit addition</button>
          </div>}
        </> : !activeRun && !run?.output?.message && <div className="brief-cover">{cover && <Image src={cover} alt="" width={640} height={260} />}
            <div><h3>Your planning brief</h3><p>{dateRange(trip)}</p><dl><div><dt>Preferred pace</dt><dd>{names[brief.pace]}</dd></div>
            <div><dt>Must-visit places</dt><dd>{brief.must_visit.length}</dd></div></dl>
            <small>{cityPlaces.length || brief.places?.length ? "Generate drafts to compare day plans before adding visits." : "Choose places to visit to generate your first draft."}</small></div></div>}
      </div>
    </div>
    {error && !single && <p role="alert" className="message error">{error}</p>}
    {message && <p role="status" className="message">{message}</p>}
    {single && variant && <Dialog title={`Add ${single.name}`} busy={pending} onClose={() => { setSingle(undefined); setError(""); }}>
      <p>This adds one flexible visit of {single.duration_minutes} minutes{single.destination ? ` in ${single.destination}` : ""}.</p>
      {error && <p className="message error" role="alert">{error}</p>}
      <form onSubmit={event => {
        event.preventDefault();
        void perform(async () => {
          const saved = await request<{ trip: Trip; proposal_id: string }>(root + "/schedule-proposals/" + variant.id + "/visit", "POST",
            { revision: trip.revision, catalog_id: single.catalog_id, day: singleDay });
          onTrip(saved.trip);
          setLastVisit({ id: saved.proposal_id, revision: saved.trip.revision });
          setSingle(undefined);
        });
      }}>
        <label>Visit day<select value={singleDay} onChange={event => setSingleDay(event.target.value)}>
          {tripDays(trip).filter(date => (!brief.protect_arrival || date !== trip.start_date) && (!trip.stages.length ||
            trip.stages.some(stage => stage.kind === "stay" && (!single.destination || stage.destination === single.destination) && date >= stage.start_date && date <= stage.end_date)))
            .map(date => <option key={date} value={date}>{dateLabel(date, { weekday: "long", month: "short", day: "numeric" })}</option>)}
        </select></label>
        <button className="button primary" disabled={!canApprove || controlsDisabled}>Approve one visit</button>
      </form>
    </Dialog>}
  </section>;
}
