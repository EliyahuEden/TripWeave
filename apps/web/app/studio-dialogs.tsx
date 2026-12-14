"use client";

import { CollaborationPanel } from "./collaboration";
import { ItineraryImport } from "./itinerary-import";
import { ItineraryVersions } from "./itinerary-versions";
import { JourneyDetails } from "./journey-details";
import { DailyLimitsForm, type Limits } from "./studio-forms";
import type { Trip } from "./types";

export type StudioModal = "journey" | "import" | "create" | "trip" | "activity" | "sign-in" | "sign-up" | "limits" | "access" | "history" | "dates";

const TITLES: Record<Exclude<StudioModal, "activity">, string> = {
  journey: "Commitments", import: "Import an itinerary", create: "Create a trip", trip: "Trip details", limits: "Daily planning limits",
  access: "People & sharing", history: "Trip history", dates: "Choose travel dates", "sign-up": "Create an account", "sign-in": "Sign in",
};

export function dialogTitle(modal: StudioModal, editing: boolean) {
  return modal === "activity" ? editing ? "Edit activity" : "Add an activity" : TITLES[modal];
}

/** The studio dialogs that only work on the open trip: commitments, import, sharing, history and daily limits. */
export function TripPanel({ modal, trip, editable, busy, onTrip, onBusy, onLimits }: {
  modal: StudioModal; trip: Trip; editable: boolean; busy: boolean; onTrip: (trip: Trip) => void; onBusy: (busy: boolean) => void;
  onLimits: (limits: Limits) => void;
}) {
  // Revision history lives in the History dialog, so the commitments dialog is only the trip's fixed commitments.
  if (modal === "journey") return <JourneyDetails trip={trip} editable={editable} onTrip={onTrip} onBusy={onBusy} view="commitments" />;
  if (modal === "import") return <ItineraryImport trip={trip} onTrip={onTrip} onBusy={onBusy} />;
  if (modal === "access") return <CollaborationPanel trip={trip} busy={busy} onBusy={onBusy} refreshTrip={onTrip} />;
  if (modal === "history") return <><ItineraryVersions trip={trip} onTrip={onTrip} />
    <JourneyDetails trip={trip} editable={editable} onTrip={onTrip} onBusy={onBusy} view="history" /></>;
  if (modal === "limits") return <DailyLimitsForm trip={trip} busy={busy} onSave={onLimits} />;
  return null;
}
