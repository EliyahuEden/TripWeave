"use client";

import { CloudRain, CloudSun } from "lucide-react";
import { useEffect, useState } from "react";
import { request, type DayWeather } from "./types";
import { PackingHints } from "./packing-hints";

/** MET Norway's forecast for the shown day, in whichever city the trip is in that day. Fetched once per trip (the server
 * keeps it for an hour), so switching days is instant and trip mode's offline copy has every covered day. */
export function TripForecast({ tripId, day }: { tripId: string; day: string }) {
  const [days, setDays] = useState<DayWeather[]>([]);
  useEffect(() => {
    let active = true;
    request<DayWeather[]>(`/trips/${tripId}/weather`).then(
      value => { if (active) setDays(value); },
      () => { /* The itinerary remains available when weather is unavailable. */ },
    );
    return () => { active = false; };
  }, [tripId]);

  const sky = days.find(item => item.date === day);
  if (!sky) return <PackingHints days={days} />;
  const Icon = sky.rain_mm >= 3 ? CloudRain : CloudSun;
  return <><div className="trip-forecast">
    <Icon size={21} aria-hidden="true" />
    <div><strong>{sky.city} forecast · {sky.low_c === sky.high_c ? sky.high_c : `${sky.low_c}–${sky.high_c}`} °C</strong>
      <p>{sky.rain_mm >= 0.5 ? `${sky.rain_mm} mm of rain between 8 am and 8 pm.` : "Dry between 8 am and 8 pm."}</p>
      <small><a href="https://www.met.no/en">MET Norway</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></small>
    </div>
  </div><PackingHints days={days} /></>;
}
