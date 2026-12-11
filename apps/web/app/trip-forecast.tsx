"use client";

import { CloudSun } from "lucide-react";
import { useEffect, useState } from "react";
import { request } from "./types";

type Forecast = {
  source: "MET Norway";
  updated_at: string;
  reading: { at: string; temperature_c: number; precipitation_next_6h_mm: number | null };
};

export function TripForecast({ tripId, day }: { tripId: string; day: string }) {
  const [forecast, setForecast] = useState<Forecast | null>(null);
  useEffect(() => {
    let active = true;
    request<Forecast | null>("/trips/" + tripId + "/forecast?day=" + encodeURIComponent(day)).then(
      value => { if (active) setForecast(value); },
      () => { /* The itinerary remains available when weather is unavailable. */ },
    );
    return () => { active = false; };
  }, [tripId, day]);

  if (!forecast) return null;
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", hourCycle: "h23", timeZone: "Europe/Lisbon" });
  return <div className="trip-forecast">
    <CloudSun size={21} aria-hidden="true" />
    <div><strong>Lisbon forecast at noon · {number.format(forecast.reading.temperature_c)} °C</strong>
      {forecast.reading.precipitation_next_6h_mm !== null &&
        <p>{number.format(forecast.reading.precipitation_next_6h_mm)} mm of precipitation forecast over the following 6 hours.</p>}
      <small>Updated {time.format(new Date(forecast.updated_at))} Lisbon time · <a href="https://www.met.no/en">MET Norway</a> ·{" "}
        <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></small>
    </div>
  </div>;
}
