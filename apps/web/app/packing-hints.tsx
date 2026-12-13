import { Backpack } from "lucide-react";
import { packingHints, type DayWeather } from "./types";

/** A short packing list from MET Norway's forecast for the trip days it covers; nothing when there is no advice. */
export function PackingHints({ days }: { days: DayWeather[] }) {
  const hints = packingHints(days);
  if (!hints.length) return null;
  return <section className="packing-hints" aria-label="Packing from the forecast">
    <h3><Backpack size={16} aria-hidden="true" /> Packing for the forecast</h3>
    <ul>{hints.map(hint => <li key={hint}>{hint}</li>)}</ul>
    <small>From <a href="https://www.met.no/en">MET Norway</a>&apos;s forecast for the next days of the trip</small>
  </section>;
}
