"use client";

import {
  ArrowDown, ArrowUp, CalendarDays, Check, ChevronDown, CircleHelp, Clock3, Compass, Globe2, GripVertical,
  Leaf, ListChecks, LockKeyhole, MapPin, Pencil, Plus, Route, Shapes, TentTree, Trash2, UserRound, Users, Utensils,
} from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { ActivityForm, Dialog, TripForm, type NewActivity } from "./forms";
import { CoordinateMap } from "./coordinate-map";
import { CollaborationPanel } from "./collaboration";
import { TripMode } from "./trip-mode";
import { PlanningEvidenceEditor } from "./planning-evidence";
import { dayLong, ScheduleProposalDetails, ScheduleResult } from "./planning-review";
import { PlanningWorkspace } from "./planning-workspace";
import { ApiError, dateLabel, dateRange, request, tripDays, type Activity, type ActivityDetails,
  type Feasibility, type Identity, type SamplePlace, type ScheduleProposal, type Trip, type TripInput, type TripSummary } from "./types";

type Modal = "create" | "trip" | "activity" | "sign-in" | "sign-up" | "limits" | "access" | "trip-mode" | null;
const icons = { Sightseeing: Compass, Food: Utensils, Nature: Leaf, Culture: Shapes, Stay: TentTree, Other: MapPin };
export default function Studio() {
  const [trip, setTrip] = useState<Trip | null>(null);
  const [trips, setTrips] = useState<TripSummary[]>([]);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [catalog, setCatalog] = useState<SamplePlace[]>([]);
  const [day, setDay] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [editing, setEditing] = useState<Activity | undefined>();
  const [loading, setLoading] = useState(true);
  const [verificationPending, setVerificationPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const dragId = useRef<string | null>(null);
  const [dropDate, setDropDate] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [feasibility, setFeasibility] = useState<Feasibility | null>(null);
  const [proposal, setProposal] = useState<ScheduleProposal | null>(null);
  const [timelinePreview, setTimelinePreview] = useState<ScheduleProposal | null>(null);
  const [showEvidence, setShowEvidence] = useState(false);
  const [planningError, setPlanningError] = useState("");
  const picker = useRef<HTMLDetailsElement>(null);

  const choose = useCallback((value: Trip) => {
    setTrip(value);
    setDay(value.start_date);
    setSelected(null);
    setShowEvidence(false);
    setPlanningError("");
    setFeasibility(null);
    setProposal(null);
    setTimelinePreview(null);
    const url = new URL(window.location.href);
    if (value.id === "sample" || value.id === "sample-lisbon") {
      url.searchParams.delete("trip");
      if (value.id === "sample-lisbon") url.searchParams.set("example", "lisbon");
      else url.searchParams.delete("example");
    } else {
      url.searchParams.delete("example");
      url.searchParams.set("trip", value.id);
    }
    window.history.replaceState(null, "", url);
  }, []);

  const boot = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [profile, examples] = await Promise.all([
        request<Identity>("/auth/me").catch(cause => {
          if (cause instanceof ApiError && cause.status === 401) return null;
          throw cause;
        }),
        request<SamplePlace[]>("/sample/places"),
      ]);
      setIdentity(profile);
      setCatalog(examples);
      const list = profile ? await request<TripSummary[]>("/trips") : [];
      setTrips(list);
      const requested = new URL(window.location.href).searchParams.get("trip");
      const entry = list.find(item => item.id === requested) || list.find(item => !item.archived);
      const lisbon = new URL(window.location.href).searchParams.get("example") === "lisbon";
      choose(await request<Trip>(entry && !lisbon ? "/trips/" + entry.id : lisbon ? "/sample/lisbon" : "/sample"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load the studio.");
    } finally {
      setLoading(false);
    }
  }, [choose]);

  useEffect(() => { void boot(); }, [boot]);

  async function run(operation: () => Promise<void>, refresh?: boolean, reportError: (message: string) => void = setError) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setPlanningError("");
    try {
      await operation();
    } catch (cause) {
      reportError(cause instanceof Error ? cause.message : "Unable to save. Try again.");
      if (refresh && trip && cause instanceof ApiError && cause.status === 409) {
        try { sync(await request<Trip>("/trips/" + trip.id)); }
        catch { /* Preserve the original actionable error. */ }
      }
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }

  const sync = useCallback((value: Trip) => {
    setTrip(value);
    setFeasibility(null);
    setProposal(null);
    setTimelinePreview(null);
    setTrips(current => current.some(entry => entry.id === value.id) ?
      current.map(entry => entry.id === value.id ? value : entry) : [value, ...current]);
    setDay(current => current >= value.start_date && current <= value.end_date ? current : value.start_date);
  }, []);

  const liveTripId = trip?.id;
  const liveRevision = trip?.revision;
  const liveRole = trip?.role;
  useEffect(() => {
    if (!liveTripId || liveTripId.startsWith("sample") || modal || busy) return;
    let active = true;
    let checking = false;
    async function checkRevision() {
      if (document.visibilityState !== "visible" || document.activeElement?.closest("form") || checking) return;
      checking = true;
      const root = "/trips/" + liveTripId;
      try {
        const state = await request<{ revision: number; role: Trip["role"] }>(root + "/state");
        if (active && (state.revision !== liveRevision || state.role !== liveRole)) {
          const updated = await request<Trip>(root);
          if (active) { sync(updated); setNotice("Trip updated"); }
        }
      } catch (cause) {
        if (active && cause instanceof ApiError && cause.status === 404) {
          try {
            const sample = await request<Trip>("/sample");
            if (!active) return;
            setTrips(rows => rows.filter(row => row.id !== liveTripId));
            choose(sample);
            setNotice("Trip access was removed");
          } catch { /* Retry when the next revision check runs. */ }
        }
      } finally { checking = false; }
    }
    const timer = window.setInterval(checkRevision, 15000);
    window.addEventListener("focus", checkRevision);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", checkRevision);
    };
  }, [busy, choose, liveRevision, liveRole, liveTripId, modal, sync]);

  function open(next: Modal, activity?: Activity) {
    setError("");
    setEditing(activity);
    setVerificationPending(false);
    setModal(next);
  }

  async function ensureIdentity() {
    if (!identity) setIdentity(await request<Identity>("/auth/guest", "POST"));
  }

  function switchTrip(id: string) {
    if (picker.current) picker.current.open = false;
    void run(async () => choose(await request<Trip>(id === "sample-lisbon" ? "/sample/lisbon" : id === "sample" ? "/sample" : "/trips/" + id)));
  }

  function saveTrip(data: TripInput) {
    const update = modal === "trip" && trip;
    void run(async () => {
      await ensureIdentity();
      const value = await request<Trip>(update ? "/trips/" + trip.id : "/trips", update ? "PUT" : "POST",
        update ? { ...data, revision: trip.revision } : data);
      if (!update) choose(value);
      sync(value);
      setModal(null);
      setNotice("Trip saved");
    }, Boolean(update));
  }

  function copySample() {
    void run(async () => {
      await ensureIdentity();
      const value = await request<Trip>(trip?.id === "sample-lisbon" ? "/trips/sample/lisbon" : "/trips/sample", "POST");
      choose(value);
      sync(value);
      setNotice("Sample trip copied");
    });
  }

  function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      const result = await request<Identity>(modal === "sign-up" ? "/auth/signup" : "/auth/login", "POST",
        { email: data.get("email"), password: data.get("password") });
      if (result.verification_required) { setVerificationPending(true); return; }
      setIdentity(result);
      setModal(null);
      await boot();
    });
  }

  function selectDay(date: string) {
    setDay(date);
    setSelected(null);
  }

  function updateActivity(method: string, suffix: string, data: object, message: string, after?: (value: Trip) => void) {
    if (!trip) return;
    void run(async () => {
      const value = await request<Trip>("/trips/" + trip.id + "/activities" + suffix, method, { ...data, revision: trip.revision });
      sync(value);
      setModal(null);
      setNotice(message);
      after?.(value);
    }, true);
  }

  function moveTo(id: string, date: string, position: number) {
    updateActivity("POST", "/" + id + "/move", { day: date, position }, "Activity moved", () => {
      setDay(date);
      setSelected(id);
    });
  }

  function drop(event: DragEvent, date: string, position: number) {
    event.preventDefault();
    setDropDate("");
    const id = dragId.current;
    dragId.current = null;
    const activity = trip?.activities.find(item => item.id === id);
    if (activity && (activity.day !== date || activity.position !== position) &&
      (!activity.locked || activity.day === date)) moveTo(activity.id, date, position);
  }

  const dates = trip ? tripDays(trip) : [];
  const changes = new Map(timelinePreview?.changes.map(change => [change.activity_id, change]));
  const activities = (trip?.activities.filter(activity => activity.day === day) ?? []).map(activity => {
    const change = changes.get(activity.id);
    return change ? { ...activity, start_time: change.start_time, position: change.position } : activity;
  }).sort((a, b) => a.position - b.position);

  function previewOnTrip(value: ScheduleProposal) {
    setTimelinePreview(value);
    const first = trip?.activities.find(activity => activity.id === value.changes[0]?.activity_id);
    if (first) setDay(first.day);
    setSelected(null);
    window.requestAnimationFrame(() => document.getElementById("trip-preview")?.focus());
  }
  const focused = activities.find(activity => activity.id === selected);
  const editable = Boolean(trip && trip.role !== "viewer" && !trip.archived);
  const preview = trip?.id === "sample" || trip?.id === "sample-lisbon";
  const chengduPhoto = trip?.sample && trip.destinations.includes("Chengdu, China");
  const timelineEditable = editable && !timelinePreview;
  const canEdit = timelineEditable && !busy;

  return <>
    <a href="#itinerary" className="skip-link">Skip to itinerary</a>
    <header className="site-header">
      <div className="shell topbar">
        <a className="brand" href="/" aria-label="TripWeave home"><span><Route size={21} /></span>TripWeave</a>
        <div className="top-actions">
          <details className="trip-picker" ref={picker}>
            <summary><MapPin size={16} /> <span>My trips</span> <ChevronDown size={14} /></summary>
            <div className="trip-menu">
              {trips.map(entry => <button key={entry.id} type="button" onClick={() => switchTrip(entry.id)} disabled={busy}>
                <span>{entry.name}{entry.archived ? " · Archived" : ""}</span>{trip?.id === entry.id && <Check size={15} />}
              </button>)}
              <button type="button" onClick={() => switchTrip("sample")} disabled={busy}><span>Chengdu sample itinerary</span>{trip?.id === "sample" && <Check size={15} />}</button>
              <button type="button" onClick={() => switchTrip("sample-lisbon")} disabled={busy}><span>Lisbon sample itinerary</span>{trip?.id === "sample-lisbon" && <Check size={15} />}</button>
            </div>
          </details>
          {identity?.email ? <button className="button quiet account" aria-label="Sign out" onClick={() => void run(async () => {
            await request("/auth/logout", "POST");
            await boot();
          })} disabled={busy} title={identity.email}><UserRound size={17} /><span>Sign out</span></button> :
            <button className="button quiet account" aria-label={identity ? "Save account" : "Sign in"} onClick={() => open(identity ? "sign-up" : "sign-in")} disabled={busy}>
              <UserRound size={17} /><span>{identity ? "Save account" : "Sign in"}</span>
            </button>}
          <button className="button primary" onClick={() => open("create")} disabled={busy || loading}><Plus size={17} /> New trip</button>
        </div>
      </div>
    </header>

    <main className="shell workspace" id="itinerary" aria-busy={loading}>
      {loading && <p className="message" role="status">Loading your planning studio…</p>}
      {!loading && !trip && <><p role="alert" className="message error">{error}</p><button className="button secondary" onClick={() => void boot()}>Retry</button></>}
      {trip && <>
        <div className="workbench-line">
          <span><Compass size={16} /> Planning studio</span>
          <span role="status">{notice ? <><Check size={15} /> {notice}</> :
            preview ? "Sample itinerary" : trip.archived ? "Archived trip" : <><span className="status-dot" /> {trip.role === "viewer" ? "Viewer access" : trip.role === "editor" ? "Editor access" : "Saved"}</>}</span>
        </div>
        <section className={`trip-banner ${chengduPhoto ? "photo-banner" : ""}`} aria-labelledby="trip-title">
          {chengduPhoto && <Image src="/chengdu.jpg" alt="" fill priority sizes="(max-width: 740px) 100vw, 1140px" className="destination-photo" />}
          <div className="banner-content">
            <span className="destination"><MapPin size={16} /> {trip.destinations.join(" · ")}</span>
            <h1 id="trip-title">{trip.name}</h1>
            <div className="trip-meta">
              <span><CalendarDays size={16} /> {dateRange(trip)}</span>
              <span><Globe2 size={16} /> {trip.timezone}</span>
            </div>
          </div>
          <div className="banner-actions">
            {!preview && <button className="button banner-button" disabled={busy} onClick={() => open("trip-mode")}><Clock3 size={15} /> Trip mode</button>}
            {preview && <button className="button banner-button" onClick={copySample} disabled={busy}><Plus size={16} /> Copy sample trip</button>}
            {editable && <button className="button banner-button" onClick={() => open("trip")} disabled={busy}><Pencil size={15} /> Trip details</button>}
            {editable && trip.role === "owner" && <button className="button banner-button" onClick={() => open("access")} disabled={busy}>
              <Users size={16} /> People &amp; sharing
            </button>}
            {trip.archived && trip.role === "owner" && <button className="button banner-button" disabled={busy}
              onClick={() => void run(async () => {
                sync(await request<Trip>("/trips/" + trip.id + "/archive?archived=false", "POST", { revision: trip.revision }));
                setNotice("Trip restored");
              }, true)}>Restore trip</button>}
          </div>
        </section>

        {error && !modal && <p role="alert" className="message error">{error}</p>}
        {timelinePreview && <div className="message proposal-preview" id="trip-preview" tabIndex={-1}>
          <div><strong>Viewing proposed schedule</strong><p>The saved itinerary is unchanged.</p></div>
          <button className="button secondary" type="button" onClick={() => setTimelinePreview(null)}>Return to saved itinerary</button>
        </div>}
        <nav className="days" aria-label="Trip days">
          {dates.map((date, index) => <button key={date} type="button" className={date === dropDate ? "drop-target" : ""}
            aria-pressed={day === date} onClick={() => selectDay(date)}
            onDragOver={event => { if (canEdit && dragId.current) { event.preventDefault(); setDropDate(date); } }}
            onDragLeave={() => setDropDate("")}
            onDrop={event => {
              const count = trip.activities.filter(item => item.day === date && item.id !== dragId.current).length;
              if (canEdit) drop(event, date, count);
            }}>
            <span>Day {index + 1}</span><small>{dateLabel(date, { weekday: "short", month: "short", day: "numeric" })}</small>
          </button>)}
        </nav>

        <div className="studio-columns">
          <section className="timeline-panel" aria-labelledby="day-title">
            <div className="panel-heading">
              <div><h2 id="day-title">{day && dateLabel(day, dayLong)}</h2><p>{activities.length} {activities.length === 1 ? "activity" : "activities"}</p></div>
              {timelineEditable && <button className="button secondary" onClick={() => open("activity")} disabled={busy}><Plus size={16} /> Add activity</button>}
            </div>
            {activities.length ? <ol className="timeline">
              {activities.map(activity => {
                const Icon = icons[activity.place.category];
                const active = selected === activity.id;
                return <li key={activity.id} data-active={active}
                  onDragOver={event => { if (canEdit && dragId.current) event.preventDefault(); }}
                  onDrop={event => { if (canEdit) drop(event, day, activity.position); }}>
                  <div className="activity-row">
                    <div className="activity-time">{activity.start_time?.slice(0, 5) || "Any time"}</div>
                    <span className="activity-number">{activity.position + 1}</span>
                    <button type="button" className="activity-select" aria-expanded={active}
                      onClick={() => setSelected(active ? null : activity.id)}>
                      <span className="category-icon" data-category={activity.place.category}><Icon size={18} /></span>
                      <span className="activity-label"><strong>{activity.place.name}</strong>
                        <small>{activity.place.category} <span>·</span> {activity.duration_minutes} min {activity.locked && <LockKeyhole size={12} aria-label="Locked start" />}</small>
                      </span>
                      <ChevronDown size={16} className="row-chevron" />
                    </button>
                    {timelineEditable && <span className="drag-handle" draggable={canEdit} aria-hidden="true"
                      onDragStart={event => {
                        dragId.current = activity.id;
                        event.dataTransfer.setData("text/plain", activity.id);
                        event.dataTransfer.effectAllowed = "move";
                      }} onDragEnd={() => { dragId.current = null; setDropDate(""); }}>
                      <GripVertical size={17} />
                    </span>}
                  </div>
                  {active && <div className="activity-detail">
                    {activity.notes && <p>{activity.notes}</p>}
                    <small>{activity.place.source === "sample" ? "Sample place" : "Manual entry"}{activity.place.hours_status === "estimated" ? " · Estimated hours" :
                      activity.place.hours_status === "stale" ? " · Hours estimate is stale" : " · Opening hours unknown"}</small>
                    {timelineEditable && <div className="activity-actions">
                      <button type="button" className="button quiet" onClick={() => open("activity", activity)} disabled={busy}><Pencil size={14} /> Edit</button>
                      <button type="button" className="icon-button" aria-label="Move activity up" disabled={busy || activity.position === 0}
                        onClick={() => moveTo(activity.id, day, activity.position - 1)}><ArrowUp size={16} /></button>
                      <button type="button" className="icon-button" aria-label="Move activity down" disabled={busy || activity.position === activities.length - 1}
                        onClick={() => moveTo(activity.id, day, activity.position + 1)}><ArrowDown size={16} /></button>
                      <select aria-label="Move activity to another day" value="" disabled={busy || activity.locked || dates.length < 2}
                        onChange={event => moveTo(activity.id, event.target.value, trip.activities.filter(item => item.day === event.target.value).length)}>
                        <option value="" disabled>Move to day…</option>
                        {dates.map((date, index) => date === day ? null : <option key={date} value={date}>Day {index + 1}</option>)}
                      </select>
                      <button type="button" className="icon-button danger" aria-label="Remove activity" disabled={busy || activity.locked}
                        onClick={() => updateActivity("DELETE", "/" + activity.id, {}, "Activity removed", () => setSelected(null))}><Trash2 size={16} /></button>
                    </div>}
                  </div>}
                </li>;
              })}
            </ol> : <div className="empty-day"><CalendarDays size={24} /><strong>No activities planned</strong><span>{editable ? "Add a place to get this day started." : "This day is open."}</span></div>}
            <div className="timeline-note"><CircleHelp size={16} /><span>{preview ? "Opening hours and travel times are unknown." : "Review hours and travel estimates in Schedule check."}{trip.sample && " Sample times are illustrative."}</span></div>
          </section>

          <CoordinateMap key={trip.id + day} activities={activities} selected={focused?.id ?? null}
            onSelect={id => setSelected(id)} />
        </div>

        {!preview && <PlanningWorkspace key={trip.id} trip={trip} day={day} editable={editable} busy={busy} onPreview={previewOnTrip}
          onApply={(review, action, onSaved, onError) => void run(async () => {
            const saved = await request<Trip>("/trips/" + trip.id + "/schedule-proposals/" + review.id + "/" + action, "POST", {
              revision: action === "undo" ? trip.revision : review.revision,
            });
            sync(saved);
            setNotice(action === "undo" ? "Proposal undone" : "Proposal applied");
            onSaved(saved.revision);
          }, true, onError)} />}
        {!preview && <section className="schedule-check" aria-labelledby="schedule-check-title">
          <div className="panel-heading">
            <div><h2 id="schedule-check-title">Schedule check</h2><p>Check timing conflicts across all days.</p></div>
            <button className="button secondary" disabled={busy} onClick={() => void run(async () => {
              setProposal(null);
              setFeasibility(await request<Feasibility>("/trips/" + trip.id + "/feasibility"));
            }, true, setPlanningError)}><ListChecks size={16} /> Check schedule</button>
          </div>
          <div className="schedule-tools">
            <button className="button quiet" type="button" aria-expanded={showEvidence}
              onClick={() => setShowEvidence(!showEvidence)}>Planning evidence <ChevronDown size={14} /></button>
            {editable && <button type="button" className="button quiet" disabled={busy} onClick={() => open("limits")}>Daily limits</button>}
            {editable && activities.length > 1 && <button className="button secondary" type="button" disabled={busy}
              onClick={() => void run(async () => {
                setProposal(null);
                setProposal(await request<ScheduleProposal>("/trips/" + trip.id + "/schedule-proposals", "POST",
                  { revision: trip.revision, route_day: day }));
              }, true, setPlanningError)}>Compare day route</button>}
            {Boolean(trip.daily_limit_minutes || trip.preferred_daily_minutes) && <p>
              {trip.daily_limit_minutes ? `Daily limit ${trip.daily_limit_minutes} min` : ""}
              {trip.daily_limit_minutes && trip.preferred_daily_minutes ? " · " : ""}
              {trip.preferred_daily_minutes ? `Preferred ${trip.preferred_daily_minutes} min` : ""}
            </p>}
          </div>
          {planningError && <p className="message error" role="alert">{planningError}</p>}
          {feasibility && <div className="check-result" role="status">
            <ScheduleResult result={feasibility} activities={trip.activities} />
            {editable && feasibility.diagnostics.some(item => item.code === "overlap" || item.code === "timeline_out_of_order") && !proposal &&
              <button className="button secondary" disabled={busy} onClick={() => void run(async () => {
                setProposal(await request<ScheduleProposal>("/trips/" + trip.id + "/schedule-proposals", "POST", { revision: trip.revision }));
              }, true, setPlanningError)}>Preview timing changes</button>}
          </div>}
          {proposal && <div className="check-result proposal" aria-labelledby="proposal-title">
            <h3 id="proposal-title">{proposal.route || proposal.unavailable ? "Day route comparison" : "Proposed timing changes"}</h3>
            <ScheduleProposalDetails proposal={proposal} activities={trip.activities} />
            <div className="proposal-actions">
              {proposal.id && <button className="button secondary" type="button" disabled={busy}
                onClick={() => previewOnTrip(proposal)}>Preview on trip</button>}
              {proposal.id && <button className="button primary" disabled={busy} onClick={() => void run(async () => {
                const saved = await request<Trip>("/trips/" + trip.id + "/schedule-proposals/" + proposal.id + "/apply", "POST", { revision: proposal.revision });
                sync(saved);
                setFeasibility(proposal.result);
                setNotice("Timing changes applied");
              }, true, setPlanningError)}>{proposal.route ? "Apply route changes" : "Apply timing changes"}</button>}
              <button className="button quiet" disabled={busy} onClick={() => setProposal(null)}>Dismiss preview</button>
            </div>
          </div>}
          {showEvidence && <PlanningEvidenceEditor key={trip.id + day}
            url={"/trips/" + trip.id + "/evidence/" + day} day={day} activities={activities}
            revision={trip.revision} editable={editable} busy={busy} onChange={(path, method, values) => void run(async () => {
              sync(await request<Trip>("/trips/" + trip.id + "/evidence/" + day + path, method, { ...values, revision: trip.revision }));
              setNotice(method === "PUT" ? "Estimate saved" : "Estimate removed");
            }, true, setPlanningError)} />}
        </section>}
        <footer className="studio-footer">
          <span><Clock3 size={14} /> Times shown in {trip.timezone}</span>
          {chengduPhoto && <a href="https://commons.wikimedia.org/wiki/File:Anshun_Bridge_at_night.jpg" target="_blank" rel="noreferrer">Photo by Travel Coffee Book · CC0</a>}
        </footer>
      </>}
    </main>

    {modal && <Dialog title={
      modal === "create" ? "Create a trip" : modal === "trip" ? "Trip details" :
      modal === "activity" ? editing ? "Edit activity" : "Add an activity" : modal === "limits" ? "Daily planning limits" :
      modal === "access" ? "People & sharing" : modal === "trip-mode" ? "Trip mode" : modal === "sign-up" ? "Create an account" : "Sign in"
    } onClose={() => { setModal(null); setError(""); }} busy={busy}>
      {error && <p className="message error" role="alert">{error}</p>}
      {(modal === "create" || modal === "trip") && <>
        <TripForm trip={modal === "trip" && trip ? trip : undefined} onSave={saveTrip} busy={busy} />
        {modal === "trip" && trip?.role === "owner" && <button type="button" className="button quiet danger" disabled={busy}
          onClick={() => void run(async () => {
            sync(await request<Trip>("/trips/" + trip.id + "/archive", "POST", { revision: trip.revision }));
            setModal(null);
            setNotice("Trip archived");
          }, true)}>Archive trip</button>}
      </>}
      {modal === "trip-mode" && trip && <TripMode trip={trip} selectedDay={day} />}
      {modal === "access" && trip && <CollaborationPanel trip={trip} busy={busy} onBusy={setBusy} refreshTrip={sync} />}
      {modal === "limits" && trip && <form onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        void run(async () => {
          sync(await request<Trip>("/trips/" + trip.id + "/planning-limits", "PUT", {
            revision: trip.revision, daily_limit_minutes: Number(fields.get("limit")) || null,
            preferred_daily_minutes: Number(fields.get("preferred")) || null,
          }));
          setModal(null);
          setNotice("Daily limits saved");
        }, true);
      }}>
        <p className="form-description">Limits apply to time spent on activities each day. The preferred duration flags a gentler pace.</p>
        <label>Daily activity limit in minutes<input name="limit" type="number" min="1" max="1440" defaultValue={trip.daily_limit_minutes ?? ""} /></label>
        <label>Preferred daily activity minutes<input name="preferred" type="number" min="1" max="1440" defaultValue={trip.preferred_daily_minutes ?? ""} /></label>
        <button className="button primary form-submit" disabled={busy}>Save daily limits</button>
      </form>}
      {modal === "activity" && <ActivityForm activity={editing} catalog={catalog} busy={busy}
        onAdd={(value: NewActivity) => updateActivity("POST", "", { ...value, day }, "Activity added")}
        onEdit={(value: ActivityDetails) => updateActivity("PUT", "/" + editing?.id, value, "Activity saved")} />}
      {verificationPending && <p role="status">Check your email to verify your account and set your password.</p>}
      {!verificationPending && (modal === "sign-in" || modal === "sign-up") && <form onSubmit={submitAuth}>
        {modal === "sign-up" && identity && !identity.email && <p className="form-description">Your guest trips will move to this account.</p>}
        <label>Email<input name="email" type="email" autoComplete="username" required autoFocus /></label>
        <label>Password<input name="password" type="password" autoComplete={modal === "sign-in" ? "current-password" : "new-password"}
          minLength={10} maxLength={128} required /></label>
        <button className="button primary form-submit" disabled={busy}>{modal === "sign-in" ? "Sign in" : "Create account"}</button>
        <button type="button" className="button quiet" disabled={busy} onClick={() => open(modal === "sign-in" ? "sign-up" : "sign-in")}>
          {modal === "sign-in" ? "Create an account" : "Use an existing account"}
        </button>
        <a className="button quiet" href="/account">Account recovery</a>
      </form>}
    </Dialog>}
  </>;
}
