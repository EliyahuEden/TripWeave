import { CalendarPlus, Copy, History, ListPlus, Pencil, Plus, Share2, Ticket } from "lucide-react";
import type { ReactNode } from "react";
import type { StudioModal } from "./studio-dialogs";
import type { Trip } from "./types";

/** The trip's actions in the studio's title bar: icons with tooltips, two labelled on a wide screen, then account and New trip. */
export function StudioToolbar({ trip, preview, editable, busy, loading, account, onOpen, onCopySample, onRestore }: {
  trip: Trip; preview: boolean; editable: boolean; busy: boolean; loading: boolean; account: ReactNode;
  onOpen: (modal: StudioModal) => void; onCopySample: () => void; onRestore: () => void;
}) {
  const open = onOpen;
  const copySample = onCopySample;
  const accountButton = account;
  return <>
    {preview && <button className="button secondary tp-copy-sample" onClick={copySample} disabled={busy}><Copy size={15} aria-hidden="true" /> <span className="tp-new-trip-label">Copy sample trip</span></button>}
    {!preview && <button className="tp-icon-button tp-in-menu" type="button" disabled={busy} onClick={() => open("journey")} aria-label="Commitments" title="Commitments"><Ticket size={17} aria-hidden="true" /></button>}
    {editable && <button className="tp-icon-button tp-in-menu" type="button" disabled={busy} onClick={() => open("import")} aria-label="Import visits" title="Import visits"><ListPlus size={17} aria-hidden="true" /></button>}
    {editable && <button className="tp-icon-button tp-in-menu" type="button" disabled={busy} onClick={() => open("trip")} aria-label="Trip details" title="Trip details"><Pencil size={16} aria-hidden="true" /><span className="tp-btn-label">Details</span></button>}
    {editable && <button className="tp-icon-button tp-in-menu" type="button" disabled={busy} onClick={() => open("history")} aria-label="Trip history" title="Trip history"><History size={17} aria-hidden="true" /></button>}
    {editable && trip.role === "owner" && <button className="tp-icon-button tp-in-menu" type="button" disabled={busy} onClick={() => open("access")} aria-label="People & sharing" title="People & sharing"><Share2 size={17} aria-hidden="true" /><span className="tp-btn-label">Sharing</span></button>}
    {!preview && trip.activities.length > 0 && !trip.placeholder_dates && <a className="tp-icon-button tp-in-menu" href={`/api/v1/trips/${trip.id}/calendar`} download
      aria-label="Add to calendar" title="Add to calendar"><CalendarPlus size={17} aria-hidden="true" /></a>}
    {trip.archived && trip.role === "owner" && <button className="button secondary" disabled={busy} onClick={onRestore}>Restore trip</button>}
    <span className="tp-toolbar-gap" aria-hidden="true" />
    {accountButton}
    <button className="button primary tp-new-trip" onClick={() => open("create")} disabled={busy || loading}><Plus size={16} aria-hidden="true" /> <span className="tp-new-trip-label">New trip</span></button>
  </>;
}
