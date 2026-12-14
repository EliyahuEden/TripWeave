"use client";

import Link from "next/link";
import { ArrowUpRight, Check, History, ListChecks, MessageSquare, NotebookPen } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { dayLong, ScheduleProposalDetails, ScheduleResult } from "./planning-review";
import { ApiError, dateLabel, request, type PlanningRun, type ScheduleProposal, type Trip } from "./types";

type Props = {
  standalone?: boolean;
  trip: Trip;
  day: string;
  editable: boolean;
  busy: boolean;
  onPreview: (proposal: ScheduleProposal) => void;
  onInspect?: (activityId: string) => void;
  onApply: (proposal: ScheduleProposal, action: "apply" | "undo", onSaved: (revision: number) => void, onError: (message: string) => void) => void;
};

const labels = {
  queued: "Queued", running: "Checking the itinerary", review: "Ready for review", complete: "Complete",
  needs_input: "Needs clarification", cancelled: "Cancelled", stale: "Trip changed", failed: "Could not finish",
};
const toolNames = {
  load_run_context: "Load the selected run’s planning intent",
  interpret_request: "Interpret request", load_trip_evidence: "Load trip and available evidence",
  check_schedule: "Check schedule", repair_schedule: "Repair and validate schedule", compare_route: "Compare and validate route",
  build_schedule: "Place unscheduled visits and validate", move_visit: "Check the proposed visit move", focus_day: "Review the day’s flexible visits",
  research_validation: "Check draft against external estimates",
  model_dispatch: "Interpret with language provider", lookup_places: "Look up public starter places",
  routing_evidence: "Retrieve walking estimates", opening_evidence: "Check date-specific hours", stage_proposal: "Stage for your approval",
};
const outcomes = {
  ok: "Complete", needs_input: "Needs clarification", unavailable: "Unavailable", proposal_ready: "Proposal ready", failed: "Failed",
};

function active(run: PlanningRun) {
  return run.state === "queued" || run.state === "running";
}

