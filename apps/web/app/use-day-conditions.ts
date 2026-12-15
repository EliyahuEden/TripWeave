"use client";

import { useEffect, useState } from "react";
import { request, type Daylight, type DayWeather, type Trip } from "./types";

/** MET's forecast and each day's sunrise and sunset for a trip. Fetched per trip and dates, not per edit; the sample trips
 * are not saved, so they have none. `key` says which trip and dates an answer belongs to, so a stale one is never shown. */
export function useDayConditions(trip: Trip | null | undefined) {
  const [weather, setWeather] = useState<{ key: string; days: DayWeather[] }>();
  const [daylight, setDaylight] = useState<{ key: string; days: Daylight[] }>();
  const key = trip && !trip.id.startsWith("sample") ? `${trip.id}/${trip.start_date}/${trip.end_date}` : "";
  useEffect(() => {
    if (!key) return;
    let live = true;
    const id = key.split("/")[0];
    request<DayWeather[]>(`/trips/${id}/weather`).then(days => { if (live) setWeather({ key, days }); }, () => {});
    request<Daylight[]>(`/trips/${id}/daylight`).then(days => { if (live) setDaylight({ key, days }); }, () => {});
    return () => { live = false; };
  }, [key]);
  return { key, weather: weather?.key === key ? weather.days : undefined, daylight: daylight?.key === key ? daylight.days : undefined };
}
