import { CloudRain, CloudSun } from "lucide-react";
import { dateLabel, type DayWeather, type drySwap } from "./types";

/** "12–18 °C · 2 mm rain, 8 am to 8 pm · MET Norway": the day's forecast, when MET covers it. */
export function DayWeatherLine({ sky }: { sky?: DayWeather }) {
  if (!sky) return null;
  return <p className="tp-day-weather" title={`Forecast for ${sky.city}, updated hourly`}>
    {sky.rain_mm >= 3 ? <CloudRain size={13} aria-hidden="true" /> : <CloudSun size={13} aria-hidden="true" />}
    <span>{sky.low_c === sky.high_c ? sky.high_c : `${sky.low_c}–${sky.high_c}`} °C · {sky.rain_mm >= 0.5 ? `${sky.rain_mm} mm rain, 8 am to 8 pm` : "Dry, 8 am to 8 pm"} ·{" "}
      <a href="https://www.met.no/en" target="_blank" rel="noreferrer">MET Norway</a></span></p>;
}

/** On a rainy day full of outdoor stops: says so, and offers to swap with a dry day in the same city. */
export function RainSwap({ rainy, editable, busy, onSwap }: {
  rainy: NonNullable<ReturnType<typeof drySwap>>; editable: boolean; busy: boolean; onSwap: (dryDay: string) => void;
}) {
  return <div className="tp-day-rain" role="note">
    <p>Rain is likely and {rainy.outdoor} stops are outdoors.{!rainy.dry && " No dry day in this city to swap with."}</p>
    {rainy.dry && editable && <button type="button" className="button quiet" disabled={busy} onClick={() => onSwap(rainy.dry!.date)}>
      Swap with {dateLabel(rainy.dry.date, { weekday: "short", month: "short", day: "numeric" })} (dry)</button>}
  </div>;
}
