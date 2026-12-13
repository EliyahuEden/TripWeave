import { Sunrise, Sunset } from "lucide-react";
import type { Daylight } from "./types";

/** "Sunrise 06:52 · Sunset 19:38": worked out for the day's city, so it needs no network once the trip is loaded. */
export function DaylightLine({ day, className }: { day?: Daylight; className?: string }) {
  if (!day || (!day.sunrise && !day.sunset)) return null;
  return <p className={className ?? "daylight"} title={`Sunrise and sunset in ${day.city}, local time`}>
    {day.sunrise && <span><Sunrise size={13} aria-hidden="true" /> Sunrise {day.sunrise}</span>}
    {day.sunrise && day.sunset && <span aria-hidden="true"> · </span>}
    {day.sunset && <span><Sunset size={13} aria-hidden="true" /> Sunset {day.sunset}</span>}
  </p>;
}
