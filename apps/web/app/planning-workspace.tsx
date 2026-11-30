"use client";

import { ArrowUpRight, Check, History, ListChecks } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { dayLong, ScheduleProposalDetails, ScheduleResult } from "./planning-review";
import { ApiError, dateLabel, request, type PlanningRun, type ScheduleProposal, type Trip } from "./types";

type Props = {
  trip: Trip;
  day: string;
  editable: boolean;
  busy: boolean;
  onPreview: (proposal: ScheduleProposal) => void;
  onApply: (proposal: ScheduleProposal, action: "apply" | "undo", onSaved: (revision: number) => void, onError: (message: string) => void) => void;
};

const labels = {
  queued: "Queued", running: "Checking the itinerary", review: "Ready for review", complete: "Complete",
  needs_input: "Needs clarification", cancelled: "Cancelled", stale: "Trip changed", failed: "Could not finish",
};
const toolNames = {
  interpret_request: "Interpret request", load_trip_evidence: "Load trip and available evidence",
  check_schedule: "Check schedule", repair_schedule: "Repair and validate schedule", compare_route: "Compare and validate route",
  build_schedule: "Place unscheduled visits and validate", research_validation: "Check draft against external estimates",
  model_dispatch: "Interpret with language provider", lookup_places: "Look up public starter places",
  routing_evidence: "Retrieve walking estimates", opening_evidence: "Check date-specific hours", stage_proposal: "Stage for your approval",
};
const outcomes = {
  ok: "Complete", needs_input: "Needs clarification", unavailable: "Unavailable", proposal_ready: "Proposal ready", failed: "Failed",
};

function active(run: PlanningRun) {
  return run.state === "queued" || run.state === "running";
}

