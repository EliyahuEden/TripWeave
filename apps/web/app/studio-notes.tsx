"use client";

import { useState } from "react";

export function StudioNotes({ notes, editable, busy, onSave }: {
  notes: string; editable: boolean; busy: boolean; onSave: (notes: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string>();
  return <section className="tp-overview-section" aria-labelledby="trip-notes-heading">
    <h3 id="trip-notes-heading">Notes</h3>
    {editable && draft !== undefined ? <form className="tp-notes-form" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      if (await onSave(draft.trim())) setDraft(undefined);
    }}>
      <label className="sr-only" htmlFor="trip-notes">Trip notes</label>
      <textarea id="trip-notes" rows={4} maxLength={2000} value={draft} disabled={busy} autoFocus
        onChange={event => setDraft(event.target.value)} placeholder="Add a reminder for this trip" />
      <div className="tp-notes-actions">
        <button type="button" className="button quiet" disabled={busy} onClick={() => setDraft(undefined)}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy || draft.trim() === notes}>Save notes</button>
      </div>
    </form> : <>
      {notes ? <p className="tp-notes-text">{notes}</p> : <p className="tp-overview-empty">No trip notes yet.</p>}
      {editable && <button type="button" className="button quiet" disabled={busy}
        onClick={() => setDraft(notes)}>{notes ? "Edit notes" : "Add notes"}</button>}
    </>}
  </section>;
}