export function PlanningWorkspace({ standalone, trip, day, editable, busy, onPreview, onApply, onInspect }: Props) {
  const path = "/trips/" + trip.id + "/planning-runs";
  const [runs, setRuns] = useState<PlanningRun[] | null>(null);
  const [selectedId, setSelectedId] = useState(() =>
    typeof window === "undefined" ? "" : new URL(location.href).searchParams.get("run") ?? "");
  const [prompt, setPrompt] = useState("");
  const [continuation, setContinuation] = useState<PlanningRun>();
  const [research, setResearch] = useState(false);
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [progressError, setProgressError] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const selected = selectedId ? runs?.find(row => row.id === selectedId) : runs?.[0];
  const activeId = runs?.find(active)?.id;
  const output = selected?.output;

  useEffect(() => {
    let listening = true;
    request<PlanningRun[]>(path).then(
      async rows => {
        if (!listening) return;
        if (selectedId && !rows.some(row => row.id === selectedId)) {
          try {
            if (!/^[a-z0-9-]{1,80}$/.test(selectedId)) throw new Error();
            const requested = await request<PlanningRun>(path + "/" + selectedId);
            if (requested.id !== selectedId) throw new Error();
            rows = [...rows, requested];
          } catch {
            if (listening) { setRuns(rows); setError("This schedule review is unavailable. Choose another run."); }
            return;
          }
        }
        if (listening) { setRuns(rows); setError(""); }
      },
      cause => { if (listening) setError(cause instanceof Error ? cause.message : "Could not load planning history."); },
    );
    return () => { listening = false; };
  }, [path, reloadCount, selectedId]);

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
    if (clearDraft && continuation && continuation.revision !== trip.revision) {
      setError("Remove the older context before submitting a new request.");
      return;
    }
    setPending(true);
    setError("");
    try {
      const body = { prompt: text.trim(), day, revision: trip.revision, research,
        ...(clearDraft && continuation ? { follow_up_to: continuation.id } : {}) };
      const payload = JSON.stringify(body);
      if (retry.current?.payload !== payload) retry.current = { payload, key: crypto.randomUUID() };
      const run = await request<PlanningRun>(path, "POST", { ...body, request_key: retry.current.key });
      retry.current = null;
      remember(run);
      setSelectedId(run.id);
      if (clearDraft) {
        setPrompt("");
        setContinuation(undefined);
      }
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

  return <section className="planning-workspace" id="planning-assistant" aria-labelledby="planner-title"
    data-has-run={Boolean(selected) || undefined}>
    <div className="panel-heading">
      <div><h2 id="planner-title">{standalone ? "Review timing changes" : "Schedule review"}</h2>
        <p>Preview timing changes before you approve them.</p>
        {onInspect && <Link className="tp-link-button" href={`/trips/${trip.id}/planning?day=${selected?.day ?? day}${selected ? "&run=" + selected.id : ""}`}>
          Open schedule review</Link>}</div>
      <ListChecks size={19} aria-hidden="true" />
    </div>
    <div className="planning-layout">
      <div className="planning-entry">
        {editable ? <form className="planning-form" onSubmit={send}>
          {continuation && <div className="planning-context">
            <div><small>{continuation.revision === trip.revision ? "Continuing from" : "Older context"}</small>
              <strong>{continuation.prompt}</strong></div>
            <button type="button" className="button quiet" onClick={() => setContinuation(undefined)}>Remove context</button>
          </div>}
          <label htmlFor="planning-prompt">What should TripWeave check or change?</label>
          <textarea id="planning-prompt" ref={input} maxLength={400} rows={3} value={prompt} required
            onChange={event => setPrompt(event.target.value)} placeholder={continuation ? "Same for day 2" : "Start with one request"} />
          <div className="planning-examples">
            {["Build a relaxed plan", "Check the schedule", "Fix overlaps", "Compare route for this day", "Make this day more focused on food"].map(example =>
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
        {!selected ? <div className="planner-empty"><NotebookPen size={26} aria-hidden="true" /><h3>Planning results</h3><p>{runs === null ? (error ? "Planning history is unavailable." : "Loading planning history…") : "Run a request to review its checks and any proposed changes here."}</p></div> : <>
          <div className="run-heading">
            <div className="request-bubble"><small><MessageSquare size={14} aria-hidden="true" /> Your request</small><h3>{selected.prompt}</h3></div>
            <span role="status" data-state={selected.state}>{selected.reverted_revision ? "Undone" : selected.applied_revision ? <><Check size={14} /> Applied</> : labels[selected.state]}</span>
          </div>
          <p className="run-scope">{selected.day ? dateLabel(selected.day, dayLong) : "Whole trip"} · {selected.applied_revision
            ? `Applied at revision ${selected.applied_revision}` : stale ? "Earlier version" : "Not applied"}</p>
          {standalone && <small style={{ overflowWrap: "anywhere" }}>Run {selected.id}</small>}
          {!onInspect && <Link href={`/trips/${trip.id}/studio?day=${selected.day ?? day}`}>Back to itinerary</Link>}
          {active(selected) && <p className="planner-progress">{progressError ? "Progress is temporarily unavailable. Reconnecting…" :
            selected.state === "queued" ? "Waiting for the planning worker." : "Reading the trip and checking its constraints."}</p>}
          {active(selected) && <button className="button quiet" type="button" disabled={pending || busy}
            onClick={() => void cancel(selected)}>Cancel run</button>}
          {Boolean(output?.trace.length) && <div className="run-summary"><ListChecks size={16} aria-hidden="true" /><span>{output!.trace.length} recorded tool steps</span>{output!.trace.some(step => step.outcome === "unavailable") && <span>Some sources unavailable</span>}</div>}
          {output?.intent && <p className="run-scope">{output.intent.day ? dateLabel(output.intent.day, dayLong) : "Whole trip"}</p>}
          {selected.follow_up_to && <p className="run-scope">Used intent from an earlier run.</p>}
          {editable && ["complete", "review"].includes(selected.state) && selected.revision === trip.revision && output?.intent &&
            <button type="button" className="button secondary" disabled={busy || pending || Boolean(activeId)} onClick={() => {
              setContinuation(selected);
              setResearch(false);
              fill("");
            }}>Continue this run</button>}
          {output?.message && <p>{output.message}</p>}
          {output?.check && <>
            {proposal && <p>Advisory check of the draft</p>}
            <ScheduleResult result={output.check} activities={trip.activities} />
          </>}
          {output?.evidence_review && <section className="evidence-coverage" aria-labelledby="evidence-coverage-title">
            <h4 id="evidence-coverage-title">Evidence coverage</h4>
            <p>Checked {new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }).format(new Date(output.evidence_review.checked_at))}.</p>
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
          {proposal && <ScheduleProposalDetails proposal={proposal} activities={trip.activities} onInspect={onInspect} />}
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
            <ol>{output.trace.map(step => <li key={step.tool} data-outcome={step.outcome}>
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