export function PlanningWorkspace({ trip, day, editable, busy, onPreview, onApply }: Props) {
  const path = "/trips/" + trip.id + "/planning-runs";
  const [runs, setRuns] = useState<PlanningRun[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [research, setResearch] = useState(false);
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [progressError, setProgressError] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const selected = runs?.find(row => row.id === selectedId) ?? runs?.[0];
  const activeId = runs?.find(active)?.id;
  const output = selected?.output;

  useEffect(() => {
    let listening = true;
    request<PlanningRun[]>(path).then(
      rows => { if (listening) { setRuns(rows); setError(""); } },
      cause => { if (listening) setError(cause instanceof Error ? cause.message : "Could not load planning history."); },
    );
    return () => { listening = false; };
  }, [path, reloadCount]);

  function remember(run: PlanningRun) {
    setRuns(rows => rows?.some(row => row.id === run.id) ?
      rows.map(row => row.id === run.id ? run : row) : [run, ...(rows ?? [])].slice(0, 12));
  }

  useEffect(() => {
    if (!activeId) return;
    let listening = true;
    let timer: number;
    async function poll() {
      try {
        const run = await request<PlanningRun>(path + "/" + activeId);
        if (!listening) return;
        setProgressError(false);
        remember(run);
        if (!active(run)) return;
      } catch (cause) {
        if (!listening) return;
        if (cause instanceof ApiError && [401, 403, 404].includes(cause.status)) {
          setRuns(rows => rows?.filter(row => row.id !== activeId) ?? []);
          setError(cause.message);
          return;
        }
        setProgressError(true);
      }
      if (listening) timer = window.setTimeout(poll, 900);
    }
    timer = window.setTimeout(poll, 600);
    return () => { listening = false; window.clearTimeout(timer); };
  }, [activeId, path]);

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void start(prompt, true);
  }

  async function start(text: string, clearDraft: boolean) {
    if (!text.trim() || pending || busy || activeId) return;
    setPending(true);
    setError("");
    try {
      const body = { prompt: text.trim(), day, revision: trip.revision, research };
      const payload = JSON.stringify(body);
      if (retry.current?.payload !== payload) retry.current = { payload, key: crypto.randomUUID() };
      const run = await request<PlanningRun>(path, "POST", { ...body, request_key: retry.current.key });
      retry.current = null;
      remember(run);
      setSelectedId(run.id);
      if (clearDraft) setPrompt("");
      setResearch(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start the planning run.");
    } finally { setPending(false); }
  }

  async function cancel(run: PlanningRun) {
    setPending(true);
    setError("");
    try { remember(await request<PlanningRun>(path + "/" + run.id + "/cancel", "POST")); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not cancel this run."); }
    finally { setPending(false); }
  }

  function fill(value: string) {
    setPrompt(value);
    input.current?.focus();
  }

  const proposal = output?.proposal;
  const stale = Boolean(selected && !selected.applied_revision && selected.revision !== trip.revision);

  return <section className="planning-workspace" id="planning-assistant" aria-labelledby="planner-title">
    <div className="panel-heading">
      <div><h2 id="planner-title">Planning assistant</h2>
        <p>Schedule visits, fix overlaps, or compare a route using the trip’s evidence.</p></div>
      <ListChecks size={19} aria-hidden="true" />
    </div>
    <div className="planning-layout">
      <div className="planning-entry">
        {editable ? <form className="planning-form" onSubmit={send}>
          <label htmlFor="planning-prompt">What should TripWeave check or change?</label>
          <textarea id="planning-prompt" ref={input} maxLength={400} rows={3} value={prompt} required
            onChange={event => setPrompt(event.target.value)} placeholder="Start with one request" />
          <div className="planning-examples">
            {["Build a relaxed plan", "Check the schedule", "Fix overlaps", "Compare route for this day"].map(example =>
              <button type="button" className="button secondary" key={example} onClick={() => fill(example)}>{example}</button>)}
          </div>
          <label className="planning-research">
            <input type="checkbox" checked={research} onChange={event => setResearch(event.target.checked)} />
            Allow external planning assistance when available
          </label>
          <small>External services may receive your request and public places from a starter trip. Avoid private details in your request.</small>
          <button type="button" className="button secondary" disabled={!research || busy || pending || Boolean(activeId)}
            onClick={() => void start("Check the schedule for this day", false)}>
            Check selected day with sources
          </button>
          <div className="planning-submit">
            <span>Planning day · {dateLabel(day, { month: "short", day: "numeric" })} selected</span>
            <button className="button primary" disabled={busy || pending || Boolean(activeId) || !prompt.trim()}>
              Run planner <ArrowUpRight size={15} />
            </button>
          </div>
        </form> : <p className="form-description">Planning requests require editing access.</p>}
        {error && <p className="message error" role="alert">{error}</p>}
        {runs === null && error && <button type="button" className="button secondary" onClick={() => setReloadCount(reloadCount + 1)}>Reload planning history</button>}
        {!!runs?.length && <details className="planning-history">
          <summary><History size={15} /> Recent runs</summary>
          <ul>{runs.map(run => <li key={run.id}><button type="button" aria-pressed={selected?.id === run.id}
            onClick={() => { setSelectedId(run.id); setError(""); }}>
            <span>{run.prompt}</span><small>{run.reverted_revision ? "Undone" : run.applied_revision ? "Applied" : labels[run.state]}</small>
          </button></li>)}</ul>
        </details>}
      </div>
      <div className="planning-output check-result">
        {!selected ? <p className="form-description">{runs === null ? "Loading planning history…" : "Your planning results will appear here."}</p> : <>
          <div className="run-heading">
            <h3>{selected.prompt}</h3>
            <span role="status" data-state={selected.state}>{selected.reverted_revision ? "Undone" : selected.applied_revision ? <><Check size={14} /> Applied</> : labels[selected.state]}</span>
          </div>
          {active(selected) && <p>{progressError ? "Progress is temporarily unavailable. Reconnecting…" :
            selected.state === "queued" ? "Waiting for the planning worker." : "Reading the trip and checking its constraints."}</p>}
          {active(selected) && <button className="button quiet" type="button" disabled={pending || busy}
            onClick={() => void cancel(selected)}>Cancel run</button>}
          {output?.intent && <p className="run-scope">{output.intent.day ? dateLabel(output.intent.day, dayLong) : "Whole trip"}</p>}
          {output?.message && <p>{output.message}</p>}
          {output?.check && <>
            {proposal && <p>Advisory check of the draft</p>}
            <ScheduleResult result={output.check} activities={trip.activities} />
          </>}
          {output?.evidence_review && <section className="evidence-coverage" aria-labelledby="evidence-coverage-title">
            <h4 id="evidence-coverage-title">Evidence coverage</h4>
            <p>Checked {new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(output.evidence_review.checked_at))}.</p>
            {stale && <p>The itinerary changed after this check. Run it again for current coverage.</p>}
            {output.evidence_review.rows.length ? <ul>{output.evidence_review.rows.map(row => {
              const places = row.activity_ids.map(id => trip.activities.find(activity => activity.id === id)?.place.name ?? "Removed activity");
              const type = row.kind === "opening_hours" ? "Opening hours" : row.source === "google_maps" ? "Walking time" : "Travel time";
              const source = row.source === "google_maps" ? "Google Maps Platform" : row.source === "saved_estimate" ? "Saved trip evidence" : "No usable source";
              return <li key={row.kind + row.day + row.activity_ids.join(":")}>
                <strong>{places.join(" to ")}</strong>
                <span>{type} · {dateLabel(row.day, dayLong)}</span>
                <span>{row.confidence === "unknown" ? "Unknown" : row.confidence === "estimated" ? "Estimated" : "Verified"} · {source}</span>
              </li>;
            })}</ul> : <p>No scheduled-day places to check.</p>}
            {output.evidence_review.truncated && <p>Showing the first 80 evidence entries.</p>}
          </section>}
          {proposal && <ScheduleProposalDetails proposal={proposal} activities={trip.activities} />}
          {proposal?.id && stale && <p className="message">The itinerary changed. Run the planner again for a current preview.</p>}
          {proposal?.id && !selected.applied_revision && !stale &&
            <button type="button" className="button secondary" disabled={busy || pending}
              onClick={() => onPreview(proposal)}>Preview on trip</button>}
          {proposal?.id && !selected.applied_revision && !stale && editable &&
            <button type="button" className="button primary" disabled={busy || pending} onClick={() => {
              setError("");
              onApply(proposal, "apply", revision => remember({ ...selected, applied_revision: revision }), setError);
            }}>Approve and apply</button>}
          {proposal?.id && selected.applied_revision === trip.revision && !selected.reverted_revision && editable &&
            <button className="button secondary" type="button" disabled={busy || pending} onClick={() => {
              setError("");
              onApply(proposal, "undo", revision => remember({ ...selected, reverted_revision: revision }), setError);
            }}>Undo proposal</button>}
          {editable && ["needs_input", "failed", "stale", "cancelled"].includes(selected.state) &&
            <button type="button" className="button quiet" onClick={() => fill(selected.prompt)}>Edit request</button>}
          {output?.trace.length ? <details className="tool-trace">
            <summary>Tool trace</summary>
            {output.model_usage && <p className="run-scope">
              {output.model_usage.model} · {output.model_usage.input_tokens} input tokens · {output.model_usage.output_tokens} output tokens
              {output.model_usage.estimated_usd && <> · Estimated USD {output.model_usage.estimated_usd}</>}
            </p>}
            <ol>{output.trace.map(step => <li key={step.tool}>
              <span>{toolNames[step.tool]} · {outcomes[step.outcome]}
                {step.provider && <> · {step.provider === "google-maps-platform" ? "Google Maps Platform" : step.provider}</>}
                {step.evidence_count != null && <> · {step.evidence_count} found</>}
              </span><small>{step.elapsed_ms} ms</small>
            </li>)}</ol>
          </details> : null}
        </>}
      </div>
    </div>
  </section>;
}
