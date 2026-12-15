"use client";

import { useEffect, useState } from "react";
import { ApiError, request, type Commitment, type DayCheck, type DayRoutes, type PlanningEvidence, type Trip } from "./types";

const ROUTES_DAILY_LIMIT_DETAIL = "Live travel times are paused until tomorrow (daily limit reached).";

/** What the studio reads about the trip and the shown day, refreshed when the trip's saved revision or the day changes: bookings,
 * checked facts, real travel times and schedule warnings. Each answer carries the key it was asked for, so a late answer for
 * another trip or day is never shown. */
export function useDayData(trip: Trip | null, day: string) {
  const [evidence, setEvidence] = useState<{ key: string; values: PlanningEvidence }>();
  const [routes, setRoutes] = useState<{ key: string; values: DayRoutes | "daily-limit" }>();
  const [checks, setChecks] = useState<{ key: string; values: DayCheck[] }>();
  const [fixed, setFixed] = useState<{ key: string; items: Commitment[] }>();
  const tripKey = trip && !trip.id.startsWith("sample") ? trip.id + "/" + trip.revision : "";
  const evidenceKey = tripKey && day ? tripKey + "/" + day : "";
  const tripId = trip?.id;

  useEffect(() => {
    if (!tripKey || !tripId) return;
    let live = true;
    request<{ items: Commitment[] }>("/trips/" + tripId + "/commitments").then(value => {
      if (live) setFixed({ key: tripKey, items: value.items });
    }, () => {});
    return () => { live = false; };
  }, [tripKey, tripId]);

  useEffect(() => {
    if (!evidenceKey || !tripId) return;
    let live = true;
    request<PlanningEvidence>("/trips/" + tripId + "/evidence/" + day).then(values => {
      if (live) setEvidence({ key: evidenceKey, values });
    }, () => {});
    return () => { live = false; };
  }, [evidenceKey, tripId, day]);

  // Real walking, transit or driving times for each leg of the shown day, when the server has Google routing.
  useEffect(() => {
    if (!evidenceKey || !tripId) return;
    let live = true;
    request<DayRoutes>("/trips/" + tripId + "/day-routes?day=" + day).then(values => {
      if (live) setRoutes({ key: evidenceKey, values });
    }, (error: unknown) => {
      if (!live) return;
      const dailyLimit = error instanceof ApiError && error.status === 503 && error.message === ROUTES_DAILY_LIMIT_DETAIL;
      setRoutes(dailyLimit ? { key: evidenceKey, values: "daily-limit" } : undefined);
    });
    return () => { live = false; };
  }, [evidenceKey, tripId, day]);

  // Warnings are worked out from the saved stops, so they follow every edit and cost nothing to read.
  const checksKey = trip && !trip.sample ? `${trip.id}/${trip.revision}` : "";
  useEffect(() => {
    if (!checksKey) return;
    let live = true;
    request<DayCheck[]>(`/trips/${checksKey.split("/")[0]}/day-checks`).then(values => { if (live) setChecks({ key: checksKey, values }); }, () => {});
    return () => { live = false; };
  }, [checksKey]);

  return {
    tripKey, evidenceKey,
    evidence: evidence?.key === evidenceKey ? evidence.values : undefined,
    routes: routes?.key === evidenceKey ? routes.values : undefined,
    warnings: checks?.key === checksKey ? checks.values : [],
    fixed: fixed?.key === tripKey ? fixed.items : [],
  };
}
