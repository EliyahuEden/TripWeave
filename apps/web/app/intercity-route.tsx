"use client";

import { ArrowRight, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { dateLabel, request, type Trip } from "./types";

const modes = { train: "Train", flight: "Flight", road: "Road", ferry: "Ferry", other: "Other" } as const;
type Mode = keyof typeof modes;
type EstimateInput = {
  origin: string; destination: string; mode: Mode; minutes: number;
  source: string; checked_on: string; valid_through: string;
};
type Estimate = EstimateInput & { recorded_at: string };
type Evidence = { revision: number; estimates: (Estimate & { status: "estimated" | "stale" })[] };
type Criteria = { mode: Mode | null; keep_endpoints: boolean };
type Order = { id: string; cities: string[]; total_minutes: number; legs: Estimate[] };
type Review = {
  revision: number; can_apply: boolean; baseline_minutes: number | null; alternatives: Order[];
  baseline: { origin: string; destination: string; status: "estimated" | "stale" | "unknown"; evidence: Estimate | null }[];
};

type Plan = {
  revision: number; changes_dates: boolean; can_apply: boolean; message: string | null;
  stages: { destination: string; start_date: string; end_date: string }[];
  transfers: { origin: string; destination: string; mode: Mode; minutes: number; source: string; day: string;
    depart: string; arrive_day: string; arrive: string; reserved: boolean }[];
};

const shortDate = { month: "short", day: "numeric", year: "numeric" } as const;

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? hours + " hr" + (rest ? " " + rest + " min" : "") : rest + " min";
}

function Pair({ origin, destination }: { origin: string; destination: string }) {
  return <span className="route-pair">{origin}<ArrowRight size={14} aria-label="to" />{destination}</span>;
}

function EvidenceDetails({ estimate }: { estimate: Estimate }) {
  return <small>{modes[estimate.mode]} · {estimate.source} · Checked {dateLabel(estimate.checked_on, shortDate)} · Valid through {dateLabel(estimate.valid_through, shortDate)}</small>;
}

