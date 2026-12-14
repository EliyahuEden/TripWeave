"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { dateLabel } from "./types";

/** A requested day that still lacks something, as the server works it out from the request and the saved trip. */
export type Unfinished = {
  date: string; day: number; reason: string; unmet: string[];
  status: "waiting" | "failed" | "partial" | "unchanged" | "interrupted" | "running";
  next: "plan" | "complete" | "retry" | "answer" | "review" | null;
};

const SHOWN = 2; // more would push the conversation off a phone screen

const ACTION: Record<NonNullable<Unfinished["next"]>, string> = {
  plan: "Retry", retry: "Retry", complete: "Finish", answer: "Answer for", review: "Review",
};

/** What is still open, kept above the conversation so it is on screen without scrolling. */
export function UnfinishedDays({ items, ready, total, busy, editable, onAct, onDismiss }: {
  items: Unfinished[]; ready: number; total: number; busy: boolean; editable: boolean;
  onAct: (item: Unfinished) => void; onDismiss: (item: Unfinished) => void;
}) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, SHOWN);
  return <section className="ta-unfinished" aria-label="Unfinished days">
    <p className="ta-unfinished-title"><strong>{items.length === 1 ? "1 day needs a check" : `${items.length} days need a check`}</strong>
      <span>{ready} of {total} {total === 1 ? "day has" : "days have"} visits</span></p>
    <ul>
      {shown.map(item => <li key={item.date}>
        <p><strong>Day {item.day} · {dateLabel(item.date, { weekday: "short", month: "short", day: "numeric" })}</strong>
          <span>{item.reason}</span></p>
        {item.next && editable && <button type="button" className="button secondary" disabled={busy} onClick={() => onAct(item)}>
          {ACTION[item.next]} day {item.day}</button>}
        {item.next && editable && item.status !== "waiting" && <button type="button" className="ta-unfinished-leave" disabled={busy}
          aria-label={`Leave day ${item.day} as it is`} title="Leave it as it is" onClick={() => onDismiss(item)}>
          <X size={15} aria-hidden="true" /></button>}
      </li>)}
    </ul>
    {items.length > SHOWN && <button type="button" className="ta-unfinished-more" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? "Show fewer" : `Show ${items.length - SHOWN} more`}</button>}
  </section>;
}
