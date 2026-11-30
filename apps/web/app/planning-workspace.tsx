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
  onApply: (proposal: ScheduleProposal, onSaved: (revision: number) => void, onError: (message: string) => void) => void;
};

const labels = {
  queued: "Queued", running: "Checking the itinerary", review: "Ready for review", complete: "Complete",
  needs_input: "Needs clarification", cancelled: "Cancelled", stale: "Trip changed", failed: "Could not finish",
};
const toolNames = {
  interpret_request: "Interpret request", load_trip_evidence: "Load trip and available evidence",
  check_schedule: "Check schedule", repair_schedule: "Repair and validate schedule", compare_route: "Compare and validate route",
};
const outcomes = {
  ok: "Complete", needs_input: "Needs clarification", unavailable: "No proposal", proposal_ready: "Proposal ready", failed: "Failed",
};

function active(run: PlanningRun) {
  return run.state === "queued" || run.state === "running";
}

export function PlanningWorkspace({ trip, day, editable, busy, onApply }: Props) {
  const path = "/trips/" + trip.id + "/planning-runs";
  const [runs, setRuns] = useState<PlanningRun[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [prompt, setPrompt] = useState("");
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

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!prompt.trim() || pending || activeId) return;
    setPending(true);
    setError("");
    try {
      const run = await request<PlanningRun>(path, "POST", { prompt, day, revision: trip.revision });
      remember(run);
      setSelectedId(run.id);
      setPrompt("");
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
        <p>Check a schedule, fix overlaps, or compare a day’s route using the trip’s evidence.</p></div>
      <ListChecks size={19} aria-hidden="true" />
    </div>
    <div className="planning-layout">
      <div className="planning-entry">
        {editable ? <form className="planning-form" onSubmit={send}>
          <label htmlFor="planning-prompt">What should TripWeave check or change?</label>
          <textarea id="planning-prompt" ref={input} maxLength={400} rows={3} value={prompt} required
            onChange={event => setPrompt(event.target.value)} placeholder="Start with one request" />
          <div className="planning-examples">
            {["Check the schedule", "Fix overlaps", "Compare route for this day"].map(example =>
              <button type="button" className="button secondary" key={example} onClick={() => fill(example)}>{example}</button>)}
          </div>
          <div className="planning-submit">
            <span>Local commands · {dateLabel(day, { month: "short", day: "numeric" })} selected</span>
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
            <span>{run.prompt}</span><small>{run.applied_revision ? "Applied" : labels[run.state]}</small>
          </button></li>)}</ul>
        </details>}
      </div>
      <div className="planning-output check-result">
        {!selected ? <p className="form-description">{runs === null ? "Loading planning history…" : "Your planning results will appear here."}</p> : <>
          <div className="run-heading">
            <h3>{selected.prompt}</h3>
            <span role="status" data-state={selected.state}>{selected.applied_revision ? <><Check size={14} /> Applied</> : labels[selected.state]}</span>
          </div>
          {active(selected) && <p>{progressError ? "Progress is temporarily unavailable. Reconnecting…" :
            selected.state === "queued" ? "Waiting for the planning worker." : "Reading the trip and checking its constraints."}</p>}
          {active(selected) && <button className="button quiet" type="button" disabled={pending || busy}
            onClick={() => void cancel(selected)}>Cancel run</button>}
          {output?.intent && <p className="run-scope">{output.intent.day ? dateLabel(output.intent.day, dayLong) : "Whole trip"}</p>}
          {output?.message && <p>{output.message}</p>}
          {output?.check && <ScheduleResult result={output.check} activities={trip.activities} />}
          {proposal && <ScheduleProposalDetails proposal={proposal} activities={trip.activities} />}
          {proposal?.id && stale && <p className="message">The itinerary changed. Run the planner again for a current preview.</p>}
          {proposal?.id && !selected.applied_revision && !stale && editable &&
            <button type="button" className="button primary" disabled={busy || pending} onClick={() => {
              setError("");
              onApply(proposal, revision => remember({ ...selected, applied_revision: revision }), setError);
            }}>Approve and apply</button>}
          {editable && ["needs_input", "failed", "stale", "cancelled"].includes(selected.state) &&
            <button type="button" className="button quiet" onClick={() => fill(selected.prompt)}>Edit request</button>}
          {output?.trace.length ? <details className="tool-trace">
            <summary>Tool trace</summary>
            <ol>{output.trace.map(step => <li key={step.tool}>
              <span>{toolNames[step.tool]} · {outcomes[step.outcome]}</span><small>{step.elapsed_ms} ms</small>
            </li>)}</ol>
          </details> : null}
        </>}
      </div>
    </div>
  </section>;
}