export function IntercityRoute({ trip, onTrip }: { trip: Trip; onTrip: (value: Trip) => void }) {
  const root = "/trips/" + trip.id + "/intercity";
  const [evidence, setEvidence] = useState<Evidence>();
  const [criteria, setCriteria] = useState<Criteria>({ mode: null, keep_endpoints: true });
  const [review, setReview] = useState<Review>();
  const [confirm, setConfirm] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [plan, setPlan] = useState<Plan>();
  const editable = trip.role !== "viewer" && !trip.archived;
  const current = evidence?.revision === trip.revision;
  const day = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    let active = true;
    request<Evidence>(root + "/evidence").then(result => {
      if (active) setEvidence(result);
    }, cause => { if (active) setError(cause instanceof Error ? cause.message : "Could not load travel estimates."); });
    return () => { active = false; };
  }, [root, trip.revision, attempt]);

  async function perform(work: () => Promise<void>) {
    setError("");
    setStatus("");
    setBusy(true);
    try { await work(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update this route."); }
    finally { setBusy(false); }
  }

  async function save(estimates: (EstimateInput | Estimate)[]) {
    const payload = estimates.map(({ origin, destination, mode, minutes, source, checked_on, valid_through }) =>
      ({ origin, destination, mode, minutes, source, checked_on, valid_through }));
    const saved = await request<Evidence>(root + "/evidence", "PUT", { estimates: payload, revision: trip.revision });
    setEvidence(saved);
    onTrip({ ...trip, revision: saved.revision });
    setReview(undefined);
    setConfirm(undefined);
    setStatus("Travel estimates saved.");
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const item: EstimateInput = {
      origin: String(values.get("origin")), destination: String(values.get("destination")),
      mode: values.get("mode") as Mode, minutes: Number(values.get("minutes")), source: String(values.get("source")),
      checked_on: String(values.get("checked")), valid_through: String(values.get("valid")),
    };
    void perform(async () => {
      await save([...(evidence?.estimates ?? []).filter(old =>
        old.origin !== item.origin || old.destination !== item.destination || old.mode !== item.mode), item]);
    });
  }

  function setFilter(next: Criteria) {
    setCriteria(next);
    setReview(undefined);
    setConfirm(undefined);
  }

  async function apply(option: Order) {
    const saved = await request<Trip>(root + "/apply", "POST", { ...criteria, revision: review?.revision, order_id: option.id });
    onTrip(saved);
    setReview(undefined);
    setConfirm(undefined);
    setStatus("City order saved. You can now assign dates to each stop.");
  }

  async function preparePlan() {
    setPlan(await request<Plan>(root + "/transfer-plan", "POST", { revision: trip.revision, mode: criteria.mode }));
  }

  async function applyPlan(confirmDates: boolean) {
    const saved = await request<Trip>(root + "/apply-transfers", "POST",
      { revision: trip.revision, mode: criteria.mode, confirm_dates: confirmDates });
    onTrip(saved);
    setPlan(undefined);
    setStatus("Transfers reserved. Plan the days around them.");
  }

  return <section className="atlas-panel intercity-panel" aria-labelledby="intercity-heading">
    <div className="atlas-panel-heading">
      <h2 id="intercity-heading">Intercity route comparison</h2>
    </div>
    <p className="atlas-muted">Compare city orders using estimated travel times from your sources.</p>
    <ol className="intercity-path" aria-label="Saved city order">
      {trip.destinations.map((city, index) => <li key={city}>{index > 0 && <ArrowRight size={15} aria-hidden="true" />}{city}</li>)}
    </ol>
    {editable && <details className="intercity-editor">
      <summary>Add or update an estimate</summary>
      <form className="atlas-form" onSubmit={add}>
        <div className="atlas-fields">
          <label>From<select name="origin" defaultValue={trip.destinations[0]}>
            {trip.destinations.map(city => <option key={city}>{city}</option>)}
          </select></label>
          <label>To<select name="destination" defaultValue={trip.destinations[1]}>
            {trip.destinations.map(city => <option key={city}>{city}</option>)}
          </select></label>
          <label>Travel mode<select name="mode">{Object.entries(modes).map(([value, label]) =>
            <option value={value} key={value}>{label}</option>)}</select></label>
          <label>Travel time in minutes<input name="minutes" type="number" min={1} max={10080} step={1} required /></label>
          <label>Date checked<input name="checked" type="date" defaultValue={day} max={day} required /></label>
          <label>Valid through<input name="valid" type="date" defaultValue={day} required /></label>
        </div>
        <label>Estimate source<input name="source" maxLength={120} required placeholder="Operator, booking site, or reference" /></label>
        <button className="button primary" disabled={busy || !current}>Save estimate</button>
      </form>
    </details>}

    {!!evidence?.estimates.length && <details className="intercity-editor">
      <summary>Saved estimates ({evidence.estimates.length})</summary>
      <ul className="intercity-legs">{evidence.estimates.map(estimate => <li key={JSON.stringify([estimate.origin, estimate.destination, estimate.mode])}>
        <div><Pair origin={estimate.origin} destination={estimate.destination} /><EvidenceDetails estimate={estimate} /></div>
        <strong>{duration(estimate.minutes)}<small>{estimate.status === "stale" ? "Stale" : "Estimated"}</small></strong>
        {editable && <button type="button" className="icon-button" disabled={busy || !current}
          aria-label={"Remove " + modes[estimate.mode] + " estimate from " + estimate.origin + " to " + estimate.destination}
          onClick={() => void perform(() => save(evidence.estimates.filter(item => item !== estimate)))}><Trash2 size={16} aria-hidden="true" /></button>}
      </li>)}</ul>
    </details>}
    <form className="intercity-criteria atlas-form" onSubmit={event => {
      event.preventDefault();
      void perform(async () => {
        setConfirm(undefined);
        setReview(await request<Review>(root + "/compare", "POST", { ...criteria, revision: trip.revision }));
      });
    }}>
      <label>Compare using<select value={criteria.mode ?? ""} onChange={event =>
        setFilter({ ...criteria, mode: event.target.value ? event.target.value as Mode : null })}>
        <option value="">Any saved mode</option>
        {Object.entries(modes).map(([value, label]) => <option key={value} value={value}>{label} only</option>)}
      </select></label>
      <label className="intercity-endpoints"><input type="checkbox" checked={criteria.keep_endpoints}
        onChange={event => setFilter({ ...criteria, keep_endpoints: event.target.checked })} /> Keep first and last city</label>
      <button className="button secondary" disabled={busy || !current}>Compare city orders</button>
    </form>
    {!evidence && !error && <p role="status" className="atlas-muted">Loading intercity estimates…</p>}
    {evidence && !current && <p role="status">Trip changed. Reload before saving or comparing the route.</p>}
    {(error || (evidence && !current)) && <div className="atlas-feedback">
      {error && <p role="alert" className="message error">{error}</p>}
      <button type="button" className="button quiet" disabled={busy} onClick={() => void perform(async () => {
        onTrip(await request<Trip>("/trips/" + trip.id)); setAttempt(value => value + 1); setReview(undefined); setConfirm(undefined);
      })}>Reload route</button>
    </div>}
    {status && <p role="status" className="message">{status}</p>}
    {editable && trip.destinations.length > 1 && <div className="intercity-transfers">
      <button type="button" className="button secondary" disabled={busy || !current}
        onClick={() => void perform(preparePlan)}>Reserve travel days between cities</button>
      {plan && plan.revision === trip.revision && <section aria-labelledby="transfer-plan-title">
        <h3 id="transfer-plan-title">Transfer blocks</h3>
        {plan.message && <p className="atlas-muted">{plan.message}</p>}
        {plan.changes_dates && plan.stages.length > 0 && <>
          <p>These stay dates are new. Nothing is saved until you confirm them.</p>
          <ol className="intercity-legs">{plan.stages.map(stage => <li key={stage.destination}>
            <div><strong>{stage.destination}</strong></div>
            <strong>{dateLabel(stage.start_date, shortDate)} to {dateLabel(stage.end_date, shortDate)}</strong>
          </li>)}</ol>
        </>}
        {!plan.changes_dates && plan.stages.length > 0 && <p className="atlas-muted">Your saved stay dates stay as they are.</p>}
        <ol className="intercity-legs">{plan.transfers.map(item => <li key={item.origin + item.destination}>
          <div><Pair origin={item.origin} destination={item.destination} />
            <small>{modes[item.mode]} · {item.source} · {dateLabel(item.day, shortDate)}, leaves {item.depart.slice(0, 5)}, arrives {item.arrive.slice(0, 5)}
              {item.arrive_day !== item.day ? " on " + dateLabel(item.arrive_day, shortDate) : ""}</small>
            {item.reserved && <small>A fixed transfer is already saved here, so it is kept.</small>}</div>
          <strong>{duration(item.minutes)}<small>{item.reserved ? "Kept" : "Estimated"}</small></strong>
        </li>)}</ol>
        {plan.can_apply && <div className="journey-actions">
          <button type="button" className="button primary" disabled={busy}
            onClick={() => void perform(() => applyPlan(plan.changes_dates))}>
            {plan.changes_dates ? "Confirm dates and reserve transfers" : "Reserve transfers"}</button>
          <button type="button" className="button quiet" disabled={busy} onClick={() => setPlan(undefined)}>Cancel</button>
        </div>}
      </section>}
    </div>}
    {review && review.revision === trip.revision && <div className="intercity-results">
      <section aria-labelledby="intercity-baseline">
        <h3 id="intercity-baseline">Saved order</h3>
        <p>{review.baseline_minutes === null ? "Total unknown" : duration(review.baseline_minutes) + " estimated travel"}</p>
        <ul className="intercity-legs">{review.baseline.map(leg => <li key={JSON.stringify([leg.origin, leg.destination])}>
          <div><Pair origin={leg.origin} destination={leg.destination} />{leg.evidence && <EvidenceDetails estimate={leg.evidence} />}</div>
          <strong>{leg.evidence ? duration(leg.evidence.minutes) : leg.status === "stale" ? "Stale estimate" : "Unknown"}</strong>
        </li>)}</ul>
      </section>
      <section aria-labelledby="intercity-alternatives">
        <h3 id="intercity-alternatives">Alternative city orders</h3>
        {review.alternatives.length === 0 && <p className="atlas-muted">No different order has current estimates for every leg with these filters.</p>}
        {review.alternatives.length > 0 && !review.can_apply && <p className="atlas-muted">
          {editable ? "This trip already has stages, visits or commitments. You can review alternative orders here." : "These orders are available for review."}
        </p>}
        <ol className="intercity-options">
          {review.alternatives.map(option => {
            const difference = review.baseline_minutes === null ? null : option.total_minutes - review.baseline_minutes;
            return <li key={option.id}>
              <ol className="intercity-path" aria-label="Alternative city order">
                {option.cities.map((city, index) => <li key={city}>{index > 0 && <ArrowRight size={14} aria-hidden="true" />}{city}</li>)}
              </ol>
              <p><strong>{duration(option.total_minutes)} estimated travel</strong>{difference === null ? "" :
                difference === 0 ? " · Same estimate as saved order" : " · " + duration(Math.abs(difference)) + (difference < 0 ? " shorter" : " longer")}</p>
              <details><summary>Legs and sources</summary><ul className="intercity-legs">{option.legs.map(leg => <li key={leg.origin}>
                <div><Pair origin={leg.origin} destination={leg.destination} /><EvidenceDetails estimate={leg} /></div><strong>{duration(leg.minutes)}</strong>
              </li>)}</ul></details>
              {review.can_apply && (confirm === option.id ? <div className="journey-actions">
                <button type="button" className="button primary" disabled={busy} onClick={() => void perform(() => apply(option))}>Confirm city order</button>
                <button type="button" className="button quiet" disabled={busy} onClick={() => setConfirm(undefined)}>Cancel</button>
              </div> : <button type="button" className="button secondary" disabled={busy} onClick={() => setConfirm(option.id)}>Use this order</button>)}
            </li>;
          })}
        </ol>
      </section>
    </div>}
  </section>;
}
