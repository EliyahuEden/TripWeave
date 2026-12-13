"use client";

import { ChevronDown, ListChecks } from "lucide-react";
import type { ReactNode } from "react";
import { PlanningEvidenceEditor } from "./planning-evidence";
import { ScheduleProposalDetails, ScheduleResult } from "./planning-review";
import { timezoneForDay, type Activity, type Feasibility, type ScheduleProposal, type Trip } from "./types";

/** A timing or route proposal for the day, with its apply, preview and dismiss actions. */
export function ProposalReview({ proposal, activities, busy, onPreview, onApply, onDismiss }: {
  proposal: ScheduleProposal; activities: Activity[]; busy: boolean;
  onPreview: (proposal: ScheduleProposal) => void; onApply: () => void; onDismiss: () => void;
}) {
  return <div className="check-result proposal" aria-labelledby="proposal-title">
    <h3 id="proposal-title">{proposal.route || proposal.unavailable ? "Day route comparison" : "Proposed timing changes"}</h3>
    <ScheduleProposalDetails proposal={proposal} activities={activities} />
    <div className="proposal-actions">
      {proposal.id && <button className="button secondary" type="button" disabled={busy}
        onClick={() => onPreview(proposal)}>Preview on trip</button>}
      {proposal.id && <button className="button primary" disabled={busy} onClick={onApply}>
        {proposal.route ? "Apply route changes" : "Apply timing changes"}</button>}
      <button className="button quiet" disabled={busy} onClick={onDismiss}>Dismiss preview</button>
    </div>
  </div>;
}

/** The planning tools' schedule check: conflicts across all days, daily limits, and the day's estimates. */
export function ScheduleCheck({ trip, day, activities, editable, busy, feasibility, proposal, proposalReview, error, showEvidence,
  onToggleEvidence, onLimits, onCompareRoute, onCheck, onPropose, onEvidence }: {
  trip: Trip; day: string; activities: Activity[]; editable: boolean; busy: boolean; feasibility: Feasibility | null;
  proposal: ScheduleProposal | null; proposalReview: ReactNode; error: string | null; showEvidence: boolean;
  onToggleEvidence: () => void; onLimits: () => void; onCompareRoute: () => void; onCheck: () => void; onPropose: () => void;
  onEvidence: (path: string, method: "PUT" | "DELETE", values: object) => void;
}) {
  return <section className="schedule-check tp-tool" aria-labelledby="schedule-check-title">
    <div className="panel-heading">
      <div><h2 id="schedule-check-title">Schedule check</h2><p>Check timing conflicts across all days.</p></div>
      <button className="button secondary" disabled={busy} onClick={onCheck}><ListChecks size={16} /> Check schedule</button>
    </div>
    <div className="schedule-tools">
      <button className="button quiet" type="button" aria-expanded={showEvidence}
        onClick={onToggleEvidence}>Planning evidence <ChevronDown size={14} /></button>
      {editable && <button type="button" className="button quiet" disabled={busy} onClick={onLimits}>Daily limits</button>}
      {editable && activities.length > 1 && <button className="button secondary" type="button" disabled={busy}
        onClick={onCompareRoute}>Compare day route</button>}
      {Boolean(trip.daily_limit_minutes || trip.preferred_daily_minutes) && <p>
        {trip.daily_limit_minutes ? `Daily limit ${trip.daily_limit_minutes} min` : ""}
        {trip.daily_limit_minutes && trip.preferred_daily_minutes ? " · " : ""}
        {trip.preferred_daily_minutes ? `Preferred ${trip.preferred_daily_minutes} min` : ""}
      </p>}
    </div>
    {error && <p className="message error" role="alert">{error}</p>}
    {feasibility && <div className="check-result" role="status">
      <ScheduleResult result={feasibility} activities={trip.activities} />
      {editable && feasibility.diagnostics.some(item => item.code === "overlap" || item.code === "timeline_out_of_order") && !proposal &&
        <button className="button secondary" disabled={busy} onClick={onPropose}>Preview timing changes</button>}
    </div>}
    {proposalReview}
    {showEvidence && <PlanningEvidenceEditor key={trip.id + day}
      url={"/trips/" + trip.id + "/evidence/" + day} day={day} timezone={timezoneForDay(trip, day)} activities={activities}
      revision={trip.revision} editable={editable} busy={busy} onChange={onEvidence} />}
  </section>;
}
