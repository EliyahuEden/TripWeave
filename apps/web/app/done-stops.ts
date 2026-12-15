"use client";

import { useCallback, useEffect, useState } from "react";

/** Stops ticked off in trip mode. Kept on this device only: it is the traveller's own progress, and it has to work
 * offline, so it is not saved to the shared itinerary. */
export function useDoneStops(tripId: string) {
  const key = `tw-done-${tripId}`;
  const [done, setDone] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads this device's saved ticks from localStorage after mount, so the server and first client render match
    try { setDone(new Set(JSON.parse(localStorage.getItem(key) ?? "[]") as string[])); }
    catch { setDone(new Set()); }
  }, [key]);
  const toggle = useCallback((id: string) => setDone(current => {
    const value = new Set(current);
    if (!value.delete(id)) value.add(id);
    try { localStorage.setItem(key, JSON.stringify([...value])); } catch { /* private mode: kept for this visit only */ }
    return value;
  }), [key]);
  return { done, toggle };
}
